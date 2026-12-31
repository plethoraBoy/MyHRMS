//! Malware scanning hook for uploaded document content.
//!
//! The default [`NoopScanner`] is honest about doing nothing: it reports
//! [`ScanOutcome::NotScanned`], and stored versions are recorded as
//! `unscanned`. Setting `CLAMAV_HOST` (optionally `CLAMAV_PORT`, default 3310)
//! selects [`ClamAvScanner`], which speaks ClamAV's INSTREAM protocol over
//! plain TCP, so no extra dependency (or clamd client crate) is needed.

use std::fmt;
use std::future::Future;
use std::ops::Deref;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// Bytes sent per INSTREAM chunk.
const STREAM_CHUNK_BYTES: usize = 64 * 1024;
/// Upper bound for the whole ClamAV exchange (connect, send, verdict).
const SCAN_TIMEOUT: Duration = Duration::from_secs(30);
/// ClamAV verdicts are short; anything larger is treated as a protocol error.
const MAX_RESPONSE_BYTES: usize = 8 * 1024;
/// clamd's default INSTREAM port.
const DEFAULT_CLAMAV_PORT: u16 = 3310;

/// What a scanner decided about one piece of content.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScanOutcome {
    /// No scanner inspected the content (the no-op default).
    NotScanned,
    Clean,
    Infected {
        signature: String,
    },
}

impl ScanOutcome {
    /// Value stored in `org.document_versions.scan_status`.
    pub fn status(&self) -> &'static str {
        match self {
            Self::NotScanned => "unscanned",
            Self::Clean => "clean",
            Self::Infected { .. } => "infected",
        }
    }

    /// Engine signature for infected content, empty otherwise.
    pub fn signature(&self) -> &str {
        match self {
            Self::Infected { signature } => signature,
            _ => "",
        }
    }
}

/// A scan that could not produce a verdict. Uploads fail closed on this: the
/// content is not stored when the scanner is configured but unreachable.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanError(pub String);

impl fmt::Display for ScanError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ScanError {}

pub type ScanFuture<'a> = Pin<Box<dyn Future<Output = Result<ScanOutcome, ScanError>> + Send + 'a>>;

/// Hook between an upload and its storage. Implementations must be safe to
/// share across requests (the router holds one in an axum extension).
pub trait MalwareScanner: Send + Sync {
    /// Short engine name for logs.
    fn name(&self) -> &'static str;
    /// Whether content is actually inspected. The no-op default is `false`.
    fn inspects_content(&self) -> bool;
    /// Inspects `content`; an error means no verdict was reached.
    fn scan<'a>(&'a self, content: &'a [u8]) -> ScanFuture<'a>;
}

/// Default scanner: deliberately does nothing and says so.
#[derive(Debug, Default, Clone, Copy)]
pub struct NoopScanner;

impl MalwareScanner for NoopScanner {
    fn name(&self) -> &'static str {
        "noop"
    }

    fn inspects_content(&self) -> bool {
        false
    }

    fn scan<'a>(&'a self, _content: &'a [u8]) -> ScanFuture<'a> {
        Box::pin(async { Ok(ScanOutcome::NotScanned) })
    }
}

/// Where to reach a ClamAV daemon.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClamAvConfig {
    pub host: String,
    pub port: u16,
}

impl ClamAvConfig {
    pub fn new(host: impl Into<String>, port: u16) -> Self {
        Self {
            host: host.into(),
            port,
        }
    }

    /// Reads `CLAMAV_HOST`/`CLAMAV_PORT`. No host means scanning stays off.
    pub fn from_env() -> Option<Self> {
        let host = std::env::var("CLAMAV_HOST").ok()?.trim().to_owned();
        if host.is_empty() {
            return None;
        }
        let port = std::env::var("CLAMAV_PORT")
            .ok()
            .and_then(|value| value.trim().parse().ok())
            .unwrap_or(DEFAULT_CLAMAV_PORT);
        Some(Self { host, port })
    }
}

