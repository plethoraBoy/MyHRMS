//! Onboarding/offboarding domain rules: case and task lifecycles.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CaseStatus {
    Pending,
    InProgress,
    Completed,
    Cancelled,
}

impl CaseStatus {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "pending" => Some(Self::Pending),
            "in_progress" => Some(Self::InProgress),
            "completed" => Some(Self::Completed),
            "cancelled" => Some(Self::Cancelled),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::InProgress => "in_progress",
            Self::Completed => "completed",
            Self::Cancelled => "cancelled",
        }
    }
    pub fn is_terminal(self) -> bool {
        matches!(self, Self::Completed | Self::Cancelled)
    }
}

/// pending -> in_progress -> completed; cancel at any active stage. Completed is final.
pub fn can_transition_case(from: CaseStatus, to: CaseStatus) -> bool {
    matches!(
        (from, to),
        (CaseStatus::Pending, CaseStatus::InProgress)
            | (CaseStatus::Pending, CaseStatus::Cancelled)
            | (CaseStatus::InProgress, CaseStatus::Completed)
            | (CaseStatus::InProgress, CaseStatus::Cancelled)
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TaskStatus {
    Pending,
    InProgress,
    Done,
    Skipped,
}

impl TaskStatus {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "pending" => Some(Self::Pending),
            "in_progress" => Some(Self::InProgress),
            "done" => Some(Self::Done),
            "skipped" => Some(Self::Skipped),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::InProgress => "in_progress",
            Self::Done => "done",
            Self::Skipped => "skipped",
        }
    }
    pub fn is_closed(self) -> bool {
        matches!(self, Self::Done | Self::Skipped)
    }
}

/// pending -> in_progress -> done|skipped; done and skipped are final.
pub fn can_transition_task(from: TaskStatus, to: TaskStatus) -> bool {
    matches!(
        (from, to),
        (TaskStatus::Pending, TaskStatus::InProgress)
            | (TaskStatus::Pending, TaskStatus::Done)
            | (TaskStatus::Pending, TaskStatus::Skipped)
            | (TaskStatus::InProgress, TaskStatus::Done)
            | (TaskStatus::InProgress, TaskStatus::Skipped)
    )
}

/// A case may complete only when every required task is done or skipped.
pub fn can_complete_case(required_tasks: impl IntoIterator<Item = (bool, TaskStatus)>) -> bool {
    required_tasks
        .into_iter()
        .all(|(required, status)| !required || status.is_closed())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn case_lifecycle_is_one_way() {
        use CaseStatus::*;
        assert!(can_transition_case(Pending, InProgress));
        assert!(can_transition_case(InProgress, Completed));
        assert!(!can_transition_case(Pending, Completed));
        assert!(!can_transition_case(Completed, InProgress));
        assert!(can_transition_case(InProgress, Cancelled));
        assert!(!can_transition_case(Cancelled, Pending));
    }

    #[test]
    fn task_lifecycle_ends_in_done_or_skipped() {
        use TaskStatus::*;
        assert!(can_transition_task(Pending, Done));
        assert!(can_transition_task(InProgress, Skipped));
        assert!(!can_transition_task(Done, InProgress));
        assert!(!can_transition_task(Skipped, Done));
        assert!(Done.is_closed() && Skipped.is_closed());
    }

    #[test]
    fn completion_requires_only_required_tasks_closed() {
        use TaskStatus::*;
        assert!(can_complete_case([(true, Done), (true, Skipped)]));
        assert!(can_complete_case([(false, Pending), (true, Done)]));
        assert!(!can_complete_case([(true, InProgress)]));
        assert!(!can_complete_case([(true, Pending)]));
    }
}
