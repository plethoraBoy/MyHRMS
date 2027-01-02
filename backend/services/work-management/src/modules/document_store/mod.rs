//! Document binary storage abstraction.
//!
//! The default store keeps document content as `bytea` rows in the tenant
//! database (`org.document_versions.content`), exactly as the documents module
//! always has. An S3-compatible store can be selected with
//! `DOCUMENT_STORAGE=s3` plus `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY` and
//! `S3_SECRET_KEY` (optional `S3_REGION`, default `us-east-1`); without that
//! configuration the service stays on Postgres so local development never
//! needs external credentials.
//!
//! The S3 store prepares tenant-prefixed object keys and AWS Signature V4
//! presigned PUT/GET URLs. Moving the actual binaries out of `bytea` needs a
//! schema change (the `content` column is `NOT NULL`) and a backfill job, so
//! the existing upload/download handlers remain the only content path for now.
//! Credentials are read from the environment. Malware scanning of uploaded
//! content lives beside the storage abstraction in [`scanner`]: the default is
//! an honest no-op, ClamAV is used when `CLAMAV_HOST` is configured.

use std::ops::Deref;
use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;
use hrms_common::{ApiError, ApiResult};
use serde::Serialize;
use uuid::Uuid;

mod scanner;
mod sigv4;

pub use scanner::{
    ClamAvConfig, ClamAvScanner, MalwareScanner, MalwareScanning, NoopScanner, ScanError,
    ScanFuture, ScanOutcome, is_production_env,
};
use sigv4::Credentials;

/// Backend that holds document binaries.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StorageBackend {
    Postgres,
    S3,
}

impl StorageBackend {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Postgres => "postgres",
            Self::S3 => "s3",
        }
    }
}

/// A short-lived URL a client can use to transfer one document version
/// directly with the object store.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PresignedUrl {
    pub url: String,
    pub method: String,
    pub expires_in_seconds: u64,
    pub storage: String,
}

/// Canonical tenant-scoped object key: the tenant id is always the first path
/// segment, so one bucket can serve every tenant without collisions.
fn tenant_object_key(tenant_id: Uuid, document_id: Uuid, version: i32) -> String {
    format!("tenant/{tenant_id}/documents/{document_id}/v{version}")
}

/// Server-generated quarantine object key for a presigned upload intent. The
/// intent id is random and tenant-prefixed, so clients cannot guess or reuse a
/// key belonging to another tenant or intent.
fn tenant_quarantine_object_key(
    tenant_id: Uuid,
    intent_id: Uuid,
    document_id: Uuid,
    version: i32,
) -> String {
    format!("tenant/{tenant_id}/quarantine/{intent_id}/documents/{document_id}/v{version}")
}

/// Where a document version's bytes live. Content transfer stays with the
/// documents module: the store decides the backend, the object key and
/// whether an external signed URL exists.
pub trait DocumentStore: Send + Sync {
    fn backend(&self) -> StorageBackend;
    fn object_key(&self, tenant_id: Uuid, document_id: Uuid, version: i32) -> String;
    fn object_key_for_intent(
        &self,
        tenant_id: Uuid,
        intent_id: Uuid,
        document_id: Uuid,
        version: i32,
    ) -> String {
        tenant_quarantine_object_key(tenant_id, intent_id, document_id, version)
    }
    fn presign_upload(&self, key: &str, expires_in: Duration) -> ApiResult<Option<PresignedUrl>>;
    fn presign_download(&self, key: &str, expires_in: Duration) -> ApiResult<Option<PresignedUrl>>;
    fn presign_head(&self, key: &str, expires_in: Duration) -> ApiResult<Option<PresignedUrl>>;
}

/// The default store. Binaries stay in `org.document_versions.content` via the
/// existing queries in [`super::documents`], so behaviour is unchanged: there
/// is no external URL and presigning returns `None` (the API answers 409).
#[derive(Debug, Default, Clone, Copy)]
pub struct PostgresDocumentStore;

impl DocumentStore for PostgresDocumentStore {
    fn backend(&self) -> StorageBackend {
        StorageBackend::Postgres
    }

