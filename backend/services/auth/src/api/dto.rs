use chrono::{DateTime, Utc};
use hrms_common::PageRequest;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Clone, FromRow)]
pub(super) struct UserRow {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub email: String,
    pub full_name: String,
    pub password_hash: String,
    pub status: String,
    pub locked_until: Option<DateTime<Utc>>,
    pub mfa_enabled: bool,
    pub mfa_secret: Option<String>,
    pub mfa_recovery_codes: Vec<String>,
    pub token_version: i32,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub tenant_slug: String,
    pub email: String,
    pub password: String,
    /// Required only when the account has MFA enabled; the first attempt
    /// answers 401 MFA_REQUIRED so the client can prompt for it.
    pub totp_code: Option<String>,
}

#[derive(Serialize)]
pub struct LoginResponse {
    pub access_token: String,
    pub refresh_token: String,
    pub token_type: &'static str,
    pub expires_in: i64,
    pub user_id: Uuid,
    pub tenant_id: Uuid,
    /// Workspace slug; the frontend uses it to distinguish the platform tenant.
    pub tenant_slug: String,
    pub email: String,
    pub full_name: String,
    pub roles: Vec<String>,
    pub permissions: Vec<String>,
}

/// Login result. Either a full session, or - when the platform policy
/// `security.require_mfa_platform_admins` is on and the administrator has not
/// enrolled yet - a restricted response carrying only a short-lived setup
/// token. The setup token is accepted by the MFA enroll/activate endpoints and
/// by nothing else, so the administrator can enroll without being locked out.
#[derive(Serialize)]
#[serde(untagged)]
pub enum LoginOutcome {
    Session(LoginResponse),
    MfaSetupRequired(MfaSetupRequiredResponse),
}

/// `data` shape of the restricted login: no access or refresh token is issued.
#[derive(Serialize)]
pub struct MfaSetupRequiredResponse {
    pub mfa_setup_required: bool,
    /// Short-lived bearer token limited to `/auth/mfa/enroll` and
    /// `/auth/mfa/activate`; every other endpoint rejects it.
    pub mfa_setup_token: String,
    pub token_type: &'static str,
    pub expires_in: i64,
    pub user_id: Uuid,
    pub tenant_id: Uuid,
    pub tenant_slug: String,
    pub email: String,
    pub full_name: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateUserRequest {
    pub tenant_id: Uuid,
    pub email: String,
    pub full_name: String,
    pub password: String,
    pub roles: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct AuditQuery {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub actor_id: Option<Uuid>,
    #[serde(default)]
    pub action: Option<String>,
    #[serde(default)]
    pub entity_type: Option<String>,
    #[serde(default)]
    pub from: Option<chrono::DateTime<chrono::Utc>>,
    #[serde(default)]
    pub to: Option<chrono::DateTime<chrono::Utc>>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct AccessUserRow {
    pub id: Uuid,
    pub email: String,
    pub full_name: String,
    pub status: String,
    pub mfa_enabled: bool,
    pub roles: Vec<String>,
    pub extra_permissions: Vec<String>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct PermissionRow {
    pub code: String,
    pub description: String,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct RoleRow {
    pub name: String,
    pub permissions: Vec<String>,
    pub is_custom: bool,
    pub label: Option<String>,
    pub user_count: i64,
    pub color: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct RoleBody {
    pub role: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct PermissionBody {
    pub code: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct UserStatusBody {
    pub status: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct InviteCreate {
    pub email: String,
    #[serde(default)]
    pub full_name: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct InviteAccept {
    pub token: String,
    pub password: String,
    #[serde(default)]
    pub full_name: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct RefreshRequest {
    pub refresh_token: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct UpdateMeRequest {
    pub full_name: Option<String>,
    pub job_title: Option<String>,
    pub language: Option<String>,
    pub timezone: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ChangePasswordRequest {
    pub current_password: String,
    pub new_password: String,
}

#[derive(Debug, Deserialize)]
pub struct AdminCreateUserRequest {
    pub email: String,
    pub full_name: String,
    pub password: String,
    #[serde(default)]
    pub roles: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CreateRoleRequest {
    pub name: String,
    #[serde(default)]
    pub permissions: Vec<String>,
    /// Optional semantic chip color key (e.g. "blue", "rose"). Stored as-is.
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct UpdateRoleRequest {
    #[serde(default)]
    pub permissions: Vec<String>,
    /// Display label for this workspace's copy of the role. `None` leaves the
    /// current label untouched; an empty string clears it back to the code.
    #[serde(default)]
    pub label: Option<String>,
    /// Optional semantic chip color key. `None` leaves current color unchanged; empty string clears it.
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Serialize, FromRow)]
pub(super) struct SessionRow {
    pub id: Uuid,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub revoked_at: Option<DateTime<Utc>>,
}
