//! Minimal XML canonicalization: Canonical XML 1.0 (inclusive) and Exclusive
//! XML Canonicalization 1.0 over a parsed element tree.
//!
//! Comments are dropped by the parser, so the "WithComments" variants are not
//! supported. The output follows the C14N rules that matter for XMLDSig:
//! empty elements are expanded to start/end pairs, namespace and attribute
//! nodes are sorted, and text/attribute values are escaped.

use super::xml::{Element, Node};

#[derive(Debug, Clone, PartialEq)]
pub(super) struct Mode {
    pub exclusive: bool,
    /// `InclusiveNamespaces` PrefixList entries; `#default` is the default
    /// namespace.
    pub inclusive_prefixes: Vec<String>,
}

impl Mode {
    pub fn exclusive() -> Self {
        Self {
            exclusive: true,
            inclusive_prefixes: Vec::new(),
        }
    }

    pub fn inclusive() -> Self {
        Self {
            exclusive: false,
            inclusive_prefixes: Vec::new(),
        }
    }
}

/// Canonicalizes `element` and its subtree. The element with sequence number
/// `skip_seq` is left out entirely (the enveloped Signature transform).
pub(super) fn canonicalize(element: &Element, mode: &Mode, skip_seq: Option<usize>) -> String {
    let mut out = String::new();
    write_element(element, mode, skip_seq, &[], &mut out, true);
    out
}

fn lookup<'a>(map: &'a [(Option<String>, String)], prefix: &Option<String>) -> Option<&'a str> {
    map.iter()
        .find(|(existing, _)| existing == prefix)
        .map(|(_, uri)| uri.as_str())
}

fn write_element(
    element: &Element,
    mode: &Mode,
    skip_seq: Option<usize>,
    rendered: &[(Option<String>, String)],
    out: &mut String,
    apex: bool,
) {
    if Some(element.seq) == skip_seq {
        return;
    }
    out.push('<');
    out.push_str(&element.qname);

    // Namespace declarations this element must (re)declare: every namespace
    // in scope still differing from the nearest output ancestor's for
    // inclusive C14N, only visibly utilized ones for exclusive C14N.
    let mut local_rendered: Vec<(Option<String>, String)> = rendered.to_vec();
    let mut emit: Vec<(Option<String>, String)> = Vec::new();
    let candidates: Vec<Option<String>> = if mode.exclusive {
        let mut wanted: Vec<Option<String>> = vec![element.prefix.clone()];
        for attr in &element.attrs {
            if let Some(prefix) = &attr.prefix {
                wanted.push(Some(prefix.clone()));
            }
        }
        if apex {
            for prefix in &mode.inclusive_prefixes {
                wanted.push(if prefix == "#default" {
                    None
                } else {
                    Some(prefix.clone())
                });
            }
        }
        wanted
    } else {
        element
            .scope
            .iter()
            .map(|(prefix, _)| prefix.clone())
            .collect()
    };
    for prefix in candidates {
        if prefix.as_deref() == Some("xml") {
            continue;
        }
        let Some(uri) = lookup(&element.scope, &prefix) else {
            continue;
        };
        if lookup(&local_rendered, &prefix) == Some(uri) {
            continue;
        }
        // Absence of a default namespace declaration is equivalent to one with
        // an empty value: never emit `xmlns=""` just because nothing is set.
        if prefix.is_none() && uri.is_empty() && lookup(&local_rendered, &prefix).is_none() {
            continue;
        }
        if emit.iter().any(|(existing, _)| existing == &prefix) {
            continue;
        }
        emit.push((prefix.clone(), uri.to_owned()));
        if let Some(slot) = local_rendered
            .iter_mut()
            .find(|(existing, _)| existing == &prefix)
        {
            slot.1 = uri.to_owned();
        } else {
            local_rendered.push((prefix, uri.to_owned()));
        }
    }
    // Default namespace first, then prefixes lexicographically.
    emit.sort_by(|a, b| a.0.cmp(&b.0));
    for (prefix, uri) in &emit {
        out.push_str(" xmlns");
        if let Some(prefix) = prefix {
            out.push(':');
            out.push_str(prefix);
        }
        out.push_str("=\"");
        out.push_str(&escape_attr(uri));
        out.push('"');
    }

    // Attributes sort by namespace URI (none first), then local name.
    let mut attrs: Vec<&super::xml::Attr> = element.attrs.iter().collect();
    attrs.sort_by(|a, b| {
        (a.ns.as_deref().unwrap_or(""), a.local.as_str())
            .cmp(&(b.ns.as_deref().unwrap_or(""), b.local.as_str()))
    });
    for attr in attrs {
        out.push(' ');
        out.push_str(&attr.qname);
        out.push_str("=\"");
        out.push_str(&escape_attr(&attr.value));
        out.push('"');
    }
    out.push('>');

    for child in &element.children {
        match child {
            Node::Element(child) => {
                write_element(child, mode, skip_seq, &local_rendered, out, false)
            }
            Node::Text(text) => out.push_str(&escape_text(text)),
            Node::Pi { target, data } => {
                out.push_str("<?");
                out.push_str(target);
                if !data.is_empty() {
                    out.push(' ');
                    out.push_str(data);
                }
                out.push_str("?>");
            }
        }
    }

    out.push_str("</");
    out.push_str(&element.qname);
    out.push('>');
}

