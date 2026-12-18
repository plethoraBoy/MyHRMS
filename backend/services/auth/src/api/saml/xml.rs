//! Minimal XML 1.0 parser for SAML messages.
//!
//! Only what SAML needs: elements, attributes, namespaces, text, CDATA,
//! comments (dropped) and processing instructions. DOCTYPE declarations are
//! rejected outright, so external entities (XXE) and entity-expansion attacks
//! have no way in, and every named entity besides the five predefined ones is
//! an error. Malformed input is an error, never a best-effort tree.

use std::fmt;

/// Nesting limit; SAML documents are shallow and this stops a hostile
/// document from exhausting the stack.
const MAX_DEPTH: usize = 128;

pub(super) const XML_NS: &str = "http://www.w3.org/XML/1998/namespace";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct XmlError(&'static str);

impl XmlError {
    fn new(message: &'static str) -> Self {
        Self(message)
    }
}

impl fmt::Display for XmlError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.0)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(super) struct Attr {
    /// Qualified name exactly as written, e.g. `xmlns`-relative `xsi:type`.
    pub qname: String,
    pub prefix: Option<String>,
    pub local: String,
    /// Resolved namespace URI; unprefixed attributes have none.
    pub ns: Option<String>,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq)]
pub(super) enum Node {
    Element(Element),
    Text(String),
    Pi { target: String, data: String },
}

#[derive(Debug, Clone, PartialEq)]
pub(super) struct Element {
    /// Qualified name exactly as written, e.g. `samlp:Response`.
    pub qname: String,
    pub prefix: Option<String>,
    pub local: String,
    /// Namespace URI of the element (the default namespace applies).
    pub ns: Option<String>,
    pub attrs: Vec<Attr>,
    /// Namespace declarations written on this element, in source order.
    pub ns_decls: Vec<(Option<String>, String)>,
    /// Every namespace in scope at this element, including inherited ones.
    pub scope: Vec<(Option<String>, String)>,
    pub children: Vec<Node>,
    /// Document-order sequence number; identifies the element when an
    /// enveloped signature has to be removed before canonicalization.
    pub seq: usize,
}

impl Element {
    pub fn children_elements(&self) -> impl Iterator<Item = &Element> {
        self.children.iter().filter_map(|node| match node {
            Node::Element(element) => Some(element),
            _ => None,
        })
    }

    pub fn find_child(&self, ns: &str, local: &str) -> Option<&Element> {
        self.children_elements()
            .find(|element| element.ns.as_deref() == Some(ns) && element.local == local)
    }

    pub fn find_children<'a>(
        &'a self,
        ns: &'a str,
        local: &'a str,
    ) -> impl Iterator<Item = &'a Element> + 'a {
        self.children_elements()
            .filter(move |element| element.ns.as_deref() == Some(ns) && element.local == local)
    }

    /// Unprefixed attribute by local name.
    pub fn attr(&self, local: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|attr| attr.ns.is_none() && attr.local == local)
            .map(|attr| attr.value.as_str())
    }

    /// XPath-style string value: all text in document order.
    pub fn text(&self) -> String {
        let mut out = String::new();
        self.collect_text(&mut out);
        out
    }

    fn collect_text(&self, out: &mut String) {
        for child in &self.children {
            match child {
                Node::Text(text) => out.push_str(text),
                Node::Element(element) => element.collect_text(out),
                Node::Pi { .. } => {}
            }
        }
    }

    /// Walks this element and all descendants in document order.
    pub fn walk<'a>(&'a self, out: &mut Vec<&'a Element>) {
        out.push(self);
        for element in self.children_elements() {
            element.walk(out);
        }
    }
}

pub(super) fn parse(input: &str) -> Result<Element, XmlError> {
    let mut parser = Parser {
        input,
        pos: 0,
        next_seq: 0,
        depth: 0,
    };
    parser.skip_misc()?;
    let root = parser.parse_element(&[])?;
    parser.skip_misc()?;
    if parser.pos != input.len() {
        return Err(XmlError::new("trailing content after the root element"));
    }
    Ok(root)
}

