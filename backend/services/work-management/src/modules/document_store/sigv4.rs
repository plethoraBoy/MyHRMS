//! AWS Signature Version 4 query-string authentication (presigned URLs) for
//! S3-compatible object storage, implemented on `sha2` only so the service
//! needs no additional dependency for signing.

use std::time::Duration;

use chrono::{DateTime, Utc};
use sha2::{Digest, Sha256};

const ALGORITHM: &str = "AWS4-HMAC-SHA256";
const SERVICE: &str = "s3";
/// S3 accepts unsigned payloads for presigned URLs: the client supplies the
/// body, so the signer only ever sees the empty/unknown payload.
const UNSIGNED_PAYLOAD: &str = "UNSIGNED-PAYLOAD";
/// S3 rejects presigned URLs that live longer than seven days.
const MAX_EXPIRES_SECONDS: u64 = 7 * 24 * 60 * 60;
const HMAC_BLOCK_SIZE: usize = 64;

pub(crate) struct Credentials<'a> {
    pub access_key: &'a str,
    pub secret_key: &'a str,
    pub region: &'a str,
}

/// Presigns one object request and returns the query string (without the
/// leading `?`). `host` is the URL authority exactly as the client will send
/// it in the `Host` header (including a port when present) and `path` is the
/// absolute, unencoded object path.
pub(crate) fn presign_query(
    method: &str,
    host: &str,
    path: &str,
    expires_in: Duration,
    now: DateTime<Utc>,
    credentials: &Credentials<'_>,
) -> Result<String, String> {
    let expires = expires_in.as_secs();
    if !(1..=MAX_EXPIRES_SECONDS).contains(&expires) {
        return Err(format!(
            "signed URL lifetime must be between 1 and {MAX_EXPIRES_SECONDS} seconds"
        ));
    }
    let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date = now.format("%Y%m%d").to_string();
    let scope = format!("{date}/{}/{SERVICE}/aws4_request", credentials.region);

    let mut params = [
        ("X-Amz-Algorithm", ALGORITHM.to_string()),
        (
            "X-Amz-Credential",
            format!("{}/{scope}", credentials.access_key),
        ),
        ("X-Amz-Date", amz_date.clone()),
        ("X-Amz-Expires", expires.to_string()),
        ("X-Amz-SignedHeaders", "host".to_string()),
    ];
    params.sort_by(|a, b| a.0.cmp(b.0));
    let canonical_query = params
        .iter()
        .map(|(name, value)| format!("{}={}", uri_encode(name), uri_encode(value)))
        .collect::<Vec<_>>()
        .join("&");

    let canonical_request = format!(
        "{method}\n{}\n{canonical_query}\nhost:{host}\n\nhost\n{UNSIGNED_PAYLOAD}",
        encode_path(path)
    );
    let hashed_request = hex(&Sha256::digest(canonical_request.as_bytes()));
    let string_to_sign = format!("{ALGORITHM}\n{amz_date}\n{scope}\n{hashed_request}");
    let signing_key = signing_key(credentials.secret_key, &date, credentials.region);
    let signature = hex(&hmac_sha256(&signing_key, string_to_sign.as_bytes()));
    Ok(format!("{canonical_query}&X-Amz-Signature={signature}"))
}

/// RFC 3986 percent-encoding of one path segment (unreserved characters stay
/// literal, everything else becomes uppercase `%XX`). `/` is encoded too, so
/// callers encode segment by segment via [`encode_path`].
pub(crate) fn uri_encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(char::from(byte));
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/// Encodes an absolute path while keeping the `/` separators.
pub(crate) fn encode_path(path: &str) -> String {
    path.split('/')
        .map(uri_encode)
        .collect::<Vec<_>>()
        .join("/")
}

fn signing_key(secret_key: &str, date: &str, region: &str) -> [u8; 32] {
    let date_key = hmac_sha256(format!("AWS4{secret_key}").as_bytes(), date.as_bytes());
    let region_key = hmac_sha256(&date_key, region.as_bytes());
    let service_key = hmac_sha256(&region_key, SERVICE.as_bytes());
    hmac_sha256(&service_key, b"aws4_request")
}