    fn object_key(&self, tenant_id: Uuid, document_id: Uuid, version: i32) -> String {
        tenant_object_key(tenant_id, document_id, version)
    }

    fn presign_upload(&self, _key: &str, _expires_in: Duration) -> ApiResult<Option<PresignedUrl>> {
        Ok(None)
    }

    fn presign_download(
        &self,
        _key: &str,
        _expires_in: Duration,
    ) -> ApiResult<Option<PresignedUrl>> {
        Ok(None)
    }

    fn presign_head(&self, _key: &str, _expires_in: Duration) -> ApiResult<Option<PresignedUrl>> {
        Ok(None)
    }
}

/// Environment-driven configuration for an S3-compatible bucket.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct S3Config {
    /// Base URL of the object store, e.g. `https://s3.us-east-1.amazonaws.com`
    /// or `http://localhost:9000` for MinIO.
    pub endpoint: String,
    pub bucket: String,
    pub access_key: String,
    pub secret_key: String,
    pub region: String,
}

impl S3Config {
    pub fn new(
        endpoint: impl Into<String>,
        bucket: impl Into<String>,
        access_key: impl Into<String>,
        secret_key: impl Into<String>,
        region: impl Into<String>,
    ) -> Self {
        Self {
            endpoint: endpoint.into(),
            bucket: bucket.into(),
            access_key: access_key.into(),
            secret_key: secret_key.into(),
            region: region.into(),
        }
    }

