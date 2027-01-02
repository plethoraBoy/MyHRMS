use chrono::{NaiveDate, NaiveTime};
use hrms_database::Db;
use rust_decimal::Decimal;
use uuid::Uuid;

use crate::application::{PayrollRepository, Totals};
use crate::domain::{
    AttendanceTotal, CalcType, ComponentKind, EmployeeAttendance, Money, PayrollError, PayrollRun,
    PayslipCalculation, RunStatus, SalaryComponent, SalarySnapshot,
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

    /// Read-only projection of the attendance service's month totals.
    ///
    /// The scheduled shift length is read from `att.policies` using the same
    /// overnight-wrap rule as the attendance service, with its built-in
    /// 09:30–18:30 default when a tenant has no policy row. Overtime is the
    /// sum of each day's minutes beyond that shift, matching the Attendance
    /// page's `overtime_minutes`.
    async fn attendance_totals(
        &self,
        tenant: Uuid,
        start: NaiveDate,
        end: NaiveDate,
    ) -> Result<Vec<EmployeeAttendance>, PayrollError> {
        let policy: Option<(NaiveTime, NaiveTime)> =
            sqlx::query_as("SELECT shift_start, shift_end FROM att.policies WHERE tenant_id = $1")
                .bind(tenant)
                .fetch_optional(&self.pool)
                .await?;

        let shift_minutes = match policy {
            Some((shift_start, shift_end)) => {
                let minutes = shift_end.signed_duration_since(shift_start).num_minutes();
                if minutes < 0 {
                    minutes + 24 * 60
                } else {
                    minutes
                }
            }
            // Attendance Policy::default: 09:30–18:30 (9h = 540 minutes).
            None => 9 * 60,
        };

        let rows: Vec<(Uuid, i64, i64, i64, i64, i64)> = sqlx::query_as(
            r#"SELECT employee_id,
                      count(*) FILTER (WHERE status = 'present'),
                      count(*) FILTER (WHERE status = 'half_day'),
                      count(*) FILTER (WHERE status = 'absent'),
                      COALESCE(sum(GREATEST(worked_minutes - $4, 0)), 0)::bigint,
                      COALESCE(sum(worked_minutes), 0)::bigint
               FROM att.attendance_records
               WHERE tenant_id = $1
                 AND work_date BETWEEN $2 AND $3
               GROUP BY employee_id"#,
        )
        .bind(tenant)
        .bind(start)
        .bind(end)
        .bind(shift_minutes)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows
            .into_iter()
            .map(
                |(
                    employee_id,
                    present_days,
                    half_days,
                    absent_days,
                    overtime_minutes,
                    worked_minutes,
                )| {
                    EmployeeAttendance {
                        employee_id,
                        total: AttendanceTotal {
                            present_days,
                            half_days,
                            absent_days,
                            overtime_minutes,
                            worked_minutes,
                        },
                    }
                },
            )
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

        let mut item_employee_ids: Vec<Uuid> = Vec::new();
        let mut item_codes: Vec<String> = Vec::new();
        let mut item_names: Vec<String> = Vec::new();
        let mut item_kinds: Vec<String> = Vec::new();
        let mut item_amounts: Vec<Decimal> = Vec::new();
        let mut slip_employee_ids: Vec<Uuid> = Vec::new();
        let mut slip_gross: Vec<Decimal> = Vec::new();
        let mut slip_deductions: Vec<Decimal> = Vec::new();
        let mut slip_net: Vec<Decimal> = Vec::new();
        let mut slip_currencies: Vec<String> = Vec::new();
        for (salary, slip) in payslips {
            for line in &slip.lines {
                item_employee_ids.push(salary.employee_id);
                item_codes.push(line.component_code.clone());
                item_names.push(line.component_name.clone());
                item_kinds.push(line.kind.as_str().to_string());
                item_amounts.push(line.amount.decimal());
            }
            slip_employee_ids.push(salary.employee_id);
            slip_gross.push(slip.gross.decimal());
            slip_deductions.push(slip.deductions.decimal());
            slip_net.push(slip.net.decimal());
            slip_currencies.push(salary.currency.clone());
        }

        // One round trip per table instead of one per row: UNNEST turns the
        // collected arrays into a row set inside the same transaction.
        sqlx::query(
            r#"INSERT INTO payroll.items
               (tenant_id, run_id, employee_id, component_code, component_name, kind, amount)
               SELECT $1, $2, * FROM UNNEST($3::uuid[], $4::text[], $5::text[], $6::text[], $7::numeric[])
                 AS t(employee_id, component_code, component_name, kind, amount)"#,
        )
        .bind(tenant)
        .bind(run.id)
        .bind(&item_employee_ids)
        .bind(&item_codes)
        .bind(&item_names)
        .bind(&item_kinds)
        .bind(&item_amounts)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            r#"INSERT INTO payroll.payslips
               (tenant_id, run_id, employee_id, period_year, period_month, gross, deductions, net, currency)
               SELECT $1, $2, t.employee_id, $3, $4, t.gross, t.deductions, t.net, t.currency
               FROM UNNEST($5::uuid[], $6::numeric[], $7::numeric[], $8::numeric[], $9::text[])
                 AS t(employee_id, gross, deductions, net, currency)"#,
        )
        .bind(tenant)
        .bind(run.id)
        .bind(run.year)
        .bind(run.month as i32)
        .bind(&slip_employee_ids)
        .bind(&slip_gross)
        .bind(&slip_deductions)
        .bind(&slip_net)
        .bind(&slip_currencies)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
