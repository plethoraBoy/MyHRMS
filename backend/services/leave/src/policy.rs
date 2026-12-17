use std::collections::HashSet;

use chrono::{Datelike, Duration, NaiveDate, Weekday};
use hrms_common::{ApiError, ApiResult};
use rust_decimal::Decimal;

/// Leave days are working days (Mon–Fri) excluding tenant holidays.
const MAX_RANGE_DAYS: i64 = 366;

#[allow(dead_code)]
pub fn working_days(start: NaiveDate, end: NaiveDate) -> ApiResult<Decimal> {
    working_days_on(start, end, &HashSet::new())
}

pub fn working_days_on(
    start: NaiveDate,
    end: NaiveDate,
    holidays: &HashSet<NaiveDate>,
) -> ApiResult<Decimal> {
    if end < start {
        return Err(ApiError::Validation(
            "end_date must not precede start_date".into(),
        ));
    }
    if (end - start).num_days() > MAX_RANGE_DAYS {
        return Err(ApiError::Validation("leave range is too long".into()));
    }
    let mut days = 0i64;
    let mut cursor = start;
    while cursor <= end {
        if !matches!(cursor.weekday(), Weekday::Sat | Weekday::Sun) && !holidays.contains(&cursor) {
            days += 1;
        }
        cursor += Duration::days(1);
    }
    if days == 0 {
        return Err(ApiError::Validation(
            "leave range contains no working days".into(),
        ));
    }
    Ok(Decimal::from(days))
}

/// Opening balance for a newly created balance row.
///
/// Mid-year joiners are pro-rated by the fraction of the balance year
/// remaining from their joining date (a January joiner is nearly whole;
/// a December joiner gets a few days). Everyone else opens at the full
/// annual accrual — the documented assumption in docs/SCOPE.md. An
/// unknown joining date (legacy rows/callers) also opens at full accrual.
/// Carry-forward adds the previous year's unused balance, capped at
/// `carry_forward_max` when the leave type configures one; a negative
/// previous balance never carries.
///
/// When the leave type accrues monthly (`monthly_accrual`), the annual
/// opening is suppressed (days arrive month by month instead) and only the
/// capped carry-forward opens the year.
pub fn opening_balance(
    accrual_per_year: Decimal,
    joining_date: Option<NaiveDate>,
    year: i32,
    carry_forward_max: Option<Decimal>,
    previous_balance: Option<Decimal>,
    monthly_accrual: bool,
) -> Decimal {
    let base = if monthly_accrual {
        Decimal::ZERO
    } else {
        match joining_date {
            Some(joined) if joined.year() == year => {
                let jan1 = NaiveDate::from_ymd_opt(year, 1, 1).unwrap_or(joined);
                let dec31 = NaiveDate::from_ymd_opt(year, 12, 31).unwrap_or(joined);
                let days_in_year = Decimal::from((dec31 - jan1).num_days() + 1);
                let remaining = Decimal::from((dec31 - joined).num_days() + 1).max(Decimal::ZERO);
                if days_in_year > Decimal::ZERO {
                    accrual_per_year * remaining / days_in_year
                } else {
                    accrual_per_year
                }
            }
            _ => accrual_per_year,
        }
    };
    let carry = match (carry_forward_max, previous_balance) {
        (Some(cap), Some(prev)) => prev.max(Decimal::ZERO).min(cap.max(Decimal::ZERO)),
        _ => Decimal::ZERO,
    };
    base + carry
}

// Kept as the documented, tested rule; the handler enforces it in SQL under a lock.
#[allow(dead_code)]
pub fn overlaps(
    a_start: NaiveDate,
    a_end: NaiveDate,
    b_start: NaiveDate,
    b_end: NaiveDate,
) -> bool {
    a_start <= b_end && b_start <= a_end
}

/// A manager approves only their own reports. Elevated HR/admin roles can approve tenant-wide.
pub fn can_approve(
    approver_user_id: uuid::Uuid,
    manager_user_id: Option<uuid::Uuid>,
    elevated: bool,
) -> bool {
    elevated || manager_user_id == Some(approver_user_id)
}

