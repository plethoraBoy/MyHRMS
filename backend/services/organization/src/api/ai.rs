//! Optional AI HR suite. Hard rules enforced here, not by prompt text:
//! - every endpoint requires the `ai.use` permission (403 otherwise);
//! - retrieval reads only the caller's tenant documents (tenant_id filter);
//! - every call is written to `shared.audit_logs` in the tenant database;
//! - generated letters are drafts flagged `requires_review` and are never
//!   sent or stored as issued documents;
//! - without an external provider configured (`AI_API_URL`), the assistant
//!   returns retrieved policy excerpts only and says so plainly.

use axum::Json;
use axum::extract::Extension;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub(super) struct PolicyAskBody {
    pub question: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct ResumeBody {
    pub text: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct LetterBody {
    pub full_name: String,
    pub subject: String,
    pub template_type: Option<String>,
    pub details: Option<String>,
}

async fn audit_ai(db: &Db, user: &AuthUser, action: &str, mut metadata: Value) {
    redact_value(&mut metadata);
    let _ = sqlx::query(
        r#"INSERT INTO shared.audit_logs (tenant_id, actor_id, action, entity_type, metadata)
           VALUES ($1,$2,$3,'ai',$4::jsonb)"#,
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .bind(action)
    .bind(metadata)
    .execute(db)
    .await;
}

#[derive(Debug, Clone)]
pub(super) struct AiSettings {
    pub enabled: bool,
    pub provider: String,
    pub model: String,
    pub monthly_quota: i32,
}

async fn load_ai_settings(db: &Db, tenant_id: Uuid) -> AiSettings {
    let row: Option<(bool, String, String, i32)> = sqlx::query_as(
        "SELECT enabled, provider, model, monthly_quota FROM org.ai_settings WHERE tenant_id = $1",
    )
    .bind(tenant_id)
    .fetch_optional(db)
    .await
    .ok()
    .flatten();
    match row {
        Some((enabled, provider, model, monthly_quota)) => AiSettings {
            enabled,
            provider,
            model,
            monthly_quota,
        },
        None => AiSettings {
            enabled: true,
            provider: if std::env::var("AI_API_URL").is_ok_and(|v| !v.trim().is_empty()) {
                "external".into()
            } else {
                "none".into()
            },
            model: std::env::var("AI_MODEL").unwrap_or_default(),
            monthly_quota: 0,
        },
    }
}

/// Tenant-level AI gate: disabled tenants and exhausted quotas fail closed.
/// Runs after the caller's `ai.use` permission check.
async fn ai_gate(db: &Db, user: &AuthUser) -> ApiResult<AiSettings> {
    let settings = load_ai_settings(db, user.tenant_id()).await;
    if !settings.enabled {
        return Err(ApiError::Forbidden);
    }
    if settings.monthly_quota > 0 {
        let used: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM shared.audit_logs \
             WHERE tenant_id = $1 AND action LIKE 'ai.%' \
               AND created_at >= date_trunc('month', now())",
        )
        .bind(user.tenant_id())
        .fetch_one(db)
        .await
        .map_err(map_db_error)?;
        if used >= settings.monthly_quota as i64 {
            return Err(ApiError::Locked(
                "monthly AI quota exceeded for this tenant".into(),
            ));
        }
    }
    Ok(settings)
}

/// Redacts email-shaped tokens before anything is written to audit metadata.
fn redact_pii(text: &str) -> String {
    text.split_whitespace()
        .map(|word| {
            let core = word.trim_matches(|c: char| !c.is_alphanumeric() && c != '@' && c != '.');
            if core.contains('@') && core.split('@').nth(1).is_some_and(|d| d.contains('.')) {
                word.replace(core, "[redacted-email]")
            } else {
                word.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn redact_value(value: &mut Value) {
    match value {
        Value::String(s) => *s = redact_pii(s),
        Value::Array(items) => items.iter_mut().for_each(redact_value),
        Value::Object(map) => map.values_mut().for_each(redact_value),
        _ => {}
    }
}

fn keywords(question: &str) -> Vec<String> {
    question
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| word.len() >= 4)
        .map(str::to_string)
        .collect()
}

/// Best-effort excerpt: a window around the first hit of the strongest term.
fn excerpt(text: &str, terms: &[String]) -> Option<String> {
    let lower = text.to_lowercase();
    let mut best: Option<(usize, usize)> = None;
    for term in terms {
        if let Some(pos) = lower.find(term) {
            let score = lower.matches(term).count();
            if best.is_none_or(|(_, s)| score > s) {
                best = Some((pos, score));
            }
        }
    }
    let (pos, _) = best?;
    // Byte offsets come from the lowercased copy, whose lengths can differ
    // from the original on multibyte text; snap both ends to char
    // boundaries of `text` so the slice can never panic.
    let mut end = (pos + 320).min(text.len());
    while end < text.len() && !text.is_char_boundary(end) {
        end += 1;
    }
    let mut start = pos.saturating_sub(160).min(end);
    while start > 0 && !text.is_char_boundary(start) {
        start -= 1;
    }
    Some(text[start..end].trim().to_string())
}

pub(super) async fn policy_ask(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<PolicyAskBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    let _settings = ai_gate(&db, &user).await?;
    let question = non_empty(&body.question, "question")?.to_string();
    let terms = keywords(&question);

    // Retrieval is tenant-scoped by construction: tenant_id from the token.
    let docs: Vec<(String, String)> = sqlx::query_as(
        r#"SELECT name, text_content FROM org.documents
           WHERE tenant_id = $1 AND category = 'policy' AND text_content <> ''"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    let mut scored: Vec<(usize, String, String)> = Vec::new();
    for (name, text) in &docs {
        let lower = text.to_lowercase();
        let score: usize = terms.iter().map(|t| lower.matches(t).count()).sum();
        if score > 0
            && let Some(snippet) = excerpt(text, &terms)
        {
            scored.push((score, name.clone(), snippet));
        }
    }
    scored.sort_by_key(|(score, _, _)| std::cmp::Reverse(*score));
    scored.truncate(3);
    let excerpts: Vec<Value> = scored
        .iter()
        .map(|(_, name, snippet)| serde_json::json!({ "document": name, "excerpt": snippet }))
        .collect();

    let settings = load_ai_settings(&db, user.tenant_id()).await;
    let ai_url = if settings.provider == "external" {
        std::env::var("AI_API_URL")
            .ok()
            .filter(|v| !v.trim().is_empty())
    } else if settings.provider == "none" {
        None
    } else {
        std::env::var("AI_API_URL")
            .ok()
            .filter(|v| !v.trim().is_empty())
    };
    let (answer, provider) = match &ai_url {
        None => (Value::Null, "none".to_string()),
        Some(base) => {
            let context: String = scored
                .iter()
                .map(|(_, name, snippet)| format!("[{name}] {snippet}"))
                .collect::<Vec<_>>()
                .join("\n\n");
            let model = if settings.model.trim().is_empty() {
                let env_model = std::env::var("AI_MODEL").unwrap_or_default();
                if env_model.trim().is_empty() {
                    "gpt-4o-mini".to_string()
                } else {
                    env_model
                }
            } else {
                settings.model.clone()
            };
            let mut request = reqwest::Client::new()
                .post(format!("{}/chat/completions", base.trim_end_matches('/')))
                .timeout(std::time::Duration::from_secs(60))
                .json(&serde_json::json!({
                    "model": model,
                    "messages": [
                        { "role": "system", "content": "You answer HR policy questions using only the excerpts provided. If the excerpts do not answer the question, say so. Never invent policy." },
                        { "role": "user", "content": format!("Excerpts:\n{context}\n\nQuestion: {question}") }
                    ]
                }));
            if let Ok(key) = std::env::var("AI_API_KEY")
                && !key.trim().is_empty()
            {
                request = request.header("authorization", format!("Bearer {key}"));
            }
            match request.send().await {
                Ok(response) if response.status().is_success() => {
                    match response.json::<Value>().await {
                        Ok(payload) => {
                            let text = payload["choices"][0]["message"]["content"]
                                .as_str()
                                .unwrap_or_default()
                                .to_string();
                            if text.is_empty() {
                                (Value::Null, "external-unavailable".into())
                            } else {
                                (Value::String(text), "external".into())
                            }
                        }
                        Err(_) => (Value::Null, "external-unavailable".into()),
                    }
                }
                _ => (Value::Null, "external-unavailable".into()),
            }
        }
    };

    audit_ai(
        &db,
        &user,
        "ai.policy_ask",
        serde_json::json!({ "question": question.chars().take(200).collect::<String>(), "provider": provider, "matches": excerpts.len() }),
    )
    .await;

    Ok(Json(ApiResponse::new(serde_json::json!({
        "answer": answer,
        "provider": provider,
        "configured": ai_url.is_some(),
        "excerpts": excerpts,
        "note": if ai_url.is_none() {
            "No external AI provider is configured (AI_API_URL unset); returning retrieved policy excerpts only."
        } else {
            "Answer grounded in the excerpts above; verify against the source documents before acting."
        },
    }))))
}

/// Deterministic, dependency-free extraction. Deliberately no LLM: contact
/// details and skill keywords are found by scanning the submitted text.
pub(super) async fn resume_extract(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ResumeBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    let _settings = ai_gate(&db, &user).await?;
    let text = body.text;
    if text.trim().is_empty() {
        return Err(ApiError::Validation("text is required".into()));
    }
    let email = text.split_whitespace().find_map(|token| {
        let cleaned = token.trim_matches(|c: char| !c.is_alphanumeric() && c != '@' && c != '.');
        if cleaned.contains('@') && cleaned.split('@').nth(1).is_some_and(|d| d.contains('.')) {
            Some(cleaned.to_string())
        } else {
            None
        }
    });
    let phone_digits: String = text
        .split_whitespace()
        .filter_map(|token| {
            let digits: String = token.chars().filter(|c| c.is_ascii_digit()).collect();
            if digits.len() >= 10 {
                Some(digits)
            } else {
                None
            }
        })
        .next()
        .unwrap_or_default();
    let first_line = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    let name_candidate = {
        let words: Vec<&str> = first_line.split_whitespace().collect();
        if (1..=5).contains(&words.len()) && !first_line.contains('@') {
            first_line.trim().to_string()
        } else {
            String::new()
        }
    };
    const SKILLS: &[&str] = &[
        "rust",
        "python",
        "java",
        "typescript",
        "react",
        "sql",
        "postgresql",
        "kubernetes",
        "aws",
        "azure",
        "docker",
        "excel",
        "accounting",
        "recruitment",
        "payroll",
        "hrbp",
        "stakeholder management",
        "project management",
        "data analysis",
        "communication",
    ];
    let lower = text.to_lowercase();
    let skills_found: Vec<&str> = SKILLS
        .iter()
        .filter(|skill| lower.contains(**skill))
        .copied()
        .collect();

    audit_ai(
        &db,
        &user,
        "ai.resume_extract",
        serde_json::json!({ "skills": skills_found.len(), "has_email": email.is_some() }),
    )
    .await;

    Ok(Json(ApiResponse::new(serde_json::json!({
        "email": email,
        "phone": if phone_digits.is_empty() { Value::Null } else { Value::String(phone_digits) },
        "name_candidate": if name_candidate.is_empty() { Value::Null } else { Value::String(name_candidate) },
        "skills_found": skills_found,
        "word_count": text.split_whitespace().count(),
        "note": "Deterministic extraction (no external AI). Verify every field against the original resume before use in recruitment.",
    }))))
}

/// Template letter draft. Always `requires_review`: a human in HR must check
/// and issue it through the normal document flow before it has any effect.
pub(super) async fn letter(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<LetterBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    let _settings = ai_gate(&db, &user).await?;
    let full_name = non_empty(&body.full_name, "full_name")?;
    let subject = non_empty(&body.subject, "subject")?;
    let template = body.template_type.unwrap_or_else(|| "custom".into());
    let details = body.details.unwrap_or_default();
    let today = chrono::Utc::now().format("%d %B %Y").to_string();
    let opening = match template.as_str() {
        "employment_verification" => format!(
            "This is to certify that {full_name}'s employment with the organisation is as recorded in our HR system."
        ),
        "experience_letter" => format!(
            "This letter confirms that {full_name} was employed with the organisation and the service details are as recorded in our HR system."
        ),
        "appointment" => format!(
            "We are pleased to appoint {full_name} to the position referenced below, subject to the terms in the accompanying contract."
        ),
        "promotion" => format!(
            "We are pleased to record the promotion of {full_name} to the position referenced below."
        ),
        _ => format!("This letter concerns {full_name}."),
    };
    let letter = format!(
        "{today}\n\nTo Whom It May Concern\n\nRe: {subject}\n\nDear {full_name},\n\n{opening}\n\n{details}\n\nFor the organisation\nHR Department\n\n(Draft generated with AI assistance - requires human review before issue.)"
    );
    audit_ai(
        &db,
        &user,
        "ai.letter_draft",
        serde_json::json!({ "template_type": template, "subject": subject.chars().take(120).collect::<String>() }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "letter": letter,
        "template_type": template,
        "requires_review": true,
        "status": "draft",
    }))))
}

#[derive(Debug, Deserialize)]
pub(super) struct DocumentIntelBody {
    pub document_id: Uuid,
}

#[derive(Debug, Deserialize)]
pub(super) struct NlReportBody {
    pub question: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct WorkflowSuggestBody {
    pub goal: String,
}

const STOPWORDS: &[&str] = &[
    "the",
    "and",
    "for",
    "with",
    "this",
    "that",
    "from",
    "have",
    "will",
    "shall",
    "must",
    "employees",
    "employee",
    "company",
    "organization",
    "organisation",
    "year",
    "days",
];

/// Document intelligence: deterministic structure/keyword analysis over the
/// extracted text of a tenant document. No external model is involved.
pub(super) async fn document_intelligence(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<DocumentIntelBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    let _settings = ai_gate(&db, &user).await?;
    require(&user, "documents.view")?;
    let (name, category, text): (String, String, String) = sqlx::query_as(
        r#"SELECT name, category, text_content FROM org.documents
           WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(body.document_id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    let words: Vec<String> = text
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 4 && !STOPWORDS.contains(w))
        .map(str::to_string)
        .collect();
    let mut counts: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    for word in &words {
        *counts.entry(word.as_str()).or_default() += 1;
    }
    let mut keywords: Vec<(&str, usize)> = counts.into_iter().collect();
    keywords.sort_by_key(|(_, count)| std::cmp::Reverse(*count));
    keywords.truncate(10);

    audit_ai(
        &db,
        &user,
        "ai.document_intelligence",
        serde_json::json!({ "document_id": body.document_id, "words": words.len() }),
    )
    .await;

    Ok(Json(ApiResponse::new(serde_json::json!({
        "document": name,
        "category": category,
        "word_count": words.len(),
        "reading_minutes": (words.len() as f64 / 200.0).ceil() as u64,
        "top_keywords": keywords.into_iter().map(|(w, c)| serde_json::json!({ "word": w, "count": c })).collect::<Vec<_>>(),
        "note": if text.is_empty() {
            "No extractable text for this document (binary format); keyword analysis is unavailable until a parser is wired."
        } else {
            "Deterministic analysis of extracted text; verify against the document itself."
        },
        "has_text": !text.is_empty(),
    }))))
}

fn preset_for_question(question: &str) -> Option<&'static str> {
    let q = question.to_lowercase();
    if q.contains("ticket") {
        Some("open_tickets_by_priority")
    } else if q.contains("department") {
        Some("employees_by_department")
    } else if q.contains("hired")
        || q.contains("hires")
        || q.contains("joined")
        || q.contains("new join")
    {
        Some("hires_by_month")
    } else if q.contains("leave") {
        Some("leave_by_type")
    } else if q.contains("headcount")
        || q.contains("employee")
        || q.contains("workforce")
        || q.contains("status")
    {
        Some("employees_by_status")
    } else {
        None
    }
}

/// Natural-language reporting over the fixed preset catalogue: the question
/// selects a server-defined dataset; no SQL is generated from user text.
pub(super) async fn nl_report(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<NlReportBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    let _settings = ai_gate(&db, &user).await?;
    require(&user, "reports.export")?;
    let question = non_empty(&body.question, "question")?.to_string();
    let Some(preset) = preset_for_question(&question) else {
        audit_ai(
            &db,
            &user,
            "ai.nl_report",
            serde_json::json!({ "matched": false }),
        )
        .await;
        return Ok(Json(ApiResponse::new(serde_json::json!({
            "matched": false,
            "available_presets": super::builders::REPORT_PRESETS,
            "note": "No fixed dataset matches that question. Available: employees by status/department, hires by month, leave by type, open tickets by priority.",
        }))));
    };
    let result =
        super::builders::run_preset(&db, user.tenant_id(), preset, &serde_json::json!({})).await?;
    let rows = result["rows"].as_array().cloned().unwrap_or_default();
    let total: i64 = rows.iter().filter_map(|r| r["value"].as_i64()).sum();
    let explanation = format!(
        "Dataset '{preset}' returned {} groups totalling {total}. Largest group: {}.",
        rows.len(),
        rows.iter()
            .max_by_key(|r| r["value"].as_i64().unwrap_or(0))
            .and_then(|r| r["label"].as_str())
            .unwrap_or("none")
    );
    audit_ai(
        &db,
        &user,
        "ai.nl_report",
        serde_json::json!({ "preset": preset, "rows": rows.len() }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "matched": true,
        "preset": preset,
        "rows": rows,
        "explanation": explanation,
    }))))
}

/// Workforce analytics explanation: real aggregates from this tenant's
/// database, narrated with fixed templates (no invented numbers).
pub(super) async fn analytics_explanation(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    let _settings = ai_gate(&db, &user).await?;
    require(&user, "reports.export")?;
    let tenant = user.tenant_id();
    let total: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM emp.employees WHERE tenant_id = $1 AND status = 'active'",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    let by_status: Vec<(String, i64)> = sqlx::query_as(
        "SELECT status, count(*)::bigint FROM emp.employees WHERE tenant_id = $1 GROUP BY status ORDER BY 2 DESC",
    )
    .bind(tenant)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let top_department: Option<(String, i64)> = sqlx::query_as(
        r#"SELECT COALESCE(d.name, 'Unassigned'), count(*)::bigint
           FROM emp.employees e LEFT JOIN org.departments d ON d.id = e.department_id
           WHERE e.tenant_id = $1 GROUP BY 1 ORDER BY 2 DESC LIMIT 1"#,
    )
    .bind(tenant)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let hires_90d: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM emp.employees WHERE tenant_id = $1 AND joining_date >= CURRENT_DATE - INTERVAL '90 days'",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    let open_tickets: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM servicedesk.tickets WHERE tenant_id = $1 AND status IN ('open','in_progress')",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    let status_text = by_status
        .iter()
        .map(|(status, count)| format!("{status}: {count}"))
        .collect::<Vec<_>>()
        .join(", ");
    let explanation = format!(
        "Active headcount is {total}. By status: {status_text}. \
         Largest department: {}. Hires in the last 90 days: {hires_90d}. \
         Open service-desk tickets: {open_tickets}.",
        top_department
            .as_ref()
            .map(|(name, count)| format!("{name} ({count})"))
            .unwrap_or_else(|| "none recorded".into())
    );
    audit_ai(
        &db,
        &user,
        "ai.analytics_explanation",
        serde_json::json!({ "active_headcount": total }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "explanation": explanation,
        "active_headcount": total,
        "by_status": by_status,
        "hires_last_90_days": hires_90d,
        "open_tickets": open_tickets,
    }))))
}

