use std::net::IpAddr;

use chrono::{DateTime, Duration, Utc};
use hrms_common::ApiResult;
use hrms_database::{Db, map_db_error};

pub const MAX_ATTEMPTS: i32 = 5;
pub const LOCK_MINUTES: i64 = 15;

/// Platform setting (control plane) that requires MFA for the administrators of
/// the platform tenant. Managed like every other setting through
/// `/api/v1/platform/settings`; no dedicated storage or endpoint.
pub const REQUIRE_MFA_PLATFORM_ADMINS_KEY: &str = "security.require_mfa_platform_admins";

/// Platform setting (control plane) that requires MFA for tenant
/// administrators (holders of the `tenant_admin`/`super_admin` role in a
/// tenant workspace). Same opt-in semantics as the platform-admin policy.
pub const REQUIRE_MFA_TENANT_ADMINS_KEY: &str = "security.require_mfa_tenant_admins";

/// The setting is text ("true"/"false", default "false"). Only an explicit
/// true (or 1) enables the policy: an unset row, a typo or any other value
/// leaves login unchanged instead of silently locking administrators out.
pub fn setting_is_on(value: Option<&str>) -> bool {
    value
        .map(str::trim)
        .is_some_and(|value| value.eq_ignore_ascii_case("true") || value == "1")
}

/// Reads a boolean platform setting from `shared.platform_settings`.
/// Always the master (control-plane) database, never a tenant database.
async fn platform_setting_on(db: &Db, key: &str) -> ApiResult<bool> {
    let value: Option<String> =
        sqlx::query_scalar("SELECT value FROM shared.platform_settings WHERE key = $1")
            .bind(key)
            .fetch_optional(db)
            .await
            .map_err(map_db_error)?;
    Ok(setting_is_on(value.as_deref()))
}

pub async fn require_mfa_for_platform_admins(db: &Db) -> ApiResult<bool> {
    platform_setting_on(db, REQUIRE_MFA_PLATFORM_ADMINS_KEY).await
}

pub async fn require_mfa_for_tenant_admins(db: &Db) -> ApiResult<bool> {
    platform_setting_on(db, REQUIRE_MFA_TENANT_ADMINS_KEY).await
}

pub fn is_locked(locked_until: Option<DateTime<Utc>>, now: DateTime<Utc>) -> bool {
    locked_until.is_some_and(|until| until > now)
}

/// Returns the new attempt counter and lock deadline after a failed password check.
/// Kept as the tested specification of the policy; the live path applies the
/// same rule atomically in SQL (see `register_failure`).
#[allow(dead_code)]
pub fn after_failure(attempts: i32, now: DateTime<Utc>) -> (i32, Option<DateTime<Utc>>) {
    let attempts = attempts + 1;
    if attempts >= MAX_ATTEMPTS {
        (attempts, Some(now + Duration::minutes(LOCK_MINUTES)))
    } else {
        (attempts, None)
    }
}

/// Matches one client IP against a tenant allowlist of comma/space separated
/// addresses or CIDR ranges ("203.0.113.10, 10.0.0.0/8, 2001:db8::/32").
/// An empty allowlist allows everything; unparseable entries match nothing.
pub fn ip_allowed(ip: IpAddr, allowlist: &str) -> bool {
    let entries: Vec<&str> = allowlist
        .split([',', ' ', '\n', '\t'])
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .collect();
    entries.is_empty() || entries.iter().any(|entry| entry_matches(ip, entry))
}

fn entry_matches(ip: IpAddr, entry: &str) -> bool {
    match entry.split_once('/') {
        Some((network, prefix)) => {
            let (Ok(network), Ok(prefix)) = (network.parse::<IpAddr>(), prefix.parse::<u8>())
            else {
                return false;
            };
            match (network, ip) {
                (IpAddr::V4(net), IpAddr::V4(ip)) => {
                    prefix <= 32
                        && v4_mask(u32::from(net), prefix) == v4_mask(u32::from(ip), prefix)
                }
                (IpAddr::V6(net), IpAddr::V6(ip)) => {
                    prefix <= 128
                        && v6_mask(u128::from(net), prefix) == v6_mask(u128::from(ip), prefix)
                }
                _ => false,
            }
        }
        None => entry.parse::<IpAddr>().is_ok_and(|allowed| allowed == ip),
    }
}

fn v4_mask(value: u32, prefix: u8) -> u32 {
    if prefix == 0 {
        0
    } else {
        value & (u32::MAX << (32 - prefix))
    }
}

fn v6_mask(value: u128, prefix: u8) -> u128 {
    if prefix == 0 {
        0
    } else {
        value & (u128::MAX << (128 - prefix))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locks_after_five_failures_and_expires() {
        let now = Utc::now();
        assert_eq!(after_failure(3, now), (4, None));
        let (count, until) = after_failure(4, now);
        assert_eq!(count, 5);
        assert!(is_locked(until, now));
        assert!(!is_locked(until, now + Duration::minutes(LOCK_MINUTES + 1)));
    }

    #[test]
    fn null_deadline_is_not_locked() {
        assert!(!is_locked(None, Utc::now()));
    }

    #[test]
    fn mfa_policy_setting_reads_only_explicit_true() {
        assert!(setting_is_on(Some("true")));
        assert!(setting_is_on(Some(" TRUE ")));
        assert!(setting_is_on(Some("1")));
        assert!(!setting_is_on(Some("false")));
        assert!(!setting_is_on(Some("0")));
        assert!(!setting_is_on(Some("yes")));
        assert!(!setting_is_on(Some("")));
        assert!(!setting_is_on(None));
    }

    #[test]
    fn allowlist_matches_exact_ips_and_cidr_ranges() {
        let ip = "10.1.2.3".parse::<IpAddr>().unwrap();
        assert!(ip_allowed(ip, ""));
        assert!(ip_allowed(ip, "10.1.2.3"));
        assert!(ip_allowed(ip, "10.0.0.0/8"));
        assert!(ip_allowed(ip, " 192.168.0.0/16 , 10.1.2.3 "));
        assert!(!ip_allowed(ip, "10.2.0.0/16"));
        assert!(!ip_allowed(ip, "192.168.0.0/16"));
        assert!(!ip_allowed(ip, "not-an-ip"));
        // IPv6 exact + range, and families never cross-match.
        let v6 = "2001:db8::5".parse::<IpAddr>().unwrap();
        assert!(ip_allowed(v6, "2001:db8::/32"));
        assert!(ip_allowed(v6, "2001:db8::5"));
        assert!(!ip_allowed(v6, "10.0.0.0/8"));
        assert!(!ip_allowed(ip, "2001:db8::/32"));
        // /0 allows everything of that family.
        assert!(ip_allowed(ip, "0.0.0.0/0"));
    }
}
