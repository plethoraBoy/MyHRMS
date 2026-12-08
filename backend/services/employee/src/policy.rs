pub use hrms_security::is_manager_only;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manager_is_scoped() {
        assert!(is_manager_only(&["manager".into()]));
        assert!(is_manager_only(&["manager".into(), "employee".into()]));
    }

    #[test]
    fn hr_roles_are_not_scoped() {
        assert!(!is_manager_only(&["hr_manager".into()]));
        assert!(!is_manager_only(&["manager".into(), "hr_manager".into()]));
        assert!(!is_manager_only(&["employee".into()]));
    }
}
