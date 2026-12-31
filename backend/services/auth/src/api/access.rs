use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, hash_password, require};
use serde::Deserialize;
use uuid::Uuid;

use super::dto::{
    AccessUserRow, AdminCreateUserRequest, CreateRoleRequest, InviteAccept, InviteCreate,
    PermissionBody, PermissionRow, RoleBody, RoleRow, UpdateRoleRequest, UserStatusBody,
};
use super::{refresh_hash, write_audit};

#[derive(serde::Serialize)]
pub(super) struct Paginated<T> {
    pub data: Vec<T>,
    pub meta: serde_json::Value,
}

fn paginated<T>(data: Vec<T>, total: i64, page: &PageRequest) -> Paginated<T> {
    Paginated {
        data,
        meta: serde_json::json!({
            "total": total,
            "page": page.page,
            "per_page": page.per_page,
        }),
    }
}

async fn ensure_tenant_user(db: &Db, tenant: Uuid, id: Uuid) -> ApiResult<()> {
    let found: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM auth.users WHERE id = $1 AND tenant_id = $2")
            .bind(id)
            .bind(tenant)
            .fetch_optional(db)
            .await
            .map_err(map_db_error)?;
    found.map(|_| ()).ok_or(ApiError::NotFound)
}

#[derive(Debug, Deserialize)]
pub(super) struct ListAccessUsers {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub search: Option<String>,
}

pub(super) async fn access_users(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListAccessUsers>,
) -> ApiResult<Json<ApiResponse<Paginated<AccessUserRow>>>> {
    require(&user, "auth.access.manage")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();
    let search = params.search.as_ref().map(|s| format!("%{}%", s));
    let rows = sqlx::query_as::<_, AccessUserRow>(
        r#"SELECT u.id, u.email, u.full_name, u.status, u.mfa_enabled,
                  ARRAY(SELECT r.name FROM auth.user_roles ur
                        JOIN auth.roles r ON r.id = ur.role_id
                        WHERE ur.user_id = u.id ORDER BY r.name) AS roles,
                  ARRAY(SELECT up.permission_code FROM auth.user_permissions up
                        WHERE up.user_id = u.id ORDER BY up.permission_code) AS extra_permissions
           FROM auth.users u
           WHERE u.tenant_id = $1 AND ($2::text IS NULL OR u.full_name ILIKE $2 OR u.email ILIKE $2)
           ORDER BY u.full_name, u.email LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(&search)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM auth.users u
           WHERE u.tenant_id = $1 AND ($2::text IS NULL OR u.full_name ILIKE $2 OR u.email ILIKE $2)"#,
    )
    .bind(user.tenant_id())
    .bind(&search)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

/// True when the caller belongs to the platform-operator tenant itself
/// (slug from PLATFORM_TENANT_SLUG, default "platform").
async fn caller_is_platform_tenant(db: &Db, user: &AuthUser) -> bool {
    let platform_slug = std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into());
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM org.tenants WHERE id = $1 AND slug = $2)")
        .bind(user.tenant_id())
        .bind(&platform_slug)
        .fetch_one(db)
        .await
        .unwrap_or(false)
}