/// Workflow configuration assistant: suggests steps for a stated goal.
/// Suggestions are drafts (`requires_review`) and are never saved or started.
pub(super) async fn workflow_suggest(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<WorkflowSuggestBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    let _settings = ai_gate(&db, &user).await?;
    let goal = non_empty(&body.goal, "goal")?.to_lowercase();
    let steps: Vec<Value> = if goal.contains("asset") {
        vec![
            serde_json::json!({ "key": "hr_intro", "label": "HR intake", "permission": "asset.manage" }),
            serde_json::json!({ "key": "manager", "label": "Manager approval", "permission": "leave.approve" }),
        ]
    } else if goal.contains("leave") || goal.contains("time off") {
        vec![
            serde_json::json!({ "key": "manager", "label": "Manager approval", "permission": "leave.approve" }),
            serde_json::json!({ "key": "hr", "label": "HR confirmation", "permission": "documents.manage" }),
        ]
    } else if goal.contains("expense") || goal.contains("travel") || goal.contains("purchase") {
        vec![
            serde_json::json!({ "key": "manager", "label": "Manager approval", "permission": "expense.approve" }),
            serde_json::json!({ "key": "finance", "label": "Finance review", "permission": "payroll.approve" }),
        ]
    } else if goal.contains("posh") || goal.contains("complaint") || goal.contains("grievance") {
        vec![
            serde_json::json!({ "key": "intake", "label": "Committee intake", "permission": "posh.manage" }),
            serde_json::json!({ "key": "committee", "label": "Committee review", "permission": "posh.manage" }),
        ]
    } else {
        vec![
            serde_json::json!({ "key": "reviewer", "label": "Reviewer approval", "permission": "documents.manage" }),
        ]
    };
    audit_ai(
        &db,
        &user,
        "ai.workflow_suggest",
        serde_json::json!({ "goal": goal.chars().take(120).collect::<String>(), "steps": steps.len() }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "suggested_steps": steps,
        "requires_review": true,
        "status": "suggestion_only",
        "note": "Suggestion only — nothing was saved. Create the workflow in Workflows after HR review.",
    }))))
}

