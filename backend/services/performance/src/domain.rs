//! Performance domain rules: review lifecycle, rating scale and goal weights.

use rust_decimal::Decimal;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewStatus {
    Pending,
    SelfSubmitted,
    Completed,
}

impl ReviewStatus {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "pending" => Some(Self::Pending),
            "self_submitted" => Some(Self::SelfSubmitted),
            "completed" => Some(Self::Completed),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::SelfSubmitted => "self_submitted",
            Self::Completed => "completed",
        }
    }
}

/// The employee may submit their self-assessment once, before completion.
pub fn can_submit_self(status: ReviewStatus) -> bool {
    matches!(status, ReviewStatus::Pending)
}

/// The manager (or HR) finishes the review with a manager assessment and a rating.
pub fn can_complete(status: ReviewStatus) -> bool {
    matches!(status, ReviewStatus::Pending | ReviewStatus::SelfSubmitted)
}

/// Ratings are 1.0–5.0 on a one-decimal scale.
pub fn valid_rating(rating: Decimal) -> bool {
    rating >= Decimal::ONE
        && rating <= Decimal::from(5)
        && (rating * Decimal::from(10)).fract().is_zero()
}

/// Goal weights per employee/cycle must not exceed 100%.
pub fn weights_within_limit(current_total: Decimal, added: Decimal) -> bool {
    added >= Decimal::ZERO && current_total + added <= Decimal::from(100)
}

pub fn valid_progress(progress: Decimal) -> bool {
    (Decimal::ZERO..=Decimal::from(100)).contains(&progress)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn self_assessment_only_before_submission() {
        assert!(can_submit_self(ReviewStatus::Pending));
        assert!(!can_submit_self(ReviewStatus::SelfSubmitted));
        assert!(!can_submit_self(ReviewStatus::Completed));
    }

    #[test]
    fn completion_is_possible_from_pending_or_self_submitted_but_not_twice() {
        assert!(can_complete(ReviewStatus::Pending));
        assert!(can_complete(ReviewStatus::SelfSubmitted));
        assert!(!can_complete(ReviewStatus::Completed));
    }

    #[test]
    fn ratings_are_one_to_five_with_one_decimal() {
        assert!(valid_rating(Decimal::new(35, 1)));
        assert!(valid_rating(Decimal::new(10, 1)));
        assert!(valid_rating(Decimal::new(50, 1)));
        assert!(valid_rating(Decimal::new(33, 1)));
        assert!(!valid_rating(Decimal::new(55, 1)));
        assert!(!valid_rating(Decimal::new(5, 1)));
        assert!(
            !valid_rating(Decimal::new(335, 2)),
            "two decimals are rejected"
        );
    }

    #[test]
    fn weights_cannot_exceed_one_hundred() {
        assert!(weights_within_limit(Decimal::from(60), Decimal::from(40)));
        assert!(!weights_within_limit(Decimal::from(60), Decimal::from(41)));
        assert!(!weights_within_limit(Decimal::ZERO, Decimal::from(-5)));
    }

    #[test]
    fn progress_is_a_percentage() {
        assert!(valid_progress(Decimal::ZERO));
        assert!(valid_progress(Decimal::from(100)));
        assert!(!valid_progress(Decimal::from(101)));
        assert!(!valid_progress(Decimal::from(-1)));
    }
}
