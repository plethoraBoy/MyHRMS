//! Database-backed tests for the service desk API against an employee-service stub.

use axum::body::{Body, to_bytes};
use axum::extract::{Path, State};
use axum::http::{Request, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use hrms_security::{JwtConfig, issue};
use hrms_servicedesk::api;
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL: &str = "integration-internal-token";

#[derive(Clone)]
struct Stub {
    employee: Uuid,
    outsider_employee: Uuid,
    outsider_user: Uuid,
}

async fn stub_employee_service(stub: Stub) -> String {
    async fn by_user(Path(user_id): Path<Uuid>, State(state): State<Stub>) -> Json<Value> {
        let employee = if user_id == state.outsider_user {
            state.outsider_employee
        } else {
            state.employee
        };
        Json(json!({ "data": { "id": employee, "status": "active" } }))
    }
    let app = Router::new()
        .route("/internal/employees/by-user/{user_id}", get(by_user))
        .with_state(stub);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    format!("http://{addr}")
}

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn token(tenant: Uuid, user: Uuid, roles: &[&str], perms: &[&str]) -> String {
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

async fn seed_tenant(db: &PgPool, tenant: Uuid) {
    let slug = format!("t-{}", &tenant.simple().to_string()[..12]);
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $3)")
        .bind(tenant)
        .bind(&slug)
        .bind(&slug)
        .execute(db)
        .await
        .unwrap();
}

fn app(db: PgPool, employee_url: String) -> Router {
    api::router_with_employee_url(db, jwt_config(), INTERNAL.into(), employee_url)
}

#[sqlx::test(migrations = "../../migrations")]
async fn ticket_scope_and_tenant_isolation(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let user = Uuid::new_v4();
    let outsider_user = Uuid::new_v4();
    let url = stub_employee_service(Stub {
        employee: Uuid::new_v4(),
        outsider_employee: Uuid::new_v4(),
        outsider_user,
    })
    .await;

    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &[
            "servicedesk.view",
            "servicedesk.submit",
            "servicedesk.manage",
        ],
    );
    let me = token(
        tenant,
        user,
        &["employee"],
        &["servicedesk.view", "servicedesk.submit"],
    );
    let outsider = token(tenant, outsider_user, &["employee"], &["servicedesk.view"]);
    let foreign_tenant = Uuid::new_v4();
    seed_tenant(&db, foreign_tenant).await;
    let foreign_hr = token(
        foreign_tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["servicedesk.view", "servicedesk.manage"],
    );

    let (status, category) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/servicedesk/categories",
        &hr,
        Some(json!({ "name": "Payroll query" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{category}");
    let category_id = category["data"]["id"].as_str().unwrap().to_string();

    let (status, ticket) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/servicedesk/tickets",
        &me,
        Some(json!({ "subject": "Wrong tax deduction", "category_id": category_id, "priority": "high" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{ticket}");
    assert_eq!(ticket["data"]["status"], "open");
    let ticket_id = ticket["data"]["id"].as_str().unwrap().to_string();

    let list = |token: String| {
        let app = app(db.clone(), url.clone());
        async move { send(app, "GET", "/api/v1/servicedesk/tickets", &token, None).await }
    };
    assert_eq!(
        list(me.clone()).await.1["data"].as_array().unwrap().len(),
        1
    );
    assert_eq!(
        list(outsider.clone()).await.1["data"]
            .as_array()
            .unwrap()
            .len(),
        0
    );
    assert_eq!(
        list(hr.clone()).await.1["data"].as_array().unwrap().len(),
        1
    );
    assert_eq!(
        list(foreign_hr.clone()).await.1["data"]
            .as_array()
            .unwrap()
            .len(),
        0,
        "tenant isolation"
    );

    let get_ticket = |token: String| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/servicedesk/tickets/{ticket_id}");
        async move { send(app, "GET", &uri, &token, None).await }
    };
    assert_eq!(get_ticket(me.clone()).await.0, StatusCode::OK);
    assert_eq!(get_ticket(outsider.clone()).await.0, StatusCode::FORBIDDEN);
    assert_eq!(
        get_ticket(foreign_hr.clone()).await.0,
        StatusCode::NOT_FOUND
    );

    let (status, _) = send(
        app(db.clone(), url),
        "POST",
        "/api/v1/servicedesk/tickets",
        &me,
        Some(json!({ "subject": "Bad", "category_id": Uuid::new_v4() })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "unknown category");

    let (status, _) = send(
        app(db, String::new()),
        "POST",
        "/api/v1/servicedesk/tickets",
        &me,
        Some(json!({ "subject": "Bad priority", "priority": "whenever" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "invalid priority");
}

#[sqlx::test(migrations = "../../migrations")]
async fn lifecycle_permissions_and_internal_notes(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let user = Uuid::new_v4();
    let outsider_user = Uuid::new_v4();
    let url = stub_employee_service(Stub {
        employee: Uuid::new_v4(),
        outsider_employee: Uuid::new_v4(),
        outsider_user,
    })
    .await;
    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &[
            "servicedesk.view",
            "servicedesk.submit",
            "servicedesk.manage",
        ],
    );
    let me = token(
        tenant,
        user,
        &["employee"],
        &["servicedesk.view", "servicedesk.submit"],
    );

    let (_, ticket) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/servicedesk/tickets",
        &me,
        Some(json!({ "subject": "Need a salary letter" })),
    )
    .await;
    let ticket_id = ticket["data"]["id"].as_str().unwrap().to_string();

    let set_status = |token: String, status: &'static str| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/servicedesk/tickets/{ticket_id}/status");
        async move {
            send(
                app,
                "POST",
                &uri,
                &token,
                Some(json!({ "status": status, "note": "update" })),
            )
            .await
        }
    };

    assert_eq!(
        set_status(me.clone(), "in_progress").await.0,
        StatusCode::FORBIDDEN,
        "only staff pick up tickets"
    );
    assert_eq!(
        set_status(hr.clone(), "in_progress").await.0,
        StatusCode::OK
    );
    assert_eq!(set_status(hr.clone(), "resolved").await.0, StatusCode::OK);
    assert_eq!(
        set_status(me.clone(), "open").await.0,
        StatusCode::OK,
        "requester can reopen"
    );

    let comment = |token: String, is_internal: bool| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/servicedesk/tickets/{ticket_id}/comments");
        async move {
            send(
                app,
                "POST",
                &uri,
                &token,
                Some(json!({ "body": "details", "is_internal": is_internal })),
            )
            .await
        }
    };
    assert_eq!(comment(me.clone(), false).await.0, StatusCode::CREATED);
    assert_eq!(
        comment(me.clone(), true).await.0,
        StatusCode::FORBIDDEN,
        "requesters cannot write internal notes"
    );
    assert_eq!(comment(hr.clone(), true).await.0, StatusCode::CREATED);

    let get_ticket = |token: String| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/servicedesk/tickets/{ticket_id}");
        async move { send(app, "GET", &uri, &token, None).await }
    };
    let (_, mine) = get_ticket(me.clone()).await;
    let (_, staff) = get_ticket(hr.clone()).await;
    // Each status change with a note also adds a visible comment, so staff sees
    // one more (the internal note) than the requester.
    let mine_comments = mine["data"]["comments"].as_array().unwrap().len();
    let staff_comments = staff["data"]["comments"].as_array().unwrap().len();
    assert_eq!(staff_comments, mine_comments + 1);

    let assign = |token: String| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/servicedesk/tickets/{ticket_id}/assign");
        async move {
            send(
                app,
                "POST",
                &uri,
                &token,
                Some(json!({ "assignee_user_id": Uuid::new_v4() })),
            )
            .await
        }
    };
    assert_eq!(assign(me.clone()).await.0, StatusCode::FORBIDDEN);
    let (status, assigned) = assign(hr.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(assigned["data"]["assignee_user_id"].is_string());

    assert_eq!(
        set_status(me.clone(), "closed").await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        set_status(hr.clone(), "in_progress").await.0,
        StatusCode::OK
    );
    assert_eq!(set_status(hr.clone(), "resolved").await.0, StatusCode::OK);
    assert_eq!(set_status(hr.clone(), "closed").await.0, StatusCode::OK);
    assert_eq!(
        set_status(hr.clone(), "in_progress").await.0,
        StatusCode::CONFLICT,
        "closed is final"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn posh_cases_are_committee_only(db: PgPool) {
    let tenant = Uuid::new_v4();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Posh Co', 'posh-co')")
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    let company_id: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Posh Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    let subject: Uuid = sqlx::query_scalar(
        "INSERT INTO emp.employees (tenant_id, employee_number, first_name, last_name, joining_date, designation, company_id) \
         VALUES ($1, 'E-1', 'Sam', 'Subject', '2026-01-05', 'Engineer', $2) RETURNING id",
    )
    .bind(tenant)
    .bind(company_id)
    .fetch_one(&db)
    .await
    .unwrap();

    let url = stub_employee_service(Stub {
        employee: Uuid::new_v4(),
        outsider_employee: Uuid::new_v4(),
        outsider_user: Uuid::new_v4(),
    })
    .await;
    let app =
        || api::router_with_employee_url(db.clone(), jwt_config(), INTERNAL.into(), url.clone());

    let committee = token(
        tenant,
        Uuid::new_v4(),
        &["posh_committee"],
        &["posh.view", "posh.manage"],
    );
    let employee = token(tenant, Uuid::new_v4(), &["employee"], &["servicedesk.view"]);

    let (status, _) = send(
        app(),
        "GET",
        "/api/v1/servicedesk/posh-cases",
        &employee,
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "ordinary employees cannot list POSH cases"
    );

    let (status, case) = send(
        app(),
        "POST",
        "/api/v1/servicedesk/posh-cases",
        &committee,
        Some(json!({
            "subject_employee_id": subject,
            "category": "workplace_harassment",
            "summary": "Complaint received via committee intake."
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{case}");
    assert!(
        case["data"]["case_ref"]
            .as_str()
            .unwrap()
            .starts_with("POSH-")
    );
    let case_id = case["data"]["id"].as_str().unwrap().to_string();

    let advance = |token: String, status: &'static str, outcome: Option<&'static str>| {
        let app = app();
        let case_id = case_id.clone();
        async move {
            send(
                app,
                "POST",
                &format!("/api/v1/servicedesk/posh-cases/{case_id}/status"),
                &token,
                Some(json!({ "status": status, "outcome": outcome })),
            )
            .await
        }
    };

    assert_eq!(
        advance(committee.clone(), "resolved", None).await.0,
        StatusCode::CONFLICT,
        "received cannot jump to resolved"
    );
    assert_eq!(
        advance(committee.clone(), "inquiry", None).await.0,
        StatusCode::OK
    );
    assert_eq!(
        advance(committee.clone(), "committee_review", None).await.0,
        StatusCode::OK
    );
    assert_eq!(
        advance(committee.clone(), "resolved", None).await.0,
        StatusCode::UNPROCESSABLE_ENTITY,
        "outcome required"
    );
    assert_eq!(
        advance(
            committee.clone(),
            "resolved",
            Some("Conciliated; training scheduled.")
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        advance(committee.clone(), "closed", None).await.0,
        StatusCode::OK
    );

    let (status, list) = send(
        app(),
        "GET",
        "/api/v1/servicedesk/posh-cases",
        &committee,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["data"].as_array().unwrap().len(), 1);
}