pub(super) async fn access_permissions(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<PermissionRow>>>> {
    require(&user, "auth.access.manage")?;
    // platform.* permissions belong to the platform operator only: never
    // list them inside a customer tenant (they would be ungrantable there
    // anyway under the holds-the-permission rule).
    let is_platform_tenant = caller_is_platform_tenant(&db, &user).await;
    let rows = sqlx::query_as::<_, PermissionRow>(
        "SELECT code, description FROM auth.permissions \
         WHERE code <> '*' AND ($1::boolean OR code NOT LIKE 'platform.%') \
         ORDER BY code",
    )
    .bind(is_platform_tenant)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

#[derive(Debug, Deserialize)]
pub(super) struct ListAccessRoles {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub search: Option<String>,
}

pub(super) async fn access_roles(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListAccessRoles>,
) -> ApiResult<Json<ApiResponse<Paginated<RoleRow>>>> {
    require(&user, "auth.access.manage")?;
    // super_admin belongs to the platform operator only: it is neither listed
    // nor assignable inside a customer tenant (tenant_admin is that org's
    // highest role). The platform tenant itself still sees it.
    let is_platform_tenant = caller_is_platform_tenant(&db, &user).await;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();
    let search = params.search.as_ref().map(|s| format!("%{}%", s));
    let rows = sqlx::query_as::<_, RoleRow>(
        r#"SELECT name, permissions, is_custom, label, user_count, color FROM (
             SELECT DISTINCT ON (r.name) r.name,
                   ARRAY(SELECT rp.permission_code FROM auth.role_permissions rp
                         WHERE rp.role_id = r.id ORDER BY rp.permission_code) AS permissions,
                   (r.tenant_id IS NOT NULL) AS is_custom,
                   r.label,
                   (SELECT count(*) FROM auth.user_roles ur WHERE ur.role_id = r.id) AS user_count,
                   r.color
             FROM auth.roles r
             WHERE (r.tenant_id IS NULL OR r.tenant_id = $1)
               AND ($2::boolean OR r.name <> 'super_admin')
               AND ($3::text IS NULL OR r.name ILIKE $3 OR r.label ILIKE $3)
             ORDER BY r.name, (r.tenant_id IS NOT NULL) DESC
           ) deduped
           ORDER BY name LIMIT $4 OFFSET $5"#,
    )
    .bind(user.tenant_id())
    .bind(is_platform_tenant)
    .bind(&search)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM (
             SELECT DISTINCT ON (r.name) r.name
             FROM auth.roles r
             WHERE (r.tenant_id IS NULL OR r.tenant_id = $1)
               AND ($2::boolean OR r.name <> 'super_admin')
               AND ($3::text IS NULL OR r.name ILIKE $3 OR r.label ILIKE $3)
             ORDER BY r.name, (r.tenant_id IS NOT NULL) DESC
           ) counted_roles"#,
    )
    .bind(user.tenant_id())
    .bind(is_platform_tenant)
    .bind(&search)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

/// A caller may confer only roles whose permissions are a subset of their
/// own (super_admin exempt), mirroring the direct-permission rule in
/// `grant_permission`. Without it, a delegate holding only
/// `auth.access.manage` could mint a tenant_admin account.
async fn ensure_role_subset<'e, E>(executor: E, user: &AuthUser, role_id: Uuid) -> ApiResult<()>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    if user.has_role("super_admin") {
        return Ok(());
    }
    let codes: Vec<String> =
        sqlx::query_scalar("SELECT permission_code FROM auth.role_permissions WHERE role_id = $1")
            .bind(role_id)
            .fetch_all(executor)
            .await
            .map_err(map_db_error)?;
    if codes.iter().any(|code| !user.has(code)) {
        return Err(ApiError::Forbidden);
    }
    Ok(())
}

