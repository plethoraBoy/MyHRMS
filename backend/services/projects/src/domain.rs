//! Project/task lifecycle rules.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProjectStatus {
    Planned,
    Active,
    OnHold,
    Completed,
    Cancelled,
}

impl ProjectStatus {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "planned" => Some(Self::Planned),
            "active" => Some(Self::Active),
            "on_hold" => Some(Self::OnHold),
            "completed" => Some(Self::Completed),
            "cancelled" => Some(Self::Cancelled),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Planned => "planned",
            Self::Active => "active",
            Self::OnHold => "on_hold",
            Self::Completed => "completed",
            Self::Cancelled => "cancelled",
        }
    }
    pub fn is_terminal(self) -> bool {
        matches!(self, Self::Completed | Self::Cancelled)
    }
}

/// planned -> active/on_hold, active <-> on_hold, active/on_hold -> completed/cancelled.
pub fn can_transition_project(from: ProjectStatus, to: ProjectStatus) -> bool {
    if from == to {
        return true;
    }
    if from.is_terminal() {
        return false;
    }
    matches!(
        (from, to),
        (ProjectStatus::Planned, ProjectStatus::Active)
            | (ProjectStatus::Planned, ProjectStatus::OnHold)
            | (ProjectStatus::Planned, ProjectStatus::Cancelled)
            | (ProjectStatus::Active, ProjectStatus::OnHold)
            | (ProjectStatus::Active, ProjectStatus::Completed)
            | (ProjectStatus::Active, ProjectStatus::Cancelled)
            | (ProjectStatus::OnHold, ProjectStatus::Active)
            | (ProjectStatus::OnHold, ProjectStatus::Completed)
            | (ProjectStatus::OnHold, ProjectStatus::Cancelled)
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TaskStatus {
    Todo,
    InProgress,
    InReview,
    Done,
    Cancelled,
}

impl TaskStatus {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "todo" => Some(Self::Todo),
            "in_progress" => Some(Self::InProgress),
            "in_review" => Some(Self::InReview),
            "done" => Some(Self::Done),
            "cancelled" => Some(Self::Cancelled),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Todo => "todo",
            Self::InProgress => "in_progress",
            Self::InReview => "in_review",
            Self::Done => "done",
            Self::Cancelled => "cancelled",
        }
    }
    pub fn is_terminal(self) -> bool {
        matches!(self, Self::Done | Self::Cancelled)
    }
}

/// todo -> in_progress -> in_review -> done, with cancel exits; in_review can
/// bounce back to in_progress for rework. Done/cancelled are terminal.
pub fn can_transition_task(from: TaskStatus, to: TaskStatus) -> bool {
    if from == to {
        return true;
    }
    if from.is_terminal() {
        return false;
    }
    matches!(
        (from, to),
        (TaskStatus::Todo, TaskStatus::InProgress)
            | (TaskStatus::Todo, TaskStatus::Cancelled)
            | (TaskStatus::InProgress, TaskStatus::InReview)
            | (TaskStatus::InProgress, TaskStatus::Todo)
            | (TaskStatus::InProgress, TaskStatus::Cancelled)
            | (TaskStatus::InReview, TaskStatus::Done)
            | (TaskStatus::InReview, TaskStatus::InProgress)
            | (TaskStatus::InReview, TaskStatus::Cancelled)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use ProjectStatus as P;
    use TaskStatus as T;

    #[test]
    fn project_lifecycle_moves_forward_only() {
        assert!(can_transition_project(P::Planned, P::Active));
        assert!(can_transition_project(P::Active, P::OnHold));
        assert!(can_transition_project(P::OnHold, P::Active));
        assert!(can_transition_project(P::Active, P::Completed));
        assert!(!can_transition_project(P::Completed, P::Active));
        assert!(!can_transition_project(P::Cancelled, P::Planned));
        assert!(!can_transition_project(P::Planned, P::Completed));
    }

    #[test]
    fn task_lifecycle_moves_forward_only() {
        assert!(can_transition_task(T::Todo, T::InProgress));
        assert!(can_transition_task(T::InProgress, T::InReview));
        assert!(can_transition_task(T::InReview, T::Done));
        assert!(can_transition_task(T::InReview, T::InProgress));
        assert!(!can_transition_task(T::Done, T::Todo));
        assert!(!can_transition_task(T::Cancelled, T::InProgress));
        assert!(!can_transition_task(T::Todo, T::Done));
    }

    #[test]
    fn status_round_trips() {
        for s in [P::Planned, P::Active, P::OnHold, P::Completed, P::Cancelled] {
            assert_eq!(ProjectStatus::parse(s.as_str()), Some(s));
        }
        for s in [T::Todo, T::InProgress, T::InReview, T::Done, T::Cancelled] {
            assert_eq!(TaskStatus::parse(s.as_str()), Some(s));
        }
        assert_eq!(TaskStatus::parse("bogus"), None);
    }
}
