//! SSRF-safe outbound webhook delivery.
//!
//! An integration endpoint is operator-supplied and therefore untrusted: it
//! must never reach loopback, private, link-local or cloud-metadata addresses.
//! The host is resolved once, every resolved address is checked, and the
//! validated address is pinned for the request so DNS cannot be rebound between
//! the check and the connect. Redirects are disabled (a redirect could point at
//! a blocked destination).

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};

use hrms_common::{ApiError, ApiResult};

/// Parses an endpoint and rejects anything that is not a plain public http(s)
/// URL. Name resolution happens at delivery time.
pub fn parse_endpoint(endpoint: &str) -> ApiResult<reqwest::Url> {
    let url = reqwest::Url::parse(endpoint)
        .map_err(|_| ApiError::Validation("invalid webhook endpoint".into()))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(ApiError::Validation("endpoint must be http(s)".into()));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(ApiError::Validation(
            "endpoint must not contain credentials".into(),
        ));
    }
    let host = url
        .host_str()
        .ok_or_else(|| ApiError::Validation("endpoint needs a host".into()))?;
    if let Ok(ip) = host.parse::<IpAddr>()
        && !is_public_ip(ip)
    {
        return Err(ApiError::Validation(
            "endpoint must not point at a private address".into(),
        ));
    }
    Ok(url)
}

/// True only for addresses reachable on the public internet.
pub fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => is_public_v6(v6),
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    !(ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_documentation()
        || o[0] == 0
        || (o[0] == 100 && (64..=127).contains(&o[1])) // carrier-grade NAT
        || (o[0] == 192 && o[1] == 0 && o[2] == 0)
        || (o[0] == 198 && (o[1] == 18 || o[1] == 19)) // benchmarking
        || o[0] >= 240) // reserved
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    if ip.is_loopback() || ip.is_unspecified() {
        return false;
    }
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_public_v4(v4);
    }
    let s = ip.segments();
    !((s[0] & 0xfe00) == 0xfc00 // unique local fc00::/7
        || (s[0] & 0xffc0) == 0xfe80 // link local fe80::/10
        || (s[0] & 0xffc0) == 0xfec0 // site local
        || (s[0] == 0x2001 && s[1] == 0x0db8)) // documentation
}

fn ensure_public(addr: SocketAddr) -> Result<(), String> {
    if is_public_ip(addr.ip()) {
        Ok(())
    } else {
        Err(format!(
            "endpoint resolves to a non-public address ({})",
            addr.ip()
        ))
    }
}

/// Posts a webhook to a validated endpoint. Errors are strings because callers
/// persist them as delivery diagnostics.
pub async fn deliver(
    url: &reqwest::Url,
    body: String,
    headers: Vec<(String, String)>,
) -> Result<reqwest::Response, String> {
    let host = url
        .host_str()
        .ok_or_else(|| "endpoint has no host".to_string())?
        .to_string();
    let port = url
        .port_or_known_default()
        .ok_or_else(|| "endpoint has no port".to_string())?;
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), port))
        .await
        .map_err(|e| format!("endpoint host does not resolve: {e}"))?
        .collect();
    if addrs.is_empty() {
        return Err("endpoint host does not resolve".into());
    }
    for addr in &addrs {
        ensure_public(*addr)?;
    }
    // Pin the checked address: a second DNS answer cannot redirect the connect.
    let pinned = addrs[0];
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(10))
        .resolve(&host, pinned)
        .build()
        .map_err(|e| format!("http client error: {e}"))?;
    let mut request = client.post(url.clone()).body(body);
    for (name, value) in headers {
        request = request.header(name, value);
    }
    request.send().await.map_err(|e| {
        tracing::warn!(error = %e, "webhook delivery failed");
        e.to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_non_public_addresses() {
        for ip in [
            "127.0.0.1",
            "10.0.0.1",
            "172.16.4.5",
            "192.168.1.1",
            "169.254.169.254",
            "0.0.0.0",
            "100.64.0.1",
            "::1",
            "fc00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
        ] {
            assert!(!is_public_ip(ip.parse().unwrap()), "{ip} must be rejected");
        }
        for ip in ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"] {
            assert!(is_public_ip(ip.parse().unwrap()), "{ip} must be allowed");
        }
    }

    #[test]
    fn endpoint_must_be_plain_http() {
        assert!(parse_endpoint("http://example.com/hook").is_ok());
        assert!(parse_endpoint("https://example.com/hook").is_ok());
        assert!(parse_endpoint("file:///etc/passwd").is_err());
        assert!(parse_endpoint("http://user:pass@example.com").is_err());
        assert!(parse_endpoint("http://127.0.0.1/hook").is_err());
        assert!(parse_endpoint("not a url").is_err());
    }
}