pub(super) async fn grant_role(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<RoleBody>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    ensure_tenant_user(&db, user.tenant_id(), id).await?;
    let role = non_empty(&body.role, "role")?;
    let role_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM auth.roles WHERE name = $1 AND (tenant_id IS NULL OR tenant_id = $2) \
         ORDER BY (tenant_id IS NOT NULL) DESC LIMIT 1",
    )
    .bind(&role)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or_else(|| ApiError::Validation("unknown role".into()))?;
    // Only a super admin may mint another super admin.
    if role == "super_admin" && !user.has_role("super_admin") {
        return Err(ApiError::Forbidden);
    }
    ensure_role_subset(&db, &user, role_id).await?;
    sqlx::query(
        "INSERT INTO auth.user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(id)
    .bind(role_id)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.role_granted",
        "user",
        id,
        Some(serde_json::json!({ "role": role })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn revoke_role(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((id, role)): Path<(Uuid, String)>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    ensure_tenant_user(&db, user.tenant_id(), id).await?;
    if role == "super_admin" && !user.has_role("super_admin") {
        return Err(ApiError::Forbidden);
    }
    if id == user.user_id() {
        let held: i64 =
            sqlx::query_scalar("SELECT count(*) FROM auth.user_roles WHERE user_id = $1")
                .bind(id)
                .fetch_one(&db)
                .await
                .map_err(map_db_error)?;
        if held <= 1 {
            return Err(ApiError::Conflict(
                "you cannot remove your own last role".into(),
            ));
        }
    }
    // The tenant must always keep at least one super_admin: demoting the last
    // one would lock everyone out of administration.
    if role == "super_admin" {
        let remaining: i64 = sqlx::query_scalar(
            r#"SELECT count(DISTINCT ur.user_id) FROM auth.user_roles ur
               JOIN auth.roles r ON r.id = ur.role_id
               JOIN auth.users u ON u.id = ur.user_id
               WHERE r.name = 'super_admin' AND u.tenant_id = $1 AND u.status = 'active' AND ur.user_id <> $2"#,
        )
        .bind(user.tenant_id())
        .bind(id)
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if remaining == 0 {
            return Err(ApiError::Conflict(
                "cannot remove the last active super_admin".into(),
            ));
        }
    }
    let result = sqlx::query(
        r#"DELETE FROM auth.user_roles ur
           USING auth.roles r
           WHERE ur.role_id = r.id AND ur.user_id = $1
             AND r.name = $2 AND (r.tenant_id IS NULL OR r.tenant_id = $3)"#,
    )
    .bind(id)
    .bind(&role)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.role_revoked",
        "user",
        id,
        Some(serde_json::json!({ "role": role })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// Disable or reactivate an account. Disabling also revokes every refresh
/// token, so the user is signed out everywhere; the last active super_admin
/// cannot be disabled (nor can you disable yourself).
pub(super) async fn set_user_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UserStatusBody>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    ensure_tenant_user(&db, user.tenant_id(), id).await?;
    let status = body.status.to_lowercase();
    if status != "active" && status != "suspended" {
        return Err(ApiError::Validation(
            "status must be active or suspended".into(),
        ));
    }
    if status == "suspended" {
        if id == user.user_id() {
            return Err(ApiError::Conflict("you cannot suspend yourself".into()));
        }
        let is_super_admin: bool = sqlx::query_scalar(
            r#"SELECT EXISTS (SELECT 1 FROM auth.user_roles ur JOIN auth.roles r ON r.id = ur.role_id
               WHERE ur.user_id = $1 AND r.name = 'super_admin')"#,
        )
        .bind(id)
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if is_super_admin {
            let others: i64 = sqlx::query_scalar(
                r#"SELECT count(DISTINCT ur.user_id) FROM auth.user_roles ur
                   JOIN auth.roles r ON r.id = ur.role_id
                   JOIN auth.users u ON u.id = ur.user_id
                   WHERE r.name = 'super_admin' AND u.tenant_id = $1 AND u.status = 'active' AND ur.user_id <> $2"#,
            )
            .bind(user.tenant_id())
            .bind(id)
            .fetch_one(&db)
            .await
            .map_err(map_db_error)?;
            if others == 0 {
                return Err(ApiError::Conflict(
                    "cannot disable the last active super_admin".into(),
                ));
            }
        }
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    sqlx::query("UPDATE auth.users SET status = $2 WHERE id = $1 AND tenant_id = $3")
        .bind(id)
        .bind(&status)
        .bind(user.tenant_id())
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    if status == "suspended" {
        sqlx::query(
            "UPDATE auth.users SET token_version = token_version + 1 WHERE id = $1 AND tenant_id = $2",
        )
        .bind(id)
        .bind(user.tenant_id())
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
        sqlx::query("UPDATE auth.refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL")
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.user_status_changed",
        "user",
        id,
        Some(serde_json::json!({ "status": status })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// Revoke every refresh token of a target user (admin force sign-out).
/// Access JWTs are stateless and expire on their own within minutes.
pub(super) async fn revoke_user_sessions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    ensure_tenant_user(&db, user.tenant_id(), id).await?;
    sqlx::query(
        "UPDATE auth.users SET token_version = token_version + 1 WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    sqlx::query("UPDATE auth.refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL")
        .bind(id)
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.sessions_revoked",
        "user",
        id,
        None,
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// Create an administrator invite. Returns the raw token once; only its hash
/// is stored. Delivery is by link until an email provider is configured.
pub(super) async fn create_invite(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<InviteCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    require(&user, "auth.access.manage")?;
    let email = non_empty(&body.email, "email")?.to_lowercase();
    if !email.contains('@') {
        return Err(ApiError::Validation("valid email required".into()));
    }
    let role = body.role.clone().unwrap_or_else(|| "tenant_admin".into());
    if role == "super_admin" && !user.has_role("super_admin") {
        return Err(ApiError::Forbidden);
    }
    if !matches!(
        role.as_str(),
        "tenant_admin" | "super_admin" | "hr_manager" | "manager" | "employee"
    ) {
        return Err(ApiError::Validation("unknown invite role".into()));
    }
    let invite_role_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM auth.roles WHERE name = $1 AND (tenant_id IS NULL OR tenant_id = $2) \
         ORDER BY (tenant_id IS NOT NULL) DESC LIMIT 1",
    )
    .bind(&role)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or_else(|| ApiError::Validation("unknown invite role".into()))?;
    ensure_role_subset(&db, &user, invite_role_id).await?;
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO auth.platform_admin_invites (tenant_id, email, full_name, role, token_hash, expires_at, created_by)
           VALUES ($1, $2, $3, $4, $5, now() + interval '72 hours', $6) RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(&email)
    .bind(body.full_name.as_deref())
    .bind(&role)
    .bind(refresh_hash(&token))
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.invite_created",
        "user",
        id,
        Some(serde_json::json!({ "email": email, "role": role })),
    )
    .await;
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::new(
            serde_json::json!({ "id": id, "email": email, "role": role, "token": token }),
        )),
    ))
}

/// Accept an invite: the public link target. Creates the account in the
/// invite's tenant with the invited role and a caller-chosen password.
pub(super) async fn accept_invite(
    Extension(db): Extension<Db>,
    Json(body): Json<InviteAccept>,
) -> ApiResult<(StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    if body.password.len() < 12 {
        return Err(ApiError::Validation(
            "password must be at least 12 characters".into(),
        ));
    }
    let invite: Option<(Uuid, Uuid, String, Option<String>, String)> = sqlx::query_as(
        r#"SELECT id, tenant_id, email, full_name, role
           FROM auth.platform_admin_invites
           WHERE token_hash = $1 AND accepted_at IS NULL AND expires_at > now()"#,
    )
    .bind(refresh_hash(body.token.trim()))
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (invite_id, tenant_id, email, invite_name, role) = invite
        .ok_or_else(|| ApiError::Validation("invite is invalid, expired or already used".into()))?;
    let tenant_db = hrms_database::pool_for_tenant(&db, tenant_id, 5).await?;
    let name = body
        .full_name
        .clone()
        .or(invite_name)
        .unwrap_or_else(|| "Administrator".into());
    let hash = hash_password(&body.password)?;
    // The invite row lives in the master DB: consume it there first
    // (conditional update), then create the account in the tenant DB.
    let consumed = sqlx::query(
        "UPDATE auth.platform_admin_invites SET accepted_at = now() WHERE id = $1 AND accepted_at IS NULL",
    )
    .bind(invite_id)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if consumed.rows_affected() == 0 {
        return Err(ApiError::Conflict("invite was already used".into()));
    }
    let mut tx = tenant_db.begin().await.map_err(map_db_error)?;
    let user_id: Uuid = sqlx::query_scalar(
        "INSERT INTO auth.users (tenant_id, email, full_name, password_hash) VALUES ($1, $2, $3, $4) RETURNING id",
    )
    .bind(tenant_id)
    .bind(&email)
    .bind(&name)
    .bind(&hash)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.constraint() == Some("users_tenant_email_idx") => {
            ApiError::Conflict("an account with this email already exists".into())
        }
        _ => map_db_error(e),
    })?;
    let role_id: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM auth.roles WHERE name = $1 AND (tenant_id IS NULL OR tenant_id = $2) \
         ORDER BY (tenant_id IS NOT NULL) DESC LIMIT 1",
    )
    .bind(&role)
    .bind(tenant_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    if let Some(role_id) = role_id {
        sqlx::query(
            "INSERT INTO auth.user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(user_id)
        .bind(role_id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::new(
            serde_json::json!({ "id": user_id, "email": email, "role": role }),
        )),
    ))
}

