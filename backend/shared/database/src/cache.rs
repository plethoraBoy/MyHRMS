//! Tenant-namespaced Redis cache for slow-changing reference reads
//! (department lists, settings, dashboard summaries).
//!
//! Every key embeds the tenant id (`tenant:<uuid>:<name>`), so tenants can
//! never collide. Every failure — Redis down, bad payload, unconfigured
//! `REDIS_URL` — is a cache miss: callers fall back to the database. There
//! is deliberately no stampede protection yet (concurrent misses may run
//! the same cheap query twice); add single-flight if a hot key shows up in
//! profiles. Sensitive per-user data must not be cached here without a
//! per-user key segment and an invalidation path.

use serde::{Serialize, de::DeserializeOwned};
use uuid::Uuid;

#[derive(Clone, Default)]
pub struct TenantCache {
    client: Option<redis::Client>,
}

impl TenantCache {
    pub fn from_env() -> Self {
        let client = std::env::var("REDIS_URL")
            .ok()
            .and_then(|url| redis::Client::open(url).ok());
        Self { client }
    }

    pub fn key(tenant: Uuid, name: &str) -> String {
        format!("tenant:{tenant}:{name}")
    }

    pub async fn get<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        let client = self.client.as_ref()?;
        let mut conn = client.get_multiplexed_async_connection().await.ok()?;
        let raw: Option<String> = redis::cmd("GET")
            .arg(key)
            .query_async(&mut conn)
            .await
            .ok()?;
        serde_json::from_str(&raw?).ok()
    }

    pub async fn set<T: Serialize>(&self, key: &str, value: &T, ttl_secs: u64) {
        let Some(client) = self.client.as_ref() else {
            return;
        };
        let Ok(payload) = serde_json::to_string(value) else {
            return;
        };
        if let Ok(mut conn) = client.get_multiplexed_async_connection().await {
            let _: () = redis::cmd("SETEX")
                .arg(key)
                .arg(ttl_secs)
                .arg(payload)
                .query_async(&mut conn)
                .await
                .unwrap_or(());
        }
    }

    pub async fn delete(&self, key: &str) {
        let Some(client) = self.client.as_ref() else {
            return;
        };
        if let Ok(mut conn) = client.get_multiplexed_async_connection().await {
            let _: () = redis::cmd("DEL")
                .arg(key)
                .query_async(&mut conn)
                .await
                .unwrap_or(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_keys_are_tenant_namespaced() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        assert_eq!(
            TenantCache::key(a, "departments"),
            format!("tenant:{a}:departments")
        );
        assert_ne!(
            TenantCache::key(a, "departments"),
            TenantCache::key(b, "departments")
        );
    }

    #[tokio::test]
    async fn unconfigured_cache_always_misses() {
        let cache = TenantCache::default();
        assert!(cache.get::<String>("tenant:x:departments").await.is_none());
        // set/delete are no-ops without a client and must not panic.
        cache
            .set("tenant:x:departments", &"v".to_string(), 60)
            .await;
        cache.delete("tenant:x:departments").await;
    }
}
