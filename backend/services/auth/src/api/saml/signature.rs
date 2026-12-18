//! XML digital signatures (XMLDSig) over SAML messages.
//!
//! Restricted to the algorithms SAML identity providers actually use:
//! enveloped RSA signatures (SHA-256/384/512) with exclusive or inclusive
//! C14N. SHA-1, HMAC and any transform beyond enveloped-signature + C14N are
//! rejected. The configured IdP certificate is the only key ever trusted;
//! KeyInfo embedded in the message is ignored.

use jsonwebtoken::{Algorithm, DecodingKey};
use sha2::{Digest, Sha256, Sha384, Sha512};

use super::c14n::{Mode as C14nMode, canonicalize};
use super::codec::{b64_decode, b64_encode_url_nopad};
use super::xml::Element;

pub(super) const DSIG_NS: &str = "http://www.w3.org/2000/09/xmldsig#";
const EXC_C14N_NS: &str = "http://www.w3.org/2001/10/xml-exc-c14n#";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct SignatureError(&'static str);

impl SignatureError {
    fn new(message: &'static str) -> Self {
        Self(message)
    }
}

impl std::fmt::Display for SignatureError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

/// Which elements of the message carry a verified signature.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct VerifiedSignatures {
    pub response: bool,
    /// Sequence numbers of assertions with a verified signature.
    pub assertions: Vec<usize>,
}

impl VerifiedSignatures {
    pub fn any(&self) -> bool {
        self.response || !self.assertions.is_empty()
    }

    pub fn covers(&self, assertion: usize) -> bool {
        self.response || self.assertions.contains(&assertion)
    }
}

/// Builds the verification key from the configured IdP certificate. The
/// certificate (or a bare RSA public key) must be PEM encoded; only RSA is
/// supported.
pub(super) fn decoding_key(pem: &str) -> Result<DecodingKey, SignatureError> {
    DecodingKey::from_rsa_pem(pem.as_bytes())
        .map_err(|_| SignatureError::new("invalid SAML IdP certificate"))
}

/// Verifies every `ds:Signature` that is a direct child of the Response or of
/// one of its Assertions, and reports which elements are covered. At least one
/// signature must be present and valid.
pub(super) fn verify_enveloped_signatures(
    root: &Element,
    assertion_ns: &str,
    key: &DecodingKey,
) -> Result<VerifiedSignatures, SignatureError> {
    reject_duplicate_ids(root)?;
    let mut verified = VerifiedSignatures::default();
    for signature in root.find_children(DSIG_NS, "Signature") {
        verify_signature(root, signature, root, key)?;
        verified.response = true;
    }
    for assertion in root.find_children(assertion_ns, "Assertion") {
        for signature in assertion.find_children(DSIG_NS, "Signature") {
            verify_signature(root, signature, assertion, key)?;
            verified.assertions.push(assertion.seq);
        }
    }
    if !verified.any() {
        return Err(SignatureError::new("the SAML message is not signed"));
    }
    Ok(verified)
}

/// Rejects duplicate ID attributes anywhere in the document: a duplicated ID
/// is the basis of signature-wrapping attacks.
fn reject_duplicate_ids(root: &Element) -> Result<(), SignatureError> {
    let mut elements = Vec::new();
    root.walk(&mut elements);
    let mut seen: Vec<&str> = Vec::new();
    for element in elements {
        for attr in &element.attrs {
            if attr.ns.is_none() && matches!(attr.local.as_str(), "ID" | "Id" | "id") {
                if seen.contains(&attr.value.as_str()) {
                    return Err(SignatureError::new("duplicate ID attribute"));
                }
                seen.push(&attr.value);
            }
        }
    }
    Ok(())
}

fn find_by_id<'a>(root: &'a Element, id: &str) -> Option<&'a Element> {
    let mut elements = Vec::new();
    root.walk(&mut elements);
    let mut found = None;
    for element in elements {
        let has_id = element.attrs.iter().any(|attr| {
            attr.ns.is_none()
                && matches!(attr.local.as_str(), "ID" | "Id" | "id")
                && attr.value == id
        });
        if has_id {
            if found.is_some() {
                return None; // ambiguous
            }
            found = Some(element);
        }
    }
    found
}

fn verify_signature(
    root: &Element,
    signature: &Element,
    signed_owner: &Element,
    key: &DecodingKey,
) -> Result<(), SignatureError> {
    let signed_info = signature
        .find_child(DSIG_NS, "SignedInfo")
        .ok_or_else(|| SignatureError::new("Signature without SignedInfo"))?;
    let signature_value = signature
        .find_child(DSIG_NS, "SignatureValue")
        .ok_or_else(|| SignatureError::new("Signature without SignatureValue"))?;
    let signature_bytes = b64_decode(&signature_value.text())
        .map_err(|_| SignatureError::new("invalid SignatureValue"))?;
    let algorithm = signature_algorithm(signed_info)?;

    let method = signed_info
        .find_child(DSIG_NS, "CanonicalizationMethod")
        .ok_or_else(|| SignatureError::new("SignedInfo without CanonicalizationMethod"))?;
    let mode = c14n_mode(method)?;
    let signed_info_c14n = canonicalize(signed_info, &mode, None);

    let valid = jsonwebtoken::crypto::verify(
        &b64_encode_url_nopad(&signature_bytes),
        signed_info_c14n.as_bytes(),
        key,
        algorithm,
    )
    .map_err(|_| SignatureError::new("SignatureValue could not be checked"))?;
    if !valid {
        return Err(SignatureError::new(
            "SignatureValue does not match SignedInfo",
        ));
    }

    let references: Vec<&Element> = signed_info.find_children(DSIG_NS, "Reference").collect();
    if references.is_empty() {
        return Err(SignatureError::new("SignedInfo without Reference"));
    }
    for reference in references {
        verify_reference(root, signature, signed_owner, reference)?;
    }
    Ok(())
}

