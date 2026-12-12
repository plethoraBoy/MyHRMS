import pathlib

p = pathlib.Path("backend/services/organization/src/api.rs")
s = p.read_text(encoding="utf-8")

old = """async fn set_platform_organization_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<OrganizationStatusRequest>,
) -> ApiResult<Json<ApiResponse<PlatformOrganization>>> {
    require_platform(&user)?;
    let status = body.status.to_lowercase();
    if status != "active" && status != "suspended" {
        return Err(ApiError::Validation(
            "status must be active or suspended".into(),
        ));
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;"""

new = """async fn set_platform_organization_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<OrganizationStatusRequest>,
) -> ApiResult<Json<ApiResponse<PlatformOrganization>>> {
    require_platform(&user)?;
    let status = body.status.to_lowercase();
    if status != "active" && status != "suspended" {
        return Err(ApiError::Validation(
            "status must be active or suspended".into(),
        ));
    }
    // Protect the default/platform organization from being suspended.
    if status == "suspended" {
        let slug: Option<String> = sqlx::query_scalar("SELECT slug FROM org.tenants WHERE id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
        if let Some(slug) = slug {
            let s = slug.to_lowercase();
            if s == "platform" || s == "default" {
                return Err(ApiError::Validation(
                    "Cannot suspend the default/platform organization.".into(),
                ));
            }
        }
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;"""

if old not in s:
    print("NOT FOUND")
else:
    s = s.replace(old, new, 1)
    p.write_text(s, encoding="utf-8")
    print("REPLACED")
