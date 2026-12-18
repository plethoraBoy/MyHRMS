//! Identity linking and provisioning shared by every SSO protocol (OIDC,
//! SAML): find the tenant account an identity-provider identity belongs to,
//! or provision one with the configured default role.

use hrms_common::{ApiError, ApiResult};
use hrms_database::{Db, map_db_error};
use uuid::Uuid;

pub(super) struct SsoIdentity<'a> {
    /// Stable IdP identity (OIDC subject, SAML NameID). `None` when the IdP
    /// only provides a transient identifier: such an identity can sign in by
    /// email but is never linked as the account's SSO subject.
    pub subject: Option<&'a str>,
    pub email: &'a str,
    /// Whether the IdP vouches for the email address. A signed SAML
    /// assertion counts as verified; an OIDC claim only when it says so.
    pub email_verified: bool,
    pub full_name: Option<&'a str>,
}

pub(super) struct Provisioning<'a> {
    pub default_role: &'a str,
    pub auto_provision: bool,
}

/// Links the IdP identity to a tenant account: by subject first, then by
/// verified email; otherwise provisions one with the configured default role.
pub(super) async fn resolve_user(
    tenant_db: &Db,
    tenant_id: Uuid,
    identity: &SsoIdentity<'_>,
    provisioning: &Provisioning<'_>,
) -> ApiResult<Uuid> {
    if let Some(subject) = identity.subject {
        let by_subject: Option<(Uuid, String)> = sqlx::query_as(
            "SELECT id, status FROM auth.users WHERE tenant_id = $1 AND sso_subject = $2",
        )
        .bind(tenant_id)
        .bind(subject)
        .fetch_optional(tenant_db)
        .await
        .map_err(map_db_error)?;
        if let Some((id, status)) = by_subject {
            return if status == "active" {
                Ok(id)
            } else {
                Err(ApiError::Forbidden)
            };
        }
    }

    // Email-based linking (and auto-provisioning below) requires a
    // provider-verified email address; an absent/unverified claim must not
    // be able to claim an existing account that shares the address.
    // Subject-linked accounts above are unaffected: the subject is the
    // stable IdP identity and was linked under the same rule.
    if !identity.email_verified {
        return Err(ApiError::Forbidden);
    }

    let by_email: Option<(Uuid, String)> = sqlx::query_as(
        "SELECT id, status FROM auth.users WHERE tenant_id = $1 AND lower(email) = lower($2)",
    )
    .bind(tenant_id)
    .bind(identity.email)
    .fetch_optional(tenant_db)
    .await
    .map_err(map_db_error)?;
    if let Some((id, status)) = by_email {
        if status != "active" {
            return Err(ApiError::Forbidden);
        }
        if let Some(subject) = identity.subject {
            sqlx::query(
                "UPDATE auth.users SET sso_subject = $1 WHERE id = $2 AND sso_subject IS NULL",
            )
            .bind(subject)
            .bind(id)
            .execute(tenant_db)
            .await
            .map_err(map_db_error)?;
        }
        return Ok(id);
    }

    if !provisioning.auto_provision {
        return Err(ApiError::Forbidden);
    }
    let role_id: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM auth.roles WHERE name = $1 AND tenant_id IS NULL")
            .bind(provisioning.default_role)
            .fetch_optional(tenant_db)
            .await
            .map_err(map_db_error)?;
    let role_id = role_id.ok_or_else(|| {
        ApiError::Validation(format!(
            "default SSO role '{}' does not exist",
            provisioning.default_role
        ))
    })?;
    let full_name = identity
        .full_name
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| identity.email.split('@').next().unwrap_or(identity.email));
    // SSO accounts never sign in with a password: store a hash of a random
    // secret nobody knows instead of an empty/known value.
    let placeholder = hrms_security::hash_password(&Uuid::new_v4().to_string())?;
    let inserted: Result<Uuid, sqlx::Error> = async {
        let mut tx = tenant_db.begin().await?;
        let user_id: Uuid = sqlx::query_scalar(
            "INSERT INTO auth.users (tenant_id, email, full_name, password_hash, sso_subject)
             VALUES ($1, $2, $3, $4, $5) RETURNING id",
        )
        .bind(tenant_id)
        .bind(identity.email)
        .bind(full_name)
        .bind(&placeholder)
        .bind(identity.subject)
        .fetch_one(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO auth.user_roles (user_id, role_id) VALUES ($1, $2)")
            .bind(user_id)
            .bind(role_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(user_id)
    }
    .await;
    match inserted {
        Ok(id) => Ok(id),
        // Concurrent first sign-in: the other request inserted the account.
        Err(sqlx::Error::Database(db_err)) if db_err.code().as_deref() == Some("23505") => {
            let id: Uuid = sqlx::query_scalar(
                "SELECT id FROM auth.users WHERE tenant_id = $1 AND lower(email) = lower($2)",
            )
            .bind(tenant_id)
            .bind(identity.email)
            .fetch_one(tenant_db)
            .await
            .map_err(map_db_error)?;
            Ok(id)
        }
        Err(error) => Err(map_db_error(error)),
    }
}
