use hrms_common::ApiResult;
use hrms_database::Db;
use hrms_security::hash_password;
use uuid::Uuid;

/// One-time operator bootstrap. Credentials come from env, never from source.
pub async fn run(db: &Db) -> ApiResult<()> {
    let name = std::env::var("BOOTSTRAP_TENANT_NAME").unwrap_or_else(|_| "Default".into());
    let slug = std::env::var("BOOTSTRAP_TENANT_SLUG").unwrap_or_else(|_| "default".into());
    let email = std::env::var("BOOTSTRAP_ADMIN_EMAIL")
        .map_err(|_| hrms_common::ApiError::Validation("BOOTSTRAP_ADMIN_EMAIL is required".into()))?;
    let password = std::env::var("BOOTSTRAP_ADMIN_PASSWORD")
        .map_err(|_| hrms_common::ApiError::Validation("BOOTSTRAP_ADMIN_PASSWORD is required".into()))?;
    if password.len() < 12 {
        return Err(hrms_common::ApiError::Validation(
            "BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters".into(),
        ));
    }
    let hash = hash_password(&password)?;

    let mut tx = db.begin().await.map_err(|e| db_error(e))?;
    let tenant_id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO org.tenants (name, slug)
           VALUES ($1, $2)
           ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
           RETURNING id"#,
    )
    .bind(hrms_common::non_empty(&name, "tenant name")?)
    .bind(hrms_common::non_empty(&slug, "tenant slug")?)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| db_error(e))?;

    let user_id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO auth.users (tenant_id, email, full_name, password_hash)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, lower(email))
           DO UPDATE SET password_hash = EXCLUDED.password_hash, status = 'active'
           RETURNING id"#,
    )
    .bind(tenant_id)
    .bind(email.to_lowercase())
    .bind("System Administrator")
    .bind(hash)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| db_error(e))?;

    let role_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM auth.roles WHERE tenant_id IS NULL AND name = 'super_admin'",
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| db_error(e))?;

    sqlx::query("INSERT INTO auth.user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        .bind(user_id)
        .bind(role_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_error(e))?;

    sqlx::query(
        r#"INSERT INTO shared.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, metadata)
           VALUES ($1, $2, 'bootstrap.admin', 'user', $2, '{}'::jsonb)"#,
    )
    .bind(tenant_id)
    .bind(user_id)
    .execute(&mut *tx)
    .await
    .map_err(|e| db_error(e))?;

    tx.commit().await.map_err(|e| db_error(e))?;
    tracing::info!(%tenant_id, %user_id, "bootstrap complete");
    println!("Tenant '{}' ({}) ready. Admin: {}", name, slug, email.to_lowercase());
    Ok(())
}

fn db_error(e: sqlx::Error) -> hrms_common::ApiError {
    tracing::error!(error = %e, "bootstrap database error");
    hrms_common::ApiError::Internal
}
