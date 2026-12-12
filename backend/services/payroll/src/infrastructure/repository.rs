use chrono::NaiveDate;
use hrms_database::Db;
use rust_decimal::Decimal;
use uuid::Uuid;

use crate::application::{PayrollRepository, Totals};
use crate::domain::{
    CalcType, ComponentKind, Money, PayrollError, PayrollRun, PayslipCalculation, RunStatus,
    SalaryComponent, SalarySnapshot,
};

type ComponentTuple = (
    Uuid,
    String,
    String,
    String,
    String,
    Option<Decimal>,
    Option<Decimal>,
);

#[derive(Clone)]
pub struct PgPayrollRepository {
    pool: Db,
}

impl PgPayrollRepository {
    pub fn new(pool: Db) -> Self {
        Self { pool }
    }
}

impl PayrollRepository for PgPayrollRepository {
    async fn load_run(
        &self,
        tenant: Uuid,
        run_id: Uuid,
    ) -> Result<Option<PayrollRun>, PayrollError> {
        let row: Option<(Uuid, i32, i32, String)> = sqlx::query_as(
            r#"SELECT r.id, p.year, p.month, r.status
               FROM payroll.runs r JOIN payroll.periods p ON p.id = r.period_id
               WHERE r.id = $1 AND r.tenant_id = $2"#,
        )
        .bind(run_id)
        .bind(tenant)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.and_then(|(id, year, month, status)| {
            RunStatus::parse(&status).map(|status| PayrollRun {
                id,
                year,
                month: month as u32,
                status,
            })
        }))
    }

    async fn transition_run(
        &self,
        tenant: Uuid,
        run_id: Uuid,
        from: RunStatus,
        to: RunStatus,
        actor: Uuid,
    ) -> Result<bool, PayrollError> {
        let affected = match to {
            RunStatus::Processed => sqlx::query(
                "UPDATE payroll.runs SET status = $3, processed_by = $5, processed_at = now(), updated_at = now()
                 WHERE id = $1 AND tenant_id = $2 AND status = $4",
            )
            .bind(run_id).bind(tenant).bind(to.as_str()).bind(from.as_str()).bind(actor)
            .execute(&self.pool).await?.rows_affected(),
            RunStatus::Approved => sqlx::query(
                "UPDATE payroll.runs SET status = $3, approved_by = $5, approved_at = now(), updated_at = now()
                 WHERE id = $1 AND tenant_id = $2 AND status = $4",
            )
            .bind(run_id).bind(tenant).bind(to.as_str()).bind(from.as_str()).bind(actor)
            .execute(&self.pool).await?.rows_affected(),
            RunStatus::Finalized => sqlx::query(
                "UPDATE payroll.runs SET status = $3, finalized_by = $5, finalized_at = now(), updated_at = now()
                 WHERE id = $1 AND tenant_id = $2 AND status = $4",
            )
            .bind(run_id).bind(tenant).bind(to.as_str()).bind(from.as_str()).bind(actor)
            .execute(&self.pool).await?.rows_affected(),
            RunStatus::Reversed => sqlx::query(
                "UPDATE payroll.runs SET status = $3, updated_at = now()
                 WHERE id = $1 AND tenant_id = $2 AND status = $4",
            )
            .bind(run_id).bind(tenant).bind(to.as_str()).bind(from.as_str())
            .execute(&self.pool).await?.rows_affected(),
            _ => 0,
        };
        Ok(affected == 1)
    }

    async fn list_components(
        &self,
        tenant: Uuid,
        on: NaiveDate,
    ) -> Result<Vec<SalaryComponent>, PayrollError> {
        // One row per code: a redefined component leaves the old version
        // effective, and two rows for the same code would collide on the
        // payslip item unique key and abort the whole run.
        let rows: Vec<ComponentTuple> = sqlx::query_as(
            r#"SELECT DISTINCT ON (code) id, code, name, kind, calc_type, amount, percent
               FROM payroll.salary_components
               WHERE tenant_id = $1 AND is_active
                 AND effective_from <= $2
                 AND (effective_to IS NULL OR effective_to >= $2)
               ORDER BY code, effective_from DESC"#,
        )
        .bind(tenant)
        .bind(on)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .filter_map(|(id, code, name, kind, calc_type, amount, percent)| {
                Some(SalaryComponent {
                    id,
                    code,
                    name,
                    kind: ComponentKind::parse(&kind)?,
                    calc_type: CalcType::parse(&calc_type)?,
                    amount: amount.map(Money::from_decimal),
                    percent,
                })
            })
            .collect())
    }

    async fn list_salaries(
        &self,
        tenant: Uuid,
        on: NaiveDate,
    ) -> Result<Vec<SalarySnapshot>, PayrollError> {
        let rows: Vec<(Uuid, Decimal, String)> = sqlx::query_as(
            r#"SELECT DISTINCT ON (employee_id) employee_id, basic_amount, currency
               FROM payroll.employee_salaries
               WHERE tenant_id = $1
                 AND effective_from <= $2
                 AND (effective_to IS NULL OR effective_to >= $2)
               ORDER BY employee_id, effective_from DESC"#,
        )
        .bind(tenant)
        .bind(on)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|(employee_id, basic, currency)| SalarySnapshot {
                employee_id,
                basic_amount: Money::from_decimal(basic),
                currency,
            })
            .collect())
    }

    async fn save_processed(
        &self,
        tenant: Uuid,
        run: &PayrollRun,
        payslips: &[(SalarySnapshot, PayslipCalculation)],
        actor: Uuid,
    ) -> Result<(), PayrollError> {
        let totals = payslips
            .iter()
            .fold(Totals::default(), |acc, (_, slip)| Totals {
                earnings: acc.earnings + slip.gross,
                deductions: acc.deductions + slip.deductions,
                net: acc.net + slip.net,
            });

        let mut tx = self.pool.begin().await?;
        // Compare-and-set keeps the status guard inside the same transaction as the writes.
        let claimed = sqlx::query(
            "UPDATE payroll.runs SET status = 'processed', processed_by = $3, processed_at = now(),
                    totals_earnings = $4, totals_deductions = $5, totals_net = $6, updated_at = now()
             WHERE id = $1 AND tenant_id = $2 AND status = 'draft'",
        )
        .bind(run.id)
        .bind(tenant)
        .bind(actor)
        .bind(totals.earnings.decimal())
        .bind(totals.deductions.decimal())
        .bind(totals.net.decimal())
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if claimed != 1 {
            tx.rollback().await?;
            return Err(PayrollError::InvalidTransition(run.status.as_str().into()));
        }

        sqlx::query("DELETE FROM payroll.items WHERE run_id = $1")
            .bind(run.id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM payroll.payslips WHERE run_id = $1")
            .bind(run.id)
            .execute(&mut *tx)
            .await?;

        for (salary, slip) in payslips {
            for line in &slip.lines {
                sqlx::query(
                    r#"INSERT INTO payroll.items
                       (tenant_id, run_id, employee_id, component_code, component_name, kind, amount)
                       VALUES ($1, $2, $3, $4, $5, $6, $7)"#,
                )
                .bind(tenant)
                .bind(run.id)
                .bind(salary.employee_id)
                .bind(&line.component_code)
                .bind(&line.component_name)
                .bind(line.kind.as_str())
                .bind(line.amount.decimal())
                .execute(&mut *tx)
                .await?;
            }
            sqlx::query(
                r#"INSERT INTO payroll.payslips
                   (tenant_id, run_id, employee_id, period_year, period_month, gross, deductions, net, currency)
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)"#,
            )
            .bind(tenant)
            .bind(run.id)
            .bind(salary.employee_id)
            .bind(run.year)
            .bind(run.month as i32)
            .bind(slip.gross.decimal())
            .bind(slip.deductions.decimal())
            .bind(slip.net.decimal())
            .bind(&salary.currency)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }
}