struct Parser<'a> {
    input: &'a str,
    pos: usize,
    next_seq: usize,
    depth: usize,
}

impl<'a> Parser<'a> {
    fn rest(&self) -> &'a str {
        &self.input[self.pos..]
    }

    fn peek(&self) -> Option<char> {
        self.rest().chars().next()
    }

    fn starts_with(&self, prefix: &str) -> bool {
        self.rest().starts_with(prefix)
    }

    fn advance(&mut self, bytes: usize) {
        self.pos += bytes;
    }

    fn skip_ws(&mut self) {
        while let Some(c) = self.peek() {
            if matches!(c, ' ' | '\t' | '\r' | '\n') {
                self.advance(c.len_utf8());
            } else {
                break;
            }
        }
    }

    fn parse_name(&mut self) -> Result<&'a str, XmlError> {
        let start = self.pos;
        while let Some(c) = self.peek() {
            if matches!(
                c,
                ' ' | '\t' | '\r' | '\n' | '/' | '>' | '=' | '<' | '"' | '\''
            ) {
                break;
            }
            if c.is_control() {
                return Err(XmlError::new("control character in a name"));
            }
            self.advance(c.len_utf8());
        }
        if self.pos == start {
            return Err(XmlError::new("expected a name"));
        }
        Ok(&self.input[start..self.pos])
    }

    /// Skips the prolog/epilog: whitespace, comments and processing
    /// instructions. A DOCTYPE is always an error.
    fn skip_misc(&mut self) -> Result<(), XmlError> {
        loop {
            self.skip_ws();
            if self.starts_with("<!--") {
                self.skip_comment()?;
            } else if self.starts_with("<?") {
                self.parse_pi()?;
            } else if self.starts_with("<!") {
                return Err(XmlError::new(
                    "DOCTYPE and markup declarations are not allowed",
                ));
            } else {
                return Ok(());
            }
        }
    }

    fn skip_comment(&mut self) -> Result<(), XmlError> {
        self.advance(4);
        let end = self
            .rest()
            .find("-->")
            .ok_or_else(|| XmlError::new("unterminated comment"))?;
        self.advance(end + 3);
        Ok(())
    }

    fn parse_pi(&mut self) -> Result<(&'a str, &'a str), XmlError> {
        self.advance(2);
        let target = self.parse_name()?;
        let end = self
            .rest()
            .find("?>")
            .ok_or_else(|| XmlError::new("unterminated processing instruction"))?;
        let raw = &self.rest()[..end];
        let data = raw.trim_start_matches([' ', '\t', '\r', '\n']);
        self.advance(end + 2);
        Ok((target, data))
    }

    fn parse_element(
        &mut self,
        parent_scope: &[(Option<String>, String)],
    ) -> Result<Element, XmlError> {
        if self.depth >= MAX_DEPTH {
            return Err(XmlError::new("document nests too deeply"));
        }
        self.depth += 1;
        let result = self.parse_element_inner(parent_scope);
        self.depth -= 1;
        result
    }

    fn parse_element_inner(
        &mut self,
        parent_scope: &[(Option<String>, String)],
    ) -> Result<Element, XmlError> {
        if !self.starts_with("<")
            || self.starts_with("</")
            || self.starts_with("<!")
            || self.starts_with("<?")
        {
            return Err(XmlError::new("expected an element"));
        }
        self.advance(1);
        let qname = self.parse_name()?.to_owned();

        let mut raw_attrs: Vec<(String, String)> = Vec::new();
        let self_closing;
        loop {
            self.skip_ws();
            if self.starts_with("/>") {
                self.advance(2);
                self_closing = true;
                break;
            }
            if self.starts_with(">") {
                self.advance(1);
                self_closing = false;
                break;
            }
            let name = self.parse_name()?.to_owned();
            if raw_attrs.iter().any(|(existing, _)| existing == &name) {
                return Err(XmlError::new("duplicate attribute"));
            }
            self.skip_ws();
            if !self.starts_with("=") {
                return Err(XmlError::new("attribute without '='"));
            }
            self.advance(1);
            self.skip_ws();
            let quote = match self.peek() {
                Some(c @ ('"' | '\'')) => c,
                _ => return Err(XmlError::new("attribute value must be quoted")),
            };
            self.advance(1);
            let end = self
                .rest()
                .find(quote)
                .ok_or_else(|| XmlError::new("unterminated attribute value"))?;
            let value = normalize(&self.rest()[..end], true)?;
            self.advance(end + 1);
            raw_attrs.push((name, value));
        }

        let mut ns_decls: Vec<(Option<String>, String)> = Vec::new();
        let mut attrs: Vec<Attr> = Vec::new();
        for (name, value) in raw_attrs {
            if name == "xmlns" {
                ns_decls.push((None, value));
            } else if let Some(prefix) = name.strip_prefix("xmlns:") {
                if prefix.is_empty() || prefix == "xmlns" {
                    return Err(XmlError::new("invalid namespace declaration"));
                }
                ns_decls.push((Some(prefix.to_owned()), value));
            } else {
                let (prefix, local) = split_name(&name)?;
                attrs.push(Attr {
                    qname: name,
                    prefix,
                    local,
                    ns: None,
                    value,
                });
            }
        }

        let mut scope = parent_scope.to_vec();
        for (prefix, uri) in &ns_decls {
            if prefix.is_some() && uri.is_empty() {
                return Err(XmlError::new("a namespace prefix cannot be undeclared"));
            }
            if let Some(slot) = scope.iter_mut().find(|(existing, _)| existing == prefix) {
                slot.1 = uri.clone();
            } else {
                scope.push((prefix.clone(), uri.clone()));
            }
        }

        let (prefix, local) = split_name(&qname)?;
        if prefix.as_deref() == Some("xmlns") {
            return Err(XmlError::new("elements cannot use the xmlns prefix"));
        }
        let ns = element_namespace(&scope, prefix.as_deref())?;
        for attr in &mut attrs {
            attr.ns = match attr.prefix.as_deref() {
                None => None,
                Some("xml") => Some(XML_NS.to_owned()),
                Some(attr_prefix) => Some(
                    scope
                        .iter()
                        .rev()
                        .find(|(existing, _)| existing.as_deref() == Some(attr_prefix))
                        .map(|(_, uri)| uri.clone())
                        .ok_or_else(|| XmlError::new("unbound attribute namespace prefix"))?,
                ),
            };
        }
        for (index, attr) in attrs.iter().enumerate() {
            if attrs[..index]
                .iter()
                .any(|other| other.ns == attr.ns && other.local == attr.local)
            {
                return Err(XmlError::new("duplicate attribute"));
            }
        }

        let seq = self.next_seq;
        self.next_seq += 1;

        let mut children = Vec::new();
        if !self_closing {
            loop {
                if self.pos >= self.input.len() {
                    return Err(XmlError::new("unexpected end of input"));
                }
                if self.starts_with("</") {
                    self.advance(2);
                    let close = self.parse_name()?;
                    if close != qname {
                        return Err(XmlError::new("mismatched closing tag"));
                    }
                    self.skip_ws();
                    if !self.starts_with(">") {
                        return Err(XmlError::new("malformed closing tag"));
                    }
                    self.advance(1);
                    break;
                } else if self.starts_with("<!--") {
                    self.skip_comment()?;
                } else if self.starts_with("<![CDATA[") {
                    self.advance(9);
                    let end = self
                        .rest()
                        .find("]]>")
                        .ok_or_else(|| XmlError::new("unterminated CDATA section"))?;
                    let text = normalize_literal(&self.rest()[..end]);
                    self.advance(end + 3);
                    if !text.is_empty() {
                        children.push(Node::Text(text));
                    }
                } else if self.starts_with("<?") {
                    let (target, data) = self.parse_pi()?;
                    if target != "xml" {
                        children.push(Node::Pi {
                            target: target.to_owned(),
                            data: data.to_owned(),
                        });
                    }
                } else if self.starts_with("<!") {
                    return Err(XmlError::new(
                        "markup declarations are not allowed inside elements",
                    ));
                } else if self.starts_with("<") {
                    children.push(Node::Element(self.parse_element(&scope)?));
                } else {
                    let end = self
                        .rest()
                        .find('<')
                        .ok_or_else(|| XmlError::new("unterminated element"))?;
                    let text = normalize(&self.rest()[..end], false)?;
                    self.advance(end);
                    if !text.is_empty() {
                        children.push(Node::Text(text));
                    }
                }
            }
        }

        Ok(Element {
            qname,
            prefix,
            local,
            ns,
            attrs,
            ns_decls,
            scope,
            children,
            seq,
        })
    }
}