pub(super) async fn grant_permission(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<PermissionBody>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    ensure_tenant_user(&db, user.tenant_id(), id).await?;
    let code = non_empty(&body.code, "code")?;
    if code == "*" {
        return Err(ApiError::Validation(
            "the wildcard permission cannot be granted directly".into(),
        ));
    }
    let known: Option<String> =
        sqlx::query_scalar("SELECT code FROM auth.permissions WHERE code = $1")
            .bind(&code)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    if known.is_none() {
        return Err(ApiError::Validation("unknown permission".into()));
    }
    // Nobody may hand out a permission they do not hold (super_admin excepted).
    if !user.has_role("super_admin") && !user.has(&code) {
        return Err(ApiError::Forbidden);
    }
    sqlx::query(
        r#"INSERT INTO auth.user_permissions (user_id, permission_code, granted_by)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"#,
    )
    .bind(id)
    .bind(&code)
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.permission_granted",
        "user",
        id,
        Some(serde_json::json!({ "permission": code })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn revoke_permission(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((id, code)): Path<(Uuid, String)>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    ensure_tenant_user(&db, user.tenant_id(), id).await?;
    let result = sqlx::query(
        "DELETE FROM auth.user_permissions WHERE user_id = $1 AND permission_code = $2",
    )
    .bind(id)
    .bind(&code)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.permission_revoked",
        "user",
        id,
        Some(serde_json::json!({ "permission": code })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn grant_all_permissions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    // Granting every permission is a super-admin act; tenant_admin holds this
    // manage permission too but must not be able to escalate itself.
    if !user.has_role("super_admin") {
        return Err(ApiError::Forbidden);
    }
    ensure_tenant_user(&db, user.tenant_id(), id).await?;
    sqlx::query(
        r#"INSERT INTO auth.user_permissions (user_id, permission_code, granted_by)
           SELECT $1, p.code, $2 FROM auth.permissions p
           WHERE p.code <> '*'
           ON CONFLICT DO NOTHING"#,
    )
    .bind(id)
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.permission_granted_all",
        "user",
        id,
        None,
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn create_access_user(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<AdminCreateUserRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    require(&user, "auth.access.manage")?;
    let email = non_empty(&body.email, "email")?.to_lowercase();
    let full_name = non_empty(&body.full_name, "full_name")?;
    if !email.contains('@') || body.password.len() < 12 {
        return Err(ApiError::Validation(
            "valid email and 12+ character password required".into(),
        ));
    }
    if body.roles.iter().any(|r| r == "super_admin") && !user.has_role("super_admin") {
        return Err(ApiError::Forbidden);
    }
    let hash = hash_password(&body.password)?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let user_id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO auth.users (tenant_id, email, full_name, password_hash)
           VALUES ($1, $2, $3, $4) RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(&email)
    .bind(&full_name)
    .bind(hash)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.constraint() == Some("users_tenant_email_idx") => {
            ApiError::Conflict("a user with this email already exists".into())
        }
        _ => map_db_error(e),
    })?;

    for role in &body.roles {
        let role_id: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM auth.roles WHERE name = $1 AND (tenant_id IS NULL OR tenant_id = $2)",
        )
        .bind(role)
        .bind(user.tenant_id())
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_db_error)?;
        let role_id =
            role_id.ok_or_else(|| ApiError::Validation(format!("unknown role: {role}")))?;
        ensure_role_subset(&mut *tx, &user, role_id).await?;
        sqlx::query(
            "INSERT INTO auth.user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(user_id)
        .bind(role_id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.user_created",
        "user",
        user_id,
        Some(serde_json::json!({ "email": email, "roles": body.roles })),
    )
    .await;
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::new(serde_json::json!({ "id": user_id }))),
    ))
}

