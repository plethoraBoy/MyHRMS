use axum::Json;
use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, hash_password, require};
use uuid::Uuid;

use super::dto::{
    AccessUserRow, AdminCreateUserRequest, CreateRoleRequest, PermissionBody, PermissionRow,
    RoleBody, RoleRow, UpdateRoleRequest,
};
use super::write_audit;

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

pub(super) async fn access_users(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<AccessUserRow>>>> {
    require(&user, "auth.access.manage")?;
    let rows = sqlx::query_as::<_, AccessUserRow>(
        r#"SELECT u.id, u.email, u.full_name, u.status,
                  ARRAY(SELECT r.name FROM auth.user_roles ur
                        JOIN auth.roles r ON r.id = ur.role_id
                        WHERE ur.user_id = u.id ORDER BY r.name) AS roles,
                  ARRAY(SELECT up.permission_code FROM auth.user_permissions up
                        WHERE up.user_id = u.id ORDER BY up.permission_code) AS extra_permissions
           FROM auth.users u
           WHERE u.tenant_id = $1
           ORDER BY u.full_name, u.email"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn access_permissions(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<PermissionRow>>>> {
    require(&user, "auth.access.manage")?;
    let rows = sqlx::query_as::<_, PermissionRow>(
        "SELECT code, description FROM auth.permissions WHERE code <> '*' ORDER BY code",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn access_roles(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<RoleRow>>>> {
    require(&user, "auth.access.manage")?;
    let rows = sqlx::query_as::<_, RoleRow>(
        r#"SELECT r.name,
                  ARRAY(SELECT rp.permission_code FROM auth.role_permissions rp
                        WHERE rp.role_id = r.id ORDER BY rp.permission_code) AS permissions,
                  (r.tenant_id IS NOT NULL) AS is_custom
           FROM auth.roles r
           WHERE r.tenant_id IS NULL OR r.tenant_id = $1
           ORDER BY (r.tenant_id IS NOT NULL), r.name"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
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
        "SELECT id FROM auth.roles WHERE name = $1 AND (tenant_id IS NULL OR tenant_id = $2)",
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
    let role_id: Uuid =
        sqlx::query_scalar("INSERT INTO auth.roles (tenant_id, name) VALUES ($1, $2) RETURNING id")
            .bind(user.tenant_id())
            .bind(&name)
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
    let role_id: Uuid =
        sqlx::query_scalar("SELECT id FROM auth.roles WHERE name = $1 AND tenant_id = $2")
            .bind(&name)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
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
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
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
        Some(serde_json::json!({ "name": name, "permissions": body.permissions })),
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