/// HMAC-SHA256 (RFC 2104) built from `sha2`, which is already a workspace
/// dependency. Keys longer than the 64-byte block are hashed first.
pub(crate) fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    let mut block = [0u8; HMAC_BLOCK_SIZE];
    if key.len() > HMAC_BLOCK_SIZE {
        block[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(block.map(|byte| byte ^ 0x36));
    inner.update(message);
    let inner_digest = inner.finalize();
    let mut outer = Sha256::new();
    outer.update(block.map(|byte| byte ^ 0x5c));
    outer.update(inner_digest);
    let digest = outer.finalize();
    let mut result = [0u8; 32];
    result.copy_from_slice(&digest);
    result
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(char::from(DIGITS[usize::from(byte >> 4)]));
        out.push(char::from(DIGITS[usize::from(byte & 0x0f)]));
    }
    out
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    fn at_midnight(year: i32, month: u32, day: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(year, month, day, 0, 0, 0).unwrap()
    }

    /// RFC 4231 test cases 2 and 3.
    #[test]
    fn hmac_sha256_matches_rfc4231_vectors() {
        assert_eq!(
            hex(&hmac_sha256(b"Jefe", b"what do ya want for nothing?")),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
        assert_eq!(
            hex(&hmac_sha256(&[0xaa; 20], &[0xdd; 50])),
            "773ea91e36800e46854db8ebd09181a72959098b3ef8c122d9635514ced565fe"
        );
    }

    #[test]
    fn long_keys_are_hashed_before_padding() {
        // RFC 4231 test case 6: 131-byte key.
        let key = [0xaa; 131];
        let data = b"Test Using Larger Than Block-Size Key - Hash Key First";
        assert_eq!(
            hex(&hmac_sha256(&key, data)),
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
    }

    /// The presigned-URL example from AWS's "Authenticating Requests: Using
    /// Query Parameters" documentation: GET /test.txt on
    /// examplebucket.s3.amazonaws.com, 24 May 2013, 24 hour expiry.
    #[test]
    fn presigned_url_matches_aws_documented_vector() {
        let query = presign_query(
            "GET",
            "examplebucket.s3.amazonaws.com",
            "/test.txt",
            Duration::from_secs(86_400),
            at_midnight(2013, 5, 24),
            &Credentials {
                access_key: "AKIAIOSFODNN7EXAMPLE",
                secret_key: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
                region: "us-east-1",
            },
        )
        .unwrap();
        assert_eq!(
            query,
            "X-Amz-Algorithm=AWS4-HMAC-SHA256\
             &X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request\
             &X-Amz-Date=20130524T000000Z\
             &X-Amz-Expires=86400\
             &X-Amz-SignedHeaders=host\
             &X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"
        );
    }

    #[test]
    fn presigning_is_deterministic_for_a_fixed_clock() {
        let credentials = Credentials {
            access_key: "key",
            secret_key: "secret",
            region: "eu-central-1",
        };
        let now = at_midnight(2026, 1, 2);
        let first = presign_query(
            "PUT",
            "minio.local:9000",
            "/docs/tenant/1/a.pdf",
            Duration::from_secs(900),
            now,
            &credentials,
        )
        .unwrap();
        let second = presign_query(
            "PUT",
            "minio.local:9000",
            "/docs/tenant/1/a.pdf",
            Duration::from_secs(900),
            now,
            &credentials,
        )
        .unwrap();
        assert_eq!(first, second);
        assert!(
            first.contains("X-Amz-Credential=key%2F20260102%2Feu-central-1%2Fs3%2Faws4_request")
        );
    }

    #[test]
    fn expires_outside_the_s3_window_are_rejected() {
        let credentials = Credentials {
            access_key: "key",
            secret_key: "secret",
            region: "us-east-1",
        };
        assert!(
            presign_query(
                "GET",
                "host",
                "/k",
                Duration::ZERO,
                Utc::now(),
                &credentials
            )
            .is_err()
        );
        assert!(
            presign_query(
                "GET",
                "host",
                "/k",
                Duration::from_secs(MAX_EXPIRES_SECONDS + 1),
                Utc::now(),
                &credentials
            )
            .is_err()
        );
    }

    #[test]
    fn encoding_keeps_unreserved_characters_only() {
        assert_eq!(uri_encode("a-b_c.d~e"), "a-b_c.d~e");
        assert_eq!(uri_encode("a b/c+d"), "a%20b%2Fc%2Bd");
        assert_eq!(encode_path("/bucket/tenant x/v1"), "/bucket/tenant%20x/v1");
    }
}