pub fn balance_year(start: NaiveDate) -> i32 {
    start.year()
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn working_days_skips_weekends() {
        // 2026-12-07 is a Monday.
        assert_eq!(
            working_days(d(2026, 12, 7), d(2026, 12, 11)).unwrap(),
            Decimal::from(5)
        );
        assert_eq!(
            working_days(d(2026, 12, 7), d(2026, 12, 6))
                .unwrap_err()
                .code(),
            "VALIDATION_ERROR"
        );
        assert_eq!(
            working_days(d(2026, 12, 12), d(2026, 12, 13))
                .unwrap_err()
                .code(),
            "VALIDATION_ERROR"
        );
        assert_eq!(
            working_days(d(2026, 12, 11), d(2026, 12, 14)).unwrap(),
            Decimal::from(2)
        );
    }

    #[test]
    fn rejects_inverted_and_oversized_ranges() {
        assert!(working_days(d(2026, 12, 11), d(2026, 12, 7)).is_err());
        assert!(working_days(d(2026, 1, 1), d(2027, 12, 31)).is_err());
    }

    #[test]
    fn overlap_detection_is_inclusive() {
        let (s, e) = (d(2026, 12, 7), d(2026, 12, 11));
        assert!(overlaps(s, e, d(2026, 12, 11), d(2026, 12, 15)));
        assert!(overlaps(s, e, d(2026, 12, 5), d(2026, 12, 7)));
        assert!(!overlaps(s, e, d(2026, 12, 12), d(2026, 12, 15)));
    }

    #[test]
    fn only_manager_or_elevated_can_approve() {
        let manager = uuid::Uuid::new_v4();
        let other = uuid::Uuid::new_v4();
        assert!(can_approve(manager, Some(manager), false));
        assert!(!can_approve(other, Some(manager), false));
        assert!(can_approve(other, Some(manager), true));
        assert!(!can_approve(other, None, false));
    }

    #[test]
    fn balance_year_follows_start_date() {
        assert_eq!(balance_year(d(2026, 12, 31)), 2026);
        assert_eq!(balance_year(d(2027, 1, 1)), 2027);
    }

    #[test]
    fn holidays_are_not_working_days() {
        // Mon 2026-12-07 .. Fri 2026-12-11 with Wednesday as a holiday.
        let holidays: HashSet<NaiveDate> = [d(2026, 12, 9)].into_iter().collect();
        assert_eq!(
            working_days_on(d(2026, 12, 7), d(2026, 12, 11), &holidays).unwrap(),
            Decimal::from(4)
        );
        // A range covering only a holiday has no working days.
        assert!(working_days_on(d(2026, 12, 9), d(2026, 12, 9), &holidays).is_err());
        // Weekend holidays do not double-subtract.
        let weekend: HashSet<NaiveDate> = [d(2026, 12, 12)].into_iter().collect();
        assert_eq!(
            working_days_on(d(2026, 12, 7), d(2026, 12, 14), &weekend).unwrap(),
            Decimal::from(6)
        );
    }

    #[test]
    fn opening_balance_prorates_mid_year_joiner() {
        let annual = Decimal::from(18);
        // Joined before the balance year: full annual accrual.
        assert_eq!(
            opening_balance(annual, Some(d(2025, 6, 1)), 2026, None, None, false),
            annual
        );
        // Unknown joining date: full annual accrual (legacy behavior).
        assert_eq!(
            opening_balance(annual, None, 2026, None, None, false),
            annual
        );
        // Joined 1 Jan: whole year remains.
        assert_eq!(
            opening_balance(annual, Some(d(2026, 1, 1)), 2026, None, None, false),
            annual
        );
        // Joined 1 Jul 2026: 184 of 365 days remain.
        let july = opening_balance(annual, Some(d(2026, 7, 1)), 2026, None, None, false);
        let expected = Decimal::from(18) * Decimal::from(184) / Decimal::from(365);
        assert_eq!(july, expected);
        assert!(july > Decimal::from(9) && july < Decimal::from(10));
    }

    #[test]
    fn opening_balance_carries_forward_capped() {
        let annual = Decimal::from(18);
        let joined_before = Some(d(2024, 3, 1));
        // No cap configured: nothing carries.
        assert_eq!(
            opening_balance(
                annual,
                joined_before,
                2026,
                None,
                Some(Decimal::from(5)),
                false
            ),
            annual
        );
        // Cap configured: min(previous, cap) is added.
        assert_eq!(
            opening_balance(
                annual,
                joined_before,
                2026,
                Some(Decimal::from(5)),
                Some(Decimal::from(9)),
                false,
            ),
            Decimal::from(23)
        );
        // Negative previous balance never carries debt forward.
        assert_eq!(
            opening_balance(
                annual,
                joined_before,
                2026,
                Some(Decimal::from(5)),
                Some(Decimal::from(-3)),
                false,
            ),
            annual
        );
    }

    #[test]
    fn monthly_accrual_suppresses_the_annual_opening_but_keeps_carry_forward() {
        let annual = Decimal::from(18);
        // Monthly accrual: the annual amount is not granted up front.
        assert_eq!(
            opening_balance(annual, Some(d(2025, 6, 1)), 2026, None, None, true),
            Decimal::ZERO
        );
        // Carry-forward still opens the year (capped).
        assert_eq!(
            opening_balance(
                annual,
                Some(d(2025, 6, 1)),
                2026,
                Some(Decimal::from(5)),
                Some(Decimal::from(9)),
                true,
            ),
            Decimal::from(5)
        );
    }
}