pub(super) fn escape_text(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\r' => out.push_str("&#xD;"),
            _ => out.push(c),
        }
    }
    out
}

pub(super) fn escape_attr(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '"' => out.push_str("&quot;"),
            '\t' => out.push_str("&#x9;"),
            '\n' => out.push_str("&#xA;"),
            '\r' => out.push_str("&#xD;"),
            _ => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::saml::xml;

    /// Example from the Canonical XML 1.0 specification (section 3.1).
    const INCLUSIVE_INPUT: &str = r#"<?xml version="1.0"?>
<doc>
   <e1   />
   <e2   ></e2>
   <e3   name = "elem3"   id="elem3"   />
   <e4   name="elem4"   id="elem4"   ></e4>
   <e5 a:attr="out" b:attr="sorted" attr2="all" attr="I'm"
      xmlns:b="http://www.ietf.org"
      xmlns:a="http://www.w3.org"
      xmlns="http://example.org"/>
   <e6 xmlns="" xmlns:a="http://www.w3.org">
      <e7 xmlns="http://www.ietf.org">
         <e8 xmlns="" xmlns:a="http://www.w3.org">
            <e9 xmlns="" xmlns:a="http://www.ietf.org"/>
         </e8>
      </e7>
   </e6>
</doc>"#;

    const INCLUSIVE_EXPECTED: &str = "<doc>
   <e1></e1>
   <e2></e2>
   <e3 id=\"elem3\" name=\"elem3\"></e3>
   <e4 id=\"elem4\" name=\"elem4\"></e4>
   <e5 xmlns=\"http://example.org\" xmlns:a=\"http://www.w3.org\" xmlns:b=\"http://www.ietf.org\" attr=\"I'm\" attr2=\"all\" b:attr=\"sorted\" a:attr=\"out\"></e5>
   <e6 xmlns:a=\"http://www.w3.org\">
      <e7 xmlns=\"http://www.ietf.org\">
         <e8 xmlns=\"\">
            <e9 xmlns:a=\"http://www.ietf.org\"></e9>
         </e8>
      </e7>
   </e6>
</doc>";

    #[test]
    fn inclusive_c14n_matches_the_spec_example() {
        let root = xml::parse(INCLUSIVE_INPUT).unwrap();
        let out = canonicalize(&root, &Mode::inclusive(), None);
        assert_eq!(out, INCLUSIVE_EXPECTED);
    }

    /// Example from the Exclusive XML Canonicalization 1.0 specification.
    const EXCLUSIVE_INPUT: &str = r#"<doc xmlns="http://www.ietf.org" xmlns:w3c="http://www.w3.org">
   <e1>
      <e2 xmlns="">
         <e3 id="E3"/>
      </e2>
   </e1>
</doc>"#;

    #[test]
    fn exclusive_c14n_drops_unused_ancestor_namespaces() {
        let root = xml::parse(EXCLUSIVE_INPUT).unwrap();
        let out = canonicalize(&root, &Mode::exclusive(), None);
        assert_eq!(
            out,
            "<doc xmlns=\"http://www.ietf.org\">
   <e1>
      <e2 xmlns=\"\">
         <e3 id=\"E3\"></e3>
      </e2>
   </e1>
</doc>"
        );
    }

    #[test]
    fn exclusive_c14n_honours_the_inclusive_prefix_list_at_the_apex() {
        let root = xml::parse(EXCLUSIVE_INPUT).unwrap();
        let mode = Mode {
            exclusive: true,
            inclusive_prefixes: vec!["w3c".into()],
        };
        let out = canonicalize(&root, &mode, None);
        assert!(
            out.starts_with("<doc xmlns=\"http://www.ietf.org\" xmlns:w3c=\"http://www.w3.org\">"),
            "{out}"
        );
    }

    #[test]
    fn skipping_an_element_removes_it_and_its_subtree() {
        let root = xml::parse(r#"<a x="1"><b>keep</b><c>drop</c><d/></a>"#).unwrap();
        let c = root.children_elements().find(|e| e.local == "c").unwrap();
        let out = canonicalize(&root, &Mode::inclusive(), Some(c.seq));
        assert_eq!(out, r#"<a x="1"><b>keep</b><d></d></a>"#);
    }

    #[test]
    fn escapes_special_characters() {
        let root = xml::parse("<a x=\"&quot;&#9;&#10;&#13;\">&amp;&lt;&gt;&#13;</a>").unwrap();
        let out = canonicalize(&root, &Mode::inclusive(), None);
        assert_eq!(out, "<a x=\"&quot;&#x9;&#xA;&#xD;\">&amp;&lt;&gt;&#xD;</a>");
    }
}
