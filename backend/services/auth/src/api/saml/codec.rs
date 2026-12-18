//! Small codecs SAML needs that the workspace does not otherwise provide:
//! standard base64 (RFC 4648) and a stored-block DEFLATE stream for the
//! HTTP-Redirect binding.
//!
//! No XML or SAML crate is a workspace dependency, so both are implemented
//! here. The deflate encoder emits only stored (uncompressed) blocks: a valid
//! RFC 1951 stream that any inflater accepts, at the cost of no compression.

const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Standard base64 with padding.
pub(super) fn b64_encode(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = chunk.get(1).copied().map(u32::from).unwrap_or(0);
        let b2 = chunk.get(2).copied().map(u32::from).unwrap_or(0);
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(char::from(ALPHABET[(triple >> 18) as usize & 0x3f]));
        out.push(char::from(ALPHABET[(triple >> 12) as usize & 0x3f]));
        if chunk.len() > 1 {
            out.push(char::from(ALPHABET[(triple >> 6) as usize & 0x3f]));
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(char::from(ALPHABET[triple as usize & 0x3f]));
        } else {
            out.push('=');
        }
    }
    out
}

/// URL-safe base64 without padding, the encoding `jsonwebtoken` expects for
/// raw signatures.
pub(super) fn b64_encode_url_nopad(input: &[u8]) -> String {
    b64_encode(input)
        .trim_end_matches('=')
        .replace('+', "-")
        .replace('/', "_")
}

/// Standard base64; padding is optional and ASCII whitespace is ignored.
pub(super) fn b64_decode(input: &str) -> Result<Vec<u8>, &'static str> {
    let mut out = Vec::with_capacity(input.len() / 4 * 3);
    let mut buffer: u32 = 0;
    let mut bits: u32 = 0;
    let mut padding = 0usize;
    for byte in input.bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => {
                padding += 1;
                continue;
            }
            b' ' | b'\t' | b'\r' | b'\n' => continue,
            _ => return Err("invalid base64 character"),
        };
        if padding > 0 {
            return Err("base64 data after padding");
        }
        buffer = (buffer << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
        }
    }
    // A single dangling sextet can never be a valid encoding.
    if bits >= 6 {
        return Err("truncated base64");
    }
    Ok(out)
}

/// Raw DEFLATE (RFC 1951) made of stored blocks only.
pub(super) fn deflate_stored(input: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(input.len() + input.len() / 65_535 * 5 + 5);
    if input.is_empty() {
        out.extend_from_slice(&[0x01, 0x00, 0x00, 0xff, 0xff]);
        return out;
    }
    for (index, chunk) in input.chunks(65_535).enumerate() {
        let last = (index + 1) * 65_535 >= input.len();
        out.push(if last { 0x01 } else { 0x00 });
        let len = chunk.len() as u16;
        out.extend_from_slice(&len.to_le_bytes());
        out.extend_from_slice(&(!len).to_le_bytes());
        out.extend_from_slice(chunk);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_round_trips_every_length_modulo_three() {
        for len in 0..10 {
            let input: Vec<u8> = (0..len).map(|i| (i * 37 % 256) as u8).collect();
            let encoded = b64_encode(&input);
            assert_eq!(b64_decode(&encoded).unwrap(), input);
        }
        assert_eq!(
            b64_encode(b"any carnal pleasure."),
            "YW55IGNhcm5hbCBwbGVhc3VyZS4="
        );
        assert_eq!(
            b64_decode("YW55IGNhcm5hbCBwbGVhc3VyZS4").unwrap(),
            b"any carnal pleasure."
        );
    }

    #[test]
    fn base64_rejects_garbage() {
        assert!(b64_decode("!!!!").is_err());
        assert!(b64_decode("QQ=A").is_err());
        assert!(b64_decode("Q").is_err());
    }

    #[test]
    fn url_safe_encoding_drops_padding() {
        assert_eq!(b64_encode_url_nopad(&[0xfb, 0xff]), "-_8");
    }

    #[test]
    fn deflate_stored_embeds_the_payload_verbatim() {
        let payload = b"<samlp:AuthnRequest ID=\"_abc\"/>";
        let stream = deflate_stored(payload);
        // Stored blocks carry the raw bytes, so the payload appears unchanged.
        assert!(
            stream
                .windows(payload.len())
                .any(|window| window == payload)
        );
        // Final block flag plus LEN/NLEN pair at the front.
        assert_eq!(stream[0], 0x01);
        assert_eq!(
            u16::from_le_bytes([stream[1], stream[2]]) as usize,
            payload.len()
        );
    }

    #[test]
    fn deflate_stored_handles_empty_and_large_inputs() {
        assert_eq!(deflate_stored(&[]), vec![0x01, 0x00, 0x00, 0xff, 0xff]);
        let big = vec![7u8; 70_000];
        let stream = deflate_stored(&big);
        // Two stored blocks: first chunk of 65535 bytes, then the remainder.
        assert_eq!(stream[0], 0x00);
        assert_eq!(stream[5..5 + 65_535], big[..65_535]);
        assert_eq!(stream[65_535 + 10..], big[65_535..]);
    }
}
