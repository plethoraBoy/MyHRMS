use chrono::{Datelike, Duration, NaiveDate, Weekday};
use hrms_common::{ApiError, ApiResult};
use rust_decimal::Decimal;

/// Leave days are working days (Mon–Fri). Holidays are not configured in this slice.
const MAX_RANGE_DAYS: i64 = 366;

pub fn working_days(start: NaiveDate, end: NaiveDate) -> ApiResult<Decimal> {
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
        if !matches!(cursor.weekday(), Weekday::Sat | Weekday::Sun) {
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
}
