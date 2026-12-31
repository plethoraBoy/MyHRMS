use serde_json::Value;
use uuid::Uuid;

/// One notification to persist for one recipient.
#[derive(Debug, Clone, PartialEq)]
pub struct Outgoing {
    pub recipient_id: Uuid,
    pub category: &'static str,
    pub title: String,
    pub body: String,
    pub entity_type: Option<&'static str>,
    pub entity_id: Option<Uuid>,
}

fn recipient(payload: &Value, field: &str) -> Option<Uuid> {
    payload
        .get(field)
        .and_then(Value::as_str)
        .and_then(|value| Uuid::parse_str(value).ok())
}

fn entity_id(payload: &Value, field: &str) -> Option<Uuid> {
    recipient(payload, field)
}

/// Whether this service has a mapping for the event type. Unknown types are
/// parked in dead letters by the worker instead of being marked delivered, so
/// a skipped notification is visible and replayable.
pub fn is_known(event_type: &str) -> bool {
    matches!(
        event_type,
        "leave.requested"
            | "leave.decided"
            | "employee.created"
            | "employee.status_changed"
            | "attendance.checked_out"
            | "attendance.correction_decided"
            | "expense.status_changed"
            | "recruitment.offer_status_changed"
            | "performance.review_completed"
            | "servicedesk.ticket_created"
            | "servicedesk.status_changed"
            | "learning.enrolled"
            | "onboarding.case_completed"
            | "onboarding.case_created"
            | "onboarding.case_status_changed"
            | "onboarding.task_status_changed"
            | "payroll.run_processed"
            | "recruitment.application_created"
    )
}

/// School-suite domain events are integration/audit signals (camp lifecycle,
/// assessments, health records, medicines/stock, student records) consumed
/// inside the school domain and by school-reporting — they are NOT user
/// notifications for the HR communications dispatcher. Until a real
/// [`dispatch`] arm is added for one, the relay acknowledges these instead of
/// parking them in `notify.dead_letters`, so dead letters keep reflecting
/// genuine failures. The `school.` prefix is the explicit domain boundary and
/// covers events added by the school services without touching this file.
pub fn is_intentionally_unmapped(event_type: &str) -> bool {
    event_type.starts_with("school.")
}

/// Event -> notifications. Pure: the worker owns persistence, this owns the
/// business mapping, and events without a known recipient produce nothing.
pub fn dispatch(event_type: &str, payload: &Value) -> Vec<Outgoing> {
    match event_type {
        "leave.requested" => recipient(payload, "approver_user_id")
            .map(|recipient_id| Outgoing {
                recipient_id,
                category: "leave",
                title: "Leave request needs approval".into(),
                body: format!(
                    "A leave request for {} day(s) is waiting for your decision.",
                    payload
                        .get("days")
                        .map(display_days)
                        .unwrap_or_else(|| "?".into())
                ),
                entity_type: Some("leave_request"),
                entity_id: entity_id(payload, "request_id"),
            })
            .into_iter()
            .collect(),
        "leave.decided" => {
            let status = payload
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("updated");
            recipient(payload, "recipient_id")
                .map(|recipient_id| Outgoing {
                    recipient_id,
                    category: "leave",
                    title: format!("Leave request {status}"),
                    body: format!("Your leave request was {status}."),
                    entity_type: Some("leave_request"),
                    entity_id: entity_id(payload, "request_id"),
                })
                .into_iter()
                .collect()
        }
        // Generic arm for every other known event: the worker enriches the
        // payload with a recipient_id (direct fields, or employee_id resolved
        // to its user), and the wording derives from the event prefix/status.
        _ if is_known(event_type) => {
            let recipient_id = [
                "recipient_id",
                "approver_user_id",
                "requested_by",
                "assigned_to",
                "user_id",
            ]
            .iter()
            .find_map(|field| recipient(payload, field));
            let status = payload.get("status").and_then(Value::as_str);
            let (category, subject) = match event_type.split('.').next().unwrap_or("update") {
                "employee" => ("employee", "Employee record updated"),
                "attendance" => ("attendance", "Attendance update"),
                "expense" => ("expense", "Expense claim update"),
                "recruitment" => ("recruitment", "Recruitment update"),
                "performance" => ("performance", "Performance review update"),
                "servicedesk" => ("servicedesk", "Support ticket update"),
                "onboarding" => ("onboarding", "Onboarding update"),
                "learning" => ("learning", "Learning update"),
                "payroll" => ("payroll", "Payroll update"),
                _ => ("system", "Update"),
            };
            recipient_id
                .map(|recipient_id| Outgoing {
                    recipient_id,
                    category,
                    title: match status {
                        Some(s) => format!("{subject}: {s}"),
                        None => subject.into(),
                    },
                    body: match status {
                        Some(s) => format!("{subject} — status is now {s}."),
                        None => subject.into(),
                    },
                    entity_type: None,
                    entity_id: None,
                })
                .into_iter()
                .collect()
        }
        _ => Vec::new(),
    }
}

fn display_days(value: &Value) -> String {
    match value {
        Value::String(text) => text.trim_end_matches(".00").to_owned(),
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn leave_requested_targets_the_approver() {
        let approver = Uuid::new_v4();
        let request = Uuid::new_v4();
        let result = dispatch(
            "leave.requested",
            &json!({ "approver_user_id": approver, "request_id": request, "days": "3.00" }),
        );
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].recipient_id, approver);
        assert_eq!(result[0].entity_id, Some(request));
        assert!(result[0].body.contains("3 day(s)"));
    }

    #[test]
    fn decided_targets_the_applicant() {
        let applicant = Uuid::new_v4();
        let result = dispatch(
            "leave.decided",
            &json!({ "recipient_id": applicant, "request_id": Uuid::new_v4(), "status": "approved" }),
        );
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].recipient_id, applicant);
        assert_eq!(result[0].title, "Leave request approved");
    }

    #[test]
    fn missing_recipient_or_unknown_event_yields_nothing() {
        assert!(dispatch("leave.requested", &json!({ "request_id": Uuid::new_v4() })).is_empty());
        assert!(
            dispatch(
                "employee.created",
                &json!({ "employee_id": Uuid::new_v4() })
            )
            .is_empty()
        );
        assert!(dispatch("leave.decided", &json!({ "recipient_id": "not-a-uuid" })).is_empty());
    }

    #[test]
    fn school_events_are_intentionally_unmapped_but_other_unknowns_are_not() {
        for event in [
            "school.student.created",
            "school.assessment.published",
            "school.health_camp.completed",
            "school.medicine.created",
            "school.stock.issued",
        ] {
            assert!(!is_known(event), "{event} has no notification arm yet");
            assert!(
                is_intentionally_unmapped(event),
                "{event} should be acknowledged as a school integration event"
            );
        }
        // A genuinely unknown event must still be dead-lettered.
        assert!(!is_intentionally_unmapped("billing.invoice.exploded"));
        assert!(!is_intentionally_unmapped(""));
    }
}
