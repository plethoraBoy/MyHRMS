use chrono::{DateTime, Duration, Utc};

pub const MAX_ATTEMPTS: i32 = 5;
pub const LOCK_MINUTES: i64 = 15;

pub fn is_locked(locked_until: Option<DateTime<Utc>>, now: DateTime<Utc>) -> bool {
    locked_until.is_some_and(|until| until > now)
}

/// Returns the new attempt counter and lock deadline after a failed password check.
pub fn after_failure(attempts: i32, now: DateTime<Utc>) -> (i32, Option<DateTime<Utc>>) {
    let attempts = attempts + 1;
    if attempts >= MAX_ATTEMPTS {
        (attempts, Some(now + Duration::minutes(LOCK_MINUTES)))
    } else {
        (attempts, None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locks_after_five_failures_and_expires() {
        let now = Utc::now();
        assert_eq!(after_failure(3, now), (4, None));
        let (count, until) = after_failure(4, now);
        assert_eq!(count, 5);
        assert!(is_locked(until, now));
        assert!(!is_locked(until, now + Duration::minutes(LOCK_MINUTES + 1)));
    }

    #[test]
    fn null_deadline_is_not_locked() {
        assert!(!is_locked(None, Utc::now()));
    }
}