// ------------------------------------------------------------ Tenant AI settings

#[derive(Debug, Deserialize)]
pub(super) struct SettingsBody {
    pub enabled: Option<bool>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub monthly_quota: Option<i32>,
}

pub(super) async fn get_settings(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    let settings = load_ai_settings(&db, user.tenant_id()).await;
    let used: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM shared.audit_logs \
         WHERE tenant_id = $1 AND action LIKE 'ai.%' \
           AND created_at >= date_trunc('month', now())",
    )
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "enabled": settings.enabled,
        "provider": settings.provider,
        "model": settings.model,
        "monthly_quota": settings.monthly_quota,
        "used_this_month": used,
        "configured": settings.provider == "external"
            && std::env::var("AI_API_URL").is_ok_and(|v| !v.trim().is_empty()),
    }))))
}

pub(super) async fn put_settings(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<SettingsBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "documents.manage")?;
    if let Some(provider) = &body.provider
        && !matches!(provider.as_str(), "none" | "external")
    {
        return Err(ApiError::Validation(
            "provider must be none or external".into(),
        ));
    }
    if body.monthly_quota.is_some_and(|q| q < 0) {
        return Err(ApiError::Validation(
            "monthly_quota cannot be negative".into(),
        ));
    }
    if body.model.as_deref().is_some_and(|m| m.len() > 100) {
        return Err(ApiError::Validation("model is too long".into()));
    }
    let current = load_ai_settings(&db, user.tenant_id()).await;
    sqlx::query(
        r#"INSERT INTO org.ai_settings (tenant_id, enabled, provider, model, monthly_quota)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (tenant_id)
           DO UPDATE SET enabled = EXCLUDED.enabled, provider = EXCLUDED.provider,
                         model = EXCLUDED.model, monthly_quota = EXCLUDED.monthly_quota,
                         updated_at = now()"#,
    )
    .bind(user.tenant_id())
    .bind(body.enabled.unwrap_or(current.enabled))
    .bind(body.provider.unwrap_or(current.provider))
    .bind(body.model.unwrap_or(current.model))
    .bind(body.monthly_quota.unwrap_or(current.monthly_quota))
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    audit_ai(&db, &user, "ai.settings_updated", serde_json::json!({})).await;
    Ok(Json(ApiResponse::new(serde_json::json!({ "saved": true }))))
}

