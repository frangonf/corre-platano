mod reconcile;
mod weeks;
use chrono::{NaiveDate, NaiveTime};
pub use reconcile::ReconcileWorkout;
use rusqlite::{OptionalExtension as _, params};
use serde::{Deserialize, Serialize};
pub use weeks::WeekVolume;

use crate::{
    coach::{ConsentCategory, ConsentSnapshot, context::union_categories},
    storage::{LibraryStorage, StorageError, bump_dataset_revision, now_utc},
};

pub const PLAN_COMPARISON_METHOD_VERSION: &str = "plan-whole-activity/v1";
pub const PLAN_COMPARISON_DEFINITION: &str = "Sums linked whole-activity recorded or manual duration and distance; unknown values remain missing and step-to-lap mapping is not inferred.";

type LinkedPlanRow = (
    String,
    String,
    Option<String>,
    String,
    Option<String>,
    Option<String>,
    Option<i64>,
);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PlanStatus {
    Planned,
    Completed,
    Skipped,
    Cancelled,
}

impl PlanStatus {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Planned => "planned",
            Self::Completed => "completed",
            Self::Skipped => "skipped",
            Self::Cancelled => "cancelled",
        }
    }

    fn parse(value: &str) -> Result<Self, StorageError> {
        match value {
            "planned" => Ok(Self::Planned),
            "completed" => Ok(Self::Completed),
            "skipped" => Ok(Self::Skipped),
            "cancelled" => Ok(Self::Cancelled),
            _ => Err(StorageError::new("unknown plan status")),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StepRole {
    Warmup,
    Work,
    Recovery,
    Cooldown,
}

impl StepRole {
    fn as_str(self) -> &'static str {
        match self {
            Self::Warmup => "warmup",
            Self::Work => "work",
            Self::Recovery => "recovery",
            Self::Cooldown => "cooldown",
        }
    }

    fn parse(value: &str) -> Result<Self, StorageError> {
        match value {
            "warmup" => Ok(Self::Warmup),
            "work" => Ok(Self::Work),
            "recovery" => Ok(Self::Recovery),
            "cooldown" => Ok(Self::Cooldown),
            _ => Err(StorageError::new("unknown workout step role")),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StepTargetKind {
    Duration,
    Distance,
}

impl StepTargetKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Duration => "duration",
            Self::Distance => "distance",
        }
    }

    fn parse(value: &str) -> Result<Self, StorageError> {
        match value {
            "duration" => Ok(Self::Duration),
            "distance" => Ok(Self::Distance),
            _ => Err(StorageError::new("unknown workout target kind")),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StepIntensityKind {
    Pace,
    HeartRate,
    HeartRateZone,
}

impl StepIntensityKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Pace => "pace",
            Self::HeartRate => "heartRate",
            Self::HeartRateZone => "heartRateZone",
        }
    }

    fn parse(value: &str) -> Result<Self, StorageError> {
        match value {
            "pace" => Ok(Self::Pace),
            "heartRate" => Ok(Self::HeartRate),
            "heartRateZone" => Ok(Self::HeartRateZone),
            _ => Err(StorageError::new("unknown workout intensity kind")),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkoutStepInput {
    pub role: StepRole,
    pub target_kind: StepTargetKind,
    pub target_value: f64,
    pub intensity_kind: Option<StepIntensityKind>,
    pub intensity_low: Option<f64>,
    pub intensity_high: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkoutBlockInput {
    pub repeat_count: Option<u32>,
    pub steps: Vec<WorkoutStepInput>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewPlan {
    pub local_date: String,
    pub local_time: Option<String>,
    pub sport: String,
    pub title: Option<String>,
    pub notes: Option<String>,
    pub target_rpe: Option<i64>,
    pub blocks: Vec<WorkoutBlockInput>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanUpdate {
    pub plan: NewPlan,
    pub status: PlanStatus,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewManualActivity {
    pub local_date: String,
    pub local_time: Option<String>,
    pub sport: String,
    pub duration_seconds: f64,
    pub distance_m: Option<f64>,
    pub session_rpe: Option<i64>,
    pub note: Option<String>,
    pub shoe_id: Option<String>,
    pub plan_id: Option<String>,
    pub expected_plan_revision: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualActivity {
    pub id: String,
    pub local_date: String,
    pub local_time: Option<String>,
    pub sport: String,
    pub duration_seconds: f64,
    pub distance_m: Option<f64>,
    pub session_rpe: Option<i64>,
    pub note: Option<String>,
    pub shoe_id: Option<String>,
    pub row_revision: i64,
    pub origin: String,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualActivityMutationResult {
    pub calendar_revision: i64,
    pub dataset_revision: i64,
    pub activity: ManualActivity,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewPlanTemplate {
    pub name: String,
    pub sport: String,
    pub title: Option<String>,
    pub notes: Option<String>,
    pub target_rpe: Option<i64>,
    pub blocks: Vec<WorkoutBlockInput>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkoutStep {
    pub id: String,
    pub role: StepRole,
    pub target_kind: StepTargetKind,
    pub target_value: f64,
    pub intensity_kind: Option<StepIntensityKind>,
    pub intensity_low: Option<f64>,
    pub intensity_high: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkoutBlock {
    pub id: String,
    pub repeat_count: Option<u32>,
    pub steps: Vec<WorkoutStep>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanActualSuggestion {
    pub activity_id: String,
    pub origin: String,
    pub local_date: String,
    pub sport: String,
    pub distance_m: Option<f64>,
    pub duration_seconds: Option<f64>,
    pub date_offset_days: i64,
    pub same_sport: bool,
    pub target_distance_delta_m: Option<f64>,
    pub target_duration_delta_seconds: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanActual {
    pub activity_id: String,
    pub local_date: String,
    pub sport: String,
    pub distance_m: Option<f64>,
    pub duration_seconds: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub id: String,
    pub local_date: String,
    pub local_time: Option<String>,
    pub sport: String,
    pub title: Option<String>,
    pub notes: Option<String>,
    pub target_rpe: Option<i64>,
    pub status: PlanStatus,
    pub row_revision: i64,
    pub target_duration_seconds: Option<f64>,
    pub target_distance_m: Option<f64>,
    pub blocks: Vec<WorkoutBlock>,
    pub actuals: Vec<PlanActual>,
    pub actual_duration_seconds: Option<f64>,
    pub actual_distance_m: Option<f64>,
    pub missing_duration_count: usize,
    pub missing_distance_count: usize,
    pub duration_delta_seconds: Option<f64>,
    pub distance_delta_m: Option<f64>,
    pub comparison_method_version: String,
    pub comparison_definition: String,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "operation", content = "input", rename_all = "camelCase")]
pub enum PlannerBatchChange {
    CreatePlan(NewPlan),
    #[serde(rename_all = "camelCase")]
    CopyPlan {
        source_plan_id: String,
        expected_row_revision: i64,
        local_date: String,
    },
    UpdatePlan {
        plan_id: String,
        input: PlanUpdate,
        expected_row_revision: i64,
    },
    MovePlan {
        plan_id: String,
        local_date: String,
        local_time: Option<String>,
        expected_row_revision: i64,
    },
    DeletePlan {
        plan_id: String,
        expected_row_revision: i64,
    },
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannerBatchResult {
    pub calendar_revision: i64,
    pub plans: Vec<Plan>,
    #[serde(default)]
    pub deleted_plan_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanMutationResult {
    pub calendar_revision: i64,
    pub plan: Plan,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanDeletionResult {
    pub calendar_revision: i64,
    pub plan_id: String,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanTemplate {
    pub id: String,
    pub name: String,
    pub sport: String,
    pub title: Option<String>,
    pub notes: Option<String>,
    pub target_rpe: Option<i64>,
    pub row_revision: i64,
    pub target_duration_seconds: Option<f64>,
    pub target_distance_m: Option<f64>,
    pub blocks: Vec<WorkoutBlock>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateMutationResult {
    pub calendar_revision: i64,
    pub template: PlanTemplate,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarActualActivity {
    pub activity_id: String,
    pub origin: String,
    pub local_date: String,
    pub local_time: Option<String>,
    pub sport: String,
    pub distance_m: Option<f64>,
    pub duration_seconds: Option<f64>,
    pub session_rpe: Option<i64>,
    pub note: Option<String>,
    pub linked_plan_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannerCalendar {
    pub weeks: std::collections::BTreeMap<String, WeekVolume>,
    pub calendar_revision: i64,
    pub plans: Vec<Plan>,
    pub templates: Vec<PlanTemplate>,
    pub manual_activities: Vec<ManualActivity>,
    pub actual_activities: Vec<CalendarActualActivity>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannerUndoResult {
    pub calendar_revision: i64,
    pub undone_idempotency_key: String,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachProposalApplication {
    pub proposal_id: String,
    pub calendar_revision: i64,
    pub plans: Vec<Plan>,
    pub deleted_plan_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachProposalUndoResult {
    pub proposal_id: String,
    pub calendar_revision: i64,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrainingPhase {
    pub start: String,
    pub end: String,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanningContextInput {
    pub phases: Option<Vec<TrainingPhase>>,
    /// Omission preserves rules for clients that only edit the free-text fields.
    pub unavailable_weekdays: Option<Vec<u8>>,
    pub availability: Vec<String>,
    pub key_dates: Vec<String>,
    pub preferences: Option<String>,
    pub constraints: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanningContext {
    pub phases: Vec<TrainingPhase>,
    pub unavailable_weekdays: Vec<u8>,
    pub availability: Vec<String>,
    pub key_dates: Vec<String>,
    pub preferences: Option<String>,
    pub constraints: Option<String>,
    pub row_revision: i64,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum PlannerInverse {
    DeletePlan {
        plan_id: String,
        expected_row_revision: i64,
    },
    DeletePlans {
        plans: Vec<(String, i64)>,
    },
    UnlinkActual {
        plan_id: String,
        activity_id: String,
        expected_row_revision: i64,
        previous_status: PlanStatus,
    },
    LinkActual {
        plan_id: String,
        activity_id: String,
        expected_row_revision: i64,
        linked_status: PlanStatus,
    },
    RemoveManualActivity {
        activity_id: String,
        expected_row_revision: i64,
        plan_id: Option<String>,
        expected_plan_revision: Option<i64>,
    },
    RestoreDeletedPlan {
        plan_id: String,
        expected_row_revision: i64,
        actual_activity_ids: Vec<String>,
    },
    SplitWorkout {
        split: reconcile::SplitWorkout,
    },
    RevertFitReplacement {
        manual_activity_id: String,
        expected_manual_revision: i64,
        fit_activity_ids: Vec<String>,
    },
    RestorePlan {
        plan_id: String,
        expected_row_revision: i64,
        input: NewPlan,
        status: PlanStatus,
    },
    /// Grouped inverse for a coach proposal. Applied in reverse order.
    CoachBatch {
        inverses: Vec<PlannerInverse>,
    },
}

impl LibraryStorage {
    pub fn planning_context(&self) -> Result<PlanningContext, StorageError> {
        self.connection()?.query_row(
            "SELECT availability_json, key_dates_json, preferences, constraints_text, row_revision,
                (SELECT json_group_array(weekday) FROM (SELECT weekday FROM planning_days_off ORDER BY weekday)),
                (SELECT json_group_array(json_object('start', start_date, 'end', end_date, 'name', name))
                 FROM (SELECT * FROM planning_phases ORDER BY start_date))
             FROM planning_context WHERE singleton = 1",
            [],
            |row| {
                let availability_json: String = row.get(0)?;
                let key_dates_json: String = row.get(1)?;
                Ok((
                    availability_json,
                    key_dates_json,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, String>(6)?,
                ))
            },
        )
        .map_err(StorageError::from)
        .and_then(|(availability, key_dates, preferences, constraints, row_revision, days, phases)| {
            Ok(PlanningContext {
                phases: serde_json::from_str(&phases)
                    .map_err(|error| StorageError::new(error.to_string()))?,
                unavailable_weekdays: serde_json::from_str(&days)
                    .map_err(|error| StorageError::new(error.to_string()))?,
                availability: serde_json::from_str(&availability)
                    .map_err(|error| StorageError::new(error.to_string()))?,
                key_dates: serde_json::from_str(&key_dates)
                    .map_err(|error| StorageError::new(error.to_string()))?,
                preferences,
                constraints,
                row_revision,
            })
        })
    }

    pub fn update_planning_context(
        &self,
        input: &PlanningContextInput,
        expected_row_revision: i64,
    ) -> Result<PlanningContext, StorageError> {
        if input.availability.len() > 50 || input.key_dates.len() > 50 {
            return Err(StorageError::new("planning context has too many entries"));
        }
        let clean_entries = |values: &[String], label: &str| -> Result<Vec<String>, StorageError> {
            values
                .iter()
                .map(|value| {
                    clean_optional(&Some(value.clone()), 1_000, label)?
                        .ok_or_else(|| StorageError::new(format!("{label} cannot be empty")))
                })
                .collect()
        };
        let availability = clean_entries(&input.availability, "availability entry")?;
        let key_dates = clean_entries(&input.key_dates, "key date")?;
        let preferences = clean_optional(&input.preferences, 10_000, "planning preferences")?;
        let constraints = clean_optional(&input.constraints, 10_000, "planning constraints")?;
        let availability_json = serde_json::to_string(&availability)
            .map_err(|error| StorageError::new(error.to_string()))?;
        let key_dates_json = serde_json::to_string(&key_dates)
            .map_err(|error| StorageError::new(error.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let changed = transaction.execute(
            "UPDATE planning_context
             SET availability_json = ?1, key_dates_json = ?2, preferences = ?3,
                 constraints_text = ?4, row_revision = row_revision + 1, updated_at_utc = ?5
             WHERE singleton = 1 AND row_revision = ?6",
            params![
                availability_json,
                key_dates_json,
                preferences,
                constraints,
                now_utc(),
                expected_row_revision,
            ],
        )?;
        if changed == 0 {
            return Err(StorageError::new(
                "planning context changed since it was loaded",
            ));
        }
        if let Some(days) = &input.unavailable_weekdays {
            let unique = days.iter().collect::<std::collections::HashSet<_>>();
            if unique.len() != days.len() || days.iter().any(|d| !(1..=7).contains(d)) {
                return Err(StorageError::new("invalid or repeated weekday"));
            }
            transaction.execute("DELETE FROM planning_days_off", [])?;
            for day in days {
                transaction.execute("INSERT INTO planning_days_off(weekday) VALUES (?1)", [day])?;
            }
        }
        if let Some(phases) = &input.phases {
            if phases.len() > 50 {
                return Err(StorageError::new("too many training phases"));
            }
            let mut sorted = phases.iter().collect::<Vec<_>>();
            sorted.sort_by_key(|phase| &phase.start);
            transaction.execute("DELETE FROM planning_phases", [])?;
            let mut last_end = None;
            for phase in sorted {
                let name = clean_optional(&Some(phase.name.clone()), 80, "training phase")?
                    .ok_or_else(|| StorageError::new("empty training phase"))?;
                let start = validate_date(&phase.start)?;
                let end = validate_date(&phase.end)?;
                if phase.start.len() != 10
                    || phase.end.len() != 10
                    || start.to_string() != phase.start
                    || end.to_string() != phase.end
                    || phase.start.starts_with("0000")
                    || start > end
                    || last_end.is_some_and(|last| last >= start)
                {
                    return Err(StorageError::new("invalid or overlapping training phase"));
                }
                transaction.execute(
                    "INSERT INTO planning_phases(start_date,end_date,name) VALUES(?1,?2,?3)",
                    params![phase.start, phase.end, name],
                )?;
                last_end = Some(end);
            }
        }
        // A preview made before a schedule edit must not be applied afterwards.
        transaction.execute("UPDATE calendar_state SET calendar_revision = calendar_revision + 1 WHERE singleton = 1", [])?;
        transaction.commit()?;
        self.planning_context()
    }

    pub fn calendar_revision(&self) -> Result<i64, StorageError> {
        self.connection()?
            .query_row(
                "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
                [],
                |row| row.get(0),
            )
            .map_err(StorageError::from)
    }

    pub fn apply_planner_batch(
        &self,
        batch_id: &str,
        changes: &[PlannerBatchChange],
        expected_calendar_revision: i64,
    ) -> Result<PlannerBatchResult, StorageError> {
        let key = validate_idempotency_key(batch_id)?;
        if changes.is_empty() || changes.len() > 31 {
            return Err(StorageError::new(
                "planner batch must contain between 1 and 31 changes",
            ));
        }
        let normalized = changes
            .iter()
            .map(|change| normalize_batch_change(change.clone()))
            .collect::<Result<Vec<_>, _>>()?;
        let request_json = serde_json::to_string(&(expected_calendar_revision, &normalized))
            .map_err(|error| StorageError::new(error.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((stored_request, response)) = transaction
            .query_row(
                "SELECT request_json, response_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND operation = 'applyPlannerBatch'",
                [key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?
        {
            if stored_request != request_json {
                return Err(StorageError::new(
                    "batch id was already used for a different request",
                ));
            }
            return serde_json::from_str(&response)
                .map_err(|error| StorageError::new(error.to_string()));
        }
        let current_revision: i64 = transaction.query_row(
            "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        if current_revision != expected_calendar_revision {
            return Err(StorageError::new("calendar changed since it was loaded"));
        }
        let now = now_utc();
        let mut plans = Vec::with_capacity(normalized.len());
        let mut deleted_plan_ids = Vec::new();
        let mut inverses = Vec::with_capacity(normalized.len());
        for change in normalized {
            match apply_batch_change(&transaction, change, now)? {
                BatchChangeOutcome::Plan(plan, inverse) => {
                    plans.push(*plan);
                    inverses.push(inverse);
                }
                BatchChangeOutcome::Deleted(plan_id, inverse) => {
                    deleted_plan_ids.push(plan_id);
                    inverses.push(inverse);
                }
            }
        }
        let calendar_revision = current_revision + 1;
        transaction.execute(
            "UPDATE calendar_state SET calendar_revision = ?1, updated_at_utc = ?2
             WHERE singleton = 1",
            params![calendar_revision, now],
        )?;
        let response = PlannerBatchResult {
            calendar_revision,
            plans,
            deleted_plan_ids,
        };
        let response_json = serde_json::to_string(&response)
            .map_err(|error| StorageError::new(error.to_string()))?;
        let inverse_json = serde_json::to_string(&batch_inverse(inverses))
            .map_err(|error| StorageError::new(error.to_string()))?;
        transaction.execute(
            "INSERT INTO planner_idempotency(
                idempotency_key, operation, request_json, response_json, inverse_json, created_at_utc
             ) VALUES(?1, 'applyPlannerBatch', ?2, ?3, ?4, ?5)",
            params![key, request_json, response_json, inverse_json, now],
        )?;
        transaction.commit()?;
        Ok(response)
    }

    pub fn create_plan(
        &self,
        input: &NewPlan,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<PlanMutationResult, StorageError> {
        self.create_plan_with_source(input, expected_calendar_revision, idempotency_key, None)
    }

    fn create_plan_with_source(
        &self,
        input: &NewPlan,
        expected_calendar_revision: i64,
        idempotency_key: &str,
        source_plan_id: Option<&str>,
    ) -> Result<PlanMutationResult, StorageError> {
        let normalized = validate_new_plan(input)?;
        let key = validate_idempotency_key(idempotency_key)?;
        let request_json = if let Some(source_plan_id) = source_plan_id {
            serde_json::to_string(&(expected_calendar_revision, &normalized, source_plan_id))
        } else {
            serde_json::to_string(&(expected_calendar_revision, &normalized))
        }
        .map_err(|error| StorageError::new(error.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((stored_request, response)) = transaction
            .query_row(
                "SELECT request_json, response_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND operation = 'createPlan'",
                [key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?
        {
            if stored_request != request_json {
                return Err(StorageError::new(
                    "idempotency key was already used for a different request",
                ));
            }
            return serde_json::from_str(&response)
                .map_err(|error| StorageError::new(error.to_string()));
        }
        let current_revision: i64 = transaction.query_row(
            "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        if current_revision != expected_calendar_revision {
            return Err(StorageError::new("calendar changed since it was loaded"));
        }
        let now = now_utc();
        let plan = insert_plan_with_source(&transaction, normalized, now, source_plan_id)?;
        let calendar_revision = current_revision + 1;
        transaction.execute(
            "UPDATE calendar_state SET calendar_revision = ?1, updated_at_utc = ?2
             WHERE singleton = 1",
            params![calendar_revision, now],
        )?;
        let response = PlanMutationResult {
            calendar_revision,
            plan,
        };
        let response_json = serde_json::to_string(&response)
            .map_err(|error| StorageError::new(error.to_string()))?;
        let inverse_json = serde_json::to_string(&PlannerInverse::DeletePlan {
            plan_id: response.plan.id.clone(),
            expected_row_revision: response.plan.row_revision,
        })
        .map_err(|error| StorageError::new(error.to_string()))?;
        transaction.execute(
            "INSERT INTO planner_idempotency(
                idempotency_key, operation, request_json, response_json, inverse_json, created_at_utc
             ) VALUES(?1, 'createPlan', ?2, ?3, ?4, ?5)",
            params![key, request_json, response_json, inverse_json, now],
        )?;
        transaction.commit()?;
        Ok(response)
    }

    pub fn create_manual_activity(
        &self,
        input: &NewManualActivity,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<ManualActivityMutationResult, StorageError> {
        validate_date(&input.local_date)?;
        let local_time = clean_time(&input.local_time)?;
        let sport = input.sport.trim().to_ascii_lowercase();
        if sport.is_empty()
            || !input.duration_seconds.is_finite()
            || input.duration_seconds <= 0.0
            || input
                .distance_m
                .is_some_and(|value| !value.is_finite() || value <= 0.0)
        {
            return Err(StorageError::new(
                "manual activity requires a sport, positive duration, and optional positive distance",
            ));
        }
        if input
            .session_rpe
            .is_some_and(|value| !(0..=10).contains(&value))
        {
            return Err(StorageError::new("session RPE must be from 0 to 10"));
        }
        if input.plan_id.is_some() != input.expected_plan_revision.is_some() {
            return Err(StorageError::new(
                "linked manual activity requires the plan revision",
            ));
        }
        let note = clean_optional(&input.note, 10_000, "manual activity note")?;
        let key = validate_idempotency_key(idempotency_key)?;
        let request_json = serde_json::to_string(&(expected_calendar_revision, input))
            .map_err(|error| StorageError::new(error.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((stored_request, response)) = transaction
            .query_row(
                "SELECT request_json, response_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND operation = 'createManualActivity'",
                [key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?
        {
            if stored_request != request_json {
                return Err(StorageError::new(
                    "idempotency key was already used for a different request",
                ));
            }
            return serde_json::from_str(&response)
                .map_err(|error| StorageError::new(error.to_string()));
        }
        let current_revision: i64 = transaction.query_row(
            "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        if current_revision != expected_calendar_revision {
            return Err(StorageError::new("calendar changed since it was loaded"));
        }
        if let Some(shoe_id) = input.shoe_id.as_deref() {
            let available: bool = transaction.query_row(
                "SELECT EXISTS(SELECT 1 FROM shoes WHERE id = ?1 AND archived = 0)",
                [shoe_id],
                |row| row.get(0),
            )?;
            if !available {
                return Err(StorageError::new("manual activity shoe is unavailable"));
            }
        }
        let now = now_utc();
        if let (Some(plan_id), Some(plan_revision)) =
            (input.plan_id.as_deref(), input.expected_plan_revision)
        {
            let plan_sport: String = transaction
                .query_row(
                    "SELECT sport FROM plans
                     WHERE id = ?1 AND row_revision = ?2 AND deleted = 0",
                    params![plan_id, plan_revision],
                    |row| row.get(0),
                )
                .optional()?
                .ok_or_else(|| StorageError::new("plan changed since it was loaded"))?;
            if !plan_sport.eq_ignore_ascii_case(&sport) {
                return Err(StorageError::new(
                    "manual activity sport must match the linked plan",
                ));
            }
            let changed = transaction.execute(
                "UPDATE plans
                 SET status = 'completed', row_revision = row_revision + 1, updated_at_utc = ?1
                 WHERE id = ?2 AND row_revision = ?3 AND deleted = 0",
                params![now, plan_id, plan_revision],
            )?;
            if changed == 0 {
                return Err(StorageError::new("plan changed since it was loaded"));
            }
        }
        let id = format!("manual:{}", random_id(&transaction)?);
        transaction.execute(
            "INSERT INTO manual_activities(
                id, local_date, local_time, sport, duration_seconds, distance_m,
                session_rpe, note, shoe_id, row_revision, removed, replaced,
                created_at_utc, updated_at_utc
             ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, 0, 0, ?10, ?10)",
            params![
                id,
                input.local_date,
                local_time,
                sport,
                input.duration_seconds,
                input.distance_m,
                input.session_rpe,
                note,
                input.shoe_id,
                now,
            ],
        )?;
        if let Some(plan_id) = input.plan_id.as_deref() {
            transaction.execute(
                "INSERT INTO plan_actual_links(plan_id, activity_id, linked_at_utc)
                 VALUES(?1, ?2, ?3)",
                params![plan_id, id, now],
            )?;
            crate::execution::capture(&transaction, plan_id, &id, true)?;
        }
        let calendar_revision = current_revision + 1;
        transaction.execute(
            "UPDATE calendar_state SET calendar_revision = ?1, updated_at_utc = ?2
             WHERE singleton = 1",
            params![calendar_revision, now],
        )?;
        let dataset_revision = bump_dataset_revision(&transaction, now)?;
        let response = ManualActivityMutationResult {
            calendar_revision,
            dataset_revision,
            activity: ManualActivity {
                id,
                local_date: input.local_date.clone(),
                local_time,
                sport,
                duration_seconds: input.duration_seconds,
                distance_m: input.distance_m,
                session_rpe: input.session_rpe,
                note,
                shoe_id: input.shoe_id.clone(),
                row_revision: 1,
                origin: "manual".to_owned(),
            },
        };
        let response_json = serde_json::to_string(&response)
            .map_err(|error| StorageError::new(error.to_string()))?;
        let inverse_json = serde_json::to_string(&PlannerInverse::RemoveManualActivity {
            activity_id: response.activity.id.clone(),
            expected_row_revision: response.activity.row_revision,
            plan_id: input.plan_id.clone(),
            expected_plan_revision: input.expected_plan_revision.map(|revision| revision + 1),
        })
        .map_err(|error| StorageError::new(error.to_string()))?;
        transaction.execute(
            "INSERT INTO planner_idempotency(
                idempotency_key, operation, request_json, response_json, inverse_json, created_at_utc
             ) VALUES(?1, 'createManualActivity', ?2, ?3, ?4, ?5)",
            params![key, request_json, response_json, inverse_json, now],
        )?;
        transaction.commit()?;
        Ok(response)
    }

    pub fn suggest_plan_actuals(
        &self,
        plan_id: &str,
        limit: usize,
    ) -> Result<Vec<PlanActualSuggestion>, StorageError> {
        let connection = self.connection()?;
        let (local_date, sport, definition_id): (String, String, String) = connection
            .query_row(
                "SELECT local_date, sport, workout_definition_id
                 FROM plans WHERE id = ?1 AND deleted = 0",
                [plan_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("plan was not found"))?;
        let plan_date = validate_date(&local_date)?;
        let (target_duration, target_distance) =
            workout_totals(&load_blocks(&connection, &definition_id)?);
        let mut statement = connection.prepare(&format!(
            "WITH journal AS ({})
             SELECT activity_id, origin, local_date, sport, distance_m, duration_seconds
             FROM journal j WHERE lower(sport) = lower(?1)
             AND abs(julianday(local_date) - julianday(?2)) <= 1
             AND NOT EXISTS(SELECT 1 FROM plan_actual_links l WHERE l.activity_id = j.activity_id)",
            crate::storage::activities::TRAINING_SESSIONS
        ))?;
        let rows = statement
            .query_map(params![sport, local_date], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, Option<f64>>(4)?,
                    row.get::<_, Option<f64>>(5)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let mut suggestions = rows
            .into_iter()
            .map(
                |(activity_id, origin, actual_date, actual_sport, distance, duration)| {
                    let activity_date = validate_date(&actual_date)?;
                    Ok(PlanActualSuggestion {
                        activity_id,
                        origin,
                        local_date: actual_date,
                        same_sport: actual_sport.eq_ignore_ascii_case(&sport),
                        sport: actual_sport,
                        distance_m: distance,
                        duration_seconds: duration,
                        date_offset_days: (activity_date - plan_date).num_days(),
                        target_distance_delta_m: target_distance
                            .zip(distance)
                            .map(|(target, actual)| actual - target),
                        target_duration_delta_seconds: target_duration
                            .zip(duration)
                            .map(|(target, actual)| actual - target),
                    })
                },
            )
            .collect::<Result<Vec<_>, StorageError>>()?;
        suggestions.sort_by(|left, right| {
            let left_distance = left.date_offset_days.abs();
            let right_distance = right.date_offset_days.abs();
            left_distance.cmp(&right_distance).then_with(|| {
                let closeness = |item: &PlanActualSuggestion| {
                    item.target_distance_delta_m
                        .map(|value| value.abs() / target_distance.unwrap_or(1.0))
                        .unwrap_or(0.0)
                        + item
                            .target_duration_delta_seconds
                            .map(|value| value.abs() / target_duration.unwrap_or(1.0))
                            .unwrap_or(0.0)
                };
                closeness(left).total_cmp(&closeness(right))
            })
        });
        suggestions.truncate(limit.clamp(1, 50));
        Ok(suggestions)
    }

    pub fn link_plan_actual(
        &self,
        plan_id: &str,
        activity_id: &str,
        expected_plan_revision: i64,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<PlanMutationResult, StorageError> {
        let key = validate_idempotency_key(idempotency_key)?;
        let request_json = serde_json::to_string(&(
            plan_id,
            activity_id,
            expected_plan_revision,
            expected_calendar_revision,
        ))
        .map_err(|error| StorageError::new(error.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((stored_request, response)) = transaction
            .query_row(
                "SELECT request_json, response_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND operation = 'linkActual'",
                [key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?
        {
            if stored_request != request_json {
                return Err(StorageError::new(
                    "idempotency key was already used for a different request",
                ));
            }
            return serde_json::from_str(&response)
                .map_err(|error| StorageError::new(error.to_string()));
        }
        let current_revision: i64 = transaction.query_row(
            "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        if current_revision != expected_calendar_revision {
            return Err(StorageError::new("calendar changed since it was loaded"));
        }
        let activity_sport: String = transaction
            .query_row(
                "SELECT sport FROM (
                    SELECT s.sport
                    FROM activities a
                    JOIN source_sessions s ON s.id = a.selected_source_session_id
                    WHERE a.id = ?1 AND a.library_status = 'active'
                      AND a.duplicate_status = 'clear'
                      AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)
                    UNION ALL
                    SELECT m.sport FROM manual_activities m
                    WHERE m.id = ?1 AND m.removed = 0 AND m.replaced = 0
                 ) LIMIT 1",
                [activity_id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("actual activity is unavailable"))?;
        let (previous_status, plan_sport): (String, String) = transaction
            .query_row(
                "SELECT status, sport FROM plans
                 WHERE id = ?1 AND row_revision = ?2 AND deleted = 0",
                params![plan_id, expected_plan_revision],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("plan changed since it was loaded"))?;
        if !activity_sport.eq_ignore_ascii_case(&plan_sport) {
            return Err(StorageError::new(
                "actual activity sport must match the plan",
            ));
        }
        let previous_status = PlanStatus::parse(&previous_status)?;
        let now = now_utc();
        let changed = transaction.execute(
            "UPDATE plans
             SET status = 'completed', row_revision = row_revision + 1, updated_at_utc = ?1
             WHERE id = ?2 AND row_revision = ?3 AND deleted = 0",
            params![now, plan_id, expected_plan_revision],
        )?;
        if changed == 0 {
            return Err(StorageError::new("plan changed since it was loaded"));
        }
        transaction
            .execute(
                "INSERT INTO plan_actual_links(plan_id, activity_id, linked_at_utc)
                 VALUES(?1, ?2, ?3)",
                params![plan_id, activity_id, now],
            )
            .map_err(|error| {
                if matches!(error, rusqlite::Error::SqliteFailure(_, _)) {
                    StorageError::new("actual activity is already linked to a plan")
                } else {
                    StorageError::from(error)
                }
            })?;
        crate::execution::capture(&transaction, plan_id, activity_id, true)?;
        let (definition_id, local_date, local_time, sport, title, notes, target_rpe):
            LinkedPlanRow = transaction.query_row(
            "SELECT workout_definition_id, local_date, local_time, sport, title, notes, target_rpe
             FROM plans WHERE id = ?1",
            [plan_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                ))
            },
        )?;
        let blocks = load_blocks(&transaction, &definition_id)?;
        let (target_duration_seconds, target_distance_m) = workout_totals(&blocks);
        let actuals = load_plan_actuals(&transaction, plan_id)?;
        let plan = plan_with_actuals(
            Plan {
                id: plan_id.to_owned(),
                local_date,
                local_time,
                sport,
                title,
                notes,
                target_rpe,
                status: PlanStatus::Completed,
                row_revision: expected_plan_revision + 1,
                target_duration_seconds,
                target_distance_m,
                blocks,
                actuals: Vec::new(),
                actual_duration_seconds: None,
                actual_distance_m: None,
                missing_duration_count: 0,
                missing_distance_count: 0,
                duration_delta_seconds: None,
                distance_delta_m: None,
                comparison_method_version: PLAN_COMPARISON_METHOD_VERSION.to_owned(),
                comparison_definition: PLAN_COMPARISON_DEFINITION.to_owned(),
            },
            actuals,
        );
        let calendar_revision = current_revision + 1;
        transaction.execute(
            "UPDATE calendar_state SET calendar_revision = ?1, updated_at_utc = ?2
             WHERE singleton = 1",
            params![calendar_revision, now],
        )?;
        let response = PlanMutationResult {
            calendar_revision,
            plan,
        };
        let response_json = serde_json::to_string(&response)
            .map_err(|error| StorageError::new(error.to_string()))?;
        let inverse_json = serde_json::to_string(&PlannerInverse::UnlinkActual {
            plan_id: plan_id.to_owned(),
            activity_id: activity_id.to_owned(),
            expected_row_revision: response.plan.row_revision,
            previous_status,
        })
        .map_err(|error| StorageError::new(error.to_string()))?;
        transaction.execute(
            "INSERT INTO planner_idempotency(
                idempotency_key, operation, request_json, response_json, inverse_json, created_at_utc
             ) VALUES(?1, 'linkActual', ?2, ?3, ?4, ?5)",
            params![key, request_json, response_json, inverse_json, now],
        )?;
        transaction.commit()?;
        Ok(response)
    }

    pub fn unlink_plan_actual(
        &self,
        plan_id: &str,
        activity_id: &str,
        expected_plan_revision: i64,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<PlanMutationResult, StorageError> {
        let key = validate_idempotency_key(idempotency_key)?;
        let request_json = serde_json::to_string(&(
            plan_id,
            activity_id,
            expected_plan_revision,
            expected_calendar_revision,
        ))
        .map_err(|error| StorageError::new(error.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((stored_request, response)) = transaction
            .query_row(
                "SELECT request_json, response_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND operation = 'unlinkActual'",
                [key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?
        {
            if stored_request != request_json {
                return Err(StorageError::new(
                    "idempotency key was already used for a different request",
                ));
            }
            return serde_json::from_str(&response)
                .map_err(|error| StorageError::new(error.to_string()));
        }
        let current_revision: i64 = transaction.query_row(
            "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        if current_revision != expected_calendar_revision {
            return Err(StorageError::new("calendar changed since it was loaded"));
        }
        let link_count: i64 = transaction.query_row(
            "SELECT COUNT(*) FROM plan_actual_links WHERE plan_id = ?1",
            [plan_id],
            |row| row.get(0),
        )?;
        let removed = transaction.execute(
            "DELETE FROM plan_actual_links WHERE plan_id = ?1 AND activity_id = ?2",
            params![plan_id, activity_id],
        )?;
        if removed == 0 {
            return Err(StorageError::new(
                "actual activity is not linked to this plan",
            ));
        }
        let status = if link_count == 1 {
            "planned"
        } else {
            "completed"
        };
        let now = now_utc();
        let changed = transaction.execute(
            "UPDATE plans SET status = ?1, row_revision = row_revision + 1, updated_at_utc = ?2
             WHERE id = ?3 AND row_revision = ?4 AND deleted = 0",
            params![status, now, plan_id, expected_plan_revision],
        )?;
        if changed == 0 {
            return Err(StorageError::new("plan changed since it was loaded"));
        }
        let plan = load_plan_by_id(&transaction, plan_id)?;
        let calendar_revision = current_revision + 1;
        transaction.execute(
            "UPDATE calendar_state SET calendar_revision = ?1, updated_at_utc = ?2
             WHERE singleton = 1",
            params![calendar_revision, now],
        )?;
        let response = PlanMutationResult {
            calendar_revision,
            plan,
        };
        let response_json = serde_json::to_string(&response)
            .map_err(|error| StorageError::new(error.to_string()))?;
        let inverse_json = serde_json::to_string(&PlannerInverse::LinkActual {
            plan_id: plan_id.to_owned(),
            activity_id: activity_id.to_owned(),
            expected_row_revision: response.plan.row_revision,
            linked_status: PlanStatus::Completed,
        })
        .map_err(|error| StorageError::new(error.to_string()))?;
        transaction.execute(
            "INSERT INTO planner_idempotency(
                idempotency_key, operation, request_json, response_json, inverse_json, created_at_utc
             ) VALUES(?1, 'unlinkActual', ?2, ?3, ?4, ?5)",
            params![key, request_json, response_json, inverse_json, now],
        )?;
        transaction.commit()?;
        Ok(response)
    }

    pub fn create_plan_template(
        &self,
        input: &NewPlanTemplate,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<TemplateMutationResult, StorageError> {
        let name = input.name.trim();
        if name.is_empty() || name.chars().count() > 200 {
            return Err(StorageError::new("template name is required"));
        }
        let normalized_plan = validate_new_plan(&NewPlan {
            local_date: "2000-01-01".to_owned(),
            local_time: None,
            sport: input.sport.clone(),
            title: input.title.clone(),
            notes: input.notes.clone(),
            target_rpe: input.target_rpe,
            blocks: input.blocks.clone(),
        })?;
        let key = validate_idempotency_key(idempotency_key)?;
        let request_json =
            serde_json::to_string(&(expected_calendar_revision, name, &normalized_plan))
                .map_err(|error| StorageError::new(error.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((stored_request, response)) = transaction
            .query_row(
                "SELECT request_json, response_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND operation = 'createTemplate'",
                [key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?
        {
            if stored_request != request_json {
                return Err(StorageError::new(
                    "idempotency key was already used for a different request",
                ));
            }
            return serde_json::from_str(&response)
                .map_err(|error| StorageError::new(error.to_string()));
        }
        let current_revision: i64 = transaction.query_row(
            "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        if current_revision != expected_calendar_revision {
            return Err(StorageError::new("calendar changed since it was loaded"));
        }
        let id = random_id(&transaction)?;
        let definition_id = random_id(&transaction)?;
        let now = now_utc();
        transaction.execute(
            "INSERT INTO workout_definitions(id, created_at_utc) VALUES(?1, ?2)",
            params![definition_id, now],
        )?;
        transaction.execute(
            "INSERT INTO plan_templates(
                id, workout_definition_id, name, sport, title, notes, target_rpe,
                row_revision, archived, created_at_utc, updated_at_utc
             ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, 0, ?8, ?8)",
            params![
                id,
                definition_id,
                name,
                normalized_plan.sport,
                normalized_plan.title,
                normalized_plan.notes,
                normalized_plan.target_rpe,
                now,
            ],
        )?;
        let blocks = insert_blocks(&transaction, &definition_id, &normalized_plan.blocks)?;
        let (target_duration_seconds, target_distance_m) = workout_totals(&blocks);
        let template = PlanTemplate {
            id,
            name: name.to_owned(),
            sport: normalized_plan.sport,
            title: normalized_plan.title,
            notes: normalized_plan.notes,
            target_rpe: normalized_plan.target_rpe,
            row_revision: 1,
            target_duration_seconds,
            target_distance_m,
            blocks,
        };
        let calendar_revision = current_revision + 1;
        transaction.execute(
            "UPDATE calendar_state SET calendar_revision = ?1, updated_at_utc = ?2
             WHERE singleton = 1",
            params![calendar_revision, now],
        )?;
        let response = TemplateMutationResult {
            calendar_revision,
            template,
        };
        let response_json = serde_json::to_string(&response)
            .map_err(|error| StorageError::new(error.to_string()))?;
        transaction.execute(
            "INSERT INTO planner_idempotency(
                idempotency_key, operation, request_json, response_json, created_at_utc
             ) VALUES(?1, 'createTemplate', ?2, ?3, ?4)",
            params![key, request_json, response_json, now],
        )?;
        transaction.commit()?;
        Ok(response)
    }

    pub fn create_plan_from_template(
        &self,
        template_id: &str,
        local_date: &str,
        local_time: Option<&str>,
        expected_template_revision: i64,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<PlanMutationResult, StorageError> {
        let connection = self.connection()?;
        let row = connection
            .query_row(
                "SELECT workout_definition_id, name, sport, title, notes, target_rpe
                 FROM plan_templates
                 WHERE id = ?1 AND row_revision = ?2 AND archived = 0",
                params![template_id, expected_template_revision],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, Option<String>>(3)?,
                        row.get::<_, Option<String>>(4)?,
                        row.get::<_, Option<i64>>(5)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| StorageError::new("template changed since it was loaded"))?;
        let blocks = load_blocks(&connection, &row.0)?;
        drop(connection);
        let input = NewPlan {
            local_date: local_date.to_owned(),
            local_time: local_time.map(str::to_owned),
            sport: row.2,
            title: row.3,
            notes: row.4,
            target_rpe: row.5,
            blocks: blocks_to_input(blocks),
        };
        self.create_plan(&input, expected_calendar_revision, idempotency_key)
    }

    pub fn delete_plan(
        &self,
        plan_id: &str,
        expected_plan_revision: i64,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<PlanDeletionResult, StorageError> {
        let key = validate_idempotency_key(idempotency_key)?;
        let request_json =
            serde_json::to_string(&(plan_id, expected_plan_revision, expected_calendar_revision))
                .map_err(|error| StorageError::new(error.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((stored_request, response)) = transaction
            .query_row(
                "SELECT request_json, response_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND operation = 'deletePlan'",
                [key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?
        {
            if stored_request != request_json {
                return Err(StorageError::new(
                    "idempotency key was already used for a different request",
                ));
            }
            return serde_json::from_str(&response)
                .map_err(|error| StorageError::new(error.to_string()));
        }
        let current_revision: i64 = transaction.query_row(
            "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        if current_revision != expected_calendar_revision {
            return Err(StorageError::new("calendar changed since it was loaded"));
        }
        let actual_activity_ids = {
            let mut statement = transaction.prepare(
                "SELECT activity_id FROM plan_actual_links
                 WHERE plan_id = ?1 ORDER BY linked_at_utc, activity_id",
            )?;
            statement
                .query_map([plan_id], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?
        };
        let now = now_utc();
        let changed = transaction.execute(
            "UPDATE plans SET deleted = 1, row_revision = row_revision + 1, updated_at_utc = ?1
             WHERE id = ?2 AND row_revision = ?3 AND deleted = 0",
            params![now, plan_id, expected_plan_revision],
        )?;
        if changed == 0 {
            return Err(StorageError::new("plan changed since it was loaded"));
        }
        transaction.execute(
            "DELETE FROM plan_actual_links WHERE plan_id = ?1",
            [plan_id],
        )?;
        let calendar_revision = current_revision + 1;
        transaction.execute(
            "UPDATE calendar_state SET calendar_revision = ?1, updated_at_utc = ?2
             WHERE singleton = 1",
            params![calendar_revision, now],
        )?;
        let response = PlanDeletionResult {
            calendar_revision,
            plan_id: plan_id.to_owned(),
        };
        let response_json = serde_json::to_string(&response)
            .map_err(|error| StorageError::new(error.to_string()))?;
        let inverse_json = serde_json::to_string(&PlannerInverse::RestoreDeletedPlan {
            plan_id: plan_id.to_owned(),
            expected_row_revision: expected_plan_revision + 1,
            actual_activity_ids,
        })
        .map_err(|error| StorageError::new(error.to_string()))?;
        transaction.execute(
            "INSERT INTO planner_idempotency(
                idempotency_key, operation, request_json, response_json, inverse_json, created_at_utc
             ) VALUES(?1, 'deletePlan', ?2, ?3, ?4, ?5)",
            params![key, request_json, response_json, inverse_json, now],
        )?;
        transaction.commit()?;
        Ok(response)
    }

    pub fn copy_plan(
        &self,
        source_plan_id: &str,
        local_date: &str,
        local_time: Option<&str>,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<PlanMutationResult, StorageError> {
        let connection = self.connection()?;
        let source_date: String = connection
            .query_row(
                "SELECT local_date FROM plans WHERE id = ?1 AND deleted = 0",
                [source_plan_id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("source plan does not exist"))?;
        drop(connection);
        if local_date == source_date {
            return Err(StorageError::new("copied plan requires a different date"));
        }
        let source = self
            .planner_calendar(&source_date, &source_date)?
            .plans
            .into_iter()
            .find(|plan| plan.id == source_plan_id)
            .ok_or_else(|| StorageError::new("source plan does not exist"))?;
        let input = NewPlan {
            local_date: local_date.to_owned(),
            local_time: local_time.map(str::to_owned),
            sport: source.sport,
            title: source.title,
            notes: source.notes,
            target_rpe: source.target_rpe,
            blocks: blocks_to_input(source.blocks),
        };
        self.create_plan_with_source(
            &input,
            expected_calendar_revision,
            idempotency_key,
            Some(source_plan_id),
        )
    }

    pub fn undo_planner_mutation(
        &self,
        target_idempotency_key: &str,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<PlannerUndoResult, StorageError> {
        let target_key = validate_idempotency_key(target_idempotency_key)?;
        let key = validate_idempotency_key(idempotency_key)?;
        let request_json = serde_json::to_string(&(target_key, expected_calendar_revision))
            .map_err(|error| StorageError::new(error.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((stored_request, response)) = transaction
            .query_row(
                "SELECT request_json, response_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND operation = 'undo'",
                [key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?
        {
            if stored_request != request_json {
                return Err(StorageError::new(
                    "idempotency key was already used for a different request",
                ));
            }
            return serde_json::from_str(&response)
                .map_err(|error| StorageError::new(error.to_string()));
        }
        let current_revision: i64 = transaction.query_row(
            "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        if current_revision != expected_calendar_revision {
            return Err(StorageError::new("calendar changed since it was loaded"));
        }
        let inverse_json: String = transaction
            .query_row(
                "SELECT inverse_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND inverse_json IS NOT NULL
                   AND undone_at_utc IS NULL",
                [target_key],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("planner change is unavailable for undo"))?;
        let inverse: PlannerInverse = serde_json::from_str(&inverse_json)
            .map_err(|error| StorageError::new(error.to_string()))?;
        let now = now_utc();
        let mut affects_dataset = false;
        match inverse {
            PlannerInverse::DeletePlan {
                plan_id,
                expected_row_revision,
            } => {
                let changed = transaction.execute(
                    "UPDATE plans
                     SET deleted = 1, row_revision = row_revision + 1, updated_at_utc = ?1
                     WHERE id = ?2 AND row_revision = ?3 AND deleted = 0",
                    params![now, plan_id, expected_row_revision],
                )?;
                if changed == 0 {
                    return Err(StorageError::new(
                        "planner change conflicts with a later edit",
                    ));
                }
            }
            PlannerInverse::DeletePlans { plans } => {
                for (plan_id, expected_row_revision) in plans {
                    let changed = transaction.execute(
                        "UPDATE plans
                         SET deleted = 1, row_revision = row_revision + 1, updated_at_utc = ?1
                         WHERE id = ?2 AND row_revision = ?3 AND deleted = 0",
                        params![now, plan_id, expected_row_revision],
                    )?;
                    if changed == 0 {
                        return Err(StorageError::new(
                            "planner change conflicts with a later edit",
                        ));
                    }
                }
            }
            PlannerInverse::UnlinkActual {
                plan_id,
                activity_id,
                expected_row_revision,
                previous_status,
            } => {
                let removed = transaction.execute(
                    "DELETE FROM plan_actual_links WHERE plan_id = ?1 AND activity_id = ?2",
                    params![plan_id, activity_id],
                )?;
                let changed = transaction.execute(
                    "UPDATE plans SET status = ?1, row_revision = row_revision + 1,
                                      updated_at_utc = ?2
                     WHERE id = ?3 AND row_revision = ?4 AND deleted = 0",
                    params![
                        previous_status.as_str(),
                        now,
                        plan_id,
                        expected_row_revision
                    ],
                )?;
                if removed == 0 || changed == 0 {
                    return Err(StorageError::new(
                        "planner change conflicts with a later edit",
                    ));
                }
            }
            PlannerInverse::LinkActual {
                plan_id,
                activity_id,
                expected_row_revision,
                linked_status,
            } => {
                let changed = transaction.execute(
                    "UPDATE plans SET status = ?1, row_revision = row_revision + 1,
                                      updated_at_utc = ?2
                     WHERE id = ?3 AND row_revision = ?4 AND deleted = 0",
                    params![linked_status.as_str(), now, plan_id, expected_row_revision],
                )?;
                if changed == 0 {
                    return Err(StorageError::new(
                        "planner change conflicts with a later edit",
                    ));
                }
                transaction.execute(
                    "INSERT INTO plan_actual_links(plan_id, activity_id, linked_at_utc)
                     VALUES(?1, ?2, ?3)",
                    params![plan_id, activity_id, now],
                )?;
                crate::execution::capture(&transaction, &plan_id, &activity_id, false)?;
            }
            PlannerInverse::RestorePlan {
                plan_id,
                expected_row_revision,
                input,
                status,
            } => {
                let definition_id: String = transaction
                    .query_row(
                        "SELECT workout_definition_id FROM plans
                         WHERE id = ?1 AND row_revision = ?2 AND deleted = 0",
                        params![plan_id, expected_row_revision],
                        |row| row.get(0),
                    )
                    .optional()?
                    .ok_or_else(|| {
                        StorageError::new("planner change conflicts with a later edit")
                    })?;
                transaction.execute(
                    "UPDATE plans
                     SET local_date = ?1, local_time = ?2, sport = ?3, title = ?4,
                         notes = ?5, target_rpe = ?6, status = ?7,
                         row_revision = row_revision + 1, updated_at_utc = ?8
                     WHERE id = ?9 AND row_revision = ?10 AND deleted = 0",
                    params![
                        input.local_date,
                        input.local_time,
                        input.sport,
                        input.title,
                        input.notes,
                        input.target_rpe,
                        status.as_str(),
                        now,
                        plan_id,
                        expected_row_revision,
                    ],
                )?;
                transaction.execute(
                    "DELETE FROM workout_items WHERE workout_definition_id = ?1",
                    [&definition_id],
                )?;
                insert_blocks(&transaction, &definition_id, &input.blocks)?;
            }
            PlannerInverse::SplitWorkout { split } => {
                split.restore(&transaction, current_revision, now)?;
                affects_dataset = true;
            }
            PlannerInverse::RevertFitReplacement {
                manual_activity_id,
                expected_manual_revision,
                fit_activity_ids,
            } => {
                for activity_id in fit_activity_ids {
                    let removed = transaction.execute(
                        "DELETE FROM activities WHERE id = ?1 AND row_revision = 1",
                        [&activity_id],
                    )?;
                    if removed == 0 {
                        return Err(StorageError::new(
                            "planner change conflicts with a later edit",
                        ));
                    }
                }
                let changed = transaction.execute(
                    "UPDATE manual_activities
                     SET replaced = 0, row_revision = row_revision + 1, updated_at_utc = ?1
                     WHERE id = ?2 AND row_revision = ?3 AND replaced = 1 AND removed = 0",
                    params![now, manual_activity_id, expected_manual_revision],
                )?;
                if changed == 0 {
                    return Err(StorageError::new(
                        "planner change conflicts with a later edit",
                    ));
                }
                affects_dataset = true;
            }
            PlannerInverse::RestoreDeletedPlan {
                plan_id,
                expected_row_revision,
                actual_activity_ids,
            } => {
                let changed = transaction.execute(
                    "UPDATE plans
                     SET deleted = 0, row_revision = row_revision + 1, updated_at_utc = ?1
                     WHERE id = ?2 AND row_revision = ?3 AND deleted = 1",
                    params![now, plan_id, expected_row_revision],
                )?;
                if changed == 0 {
                    return Err(StorageError::new(
                        "planner change conflicts with a later edit",
                    ));
                }
                for activity_id in actual_activity_ids {
                    transaction.execute(
                        "INSERT INTO plan_actual_links(plan_id, activity_id, linked_at_utc)
                         VALUES(?1, ?2, ?3)",
                        params![plan_id, activity_id, now],
                    )?;
                    crate::execution::capture(&transaction, &plan_id, &activity_id, false)?;
                }
            }
            PlannerInverse::RemoveManualActivity {
                activity_id,
                expected_row_revision,
                plan_id,
                expected_plan_revision,
            } => {
                let changed = transaction.execute(
                    "UPDATE manual_activities
                     SET removed = 1, row_revision = row_revision + 1, updated_at_utc = ?1
                     WHERE id = ?2 AND row_revision = ?3 AND removed = 0 AND replaced = 0",
                    params![now, activity_id, expected_row_revision],
                )?;
                if changed == 0 {
                    return Err(StorageError::new(
                        "planner change conflicts with a later edit",
                    ));
                }
                if let (Some(plan_id), Some(expected_plan_revision)) =
                    (plan_id, expected_plan_revision)
                {
                    transaction.execute(
                        "DELETE FROM plan_actual_links WHERE plan_id = ?1 AND activity_id = ?2",
                        params![plan_id, activity_id],
                    )?;
                    let remaining: i64 = transaction.query_row(
                        "SELECT COUNT(*) FROM plan_actual_links WHERE plan_id = ?1",
                        [&plan_id],
                        |row| row.get(0),
                    )?;
                    let status = if remaining == 0 {
                        "planned"
                    } else {
                        "completed"
                    };
                    let plan_changed = transaction.execute(
                        "UPDATE plans SET status = ?1, row_revision = row_revision + 1,
                                          updated_at_utc = ?2
                         WHERE id = ?3 AND row_revision = ?4 AND deleted = 0",
                        params![status, now, plan_id, expected_plan_revision],
                    )?;
                    if plan_changed == 0 {
                        return Err(StorageError::new(
                            "planner change conflicts with a later edit",
                        ));
                    }
                }
                affects_dataset = true;
            }
            PlannerInverse::CoachBatch { .. } => {
                return Err(StorageError::new(
                    "coach proposals are undone through the coach proposal command",
                ));
            }
        }
        if affects_dataset {
            bump_dataset_revision(&transaction, now)?;
        }
        let calendar_revision = current_revision + 1;
        transaction.execute(
            "UPDATE calendar_state SET calendar_revision = ?1, updated_at_utc = ?2
             WHERE singleton = 1",
            params![calendar_revision, now],
        )?;
        transaction.execute(
            "UPDATE planner_idempotency SET undone_at_utc = ?1
             WHERE idempotency_key = ?2",
            params![now, target_key],
        )?;
        let response = PlannerUndoResult {
            calendar_revision,
            undone_idempotency_key: target_key.to_owned(),
        };
        let response_json = serde_json::to_string(&response)
            .map_err(|error| StorageError::new(error.to_string()))?;
        transaction.execute(
            "INSERT INTO planner_idempotency(
                idempotency_key, operation, request_json, response_json, created_at_utc
             ) VALUES(?1, 'undo', ?2, ?3, ?4)",
            params![key, request_json, response_json, now],
        )?;
        transaction.commit()?;
        Ok(response)
    }

    /// Apply an accepted coach proposal atomically.
    ///
    /// Revalidates the proposal status, base calendar revision, and every
    /// affected row revision, then commits all plan changes, the calendar
    /// revision bump, the proposal state, and the grouped inverse together.
    pub fn apply_coach_proposal(
        &self,
        proposal_id: &str,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<CoachProposalApplication, StorageError> {
        let key = validate_idempotency_key(idempotency_key)?;
        let request_json = serde_json::to_string(&(proposal_id, expected_calendar_revision))
            .map_err(|error| StorageError::new(error.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((stored_request, response)) = transaction
            .query_row(
                "SELECT request_json, response_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND operation = 'applyCoachProposal'",
                [key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?
        {
            if stored_request != request_json {
                return Err(StorageError::new(
                    "idempotency key was already used for a different request",
                ));
            }
            return serde_json::from_str(&response)
                .map_err(|error| StorageError::new(error.to_string()));
        }
        let current_revision: i64 = transaction.query_row(
            "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        if current_revision != expected_calendar_revision {
            return Err(StorageError::new("calendar changed since it was loaded"));
        }
        let (status, base_revision, lineage): (String, i64, Option<String>) = transaction
            .query_row(
                "SELECT status, base_calendar_revision,
                        CASE WHEN lineage_verified = 1 THEN categories_json END
                 FROM coach_proposals WHERE id = ?1",
                [proposal_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("coach proposal was not found"))?;
        if status != "pending" {
            return Err(StorageError::new("coach proposal is not awaiting review"));
        }
        if base_revision != expected_calendar_revision {
            return Err(StorageError::new(
                "coach proposal targets an older calendar revision",
            ));
        }
        let changes = {
            let mut statement = transaction.prepare(
                "SELECT operation, plan_id, expected_row_revision, after_json
                 FROM coach_proposal_changes WHERE proposal_id = ?1 ORDER BY ordinal",
            )?;
            statement
                .query_map([proposal_id], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<i64>>(2)?,
                        row.get::<_, Option<String>>(3)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?
        };
        if changes.is_empty() {
            return Err(StorageError::new("coach proposal has no changes"));
        }
        let today = self.today_local_date()?;
        let now = now_utc();
        let mut plans = Vec::new();
        let mut deleted_plan_ids = Vec::new();
        let mut inverses = Vec::new();
        for (operation, plan_id, expected_row_revision, after_json) in changes {
            let change = match operation.as_str() {
                "create" => {
                    let input: NewPlan = parse_proposal_plan(&after_json)?;
                    if input.local_date.as_str() < today.as_str() {
                        return Err(StorageError::new(
                            "plan changes may only target today or later",
                        ));
                    }
                    PlannerBatchChange::CreatePlan(input)
                }
                "update" => {
                    let plan_id =
                        plan_id.ok_or_else(|| StorageError::new("proposal update lacks a plan"))?;
                    let expected = expected_row_revision
                        .ok_or_else(|| StorageError::new("proposal update lacks a revision"))?;
                    let input: NewPlan = parse_proposal_plan(&after_json)?;
                    if input.local_date.as_str() < today.as_str() {
                        return Err(StorageError::new(
                            "plan changes may only target today or later",
                        ));
                    }
                    ensure_coach_target(&transaction, &plan_id, expected, &today)?;
                    PlannerBatchChange::UpdatePlan {
                        plan_id,
                        input: PlanUpdate {
                            plan: input,
                            status: PlanStatus::Planned,
                        },
                        expected_row_revision: expected,
                    }
                }
                "move" => {
                    let plan_id =
                        plan_id.ok_or_else(|| StorageError::new("proposal move lacks a plan"))?;
                    let expected = expected_row_revision
                        .ok_or_else(|| StorageError::new("proposal move lacks a revision"))?;
                    let payload: serde_json::Value = after_json
                        .as_deref()
                        .ok_or_else(|| StorageError::new("proposal move lacks a target"))
                        .and_then(|value| {
                            serde_json::from_str(value)
                                .map_err(|error| StorageError::new(error.to_string()))
                        })?;
                    let local_date = payload
                        .get("localDate")
                        .and_then(serde_json::Value::as_str)
                        .ok_or_else(|| StorageError::new("proposal move lacks a date"))?
                        .to_owned();
                    let local_time = payload
                        .get("localTime")
                        .and_then(serde_json::Value::as_str)
                        .map(str::to_owned);
                    if local_date.as_str() < today.as_str() {
                        return Err(StorageError::new(
                            "plan changes may only target today or later",
                        ));
                    }
                    ensure_coach_target(&transaction, &plan_id, expected, &today)?;
                    PlannerBatchChange::MovePlan {
                        plan_id,
                        local_date,
                        local_time,
                        expected_row_revision: expected,
                    }
                }
                "delete" => {
                    let plan_id =
                        plan_id.ok_or_else(|| StorageError::new("proposal delete lacks a plan"))?;
                    let expected = expected_row_revision
                        .ok_or_else(|| StorageError::new("proposal delete lacks a revision"))?;
                    ensure_coach_target(&transaction, &plan_id, expected, &today)?;
                    PlannerBatchChange::DeletePlan {
                        plan_id,
                        expected_row_revision: expected,
                    }
                }
                other => {
                    return Err(StorageError::new(format!(
                        "unknown coach proposal operation: {other}"
                    )));
                }
            };
            match apply_batch_change(&transaction, normalize_batch_change(change)?, now)? {
                BatchChangeOutcome::Plan(plan, inverse) => {
                    plans.push(*plan);
                    inverses.push(inverse);
                }
                BatchChangeOutcome::Deleted(plan_id, inverse) => {
                    deleted_plan_ids.push(plan_id);
                    inverses.push(inverse);
                }
            }
        }
        for plan_id in plans.iter().map(|plan| &plan.id).chain(&deleted_plan_ids) {
            transaction.execute(
                "INSERT INTO coach_plan_lineage (plan_id, proposal_id, categories_json)
                 VALUES (?1, ?2, ?3) ON CONFLICT(plan_id, proposal_id) DO NOTHING",
                params![plan_id, proposal_id, lineage],
            )?;
        }
        let calendar_revision = current_revision + 1;
        transaction.execute(
            "UPDATE calendar_state SET calendar_revision = ?1, updated_at_utc = ?2
             WHERE singleton = 1",
            params![calendar_revision, now],
        )?;
        let response = CoachProposalApplication {
            proposal_id: proposal_id.to_owned(),
            calendar_revision,
            plans,
            deleted_plan_ids,
        };
        let response_json = serde_json::to_string(&response)
            .map_err(|error| StorageError::new(error.to_string()))?;
        let inverse_json = serde_json::to_string(&PlannerInverse::CoachBatch { inverses })
            .map_err(|error| StorageError::new(error.to_string()))?;
        transaction.execute(
            "INSERT INTO planner_idempotency(
                idempotency_key, operation, request_json, response_json, inverse_json, created_at_utc
             ) VALUES(?1, 'applyCoachProposal', ?2, ?3, ?4, ?5)",
            params![key, request_json, response_json, inverse_json, now],
        )?;
        transaction.execute(
            "UPDATE coach_proposals
             SET status = 'accepted', apply_idempotency_key = ?1, apply_calendar_revision = ?2,
                 apply_response_json = ?3, reviewed_at_utc = ?4
             WHERE id = ?5 AND status = 'pending'",
            params![key, calendar_revision, response_json, now, proposal_id],
        )?;
        transaction.commit()?;
        Ok(response)
    }

    /// Version-checked grouped undo for an accepted coach proposal.
    pub fn undo_coach_proposal(
        &self,
        proposal_id: &str,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<CoachProposalUndoResult, StorageError> {
        let key = validate_idempotency_key(idempotency_key)?;
        let request_json = serde_json::to_string(&(proposal_id, expected_calendar_revision))
            .map_err(|error| StorageError::new(error.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((stored_request, response)) = transaction
            .query_row(
                "SELECT request_json, response_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND operation = 'undoCoachProposal'",
                [key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?
        {
            if stored_request != request_json {
                return Err(StorageError::new(
                    "idempotency key was already used for a different request",
                ));
            }
            return serde_json::from_str(&response)
                .map_err(|error| StorageError::new(error.to_string()));
        }
        let current_revision: i64 = transaction.query_row(
            "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        let (status, apply_key): (String, Option<String>) = transaction
            .query_row(
                "SELECT status, apply_idempotency_key FROM coach_proposals WHERE id = ?1",
                [proposal_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("coach proposal was not found"))?;
        if status != "accepted" {
            return Err(StorageError::new(
                "coach proposal is not in an accepted state",
            ));
        }
        let apply_key =
            apply_key.ok_or_else(|| StorageError::new("coach proposal has no applied changes"))?;
        let inverse_json: String = transaction
            .query_row(
                "SELECT inverse_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND inverse_json IS NOT NULL AND undone_at_utc IS NULL",
                [&apply_key],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("coach proposal changes are unavailable for undo"))?;
        let inverse: PlannerInverse = serde_json::from_str(&inverse_json)
            .map_err(|error| StorageError::new(error.to_string()))?;
        let now = now_utc();
        apply_coach_batch_inverse(&transaction, inverse, now)?;
        transaction.execute(
            "UPDATE planner_idempotency SET undone_at_utc = ?1 WHERE idempotency_key = ?2",
            params![now, apply_key],
        )?;
        let calendar_revision = current_revision + 1;
        transaction.execute(
            "UPDATE calendar_state SET calendar_revision = ?1, updated_at_utc = ?2
             WHERE singleton = 1",
            params![calendar_revision, now],
        )?;
        transaction.execute(
            "UPDATE coach_proposals
             SET status = 'undone', undone_at_utc = ?1, undo_idempotency_key = ?2
             WHERE id = ?3 AND status = 'accepted'",
            params![now, key, proposal_id],
        )?;
        let response = CoachProposalUndoResult {
            proposal_id: proposal_id.to_owned(),
            calendar_revision,
        };
        let response_json = serde_json::to_string(&response)
            .map_err(|error| StorageError::new(error.to_string()))?;
        transaction.execute(
            "INSERT INTO planner_idempotency(
                idempotency_key, operation, request_json, response_json, created_at_utc
             ) VALUES(?1, 'undoCoachProposal', ?2, ?3, ?4)",
            params![key, request_json, response_json, now],
        )?;
        transaction.commit()?;
        Ok(response)
    }

    /// Owner rejection of a pending coach proposal.
    pub fn reject_coach_proposal(&self, proposal_id: &str) -> Result<(), StorageError> {
        let _guard = self.mutation_guard()?;
        let connection = self.connection()?;
        let changed = connection.execute(
            "UPDATE coach_proposals
             SET status = 'rejected', reviewed_at_utc = ?1
             WHERE id = ?2 AND status = 'pending'",
            params![now_utc(), proposal_id],
        )?;
        if changed == 0 {
            return Err(StorageError::new("coach proposal is not awaiting review"));
        }
        Ok(())
    }

    pub fn update_plan(
        &self,
        plan_id: &str,
        input: &PlanUpdate,
        expected_row_revision: i64,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<PlanMutationResult, StorageError> {
        let normalized = PlanUpdate {
            plan: validate_new_plan(&input.plan)?,
            status: input.status,
        };
        let key = validate_idempotency_key(idempotency_key)?;
        let request_json = serde_json::to_string(&(
            plan_id,
            expected_row_revision,
            expected_calendar_revision,
            &normalized,
        ))
        .map_err(|error| StorageError::new(error.to_string()))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((stored_request, response)) = transaction
            .query_row(
                "SELECT request_json, response_json FROM planner_idempotency
                 WHERE idempotency_key = ?1 AND operation = 'updatePlan'",
                [key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?
        {
            if stored_request != request_json {
                return Err(StorageError::new(
                    "idempotency key was already used for a different request",
                ));
            }
            return serde_json::from_str(&response)
                .map_err(|error| StorageError::new(error.to_string()));
        }
        let current_revision: i64 = transaction.query_row(
            "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        if current_revision != expected_calendar_revision {
            return Err(StorageError::new("calendar changed since it was loaded"));
        }
        let definition_id: String = transaction
            .query_row(
                "SELECT workout_definition_id FROM plans
                 WHERE id = ?1 AND row_revision = ?2 AND deleted = 0",
                params![plan_id, expected_row_revision],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("plan changed since it was loaded"))?;
        let previous = load_plan_by_id(&transaction, plan_id)?;
        if !previous.actuals.is_empty() && normalized.status != PlanStatus::Completed {
            return Err(StorageError::new(
                "a plan with linked actual activities must remain completed",
            ));
        }
        let previous_input = NewPlan {
            local_date: previous.local_date,
            local_time: previous.local_time,
            sport: previous.sport,
            title: previous.title,
            notes: previous.notes,
            target_rpe: previous.target_rpe,
            blocks: blocks_to_input(previous.blocks),
        };
        let previous_status = previous.status;
        let now = now_utc();
        transaction.execute(
            "UPDATE plans
             SET local_date = ?1, local_time = ?2, sport = ?3, title = ?4, notes = ?5,
                 target_rpe = ?6, status = ?7, row_revision = row_revision + 1,
                 updated_at_utc = ?8
             WHERE id = ?9",
            params![
                normalized.plan.local_date,
                normalized.plan.local_time,
                normalized.plan.sport,
                normalized.plan.title,
                normalized.plan.notes,
                normalized.plan.target_rpe,
                normalized.status.as_str(),
                now,
                plan_id,
            ],
        )?;
        transaction.execute(
            "DELETE FROM workout_items WHERE workout_definition_id = ?1",
            [&definition_id],
        )?;
        let blocks = insert_blocks(&transaction, &definition_id, &normalized.plan.blocks)?;
        let (target_duration_seconds, target_distance_m) = workout_totals(&blocks);
        let plan = plan_with_actuals(
            Plan {
                id: plan_id.to_owned(),
                local_date: normalized.plan.local_date,
                local_time: normalized.plan.local_time,
                sport: normalized.plan.sport,
                title: normalized.plan.title,
                notes: normalized.plan.notes,
                target_rpe: normalized.plan.target_rpe,
                status: normalized.status,
                row_revision: expected_row_revision + 1,
                target_duration_seconds,
                target_distance_m,
                blocks,
                actuals: Vec::new(),
                actual_duration_seconds: None,
                actual_distance_m: None,
                missing_duration_count: 0,
                missing_distance_count: 0,
                duration_delta_seconds: None,
                distance_delta_m: None,
                comparison_method_version: PLAN_COMPARISON_METHOD_VERSION.to_owned(),
                comparison_definition: PLAN_COMPARISON_DEFINITION.to_owned(),
            },
            load_plan_actuals(&transaction, plan_id)?,
        );
        let calendar_revision = current_revision + 1;
        transaction.execute(
            "UPDATE calendar_state SET calendar_revision = ?1, updated_at_utc = ?2
             WHERE singleton = 1",
            params![calendar_revision, now],
        )?;
        let response = PlanMutationResult {
            calendar_revision,
            plan,
        };
        let response_json = serde_json::to_string(&response)
            .map_err(|error| StorageError::new(error.to_string()))?;
        let inverse_json = serde_json::to_string(&PlannerInverse::RestorePlan {
            plan_id: plan_id.to_owned(),
            expected_row_revision: response.plan.row_revision,
            input: previous_input,
            status: previous_status,
        })
        .map_err(|error| StorageError::new(error.to_string()))?;
        transaction.execute(
            "INSERT INTO planner_idempotency(
                idempotency_key, operation, request_json, response_json, inverse_json, created_at_utc
             ) VALUES(?1, 'updatePlan', ?2, ?3, ?4, ?5)",
            params![key, request_json, response_json, inverse_json, now],
        )?;
        transaction.commit()?;
        Ok(response)
    }

    pub fn planner_calendar(
        &self,
        range_start: &str,
        range_end: &str,
    ) -> Result<PlannerCalendar, StorageError> {
        let start = validate_date(range_start)?;
        let end = validate_date(range_end)?;
        if end < start {
            return Err(StorageError::new("calendar range end precedes its start"));
        }
        let connection = self.connection()?;
        let calendar_revision = connection.query_row(
            "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        let mut statement = connection.prepare(
            "SELECT id, workout_definition_id, local_date, local_time, sport, title, notes,
                    target_rpe, status, row_revision
             FROM plans
             WHERE deleted = 0 AND local_date BETWEEN ?1 AND ?2
             ORDER BY local_date, local_time IS NULL, local_time, id",
        )?;
        let rows = statement
            .query_map(params![range_start, range_end], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<String>>(6)?,
                    row.get::<_, Option<i64>>(7)?,
                    row.get::<_, String>(8)?,
                    row.get::<_, i64>(9)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(statement);
        let mut plans = Vec::with_capacity(rows.len());
        for (
            id,
            definition_id,
            local_date,
            local_time,
            sport,
            title,
            notes,
            rpe,
            status,
            row_revision,
        ) in rows
        {
            let blocks = load_blocks(&connection, &definition_id)?;
            let (target_duration_seconds, target_distance_m) = workout_totals(&blocks);
            let actuals = load_plan_actuals(&connection, &id)?;
            plans.push(plan_with_actuals(
                Plan {
                    id,
                    local_date,
                    local_time,
                    sport,
                    title,
                    notes,
                    target_rpe: rpe,
                    status: PlanStatus::parse(&status)?,
                    row_revision,
                    target_duration_seconds,
                    target_distance_m,
                    blocks,
                    actuals: Vec::new(),
                    actual_duration_seconds: None,
                    actual_distance_m: None,
                    missing_duration_count: 0,
                    missing_distance_count: 0,
                    duration_delta_seconds: None,
                    distance_delta_m: None,
                    comparison_method_version: PLAN_COMPARISON_METHOD_VERSION.to_owned(),
                    comparison_definition: PLAN_COMPARISON_DEFINITION.to_owned(),
                },
                actuals,
            ));
        }
        let templates = load_templates(&connection)?;
        let manual_activities = load_manual_activities(&connection, range_start, range_end)?;
        let actual_activities = load_calendar_actuals(&connection, range_start, range_end)?;
        Ok(PlannerCalendar {
            weeks: weeks::by_week(&plans, &actual_activities)?,
            calendar_revision,
            plans,
            templates,
            manual_activities,
            actual_activities,
        })
    }
}

fn plan_provenance_known(
    connection: &rusqlite::Connection,
    plan_id: &str,
) -> Result<bool, StorageError> {
    Ok(connection
        .query_row(
            "SELECT provenance_known FROM plans WHERE id = ?1 AND deleted = 0",
            [plan_id],
            |row| row.get(0),
        )
        .optional()?
        .unwrap_or(false))
}

/// The consent dependencies for a shareable plan, or `None` if its provenance
/// or any active lineage is unknown, or a dependency is disabled.
pub(crate) fn coach_plan_shareable_categories(
    connection: &rusqlite::Connection,
    plan_id: &str,
    consent: &ConsentSnapshot,
) -> Result<Option<Vec<ConsentCategory>>, StorageError> {
    if !plan_provenance_known(connection, plan_id)? {
        return Ok(None);
    }
    let mut statement = connection.prepare(
        "SELECT l.categories_json FROM coach_plan_lineage l
         JOIN coach_proposals p ON p.id = l.proposal_id
         WHERE l.plan_id = ?1 AND (l.inherited = 1 OR p.status = 'accepted')",
    )?;
    let mut rows = statement.query([plan_id])?;
    let mut dependencies = Vec::new();
    while let Some(row) = rows.next()? {
        let payload: Option<String> = row.get(0)?;
        let Some(categories) = payload
            .as_deref()
            .and_then(|value| serde_json::from_str::<Vec<ConsentCategory>>(value).ok())
            .filter(|categories| !categories.is_empty())
        else {
            return Ok(None);
        };
        if categories
            .iter()
            .any(|category| !consent.is_enabled(*category))
        {
            return Ok(None);
        }
        dependencies.extend(categories);
    }
    Ok(Some(union_categories(&dependencies)))
}

pub(crate) fn load_plan_by_id(
    connection: &rusqlite::Connection,
    plan_id: &str,
) -> Result<Plan, StorageError> {
    let row = connection
        .query_row(
            "SELECT workout_definition_id, local_date, local_time, sport, title, notes,
                    target_rpe, status, row_revision
             FROM plans WHERE id = ?1 AND deleted = 0",
            [plan_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<i64>>(6)?,
                    row.get::<_, String>(7)?,
                    row.get::<_, i64>(8)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| StorageError::new("plan was not found"))?;
    let blocks = load_blocks(connection, &row.0)?;
    let (target_duration_seconds, target_distance_m) = workout_totals(&blocks);
    let actuals = load_plan_actuals(connection, plan_id)?;
    Ok(plan_with_actuals(
        Plan {
            id: plan_id.to_owned(),
            local_date: row.1,
            local_time: row.2,
            sport: row.3,
            title: row.4,
            notes: row.5,
            target_rpe: row.6,
            status: PlanStatus::parse(&row.7)?,
            row_revision: row.8,
            target_duration_seconds,
            target_distance_m,
            blocks,
            actuals: Vec::new(),
            actual_duration_seconds: None,
            actual_distance_m: None,
            missing_duration_count: 0,
            missing_distance_count: 0,
            duration_delta_seconds: None,
            distance_delta_m: None,
            comparison_method_version: PLAN_COMPARISON_METHOD_VERSION.to_owned(),
            comparison_definition: PLAN_COMPARISON_DEFINITION.to_owned(),
        },
        actuals,
    ))
}

// Resolve with the original offset or the zone at the time of the run.
// Never reinterpret an old workout with the phone's current timezone.
fn recording_clock(start: i64, data: &str) -> Option<String> {
    let utc = chrono::DateTime::from_timestamp(start, 0)?;
    let source: serde_json::Value = serde_json::from_str(data).ok()?;
    if let Some(minutes) = source.get("offset_minutes").and_then(|n| n.as_i64()) {
        let seconds = i32::try_from(minutes.checked_mul(60)?).ok()?;
        return Some(
            utc.with_timezone(&chrono::FixedOffset::east_opt(seconds)?)
                .format("%H:%M")
                .to_string(),
        );
    }
    let zone = source
        .get("timezone")?
        .as_str()?
        .parse::<chrono_tz::Tz>()
        .ok()?;
    Some(utc.with_timezone(&zone).format("%H:%M").to_string())
}

#[test]
fn journal_uses_the_recorded_offset_or_historical_zone() {
    assert_eq!(
        recording_clock(0, r#"{"kind":"fitOffset","offset_minutes":-30}"#).as_deref(),
        Some("23:30")
    );
    assert_eq!(
        recording_clock(
            0,
            r#"{"kind":"libraryTimezone","timezone":"Europe/Madrid"}"#
        )
        .as_deref(),
        Some("01:00")
    );
    assert!(recording_clock(0, "{}").is_none());
}

pub(crate) fn load_calendar_actuals(
    connection: &rusqlite::Connection,
    range_start: &str,
    range_end: &str,
) -> Result<Vec<CalendarActualActivity>, StorageError> {
    let mut statement = connection.prepare(&format!(
        "WITH journal AS ({})
         SELECT j.activity_id, j.origin, j.local_date, j.local_time, j.sport, j.distance_m,
                j.duration_seconds, j.session_rpe, j.note, link.plan_id, j.start_time_utc, j.local_date_source_json
         FROM journal j LEFT JOIN plan_actual_links link ON link.activity_id = j.activity_id
         WHERE j.local_date BETWEEN ?1 AND ?2",
        crate::storage::activities::TRAINING_SESSIONS
    ))?;
    let mut actuals = statement
        .query_map(params![range_start, range_end], |row| {
            Ok(CalendarActualActivity {
                activity_id: row.get(0)?,
                origin: row.get(1)?,
                local_date: row.get(2)?,
                local_time: match row.get::<_, Option<i64>>(10)? {
                    Some(start) => recording_clock(start, &row.get::<_, String>(11)?),
                    None => row.get(3)?,
                },
                sport: row.get(4)?,
                distance_m: row.get(5)?,
                duration_seconds: row.get(6)?,
                session_rpe: row.get(7)?,
                note: row.get(8)?,
                linked_plan_id: row.get(9)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    // Recorded times are only known here, so SQL cannot order them.
    actuals.sort_by(|a, b| {
        a.local_date
            .cmp(&b.local_date)
            .then_with(|| a.local_time.is_none().cmp(&b.local_time.is_none()))
            .then_with(|| a.local_time.cmp(&b.local_time))
            .then_with(|| a.activity_id.cmp(&b.activity_id))
    });
    Ok(actuals)
}

fn load_plan_actuals(
    connection: &rusqlite::Connection,
    plan_id: &str,
) -> Result<Vec<PlanActual>, StorageError> {
    let mut statement = connection.prepare(
        "SELECT activity_id, local_date, sport, distance_m, duration_seconds
         FROM (
             SELECT link.activity_id, s.local_date, s.sport, s.distance_m,
                    coalesce(s.timer_seconds,s.elapsed_seconds) AS duration_seconds, link.linked_at_utc
             FROM plan_actual_links link
             JOIN activities a ON a.id = link.activity_id
             JOIN source_sessions s ON s.id = a.selected_source_session_id
             WHERE link.plan_id = ?1 AND a.library_status = 'active' AND a.duplicate_status='clear'
               AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)
             UNION ALL
             SELECT link.activity_id, m.local_date, m.sport, m.distance_m,
                    m.duration_seconds, link.linked_at_utc
             FROM plan_actual_links link
             JOIN manual_activities m ON m.id = link.activity_id
             WHERE link.plan_id = ?1 AND m.removed = 0 AND m.replaced = 0
         ) ORDER BY linked_at_utc, activity_id",
    )?;
    statement
        .query_map([plan_id], |row| {
            Ok(PlanActual {
                activity_id: row.get(0)?,
                local_date: row.get(1)?,
                sport: row.get(2)?,
                distance_m: row.get(3)?,
                duration_seconds: row.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()
        .map_err(StorageError::from)
}

fn plan_with_actuals(mut plan: Plan, actuals: Vec<PlanActual>) -> Plan {
    let missing_duration_count = actuals
        .iter()
        .filter(|actual| actual.duration_seconds.is_none())
        .count();
    let missing_distance_count = actuals
        .iter()
        .filter(|actual| actual.distance_m.is_none())
        .count();
    let known_duration = actuals.iter().filter_map(|actual| actual.duration_seconds);
    let known_distance = actuals.iter().filter_map(|actual| actual.distance_m);
    let duration_values = known_duration.collect::<Vec<_>>();
    let distance_values = known_distance.collect::<Vec<_>>();
    let actual_duration_seconds =
        (!duration_values.is_empty()).then(|| duration_values.into_iter().sum::<f64>());
    let actual_distance_m =
        (!distance_values.is_empty()).then(|| distance_values.into_iter().sum::<f64>());
    plan.duration_delta_seconds = if missing_duration_count == 0 {
        actual_duration_seconds
            .zip(plan.target_duration_seconds)
            .map(|(actual, target)| actual - target)
    } else {
        None
    };
    plan.distance_delta_m = if missing_distance_count == 0 {
        actual_distance_m
            .zip(plan.target_distance_m)
            .map(|(actual, target)| actual - target)
    } else {
        None
    };
    plan.actuals = actuals;
    plan.actual_duration_seconds = actual_duration_seconds;
    plan.actual_distance_m = actual_distance_m;
    plan.missing_duration_count = missing_duration_count;
    plan.missing_distance_count = missing_distance_count;
    plan
}

fn load_manual_activities(
    connection: &rusqlite::Connection,
    range_start: &str,
    range_end: &str,
) -> Result<Vec<ManualActivity>, StorageError> {
    let mut statement = connection.prepare(
        "SELECT id, local_date, local_time, sport, duration_seconds, distance_m,
                session_rpe, note, shoe_id, row_revision
         FROM manual_activities
         WHERE removed = 0 AND replaced = 0 AND local_date BETWEEN ?1 AND ?2
         ORDER BY local_date, local_time IS NULL, local_time, id",
    )?;
    statement
        .query_map(params![range_start, range_end], |row| {
            Ok(ManualActivity {
                id: row.get(0)?,
                local_date: row.get(1)?,
                local_time: row.get(2)?,
                sport: row.get(3)?,
                duration_seconds: row.get(4)?,
                distance_m: row.get(5)?,
                session_rpe: row.get(6)?,
                note: row.get(7)?,
                shoe_id: row.get(8)?,
                row_revision: row.get(9)?,
                origin: "manual".to_owned(),
            })
        })?
        .collect::<Result<Vec<_>, _>>()
        .map_err(StorageError::from)
}

fn blocks_to_input(blocks: Vec<WorkoutBlock>) -> Vec<WorkoutBlockInput> {
    blocks
        .into_iter()
        .map(|block| WorkoutBlockInput {
            repeat_count: block.repeat_count,
            steps: block
                .steps
                .into_iter()
                .map(|step| WorkoutStepInput {
                    role: step.role,
                    target_kind: step.target_kind,
                    target_value: step.target_value,
                    intensity_kind: step.intensity_kind,
                    intensity_low: step.intensity_low,
                    intensity_high: step.intensity_high,
                })
                .collect(),
        })
        .collect()
}

fn load_templates(connection: &rusqlite::Connection) -> Result<Vec<PlanTemplate>, StorageError> {
    let mut statement = connection.prepare(
        "SELECT id, workout_definition_id, name, sport, title, notes, target_rpe, row_revision
         FROM plan_templates WHERE archived = 0 ORDER BY name, id",
    )?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, Option<i64>>(6)?,
                row.get::<_, i64>(7)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(statement);
    rows.into_iter()
        .map(
            |(id, definition_id, name, sport, title, notes, target_rpe, row_revision)| {
                let blocks = load_blocks(connection, &definition_id)?;
                let (target_duration_seconds, target_distance_m) = workout_totals(&blocks);
                Ok(PlanTemplate {
                    id,
                    name,
                    sport,
                    title,
                    notes,
                    target_rpe,
                    row_revision,
                    target_duration_seconds,
                    target_distance_m,
                    blocks,
                })
            },
        )
        .collect()
}

fn validate_new_plan(input: &NewPlan) -> Result<NewPlan, StorageError> {
    validate_date(&input.local_date)?;
    let local_time = clean_time(&input.local_time)?;
    let sport = input.sport.trim().to_ascii_lowercase();
    if sport.is_empty() {
        return Err(StorageError::new("plan sport is required"));
    }
    if input
        .target_rpe
        .is_some_and(|value| !(0..=10).contains(&value))
    {
        return Err(StorageError::new("target RPE must be from 0 to 10"));
    }
    if input.blocks.is_empty() || input.blocks.len() > 30 {
        return Err(StorageError::new(
            "a plan requires one to 30 workout blocks",
        ));
    }
    let mut step_count = 0_usize;
    for block in &input.blocks {
        let repeated = block.repeat_count.is_some();
        if repeated && !(2..=50).contains(&block.repeat_count.unwrap_or_default()) {
            return Err(StorageError::new("repeat count must be from 2 to 50"));
        }
        if block.steps.is_empty() || (!repeated && block.steps.len() != 1) {
            return Err(StorageError::new(
                "a normal block has one step and a repeat group has one or more steps",
            ));
        }
        step_count += block.steps.len();
        for step in &block.steps {
            validate_step(step)?;
        }
    }
    if step_count > 30 {
        return Err(StorageError::new(
            "a plan supports at most 30 workout steps",
        ));
    }
    Ok(NewPlan {
        local_date: input.local_date.clone(),
        local_time,
        sport,
        title: clean_optional(&input.title, 200, "plan title")?,
        notes: clean_optional(&input.notes, 10_000, "plan notes")?,
        target_rpe: input.target_rpe,
        blocks: input.blocks.clone(),
    })
}

fn validate_step(step: &WorkoutStepInput) -> Result<(), StorageError> {
    if !step.target_value.is_finite() || step.target_value <= 0.0 {
        return Err(StorageError::new("workout target must be positive"));
    }
    match step.intensity_kind {
        None => {
            if step.intensity_low.is_some() || step.intensity_high.is_some() {
                return Err(StorageError::new(
                    "intensity bounds require an intensity kind",
                ));
            }
        }
        Some(kind) => {
            let (Some(low), Some(high)) = (step.intensity_low, step.intensity_high) else {
                return Err(StorageError::new("intensity requires both bounds"));
            };
            if !low.is_finite() || !high.is_finite() || low <= 0.0 || high < low {
                return Err(StorageError::new("intensity bounds are invalid"));
            }
            if kind == StepIntensityKind::HeartRateZone
                && (low != high || low.fract() != 0.0 || !(1.0..=5.0).contains(&low))
            {
                return Err(StorageError::new(
                    "heart-rate zone must be one through five",
                ));
            }
        }
    }
    Ok(())
}

fn clean_time(value: &Option<String>) -> Result<Option<String>, StorageError> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| {
            NaiveTime::parse_from_str(value, "%H:%M")
                .map(|_| value.to_owned())
                .map_err(|_| StorageError::new("local time must be HH:MM"))
        })
        .transpose()
}

fn validate_date(value: &str) -> Result<NaiveDate, StorageError> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map_err(|_| StorageError::new("date must be a real YYYY-MM-DD calendar date"))
}

fn clean_optional(
    value: &Option<String>,
    max_chars: usize,
    label: &str,
) -> Result<Option<String>, StorageError> {
    let value = value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if value.is_some_and(|value| value.chars().count() > max_chars) {
        return Err(StorageError::new(format!("{label} is too long")));
    }
    Ok(value.map(str::to_owned))
}

fn validate_idempotency_key(value: &str) -> Result<&str, StorageError> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > 200 {
        return Err(StorageError::new(
            "idempotency key must contain one to 200 characters",
        ));
    }
    Ok(value)
}

fn random_id(transaction: &rusqlite::Transaction<'_>) -> Result<String, StorageError> {
    transaction
        .query_row("SELECT lower(hex(randomblob(16)))", [], |row| row.get(0))
        .map_err(StorageError::from)
}

fn parse_proposal_plan(after_json: &Option<String>) -> Result<NewPlan, StorageError> {
    let value = after_json
        .as_deref()
        .ok_or_else(|| StorageError::new("proposal change lacks its plan payload"))?;
    serde_json::from_str(value).map_err(|error| StorageError::new(error.to_string()))
}

/// Coach proposals may only touch planned, unlinked entries dated today or later.
fn ensure_coach_target(
    transaction: &rusqlite::Transaction<'_>,
    plan_id: &str,
    expected_row_revision: i64,
    today: &str,
) -> Result<(), StorageError> {
    let plan = load_plan_by_id(transaction, plan_id)?;
    if plan.row_revision != expected_row_revision {
        return Err(StorageError::new("plan changed since it was loaded"));
    }
    if plan.status != PlanStatus::Planned {
        return Err(StorageError::new(
            "only planned entries can be changed by a coach proposal",
        ));
    }
    if !plan.actuals.is_empty() {
        return Err(StorageError::new(
            "entries with linked actual activities cannot be changed",
        ));
    }
    if plan.local_date.as_str() < today {
        return Err(StorageError::new(
            "plan changes may only target today or later",
        ));
    }
    Ok(())
}

fn apply_coach_batch_inverse(
    transaction: &rusqlite::Transaction<'_>,
    inverse: PlannerInverse,
    now: i64,
) -> Result<(), StorageError> {
    let PlannerInverse::CoachBatch { inverses } = inverse else {
        return Err(StorageError::new("coach proposal inverse is invalid"));
    };
    for inverse in inverses.into_iter().rev() {
        match inverse {
            PlannerInverse::DeletePlan {
                plan_id,
                expected_row_revision,
            } => {
                let changed = transaction.execute(
                    "UPDATE plans
                     SET deleted = 1, row_revision = row_revision + 1, updated_at_utc = ?1
                     WHERE id = ?2 AND row_revision = ?3 AND deleted = 0",
                    params![now, plan_id, expected_row_revision],
                )?;
                if changed == 0 {
                    return Err(StorageError::new(
                        "coach proposal undo conflicts with a later edit",
                    ));
                }
            }
            PlannerInverse::RestorePlan {
                plan_id,
                expected_row_revision,
                input,
                status,
            } => {
                let definition_id: String = transaction
                    .query_row(
                        "SELECT workout_definition_id FROM plans
                         WHERE id = ?1 AND row_revision = ?2 AND deleted = 0",
                        params![plan_id, expected_row_revision],
                        |row| row.get(0),
                    )
                    .optional()?
                    .ok_or_else(|| {
                        StorageError::new("coach proposal undo conflicts with a later edit")
                    })?;
                transaction.execute(
                    "UPDATE plans
                     SET local_date = ?1, local_time = ?2, sport = ?3, title = ?4,
                         notes = ?5, target_rpe = ?6, status = ?7,
                         row_revision = row_revision + 1, updated_at_utc = ?8
                     WHERE id = ?9 AND row_revision = ?10 AND deleted = 0",
                    params![
                        input.local_date,
                        input.local_time,
                        input.sport,
                        input.title,
                        input.notes,
                        input.target_rpe,
                        status.as_str(),
                        now,
                        plan_id,
                        expected_row_revision,
                    ],
                )?;
                transaction.execute(
                    "DELETE FROM workout_items WHERE workout_definition_id = ?1",
                    [&definition_id],
                )?;
                insert_blocks(transaction, &definition_id, &input.blocks)?;
            }
            PlannerInverse::RestoreDeletedPlan {
                plan_id,
                expected_row_revision,
                actual_activity_ids,
            } => {
                let changed = transaction.execute(
                    "UPDATE plans
                     SET deleted = 0, row_revision = row_revision + 1, updated_at_utc = ?1
                     WHERE id = ?2 AND row_revision = ?3 AND deleted = 1",
                    params![now, plan_id, expected_row_revision],
                )?;
                if changed == 0 {
                    return Err(StorageError::new(
                        "coach proposal undo conflicts with a later edit",
                    ));
                }
                for activity_id in actual_activity_ids {
                    transaction.execute(
                        "INSERT INTO plan_actual_links(plan_id, activity_id, linked_at_utc)
                         VALUES(?1, ?2, ?3)",
                        params![plan_id, activity_id, now],
                    )?;
                    crate::execution::capture(transaction, &plan_id, &activity_id, false)?;
                }
            }
            _ => {
                return Err(StorageError::new(
                    "coach proposal inverse contains an unsupported change",
                ));
            }
        }
    }
    Ok(())
}

fn normalize_batch_change(change: PlannerBatchChange) -> Result<PlannerBatchChange, StorageError> {
    match change {
        PlannerBatchChange::CreatePlan(input) => {
            Ok(PlannerBatchChange::CreatePlan(validate_new_plan(&input)?))
        }
        PlannerBatchChange::CopyPlan {
            source_plan_id,
            expected_row_revision,
            local_date,
        } => {
            if source_plan_id.trim().is_empty() || expected_row_revision < 1 {
                return Err(StorageError::new(
                    "plan copy requires a source and row revision",
                ));
            }
            validate_date(&local_date)?;
            Ok(PlannerBatchChange::CopyPlan {
                source_plan_id,
                expected_row_revision,
                local_date,
            })
        }
        PlannerBatchChange::UpdatePlan {
            plan_id,
            input,
            expected_row_revision,
        } => {
            if plan_id.trim().is_empty() || expected_row_revision < 1 {
                return Err(StorageError::new(
                    "plan update requires a plan and its row revision",
                ));
            }
            let input = PlanUpdate {
                plan: validate_new_plan(&input.plan)?,
                status: input.status,
            };
            Ok(PlannerBatchChange::UpdatePlan {
                plan_id,
                input,
                expected_row_revision,
            })
        }
        PlannerBatchChange::MovePlan {
            plan_id,
            local_date,
            local_time,
            expected_row_revision,
        } => {
            if plan_id.trim().is_empty() || expected_row_revision < 1 {
                return Err(StorageError::new(
                    "plan move requires a plan and its row revision",
                ));
            }
            validate_date(&local_date)?;
            let local_time = clean_time(&local_time)?;
            Ok(PlannerBatchChange::MovePlan {
                plan_id,
                local_date,
                local_time,
                expected_row_revision,
            })
        }
        PlannerBatchChange::DeletePlan {
            plan_id,
            expected_row_revision,
        } => {
            if plan_id.trim().is_empty() || expected_row_revision < 1 {
                return Err(StorageError::new(
                    "plan deletion requires a plan and its row revision",
                ));
            }
            Ok(PlannerBatchChange::DeletePlan {
                plan_id,
                expected_row_revision,
            })
        }
    }
}

enum BatchChangeOutcome {
    Plan(Box<Plan>, PlannerInverse),
    Deleted(String, PlannerInverse),
}

fn apply_batch_change(
    transaction: &rusqlite::Transaction<'_>,
    change: PlannerBatchChange,
    now: i64,
) -> Result<BatchChangeOutcome, StorageError> {
    match change {
        PlannerBatchChange::CreatePlan(input) => {
            let plan = insert_new_plan(transaction, input, now, true)?;
            let inverse = PlannerInverse::DeletePlan {
                plan_id: plan.id.clone(),
                expected_row_revision: plan.row_revision,
            };
            Ok(BatchChangeOutcome::Plan(Box::new(plan), inverse))
        }
        PlannerBatchChange::CopyPlan {
            source_plan_id,
            expected_row_revision,
            local_date,
        } => {
            let source = load_plan_by_id(transaction, &source_plan_id)?;
            if source.row_revision != expected_row_revision || source.local_date == local_date {
                return Err(StorageError::new(
                    "source changed or copy date is unchanged",
                ));
            }
            let input = NewPlan {
                local_date,
                local_time: source.local_time,
                sport: source.sport,
                title: source.title,
                notes: source.notes,
                target_rpe: source.target_rpe,
                blocks: blocks_to_input(source.blocks),
            };
            let plan = insert_plan_with_source(
                transaction,
                validate_new_plan(&input)?,
                now,
                Some(&source_plan_id),
            )?;
            let inverse = PlannerInverse::DeletePlan {
                plan_id: plan.id.clone(),
                expected_row_revision: plan.row_revision,
            };
            Ok(BatchChangeOutcome::Plan(Box::new(plan), inverse))
        }
        PlannerBatchChange::UpdatePlan {
            plan_id,
            input,
            expected_row_revision,
        } => {
            let (plan, inverse) = apply_plan_edit(
                transaction,
                &plan_id,
                input.plan,
                input.status,
                expected_row_revision,
                now,
            )?;
            Ok(BatchChangeOutcome::Plan(Box::new(plan), inverse))
        }
        PlannerBatchChange::MovePlan {
            plan_id,
            local_date,
            local_time,
            expected_row_revision,
        } => {
            let previous = load_plan_by_id(transaction, &plan_id)?;
            let input = NewPlan {
                local_date,
                local_time,
                sport: previous.sport.clone(),
                title: previous.title.clone(),
                notes: previous.notes.clone(),
                target_rpe: previous.target_rpe,
                blocks: blocks_to_input(previous.blocks.clone()),
            };
            let (plan, inverse) = apply_plan_edit(
                transaction,
                &plan_id,
                input,
                previous.status,
                expected_row_revision,
                now,
            )?;
            Ok(BatchChangeOutcome::Plan(Box::new(plan), inverse))
        }
        PlannerBatchChange::DeletePlan {
            plan_id,
            expected_row_revision,
        } => {
            let actual_activity_ids = {
                let mut statement = transaction.prepare(
                    "SELECT activity_id FROM plan_actual_links
                     WHERE plan_id = ?1 ORDER BY linked_at_utc, activity_id",
                )?;
                statement
                    .query_map([&plan_id], |row| row.get::<_, String>(0))?
                    .collect::<Result<Vec<_>, _>>()?
            };
            let changed = transaction.execute(
                "UPDATE plans
                 SET deleted = 1, row_revision = row_revision + 1, updated_at_utc = ?1
                 WHERE id = ?2 AND row_revision = ?3 AND deleted = 0",
                params![now, plan_id, expected_row_revision],
            )?;
            if changed == 0 {
                return Err(StorageError::new("plan changed since it was loaded"));
            }
            transaction.execute(
                "DELETE FROM plan_actual_links WHERE plan_id = ?1",
                [&plan_id],
            )?;
            let inverse = PlannerInverse::RestoreDeletedPlan {
                plan_id: plan_id.clone(),
                expected_row_revision: expected_row_revision + 1,
                actual_activity_ids,
            };
            Ok(BatchChangeOutcome::Deleted(plan_id, inverse))
        }
    }
}

fn apply_plan_edit(
    transaction: &rusqlite::Transaction<'_>,
    plan_id: &str,
    input: NewPlan,
    status: PlanStatus,
    expected_row_revision: i64,
    now: i64,
) -> Result<(Plan, PlannerInverse), StorageError> {
    let definition_id: String = transaction
        .query_row(
            "SELECT workout_definition_id FROM plans
             WHERE id = ?1 AND row_revision = ?2 AND deleted = 0",
            params![plan_id, expected_row_revision],
            |row| row.get(0),
        )
        .optional()?
        .ok_or_else(|| StorageError::new("plan changed since it was loaded"))?;
    let previous = load_plan_by_id(transaction, plan_id)?;
    if !previous.actuals.is_empty() && status != PlanStatus::Completed {
        return Err(StorageError::new(
            "a plan with linked actual activities must remain completed",
        ));
    }
    let previous_input = NewPlan {
        local_date: previous.local_date.clone(),
        local_time: previous.local_time.clone(),
        sport: previous.sport.clone(),
        title: previous.title.clone(),
        notes: previous.notes.clone(),
        target_rpe: previous.target_rpe,
        blocks: blocks_to_input(previous.blocks.clone()),
    };
    let previous_status = previous.status;
    transaction.execute(
        "UPDATE plans
         SET local_date = ?1, local_time = ?2, sport = ?3, title = ?4, notes = ?5,
             target_rpe = ?6, status = ?7, row_revision = row_revision + 1,
             updated_at_utc = ?8
         WHERE id = ?9",
        params![
            input.local_date,
            input.local_time,
            input.sport,
            input.title,
            input.notes,
            input.target_rpe,
            status.as_str(),
            now,
            plan_id,
        ],
    )?;
    transaction.execute(
        "DELETE FROM workout_items WHERE workout_definition_id = ?1",
        [&definition_id],
    )?;
    let blocks = insert_blocks(transaction, &definition_id, &input.blocks)?;
    let (target_duration_seconds, target_distance_m) = workout_totals(&blocks);
    let plan = plan_with_actuals(
        Plan {
            id: plan_id.to_owned(),
            local_date: input.local_date,
            local_time: input.local_time,
            sport: input.sport,
            title: input.title,
            notes: input.notes,
            target_rpe: input.target_rpe,
            status,
            row_revision: expected_row_revision + 1,
            target_duration_seconds,
            target_distance_m,
            blocks,
            actuals: Vec::new(),
            actual_duration_seconds: None,
            actual_distance_m: None,
            missing_duration_count: 0,
            missing_distance_count: 0,
            duration_delta_seconds: None,
            distance_delta_m: None,
            comparison_method_version: PLAN_COMPARISON_METHOD_VERSION.to_owned(),
            comparison_definition: PLAN_COMPARISON_DEFINITION.to_owned(),
        },
        load_plan_actuals(transaction, plan_id)?,
    );
    let inverse = PlannerInverse::RestorePlan {
        plan_id: plan_id.to_owned(),
        expected_row_revision: plan.row_revision,
        input: previous_input,
        status: previous_status,
    };
    Ok((plan, inverse))
}

/// Collapses per-change inverses into the most specific grouped inverse.
fn batch_inverse(inverses: Vec<PlannerInverse>) -> PlannerInverse {
    if inverses.len() == 1 {
        return inverses.into_iter().next().expect("one inverse");
    }
    let all_deletes = inverses
        .iter()
        .all(|inverse| matches!(inverse, PlannerInverse::DeletePlan { .. }));
    if all_deletes {
        return PlannerInverse::DeletePlans {
            plans: inverses
                .into_iter()
                .map(|inverse| match inverse {
                    PlannerInverse::DeletePlan {
                        plan_id,
                        expected_row_revision,
                    } => (plan_id, expected_row_revision),
                    _ => unreachable!("checked above"),
                })
                .collect(),
        };
    }
    PlannerInverse::CoachBatch { inverses }
}

// Both single and repeated copies retain the original Coach consent requirements.
fn insert_plan_with_source(
    transaction: &rusqlite::Transaction<'_>,
    input: NewPlan,
    now: i64,
    source_plan_id: Option<&str>,
) -> Result<Plan, StorageError> {
    let provenance_known = match source_plan_id {
        Some(source) => plan_provenance_known(transaction, source)?,
        None => true,
    };
    let plan = insert_new_plan(transaction, input, now, provenance_known)?;
    if let Some(source_plan_id) = source_plan_id {
        transaction.execute(
            "INSERT INTO coach_plan_lineage (plan_id, proposal_id, categories_json, inherited)
                 SELECT ?1, l.proposal_id, l.categories_json, 1
                 FROM coach_plan_lineage l JOIN coach_proposals p ON p.id = l.proposal_id
                 WHERE l.plan_id = ?2 AND (l.inherited = 1 OR p.status = 'accepted')",
            params![plan.id, source_plan_id],
        )?;
    }
    Ok(plan)
}

fn insert_new_plan(
    transaction: &rusqlite::Transaction<'_>,
    input: NewPlan,
    now: i64,
    provenance_known: bool,
) -> Result<Plan, StorageError> {
    let id = random_id(transaction)?;
    let workout_definition_id = random_id(transaction)?;
    transaction.execute(
        "INSERT INTO workout_definitions(id, created_at_utc) VALUES(?1, ?2)",
        params![workout_definition_id, now],
    )?;
    transaction.execute(
        "INSERT INTO plans(
            id, workout_definition_id, local_date, local_time, sport, title, notes,
            target_rpe, status, row_revision, deleted, created_at_utc, updated_at_utc,
            provenance_known
         ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'planned', 1, 0, ?9, ?9, ?10)",
        params![
            id,
            workout_definition_id,
            input.local_date,
            input.local_time,
            input.sport,
            input.title,
            input.notes,
            input.target_rpe,
            now,
            provenance_known,
        ],
    )?;
    let blocks = insert_blocks(transaction, &workout_definition_id, &input.blocks)?;
    let (target_duration_seconds, target_distance_m) = workout_totals(&blocks);
    Ok(Plan {
        id,
        local_date: input.local_date,
        local_time: input.local_time,
        sport: input.sport,
        title: input.title,
        notes: input.notes,
        target_rpe: input.target_rpe,
        status: PlanStatus::Planned,
        row_revision: 1,
        target_duration_seconds,
        target_distance_m,
        blocks,
        actuals: Vec::new(),
        actual_duration_seconds: None,
        actual_distance_m: None,
        missing_duration_count: 0,
        missing_distance_count: 0,
        duration_delta_seconds: None,
        distance_delta_m: None,
        comparison_method_version: PLAN_COMPARISON_METHOD_VERSION.to_owned(),
        comparison_definition: PLAN_COMPARISON_DEFINITION.to_owned(),
    })
}

fn insert_blocks(
    transaction: &rusqlite::Transaction<'_>,
    definition_id: &str,
    inputs: &[WorkoutBlockInput],
) -> Result<Vec<WorkoutBlock>, StorageError> {
    let mut output = Vec::with_capacity(inputs.len());
    for (ordinal, block) in inputs.iter().enumerate() {
        let block_id = random_id(transaction)?;
        if let Some(repeat_count) = block.repeat_count {
            transaction.execute(
                "INSERT INTO workout_items(
                    id, workout_definition_id, parent_repeat_id, ordinal, kind, repeat_count
                 ) VALUES(?1, ?2, NULL, ?3, 'repeat', ?4)",
                params![block_id, definition_id, ordinal as i64, repeat_count],
            )?;
        }
        let mut steps = Vec::with_capacity(block.steps.len());
        for (step_ordinal, step) in block.steps.iter().enumerate() {
            let step_id = if block.repeat_count.is_some() {
                random_id(transaction)?
            } else {
                block_id.clone()
            };
            transaction.execute(
                "INSERT INTO workout_items(
                    id, workout_definition_id, parent_repeat_id, ordinal, kind, role,
                    target_kind, target_value, intensity_kind, intensity_low, intensity_high
                 ) VALUES(?1, ?2, ?3, ?4, 'step', ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    step_id,
                    definition_id,
                    block.repeat_count.map(|_| block_id.as_str()),
                    if block.repeat_count.is_some() {
                        step_ordinal
                    } else {
                        ordinal
                    } as i64,
                    step.role.as_str(),
                    step.target_kind.as_str(),
                    step.target_value,
                    step.intensity_kind.map(StepIntensityKind::as_str),
                    step.intensity_low,
                    step.intensity_high,
                ],
            )?;
            steps.push(WorkoutStep {
                id: step_id,
                role: step.role,
                target_kind: step.target_kind,
                target_value: step.target_value,
                intensity_kind: step.intensity_kind,
                intensity_low: step.intensity_low,
                intensity_high: step.intensity_high,
            });
        }
        output.push(WorkoutBlock {
            id: block_id,
            repeat_count: block.repeat_count,
            steps,
        });
    }
    Ok(output)
}

pub(crate) fn load_blocks(
    connection: &rusqlite::Connection,
    definition_id: &str,
) -> Result<Vec<WorkoutBlock>, StorageError> {
    let mut top_statement = connection.prepare(
        "SELECT id, kind, repeat_count, role, target_kind, target_value,
                intensity_kind, intensity_low, intensity_high
         FROM workout_items
         WHERE workout_definition_id = ?1 AND parent_repeat_id IS NULL
         ORDER BY ordinal, id",
    )?;
    let top = top_statement
        .query_map([definition_id], workout_item_from_row)?
        .collect::<Result<Vec<_>, _>>()?;
    drop(top_statement);
    let mut blocks = Vec::with_capacity(top.len());
    for item in top {
        match item {
            StoredWorkoutItem::Step(step) => blocks.push(WorkoutBlock {
                id: step.id.clone(),
                repeat_count: None,
                steps: vec![step],
            }),
            StoredWorkoutItem::Repeat { id, repeat_count } => {
                let mut child_statement = connection.prepare(
                    "SELECT id, kind, repeat_count, role, target_kind, target_value,
                            intensity_kind, intensity_low, intensity_high
                     FROM workout_items
                     WHERE workout_definition_id = ?1 AND parent_repeat_id = ?2
                     ORDER BY ordinal, id",
                )?;
                let children = child_statement
                    .query_map(params![definition_id, id], workout_item_from_row)?
                    .map(|row| match row? {
                        StoredWorkoutItem::Step(step) => Ok(step),
                        StoredWorkoutItem::Repeat { .. } => Err(rusqlite::Error::InvalidQuery),
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                blocks.push(WorkoutBlock {
                    id,
                    repeat_count: Some(repeat_count),
                    steps: children,
                });
            }
        }
    }
    Ok(blocks)
}

enum StoredWorkoutItem {
    Step(WorkoutStep),
    Repeat { id: String, repeat_count: u32 },
}

fn workout_item_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<StoredWorkoutItem> {
    let id: String = row.get(0)?;
    let kind: String = row.get(1)?;
    if kind == "repeat" {
        return Ok(StoredWorkoutItem::Repeat {
            id,
            repeat_count: u32::try_from(row.get::<_, i64>(2)?).unwrap_or_default(),
        });
    }
    let role: String = row.get(3)?;
    let target_kind: String = row.get(4)?;
    let intensity_kind: Option<String> = row.get(6)?;
    Ok(StoredWorkoutItem::Step(WorkoutStep {
        id,
        role: StepRole::parse(&role).map_err(|_| rusqlite::Error::InvalidQuery)?,
        target_kind: StepTargetKind::parse(&target_kind)
            .map_err(|_| rusqlite::Error::InvalidQuery)?,
        target_value: row.get(5)?,
        intensity_kind: intensity_kind
            .as_deref()
            .map(StepIntensityKind::parse)
            .transpose()
            .map_err(|_| rusqlite::Error::InvalidQuery)?,
        intensity_low: row.get(7)?,
        intensity_high: row.get(8)?,
    }))
}

fn workout_totals(blocks: &[WorkoutBlock]) -> (Option<f64>, Option<f64>) {
    let mut duration = 0.0;
    let mut distance = 0.0;
    let mut has_duration = false;
    let mut has_distance = false;
    for block in blocks {
        let multiplier = f64::from(block.repeat_count.unwrap_or(1));
        for step in &block.steps {
            match step.target_kind {
                StepTargetKind::Duration => {
                    duration += step.target_value * multiplier;
                    has_duration = true;
                }
                StepTargetKind::Distance => {
                    distance += step.target_value * multiplier;
                    has_distance = true;
                }
            }
        }
    }
    (
        has_duration.then_some(duration),
        has_distance.then_some(distance),
    )
}
