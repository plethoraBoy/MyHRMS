//! PostgreSQL-backed tests for the payroll run lifecycle through the
//! application service and the real repository implementation.

use hrms_payroll::application::{EmployeeDirectory, PayrollService};
use hrms_payroll::domain::Money;
use hrms_payroll::domain::PayrollError;
use hrms_payroll::infrastructure::PgPayrollRepository;
use rust_decimal::Decimal;
use sqlx::PgPool;
use uuid::Uuid;

struct StubDirectory(Vec<Uuid>);

impl EmployeeDirectory for StubDirectory {
    async fn active_employee_ids(&self, _tenant: Uuid) -> Result<Vec<Uuid>, PayrollError> {
        Ok(self.0.clone())
    }
}

async fn seed_component(
    db: &PgPool,
    tenant: Uuid,
    code: &str,
    kind: &str,
    calc_type: &str,
    amount: Option<Decimal>,
    percent: Option<Decimal>,
) {
    sqlx::query(
        r#"INSERT INTO payroll.salary_components
           (tenant_id, code, name, kind, calc_type, amount, percent, effective_from)
           VALUES ($1,$2,$2,$3,$4,$5,$6,'2020-01-01')"#,
    )
    .bind(tenant)
    .bind(code)
    .bind(kind)
    .bind(calc_type)
    .bind(amount)
    .bind(percent)
    .execute(db)
    .await
    .unwrap();
}

async fn seed_run(db: &PgPool, tenant: Uuid, year: i32, month: i32) -> Uuid {
    let period: Uuid = sqlx::query_scalar(
        "INSERT INTO payroll.periods (tenant_id, year, month) VALUES ($1,$2,$3) RETURNING id",
    )
    .bind(tenant)
    .bind(year)
    .bind(month)
    .fetch_one(db)
    .await
    .unwrap();
    sqlx::query_scalar(
        "INSERT INTO payroll.runs (tenant_id, period_id) VALUES ($1,$2) RETURNING id",
    )
    .bind(tenant)
    .bind(period)
    .fetch_one(db)
    .await
    .unwrap()
}

fn money(units: i64) -> Decimal {
    Decimal::new(units * 100, 2)
}

#[sqlx::test(migrations = "../../migrations")]
async fn process_run_computes_payslips_then_approve_and_finalize(db: PgPool) {
    let tenant = Uuid::new_v4();
    let employee = Uuid::new_v4();
    let processor = Uuid::new_v4();
    let approver = Uuid::new_v4();
    let finalizer = Uuid::new_v4();

    seed_component(
        &db,
        tenant,
        "BASIC",
        "earning",
        "fixed",
        Some(money(50_000)),
        None,
    )
    .await;
    seed_component(
        &db,
        tenant,
        "HRA",
        "earning",
        "percent_of_basic",
        None,
        Some(Decimal::new(400, 1)),
    )
    .await;
    seed_component(
        &db,
        tenant,
        "PF",
        "deduction",
        "percent_of_basic",
        None,
        Some(Decimal::new(120, 1)),
    )
    .await;
    sqlx::query(
        r#"INSERT INTO payroll.employee_salaries
           (tenant_id, employee_id, basic_amount, effective_from, created_by)
           VALUES ($1,$2,$3,'2020-01-01',$4)"#,
    )
    .bind(tenant)
    .bind(employee)
    .bind(money(50_000))
    .bind(processor)
    .execute(&db)
    .await
    .unwrap();
    // A salary for someone who is no longer employed must be ignored.
    sqlx::query(
        r#"INSERT INTO payroll.employee_salaries
           (tenant_id, employee_id, basic_amount, effective_from, created_by)
           VALUES ($1,$2,$3,'2020-01-01',$4)"#,
    )
    .bind(tenant)
    .bind(Uuid::new_v4())
    .bind(money(90_000))
    .bind(processor)
    .execute(&db)
    .await
    .unwrap();

    let run = seed_run(&db, tenant, 2026, 12).await;
    let service = PayrollService::new(
        PgPayrollRepository::new(db.clone()),
        StubDirectory(vec![employee]),
    );

    let outcome = service.process_run(tenant, run, processor).await.unwrap();
    assert_eq!(outcome.employees, 1, "terminated employee excluded");
    assert_eq!(outcome.totals.earnings, Money::from_decimal(money(70_000)));
    assert_eq!(outcome.totals.deductions, Money::from_decimal(money(6_000)));
    assert_eq!(outcome.totals.net, Money::from_decimal(money(64_000)));

    let net: Decimal = sqlx::query_scalar("SELECT net FROM payroll.payslips WHERE run_id = $1")
        .bind(run)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(net, money(64_000));

    let items: i64 = sqlx::query_scalar("SELECT count(*) FROM payroll.items WHERE run_id = $1")
        .bind(run)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(items, 3);

    // Processing twice is rejected by the domain lifecycle.
    assert!(matches!(
        service.process_run(tenant, run, processor).await,
        Err(PayrollError::InvalidTransition(_))
    ));

    // P4-01 SoD: the processor cannot approve their own run.
    assert!(matches!(
        service.approve_run(tenant, run, processor).await,
        Err(PayrollError::SeparationOfDuties)
    ));

    service.approve_run(tenant, run, approver).await.unwrap();

    // P4-01 SoD: the approver cannot finalize their own approval.
    assert!(matches!(
        service.finalize_run(tenant, run, approver).await,
        Err(PayrollError::SeparationOfDuties)
    ));

    service.finalize_run(tenant, run, finalizer).await.unwrap();
    let status: String = sqlx::query_scalar("SELECT status FROM payroll.runs WHERE id = $1")
        .bind(run)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(status, "finalized");
    service.reverse_run(tenant, run, processor).await.unwrap();
}

#[sqlx::test(migrations = "../../migrations")]
async fn process_without_configuration_fails_cleanly(db: PgPool) {
    let tenant = Uuid::new_v4();
    let run = seed_run(&db, tenant, 2026, 11).await;
    let service = PayrollService::new(
        PgPayrollRepository::new(db.clone()),
        StubDirectory(vec![Uuid::new_v4()]),
    );
    assert!(matches!(
        service.process_run(tenant, run, Uuid::new_v4()).await,
        Err(PayrollError::NoPayrollData)
    ));
    // The failed attempt must not have moved the run out of draft.
    let status: String = sqlx::query_scalar("SELECT status FROM payroll.runs WHERE id = $1")
        .bind(run)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(status, "draft");
}