fn split_name(qname: &str) -> Result<(Option<String>, String), XmlError> {
    let mut parts = qname.split(':');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(local), None, _) if !local.is_empty() => Ok((None, local.to_owned())),
        (Some(prefix), Some(local), None) if !prefix.is_empty() && !local.is_empty() => {
            Ok((Some(prefix.to_owned()), local.to_owned()))
        }
        _ => Err(XmlError::new("invalid qualified name")),
    }
}

fn element_namespace(
    scope: &[(Option<String>, String)],
    prefix: Option<&str>,
) -> Result<Option<String>, XmlError> {
    match prefix {
        Some("xml") => Ok(Some(XML_NS.to_owned())),
        Some(prefix) => scope
            .iter()
            .rev()
            .find(|(existing, _)| existing.as_deref() == Some(prefix))
            .map(|(_, uri)| Some(uri.clone()))
            .ok_or_else(|| XmlError::new("unbound element namespace prefix")),
        None => Ok(scope
            .iter()
            .rev()
            .find(|(existing, _)| existing.is_none())
            .map(|(_, uri)| uri.clone())
            .filter(|uri| !uri.is_empty())),
    }
}

/// Expands the predefined entities and character references, validates
/// characters and (for attributes) applies XML attribute-value normalization.
fn normalize(raw: &str, attr: bool) -> Result<String, XmlError> {
    let mut out = String::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        let c = raw[i..].chars().next().expect("index is in bounds");
        match c {
            '\r' => {
                i += 1;
                if raw[i..].starts_with('\n') {
                    i += 1;
                }
                out.push(if attr { ' ' } else { '\n' });
            }
            '\n' | '\t' if attr => {
                out.push(' ');
                i += 1;
            }
            '&' => {
                let semi = raw[i..]
                    .find(';')
                    .ok_or_else(|| XmlError::new("unterminated entity reference"))?;
                let name = &raw[i + 1..i + semi];
                let ch = match name {
                    "amp" => '&',
                    "lt" => '<',
                    "gt" => '>',
                    "quot" => '"',
                    "apos" => '\'',
                    _ if name.starts_with("#x") => parse_char_ref(&name[2..], 16)?,
                    _ if name.starts_with('#') => parse_char_ref(&name[1..], 10)?,
                    _ => return Err(XmlError::new("unknown entity reference")),
                };
                validate_char(ch)?;
                out.push(ch);
                i += semi + 1;
            }
            _ => {
                validate_char(c)?;
                out.push(c);
                i += c.len_utf8();
            }
        }
    }
    Ok(out)
}