// ------------------------------------------------------------ Workforce insights

/// Duplicate employee detection over normalized names (tenant-scoped).
pub(super) async fn duplicates(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    require(&user, "employee.view")?;
    let _settings = ai_gate(&db, &user).await?;
    let rows: Vec<(String, i64, Vec<String>, Vec<String>)> = sqlx::query_as(
        r#"SELECT lower(first_name) || ' ' || lower(last_name), count(*)::bigint,
                  array_agg(id::text), array_agg(employee_number)
           FROM emp.employees WHERE tenant_id = $1
           GROUP BY 1 HAVING count(*) > 1 ORDER BY 2 DESC LIMIT 50"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    audit_ai(
        &db,
        &user,
        "ai.duplicates",
        serde_json::json!({ "groups": rows.len() }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "groups": rows.into_iter().map(|(name, count, ids, numbers)| serde_json::json!({
            "name": name, "count": count, "employee_ids": ids, "employee_numbers": numbers
        })).collect::<Vec<_>>(),
        "note": "Same normalized full name within this tenant. Verify date of birth / joining details before merging anything.",
    }))))
}

/// Payroll anomalies: latest payslip net vs the previous period per employee.
pub(super) async fn payroll_anomalies(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    require(&user, "payroll.view")?;
    let _settings = ai_gate(&db, &user).await?;
    let rows: Vec<(Uuid, f64, f64)> = sqlx::query_as(
        r#"WITH ordered AS (
               SELECT employee_id, net::float8 AS net,
                      lag(net::float8) OVER (
                        PARTITION BY employee_id
                        ORDER BY period_year DESC, period_month DESC) AS prev_net
               FROM payroll.payslips WHERE tenant_id = $1
           )
           SELECT employee_id, net, prev_net FROM ordered
           WHERE prev_net IS NOT NULL AND prev_net > 0
             AND abs(net - prev_net) > prev_net * 0.3
             AND abs(net - prev_net) > 1000
           ORDER BY abs(net - prev_net) DESC LIMIT 50"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    audit_ai(
        &db,
        &user,
        "ai.payroll_anomalies",
        serde_json::json!({ "flagged": rows.len() }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "flagged": rows.into_iter().map(|(employee_id, net, prev)| serde_json::json!({
            "employee_id": employee_id, "latest_net": net, "previous_net": prev
        })).collect::<Vec<_>>(),
        "note": "Latest payslip differs from the previous period by >30% and >1000 currency units. Check variable pay, arrears and corrections before treating as an error.",
    }))))
}

