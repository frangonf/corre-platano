//! Coach planner proposals: validation and preview persistence.
//!
//! Tool execution only validates and stores a preview. Only the owner-facing
//! acceptance command applies changes, through the same planner batch domain
//! service the UI uses.

use chrono::{NaiveDate, NaiveTime};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    contract::MAX_PROPOSAL_CHANGES,
    records::{NewProposalChange, ProposalChangeOperation},
};
use crate::planner::{NewPlan, WorkoutBlockInput};

/// Structural planner bounds, mirrored in the advertised tool schema so the
/// model can compose a valid proposal without trial and error.
const MAX_PLAN_BLOCKS: usize = 31;
const MAX_BLOCK_REPEATS: u32 = 50;
const MAX_CHANGE_REASON_CHARS: usize = 2_000;
const MAX_PLAN_ID_CHARS: usize = 128;
/// Cap on the number of problems repeated back to the model in one failure.
const MAX_REPORTED_PROBLEMS: usize = 20;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProposeChangesArgs {
    pub rationale: String,
    pub base_calendar_revision: i64,
    pub changes: Vec<ProposedChangeArgs>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProposedChangeArgs {
    pub operation: String,
    #[serde(default)]
    pub plan_id: Option<String>,
    #[serde(default)]
    pub expected_row_revision: Option<i64>,
    #[serde(default)]
    pub reason: String,
    #[serde(default)]
    pub plan: Option<NewPlan>,
    #[serde(default)]
    pub local_date: Option<String>,
    #[serde(default)]
    pub local_time: Option<String>,
}

#[derive(Debug)]
pub struct ValidatedChange {
    pub operation: ProposalChangeOperation,
    pub plan_id: Option<String>,
    pub expected_row_revision: Option<i64>,
    pub before_json: Option<String>,
    pub after_json: Option<String>,
    pub reason: String,
}

fn step_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "role": {
                "type": "string",
                "enum": ["warmup", "work", "recovery", "cooldown"],
                "description": "Step role in the session."
            },
            "targetKind": {
                "type": "string",
                "enum": ["duration", "distance"],
                "description": "duration targets are seconds; distance targets are metres."
            },
            "targetValue": {
                "type": "number",
                "exclusiveMinimum": 0,
                "description": "Seconds when targetKind is duration, metres when targetKind is distance."
            },
            "intensityKind": {
                "type": "string",
                "enum": ["pace", "heartRate", "heartRateZone"],
                "description": "Optional intensity source: pace is seconds per kilometre, heartRate is bpm, heartRateZone is a zone number."
            },
            "intensityLow": {
                "type": "number",
                "description": "Optional low bound for the intensity kind; requires intensityKind."
            },
            "intensityHigh": {
                "type": "number",
                "description": "Optional high bound; must be greater than or equal to intensityLow."
            }
        },
        "required": ["role", "targetKind", "targetValue"]
    })
}

fn block_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "repeatCount": {
                "type": "integer",
                "minimum": 2,
                "maximum": MAX_BLOCK_REPEATS,
                "description": "Optional repeat count from 2 to 50; omit to run the steps once."
            },
            "steps": {
                "type": "array",
                "minItems": 1,
                "description": "Ordered steps executed in the block.",
                "items": step_schema()
            }
        },
        "required": ["steps"]
    })
}

/// JSON schema for one planned session. This is the shape serde expects for
/// `NewPlan`, including field casing, enums, and units.
pub fn plan_schema() -> Value {
    json!({
        "type": "object",
        "description": "The full planned session. Required for create and update operations, and omitted for move and delete.",
        "properties": {
            "localDate": {
                "type": "string",
                "description": "Session date as YYYY-MM-DD. Must be today or later."
            },
            "localTime": {
                "type": "string",
                "description": "Optional local start time as HH:MM."
            },
            "sport": {
                "type": "string",
                "maxLength": 60,
                "description": "Sport label, for example running, walking, or cycling."
            },
            "title": {
                "type": "string",
                "description": "Optional short session title."
            },
            "notes": {
                "type": "string",
                "description": "Optional session notes."
            },
            "targetRpe": {
                "type": "integer",
                "minimum": 0,
                "maximum": 10,
                "description": "Optional target RPE from 0 to 10."
            },
            "blocks": {
                "type": "array",
                "minItems": 1,
                "maxItems": MAX_PLAN_BLOCKS,
                "description": "One or more workout blocks executed in order. A block with repeatCount runs its steps repeatCount times.",
                "items": block_schema()
            }
        },
        "required": ["localDate", "sport", "blocks"]
    })
}