fn verify_reference(
    root: &Element,
    signature: &Element,
    signed_owner: &Element,
    reference: &Element,
) -> Result<(), SignatureError> {
    let uri = reference
        .attr("URI")
        .ok_or_else(|| SignatureError::new("Reference without URI"))?;
    let id = uri
        .strip_prefix('#')
        .ok_or_else(|| SignatureError::new("only same-document references are supported"))?;
    let target = find_by_id(root, id)
        .ok_or_else(|| SignatureError::new("Reference does not resolve to exactly one element"))?;
    if target.seq != signed_owner.seq {
        return Err(SignatureError::new(
            "Reference does not cover the element carrying the signature",
        ));
    }

    let mut enveloped = false;
    let mut mode: Option<C14nMode> = None;
    if let Some(transforms) = reference.find_child(DSIG_NS, "Transforms") {
        for transform in transforms.find_children(DSIG_NS, "Transform") {
            let algorithm = transform
                .attr("Algorithm")
                .ok_or_else(|| SignatureError::new("Transform without Algorithm"))?;
            match algorithm {
                "http://www.w3.org/2000/09/xmldsig#enveloped-signature" => enveloped = true,
                EXC_C14N_NS => {
                    let mut c14n = C14nMode::exclusive();
                    c14n.inclusive_prefixes = inclusive_prefixes(transform);
                    mode = Some(c14n);
                }
                "http://www.w3.org/TR/2001/REC-xml-c14n-20010315" => {
                    let mut c14n = C14nMode::inclusive();
                    c14n.inclusive_prefixes = inclusive_prefixes(transform);
                    mode = Some(c14n);
                }
                _ => return Err(SignatureError::new("unsupported Reference transform")),
            }
        }
    }
    if !enveloped {
        return Err(SignatureError::new(
            "Reference is not an enveloped-signature transform",
        ));
    }
    let mode = mode.ok_or_else(|| SignatureError::new("Reference without C14N transform"))?;

    let digest_method = reference
        .find_child(DSIG_NS, "DigestMethod")
        .and_then(|element| element.attr("Algorithm"))
        .ok_or_else(|| SignatureError::new("Reference without DigestMethod"))?;
    let expected = reference
        .find_child(DSIG_NS, "DigestValue")
        .ok_or_else(|| SignatureError::new("Reference without DigestValue"))?;
    let expected =
        b64_decode(&expected.text()).map_err(|_| SignatureError::new("invalid DigestValue"))?;

    let canonical = canonicalize(target, &mode, Some(signature.seq));
    let actual: Vec<u8> = match digest_method {
        "http://www.w3.org/2001/04/xmlenc#sha256" => Sha256::digest(canonical.as_bytes()).to_vec(),
        "http://www.w3.org/2001/04/xmldsig-more#sha384" => {
            Sha384::digest(canonical.as_bytes()).to_vec()
        }
        "http://www.w3.org/2001/04/xmlenc#sha512" => Sha512::digest(canonical.as_bytes()).to_vec(),
        _ => return Err(SignatureError::new("unsupported DigestMethod")),
    };
    if actual != expected {
        return Err(SignatureError::new(
            "DigestValue does not match the referenced content",
        ));
    }
    Ok(())
}

fn c14n_mode(method: &Element) -> Result<C14nMode, SignatureError> {
    let algorithm = method
        .attr("Algorithm")
        .ok_or_else(|| SignatureError::new("CanonicalizationMethod without Algorithm"))?;
    match algorithm {
        EXC_C14N_NS => {
            let mut mode = C14nMode::exclusive();
            mode.inclusive_prefixes = inclusive_prefixes(method);
            Ok(mode)
        }
        "http://www.w3.org/TR/2001/REC-xml-c14n-20010315" => {
            let mut mode = C14nMode::inclusive();
            mode.inclusive_prefixes = inclusive_prefixes(method);
            Ok(mode)
        }
        _ => Err(SignatureError::new("unsupported CanonicalizationMethod")),
    }
}

fn inclusive_prefixes(element: &Element) -> Vec<String> {
    element
        .find_child(EXC_C14N_NS, "InclusiveNamespaces")
        .and_then(|namespaces| namespaces.attr("PrefixList"))
        .map(|list| list.split_whitespace().map(str::to_owned).collect())
        .unwrap_or_default()
}

fn signature_algorithm(signed_info: &Element) -> Result<Algorithm, SignatureError> {
    let algorithm = signed_info
        .find_child(DSIG_NS, "SignatureMethod")
        .and_then(|method| method.attr("Algorithm"))
        .ok_or_else(|| SignatureError::new("SignedInfo without SignatureMethod"))?;
    match algorithm {
        "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256" => Ok(Algorithm::RS256),
        "http://www.w3.org/2001/04/xmldsig-more#rsa-sha384" => Ok(Algorithm::RS384),
        "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512" => Ok(Algorithm::RS512),
        _ => Err(SignatureError::new("unsupported SignatureMethod")),
    }
}
