//! Database-backed tests for the performance API against a contract stub of
//! the employee service.

use axum::body::{Body, to_bytes};
use axum::extract::{Path, State};
use axum::http::{Request, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use hrms_performance::api;
use hrms_security::{JwtConfig, issue};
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
    manager_employee: Uuid,
    manager_user: Uuid,
}

async fn stub_employee_service(stub: Stub) -> String {
    async fn by_user(Path(user_id): Path<Uuid>, State(state): State<Stub>) -> Json<Value> {
        let employee = if user_id == state.outsider_user {
            state.outsider_employee
        } else if user_id == state.manager_user {
            state.manager_employee
        } else {
            state.employee
        };
        Json(json!({ "data": { "id": employee, "status": "active" } }))
    }
    async fn reports(Path(_id): Path<Uuid>) -> Json<Value> {
        Json(json!({ "data": [] }))
    }
    async fn manager(Path(_id): Path<Uuid>, State(state): State<Stub>) -> Json<Value> {
        Json(
            json!({ "data": { "manager_id": Uuid::nil(), "manager_user_id": state.manager_user } }),
        )
    }
    let app = Router::new()
        .route("/internal/employees/by-user/{user_id}", get(by_user))
        .route("/internal/employees/{id}/reports", get(reports))
        .route("/internal/employees/{id}/manager", get(manager))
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
async fn goal_weights_cannot_exceed_one_hundred(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let employee = Uuid::new_v4();
    let user = Uuid::new_v4();
    let url = stub_employee_service(Stub {
        employee,
        outsider_employee: Uuid::new_v4(),
        outsider_user: Uuid::new_v4(),
        manager_employee: Uuid::new_v4(),
        manager_user: Uuid::new_v4(),
    })
    .await;
    let me = token(tenant, user, &["employee"], &["performance.view"]);

    let create = |weight: i32| {
        let app = app(db.clone(), url.clone());
        let me = me.clone();
        async move {
            send(
                app,
                "POST",
                "/api/v1/performance/goals",
                &me,
                Some(json!({ "title": format!("Goal {weight}"), "weight": weight })),
            )
            .await
        }
    };
    assert_eq!(create(60).await.0, StatusCode::CREATED);
    assert_eq!(create(50).await.0, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(create(40).await.0, StatusCode::CREATED);

    let app = app(db, url);
    let (status, _) = send(
        app,
        "POST",
        "/api/v1/performance/goals",
        &me,
        Some(json!({ "title": "Wrong owner", "employee_id": Uuid::new_v4() })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[sqlx::test(migrations = "../../migrations")]
async fn review_lifecycle_and_access(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let other_tenant = Uuid::new_v4();
    seed_tenant(&db, other_tenant).await;
    let employee = Uuid::new_v4();
    let user = Uuid::new_v4();
    let manager_user = Uuid::new_v4();
    let outsider_user = Uuid::new_v4();
    let url = stub_employee_service(Stub {
        employee,
        outsider_employee: Uuid::new_v4(),
        outsider_user,
        manager_employee: Uuid::new_v4(),
        manager_user,
    })
    .await;
    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &[
            "performance.view",
            "performance.manage",
            "performance.review",
        ],
    );
    let me = token(tenant, user, &["employee"], &["performance.view"]);
    let manager = token(
        tenant,
        manager_user,
        &["manager"],
        &["performance.view", "performance.review"],
    );
    let outsider = token(tenant, outsider_user, &["employee"], &["performance.view"]);
    let foreign_hr = token(
        other_tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &[
            "performance.view",
            "performance.manage",
            "performance.review",
        ],
    );

    let (status, cycle) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/performance/cycles",
        &hr,
        Some(
            json!({ "name": "FY 2027", "period_start": "2026-04-01", "period_end": "2027-03-31" }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{cycle}");
    let cycle_id = cycle["data"]["id"].as_str().unwrap().to_string();

    let (status, review) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/performance/reviews",
        &hr,
        Some(json!({ "cycle_id": cycle_id, "employee_id": employee })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{review}");
    assert_eq!(
        review["data"]["reviewer_id"].as_str().unwrap(),
        manager_user.to_string()
    );
    let review_id = review["data"]["id"].as_str().unwrap().to_string();

    let get_review = |token: String| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/performance/reviews/{review_id}");
        async move { send(app, "GET", &uri, &token, None).await }
    };
    assert_eq!(get_review(me.clone()).await.0, StatusCode::OK);
    assert_eq!(
        get_review(manager.clone()).await.0,
        StatusCode::FORBIDDEN,
        "manager without a report link"
    );
    assert_eq!(get_review(outsider.clone()).await.0, StatusCode::FORBIDDEN);
    assert_eq!(
        get_review(foreign_hr.clone()).await.0,
        StatusCode::NOT_FOUND,
        "tenant isolation"
    );

    let self_submit = |token: String| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/performance/reviews/{review_id}/self");
        async move {
            send(
                app,
                "POST",
                &uri,
                &token,
                Some(json!({ "self_assessment": "Shipped the payroll module." })),
            )
            .await
        }
    };
    assert_eq!(self_submit(me.clone()).await.0, StatusCode::OK);
    assert_eq!(
        self_submit(me.clone()).await.0,
        StatusCode::CONFLICT,
        "self-assessment is one-shot"
    );

    let manager_submit = |token: String, rating: f64| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/performance/reviews/{review_id}/manager");
        async move {
            send(
                app,
                "POST",
                &uri,
                &token,
                Some(json!({ "manager_assessment": "Strong quarter.", "rating": rating })),
            )
            .await
        }
    };
    assert_eq!(
        manager_submit(manager.clone(), 6.0).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(manager_submit(manager.clone(), 4.5).await.0, StatusCode::OK);
    assert_eq!(
        manager_submit(manager.clone(), 4.0).await.0,
        StatusCode::CONFLICT,
        "completed reviews are final"
    );

    let rating: rust_decimal::Decimal =
        sqlx::query_scalar("SELECT rating FROM perf.reviews WHERE id = $1")
            .bind(Uuid::parse_str(&review_id).unwrap())
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(rating, rust_decimal::Decimal::new(45, 1));
}

#[sqlx::test(migrations = "../../migrations")]
async fn engagement_recognition_skills_and_succession(db: PgPool) {
    let tenant = Uuid::new_v4();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Talent Co', 'talent-co')")
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    let company_id: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Talent Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    let giver_employee = Uuid::new_v4();
    let receiver_employee = Uuid::new_v4();
    for (id, number, first) in [
        (giver_employee, "E-1", "Ada"),
        (receiver_employee, "E-2", "Grace"),
    ] {
        sqlx::query(
            "INSERT INTO emp.employees (id, tenant_id, employee_number, first_name, last_name, joining_date, designation, company_id) \
             VALUES ($1, $2, $3, $4, 'Hopper', '2026-01-05', 'Engineer', $5)",
        )
        .bind(id)
        .bind(tenant)
        .bind(number)
        .bind(first)
        .bind(company_id)
        .execute(&db)
        .await
        .unwrap();
    }

    let giver_user = Uuid::new_v4();
    let url = stub_employee_service(Stub {
        employee: giver_employee,
        outsider_employee: Uuid::new_v4(),
        outsider_user: Uuid::new_v4(),
        manager_employee: Uuid::new_v4(),
        manager_user: Uuid::new_v4(),
    })
    .await;
    let app =
        || api::router_with_employee_url(db.clone(), jwt_config(), INTERNAL.into(), url.clone());

    let employee = token(
        tenant,
        giver_user,
        &["employee"],
        &["engagement.view", "performance.view"],
    );
    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &[
            "engagement.view",
            "engagement.manage",
            "performance.view",
            "performance.manage",
        ],
    );

    // Recognition: employee recognizes a peer; self-recognition is refused.
    let (status, _) = send(
        app(),
        "POST",
        "/api/v1/performance/recognitions",
        &employee,
        Some(json!({ "receiver_employee_id": giver_employee, "message": "Great work" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, recognition) = send(
        app(),
        "POST",
        "/api/v1/performance/recognitions",
        &employee,
        Some(json!({
            "receiver_employee_id": receiver_employee,
            "category": "values",
            "message": "Helped the team ship on time",
            "points": 25
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{recognition}");

    // Survey: HR creates and opens; employee responds; HR reads aggregates.
    let (status, survey) = send(
        app(),
        "POST",
        "/api/v1/performance/engagement/surveys",
        &hr,
        Some(json!({ "title": "Q1 pulse" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{survey}");
    let survey_id = survey["data"]["id"].as_str().unwrap().to_string();

    let (status, _) = send(
        app(),
        "POST",
        &format!("/api/v1/performance/engagement/surveys/{survey_id}/responses"),
        &employee,
        Some(json!({ "score": 4 })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "draft survey takes no responses"
    );

    let (status, _) = send(
        app(),
        "POST",
        &format!("/api/v1/performance/engagement/surveys/{survey_id}/status"),
        &hr,
        Some(json!({ "status": "open" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = send(
        app(),
        "POST",
        &format!("/api/v1/performance/engagement/surveys/{survey_id}/responses"),
        &employee,
        Some(json!({ "score": 4, "comment": "Good quarter" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, results) = send(
        app(),
        "GET",
        &format!("/api/v1/performance/engagement/surveys/{survey_id}/results"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(results["data"]["responses"], 1);
    assert_eq!(results["data"]["average_score"], 4.0);

    let (status, _) = send(
        app(),
        "GET",
        &format!("/api/v1/performance/engagement/surveys/{survey_id}/results"),
        &employee,
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "raw aggregates are manager-only"
    );

    // Skills: employees may record their own; succession is HR-only.
    let (status, _) = send(
        app(),
        "POST",
        "/api/v1/performance/skills",
        &employee,
        Some(json!({ "employee_id": giver_employee, "skill": "Rust", "proficiency": 4 })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, _) = send(
        app(),
        "POST",
        "/api/v1/performance/succession",
        &employee,
        Some(json!({ "position_title": "CTO", "candidate_employee_id": giver_employee })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, plan) = send(
        app(),
        "POST",
        "/api/v1/performance/succession",
        &hr,
        Some(json!({
            "position_title": "Engineering Lead",
            "candidate_employee_id": receiver_employee,
            "readiness": "ready_1_year"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{plan}");
}
