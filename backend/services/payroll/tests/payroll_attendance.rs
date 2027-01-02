//! Attendance → payroll linkage: recorded absences and overtime in the run
//! period become Loss-of-Pay / Overtime payslip items during processing.

use hrms_payroll::application::{EmployeeDirectory, PayrollService};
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

fn money(units: i64) -> Decimal {
    Decimal::new(units * 100, 2)
}

async fn seed_basic_setup(db: &PgPool, tenant: Uuid, employee: Uuid, actor: Uuid) {
    // A BASIC earning component equal to the monthly salary.
    sqlx::query(
        r#"INSERT INTO payroll.salary_components
           (tenant_id, code, name, kind, calc_type, amount, percent, effective_from)
           VALUES ($1,'BASIC','Basic','earning','fixed',$2,NULL,'2020-01-01')"#,
    )
    .bind(tenant)
    .bind(money(30_000))
    .execute(db)
    .await
    .unwrap();

    sqlx::query(
        r#"INSERT INTO payroll.employee_salaries
           (tenant_id, employee_id, basic_amount, effective_from, created_by)
           VALUES ($1,$2,$3,'2020-01-01',$4)"#,
    )
    .bind(tenant)
    .bind(employee)
    .bind(money(30_000))
    .bind(actor)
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

#[sqlx::test(migrations = "../../migrations")]
async fn attendance_absences_and_overtime_become_payslip_items(db: PgPool) {
    let tenant = Uuid::new_v4();
    let employee = Uuid::new_v4();
    let actor = Uuid::new_v4();

    seed_basic_setup(&db, tenant, employee, actor).await;

    // December 2026 has 31 days. No att.policies row -> default 540 min shift.
    // One full absence on Dec 2 and one day with 120 minutes of overtime.
    sqlx::query(
        r#"INSERT INTO att.attendance_records
           (tenant_id, employee_id, work_date, status, source, worked_minutes)
           VALUES ($1,$2,'2026-12-02','absent','web',0),
                  ($1,$2,'2026-12-03','present','web',660)"#,
    )
    .bind(tenant)
    .bind(employee)
    .execute(&db)
    .await
    .unwrap();

    let run = seed_run(&db, tenant, 2026, 12).await;
    let service = PayrollService::new(
        PgPayrollRepository::new(db.clone()),
        StubDirectory(vec![employee]),
    );

    let outcome = service.process_run(tenant, run, actor).await.unwrap();
    assert_eq!(outcome.employees, 1);

    // Daily rate 30000/31 = 967.74; OT: 30000 * 120 * 2 / (31*8*60) = 483.87.
    let lop: Decimal = sqlx::query_scalar(
        "SELECT amount FROM payroll.items WHERE run_id = $1 AND component_code = 'LOP'",
    )
    .bind(run)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(lop, Decimal::new(96774, 2), "one absent day LOP");

    let overtime: Decimal = sqlx::query_scalar(
        "SELECT amount FROM payroll.items WHERE run_id = $1 AND component_code = 'OVERTIME'",
    )
    .bind(run)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(overtime, Decimal::new(48387, 2), "120 minutes double-rate OT");

    // BASIC + OT earnings, LOP deduction.
    let gross: Decimal =
        sqlx::query_scalar("SELECT gross FROM payroll.payslips WHERE run_id = $1")
            .bind(run)
            .fetch_one(&db)
            .await
            .unwrap();
    let deductions: Decimal =
        sqlx::query_scalar("SELECT deductions FROM payroll.payslips WHERE run_id = $1")
            .bind(run)
            .fetch_one(&db)
            .await
            .unwrap();
    let net: Decimal = sqlx::query_scalar("SELECT net FROM payroll.payslips WHERE run_id = $1")
        .bind(run)
        .fetch_one(&db)
        .await
        .unwrap();

    assert_eq!(gross, Decimal::new(3_048_387, 2)); // 30000.00 + 483.87
    assert_eq!(deductions, Decimal::new(96774, 2));
    assert_eq!(net, gross - deductions);

    let item_count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM payroll.items WHERE run_id = $1")
            .bind(run)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(item_count, 3, "BASIC, LOP and OVERTIME lines");
}

#[sqlx::test(migrations = "../../migrations")]
async fn employees_without_attendance_keep_full_pay(db: PgPool) {
    let tenant = Uuid::new_v4();
    let employee = Uuid::new_v4();
    let actor = Uuid::new_v4();

    seed_basic_setup(&db, tenant, employee, actor).await;
    let run = seed_run(&db, tenant, 2026, 12).await;
    let service = PayrollService::new(
        PgPayrollRepository::new(db.clone()),
        StubDirectory(vec![employee]),
    );

    service.process_run(tenant, run, actor).await.unwrap();

    let lop_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM payroll.items WHERE run_id = $1 AND component_code IN ('LOP','OVERTIME')",
    )
    .bind(run)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(lop_count, 0, "no attendance rows -> no adjustments");

    let net: Decimal = sqlx::query_scalar("SELECT net FROM payroll.payslips WHERE run_id = $1")
        .bind(run)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(net, money(30_000));
}