fn change_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "operation": {
                "type": "string",
                "enum": ["create", "update", "move", "delete"],
                "description": "create needs plan; update needs planId, expectedRowRevision, and plan; move needs planId, expectedRowRevision, and localDate; delete needs planId and expectedRowRevision."
            },
            "planId": {
                "type": "string",
                "maxLength": MAX_PLAN_ID_CHARS,
                "description": "Existing plan id copied from get_goals_and_schedule. Required for update, move, and delete; must be omitted for create."
            },
            "expectedRowRevision": {
                "type": "integer",
                "minimum": 1,
                "description": "The plan's current rowRevision copied from get_goals_and_schedule. Required for update, move, and delete; must be omitted for create."
            },
            "reason": {
                "type": "string",
                "minLength": 1,
                "maxLength": MAX_CHANGE_REASON_CHARS,
                "description": "Short owner-facing reason for this change."
            },
            "plan": plan_schema(),
            "localDate": {
                "type": "string",
                "description": "New YYYY-MM-DD date for move. Must be today or later. Required for move; must be omitted otherwise."
            },
            "localTime": {
                "type": "string",
                "description": "Optional new HH:MM time for move."
            }
        },
        "required": ["operation", "reason"]
    })
}

pub fn proposal_tool_schema() -> Value {
    json!({
        "type": "object",
        "description": "Preview planner changes without applying them. Read get_goals_and_schedule first: pass its calendarRevision as baseCalendarRevision, and copy each existing plan's rowRevision to expectedRowRevision before updating, moving, or deleting it.",
        "properties": {
            "rationale": {
                "type": "string",
                "minLength": 1,
                "description": "Owner-facing explanation of why this set of changes is proposed."
            },
            "baseCalendarRevision": {
                "type": "integer",
                "minimum": 0,
                "description": "The calendarRevision returned by the most recent get_goals_and_schedule call. A stale value rejects the whole proposal."
            },
            "changes": {
                "type": "array",
                "minItems": 1,
                "maxItems": MAX_PROPOSAL_CHANGES,
                "description": "One or more create/update/move/delete changes applied together on acceptance.",
                "items": change_schema()
            }
        },
        "required": ["rationale", "baseCalendarRevision", "changes"]
    })
}

pub fn parse_local_date(value: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map_err(|_| "date must be a real YYYY-MM-DD calendar date".to_owned())
}

pub fn parse_local_time(value: &str) -> Result<NaiveTime, String> {
    NaiveTime::parse_from_str(value, "%H:%M").map_err(|_| "local time must be HH:MM".to_owned())
}