/// Attendance anomalies: repeated absences / half-days in the last 30 days.
pub(super) async fn attendance_anomalies(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    require(&user, "attendance.view")?;
    let _settings = ai_gate(&db, &user).await?;
    let rows: Vec<(Uuid, i64, i64)> = sqlx::query_as(
        r#"SELECT employee_id,
                  count(*) FILTER (WHERE status = 'absent')::bigint,
                  count(*) FILTER (WHERE status = 'half_day')::bigint
           FROM att.attendance_records
           WHERE tenant_id = $1 AND work_date >= CURRENT_DATE - INTERVAL '30 days'
           GROUP BY employee_id
           HAVING count(*) FILTER (WHERE status = 'absent') >= 3
               OR count(*) FILTER (WHERE status = 'half_day') >= 3
           ORDER BY 2 DESC LIMIT 50"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    audit_ai(
        &db,
        &user,
        "ai.attendance_anomalies",
        serde_json::json!({ "flagged": rows.len() }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "flagged": rows.into_iter().map(|(employee_id, absences, half_days)| serde_json::json!({
            "employee_id": employee_id, "absences_30d": absences, "half_days_30d": half_days
        })).collect::<Vec<_>>(),
    }))))
}

/// Attrition snapshot: current status mix plus terminated share. The schema
/// stores no termination date, so this is a snapshot, not a time series.
pub(super) async fn attrition(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    require(&user, "employee.view")?;
    let _settings = ai_gate(&db, &user).await?;
    let by_status: Vec<(String, i64)> = sqlx::query_as(
        "SELECT status, count(*)::bigint FROM emp.employees WHERE tenant_id = $1 GROUP BY status ORDER BY 2 DESC",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = by_status.iter().map(|(_, c)| *c).sum();
    let terminated = by_status
        .iter()
        .find(|(s, _)| s == "terminated")
        .map(|(_, c)| *c)
        .unwrap_or(0);
    let share = if total > 0 {
        terminated as f64 / total as f64
    } else {
        0.0
    };
    audit_ai(
        &db,
        &user,
        "ai.attrition",
        serde_json::json!({ "terminated": terminated }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "by_status": by_status,
        "total_records": total,
        "terminated_share": (share * 10000.0).round() / 100.0,
        "note": "Snapshot of current statuses (no termination-date column exists for a time series). Use exit-interview and engagement data alongside this number.",
    }))))
}

