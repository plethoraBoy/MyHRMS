//! Feature registry spec: all 13 feature keys are On (status `active`).
//! No tenant feature overrides are seeded.

use sqlx::PgPool;

#[sqlx::test(migrations = "../../migrations")]
async fn feature_registry_matches_spec(db: PgPool) {
    let expected: [(&str, &str); 13] = [
        ("ai.assistant", "active"),
        ("attendance.biometric", "active"),
        ("attendance.geofencing", "active"),
        ("attendance.overtime", "active"),
        ("attendance.shifts", "active"),
        ("payroll.payslips", "active"),
        ("payroll.processing", "active"),
        ("payroll.reports", "active"),
        ("payroll.tax", "active"),
        ("recruitment.ats", "active"),
        ("recruitment.interviews", "active"),
        ("recruitment.jobs", "active"),
        ("reports.custom", "active"),
    ];

    for (code, status) in expected {
        let actual: String =
            sqlx::query_scalar("SELECT status FROM shared.module_features WHERE code = $1")
                .bind(code)
                .fetch_one(&db)
                .await
                .unwrap_or_else(|e| panic!("feature {code} is missing: {e}"));
        assert_eq!(actual, status, "feature {code} status");
    }

    let total: i64 = sqlx::query_scalar("SELECT count(*) FROM shared.module_features")
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(total, 13, "exactly the 13 spec features are registered");

    let codes: Vec<&str> = expected.iter().map(|(code, _)| *code).collect();
    let overrides: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM shared.tenant_features WHERE feature_code = ANY($1)",
    )
    .bind(&codes)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(
        overrides, 0,
        "no tenant feature overrides are seeded for the 13 spec features"
    );
}