fn validate_role_color(color: &Option<String>) -> ApiResult<Option<String>> {
    match color.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(c) => {
            const ALLOWED: &[&str] = &[
                "blue", "purple", "orange", "lime", "rose", "yellow", "cyan", "gray", "soft",
                "neutral",
            ];
            if ALLOWED.contains(&c) {
                Ok(Some(c.to_owned()))
            } else {
                Err(ApiError::Validation(format!("invalid role color: {c}")))
            }
        }
    }
}

pub(super) async fn create_role(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateRoleRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    require(&user, "auth.access.manage")?;
    let name = non_empty(&body.name, "name")?
        .to_lowercase()
        .replace(' ', "_");
    if name.is_empty() || name == "super_admin" {
        return Err(ApiError::Validation("invalid role name".into()));
    }
    let color = validate_role_color(&body.color)?;
    let exists: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM auth.roles WHERE name = $1 AND tenant_id IS NULL")
            .bind(&name)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    if exists.is_some() {
        return Err(ApiError::Conflict(
            "a platform role with this name already exists".into(),
        ));
    }
    for code in &body.permissions {
        if code == "*" {
            return Err(ApiError::Validation(
                "wildcard permission is not assignable".into(),
            ));
        }
        let known: Option<String> =
            sqlx::query_scalar("SELECT code FROM auth.permissions WHERE code = $1")
                .bind(code)
                .fetch_optional(&db)
                .await
                .map_err(map_db_error)?;
        if known.is_none() {
            return Err(ApiError::Validation(format!("unknown permission: {code}")));
        }
        // A role creator may only hand out permissions it already holds.
        if !user.has(code) {
            return Err(ApiError::Forbidden);
        }
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let role_id: Uuid = sqlx::query_scalar(
        "INSERT INTO auth.roles (tenant_id, name, color) VALUES ($1, $2, $3) RETURNING id",
    )
    .bind(user.tenant_id())
    .bind(&name)
    .bind(&color)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err)
            if db_err.constraint() == Some("roles_tenant_id_name_key") =>
        {
            ApiError::Conflict("a role with this name already exists".into())
        }
        _ => map_db_error(e),
    })?;
    for code in &body.permissions {
        sqlx::query(
            "INSERT INTO auth.role_permissions (role_id, permission_code) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(role_id)
        .bind(code)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.role_created",
        "role",
        role_id,
        Some(serde_json::json!({ "name": name, "permissions": body.permissions })),
    )
    .await;
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::new(
            serde_json::json!({ "id": role_id, "name": name }),
        )),
    ))
}