/// CDATA is literal: only line endings are normalized.
fn normalize_literal(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                out.push('\n');
            }
            _ => out.push(c),
        }
    }
    out
}

fn parse_char_ref(digits: &str, radix: u32) -> Result<char, XmlError> {
    let value = u32::from_str_radix(digits, radix)
        .map_err(|_| XmlError::new("invalid character reference"))?;
    char::from_u32(value).ok_or_else(|| XmlError::new("invalid character reference"))
}

fn validate_char(c: char) -> Result<(), XmlError> {
    let ok = matches!(c, '\t' | '\n' | '\r')
        || matches!(c as u32, 0x20..=0xD7FF | 0xE000..=0xFFFD | 0x10000..=0x10FFFF);
    if ok {
        Ok(())
    } else {
        Err(XmlError::new("character not allowed in XML"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_elements_namespaces_and_text() {
        let root = parse(
            r#"<?xml version="1.0"?>
            <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns="urn:default" ID="r1">
              <samlp:Status><samlp:StatusCode Value="ok"/></samlp:Status>
              <Item attr="a &amp; b">hello &lt;world&gt;</Item>
            </samlp:Response>"#,
        )
        .unwrap();
        assert_eq!(root.local, "Response");
        assert_eq!(
            root.ns.as_deref(),
            Some("urn:oasis:names:tc:SAML:2.0:protocol")
        );
        assert_eq!(root.attr("ID"), Some("r1"));
        let item = root.find_child("urn:default", "Item").unwrap();
        assert_eq!(item.attr("attr"), Some("a & b"));
        assert_eq!(item.text(), "hello <world>");
        let status = root
            .find_child("urn:oasis:names:tc:SAML:2.0:protocol", "Status")
            .unwrap();
        assert_eq!(status.children_elements().count(), 1);
    }

    #[test]
    fn attributes_are_normalized_but_character_references_survive() {
        let root = parse("<a x=\"line\nbreak\" y=\"ref&#10;here\" z=\"tab\there\"/>").unwrap();
        assert_eq!(root.attr("x"), Some("line break"));
        assert_eq!(root.attr("y"), Some("ref\nhere"));
        assert_eq!(root.attr("z"), Some("tab here"));
    }

    #[test]
    fn comments_are_dropped_and_cdata_is_literal() {
        let root = parse("<a><!-- gone --><![CDATA[x < y & z]]>tail</a>").unwrap();
        assert_eq!(root.text(), "x < y & ztail");
        assert_eq!(root.children.len(), 2);
    }

    #[test]
    fn default_namespace_can_be_undeclared() {
        let root = parse(r#"<a xmlns="urn:x"><b xmlns=""><c/></b></a>"#).unwrap();
        assert_eq!(root.ns.as_deref(), Some("urn:x"));
        let b = root
            .find_child("", "b")
            .unwrap_or_else(|| root.children_elements().next().unwrap());
        assert_eq!(b.ns, None);
        let c = b.children_elements().next().unwrap();
        assert_eq!(c.ns, None);
    }

    #[test]
    fn doctype_is_rejected() {
        let err =
            parse(r#"<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><a>&xxe;</a>"#)
                .unwrap_err();
        assert_eq!(
            err.to_string(),
            "DOCTYPE and markup declarations are not allowed"
        );
        assert!(parse(r#"<a xmlns=""><!DOCTYPE x></a>"#).is_err());
    }

    #[test]
    fn unknown_entities_are_rejected() {
        assert!(parse("<a>&xxe;</a>").is_err());
        assert!(parse("<a>&#xD800;</a>").is_err());
    }

    #[test]
    fn malformed_documents_are_rejected() {
        for bad in [
            "<a>",
            "<a></b>",
            "<a b></a>",
            "<a b=></a>",
            "<a b='x></a>",
            "<a/>tail",
            "<a/><b/>",
            "",
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn duplicate_attributes_are_rejected() {
        assert!(parse(r#"<a x="1" x="2"/>"#).is_err());
        assert!(parse(r#"<a xmlns:p="urn:p" p:x="1" p:x="2"/>"#).is_err());
    }

    #[test]
    fn nesting_depth_is_capped() {
        let deep = "<a>".repeat(MAX_DEPTH + 1) + &"</a>".repeat(MAX_DEPTH + 1);
        assert!(parse(&deep).is_err());
    }
}