/// ClamAV over the INSTREAM protocol (plain TCP, no extra dependency).
#[derive(Debug, Clone)]
pub struct ClamAvScanner {
    config: ClamAvConfig,
}

impl ClamAvScanner {
    pub fn new(config: ClamAvConfig) -> Self {
        Self { config }
    }

    async fn exchange(&self, content: &[u8]) -> Result<ScanOutcome, ScanError> {
        let address = format!("{}:{}", self.config.host, self.config.port);
        let scan = async {
            let mut stream = tokio::net::TcpStream::connect(&address)
                .await
                .map_err(|error| ScanError(format!("cannot reach ClamAV at {address}: {error}")))?;
            stream.write_all(b"zINSTREAM\0").await.map_err(|error| {
                ScanError(format!("cannot send to ClamAV at {address}: {error}"))
            })?;
            for chunk in content.chunks(STREAM_CHUNK_BYTES) {
                stream
                    .write_all(&(chunk.len() as u32).to_be_bytes())
                    .await
                    .map_err(|error| {
                        ScanError(format!("cannot send to ClamAV at {address}: {error}"))
                    })?;
                stream.write_all(chunk).await.map_err(|error| {
                    ScanError(format!("cannot send to ClamAV at {address}: {error}"))
                })?;
            }
            // Zero-length chunk terminates the stream.
            stream
                .write_all(&0u32.to_be_bytes())
                .await
                .map_err(|error| {
                    ScanError(format!("cannot send to ClamAV at {address}: {error}"))
                })?;
            // The verdict is NUL-terminated; stop there instead of waiting
            // for clamd to close the connection.
            let mut response = Vec::new();
            let mut buffer = [0u8; 1024];
            loop {
                let read = stream.read(&mut buffer).await.map_err(|error| {
                    ScanError(format!(
                        "cannot read ClamAV verdict from {address}: {error}"
                    ))
                })?;
                if read == 0 {
                    break;
                }
                response.extend_from_slice(&buffer[..read]);
                if response.contains(&0) || response.len() >= MAX_RESPONSE_BYTES {
                    break;
                }
            }
            parse_clamav_response(&response)
        };
        tokio::time::timeout(SCAN_TIMEOUT, scan)
            .await
            .map_err(|_| {
                ScanError(format!(
                    "ClamAV scan timed out after {}s",
                    SCAN_TIMEOUT.as_secs()
                ))
            })?
    }
}

impl MalwareScanner for ClamAvScanner {
    fn name(&self) -> &'static str {
        "clamav"
    }

    fn inspects_content(&self) -> bool {
        true
    }

    fn scan<'a>(&'a self, content: &'a [u8]) -> ScanFuture<'a> {
        Box::pin(self.exchange(content))
    }
}

/// ClamAV replies are NUL-terminated text: `stream: OK`,
/// `stream: <Signature> FOUND` or a human-readable `... ERROR`.
fn parse_clamav_response(raw: &[u8]) -> Result<ScanOutcome, ScanError> {
    let text = String::from_utf8_lossy(raw);
    let text = text.trim_matches(|c: char| c == '\0' || c.is_whitespace());
    if text.is_empty() {
        return Err(ScanError(
            "ClamAV closed the connection without a verdict".into(),
        ));
    }
    if text.ends_with("OK") {
        return Ok(ScanOutcome::Clean);
    }
    if let Some(index) = text.find("FOUND") {
        let signature = text[..index]
            .trim()
            .rsplit(": ")
            .next()
            .unwrap_or("")
            .trim();
        return Ok(ScanOutcome::Infected {
            signature: if signature.is_empty() {
                "unknown".to_owned()
            } else {
                signature.to_owned()
            },
        });
    }
    Err(ScanError(format!("ClamAV scan failed: {text}")))
}

/// Shared, cheaply cloneable scanner handle injected as an axum extension,
/// mirroring [`super::DocumentStorage`].
#[derive(Clone)]
pub struct MalwareScanning(Arc<dyn MalwareScanner>);