pub(super) async fn update_role(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(name): Path<String>,
    Json(body): Json<UpdateRoleRequest>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    if name == "super_admin" {
        return Err(ApiError::Forbidden);
    }
    // Resolve the tenant's own copy first, else the global built-in. Built-ins
    // are shared by every tenant, so editing one never mutates the global row:
    // the first edit clones it into a tenant-scoped role and re-points this
    // tenant's users at the clone (other tenants are untouched).
    let found: Option<(Uuid, bool)> = sqlx::query_as(
        "SELECT id, tenant_id IS NOT NULL FROM auth.roles \
         WHERE name = $1 AND (tenant_id = $2 OR tenant_id IS NULL) \
         ORDER BY (tenant_id IS NOT NULL) DESC LIMIT 1",
    )
    .bind(&name)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (mut role_id, is_tenant_copy) = found.ok_or(ApiError::NotFound)?;
    for code in &body.permissions {
        if code == "*" {
            return Err(ApiError::Validation(
                "wildcard permission is not assignable".into(),
            ));
        }
        let known: Option<String> =
            sqlx::query_scalar("SELECT code FROM auth.permissions WHERE code = $1")
                .bind(code)
                .fetch_optional(&db)
                .await
                .map_err(map_db_error)?;
        if known.is_none() {
            return Err(ApiError::Validation(format!("unknown permission: {code}")));
        }
        if !user.has(code) {
            return Err(ApiError::Forbidden);
        }
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    if !is_tenant_copy {
        let global_id = role_id;
        let cloned: Option<Uuid> = sqlx::query_scalar(
            "INSERT INTO auth.roles (tenant_id, name) VALUES ($1, $2) \
             ON CONFLICT (tenant_id, name) DO NOTHING RETURNING id",
        )
        .bind(user.tenant_id())
        .bind(&name)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_db_error)?;
        role_id = match cloned {
            Some(id) => id,
            None => {
                sqlx::query_scalar("SELECT id FROM auth.roles WHERE tenant_id = $1 AND name = $2")
                    .bind(user.tenant_id())
                    .bind(&name)
                    .fetch_one(&mut *tx)
                    .await
                    .map_err(map_db_error)?
            }
        };
        // Move this tenant's users from the global built-in to the clone.
        sqlx::query(
            r#"UPDATE auth.user_roles ur SET role_id = $3
               FROM auth.users u
               WHERE ur.user_id = u.id AND u.tenant_id = $1 AND ur.role_id = $2"#,
        )
        .bind(user.tenant_id())
        .bind(global_id)
        .bind(role_id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    // The label lives on the tenant copy resolved/cloned above, so a rename
    // here never changes the shared built-in (or its code) for other tenants.
    if let Some(label) = &body.label {
        let label = label.trim();
        let label: Option<&str> = (!label.is_empty()).then_some(label);
        sqlx::query("UPDATE auth.roles SET label = $2 WHERE id = $1")
            .bind(role_id)
            .bind(label)
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
    }
    if body.color.is_some() {
        let color = validate_role_color(&body.color)?;
        sqlx::query("UPDATE auth.roles SET color = $2 WHERE id = $1")
            .bind(role_id)
            .bind(color)
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
    }
    sqlx::query("DELETE FROM auth.role_permissions WHERE role_id = $1")
        .bind(role_id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    for code in &body.permissions {
        sqlx::query(
            "INSERT INTO auth.role_permissions (role_id, permission_code) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(role_id)
        .bind(code)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.role_updated",
        "role",
        role_id,
        Some(serde_json::json!({ "name": name, "label": body.label.as_deref(), "permissions": body.permissions })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn delete_role(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(name): Path<String>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    let role_id: Uuid =
        sqlx::query_scalar("SELECT id FROM auth.roles WHERE name = $1 AND tenant_id = $2")
            .bind(&name)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    let in_use: i64 = sqlx::query_scalar("SELECT count(*) FROM auth.user_roles WHERE role_id = $1")
        .bind(role_id)
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
    if in_use > 0 {
        return Err(ApiError::Conflict(
            "role is assigned to users; remove it from users first".into(),
        ));
    }
    sqlx::query("DELETE FROM auth.roles WHERE id = $1 AND tenant_id = $2")
        .bind(role_id)
        .bind(user.tenant_id())
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.role_deleted",
        "role",
        role_id,
        Some(serde_json::json!({ "name": name })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}