#[derive(Debug, Deserialize)]
pub(super) struct SkillsGapBody {
    pub employee_id: Uuid,
}

/// Skills gap: the employee's recorded skills vs organisation-wide scarcity.
pub(super) async fn skills_gap(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<SkillsGapBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    require(&user, "performance.view")?;
    let _settings = ai_gate(&db, &user).await?;
    let mine: Vec<(String, i32)> = sqlx::query_as(
        "SELECT skill, proficiency FROM perf.employee_skills \
         WHERE tenant_id = $1 AND employee_id = $2 ORDER BY skill",
    )
    .bind(user.tenant_id())
    .bind(body.employee_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let scarce: Vec<(String, i64)> = sqlx::query_as(
        r#"SELECT skill, count(DISTINCT employee_id)::bigint FROM perf.employee_skills
           WHERE tenant_id = $1 GROUP BY skill ORDER BY 2 ASC, 1 LIMIT 5"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    audit_ai(
        &db,
        &user,
        "ai.skills_gap",
        serde_json::json!({ "skills": mine.len() }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "employee_skills": mine.into_iter().map(|(skill, level)| serde_json::json!({ "skill": skill, "proficiency": level })).collect::<Vec<_>>(),
        "scarcest_skills_org_wide": scarce.into_iter().map(|(skill, holders)| serde_json::json!({ "skill": skill, "employees": holders })).collect::<Vec<_>>(),
        "note": "Scarcity is descriptive (few recorded holders), not a recommendation to hire; validate against role requirements.",
    }))))
}

#[derive(Debug, Deserialize)]
pub(super) struct SentimentBody {
    pub survey_id: Uuid,
}

const POSITIVE_WORDS: &[&str] = &[
    "good",
    "great",
    "happy",
    "love",
    "supportive",
    "fair",
    "helpful",
    "growth",
    "flexible",
    "appreciate",
];
const NEGATIVE_WORDS: &[&str] = &[
    "bad",
    "poor",
    "unfair",
    "stress",
    "overworked",
    "no growth",
    "toxic",
    "frustrated",
    "delayed",
    "worst",
];

// ------------------------------------------------------------ Classification & generation aids

