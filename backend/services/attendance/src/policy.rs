use chrono::NaiveTime;

/// Tenant attendance policy with sensible defaults; HR can update it.
#[derive(Debug, Clone, PartialEq)]
pub struct Policy {
    pub shift_start: NaiveTime,
    pub shift_end: NaiveTime,
    pub grace_minutes: i32,
    pub half_day_minutes: i32,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            shift_start: NaiveTime::from_hms_opt(9, 30, 0).expect("valid time"),
            shift_end: NaiveTime::from_hms_opt(18, 30, 0).expect("valid time"),
            half_day_minutes: 240,
            grace_minutes: 10,
        }
    }
}

/// Minutes late relative to shift start + grace. 0 when on time.
pub fn late_minutes(policy: &Policy, check_in: NaiveTime) -> i64 {
    let scheduled = policy.shift_start;
    let grace = chrono::Duration::minutes(policy.grace_minutes.into());
    let allowed = scheduled.overflowing_add_signed(grace).0;
    check_in.signed_duration_since(allowed).num_minutes().max(0)
}

/// Checked at checkout: a short day is half-day or absent.
pub fn day_status(policy: &Policy, worked_minutes: i64) -> &'static str {
    if worked_minutes >= policy.half_day_minutes as i64 {
        "present"
    } else if worked_minutes > 0 {
        "half_day"
    } else {
        "absent"
    }
}

pub fn worked_minutes(
    check_in: chrono::DateTime<chrono::Utc>,
    check_out: chrono::DateTime<chrono::Utc>,
) -> i64 {
    (check_out - check_in).num_minutes().max(0)
}

/// Scheduled shift length in minutes; overnight shifts (end before start)
/// wrap past midnight. Equal times mean no scheduled shift (length 0).
pub fn shift_minutes(policy: &Policy) -> i64 {
    let minutes = policy
        .shift_end
        .signed_duration_since(policy.shift_start)
        .num_minutes();
    if minutes < 0 {
        minutes + 24 * 60
    } else {
        minutes
    }
}

/// Minutes worked beyond the scheduled shift; 0 while within it.
pub fn overtime_minutes(policy: &Policy, worked: i64) -> i64 {
    (worked - shift_minutes(policy)).max(0)
}

pub fn validate_times(
    in_at: Option<chrono::DateTime<chrono::Utc>>,
    out_at: Option<chrono::DateTime<chrono::Utc>>,
) -> bool {
    match (in_at, out_at) {
        (Some(start), Some(end)) => end > start,
        _ => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{DateTime, TimeZone, Utc};

    fn t(hour: u32, minute: u32) -> NaiveTime {
        NaiveTime::from_hms_opt(hour, minute, 0).unwrap()
    }

    #[test]
    fn late_minutes_respects_grace() {
        let policy = Policy::default(); // 09:30 + 10 min grace
        assert_eq!(late_minutes(&policy, t(9, 20)), 0);
        assert_eq!(late_minutes(&policy, t(9, 39)), 0);
        assert_eq!(late_minutes(&policy, t(9, 40)), 0);
        assert_eq!(late_minutes(&policy, t(10, 0)), 20);
    }

    #[test]
    fn late_minutes_handles_midnight_wrap() {
        let policy = Policy {
            shift_start: t(23, 50),
            ..Policy::default()
        };
        assert_eq!(late_minutes(&policy, t(0, 10)), 10);
    }

    #[test]
    fn day_status_thresholds() {
        let policy = Policy::default();
        assert_eq!(day_status(&policy, 480), "present");
        assert_eq!(day_status(&policy, 240), "present");
        assert_eq!(day_status(&policy, 239), "half_day");
        assert_eq!(day_status(&policy, 0), "absent");
    }

    #[test]
    fn worked_minutes_and_validation() {
        let start = Utc.with_ymd_and_hms(2026, 12, 8, 9, 0, 0).unwrap();
        let end = Utc.with_ymd_and_hms(2026, 12, 8, 18, 0, 0).unwrap();
        assert_eq!(worked_minutes(start, end), 540);
        assert!(validate_times(Some(start), Some(end)));
        assert!(!validate_times(Some(end), Some(start)));
        assert!(validate_times(None, Some(end)));
        let _: DateTime<Utc> = start;
    }

    #[test]
    fn shift_length_handles_overnight_and_empty_shifts() {
        let policy = Policy::default(); // 09:30 -> 18:30
        assert_eq!(shift_minutes(&policy), 540);
        let overnight = Policy {
            shift_start: t(22, 0),
            shift_end: t(6, 0),
            ..Policy::default()
        };
        assert_eq!(shift_minutes(&overnight), 480);
        let empty = Policy {
            shift_start: t(9, 0),
            shift_end: t(9, 0),
            ..Policy::default()
        };
        assert_eq!(shift_minutes(&empty), 0);
    }

    #[test]
    fn overtime_only_counts_beyond_the_shift() {
        let policy = Policy::default(); // 9h shift
        assert_eq!(overtime_minutes(&policy, 480), 0);
        assert_eq!(overtime_minutes(&policy, 540), 0);
        assert_eq!(overtime_minutes(&policy, 600), 60);
        assert_eq!(overtime_minutes(&policy, 0), 0);
    }
}
