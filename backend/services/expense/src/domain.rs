//! Expense domain rules: claim lifecycle, category limits and totals.

use rust_decimal::Decimal;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClaimStatus {
    Draft,
    Submitted,
    Approved,
    Rejected,
    Reimbursed,
    Cancelled,
}

impl ClaimStatus {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "draft" => Some(Self::Draft),
            "submitted" => Some(Self::Submitted),
            "approved" => Some(Self::Approved),
            "rejected" => Some(Self::Rejected),
            "reimbursed" => Some(Self::Reimbursed),
            "cancelled" => Some(Self::Cancelled),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::Submitted => "submitted",
            Self::Approved => "approved",
            Self::Rejected => "rejected",
            Self::Reimbursed => "reimbursed",
            Self::Cancelled => "cancelled",
        }
    }
    pub fn is_terminal(self) -> bool {
        matches!(self, Self::Rejected | Self::Reimbursed | Self::Cancelled)
    }
}

/// draft -> submitted -> approved|rejected, approved -> reimbursed,
/// draft|submitted -> cancelled. Nothing moves backwards.
pub fn can_transition(from: ClaimStatus, to: ClaimStatus) -> bool {
    matches!(
        (from, to),
        (ClaimStatus::Draft, ClaimStatus::Submitted)
            | (ClaimStatus::Draft, ClaimStatus::Cancelled)
            | (ClaimStatus::Submitted, ClaimStatus::Approved)
            | (ClaimStatus::Submitted, ClaimStatus::Rejected)
            | (ClaimStatus::Submitted, ClaimStatus::Cancelled)
            | (ClaimStatus::Approved, ClaimStatus::Reimbursed)
    )
}

/// A category may cap each item; an uncapped category accepts any positive
/// amount. Sub-cent values are rejected: the database stores 2 decimals, so
/// 0.004 would round to 0.00 and violate the amount check mid-transaction.
pub fn within_category_limit(limit: Option<Decimal>, amount: Decimal) -> bool {
    amount > Decimal::ZERO && amount.round_dp(2) == amount && limit.is_none_or(|max| amount <= max)
}

pub fn total(items: &[Decimal]) -> Decimal {
    items
        .iter()
        .copied()
        .fold(Decimal::ZERO, |acc, amount| acc + amount)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claim_lifecycle_is_one_way() {
        use ClaimStatus::*;
        assert!(can_transition(Draft, Submitted));
        assert!(can_transition(Submitted, Approved));
        assert!(can_transition(Submitted, Rejected));
        assert!(can_transition(Approved, Reimbursed));
        assert!(can_transition(Submitted, Cancelled));
        assert!(!can_transition(Approved, Submitted));
        assert!(!can_transition(Reimbursed, Approved));
        assert!(!can_transition(Rejected, Submitted));
        assert!(!can_transition(Draft, Approved), "must be submitted first");
    }

    #[test]
    fn category_limits_are_enforced() {
        assert!(within_category_limit(None, Decimal::new(99999, 2)));
        assert!(within_category_limit(
            Some(Decimal::new(5000, 2)),
            Decimal::new(5000, 2)
        ));
        assert!(!within_category_limit(
            Some(Decimal::new(5000, 2)),
            Decimal::new(5001, 2)
        ));
        assert!(!within_category_limit(None, Decimal::ZERO));
        assert!(!within_category_limit(None, Decimal::new(-1, 2)));
    }

    #[test]
    fn totals_sum_exactly() {
        assert_eq!(
            total(&[Decimal::new(1050, 2), Decimal::new(225, 2)]),
            Decimal::new(1275, 2)
        );
        assert_eq!(total(&[]), Decimal::ZERO);
    }
}