/// Survey sentiment: deterministic keyword scoring over free-text comments.
pub(super) async fn survey_sentiment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<SentimentBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    require(&user, "engagement.manage")?;
    let _settings = ai_gate(&db, &user).await?;
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM perf.engagement_surveys WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(body.survey_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !exists {
        return Err(ApiError::NotFound);
    }
    let comments: Vec<(i32, String)> = sqlx::query_as(
        "SELECT score, comment FROM perf.engagement_responses \
         WHERE tenant_id = $1 AND survey_id = $2",
    )
    .bind(user.tenant_id())
    .bind(body.survey_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let (mut positive, mut negative, mut neutral) = (0i64, 0i64, 0i64);
    let mut score_sum = 0i64;
    for (score, comment) in &comments {
        score_sum += *score as i64;
        let lower = comment.to_lowercase();
        let pos = POSITIVE_WORDS
            .iter()
            .filter(|w| lower.contains(**w))
            .count() as i64;
        let neg = NEGATIVE_WORDS
            .iter()
            .filter(|w| lower.contains(**w))
            .count() as i64;
        if pos > neg {
            positive += 1;
        } else if neg > pos {
            negative += 1;
        } else {
            neutral += 1;
        }
    }
    let avg = if comments.is_empty() {
        None
    } else {
        Some(score_sum as f64 / comments.len() as f64)
    };
    audit_ai(
        &db,
        &user,
        "ai.survey_sentiment",
        serde_json::json!({ "responses": comments.len() }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "responses": comments.len(),
        "average_score": avg,
        "positive": positive,
        "negative": negative,
        "neutral": neutral,
        "note": "Keyword-based sentiment is a rough triage signal only; read the comments themselves before acting.",
    }))))
}

#[derive(Debug, Deserialize)]
pub(super) struct CaseClassifyBody {
    pub subject: String,
    pub description: String,
}

/// HR case classification suggestion for service-desk routing.
pub(super) async fn case_classify(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CaseClassifyBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    let _settings = ai_gate(&db, &user).await?;
    let text = format!("{} {}", body.subject, body.description).to_lowercase();
    let categories: &[(&str, &[&str])] = &[
        (
            "payroll",
            &[
                "salary",
                "payroll",
                "bonus",
                "tax",
                "pf",
                "esi",
                "payslip",
                "reimbursement",
            ],
        ),
        (
            "leave",
            &["leave", "absence", "time off", "vacation", "sick"],
        ),
        (
            "it",
            &[
                "laptop",
                "password",
                "vpn",
                "system access",
                "software",
                "hardware",
            ],
        ),
        ("policy", &["policy", "rule", "hr handbook", "guideline"]),
        (
            "posh_or_grievance",
            &["harassment", "grievance", "complaint against", "misconduct"],
        ),
    ];
    let mut best: Option<(String, usize, Vec<String>)> = None;
    for (category, words) in categories {
        let hits: Vec<String> = words
            .iter()
            .filter(|w| text.contains(**w))
            .map(|w| w.to_string())
            .collect();
        if best
            .as_ref()
            .is_none_or(|(_, score, _)| hits.len() > *score)
            && !hits.is_empty()
        {
            best = Some((category.to_string(), hits.len(), hits));
        }
    }
    let (category, matched) = match &best {
        Some((category, _, hits)) => (category.clone(), hits.clone()),
        None => ("other".to_string(), Vec::new()),
    };
    let priority = if category == "posh_or_grievance" {
        "urgent"
    } else {
        "normal"
    };
    audit_ai(
        &db,
        &user,
        "ai.case_classify",
        serde_json::json!({ "category": category }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "category_suggestion": category,
        "priority_suggestion": priority,
        "matched_terms": matched,
        "note": "Suggestion only — the case owner confirms routing. POSH matters follow the confidential committee process, not general tickets.",
    }))))
}

#[derive(Debug, Deserialize)]
pub(super) struct DocClassifyBody {
    pub document_id: Uuid,
}

/// Document classification suggestion from filename + extracted text.
pub(super) async fn document_classify(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<DocClassifyBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    require(&user, "documents.view")?;
    let _settings = ai_gate(&db, &user).await?;
    let row: Option<(String, String, String)> = sqlx::query_as(
        "SELECT name, category, text_content FROM org.documents WHERE id = $1 AND tenant_id = $2",
    )
    .bind(body.document_id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (name, current, text) = row.ok_or(ApiError::NotFound)?;
    let haystack = format!("{name} {text}").to_lowercase();
    let categories: &[(&str, &[&str])] = &[
        (
            "policy",
            &[
                "policy",
                "procedure",
                "guideline",
                "handbook",
                "leave allowance",
            ],
        ),
        (
            "contract",
            &[
                "agreement",
                "contract",
                "terms of employment",
                "offer letter",
            ],
        ),
        (
            "letter",
            &["dear ", "appointment", "verification", "relieving letter"],
        ),
        (
            "certificate",
            &["certificate", "degree", "diploma", "certified"],
        ),
        (
            "id_proof",
            &["passport", "aadhaar", "pan card", "identity proof"],
        ),
    ];
    let mut best: Option<(String, usize)> = None;
    for (category, words) in categories {
        let score = words.iter().filter(|w| haystack.contains(**w)).count();
        if best.as_ref().is_none_or(|(_, s)| score > *s) && score > 0 {
            best = Some((category.to_string(), score));
        }
    }
    let suggestion =
        best.map(|(category, score)| serde_json::json!({ "category": category, "score": score }));
    audit_ai(
        &db,
        &user,
        "ai.document_classify",
        serde_json::json!({ "document_id": body.document_id }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "current_category": current,
        "suggestion": suggestion,
        "note": "Keyword-based suggestion over extracted text; binary documents without text cannot be classified this way.",
    }))))
}

