//! Year-end leave expiry (roadmap P1 item 7).
//!
//! Policy: once year Y begins, the previous year's (Y-1) unused balances are
//! expired down to what the carry-forward policy will actually carry. For
//! every leave type with a previous-year balance:
//!
//! * `carry_forward_max_days` is set: the Y-1 row keeps at most that many
//!   days (`LEAST(balance, cap)`; a negative cap keeps nothing);
//! * `carry_forward_max_days` is NULL: the whole Y-1 remainder expires.
//!
//! The current year's row is never read or written (`WHERE year = Y-1`), and
//! a row can never go negative. The run is idempotent per (tenant, expired
//! year) through the `leave.expiry_runs` ledger: the ledger row is claimed in
//! the same transaction as the balance updates, so a retried or concurrent
//! run expires a year at most once, and a failed run rolls back completely.

use hrms_common::{ApiError, ApiResult};
use hrms_database::{Db, map_db_error};
use rust_decimal::Decimal;
use uuid::Uuid;

/// Days of `balance` that survive expiry for a type whose carry-forward cap
/// is `cap`: at most the (non-negative) cap, and none at all when the type
/// has no cap configured. A non-positive balance has nothing to expire.
pub fn retained_days(cap: Option<Decimal>, balance: Decimal) -> Decimal {
    let balance = balance.max(Decimal::ZERO);
    let cap = cap.unwrap_or(Decimal::ZERO).max(Decimal::ZERO);
    balance.min(cap)
}

/// Days removed from `balance` by expiry (`balance - retained_days`).
pub fn expired_days(cap: Option<Decimal>, balance: Decimal) -> Decimal {
    balance.max(Decimal::ZERO) - retained_days(cap, balance)
}

#[derive(Debug, Clone, Copy)]
pub struct ExpiryOutcome {
    /// The balance year that was expired (`year - 1` of the trigger).
    pub expired_year: i32,
    pub already_ran: bool,
    /// Balance rows whose value actually changed.
    pub balances_expired: i64,
    pub days_expired: Decimal,
}

/// Expires the previous year's balances for one tenant.
///
/// `year` is the year that is starting (the accrual period's year): balances
/// of `year - 1` are capped per leave type as described in the module docs.
/// Callers pass the year of a successful accrual run or an explicit manual
/// year; `year` must be at least 2001 so the expired year is a real balance
/// year.
pub async fn run_year_end_expiry(
    db: &Db,
    tenant: Uuid,
    year: i32,
    run_by: Option<Uuid>,
) -> ApiResult<ExpiryOutcome> {
    if !(2001..=2100).contains(&year) {
        return Err(ApiError::Validation(
            "year must be between 2001 and 2100 (the previous year is expired)".into(),
        ));
    }
    let expired_year = year - 1;
    let nothing = ExpiryOutcome {
        expired_year,
        already_ran: true,
        balances_expired: 0,
        days_expired: Decimal::ZERO,
    };

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let run: Option<Uuid> = sqlx::query_scalar(
        r#"INSERT INTO leave.expiry_runs (tenant_id, expired_year, run_by)
           VALUES ($1,$2,$3)
           ON CONFLICT (tenant_id, expired_year) DO NOTHING
           RETURNING id"#,
    )
    .bind(tenant)
    .bind(expired_year)
    .bind(run_by)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let Some(run) = run else {
        tx.rollback().await.ok();
        return Ok(nothing);
    };

    // Only the expired year is in scope; the current year's row is untouched.
    // A NULL cap coalesces to 0, so the whole remainder expires; GREATEST
    // keeps a negative cap (not allowed by the check constraint, but) from
    // ever making a balance negative.
    let (balances_expired, days_expired): (i64, Decimal) = sqlx::query_as(
        r#"WITH target AS (
               SELECT b.id,
                      LEAST(b.balance_days, GREATEST(COALESCE(lt.carry_forward_max_days, 0), 0))
                          AS retained,
                      b.balance_days AS before_days
               FROM leave.leave_balances b
               JOIN leave.leave_types lt ON lt.id = b.leave_type_id
               WHERE b.tenant_id = $1 AND b.year = $2
           ),
           changed AS (
               UPDATE leave.leave_balances b
               SET balance_days = t.retained
               FROM target t
               WHERE b.id = t.id AND b.tenant_id = $1 AND b.balance_days <> t.retained
               RETURNING t.before_days - t.retained AS expired_days
           )
           SELECT count(*), COALESCE(sum(expired_days), 0) FROM changed"#,
    )
    .bind(tenant)
    .bind(expired_year)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    sqlx::query(
        r#"UPDATE leave.expiry_runs
           SET balances_expired = $2, days_expired = $3
           WHERE id = $1"#,
    )
    .bind(run)
    .bind(i32::try_from(balances_expired).unwrap_or(i32::MAX))
    .bind(days_expired)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(ExpiryOutcome {
        expired_year,
        already_ran: false,
        balances_expired,
        days_expired,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(value: i64) -> Decimal {
        Decimal::from(value)
    }

    #[test]
    fn cap_keeps_at_most_the_carry_forward_maximum() {
        assert_eq!(retained_days(Some(d(5)), d(9)), d(5));
        assert_eq!(expired_days(Some(d(5)), d(9)), d(4));
        // Under the cap nothing expires.
        assert_eq!(retained_days(Some(d(5)), d(3)), d(3));
        assert_eq!(expired_days(Some(d(5)), d(3)), Decimal::ZERO);
        // Exactly at the cap nothing expires.
        assert_eq!(expired_days(Some(d(5)), d(5)), Decimal::ZERO);
    }

    #[test]
    fn no_cap_expires_the_whole_remainder() {
        assert_eq!(retained_days(None, d(9)), Decimal::ZERO);
        assert_eq!(expired_days(None, d(9)), d(9));
        // A zero cap behaves like no cap.
        assert_eq!(retained_days(Some(Decimal::ZERO), d(9)), Decimal::ZERO);
        assert_eq!(expired_days(Some(Decimal::ZERO), d(9)), d(9));
    }

    #[test]
    fn never_returns_a_negative_balance_or_negative_expiry() {
        // Defensive: the schema forbids negative balances and caps.
        assert_eq!(retained_days(Some(d(5)), d(-3)), Decimal::ZERO);
        assert_eq!(expired_days(Some(d(5)), d(-3)), Decimal::ZERO);
        assert_eq!(retained_days(Some(d(-5)), d(3)), Decimal::ZERO);
        assert_eq!(expired_days(Some(d(-5)), d(3)), d(3));
        // An empty balance has nothing to expire.
        assert_eq!(retained_days(Some(d(5)), Decimal::ZERO), Decimal::ZERO);
        assert_eq!(expired_days(None, Decimal::ZERO), Decimal::ZERO);
    }

    #[test]
    fn fractional_balances_are_preserved() {
        let cap = Decimal::new(25, 1); // 2.5
        let balance = Decimal::new(72, 1); // 7.2
        assert_eq!(retained_days(Some(cap), balance), cap);
        assert_eq!(expired_days(Some(cap), balance), Decimal::new(47, 1));
    }
}
