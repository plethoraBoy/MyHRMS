//! Database-backed tests for the employee detail sub-resources: employment,
//! effective-dated history, documents, generic update and separation, plus
//! manager scoping on the scoped reads. Rows are seeded directly; the auth
//! and organization HTTP stubs are not needed by these read/update paths.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_employee::api;
use hrms_security::{JwtConfig, issue};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL: &str = "integration-internal-token";

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn token(user: Uuid, tenant: Uuid, roles: &[&str], perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        user,
        tenant,
        roles.iter().map(|r| r.to_string()).collect(),
        perms.iter().map(|p| p.to_string()).collect(),
        0,
        900,
    )
    .unwrap()
}

async fn send(
    app: Router,
    method: &str,
    uri: &str,
    token: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let response = app
        .oneshot(
            Request::builder()
                .method(method)
                .uri(uri)
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {token}"))
                .body(
                    body.map(|b| Body::from(b.to_string()))
                        .unwrap_or_else(Body::empty),
                )
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

struct Seed {
    tenant: Uuid,
    other_tenant: Uuid,
    manager_user: Uuid,
    manager_emp: Uuid,
    report_emp: Uuid,
    stranger_emp: Uuid,
}

async fn seed(db: &PgPool) -> Seed {
    let tenant: Uuid = sqlx::query_scalar(
        "INSERT INTO org.tenants (name, slug) VALUES ('Emp Co', 'emp-co') RETURNING id",
    )
    .fetch_one(db)
    .await
    .unwrap();
    let other_tenant: Uuid = sqlx::query_scalar(
        "INSERT INTO org.tenants (name, slug) VALUES ('Other Co', 'emp-other') RETURNING id",
    )
    .fetch_one(db)
    .await
    .unwrap();
    let company: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Emp Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(db)
    .await
    .unwrap();
    let manager_user: Uuid = sqlx::query_scalar(
        "INSERT INTO auth.users (tenant_id, email, full_name, password_hash) VALUES ($1, 'mgr@emp.local', 'Mgr', 'x') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(db)
    .await
    .unwrap();
    let mk = |number: &str, user: Option<Uuid>, manager: Option<Uuid>| {
        let db = db.clone();
        let number = number.to_string();
        async move {
            sqlx::query_scalar::<_, Uuid>(
                "INSERT INTO emp.employees (tenant_id, user_id, employee_number, first_name, last_name, joining_date, designation, company_id, manager_id) VALUES ($1,$2,$3,'A','B','2026-01-05','Engineer',$4,$5) RETURNING id",
            )
            .bind(tenant)
            .bind(user)
            .bind(number)
            .bind(company)
            .bind(manager)
            .fetch_one(&db)
            .await
            .unwrap()
        }
    };
    let manager_emp = mk("EMP-MGR", Some(manager_user), None).await;
    let report_emp = mk("EMP-REP", None, Some(manager_emp)).await;
    let stranger_emp = mk("EMP-STR", None, None).await;
    sqlx::query(
        "INSERT INTO emp.employment_history (tenant_id, employee_id, change_type, snapshot) VALUES ($1,$2,'create','{}')",
    )
    .bind(tenant)
    .bind(report_emp)
    .execute(db)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO org.documents (tenant_id, name, category, mime_type, size_bytes, owner_employee_id, created_by_user_id) VALUES ($1,'Offer letter','contract','text/plain',10,$2,$3)",
    )
    .bind(tenant)
    .bind(report_emp)
    .bind(manager_user)
    .execute(db)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO org.documents (tenant_id, name, category, mime_type, size_bytes, owner_employee_id, created_by_user_id) VALUES ($1,'Stranger doc','general','text/plain',10,$2,$3)",
    )
    .bind(tenant)
    .bind(stranger_emp)
    .bind(manager_user)
    .execute(db)
    .await
    .unwrap();
    Seed {
        tenant,
        other_tenant,
        manager_user,
        manager_emp,
        report_emp,
        stranger_emp,
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn history_employment_documents_and_manager_scope(db: PgPool) {
    let s = seed(&db).await;
    let app = || api::router(db.clone(), jwt_config(), INTERNAL.into());
    let hr = token(
        Uuid::new_v4(),
        s.tenant,
        &["hr_manager"],
        &["employee.view", "employee.update", "employee.status.manage"],
    );
    let id = s.report_emp;

    // Employment read mirrors the employee row.
    let (status, body) = send(
        app(),
        "GET",
        &format!("/api/v1/employees/{id}/employment"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["id"], id.to_string());

    // History starts with the seeded create row.
    let (status, body) = send(
        app(),
        "GET",
        &format!("/api/v1/employees/{id}/history"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"].as_array().unwrap().len(), 1);

    // Generic PATCH records an 'update' history row; afterwards history has 2.
    let (status, body) = send(
        app(),
        "PATCH",
        &format!("/api/v1/employees/{id}"),
        &hr,
        Some(json!({ "designation": "Senior Engineer" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["designation"], "Senior Engineer");
    let (status, body) = send(
        app(),
        "GET",
        &format!("/api/v1/employees/{id}/history"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let types: Vec<String> = body["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["change_type"].as_str().unwrap().to_string())
        .collect();
    assert!(types.contains(&"update".to_string()), "{types:?}");

    // Documents list only rows owned by this employee.
    let (status, body) = send(
        app(),
        "GET",
        &format!("/api/v1/employees/{id}/documents"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let docs = body["data"].as_array().unwrap();
    assert_eq!(docs.len(), 1);
    assert_eq!(docs[0]["name"], "Offer letter");

    // Viewer without employee.update cannot PATCH.
    let viewer = token(
        Uuid::new_v4(),
        s.tenant,
        &["hr_manager"],
        &["employee.view"],
    );
    let (status, _) = send(
        app(),
        "PATCH",
        &format!("/api/v1/employees/{id}"),
        &viewer,
        Some(json!({ "designation": "Nope" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Cross-tenant reads are 404, never leaked.
    let outsider = token(
        Uuid::new_v4(),
        s.other_tenant,
        &["hr_manager"],
        &["employee.view"],
    );
    let (status, _) = send(
        app(),
        "GET",
        &format!("/api/v1/employees/{id}/history"),
        &outsider,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Manager scope: reports and own record readable, strangers forbidden.
    let mgr = token(s.manager_user, s.tenant, &["manager"], &["employee.view"]);
    let (status, _) = send(
        app(),
        "GET",
        &format!("/api/v1/employees/{id}/history"),
        &mgr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = send(
        app(),
        "GET",
        &format!("/api/v1/employees/{}/employment", s.manager_emp),
        &mgr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "manager sees own employment record");
    let (status, _) = send(
        app(),
        "GET",
        &format!("/api/v1/employees/{}/history", s.stranger_emp),
        &mgr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[sqlx::test(migrations = "../../migrations")]
async fn separation_terminates_and_records_history(db: PgPool) {
    let s = seed(&db).await;
    let app = || api::router(db.clone(), jwt_config(), INTERNAL.into());
    let hr = token(
        Uuid::new_v4(),
        s.tenant,
        &["hr_manager"],
        &["employee.view", "employee.update", "employee.status.manage"],
    );
    let id = s.report_emp;

    // Plural transfers alias drives the same effective-dated transfer.
    let (status, body) = send(
        app(),
        "POST",
        &format!("/api/v1/employees/{id}/transfers"),
        &hr,
        Some(json!({ "effective_from": "2026-02-01" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let (status, body) = send(
        app(),
        "POST",
        &format!("/api/v1/employees/{id}/separations"),
        &hr,
        Some(json!({ "reason": "resigned", "separation_date": "2026-03-15" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["status"], "terminated");

    let (status, body) = send(
        app(),
        "GET",
        &format!("/api/v1/employees/{id}/history"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let rows = body["data"].as_array().unwrap();
    let sep = rows
        .iter()
        .find(|r| r["change_type"] == "separation")
        .expect("separation history row");
    assert_eq!(sep["effective_from"], "2026-03-15");
    assert_eq!(sep["snapshot"]["reason"], "resigned");
}

#[sqlx::test(migrations = "../../migrations")]
async fn write_authz_enforces_permission_and_object_scope(db: PgPool) {
    let s = seed(&db).await;
    let app = || api::router(db.clone(), jwt_config(), INTERNAL.into());
    let id = s.report_emp;

    // Role name alone is not enough for delete: tenant_admin role without the
    // employee.delete permission must be denied (regression: old role-name check).
    let tenant_admin_no_perm = token(
        Uuid::new_v4(),
        s.tenant,
        &["tenant_admin"],
        &["employee.view"],
    );
    let (status, _) = send(
        app(),
        "DELETE",
        &format!("/api/v1/employees/{id}"),
        &tenant_admin_no_perm,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // hr_manager has status.manage but must not hard-delete.
    let hr = token(
        Uuid::new_v4(),
        s.tenant,
        &["hr_manager"],
        &["employee.view", "employee.update", "employee.status.manage"],
    );
    let (status, _) = send(
        app(),
        "DELETE",
        &format!("/api/v1/employees/{id}"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // BOLA/IDOR defense-in-depth: a manager-only caller with a mis-granted
    // write permission cannot mutate an employee outside their reporting line.
    let rogue_manager = token(
        s.manager_user,
        s.tenant,
        &["manager"],
        &["employee.view", "employee.update", "employee.status.manage"],
    );
    let (status, _) = send(
        app(),
        "PATCH",
        &format!("/api/v1/employees/{}", s.stranger_emp),
        &rogue_manager,
        Some(json!({ "designation": "Hacked" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = send(
        app(),
        "POST",
        &format!("/api/v1/employees/{}/transfers", s.stranger_emp),
        &rogue_manager,
        Some(json!({ "effective_from": "2026-02-01" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = send(
        app(),
        "PATCH",
        &format!("/api/v1/employees/{}/status", s.stranger_emp),
        &rogue_manager,
        Some(json!({ "status": "suspended" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Same manager can mutate their direct report (object scope allows it).
    let (status, body) = send(
        app(),
        "PATCH",
        &format!("/api/v1/employees/{id}"),
        &rogue_manager,
        Some(json!({ "designation": "Scoped Update" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // Tenant mismatch on write is 404 (no existence leak).
    let outsider = token(
        Uuid::new_v4(),
        s.other_tenant,
        &["hr_manager"],
        &[
            "employee.view",
            "employee.update",
            "employee.status.manage",
            "employee.delete",
        ],
    );
    let (status, _) = send(
        app(),
        "PATCH",
        &format!("/api/v1/employees/{id}"),
        &outsider,
        Some(json!({ "designation": "Nope" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = send(
        app(),
        "DELETE",
        &format!("/api/v1/employees/{id}"),
        &outsider,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Properly permissioned delete succeeds.
    let admin = token(
        Uuid::new_v4(),
        s.tenant,
        &["tenant_admin"],
        &["employee.view", "employee.delete"],
    );
    let (status, _) = send(
        app(),
        "DELETE",
        &format!("/api/v1/employees/{id}"),
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}