impl MalwareScanning {
    pub fn new(scanner: impl MalwareScanner + 'static) -> Self {
        Self(Arc::new(scanner))
    }

    pub fn noop() -> Self {
        Self::new(NoopScanner)
    }

    pub fn clamav(config: ClamAvConfig) -> Self {
        Self::new(ClamAvScanner::new(config))
    }

    /// `CLAMAV_HOST` selects ClamAV; otherwise the honest no-op default.
    /// In production (`APP_ENV=production`, the same switch the JWT config
    /// uses) a missing scanner is a startup failure, not a silent pass:
    /// unscanned documents must never be producible in a real deployment.
    pub fn from_env() -> Self {
        match ClamAvConfig::from_env() {
            Some(config) => {
                tracing::info!(
                    host = %config.host,
                    port = config.port,
                    "document malware scanning enabled (ClamAV)"
                );
                Self::clamav(config)
            }
            None => {
                if is_production_env() {
                    panic!(
                        "CLAMAV_HOST must be set in production: document malware scanning is mandatory"
                    );
                }
                tracing::info!("document malware scanning disabled: CLAMAV_HOST is not set");
                Self::noop()
            }
        }
    }
}

/// Whether this process is a production deployment (`APP_ENV=production`).
/// Shared with callers that must fail closed only in production (the same
/// trust level the JWT secret check already relies on).
pub fn is_production_env() -> bool {
    std::env::var("APP_ENV").as_deref() == Ok("production")
}

impl Deref for MalwareScanning {
    type Target = dyn MalwareScanner;

    fn deref(&self) -> &Self::Target {
        self.0.as_ref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn noop_scanner_reports_not_scanned() {
        let scanner = NoopScanner;
        assert_eq!(scanner.name(), "noop");
        assert!(!scanner.inspects_content());
        let outcome = scanner.scan(b"anything").await.unwrap();
        assert_eq!(outcome, ScanOutcome::NotScanned);
        assert_eq!(outcome.status(), "unscanned");
    }

    #[test]
    fn clamav_verdicts_are_parsed() {
        assert_eq!(
            parse_clamav_response(b"stream: OK\0").unwrap(),
            ScanOutcome::Clean
        );
        assert_eq!(
            parse_clamav_response(b"stream: Win.Test.EICAR_HDB-1 FOUND\0").unwrap(),
            ScanOutcome::Infected {
                signature: "Win.Test.EICAR_HDB-1".into()
            }
        );
        assert!(parse_clamav_response(b"INSTREAM size limit exceeded. ERROR\0").is_err());
        assert!(parse_clamav_response(b"").is_err());
    }

    #[tokio::test]
    async fn clamav_instream_frames_content_and_reads_verdict() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let content = b"pretend this is malicious".to_vec();
        let expected = content.clone();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut command = [0u8; 10];
            socket.read_exact(&mut command).await.unwrap();
            assert_eq!(&command, b"zINSTREAM\0");
            let mut received = Vec::new();
            loop {
                let mut length = [0u8; 4];
                socket.read_exact(&mut length).await.unwrap();
                let length = u32::from_be_bytes(length) as usize;
                if length == 0 {
                    break;
                }
                let mut chunk = vec![0u8; length];
                socket.read_exact(&mut chunk).await.unwrap();
                received.extend_from_slice(&chunk);
            }
            assert_eq!(received, expected);
            socket
                .write_all(b"stream: Test.Signature FOUND\0")
                .await
                .unwrap();
        });
        let scanner = ClamAvScanner::new(ClamAvConfig::new("127.0.0.1", address.port()));
        let outcome = scanner.scan(&content).await.unwrap();
        assert_eq!(
            outcome,
            ScanOutcome::Infected {
                signature: "Test.Signature".into()
            }
        );
        server.await.unwrap();
    }

    #[tokio::test]
    async fn clamav_connection_refused_is_an_error() {
        // Bind then drop to get a port nothing listens on.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let scanner = ClamAvScanner::new(ClamAvConfig::new("127.0.0.1", port));
        assert!(scanner.scan(b"content").await.is_err());
    }
}