    /// Reads the `S3_*` variables. Returns a message naming the missing
    /// variable so startup logs explain why S3 was not selected.
    pub fn from_env() -> Result<Self, String> {
        fn required(name: &str) -> Result<String, String> {
            std::env::var(name)
                .ok()
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty())
                .ok_or_else(|| format!("{name} must be set when DOCUMENT_STORAGE=s3"))
        }
        let region = std::env::var("S3_REGION")
            .ok()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "us-east-1".to_owned());
        Ok(Self {
            endpoint: required("S3_ENDPOINT")?,
            bucket: required("S3_BUCKET")?,
            access_key: required("S3_ACCESS_KEY")?,
            secret_key: required("S3_SECRET_KEY")?,
            region,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct S3Endpoint {
    scheme: String,
    /// Authority exactly as sent in the `Host` header, port included.
    host: String,
    /// Optional path prefix in front of the bucket (reverse proxies).
    base_path: String,
}

impl S3Endpoint {
    fn parse(raw: &str) -> ApiResult<Self> {
        let raw = raw.trim();
        let (scheme, rest) = raw.split_once("://").ok_or_else(|| {
            ApiError::Validation("S3_ENDPOINT must be an absolute http(s) URL".into())
        })?;
        let scheme = scheme.to_ascii_lowercase();
        if scheme != "http" && scheme != "https" {
            return Err(ApiError::Validation(
                "S3_ENDPOINT must use http or https".into(),
            ));
        }
        let rest = rest.trim_end_matches('/');
        let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
        if host.is_empty() || host.contains(char::is_whitespace) {
            return Err(ApiError::Validation("S3_ENDPOINT has no host".into()));
        }
        let base_path = if path.is_empty() {
            String::new()
        } else {
            format!("/{}", path.trim_matches('/'))
        };
        Ok(Self {
            scheme,
            host: host.to_owned(),
            base_path,
        })
    }

    /// Path-style addressing (`{endpoint}/{bucket}/{key}`) works on AWS and on
    /// every S3-compatible server (MinIO, Ceph, R2, Spaces) without DNS setup.
    fn object_path(&self, bucket: &str, key: &str) -> String {
        format!("{}/{bucket}/{key}", self.base_path)
    }

    fn url(&self, path: &str) -> String {
        format!("{}://{}{}", self.scheme, self.host, path)
    }
}

/// S3-compatible store: signs PUT/GET URLs with SigV4 query authentication.
pub struct S3CompatibleDocumentStore {
    endpoint: S3Endpoint,
    bucket: String,
    access_key: String,
    secret_key: String,
    region: String,
}

impl S3CompatibleDocumentStore {
    pub fn new(config: S3Config) -> ApiResult<Self> {
        let endpoint = S3Endpoint::parse(&config.endpoint)?;
        for (value, name) in [
            (&config.bucket, "S3_BUCKET"),
            (&config.access_key, "S3_ACCESS_KEY"),
            (&config.secret_key, "S3_SECRET_KEY"),
            (&config.region, "S3_REGION"),
        ] {
            if value.trim().is_empty() {
                return Err(ApiError::Validation(format!("{name} must not be empty")));
            }
        }
        Ok(Self {
            endpoint,
            bucket: config.bucket,
            access_key: config.access_key,
            secret_key: config.secret_key,
            region: config.region,
        })
    }

    fn presign(&self, method: &str, key: &str, expires_in: Duration) -> ApiResult<PresignedUrl> {
        let path = self.endpoint.object_path(&self.bucket, key);
        let query = sigv4::presign_query(
            method,
            &self.endpoint.host,
            &path,
            expires_in,
            Utc::now(),
            &Credentials {
                access_key: &self.access_key,
                secret_key: &self.secret_key,
                region: &self.region,
            },
        )
        .map_err(ApiError::Validation)?;
        Ok(PresignedUrl {
            url: format!("{}?{query}", self.endpoint.url(&sigv4::encode_path(&path))),
            method: method.to_owned(),
            expires_in_seconds: expires_in.as_secs(),
            storage: StorageBackend::S3.as_str().to_owned(),
        })
    }
}

impl DocumentStore for S3CompatibleDocumentStore {
    fn backend(&self) -> StorageBackend {
        StorageBackend::S3
    }

    fn object_key(&self, tenant_id: Uuid, document_id: Uuid, version: i32) -> String {
        tenant_object_key(tenant_id, document_id, version)
    }

    fn presign_upload(&self, key: &str, expires_in: Duration) -> ApiResult<Option<PresignedUrl>> {
        self.presign("PUT", key, expires_in).map(Some)
    }

    fn presign_download(&self, key: &str, expires_in: Duration) -> ApiResult<Option<PresignedUrl>> {
        self.presign("GET", key, expires_in).map(Some)
    }

    fn presign_head(&self, key: &str, expires_in: Duration) -> ApiResult<Option<PresignedUrl>> {
        self.presign("HEAD", key, expires_in).map(Some)
    }
}

/// Shared, cheaply cloneable handle to the process's document store. It is
/// injected as an axum extension so handlers do not care which backend is
/// configured.
#[derive(Clone)]
pub struct DocumentStorage(Arc<dyn DocumentStore>);

impl DocumentStorage {
    pub fn new(store: impl DocumentStore + 'static) -> Self {
        Self(Arc::new(store))
    }

    pub fn postgres() -> Self {
        Self::new(PostgresDocumentStore)
    }

    pub fn s3(config: S3Config) -> ApiResult<Self> {
        Ok(Self::new(S3CompatibleDocumentStore::new(config)?))
    }

    /// Selects the implementation from `DOCUMENT_STORAGE`. Anything other
    /// than an explicit `s3` keeps the database-backed default, and an
    /// incomplete S3 configuration falls back to Postgres with an error log
    /// instead of failing every request later.
    pub fn from_env() -> Self {
        let requested = std::env::var("DOCUMENT_STORAGE").unwrap_or_default();
        let requested = requested.trim();
        if requested.eq_ignore_ascii_case("s3") {
            match S3Config::from_env()
                .and_then(|config| Self::s3(config).map_err(|error| error.to_string()))
            {
                Ok(storage) => return storage,
                Err(error) => {
                    tracing::error!(
                        %error,
                        "S3 document storage requested but not usable; using Postgres"
                    );
                }
            }
        } else if !requested.is_empty() && !requested.eq_ignore_ascii_case("postgres") {
            tracing::warn!(
                backend = requested,
                "unknown DOCUMENT_STORAGE; using Postgres"
            );
        }
        Self::postgres()
    }
}

impl Deref for DocumentStorage {
    type Target = dyn DocumentStore;

    fn deref(&self) -> &Self::Target {
        self.0.as_ref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s3_storage() -> DocumentStorage {
        DocumentStorage::s3(S3Config::new(
            "http://localhost:9000",
            "hrms-documents",
            "test-access-key",
            "test-secret-key",
            "us-east-1",
        ))
        .unwrap()
    }

    #[test]
    fn postgres_is_the_default_and_has_no_external_urls() {
        let storage = DocumentStorage::postgres();
        assert_eq!(storage.backend(), StorageBackend::Postgres);
        assert_eq!(storage.backend().as_str(), "postgres");
        assert_eq!(
            storage
                .presign_upload("tenant/t/documents/d/v1", Duration::from_secs(60))
                .unwrap(),
            None
        );
        assert_eq!(
            storage
                .presign_download("tenant/t/documents/d/v1", Duration::from_secs(60))
                .unwrap(),
            None
        );
    }

    #[test]
    fn object_keys_are_tenant_prefixed_on_every_backend() {
        let tenant = Uuid::parse_str("11111111-1111-1111-1111-111111111111").unwrap();
        let document = Uuid::parse_str("22222222-2222-2222-2222-222222222222").unwrap();
        let expected = format!("tenant/{tenant}/documents/{document}/v3");
        assert_eq!(tenant_object_key(tenant, document, 3), expected);
        assert_eq!(
            DocumentStorage::postgres().object_key(tenant, document, 3),
            expected
        );
        assert_eq!(s3_storage().object_key(tenant, document, 3), expected);
    }

    #[test]
    fn s3_presigned_urls_are_signed_and_tenant_scoped() {
        let storage = s3_storage();
        assert_eq!(storage.backend(), StorageBackend::S3);

        let key = "tenant/11111111-1111-1111-1111-111111111111/documents/22222222-2222-2222-2222-222222222222/v3";
        let download = storage
            .presign_download(key, Duration::from_secs(900))
            .unwrap()
            .unwrap();
        assert_eq!(download.method, "GET");
        assert_eq!(download.storage, "s3");
        assert_eq!(download.expires_in_seconds, 900);
        assert!(
            download
                .url
                .starts_with("http://localhost:9000/hrms-documents/tenant/1111"),
            "{}",
            download.url
        );
        assert!(download.url.contains("X-Amz-Algorithm=AWS4-HMAC-SHA256"));
        assert!(download.url.contains("X-Amz-SignedHeaders=host"));
        assert!(download.url.contains("X-Amz-Signature="));

        let upload = storage
            .presign_upload(key, Duration::from_secs(900))
            .unwrap()
            .unwrap();
        assert_eq!(upload.method, "PUT");
        // Same key and clock second: only the method differs in the signature.
        assert_ne!(
            upload.url.rsplit("X-Amz-Signature=").next(),
            download.url.rsplit("X-Amz-Signature=").next()
        );
    }

    #[test]
    fn endpoint_parsing_keeps_port_and_path_prefix() {
        let endpoint = S3Endpoint::parse("https://s3.example.com:8443/minio/").unwrap();
        assert_eq!(endpoint.scheme, "https");
        assert_eq!(endpoint.host, "s3.example.com:8443");
        assert_eq!(endpoint.base_path, "/minio");
        assert_eq!(endpoint.object_path("bucket", "a/b"), "/minio/bucket/a/b");
        assert_eq!(
            endpoint.url("/minio/bucket/a"),
            "https://s3.example.com:8443/minio/bucket/a"
        );
    }

    #[test]
    fn endpoint_rejects_non_http_urls() {
        assert!(S3Endpoint::parse("ftp://s3.example.com").is_err());
        assert!(S3Endpoint::parse("s3.example.com").is_err());
        assert!(S3Endpoint::parse("http://").is_err());
    }

    #[test]
    fn store_rejects_empty_configuration_values() {
        let mut config = S3Config::new(
            "http://localhost:9000",
            "bucket",
            "key",
            "secret",
            "us-east-1",
        );
        config.bucket = "  ".into();
        assert!(S3CompatibleDocumentStore::new(config).is_err());
    }
}