/// Structural validation of one proposed change.
///
/// Collects every problem at once so one failed tool call can teach the model
/// all of its mistakes instead of one per round trip. Database-dependent
/// checks (existence, status, links, revisions) happen in the runtime.
pub fn validate_change(
    change: &ProposedChangeArgs,
    today: &str,
) -> Result<ValidatedChange, Vec<String>> {
    let mut problems: Vec<String> = Vec::new();
    let reason = change.reason.trim();
    if reason.is_empty() {
        problems.push("reason is required".to_owned());
    } else if reason.chars().count() > MAX_CHANGE_REASON_CHARS {
        problems.push(format!(
            "reason must be at most {MAX_CHANGE_REASON_CHARS} characters"
        ));
    }
    if change
        .plan_id
        .as_deref()
        .is_some_and(|plan_id| plan_id.trim().chars().count() > MAX_PLAN_ID_CHARS)
    {
        problems.push(format!(
            "planId must be at most {MAX_PLAN_ID_CHARS} characters"
        ));
    }

    let operation = match change.operation.as_str() {
        "create" => Some(ProposalChangeOperation::Create),
        "update" => Some(ProposalChangeOperation::Update),
        "move" => Some(ProposalChangeOperation::Move),
        "delete" => Some(ProposalChangeOperation::Delete),
        other => {
            problems.push(format!(
                "operation must be one of create, update, move, delete (got {other:?})"
            ));
            None
        }
    };

    let mut validated = None;
    match operation {
        Some(ProposalChangeOperation::Create) => {
            let mut errors = Vec::new();
            if change.plan_id.is_some() {
                errors.push("create must not include planId".to_owned());
            }
            if change.expected_row_revision.is_some() {
                errors.push("create must not include expectedRowRevision".to_owned());
            }
            if change.local_date.is_some() || change.local_time.is_some() {
                errors.push(
                    "create must not include localDate or localTime; put them inside plan"
                        .to_owned(),
                );
            }
            match change.plan.as_ref() {
                Some(plan) => {
                    validate_plan(plan, today, &mut errors);
                    if errors.is_empty() {
                        validated = Some(ValidatedChange {
                            operation: ProposalChangeOperation::Create,
                            plan_id: None,
                            expected_row_revision: None,
                            before_json: None,
                            after_json: serde_json::to_string(plan).ok(),
                            reason: reason.to_owned(),
                        });
                    }
                }
                None => errors.push("create requires plan".to_owned()),
            }
            problems.append(&mut errors);
        }
        Some(ProposalChangeOperation::Update) => {
            let mut errors = Vec::new();
            let plan_id = required_plan_id(change, &mut errors);
            let revision = required_revision(change, &mut errors);
            match change.plan.as_ref() {
                Some(plan) => {
                    validate_plan(plan, today, &mut errors);
                    if errors.is_empty() {
                        validated = Some(ValidatedChange {
                            operation: ProposalChangeOperation::Update,
                            plan_id,
                            expected_row_revision: revision,
                            before_json: None,
                            after_json: serde_json::to_string(plan).ok(),
                            reason: reason.to_owned(),
                        });
                    }
                }
                None => errors.push("update requires plan".to_owned()),
            }
            problems.append(&mut errors);
        }
        Some(ProposalChangeOperation::Move) => {
            let mut errors = Vec::new();
            let plan_id = required_plan_id(change, &mut errors);
            let revision = required_revision(change, &mut errors);
            let local_date = match change.local_date.as_deref() {
                Some(value) => match parse_local_date(value) {
                    Ok(date) => {
                        if date.to_string().as_str() < today {
                            errors.push("plan changes may only target today or later".to_owned());
                        }
                        Some(value.to_owned())
                    }
                    Err(error) => {
                        errors.push(format!("localDate is invalid: {error}"));
                        None
                    }
                },
                None => {
                    errors.push("move requires localDate".to_owned());
                    None
                }
            };
            if change.plan.is_some() {
                errors.push("move must not include plan".to_owned());
            }
            if let Some(local_time) = change.local_time.as_deref()
                && let Err(error) = parse_local_time(local_time)
            {
                errors.push(format!("localTime is invalid: {error}"));
            }
            if errors.is_empty() {
                validated = Some(ValidatedChange {
                    operation: ProposalChangeOperation::Move,
                    plan_id,
                    expected_row_revision: revision,
                    before_json: None,
                    after_json: serde_json::to_string(&json!({
                        "localDate": local_date,
                        "localTime": change.local_time,
                    }))
                    .ok(),
                    reason: reason.to_owned(),
                });
            }
            problems.append(&mut errors);
        }
        Some(ProposalChangeOperation::Delete) => {
            let mut errors = Vec::new();
            let plan_id = required_plan_id(change, &mut errors);
            let revision = required_revision(change, &mut errors);
            if change.plan.is_some() {
                errors.push("delete must not include plan".to_owned());
            }
            if change.local_date.is_some() || change.local_time.is_some() {
                errors.push("delete must not include localDate or localTime".to_owned());
            }
            if errors.is_empty() {
                validated = Some(ValidatedChange {
                    operation: ProposalChangeOperation::Delete,
                    plan_id,
                    expected_row_revision: revision,
                    before_json: None,
                    after_json: None,
                    reason: reason.to_owned(),
                });
            }
            problems.append(&mut errors);
        }
        None => {}
    }

    if problems.is_empty() {
        validated.ok_or_else(|| vec!["the change could not be validated".to_owned()])
    } else {
        Err(problems)
    }
}

