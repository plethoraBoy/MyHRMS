//! Service desk domain rules: ticket lifecycle and priorities.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TicketStatus {
    Open,
    InProgress,
    Resolved,
    Closed,
    Cancelled,
}

impl TicketStatus {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "open" => Some(Self::Open),
            "in_progress" => Some(Self::InProgress),
            "resolved" => Some(Self::Resolved),
            "closed" => Some(Self::Closed),
            "cancelled" => Some(Self::Cancelled),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::InProgress => "in_progress",
            Self::Resolved => "resolved",
            Self::Closed => "closed",
            Self::Cancelled => "cancelled",
        }
    }
    pub fn is_terminal(self) -> bool {
        matches!(self, Self::Closed | Self::Cancelled)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Priority {
    Low,
    Normal,
    High,
    Urgent,
}

impl Priority {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "low" => Some(Self::Low),
            "normal" => Some(Self::Normal),
            "high" => Some(Self::High),
            "urgent" => Some(Self::Urgent),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Low => "low",
            Self::Normal => "normal",
            Self::High => "high",
            Self::Urgent => "urgent",
        }
    }
}

/// open -> in_progress -> resolved -> closed; a resolved ticket can be reopened.
/// open|in_progress -> cancelled. Closed and cancelled are final.
pub fn can_transition(from: TicketStatus, to: TicketStatus) -> bool {
    matches!(
        (from, to),
        (TicketStatus::Open, TicketStatus::InProgress)
            | (TicketStatus::Open, TicketStatus::Cancelled)
            | (TicketStatus::InProgress, TicketStatus::Resolved)
            | (TicketStatus::InProgress, TicketStatus::Cancelled)
            | (TicketStatus::Resolved, TicketStatus::Closed)
            | (TicketStatus::Resolved, TicketStatus::Open)
    )
}

/// Requesters may only cancel active tickets or reopen a resolved one.
pub fn requester_transition(from: TicketStatus, to: TicketStatus) -> bool {
    matches!(
        (from, to),
        (TicketStatus::Open, TicketStatus::Cancelled)
            | (TicketStatus::InProgress, TicketStatus::Cancelled)
            | (TicketStatus::Resolved, TicketStatus::Open)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ticket_lifecycle_is_one_way_except_reopen() {
        use TicketStatus::*;
        assert!(can_transition(Open, InProgress));
        assert!(can_transition(InProgress, Resolved));
        assert!(can_transition(Resolved, Closed));
        assert!(can_transition(Resolved, Open), "reopen allowed");
        assert!(!can_transition(Open, Resolved), "must be picked up first");
        assert!(!can_transition(Closed, Open), "closed is final");
        assert!(!can_transition(Cancelled, Open));
    }

    #[test]
    fn requesters_can_only_cancel_or_reopen() {
        use TicketStatus::*;
        assert!(requester_transition(Open, Cancelled));
        assert!(requester_transition(Resolved, Open));
        assert!(!requester_transition(Open, InProgress));
        assert!(!requester_transition(InProgress, Resolved));
        assert!(!requester_transition(Resolved, Closed));
    }

    #[test]
    fn priorities_round_trip() {
        assert_eq!(Priority::parse("urgent").unwrap(), Priority::Urgent);
        assert_eq!(Priority::Urgent.as_str(), "urgent");
        assert!(Priority::parse("whenever").is_none());
    }
}
