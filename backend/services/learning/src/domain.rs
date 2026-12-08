//! Learning domain rules: enrollment lifecycle and certification expiry.

use chrono::NaiveDate;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EnrollmentStatus {
    Enrolled,
    Attended,
    Completed,
    Cancelled,
    NoShow,
}

impl EnrollmentStatus {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "enrolled" => Some(Self::Enrolled),
            "attended" => Some(Self::Attended),
            "completed" => Some(Self::Completed),
            "cancelled" => Some(Self::Cancelled),
            "no_show" => Some(Self::NoShow),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Enrolled => "enrolled",
            Self::Attended => "attended",
            Self::Completed => "completed",
            Self::Cancelled => "cancelled",
            Self::NoShow => "no_show",
        }
    }
    pub fn is_terminal(self) -> bool {
        matches!(self, Self::Completed | Self::Cancelled | Self::NoShow)
    }
}

/// enroll -> attended -> completed, with cancellation or no-show exits.
pub fn can_transition(from: EnrollmentStatus, to: EnrollmentStatus) -> bool {
    matches!(
        (from, to),
        (EnrollmentStatus::Enrolled, EnrollmentStatus::Attended)
            | (EnrollmentStatus::Enrolled, EnrollmentStatus::Cancelled)
            | (EnrollmentStatus::Enrolled, EnrollmentStatus::NoShow)
            | (EnrollmentStatus::Attended, EnrollmentStatus::Completed)
            | (EnrollmentStatus::Attended, EnrollmentStatus::NoShow)
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CertificationState {
    Valid,
    ExpiringSoon { days_left: i64 },
    Expired,
    NoExpiry,
}

/// Certifications expiring within 30 days are surfaced before they lapse.
pub fn certification_state(expires_on: Option<NaiveDate>, today: NaiveDate) -> CertificationState {
    match expires_on {
        None => CertificationState::NoExpiry,
        Some(expires) => {
            let days_left = (expires - today).num_days();
            if days_left < 0 {
                CertificationState::Expired
            } else if days_left <= 30 {
                CertificationState::ExpiringSoon { days_left }
            } else {
                CertificationState::Valid
            }
        }
    }
}

pub fn valid_score(score: Option<f64>) -> bool {
    score.is_none_or(|value| (0.0..=100.0).contains(&value))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enrollment_moves_forward_only() {
        use EnrollmentStatus::*;
        assert!(can_transition(Enrolled, Attended));
        assert!(can_transition(Enrolled, Cancelled));
        assert!(can_transition(Attended, Completed));
        assert!(can_transition(Attended, NoShow));
        assert!(!can_transition(Completed, Attended));
        assert!(!can_transition(Cancelled, Enrolled));
        assert!(
            !can_transition(Enrolled, Completed),
            "attendance must be recorded first"
        );
    }

    #[test]
    fn certification_expiry_windows() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 9).unwrap();
        let date = |d: u32| NaiveDate::from_ymd_opt(2027, 1, d);
        assert_eq!(
            certification_state(None, today),
            CertificationState::NoExpiry
        );
        assert_eq!(
            certification_state(date(20), today),
            CertificationState::Valid
        );
        assert_eq!(
            certification_state(date(5), today),
            CertificationState::ExpiringSoon { days_left: 27 }
        );
        assert_eq!(
            certification_state(NaiveDate::from_ymd_opt(2026, 12, 8), today),
            CertificationState::Expired
        );
    }

    #[test]
    fn scores_are_percentages() {
        assert!(valid_score(None));
        assert!(valid_score(Some(0.0)));
        assert!(valid_score(Some(100.0)));
        assert!(!valid_score(Some(100.5)));
        assert!(!valid_score(Some(-1.0)));
    }
}