fn required_plan_id(change: &ProposedChangeArgs, errors: &mut Vec<String>) -> Option<String> {
    match change
        .plan_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(value) => Some(value.to_owned()),
        None => {
            errors.push("this operation requires planId from get_goals_and_schedule".to_owned());
            None
        }
    }
}

fn required_revision(change: &ProposedChangeArgs, errors: &mut Vec<String>) -> Option<i64> {
    match change.expected_row_revision.filter(|value| *value > 0) {
        Some(value) => Some(value),
        None => {
            errors.push(
                "this operation requires expectedRowRevision from get_goals_and_schedule"
                    .to_owned(),
            );
            None
        }
    }
}

fn validate_plan(plan: &NewPlan, today: &str, errors: &mut Vec<String>) {
    match parse_local_date(&plan.local_date) {
        Ok(date) => {
            if date.to_string().as_str() < today {
                errors.push("plan.localDate may only be today or later".to_owned());
            }
        }
        Err(error) => errors.push(format!("plan.localDate is invalid: {error}")),
    }
    if plan.sport.trim().is_empty() {
        errors.push("plan.sport is required".to_owned());
    } else if plan.sport.chars().count() > 60 {
        errors.push("plan.sport must be at most 60 characters".to_owned());
    }
    if let Some(local_time) = plan.local_time.as_deref()
        && let Err(error) = parse_local_time(local_time)
    {
        errors.push(format!("plan.localTime is invalid: {error}"));
    }
    if plan
        .target_rpe
        .is_some_and(|value| !(0..=10).contains(&value))
    {
        errors.push("plan.targetRpe must be from 0 to 10".to_owned());
    }
    if plan.blocks.is_empty() {
        errors.push("plan.blocks requires at least one block".to_owned());
    } else if plan.blocks.len() > MAX_PLAN_BLOCKS {
        errors.push(format!(
            "plan.blocks allows at most {MAX_PLAN_BLOCKS} blocks"
        ));
    }
    for (index, block) in plan.blocks.iter().enumerate() {
        validate_block(block, index, errors);
    }
}

fn validate_block(block: &WorkoutBlockInput, index: usize, errors: &mut Vec<String>) {
    if block.steps.is_empty() {
        errors.push(format!(
            "plan.blocks[{index}].steps requires at least one step"
        ));
    }
    if let Some(repeat_count) = block.repeat_count
        && !(2..=MAX_BLOCK_REPEATS).contains(&repeat_count)
    {
        errors.push(format!(
            "plan.blocks[{index}].repeatCount must be from 2 to {MAX_BLOCK_REPEATS}"
        ));
    }
    for (step_index, step) in block.steps.iter().enumerate() {
        let path = format!("plan.blocks[{index}].steps[{step_index}]");
        if !(step.target_value.is_finite() && step.target_value > 0.0) {
            errors.push(format!("{path}.targetValue must be a positive number"));
        }
        let low = step.intensity_low;
        let high = step.intensity_high;
        if step.intensity_kind.is_none() && (low.is_some() || high.is_some()) {
            errors.push(format!(
                "{path}.intensityLow/intensityHigh require intensityKind"
            ));
        }
        if let (Some(low), Some(high)) = (low, high) {
            if !(low.is_finite() && high.is_finite()) || high < low {
                errors.push(format!(
                    "{path}: intensity high must be finite and greater than or equal to intensityLow"
                ));
            }
        } else if low.or(high).is_some_and(|value| !value.is_finite()) {
            errors.push(format!("{path}: intensity value must be finite"));
        }
    }
}

