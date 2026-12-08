//! Recruitment domain rules: configurable pipeline stages and the offer lifecycle.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StageKind {
    Pipeline,
    Hired,
    Rejected,
}

impl StageKind {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "pipeline" => Some(Self::Pipeline),
            "hired" => Some(Self::Hired),
            "rejected" => Some(Self::Rejected),
            _ => None,
        }
    }
    pub fn is_terminal(self) -> bool {
        !matches!(self, Self::Pipeline)
    }
}

#[derive(Debug, Clone)]
pub struct StageInfo {
    pub key: String,
    pub position: i32,
    pub kind: StageKind,
}

/// Stage moves are forward-only, and a terminal stage is a dead end.
/// Positions come from the tenant's stage table, so tenants can insert
/// their own stages without code changes.
pub fn can_move(from: &StageInfo, to: &StageInfo) -> bool {
    if from.key == to.key {
        return false;
    }
    if from.kind.is_terminal() {
        return false;
    }
    to.position > from.position
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OfferStatus {
    Draft,
    PendingApproval,
    Approved,
    Rejected,
    Sent,
    Accepted,
    Declined,
}

impl OfferStatus {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "draft" => Some(Self::Draft),
            "pending_approval" => Some(Self::PendingApproval),
            "approved" => Some(Self::Approved),
            "rejected" => Some(Self::Rejected),
            "sent" => Some(Self::Sent),
            "accepted" => Some(Self::Accepted),
            "declined" => Some(Self::Declined),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::PendingApproval => "pending_approval",
            Self::Approved => "approved",
            Self::Rejected => "rejected",
            Self::Sent => "sent",
            Self::Accepted => "accepted",
            Self::Declined => "declined",
        }
    }
    pub fn is_terminal(self) -> bool {
        matches!(self, Self::Rejected | Self::Accepted | Self::Declined)
    }
    /// draft -> pending -> approved|rejected -> sent -> accepted|declined
    pub fn can_move_to(self, target: OfferStatus) -> bool {
        matches!(
            (self, target),
            (Self::Draft, Self::PendingApproval)
                | (Self::PendingApproval, Self::Approved)
                | (Self::PendingApproval, Self::Rejected)
                | (Self::Approved, Self::Sent)
                | (Self::Sent, Self::Accepted)
                | (Self::Sent, Self::Declined)
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stage(key: &str, position: i32, kind: StageKind) -> StageInfo {
        StageInfo {
            key: key.into(),
            position,
            kind,
        }
    }

    #[test]
    fn stages_only_move_forward_and_never_back() {
        let applied = stage("applied", 1, StageKind::Pipeline);
        let interview = stage("interview", 3, StageKind::Pipeline);
        let rejected = stage("rejected", 6, StageKind::Rejected);
        assert!(can_move(&applied, &interview));
        assert!(!can_move(&interview, &applied));
        assert!(!can_move(&applied, &applied));
        assert!(can_move(&interview, &rejected));
    }

    #[test]
    fn terminal_stages_are_final() {
        let hired = stage("hired", 5, StageKind::Hired);
        let rejected = stage("rejected", 6, StageKind::Rejected);
        let offer = stage("offer", 4, StageKind::Pipeline);
        assert!(!can_move(&hired, &rejected));
        assert!(!can_move(&rejected, &offer));
    }

    #[test]
    fn offer_lifecycle_is_one_way() {
        use OfferStatus::*;
        assert!(Draft.can_move_to(PendingApproval));
        assert!(PendingApproval.can_move_to(Approved));
        assert!(PendingApproval.can_move_to(Rejected));
        assert!(Approved.can_move_to(Sent));
        assert!(Sent.can_move_to(Accepted));
        assert!(Sent.can_move_to(Declined));
        assert!(!Draft.can_move_to(Sent));
        assert!(!Sent.can_move_to(Approved));
        assert!(!Accepted.can_move_to(Sent));
        assert!(Accepted.is_terminal());
    }
}