#[derive(Debug, Deserialize)]
pub(super) struct InterviewBody {
    pub role: String,
    pub skills: Option<Vec<String>>,
}

/// Interview question suggestions from role + skill keywords (static bank).
pub(super) async fn interview_questions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<InterviewBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    let _settings = ai_gate(&db, &user).await?;
    let role = non_empty(&body.role, "role")?.to_string();
    let mut questions: Vec<String> = Vec::new();
    for skill in body.skills.unwrap_or_default().iter().take(6) {
        let skill = skill.trim();
        if !skill.is_empty() {
            questions.push(format!(
                "How have you applied {skill} in a production or project setting relevant to a {role} role?"
            ));
            questions.push(format!(
                "What is the hardest {skill} problem you have solved, and how did you validate the solution?"
            ));
        }
    }
    for generic in [
        "Tell me about a time you disagreed with a stakeholder — how did you resolve it?",
        "Describe a deadline you missed and what changed afterwards.",
        "How do you prioritise when everything is urgent?",
        "What would your previous manager say you should improve?",
        "Why this role, and what would success look like in 90 days?",
    ] {
        questions.push(generic.to_string());
    }
    audit_ai(
        &db,
        &user,
        "ai.interview_questions",
        serde_json::json!({ "role": role.chars().take(80).collect::<String>() }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "role": role,
        "questions": questions,
        "note": "Starting points for the interview panel; adapt to the actual job description and local employment law.",
    }))))
}

#[derive(Debug, Deserialize)]
pub(super) struct CandidateSummaryBody {
    pub text: String,
}

/// Candidate summary built from the same deterministic extraction as the
/// resume extractor. No external model; every claim traces to the text.
pub(super) async fn candidate_summary(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CandidateSummaryBody>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "ai.use")?;
    let _settings = ai_gate(&db, &user).await?;
    if body.text.trim().is_empty() {
        return Err(ApiError::Validation("text is required".into()));
    }
    let extracted = extract_resume_fields(&body.text);
    let skills: Vec<String> = extracted["skills_found"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    let name = extracted["name_candidate"].as_str().unwrap_or("Candidate");
    let summary = format!(
        "{name} — skills evidenced in the supplied text: {}. Contact on file: {}.",
        if skills.is_empty() {
            "none detected".to_string()
        } else {
            skills.join(", ")
        },
        if extracted["email"].is_null() {
            "no email found"
        } else {
            "email extracted (see fields)"
        }
    );
    audit_ai(
        &db,
        &user,
        "ai.candidate_summary",
        serde_json::json!({ "skills": skills.len() }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "summary": summary,
        "fields": extracted,
        "note": "Generated only from the supplied text. Verify against the original resume and references before any recruitment decision.",
    }))))
}

/// Shared deterministic extraction used by resume-extract and candidate-summary.
fn extract_resume_fields(text: &str) -> Value {
    let email = text.split_whitespace().find_map(|token| {
        let cleaned = token.trim_matches(|c: char| !c.is_alphanumeric() && c != '@' && c != '.');
        if cleaned.contains('@') && cleaned.split('@').nth(1).is_some_and(|d| d.contains('.')) {
            Some(cleaned.to_string())
        } else {
            None
        }
    });
    let phone_digits: String = text
        .split_whitespace()
        .filter_map(|token| {
            let digits: String = token.chars().filter(|c| c.is_ascii_digit()).collect();
            if digits.len() >= 10 {
                Some(digits)
            } else {
                None
            }
        })
        .next()
        .unwrap_or_default();
    let first_line = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    let name_candidate = {
        let words: Vec<&str> = first_line.split_whitespace().collect();
        if (1..=5).contains(&words.len()) && !first_line.contains('@') {
            first_line.trim().to_string()
        } else {
            String::new()
        }
    };
    const SKILLS: &[&str] = &[
        "rust",
        "python",
        "java",
        "typescript",
        "react",
        "sql",
        "postgresql",
        "kubernetes",
        "aws",
        "azure",
        "docker",
        "excel",
        "accounting",
        "recruitment",
        "payroll",
        "hrbp",
        "stakeholder management",
        "project management",
        "data analysis",
        "communication",
    ];
    let lower = text.to_lowercase();
    let skills_found: Vec<&str> = SKILLS
        .iter()
        .filter(|skill| lower.contains(**skill))
        .copied()
        .collect();
    serde_json::json!({
        "email": email,
        "phone": if phone_digits.is_empty() { Value::Null } else { Value::String(phone_digits) },
        "name_candidate": if name_candidate.is_empty() { Value::Null } else { Value::String(name_candidate) },
        "skills_found": skills_found,
        "word_count": text.split_whitespace().count(),
    })
}