/// Bounded, single-string summary of every collected problem.
pub fn summarize_problems(problems: &[String]) -> String {
    let mut summary = problems
        .iter()
        .take(MAX_REPORTED_PROBLEMS)
        .cloned()
        .collect::<Vec<_>>()
        .join("; ");
    if problems.len() > MAX_REPORTED_PROBLEMS {
        summary.push_str(&format!(
            "; and {} more problems",
            problems.len() - MAX_REPORTED_PROBLEMS
        ));
    }
    summary
}

/// Converts validated changes into persistence records.
pub fn to_new_changes(changes: Vec<ValidatedChange>) -> Vec<NewProposalChange> {
    changes
        .into_iter()
        .map(|change| NewProposalChange {
            operation: change.operation,
            plan_id: change.plan_id,
            expected_row_revision: change.expected_row_revision,
            before_json: change.before_json,
            after_json: change.after_json,
            reason: change.reason,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::planner::{StepRole, StepTargetKind, WorkoutStepInput};

    fn simple_plan(local_date: &str) -> NewPlan {
        NewPlan {
            local_date: local_date.to_owned(),
            local_time: None,
            sport: "running".to_owned(),
            title: Some("Easy".to_owned()),
            notes: None,
            target_rpe: Some(3),
            blocks: vec![WorkoutBlockInput {
                repeat_count: None,
                steps: vec![WorkoutStepInput {
                    role: StepRole::Work,
                    target_kind: StepTargetKind::Duration,
                    target_value: 1_800.0,
                    intensity_kind: None,
                    intensity_low: None,
                    intensity_high: None,
                }],
            }],
        }
    }

    #[test]
    fn create_requires_a_plan_and_a_future_date() {
        let today = "2026-09-18";
        let change = ProposedChangeArgs {
            operation: "create".to_owned(),
            plan_id: None,
            expected_row_revision: None,
            reason: "Add recovery".to_owned(),
            plan: Some(simple_plan("2026-09-19")),
            local_date: None,
            local_time: None,
        };
        let validated = validate_change(&change, today).unwrap();
        assert_eq!(validated.operation, ProposalChangeOperation::Create);
        assert!(validated.after_json.unwrap().contains("2026-09-19"));

        let past = ProposedChangeArgs {
            plan: Some(simple_plan("2026-09-01")),
            ..change
        };
        assert!(validate_change(&past, today).is_err());
    }

    #[test]
    fn update_move_delete_require_identity_and_revision() {
        let today = "2026-09-18";
        let missing = ProposedChangeArgs {
            operation: "delete".to_owned(),
            plan_id: None,
            expected_row_revision: None,
            reason: "Remove".to_owned(),
            plan: None,
            local_date: None,
            local_time: None,
        };
        assert!(validate_change(&missing, today).is_err());

        let move_change = ProposedChangeArgs {
            operation: "move".to_owned(),
            plan_id: Some("plan-1".to_owned()),
            expected_row_revision: Some(3),
            reason: "Move to Sunday".to_owned(),
            plan: None,
            local_date: Some("2026-09-20".to_owned()),
            local_time: Some("07:30".to_owned()),
        };
        let validated = validate_change(&move_change, today).unwrap();
        assert_eq!(validated.plan_id.as_deref(), Some("plan-1"));
        assert_eq!(validated.expected_row_revision, Some(3));
        assert!(validated.after_json.unwrap().contains("07:30"));
    }

    #[test]
    fn blocks_are_validated_structurally() {
        let today = "2026-09-18";
        let mut plan = simple_plan("2026-09-19");
        plan.blocks[0].repeat_count = Some(1);
        let change = ProposedChangeArgs {
            operation: "create".to_owned(),
            plan_id: None,
            expected_row_revision: None,
            reason: "Bad repeat".to_owned(),
            plan: Some(plan),
            local_date: None,
            local_time: None,
        };
        assert!(validate_change(&change, today).is_err());
    }

    #[test]
    fn reasons_are_required() {
        let change = ProposedChangeArgs {
            operation: "delete".to_owned(),
            plan_id: Some("plan-1".to_owned()),
            expected_row_revision: Some(1),
            reason: "   ".to_owned(),
            plan: None,
            local_date: None,
            local_time: None,
        };
        assert!(validate_change(&change, "2026-09-18").is_err());
    }

    #[test]
    fn validation_collects_every_problem_for_one_change() {
        let change = ProposedChangeArgs {
            operation: "create".to_owned(),
            plan_id: Some("should-not-be-here".to_owned()),
            expected_row_revision: Some(0),
            reason: "   ".to_owned(),
            plan: Some(NewPlan {
                local_date: "2020-01-01".to_owned(),
                local_time: Some("25:00".to_owned()),
                sport: "   ".to_owned(),
                title: None,
                notes: None,
                target_rpe: Some(11),
                blocks: vec![WorkoutBlockInput {
                    repeat_count: Some(1),
                    steps: vec![WorkoutStepInput {
                        role: StepRole::Work,
                        target_kind: StepTargetKind::Duration,
                        target_value: 0.0,
                        intensity_kind: None,
                        intensity_low: Some(120.0),
                        intensity_high: Some(100.0),
                    }],
                }],
            }),
            local_date: None,
            local_time: None,
        };
        let errors = validate_change(&change, "2026-09-18").unwrap_err();
        for expected in [
            "reason is required",
            "create must not include planId",
            "create must not include expectedRowRevision",
            "plan.localDate may only be today or later",
            "plan.localTime is invalid",
            "plan.sport is required",
            "plan.targetRpe must be from 0 to 10",
            "plan.blocks[0].repeatCount must be from 2 to 50",
            "plan.blocks[0].steps[0].targetValue must be a positive number",
            "plan.blocks[0].steps[0].intensityLow/intensityHigh require intensityKind",
        ] {
            assert!(
                errors.iter().any(|error| error.contains(expected)),
                "missing {expected:?} in {errors:?}"
            );
        }
        assert!(errors.len() >= 10, "expected many problems, got {errors:?}");
    }

    #[test]
    fn schema_advertises_the_full_plan_shape() {
        let schema = proposal_tool_schema();
        let changes = &schema["properties"]["changes"];
        assert_eq!(changes["maxItems"], json!(MAX_PROPOSAL_CHANGES));
        let change = &changes["items"];
        assert!(
            change["properties"]["operation"]["enum"]
                .to_string()
                .contains("delete")
        );
        let plan = &change["properties"]["plan"];
        assert_eq!(plan["required"], json!(["localDate", "sport", "blocks"]));
        let block = &plan["properties"]["blocks"]["items"];
        assert_eq!(block["required"], json!(["steps"]));
        let step = &block["properties"]["steps"]["items"];
        assert_eq!(
            step["required"],
            json!(["role", "targetKind", "targetValue"])
        );
        assert_eq!(
            step["properties"]["role"]["enum"],
            json!(["warmup", "work", "recovery", "cooldown"])
        );
        assert_eq!(
            step["properties"]["targetKind"]["enum"],
            json!(["duration", "distance"])
        );
        assert_eq!(
            step["properties"]["intensityKind"]["enum"],
            json!(["pace", "heartRate", "heartRateZone"])
        );
        assert!(
            step["properties"]["targetValue"]["description"]
                .as_str()
                .is_some_and(|text| text.contains("metres"))
        );
    }

    #[test]
    fn problem_summaries_are_bounded() {
        let problems: Vec<String> = (0..30).map(|index| format!("problem {index}")).collect();
        let summary = summarize_problems(&problems);
        assert!(summary.contains("problem 0"));
        assert!(summary.contains("problem 19"));
        assert!(!summary.contains("problem 20"));
        assert!(summary.ends_with("and 10 more problems"));
    }
}
