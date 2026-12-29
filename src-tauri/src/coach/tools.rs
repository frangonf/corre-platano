//! Bounded, allowlisted coach evidence tools.
//!
//! Every tool validates closed JSON schemas, runs with the current consent
//! snapshot, records its bounded result locally, and returns the same
//! deterministic facts the UI uses. Tools never expose SQL, shell, filesystem
//! access, arbitrary URLs, or unbounded queries.

use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicUsize, Ordering},
};

use chrono::NaiveDate;
use rig_agent::tool::{DynamicTool, ToolExecutionError, ToolOutput};
use rig_core::message::ToolName;
use rusqlite::OptionalExtension as _;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    context::union_categories,
    contract::{
        COACH_MAX_TOOL_RESULT_BYTES, COACH_PRODUCTION_MAX_TOOL_CALLS, CoachEventPayload,
        CoachToolName, ConsentCategory, ConsentSnapshot, EvidenceKind, EvidenceRef,
        MAX_ACTIVITY_PAGE_SIZE, MAX_ACTIVITY_QUERY_DAYS, MAX_METRIC_POINTS, MAX_NOTE_QUERY_CHARS,
        MAX_NOTE_RESULTS, MAX_PROPOSAL_CHANGES, MAX_SCHEDULE_DAYS,
    },
    proposals::{ProposeChangesArgs, to_new_changes},
    provider::CoachSink,
};
use crate::{
    metrics::{
        daily::{DAILY_LOAD_METHODS, DailyLoadRow, METHOD_HR_RESERVE_TRIMP},
        report::activity_metrics,
    },
    planner::{
        ManualActivity, PlanStatus, StepIntensityKind, StepTargetKind,
        coach_plan_shareable_categories,
    },
    storage::{LibraryStorage, StorageError, now_utc},
};

use crate::metrics::MetricResult;

const TOOL_SCHEMA_VERSION: u32 = 1;
const MAX_INTERVAL_STEPS: usize = 60;

pub struct ToolRuntime {
    storage: LibraryStorage,
    consent: ConsentSnapshot,
    run_id: String,
    conversation_id: String,
    dataset_revision: i64,
    calendar_revision: i64,
    sink: Arc<dyn CoachSink>,
    calls: AtomicUsize,
    limit_exceeded: AtomicBool,
    revision_conflict: AtomicBool,
    evidence_counter: AtomicUsize,
    history_categories: Vec<ConsentCategory>,
    used_categories: Mutex<Vec<ConsentCategory>>,
}

impl ToolRuntime {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        storage: LibraryStorage,
        consent: ConsentSnapshot,
        run_id: String,
        conversation_id: String,
        dataset_revision: i64,
        calendar_revision: i64,
        sink: Arc<dyn CoachSink>,
    ) -> Self {
        Self {
            storage,
            consent,
            run_id,
            conversation_id,
            dataset_revision,
            calendar_revision,
            sink,
            calls: AtomicUsize::new(0),
            limit_exceeded: AtomicBool::new(false),
            revision_conflict: AtomicBool::new(false),
            evidence_counter: AtomicUsize::new(0),
            history_categories: Vec::new(),
            used_categories: Mutex::new(Vec::new()),
        }
    }

    /// Supply only the categories in the history actually sent to the provider.
    pub fn with_history_categories(mut self, categories: Vec<ConsentCategory>) -> Self {
        self.history_categories = categories;
        self
    }

    pub fn limit_exceeded(&self) -> bool {
        self.limit_exceeded.load(Ordering::SeqCst)
    }

    pub fn revision_conflict(&self) -> bool {
        self.revision_conflict.load(Ordering::SeqCst)
    }

    /// Categories whose data was actually retrieved during this run.
    pub fn used_categories(&self) -> Vec<ConsentCategory> {
        self.used_categories
            .lock()
            .map(|categories| categories.clone())
            .unwrap_or_default()
    }

    fn record_categories(&self, categories: &[ConsentCategory]) {
        if let Ok(mut used) = self.used_categories.lock() {
            extend_categories(&mut used, categories);
        }
    }

    fn next_reference(&self) -> String {
        format!(
            "E{}",
            self.evidence_counter.fetch_add(1, Ordering::SeqCst) + 1
        )
    }

    /// Execute one allowlisted tool through the shared application services.
    pub async fn execute(
        &self,
        tool: CoachToolName,
        args: Value,
    ) -> Result<ToolOutput, ToolExecutionError> {
        let current_consent = self.storage.coach_config().map_err(internal_error)?.consent;
        if current_consent.revision != self.consent.revision {
            return Ok(consent_changed_output(tool));
        }
        let required_categories = required_categories_for_tool(tool);
        if let Some(category) = required_categories
            .iter()
            .find(|category| !self.consent.is_enabled(**category))
        {
            return Ok(ToolOutput::json(json!({
                "tool": tool.wire_name(),
                "schemaVersion": TOOL_SCHEMA_VERSION,
                "consentDisabled": true,
                "message": format!(
                    "The {} category is disabled for OpenCode Go. The owner can enable it in Settings.",
                    category.as_str()
                ),
            })));
        }

        let mut call_categories = categories_for_tool(tool, &self.consent);
        let call_index = self.calls.fetch_add(1, Ordering::SeqCst);
        if call_index >= COACH_PRODUCTION_MAX_TOOL_CALLS {
            self.limit_exceeded.store(true, Ordering::SeqCst);
            return Err(ToolExecutionError::other(
                "This request reached its tool-call limit.",
            ));
        }
        let arguments_json = serde_json::to_string(&args).map_err(internal_error)?;
        if arguments_json.len() > COACH_MAX_TOOL_RESULT_BYTES {
            return Err(ToolExecutionError::invalid_args(
                "Tool arguments exceed the supported size.",
            ));
        }
        let call = self
            .storage
            .start_coach_tool_call(
                &self.run_id,
                tool.wire_name(),
                &arguments_json,
                &call_categories,
                self.dataset_revision,
                Some(self.calendar_revision),
            )
            .map_err(internal_error)?;
        self.emit(CoachEventPayload::ToolStarted {
            call_id: call.id.clone(),
            name: tool.wire_name().to_owned(),
        })?;

        let outcome = match tool {
            CoachToolName::QueryActivities => self.query_activities(args),
            CoachToolName::GetActivityDetail => {
                self.get_activity_detail(args, &mut call_categories)
            }
            CoachToolName::GetTrainingSummary => self.get_training_summary(args),
            CoachToolName::GetMetricSeries => self.get_metric_series(args),
            CoachToolName::GetGoalsAndSchedule => {
                self.get_goals_and_schedule(args, &mut call_categories)
            }
            CoachToolName::SearchNotes => self.search_notes(args, &mut call_categories),
            CoachToolName::ProposePlanChanges => {
                self.propose_plan_changes(args, &mut call_categories)
            }
        };

        match outcome {
            Ok(outcome) => {
                if let Err(failure) = self.check_revisions() {
                    self.fail_call(&call.id, tool, &failure.message)?;
                    return Err(failure.into_tool_error());
                }
                let latest_consent = self.storage.coach_config().map_err(internal_error)?.consent;
                if latest_consent.revision != self.consent.revision {
                    self.fail_call(&call.id, tool, "Consent changed during this tool call.")?;
                    return Ok(consent_changed_output(tool));
                }
                let result_json = serde_json::to_string(&outcome.value).map_err(internal_error)?;
                if result_json.len() > COACH_MAX_TOOL_RESULT_BYTES {
                    self.fail_call(&call.id, tool, "Tool result exceeds the supported size.")?;
                    return Err(ToolExecutionError::other(
                        "Tool result exceeds the supported size; narrow the request.",
                    ));
                }
                self.storage
                    .finish_coach_tool_call_with_categories(
                        &call.id,
                        &result_json,
                        &outcome.summary,
                        &call_categories,
                    )
                    .map_err(internal_error)?;
                self.storage
                    .insert_coach_evidence(
                        &self.run_id,
                        &call.id,
                        &outcome.evidence,
                        &call_categories,
                    )
                    .map_err(internal_error)?;
                self.emit(CoachEventPayload::ToolFinished {
                    call_id: call.id.clone(),
                    name: tool.wire_name().to_owned(),
                    summary: outcome.summary,
                    evidence: outcome.evidence,
                    dataset_revision: self.dataset_revision,
                    calendar_revision: Some(self.calendar_revision),
                })?;
                self.record_categories(&call_categories);
                Ok(ToolOutput::json(outcome.value))
            }
            Err(failure) => {
                self.fail_call(&call.id, tool, &failure.message)?;
                Err(failure.into_tool_error())
            }
        }
    }

    fn emit(&self, payload: CoachEventPayload) -> Result<(), ToolExecutionError> {
        self.sink.emit(payload).map_err(ToolExecutionError::other)
    }

    /// Every evidence tool checks that the run still sees the revisions it
    /// started with before returning any fact.
    fn check_revisions(&self) -> Result<(), ToolFailure> {
        let dataset = self.storage.dataset_revision().map_err(internal_failure)?;
        let calendar = self.storage.calendar_revision().map_err(internal_failure)?;
        if dataset != self.dataset_revision || calendar != self.calendar_revision {
            self.revision_conflict.store(true, Ordering::SeqCst);
            return Err(ToolFailure::unavailable(
                "Local data changed during this request. Retry to use the latest revision.",
            ));
        }
        Ok(())
    }

    fn fail_call(
        &self,
        call_id: &str,
        tool: CoachToolName,
        message: &str,
    ) -> Result<(), ToolExecutionError> {
        self.storage
            .fail_coach_tool_call(
                call_id,
                super::contract::CoachErrorCode::ProviderProtocol,
                message,
            )
            .map_err(internal_error)?;
        self.emit(CoachEventPayload::ToolFinished {
            call_id: call_id.to_owned(),
            name: tool.wire_name().to_owned(),
            summary: message.to_owned(),
            evidence: Vec::new(),
            dataset_revision: self.dataset_revision,
            calendar_revision: Some(self.calendar_revision),
        })
    }

    fn envelope(&self, tool: CoachToolName, data: Value) -> Value {
        json!({
            "tool": tool.wire_name(),
            "schemaVersion": TOOL_SCHEMA_VERSION,
            "generatedAtUtc": now_utc(),
            "datasetRevision": self.dataset_revision,
            "calendarRevision": self.calendar_revision,
            "data": data,
        })
    }

    fn evidence(
        &self,
        kind: EvidenceKind,
        entity_id: &str,
        label: String,
        value_summary: String,
        method_version: Option<String>,
    ) -> EvidenceRef {
        EvidenceRef {
            reference: self.next_reference(),
            kind,
            entity_id: entity_id.to_owned(),
            label,
            value_summary,
            units: None,
            origin: None,
            quality: None,
            method_version,
            dataset_revision: self.dataset_revision,
            calendar_revision: Some(self.calendar_revision),
        }
    }

    fn gated(&self, value: &Value) -> Value {
        if self.consent.is_enabled(ConsentCategory::Notes) {
            value.clone()
        } else {
            strip_note_fields(value.clone())
        }
    }

    // ------------------------------------------------------------------
    // query_activities
    // ------------------------------------------------------------------

    fn query_activities(&self, args: Value) -> Result<ToolOutcome, ToolFailure> {
        const TOOL: CoachToolName = CoachToolName::QueryActivities;
        self.check_revisions()?;
        let args: QueryActivitiesArgs = parse_args(TOOL, args)?;
        let (start, end) = parse_range(&args.start_date, &args.end_date, MAX_ACTIVITY_QUERY_DAYS)?;
        let sport = args
            .sport
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_ascii_lowercase);
        let origin = match args.origin.as_deref() {
            None => None,
            Some("fit") => Some("fit"),
            Some("manual") => Some("manual"),
            Some(_) => {
                return Err(ToolFailure::invalid(
                    "origin must be fit or manual when provided",
                ));
            }
        };
        let limit = args.limit.unwrap_or(20);
        if !(1..=MAX_ACTIVITY_PAGE_SIZE).contains(&limit) {
            return Err(ToolFailure::invalid(format!(
                "limit must be between 1 and {MAX_ACTIVITY_PAGE_SIZE}"
            )));
        }
        let offset = match args.cursor.as_deref() {
            None => 0usize,
            Some(cursor) => cursor
                .strip_prefix("offset:")
                .and_then(|value| value.parse::<usize>().ok())
                .filter(|value| *value <= 100_000)
                .ok_or_else(|| ToolFailure::invalid("cursor is not recognized"))?,
        };

        let mut items: Vec<ActivitySummary> = Vec::new();
        if origin != Some("manual") {
            for activity in self.storage.list_activities().map_err(internal_failure)? {
                if activity.duplicate_status != "clear"
                    || activity.local_date.as_str() < start.as_str()
                    || activity.local_date.as_str() > end.as_str()
                {
                    continue;
                }
                if let Some(sport) = &sport
                    && !activity.sport.eq_ignore_ascii_case(sport)
                {
                    continue;
                }
                items.push(ActivitySummary {
                    sort_time: activity.start_time_utc,
                    id: activity.id,
                    local_date: activity.local_date,
                    sport: activity.sport,
                    sub_sport: activity.sub_sport,
                    origin: "fit",
                    distance_m: activity.distance_m,
                    timer_seconds: activity.timer_seconds,
                    elapsed_seconds: activity.elapsed_seconds,
                    lap_count: Some(activity.lap_count),
                    session_rpe: activity.session_rpe,
                    note: activity.note,
                });
            }
        }
        if origin != Some("fit") {
            let calendar = self
                .storage
                .planner_calendar(&args.start_date, &args.end_date)
                .map_err(internal_failure)?;
            for manual in calendar.manual_activities {
                if let Some(sport) = &sport
                    && !manual.sport.eq_ignore_ascii_case(sport)
                {
                    continue;
                }
                items.push(ActivitySummary {
                    sort_time: 0,
                    id: manual.id,
                    local_date: manual.local_date,
                    sport: manual.sport,
                    sub_sport: None,
                    origin: "manual",
                    distance_m: manual.distance_m,
                    timer_seconds: Some(manual.duration_seconds),
                    elapsed_seconds: None,
                    lap_count: None,
                    session_rpe: manual.session_rpe,
                    note: manual.note,
                });
            }
        }

        items.sort_by(|left, right| {
            right
                .local_date
                .cmp(&left.local_date)
                .then_with(|| right.sort_time.cmp(&left.sort_time))
                .then_with(|| right.id.cmp(&left.id))
        });
        let total_matching = items.len();
        let page: Vec<ActivitySummary> = items.into_iter().skip(offset).take(limit).collect();
        let next_cursor = if offset + page.len() < total_matching {
            Some(format!("offset:{}", offset + page.len()))
        } else {
            None
        };

        let evidence = page
            .iter()
            .map(|item| {
                self.evidence(
                    EvidenceKind::Activity,
                    &item.id,
                    format!("{} {}", item.local_date, item.sport),
                    activity_value_summary(item.distance_m, item.timer_seconds),
                    None,
                )
            })
            .collect::<Vec<_>>();

        let value = self.envelope(
            TOOL,
            json!({
                "startDate": args.start_date,
                "endDate": args.end_date,
                "sport": sport,
                "origin": origin,
                "returnedCount": page.len(),
                "totalMatching": total_matching,
                "nextCursor": next_cursor,
                "activities": page.iter().map(ActivitySummary::to_json).collect::<Vec<_>>(),
            }),
        );
        Ok(ToolOutcome {
            value: self.gated(&value),
            evidence,
            summary: format!(
                "{} {}",
                total_matching,
                if total_matching == 1 {
                    "activity"
                } else {
                    "activities"
                }
            ),
        })
    }

    // ------------------------------------------------------------------
    // get_activity_detail
    // ------------------------------------------------------------------

    fn get_activity_detail(
        &self,
        args: Value,
        categories: &mut Vec<ConsentCategory>,
    ) -> Result<ToolOutcome, ToolFailure> {
        const TOOL: CoachToolName = CoachToolName::GetActivityDetail;
        self.check_revisions()?;
        let args: GetActivityDetailArgs = parse_args(TOOL, args)?;
        let id = args.activity_id.trim();
        if id.is_empty() || id.chars().count() > 128 {
            return Err(ToolFailure::invalid("activityId is invalid"));
        }

        if let Some(detail) = self.storage.activity_detail(id).map_err(internal_failure)? {
            let metrics = self
                .storage
                .session_metric_data(id, None)
                .map_err(internal_failure)?
                .map(|data| activity_metrics(&data));
            let mut evidence = vec![self.evidence(
                EvidenceKind::Activity,
                id,
                format!("{} {}", detail.activity.local_date, detail.activity.sport),
                activity_value_summary(detail.activity.distance_m, detail.activity.timer_seconds),
                None,
            )];
            for lap in detail.laps.iter().take(20) {
                evidence.push(self.evidence(
                    EvidenceKind::Lap,
                    &format!("{id}:lap:{}", lap.ordinal),
                    format!("{} lap {}", detail.activity.local_date, lap.ordinal + 1),
                    lap_value_summary(lap.distance_m, lap.timer_seconds),
                    None,
                ));
            }
            let mut metric_evidence: Vec<EvidenceRef> = Vec::new();
            if let Some(metrics) = &metrics {
                for result in notable_metrics(metrics).into_iter().take(8) {
                    if result.value.is_none() {
                        continue;
                    }
                    metric_evidence.push(self.evidence(
                        EvidenceKind::Metric,
                        &format!("{id}:metric:{}", result.metric),
                        result.label.clone(),
                        metric_value_summary(result),
                        Some(result.provenance.method_version.clone()),
                    ));
                }
            }
            evidence.extend(metric_evidence);

            let mut value = self.envelope(
                TOOL,
                json!({
                    "origin": "fit",
                    "activity": detail.activity,
                    "source": detail.source,
                    "laps": detail.laps,
                    "sampleCount": detail.sample_count,
                    "nonNullHeartRateCount": detail.non_null_heart_rate_count,
                    "nonNullSpeedCount": detail.non_null_speed_count,
                    "nonNullCadenceCount": detail.non_null_cadence_count,
                    "nonNullAltitudeCount": detail.non_null_altitude_count,
                    "validPositionCount": detail.valid_position_count,
                    "metrics": metrics,
                }),
            );
            if let Some(review) = self.saved_interval_evidence(
                id,
                &detail.activity.local_date,
                categories,
                &mut evidence,
            )? {
                value["data"]["intervalExecution"] = review;
            }
            return Ok(ToolOutcome {
                value: self.gated(&value),
                evidence,
                summary: format!(
                    "activity {} with {} laps",
                    detail.activity.local_date,
                    detail.laps.len()
                ),
            });
        }

        if let Some(manual) = self
            .storage
            .coach_manual_activity(id)
            .map_err(internal_failure)?
        {
            let evidence = vec![self.evidence(
                EvidenceKind::Activity,
                id,
                format!("{} {}", manual.local_date, manual.sport),
                activity_value_summary(manual.distance_m, Some(manual.duration_seconds)),
                None,
            )];
            let value = self.envelope(
                TOOL,
                json!({
                    "origin": "manual",
                    "manualActivity": manual,
                }),
            );
            return Ok(ToolOutcome {
                value: self.gated(&value),
                evidence,
                summary: format!("manual activity {}", manual.local_date),
            });
        }

        Err(ToolFailure::not_found(
            "No active activity exists for that ID. Use query_activities for valid IDs.",
        ))
    }

    // Activity and metric consent are required by get_activity_detail. A saved
    // match also reveals the plan, including its inherited Coach dependencies.
    fn saved_interval_evidence(
        &self,
        id: &str,
        day: &str,
        categories: &mut Vec<ConsentCategory>,
        evidence: &mut Vec<EvidenceRef>,
    ) -> Result<Option<Value>, ToolFailure> {
        if !self.consent.is_enabled(ConsentCategory::GoalsAndSchedule) {
            return Ok(None);
        }
        let db = self.storage.connection().map_err(internal_failure)?;
        // This section is optional. An unreadable review or plan origin withholds
        // it, never the activity itself.
        let Ok(Some(review)) = crate::execution::saved_execution(&db, id) else {
            return Ok(None);
        };
        // A stored target can predate the current plan. Both versions must
        // have known, still-permitted origins, including owner copies.
        let Some(snapshot_lineage) = review.snapshot_lineage.as_deref() else {
            return Ok(None);
        };
        if !review.saved
            || snapshot_lineage
                .iter()
                .any(|&category| !self.consent.is_enabled(category))
        {
            return Ok(None);
        }
        let Ok(Some(lineage)) =
            coach_plan_shareable_categories(&db, &review.plan_id, &self.consent)
        else {
            return Ok(None);
        };
        extend_categories(categories, &[ConsentCategory::GoalsAndSchedule]);
        extend_categories(categories, snapshot_lineage);
        extend_categories(categories, &lineage);

        // Allowlist a small projection without titles, notes, GPS or HR.
        let steps = review
            .steps
            .iter()
            .zip(&review.assignments)
            .take(MAX_INTERVAL_STEPS)
            .enumerate()
            .map(|(index, (step, assignment))| {
                let mut target = match step.target_kind {
                    StepTargetKind::Duration => json!({"durationSeconds": step.target_value}),
                    StepTargetKind::Distance => json!({"distanceM": step.target_value}),
                };
                if step.intensity_kind == Some(StepIntensityKind::Pace) {
                    target["paceRangeSecondsPerKm"] =
                        json!([step.intensity_low, step.intensity_high]);
                }
                let actual = assignment.interval.and_then(|i| {
                    let interval = review.intervals.get(i)?;
                    Some(json!({
                        "intervalNumber": i + 1,
                        "source": interval.source,
                        "timerSeconds": interval.timer_seconds,
                        "distanceM": interval.distance_m,
                        "paceSecondsPerKm": interval.pace_seconds_per_km,
                    }))
                });
                json!({
                    "stepNumber": index + 1,
                    "role": step.role,
                    "target": target,
                    "actual": actual,
                })
            })
            .collect::<Vec<_>>();
        let matched = review
            .assignments
            .iter()
            .filter(|a| a.interval.is_some())
            .count();
        let total = review.steps.len();
        let citation = self.evidence(
            EvidenceKind::Activity,
            id,
            format!("{day} · Interval review"),
            format!("{matched} of {total} steps matched"),
            Some(review.version.clone()),
        );
        let result = json!({
            "reference": citation.reference,
            "methodVersion": review.version,
            "snapshotAtLink": review.snapshot_at_link,
            "stepCount": total,
            "recordedIntervalCount": review.intervals.len(),
            "matchedStepCount": matched,
            "truncated": total > steps.len(),
            "steps": steps,
        });
        evidence.push(citation);
        Ok(Some(result))
    }

    // ------------------------------------------------------------------
    // get_training_summary
    // ------------------------------------------------------------------

    fn get_training_summary(&self, args: Value) -> Result<ToolOutcome, ToolFailure> {
        const TOOL: CoachToolName = CoachToolName::GetTrainingSummary;
        self.check_revisions()?;
        let args: TrainingSummaryArgs = parse_args(TOOL, args)?;
        let (start_a, end_a) =
            parse_range(&args.start_date, &args.end_date, MAX_ACTIVITY_QUERY_DAYS)?;
        let comparison = match (&args.compare_start_date, &args.compare_end_date) {
            (None, None) => None,
            (Some(start), Some(end)) => Some(parse_range(start, end, MAX_ACTIVITY_QUERY_DAYS)?),
            _ => {
                return Err(ToolFailure::invalid(
                    "comparison requires both compareStartDate and compareEndDate",
                ));
            }
        };

        let summary_a = self
            .storage
            .recent_activity_summary(&start_a, &end_a)
            .map_err(internal_failure)?;
        let summary_b = match &comparison {
            Some((start, end)) => Some(
                self.storage
                    .recent_activity_summary(start, end)
                    .map_err(internal_failure)?,
            ),
            None => None,
        };

        let method = args
            .load_method
            .unwrap_or_else(|| METHOD_HR_RESERVE_TRIMP.to_owned());
        if !DAILY_LOAD_METHODS.contains(&method.as_str()) {
            return Err(ToolFailure::invalid(format!(
                "loadMethod must be one of {}",
                DAILY_LOAD_METHODS.join(", ")
            )));
        }
        let seed = self.storage.load_seed(&method).map_err(internal_failure)?;
        let series = self
            .storage
            .daily_series(&method, seed.as_ref(), false)
            .map_err(internal_failure)?;
        let point_limit = MAX_METRIC_POINTS / if comparison.is_some() { 2 } else { 1 };
        let (series_a, sampled_a) =
            load_points_with_flag(&series.rows, &start_a, &end_a, point_limit);
        let series_b = comparison
            .as_ref()
            .map(|(start, end)| load_points_with_flag(&series.rows, start, end, point_limit));

        let mut evidence = summary_a
            .sports
            .iter()
            .map(|sport| {
                self.evidence(
                    EvidenceKind::Metric,
                    &format!("training:{}", sport.sport),
                    format!("{} summary", sport.sport),
                    format!(
                        "{} activities · {}",
                        sport.activity_count,
                        activity_value_summary(sport.distance_m, sport.duration_seconds)
                    ),
                    Some(series.method_version.clone()),
                )
            })
            .collect::<Vec<_>>();

        // Never expand a short query to include unrequested activity history.
        let mut baselines = Vec::new();
        let end: NaiveDate = end_a
            .parse()
            .map_err(|_| ToolFailure::invalid("Invalid date"))?;
        if let Some(first) = end.checked_sub_days(chrono::Days::new(90))
            && first.to_string() >= start_a
        {
            let journal = crate::insights::journal(&self.storage, end).map_err(internal_failure)?;
            for sport in ["running", "walking"] {
                if !journal.iter().any(|a| a.sport == sport) {
                    continue;
                }
                let baseline =
                    crate::insights::history(&journal, sport, end).map_err(ToolFailure::invalid)?;
                let week = &baseline.weeks[12];
                let mut value = json!({
                    "sport": sport, "methodVersion": "journal-week/v1",
                    "startDate": first.to_string(), "endDate": end_a, "lastSevenStartDate": week.start,
                    "lastSevenSessions": week.sessions, "lastSevenSeconds": week.duration,
                    "lastSevenRatedWithTime": week.rated,
                    "priorActiveWeeksWithTime": baseline.time_weeks,
                    "medianWeeklySeconds": baseline.typical_time,
                });
                if method == crate::metrics::daily::METHOD_SESSION_RPE {
                    value["effort"] = json!({
                        "unit": "journal minutes x session RPE",
                        "lastSeven": week.load.filter(|_| week.sessions > 0),
                        "medianWeekly": baseline.typical_load,
                        "priorCompleteActiveWeeks": baseline.load_weeks,
                    });
                }
                evidence.push(
                    self.evidence(
                        EvidenceKind::Metric,
                        &format!("baseline:{sport}:{end}"),
                        format!("{first} – {end}"),
                        baseline
                            .typical_time
                            .map_or_else(|| "—".into(), format_duration),
                        Some("journal-week/v1".into()),
                    ),
                );
                baselines.push(value);
            }
        }
        let value = self.envelope(
            TOOL,
            json!({
                "baselines": baselines,
                "period": { "startDate": start_a, "endDate": end_a, "summary": summary_a },
                "comparison": comparison.map(|(start, end)| json!({
                    "startDate": start,
                    "endDate": end,
                    "summary": summary_b,
                })),
                "loadSeries": {
                    "method": series.method,
                    "methodVersion": series.method_version,
                    "seededFromZero": series.seeded_from_zero,
                    "points": series_a,
                    "downsampled": sampled_a,
                    "comparisonDownsampled": series_b.as_ref().map(|(_, sampled)| sampled),
                    "comparisonPoints": series_b.map(|(points, _)| points),
                },
            }),
        );
        let ranged_a = start_a.to_string();
        let ranged_end_a = end_a.to_string();
        Ok(ToolOutcome {
            value: self.gated(&value),
            evidence,
            summary: format!("training summary {ranged_a}..{ranged_end_a}"),
        })
    }

    // ------------------------------------------------------------------
    // get_metric_series
    // ------------------------------------------------------------------

    fn get_metric_series(&self, args: Value) -> Result<ToolOutcome, ToolFailure> {
        const TOOL: CoachToolName = CoachToolName::GetMetricSeries;
        self.check_revisions()?;
        let args: MetricSeriesArgs = parse_args(TOOL, args)?;
        let max_points = args.max_points.unwrap_or(MAX_METRIC_POINTS);
        if !(2..=MAX_METRIC_POINTS).contains(&max_points) {
            return Err(ToolFailure::invalid(format!(
                "maxPoints must be between 2 and {MAX_METRIC_POINTS}"
            )));
        }
        match args.metric.as_str() {
            "dailyLoad" => {
                let (start, end) = match (&args.start_date, &args.end_date) {
                    (Some(start), Some(end)) => parse_range(start, end, MAX_ACTIVITY_QUERY_DAYS)?,
                    _ => {
                        return Err(ToolFailure::invalid(
                            "dailyLoad requires startDate and endDate",
                        ));
                    }
                };
                let method = args
                    .load_method
                    .unwrap_or_else(|| METHOD_HR_RESERVE_TRIMP.to_owned());
                if !DAILY_LOAD_METHODS.contains(&method.as_str()) {
                    return Err(ToolFailure::invalid("loadMethod is not recognized"));
                }
                let seed = self.storage.load_seed(&method).map_err(internal_failure)?;
                let series = self
                    .storage
                    .daily_series(&method, seed.as_ref(), false)
                    .map_err(internal_failure)?;
                let (points, downsampled) =
                    load_points_with_flag(&series.rows, &start, &end, max_points);
                let evidence = vec![self.evidence(
                    EvidenceKind::Metric,
                    &format!("dailyLoad:{method}"),
                    format!("{} daily load series", method),
                    format!("{} days", points.len()),
                    Some(series.method_version.clone()),
                )];
                let value = self.envelope(
                    TOOL,
                    json!({
                        "metric": "dailyLoad",
                        "method": series.method,
                        "methodVersion": series.method_version,
                        "seededFromZero": series.seeded_from_zero,
                        "startDate": start,
                        "endDate": end,
                        "sourceCount": series.rows.iter()
                            .filter(|row| row.local_date.as_str() >= start.as_str() && row.local_date.as_str() <= end.as_str())
                            .count(),
                        "returnedCount": points.len(),
                        "downsampled": downsampled,
                        "points": points,
                    }),
                );
                Ok(ToolOutcome {
                    value: self.gated(&value),
                    evidence,
                    summary: format!(
                        "daily load series {}..{}",
                        args.start_date.unwrap_or_default(),
                        args.end_date.unwrap_or_default()
                    ),
                })
            }
            "pace" | "heartRate" | "cadence" | "elevation" | "altitude" => {
                let activity_id = args
                    .activity_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .ok_or_else(|| ToolFailure::invalid("this metric requires an activityId"))?;
                let chart = self
                    .storage
                    .activity_chart_data(activity_id, max_points)
                    .map_err(internal_failure)?
                    .ok_or_else(|| {
                        ToolFailure::not_found(
                            "No active activity exists for that ID. Use query_activities for valid IDs.",
                        )
                    })?;
                let points: Vec<Value> = chart
                    .points
                    .iter()
                    .map(|point| {
                        let value = match args.metric.as_str() {
                            "pace" => point.pace_seconds_per_km,
                            "heartRate" => point.heart_rate_bpm,
                            "cadence" => point.cadence,
                            "elevation" | "altitude" => point.elevation_m,
                            _ => None,
                        };
                        json!({ "elapsedSeconds": point.elapsed_seconds, "value": value })
                    })
                    .collect();
                let evidence = vec![self.evidence(
                    EvidenceKind::Metric,
                    activity_id,
                    format!("{} series", args.metric),
                    format!("{} points", points.len()),
                    Some(chart.provenance.method_version.clone()),
                )];
                let value = self.envelope(
                    TOOL,
                    json!({
                        "metric": args.metric,
                        "activityId": activity_id,
                        "durationSeconds": chart.duration_seconds,
                        "sourceSampleCount": chart.source_sample_count,
                        "returnedCount": points.len(),
                        "downsampled": chart.downsampled,
                        "cadenceUnit": chart.cadence_unit,
                        "points": points,
                    }),
                );
                Ok(ToolOutcome {
                    value: self.gated(&value),
                    evidence,
                    summary: format!("{} series for {activity_id}", args.metric),
                })
            }
            other => Err(ToolFailure::invalid(format!(
                "unknown metric {other}; use dailyLoad, pace, heartRate, cadence, elevation, or altitude"
            ))),
        }
    }

    // ------------------------------------------------------------------
    // get_goals_and_schedule
    // ------------------------------------------------------------------

    fn get_goals_and_schedule(
        &self,
        args: Value,
        categories: &mut Vec<ConsentCategory>,
    ) -> Result<ToolOutcome, ToolFailure> {
        const TOOL: CoachToolName = CoachToolName::GetGoalsAndSchedule;
        self.check_revisions()?;
        let args: GoalsAndScheduleArgs = parse_args(TOOL, args)?;
        let (start, end) = parse_range(&args.start_date, &args.end_date, MAX_SCHEDULE_DAYS)?;
        let today = self.storage.today_local_date().map_err(internal_failure)?;
        let dashboard = self
            .storage
            .tracking_dashboard(&today)
            .map_err(internal_failure)?;
        let calendar = self
            .storage
            .planner_calendar(&start.to_string(), &end.to_string())
            .map_err(internal_failure)?;
        let connection = self.storage.connection().map_err(internal_failure)?;
        let mut plans = Vec::with_capacity(calendar.plans.len());
        for plan in calendar.plans {
            if let Some(lineage) =
                coach_plan_shareable_categories(&connection, &plan.id, &self.consent)
                    .map_err(internal_failure)?
            {
                extend_categories(categories, &lineage);
                plans.push(plan);
            }
        }
        let planning_context = if self.consent.is_enabled(ConsentCategory::PlanningContext) {
            Some(self.storage.planning_context().map_err(internal_failure)?)
        } else {
            None
        };

        let mut evidence = Vec::new();
        let mut progress_evidence = Vec::new();
        for progress in dashboard.goal_progress.iter().take(12) {
            let ratio = if progress.target > 0.0 {
                (progress.value / progress.target * 100.0).min(999.9)
            } else {
                0.0
            };
            progress_evidence.push(self.evidence(
                EvidenceKind::Goal,
                &progress.goal.id,
                format!("{} goal", progress.goal.sport),
                format!("{ratio:.1}% of period target"),
                Some(progress.method_version.clone()),
            ));
        }
        evidence.extend(progress_evidence);
        // Use only visible plans. Inherited lineage on an owner copy is a privacy
        // dependency, not a decision to apply a Coach change to that copy.
        let mut decisions = connection
            .prepare(
                "SELECT count(*) FROM coach_plan_lineage l
             JOIN coach_proposals p ON p.id = l.proposal_id
             WHERE l.plan_id = ?1 AND l.inherited = 0 AND p.status = 'accepted'",
            )
            .map_err(|e| internal_failure(e.into()))?;
        let mut follow_through = Vec::new();
        let mut reviewed = Vec::new();
        for plan in plans.iter().rev().filter(|p| p.local_date <= today) {
            let count: i64 = decisions
                .query_row([&plan.id], |row| row.get(0))
                .map_err(|e| internal_failure(e.into()))?;
            if count == 0 {
                continue;
            }
            let mut item = json!({
                "planId": plan.id, "date": plan.local_date, "sport": plan.sport,
                "acceptedChanges": count, "currentStatus": plan.status,
            });
            if self.consent.is_enabled(ConsentCategory::ActivityFacts) {
                item["linkedWorkouts"] = json!(plan.actuals.len());
            }
            follow_through.push(item);
            reviewed.push(plan);
            if reviewed.len() == 12 {
                break;
            }
        }
        let other_plans = plans
            .iter()
            .filter(|plan| !reviewed.iter().any(|r| r.id == plan.id));
        for plan in reviewed.iter().copied().chain(other_plans).take(24) {
            evidence.push(
                self.evidence(
                    EvidenceKind::Plan,
                    &plan.id,
                    format!("{} {}", plan.local_date, plan.sport),
                    plan.title
                        .clone()
                        .unwrap_or_else(|| plan.status.as_str().to_owned()),
                    None,
                ),
            );
        }

        let mut data = json!({
            "startDate": start.to_string(),
            "endDate": end.to_string(),
            "calendarRevision": calendar.calendar_revision,
            "goals": dashboard.goal_progress,
            "followThrough": follow_through,
            "plans": plans,
            "planningContext": planning_context,
        });
        if self.consent.is_enabled(ConsentCategory::ActivityFacts) {
            let mut actual_activities = calendar.actual_activities;
            for actual in &mut actual_activities {
                if let Some(plan_id) = &actual.linked_plan_id {
                    match coach_plan_shareable_categories(&connection, plan_id, &self.consent)
                        .map_err(internal_failure)?
                    {
                        Some(lineage) => extend_categories(categories, &lineage),
                        None => actual.linked_plan_id = None,
                    }
                }
            }
            data["manualActivities"] = json!(calendar.manual_activities);
            data["actualActivities"] = json!(actual_activities);
        } else if let Some(plans) = data["plans"].as_array_mut() {
            for plan in plans {
                if let Some(plan) = plan.as_object_mut() {
                    for field in [
                        "actuals",
                        "actualDurationSeconds",
                        "actualDistanceM",
                        "missingDurationCount",
                        "missingDistanceCount",
                        "durationDeltaSeconds",
                        "distanceDeltaM",
                    ] {
                        plan.remove(field);
                    }
                }
            }
        }
        let value = self.envelope(TOOL, data);
        Ok(ToolOutcome {
            value: self.gated(&value),
            evidence,
            summary: format!(
                "{} goals and {} plans",
                dashboard.goal_progress.len(),
                plans.len()
            ),
        })
    }

    // ------------------------------------------------------------------
    // search_notes
    // ------------------------------------------------------------------

    fn search_notes(
        &self,
        args: Value,
        categories: &mut Vec<ConsentCategory>,
    ) -> Result<ToolOutcome, ToolFailure> {
        const TOOL: CoachToolName = CoachToolName::SearchNotes;
        self.check_revisions()?;
        let args: SearchNotesArgs = parse_args(TOOL, args)?;
        let query = args.query.trim();
        if query.is_empty() || query.chars().count() > MAX_NOTE_QUERY_CHARS {
            return Err(ToolFailure::invalid(format!(
                "query must contain one to {MAX_NOTE_QUERY_CHARS} characters"
            )));
        }
        let limit = args.limit.unwrap_or(10);
        if !(1..=MAX_NOTE_RESULTS).contains(&limit) {
            return Err(ToolFailure::invalid(format!(
                "limit must be between 1 and {MAX_NOTE_RESULTS}"
            )));
        }
        let hits = self
            .storage
            .coach_search_notes(query, limit, &self.consent, categories)
            .map_err(internal_failure)?;
        let evidence = hits
            .iter()
            .map(|hit| {
                self.evidence(
                    EvidenceKind::Note,
                    &hit.record_id,
                    format!("{} {}", hit.record_type, hit.local_date),
                    format!("{} {}", hit.sport, hit.snippet),
                    None,
                )
            })
            .collect::<Vec<_>>();
        let notes = hits
            .iter()
            .zip(&evidence)
            .map(|(hit, evidence)| {
                let metadata_category = if hit.record_type == "plan" {
                    ConsentCategory::GoalsAndSchedule
                } else {
                    ConsentCategory::ActivityFacts
                };
                let mut note = json!({"reference": evidence.reference, "snippet": hit.snippet});
                if self.consent.is_enabled(metadata_category) {
                    extend_categories(categories, &[metadata_category]);
                    note["recordId"] = json!(hit.record_id);
                    note["recordType"] = json!(hit.record_type);
                    note["localDate"] = json!(hit.local_date);
                    note["sport"] = json!(hit.sport);
                }
                note
            })
            .collect::<Vec<_>>();
        let value = self.envelope(
            TOOL,
            json!({
                "query": query,
                "returnedCount": notes.len(),
                "notes": notes,
            }),
        );
        Ok(ToolOutcome {
            value: self.gated(&value),
            evidence,
            summary: format!("{} notes", hits.len()),
        })
    }

    // ------------------------------------------------------------------
    // propose_plan_changes
    // ------------------------------------------------------------------

    fn propose_plan_changes(
        &self,
        args: Value,
        categories: &mut Vec<ConsentCategory>,
    ) -> Result<ToolOutcome, ToolFailure> {
        const TOOL: CoachToolName = CoachToolName::ProposePlanChanges;
        self.check_revisions()?;
        let args: ProposeChangesArgs = parse_args(TOOL, args)?;
        if args.base_calendar_revision != self.calendar_revision {
            self.revision_conflict.store(true, Ordering::SeqCst);
            return Err(ToolFailure::unavailable(
                "The calendar changed during this request. Retry to use the latest revision.",
            ));
        }
        if args.changes.is_empty() || args.changes.len() > super::contract::MAX_PROPOSAL_CHANGES {
            return Err(ToolFailure::invalid(format!(
                "changes must contain between 1 and {} entries",
                super::contract::MAX_PROPOSAL_CHANGES
            )));
        }
        let today = self.storage.today_local_date().map_err(internal_failure)?;
        let connection = self.storage.connection().map_err(internal_failure)?;
        let mut validated = Vec::with_capacity(args.changes.len());
        let mut evidence = Vec::new();
        let mut problems: Vec<String> = Vec::new();
        for (index, change) in args.changes.iter().enumerate() {
            let mut change = match super::proposals::validate_change(change, &today) {
                Ok(change) => change,
                Err(errors) => {
                    problems.extend(
                        errors
                            .into_iter()
                            .map(|error| format!("changes[{index}]: {error}")),
                    );
                    continue;
                }
            };
            if let Some(plan_id) = change.plan_id.as_deref() {
                let lineage = coach_plan_shareable_categories(&connection, plan_id, &self.consent)
                    .map_err(internal_failure)?;
                let plan = lineage.and_then(|lineage| {
                    crate::planner::load_plan_by_id(&connection, plan_id)
                        .ok()
                        .map(|plan| (plan, lineage))
                });
                let Some((plan, lineage)) = plan else {
                    problems.push(format!(
                        "changes[{index}]: planId {plan_id:?} was not found"
                    ));
                    continue;
                };
                if plan.status != PlanStatus::Planned {
                    problems.push(format!(
                        "changes[{index}]: only planned entries can be proposed for change"
                    ));
                    continue;
                }
                if !plan.actuals.is_empty() {
                    problems.push(format!(
                        "changes[{index}]: entries with linked actual activities cannot be proposed for change"
                    ));
                    continue;
                }
                if plan.local_date.as_str() < today.as_str() {
                    problems.push(format!(
                        "changes[{index}]: plan changes may only target today or later"
                    ));
                    continue;
                }
                if change.expected_row_revision != Some(plan.row_revision) {
                    problems.push(format!(
                        "changes[{index}]: expectedRowRevision is stale; this plan is now at rowRevision {}. Re-read get_goals_and_schedule.",
                        plan.row_revision
                    ));
                    continue;
                }
                extend_categories(categories, &lineage);
                change.before_json = serde_json::to_string(&plan).ok();
                evidence.push(
                    self.evidence(
                        EvidenceKind::Plan,
                        plan_id,
                        format!("{} {}", plan.local_date, plan.sport),
                        plan.title
                            .clone()
                            .unwrap_or_else(|| "planned session".to_owned()),
                        None,
                    ),
                );
            }
            validated.push(change);
        }
        if !problems.is_empty() {
            return Err(ToolFailure::invalid(format!(
                "The proposal was rejected and nothing was stored. Fix every listed problem in one new call: {}",
                super::proposals::summarize_problems(&problems)
            )));
        }
        drop(connection);

        let mut proposal_categories = self.history_categories.clone();
        proposal_categories.extend(self.used_categories());
        proposal_categories.extend_from_slice(categories);
        let proposal = self
            .storage
            .insert_coach_proposal(&super::records::NewProposal {
                conversation_id: self.conversation_id.clone(),
                run_id: self.run_id.clone(),
                rationale: args.rationale.clone(),
                base_calendar_revision: args.base_calendar_revision,
                categories: union_categories(&proposal_categories),
                dataset_revision: self.dataset_revision,
                changes: to_new_changes(validated),
            })
            .map_err(internal_failure)?;
        self.emit(CoachEventPayload::ProposalReady {
            proposal_id: proposal.id.clone(),
        })?;
        let value = self.envelope(
            TOOL,
            json!({
                "proposalId": proposal.id,
                "status": "pending",
                "baseCalendarRevision": proposal.base_calendar_revision,
                "changeCount": proposal.changes.len(),
                "message": "Preview stored. The owner reviews, accepts, or rejects it outside this conversation.",
            }),
        );
        Ok(ToolOutcome {
            value: self.gated(&value),
            evidence,
            summary: format!("proposal with {} changes", args.changes.len()),
        })
    }
}

/// Public registration for the production agent. Tools not yet implemented in
/// a build are simply absent from the advertised toolset.
pub fn production_tools(runtime: Arc<ToolRuntime>) -> Vec<DynamicTool> {
    [
        CoachToolName::QueryActivities,
        CoachToolName::GetActivityDetail,
        CoachToolName::GetTrainingSummary,
        CoachToolName::GetMetricSeries,
        CoachToolName::GetGoalsAndSchedule,
        CoachToolName::SearchNotes,
        CoachToolName::ProposePlanChanges,
    ]
    .into_iter()
    .map(|tool| {
        let runtime = runtime.clone();
        DynamicTool::new(
            ToolName::new(tool.wire_name()).expect("Coach tool names are valid"),
            tool_description(tool),
            tool_schema(tool),
            move |args| {
                let runtime = runtime.clone();
                Box::pin(async move { runtime.execute(tool, args).await })
            },
        )
    })
    .collect()
}

/// Categories whose data a tool call may retrieve.
fn consent_changed_output(tool: CoachToolName) -> ToolOutput {
    ToolOutput::json(json!({
        "tool": tool.wire_name(),
        "schemaVersion": TOOL_SCHEMA_VERSION,
        "consentDisabled": true,
        "message": "Shared data categories changed during this request. Retry with the current consent.",
    }))
}

fn required_categories_for_tool(tool: CoachToolName) -> Vec<ConsentCategory> {
    match tool {
        CoachToolName::QueryActivities => vec![ConsentCategory::ActivityFacts],
        CoachToolName::GetActivityDetail
        | CoachToolName::GetTrainingSummary
        | CoachToolName::GetMetricSeries => vec![
            ConsentCategory::ActivityFacts,
            ConsentCategory::DeterministicMetrics,
        ],
        CoachToolName::GetGoalsAndSchedule | CoachToolName::ProposePlanChanges => {
            vec![ConsentCategory::GoalsAndSchedule]
        }
        CoachToolName::SearchNotes => vec![ConsentCategory::Notes],
    }
}

fn extend_categories(categories: &mut Vec<ConsentCategory>, dependencies: &[ConsentCategory]) {
    for &category in dependencies {
        if !categories.contains(&category) {
            categories.push(category);
        }
    }
}

/// Categories whose data a successful call actually returns.
fn categories_for_tool(tool: CoachToolName, consent: &ConsentSnapshot) -> Vec<ConsentCategory> {
    let mut categories = required_categories_for_tool(tool);
    if matches!(
        tool,
        CoachToolName::QueryActivities
            | CoachToolName::GetActivityDetail
            | CoachToolName::GetGoalsAndSchedule
    ) && consent.is_enabled(ConsentCategory::Notes)
    {
        categories.push(ConsentCategory::Notes);
    }
    if tool == CoachToolName::GetGoalsAndSchedule
        && consent.is_enabled(ConsentCategory::ActivityFacts)
    {
        categories.push(ConsentCategory::ActivityFacts);
    }
    if tool == CoachToolName::GetGoalsAndSchedule
        && consent.is_enabled(ConsentCategory::PlanningContext)
    {
        categories.push(ConsentCategory::PlanningContext);
    }
    categories
}

fn tool_description(tool: CoachToolName) -> String {
    match tool {
        CoachToolName::QueryActivities => {
            "Query the owner's active FIT and manual activities by bounded date range, sport, and origin. Returns stable IDs for get_activity_detail.".to_owned()
        }
        CoachToolName::GetActivityDetail => {
            format!("Read one activity's recorded summary, laps, eligible metrics with provenance, and approved notes. With schedule consent, intervalExecution provides up to {MAX_INTERVAL_STEPS} ordered steps from a saved interval review. A null actual means no interval was matched.")
        }
        CoachToolName::GetTrainingSummary => {
            "Read per-sport totals and one daily load series. A primary period of at least 91 days also compares the final seven days with the prior 12 weeks for running and walking. Medians need three complete active weeks per measure. Journal time uses import timers and manual durations including saved Health Connect elapsed time. Choose session-rpe for reported effort. Pending duplicates are excluded.".to_owned()
        }
        CoachToolName::GetMetricSeries => {
            "Read a bounded metric series: dailyLoad for a bounded daily range, or pace/heartRate/cadence/elevation/altitude for one activity.".to_owned()
        }
        CoachToolName::GetGoalsAndSchedule => format!(
            "Read goals, progress, structured plans, actual links, and owner planning context for at most {MAX_SCHEDULE_DAYS} days. followThrough covers up to 12 most recent visible plans through today with directly accepted Coach changes in range, their current status and permitted linked workout counts. The response carries calendarRevision and each plan's rowRevision, both required by propose_plan_changes."
        ),
        CoachToolName::SearchNotes => {
            "Search the owner's approved notes with bounded text matching when note consent is enabled."
                .to_owned()
        }
        CoachToolName::ProposePlanChanges => format!(
            "Validate and preview up to {MAX_PROPOSAL_CHANGES} create/update/move/delete changes for planned entries on today or later dates. Applies nothing; the owner reviews and accepts or rejects. Read get_goals_and_schedule first and copy calendarRevision into baseCalendarRevision and each plan's rowRevision into expectedRowRevision. Every field shape, enum, and unit is defined in the tool schema."
        ),
    }
}

fn tool_schema(tool: CoachToolName) -> Value {
    match tool {
        CoachToolName::QueryActivities => json!({
            "type": "object",
            "properties": {
                "startDate": { "type": "string", "description": "YYYY-MM-DD inclusive" },
                "endDate": { "type": "string", "description": "YYYY-MM-DD inclusive" },
                "sport": { "type": "string" },
                "origin": { "type": "string", "enum": ["fit", "manual"] },
                "cursor": { "type": "string" },
                "limit": { "type": "integer", "minimum": 1, "maximum": MAX_ACTIVITY_PAGE_SIZE }
            },
            "required": ["startDate", "endDate"]
        }),
        CoachToolName::GetActivityDetail => json!({
            "type": "object",
            "properties": { "activityId": { "type": "string" } },
            "required": ["activityId"]
        }),
        CoachToolName::GetTrainingSummary => json!({
            "type": "object",
            "properties": {
                "startDate": { "type": "string" },
                "endDate": { "type": "string" },
                "compareStartDate": { "type": "string" },
                "compareEndDate": { "type": "string" },
                "loadMethod": { "type": "string", "enum": DAILY_LOAD_METHODS }
            },
            "required": ["startDate", "endDate"]
        }),
        CoachToolName::GetMetricSeries => json!({
            "type": "object",
            "properties": {
                "metric": { "type": "string", "enum": ["dailyLoad", "pace", "heartRate", "cadence", "elevation", "altitude"] },
                "startDate": { "type": "string" },
                "endDate": { "type": "string" },
                "activityId": { "type": "string" },
                "loadMethod": { "type": "string", "enum": DAILY_LOAD_METHODS },
                "maxPoints": { "type": "integer", "minimum": 2, "maximum": MAX_METRIC_POINTS }
            },
            "required": ["metric"]
        }),
        CoachToolName::GetGoalsAndSchedule => json!({
            "type": "object",
            "properties": {
                "startDate": { "type": "string" },
                "endDate": { "type": "string" }
            },
            "required": ["startDate", "endDate"]
        }),
        CoachToolName::SearchNotes => json!({
            "type": "object",
            "properties": {
                "query": { "type": "string" },
                "limit": { "type": "integer", "minimum": 1, "maximum": MAX_NOTE_RESULTS }
            },
            "required": ["query"]
        }),
        CoachToolName::ProposePlanChanges => super::proposals::proposal_tool_schema(),
    }
}

// ----------------------------------------------------------------------
// Argument types
// ----------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct QueryActivitiesArgs {
    start_date: String,
    end_date: String,
    #[serde(default)]
    sport: Option<String>,
    #[serde(default)]
    origin: Option<String>,
    #[serde(default)]
    cursor: Option<String>,
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GetActivityDetailArgs {
    activity_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TrainingSummaryArgs {
    start_date: String,
    end_date: String,
    #[serde(default)]
    compare_start_date: Option<String>,
    #[serde(default)]
    compare_end_date: Option<String>,
    #[serde(default)]
    load_method: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MetricSeriesArgs {
    metric: String,
    #[serde(default)]
    start_date: Option<String>,
    #[serde(default)]
    end_date: Option<String>,
    #[serde(default)]
    activity_id: Option<String>,
    #[serde(default)]
    load_method: Option<String>,
    #[serde(default)]
    max_points: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GoalsAndScheduleArgs {
    start_date: String,
    end_date: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SearchNotesArgs {
    query: String,
    #[serde(default)]
    limit: Option<usize>,
}

// ----------------------------------------------------------------------
// Result types and helpers
// ----------------------------------------------------------------------

struct ToolOutcome {
    value: Value,
    evidence: Vec<EvidenceRef>,
    summary: String,
}

#[derive(Debug)]
struct ToolFailure {
    message: String,
    kind: FailureKind,
}

impl From<ToolExecutionError> for ToolFailure {
    fn from(error: ToolExecutionError) -> Self {
        Self {
            message: error.to_string(),
            kind: FailureKind::Unavailable,
        }
    }
}

impl ToolFailure {
    fn invalid(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            kind: FailureKind::Invalid,
        }
    }

    fn not_found(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            kind: FailureKind::NotFound,
        }
    }

    fn unavailable(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            kind: FailureKind::Unavailable,
        }
    }

    fn into_tool_error(self) -> ToolExecutionError {
        match self.kind {
            FailureKind::Invalid => ToolExecutionError::invalid_args(self.message),
            FailureKind::NotFound => ToolExecutionError::not_found(self.message),
            FailureKind::Unavailable => ToolExecutionError::other(self.message),
        }
    }
}

#[derive(Debug)]
enum FailureKind {
    Invalid,
    NotFound,
    Unavailable,
}

fn parse_args<T: for<'de> Deserialize<'de>>(
    tool: CoachToolName,
    args: Value,
) -> Result<T, ToolFailure> {
    serde_json::from_value(args).map_err(|error| {
        ToolFailure::invalid(format!(
            "{} arguments are invalid: {error}",
            tool.wire_name()
        ))
    })
}

fn internal_error(error: impl std::fmt::Display) -> ToolExecutionError {
    ToolExecutionError::other(format!("Local tool failure: {error}"))
}

fn internal_failure(error: StorageError) -> ToolFailure {
    ToolFailure {
        message: format!("Local tool failure: {error}"),
        kind: FailureKind::Unavailable,
    }
}

fn parse_range(start: &str, end: &str, max_days: i64) -> Result<(String, String), ToolFailure> {
    let start = NaiveDate::parse_from_str(start, "%Y-%m-%d")
        .map_err(|_| ToolFailure::invalid("startDate must be a real YYYY-MM-DD date"))?;
    let end = NaiveDate::parse_from_str(end, "%Y-%m-%d")
        .map_err(|_| ToolFailure::invalid("endDate must be a real YYYY-MM-DD date"))?;
    if end < start {
        return Err(ToolFailure::invalid("endDate cannot precede startDate"));
    }
    if (end - start).num_days() + 1 > max_days {
        return Err(ToolFailure::invalid(format!(
            "date range exceeds the {max_days}-day limit"
        )));
    }
    Ok((start.to_string(), end.to_string()))
}

fn strip_note_fields(value: Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.into_iter()
                .filter(|(key, _)| key != "note" && key != "notes")
                .map(|(key, value)| (key, strip_note_fields(value)))
                .collect(),
        ),
        Value::Array(values) => Value::Array(values.into_iter().map(strip_note_fields).collect()),
        other => other,
    }
}

struct ActivitySummary {
    sort_time: i64,
    id: String,
    local_date: String,
    sport: String,
    sub_sport: Option<String>,
    origin: &'static str,
    distance_m: Option<f64>,
    timer_seconds: Option<f64>,
    elapsed_seconds: Option<f64>,
    lap_count: Option<usize>,
    session_rpe: Option<i64>,
    note: Option<String>,
}

impl ActivitySummary {
    fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "localDate": self.local_date,
            "sport": self.sport,
            "subSport": self.sub_sport,
            "origin": self.origin,
            "distanceM": self.distance_m,
            "timerSeconds": self.timer_seconds,
            "elapsedSeconds": self.elapsed_seconds,
            "lapCount": self.lap_count,
            "sessionRpe": self.session_rpe,
            "note": self.note,
        })
    }
}

fn activity_value_summary(distance_m: Option<f64>, timer_seconds: Option<f64>) -> String {
    let distance = distance_m
        .map(|value| format!("{:.2} km", value / 1_000.0))
        .unwrap_or_else(|| "distance unavailable".to_owned());
    let timer = timer_seconds
        .map(format_duration)
        .unwrap_or_else(|| "duration unavailable".to_owned());
    format!("{distance} · {timer}")
}

fn lap_value_summary(distance_m: Option<f64>, timer_seconds: Option<f64>) -> String {
    activity_value_summary(distance_m, timer_seconds)
}

fn format_duration(seconds: f64) -> String {
    let total = seconds.round().max(0.0) as u64;
    let hours = total / 3_600;
    let minutes = (total % 3_600) / 60;
    let seconds = total % 60;
    if hours > 0 {
        format!("{hours}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes}:{seconds:02}")
    }
}

fn metric_value_summary(result: &MetricResult) -> String {
    match result.value {
        Some(value) => format!("{value:.3} {}", result.unit),
        None => result
            .unavailable_reason
            .clone()
            .unwrap_or_else(|| "unavailable".to_owned()),
    }
}

fn notable_metrics(report: &crate::metrics::report::ActivityMetricsReport) -> Vec<&MetricResult> {
    vec![
        &report.average_pace,
        &report.trimp,
        &report.rpe_load,
        &report.cadence,
        &report.efficiency_factor,
        &report.cardiac_cost,
        &report.hr_decoupling,
        &report.fastest_recorded_lap,
        &report.grade,
        &report.gap_pace,
    ]
}

fn load_points_with_flag(
    rows: &[DailyLoadRow],
    start: &str,
    end: &str,
    limit: usize,
) -> (Vec<Value>, bool) {
    let filtered: Vec<&DailyLoadRow> = rows
        .iter()
        .filter(|row| row.local_date.as_str() >= start && row.local_date.as_str() <= end)
        .collect();
    let source_count = filtered.len();
    let step = if source_count > limit {
        (source_count as f64 / limit as f64).ceil() as usize
    } else {
        1
    };
    let points = filtered
        .into_iter()
        .step_by(step)
        .take(limit)
        .map(|row| {
            json!({
                "localDate": row.local_date,
                "load": row.load,
                "ctl": row.ctl,
                "atl": row.atl,
                "tsb": row.tsb,
                "dayKind": row.day_kind,
            })
        })
        .collect();
    (points, step > 1)
}

impl LibraryStorage {
    /// Bounded manual-activity lookup for coach tools.
    pub fn coach_manual_activity(&self, id: &str) -> Result<Option<ManualActivity>, StorageError> {
        let connection = self.connection()?;
        connection
            .query_row(
                "SELECT id, local_date, local_time, sport, duration_seconds, distance_m,
                        session_rpe, note, shoe_id, row_revision
                 FROM manual_activities
                 WHERE id = ?1 AND removed = 0 AND replaced = 0",
                [id],
                |row| {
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
                },
            )
            .optional()
            .map_err(StorageError::from)
    }

    /// Bounded local text search over approved note fields.
    fn coach_search_notes(
        &self,
        query: &str,
        limit: usize,
        consent: &ConsentSnapshot,
        categories: &mut Vec<ConsentCategory>,
    ) -> Result<Vec<NoteSearchHit>, StorageError> {
        let escaped = query
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        let pattern = format!("%{escaped}%");
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT 'activity', a.id, s.local_date, s.sport, a.note
             FROM activities a
             JOIN source_sessions s ON s.id = a.selected_source_session_id
             WHERE a.library_status = 'active' AND a.note IS NOT NULL
               AND a.note LIKE ?1 ESCAPE '\\'
               AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)
             UNION ALL
             SELECT 'manualActivity', m.id, m.local_date, m.sport, m.note
             FROM manual_activities m
             WHERE m.removed = 0 AND m.replaced = 0 AND m.note IS NOT NULL
               AND m.note LIKE ?1 ESCAPE '\\'
             UNION ALL
             SELECT 'plan', p.id, p.local_date, p.sport, p.notes
             FROM plans p
             WHERE p.deleted = 0 AND p.notes IS NOT NULL
               AND p.notes LIKE ?1 ESCAPE '\\'",
        )?;
        let mut rows = statement.query([pattern])?;
        let mut hits = Vec::new();
        while hits.len() < limit
            && let Some(row) = rows.next()?
        {
            let record_type: String = row.get(0)?;
            let record_id: String = row.get(1)?;
            if record_type == "plan" {
                let Some(lineage) =
                    coach_plan_shareable_categories(&connection, &record_id, consent)?
                else {
                    continue;
                };
                extend_categories(categories, &lineage);
            }
            let note: String = row.get(4)?;
            hits.push(NoteSearchHit {
                record_type,
                record_id,
                local_date: row.get(2)?,
                sport: row.get(3)?,
                snippet: note_snippet(&note, query),
            });
        }
        Ok(hits)
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSearchHit {
    pub record_type: String,
    pub record_id: String,
    pub local_date: String,
    pub sport: String,
    pub snippet: String,
}

fn note_snippet(note: &str, query: &str) -> String {
    const WINDOW: usize = 60;
    let lower_note = note.to_lowercase();
    let lower_query = query.to_lowercase();
    let Some(byte_index) = lower_note.find(&lower_query) else {
        return truncate_chars(note, WINDOW * 2);
    };
    let char_index = lower_note[..byte_index].chars().count();
    let chars: Vec<char> = note.chars().collect();
    let start = char_index.saturating_sub(WINDOW);
    let end = (char_index + query.chars().count() + WINDOW).min(chars.len());
    let mut snippet: String = chars[start..end].iter().collect();
    if start > 0 {
        snippet.insert(0, '…');
    }
    if end < chars.len() {
        snippet.push('…');
    }
    snippet
}

fn truncate_chars(value: &str, max: usize) -> String {
    let mut result: String = value.chars().take(max).collect();
    if value.chars().count() > max {
        result.push('…');
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestSink;

    impl CoachSink for TestSink {
        fn emit(&self, _: CoachEventPayload) -> Result<(), String> {
            Ok(())
        }
    }

    fn test_runtime(
        storage: &LibraryStorage,
        conversation_id: &str,
        run_id: &str,
        consent: ConsentSnapshot,
    ) -> ToolRuntime {
        use crate::coach::records::{NewCoachRun, RunLimits};
        let dataset_revision = storage.dataset_revision().unwrap();
        let calendar_revision = storage.calendar_revision().unwrap();
        storage
            .begin_coach_run(&NewCoachRun {
                id: run_id.into(),
                conversation_id: conversation_id.to_owned(),
                provider: "opencode-go".into(),
                model: "test".into(),
                consent_revision: consent.revision,
                dataset_revision,
                calendar_revision,
                limits: RunLimits {
                    max_rounds: 5,
                    max_tool_calls: 8,
                    max_output_tokens: 1024,
                },
            })
            .unwrap();
        ToolRuntime::new(
            storage.clone(),
            consent,
            run_id.into(),
            conversation_id.to_owned(),
            dataset_revision,
            calendar_revision,
            Arc::new(TestSink),
        )
    }

    fn six_lap_run(storage: &LibraryStorage) -> String {
        use crate::import::service::FitImportService;
        FitImportService::new(storage.clone())
            .import_bytes(
                "run.fit",
                include_bytes!("../../tests/fixtures/synthetic-activity.fit"),
            )
            .unwrap()
            .activity_ids
            .remove(0)
    }

    #[tokio::test]
    async fn interval_evidence_requires_a_saved_review_and_all_plan_dependencies() {
        use crate::coach::{
            context::{NewMessage, is_replayable},
            records::{MessageRole, MessageStatus, RunStatus},
        };
        use ConsentCategory::*;
        let dir = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(dir.path(), "Europe/Madrid").unwrap();
        let activity = six_lap_run(&storage);
        let conversation = storage.create_coach_conversation(None).unwrap().id;
        let run = |id: &str| {
            test_runtime(
                &storage,
                &conversation,
                id,
                storage.coach_config().unwrap().consent,
            )
        };
        let finish = |id: &str| {
            storage
                .finish_coach_run(id, RunStatus::Finished, Some(1), Default::default(), None)
                .unwrap()
        };

        // The accepted plan depends on planning context even though the
        // projected steps themselves contain no text from that category.
        let proposer = run("propose").with_history_categories(vec![PlanningContext]);
        let proposal = proposer
            .execute(
                CoachToolName::ProposePlanChanges,
                json!({
                    "baseCalendarRevision": proposer.calendar_revision,
                    "rationale": "Repetitions",
                    "changes": [{
                        "operation": "create", "reason": "Add intervals",
                        "plan": {
                            "localDate": storage.today_local_date().unwrap(), "sport": "running",
                            "title": "Private title", "notes": "Private instructions",
                            "blocks": [{"repeatCount": 6, "steps": [{
                                "role": "work", "targetKind": "distance", "targetValue": 1000,
                                "intensityKind": "pace", "intensityLow": 390, "intensityHigh": 410
                            }]}]
                        }
                    }]
                }),
            )
            .await
            .unwrap();
        finish("propose");
        let applied = storage
            .apply_coach_proposal(
                proposal.as_json().unwrap()["data"]["proposalId"]
                    .as_str()
                    .unwrap(),
                proposer.calendar_revision,
                "accept",
            )
            .unwrap();
        let plan = &applied.plans[0];
        storage
            .link_plan_actual(
                &plan.id,
                &activity,
                plan.row_revision,
                applied.calendar_revision,
                "link",
            )
            .unwrap();

        let args = json!({"activityId": activity});
        let tool = CoachToolName::GetActivityDetail;
        let pending = run("pending");
        let preview = pending.execute(tool, args.clone()).await.unwrap();
        assert!(
            preview.as_json().unwrap()["data"]
                .get("intervalExecution")
                .is_none()
        );
        assert_eq!(
            pending.used_categories(),
            [ActivityFacts, DeterministicMetrics]
        );
        finish("pending");

        let review = crate::execution::review(&storage.connection().unwrap(), &activity)
            .unwrap()
            .unwrap();
        let saved = crate::execution::save(
            &storage,
            &activity,
            &review.revision,
            vec![Some(0), None, Some(2), Some(3), Some(4), Some(5)],
        )
        .unwrap();
        assert!(saved.snapshot_at_link);
        // Simulate a current plan with narrower dependencies. The saved
        // targets still require the original planning-context permission.
        storage.connection().unwrap().execute(
            r#"UPDATE coach_plan_lineage SET categories_json = '["goalsAndSchedule"]' WHERE plan_id = ?1"#,
            [&plan.id],
        ).unwrap();
        let shared = run("saved");
        let output = shared.execute(tool, args.clone()).await.unwrap();
        let result = &output.as_json().unwrap()["data"]["intervalExecution"];
        assert_eq!(result["stepCount"], 6);
        assert_eq!(result["matchedStepCount"], 5);
        assert_eq!(result["truncated"], false);
        assert_eq!(
            result["steps"][0],
            json!({
                "stepNumber": 1, "role": "work",
                "target": {"distanceM": 1000.0, "paceRangeSecondsPerKm":[390.0,410.0]},
                "actual": {"intervalNumber": 1, "source":"lap", "timerSeconds":400.0,
                           "distanceM":1000.0, "paceSecondsPerKm":400.0}
            })
        );
        assert_eq!(result["steps"][1]["actual"], Value::Null);
        assert!(!result.to_string().contains("Private"));
        assert!(!result.to_string().contains(&plan.id));
        let sources = storage.list_coach_evidence("saved").unwrap();
        assert!(sources.iter().any(|e| e.reference == result["reference"]
            && e.entity_id == activity
            && e.method_version.as_ref() == Some(&saved.version)));
        assert_eq!(
            storage.list_coach_tool_calls("saved").unwrap()[0].categories,
            ConsentCategory::DEFAULTS_ON
        );
        let message = storage
            .append_coach_message(&NewMessage {
                run_id: Some(shared.run_id.clone()),
                conversation_id: conversation.clone(),
                role: MessageRole::Assistant,
                status: MessageStatus::Complete,
                content: "Matched five steps".into(),
                consent_revision: shared.consent.revision,
                categories: shared.used_categories(),
                dataset_revision: shared.dataset_revision,
                calendar_revision: shared.calendar_revision,
            })
            .unwrap();
        assert!(is_replayable(&message, &shared.consent));
        finish("saved");

        for revoked in [
            PlanningContext,
            GoalsAndSchedule,
            ActivityFacts,
            DeterministicMetrics,
        ] {
            let mut enabled = ConsentCategory::DEFAULTS_ON.to_vec();
            enabled.retain(|category| *category != revoked);
            let current = storage.coach_config().unwrap().consent;
            let consent = storage
                .update_coach_consent(&enabled, current.revision)
                .unwrap()
                .consent;
            assert!(!is_replayable(&message, &consent));
            let reader = run(revoked.as_str());
            let output = reader.execute(tool, args.clone()).await.unwrap();
            let value = output.as_json().unwrap();
            if matches!(revoked, ActivityFacts | DeterministicMetrics) {
                assert_eq!(value["consentDisabled"], true);
                assert!(reader.used_categories().is_empty());
            } else {
                assert!(value["data"]["activity"].is_object());
                assert_eq!(
                    reader.used_categories(),
                    [ActivityFacts, DeterministicMetrics]
                );
            }
            assert!(value["data"].get("intervalExecution").is_none());
            assert!(
                storage
                    .list_coach_evidence(revoked.as_str())
                    .unwrap()
                    .iter()
                    .all(|e| e.method_version.as_ref() != Some(&saved.version))
            );
            finish(revoked.as_str());
        }

        // The link snapshot cannot override unknown current provenance.
        storage
            .update_coach_consent(
                &ConsentCategory::DEFAULTS_ON,
                storage.coach_config().unwrap().consent.revision,
            )
            .unwrap();
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE coach_plan_lineage SET categories_json = NULL WHERE plan_id = ?1",
                [&plan.id],
            )
            .unwrap();
        let hidden = run("unknown").execute(tool, args).await.unwrap();
        assert!(
            hidden.as_json().unwrap()["data"]
                .get("intervalExecution")
                .is_none()
        );
        finish("unknown");
    }

    #[tokio::test]
    async fn interval_evidence_bounds_expanded_steps_and_redacts_heart_rate_and_plan_text() {
        let dir = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(dir.path(), "Europe/Madrid").unwrap();
        let activity = six_lap_run(&storage);
        let input = serde_json::from_value(json!({
            "localDate": "2026-09-18", "sport": "running", "notes": "Private instructions",
            "blocks": [{"repeatCount": 31, "steps": [
                {"role":"work", "targetKind":"duration", "targetValue":400,
                 "intensityKind":"heartRate", "intensityLow":140, "intensityHigh":160},
                {"role":"recovery", "targetKind":"distance", "targetValue":1000}
            ]}]
        }))
        .unwrap();
        let plan = storage
            .create_plan(&input, storage.calendar_revision().unwrap(), "plan")
            .unwrap();
        storage
            .link_plan_actual(
                &plan.plan.id,
                &activity,
                plan.plan.row_revision,
                plan.calendar_revision,
                "link",
            )
            .unwrap();
        let review = crate::execution::review(&storage.connection().unwrap(), &activity)
            .unwrap()
            .unwrap();
        let mut matches = vec![None; 62];
        matches[0] = Some(0);
        matches[61] = Some(5);
        crate::execution::save(&storage, &activity, &review.revision, matches).unwrap();
        let consent = storage
            .update_coach_consent(&ConsentCategory::ALL, 1)
            .unwrap()
            .consent;
        let conversation = storage.create_coach_conversation(None).unwrap().id;
        let runtime = test_runtime(&storage, &conversation, "long", consent);
        let output = runtime
            .execute(
                CoachToolName::GetActivityDetail,
                json!({"activityId":activity}),
            )
            .await
            .unwrap();
        let result = &output.as_json().unwrap()["data"]["intervalExecution"];
        assert_eq!(
            result["steps"].as_array().unwrap().len(),
            MAX_INTERVAL_STEPS
        );
        assert_eq!(result["truncated"], true);
        assert_eq!(result["stepCount"], 62);
        assert_eq!(result["matchedStepCount"], 2);
        assert_eq!(
            result["steps"][0]["target"],
            json!({"durationSeconds":400.0})
        );
        assert!(!result.to_string().contains("heartRate"));
        assert!(!result.to_string().contains("Private"));
        assert!(
            !runtime
                .used_categories()
                .contains(&ConsentCategory::PlanningContext)
        );

        // A damaged review withholds interval evidence, not the activity.
        storage
            .finish_coach_run(
                "long",
                crate::coach::records::RunStatus::Finished,
                Some(1),
                Default::default(),
                None,
            )
            .unwrap();
        storage
            .connection()
            .unwrap()
            .execute("UPDATE execution_reviews SET matches_json = '[0]'", [])
            .unwrap();
        let consent = storage.coach_config().unwrap().consent;
        let damaged = test_runtime(&storage, &conversation, "damaged", consent);
        let output = damaged
            .execute(
                CoachToolName::GetActivityDetail,
                json!({"activityId":activity}),
            )
            .await
            .unwrap();
        let data = &output.as_json().unwrap()["data"];
        assert!(data["activity"].is_object());
        assert!(data["metrics"].is_object());
        assert!(data.get("intervalExecution").is_none());
        assert!(
            !damaged
                .used_categories()
                .contains(&ConsentCategory::GoalsAndSchedule)
        );
    }

    #[tokio::test]
    async fn schedule_only_consent_hides_activity_facts_and_tracks_emitted_categories() {
        use crate::planner::{
            NewManualActivity, NewPlan, StepRole, StepTargetKind, WorkoutBlockInput,
            WorkoutStepInput,
        };

        let dir = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(dir.path(), "Europe/Madrid").unwrap();
        let day = storage.today_local_date().unwrap();
        let plan = storage
            .create_plan(
                &NewPlan {
                    local_date: day.clone(),
                    local_time: None,
                    sport: "running".into(),
                    title: Some("Easy run".into()),
                    notes: None,
                    target_rpe: None,
                    blocks: vec![WorkoutBlockInput {
                        repeat_count: None,
                        steps: vec![WorkoutStepInput {
                            role: StepRole::Work,
                            target_kind: StepTargetKind::Duration,
                            target_value: 1800.0,
                            intensity_kind: None,
                            intensity_low: None,
                            intensity_high: None,
                        }],
                    }],
                },
                storage.calendar_revision().unwrap(),
                "plan",
            )
            .unwrap();
        let activity = storage
            .create_manual_activity(
                &NewManualActivity {
                    local_date: day.clone(),
                    local_time: None,
                    sport: "running".into(),
                    duration_seconds: 1234.0,
                    distance_m: Some(4321.0),
                    session_rpe: None,
                    note: None,
                    shoe_id: None,
                    plan_id: Some(plan.plan.id.clone()),
                    expected_plan_revision: Some(plan.plan.row_revision),
                },
                plan.calendar_revision,
                "activity",
            )
            .unwrap();
        let conversation = storage.create_coach_conversation(None).unwrap();
        let consent = storage
            .update_coach_consent(&[ConsentCategory::GoalsAndSchedule], 1)
            .unwrap()
            .consent;
        let runtime = test_runtime(&storage, &conversation.id, "run", consent);
        let output = runtime
            .execute(
                CoachToolName::GetGoalsAndSchedule,
                json!({"startDate": day, "endDate": day}),
            )
            .await
            .unwrap();
        let value = output.as_json().unwrap();
        let data = &value["data"];
        assert_eq!(data["plans"][0]["title"], "Easy run");
        assert!(data["goals"].is_array());
        assert!(data.get("manualActivities").is_none() || data["manualActivities"] == json!([]));
        assert!(data.get("actualActivities").is_none() || data["actualActivities"] == json!([]));
        assert!(!value.to_string().contains(&activity.activity.id));
        for field in [
            "actuals",
            "actualDurationSeconds",
            "actualDistanceM",
            "missingDurationCount",
            "missingDistanceCount",
            "durationDeltaSeconds",
            "distanceDeltaM",
        ] {
            assert!(data["plans"][0].get(field).is_none(), "{field} leaked");
        }
        assert_eq!(
            runtime.used_categories(),
            vec![ConsentCategory::GoalsAndSchedule]
        );
        assert_eq!(
            storage.list_coach_tool_calls("run").unwrap()[0].categories,
            vec![ConsentCategory::GoalsAndSchedule]
        );

        storage
            .finish_coach_run(
                "run",
                crate::coach::records::RunStatus::Finished,
                Some(1),
                crate::coach::contract::CoachUsage::default(),
                None,
            )
            .unwrap();
        let consent = storage
            .update_coach_consent(
                &[
                    ConsentCategory::GoalsAndSchedule,
                    ConsentCategory::ActivityFacts,
                ],
                2,
            )
            .unwrap()
            .consent;
        let runtime = test_runtime(&storage, &conversation.id, "run-activity", consent);
        let output = runtime
            .execute(
                CoachToolName::GetGoalsAndSchedule,
                json!({"startDate": day, "endDate": day}),
            )
            .await
            .unwrap();
        let value = output.as_json().unwrap();
        assert_eq!(
            value["data"]["manualActivities"][0]["id"],
            activity.activity.id
        );
        assert_eq!(
            value["data"]["actualActivities"][0]["activityId"],
            activity.activity.id
        );
        assert_eq!(
            value["data"]["plans"][0]["actuals"][0]["activityId"],
            activity.activity.id
        );
        assert_eq!(
            runtime.used_categories(),
            vec![
                ConsentCategory::GoalsAndSchedule,
                ConsentCategory::ActivityFacts
            ]
        );
        assert_eq!(
            storage.list_coach_tool_calls("run-activity").unwrap()[0].categories,
            vec![
                ConsentCategory::GoalsAndSchedule,
                ConsentCategory::ActivityFacts
            ]
        );
        let categories: String = storage
            .connection()
            .unwrap()
            .query_row(
                "SELECT categories_json FROM coach_evidence WHERE run_id = ?1 LIMIT 1",
                ["run-activity"],
                |row| row.get(0),
            )
            .unwrap();
        assert!(categories.contains("activityFacts"));
    }

    #[test]
    fn strip_note_fields_removes_nested_notes_only() {
        let value = json!({
            "note": "activity annotation fixture",
            "title": "keep",
            "nested": { "notes": "planner note fixture", "value": 3 },
            "list": [{ "note": "x", "id": "1" }]
        });
        let stripped = strip_note_fields(value);
        assert!(stripped.get("note").is_none());
        assert!(stripped["nested"].get("notes").is_none());
        assert!(stripped["list"][0].get("note").is_none());
        assert_eq!(stripped["title"], "keep");
        assert_eq!(stripped["nested"]["value"], 3);
        assert_eq!(stripped["list"][0]["id"], "1");
    }

    #[test]
    fn range_validation_enforces_real_dates_and_bounds() {
        let ok = parse_range("2026-09-01", "2026-09-30", 366).unwrap();
        assert_eq!(ok.0.to_string(), "2026-09-01");
        assert!(parse_range("2026-09-31", "2026-09-30", 366).is_err());
        assert!(parse_range("2026-09-30", "2026-09-01", 366).is_err());
        assert!(parse_range("2020-01-01", "2026-09-30", 366).is_err());
    }

    #[test]
    fn note_snippet_windows_around_the_match() {
        let note = format!("{}target{}", "a".repeat(100), "b".repeat(100));
        let snippet = note_snippet(&note, "target");
        assert!(snippet.contains("target"));
        assert!(snippet.starts_with('…'));
        assert!(snippet.ends_with('…'));
        let short = note_snippet("hello", "missing");
        assert_eq!(short, "hello");
    }

    #[test]
    fn activity_summary_formats_units_and_missing_values() {
        assert_eq!(
            activity_value_summary(Some(5_273.0), Some(1_791.0)),
            "5.27 km · 29:51"
        );
        assert_eq!(
            activity_value_summary(None, None),
            "distance unavailable · duration unavailable"
        );
    }

    #[test]
    fn load_points_downsample_and_flag() {
        let rows: Vec<DailyLoadRow> = (0..1_000)
            .map(|index| DailyLoadRow {
                local_date: format!("2026-01-{:02}", (index % 28) + 1),
                load: index as f64,
                ctl: 0.0,
                atl: 0.0,
                tsb: 0.0,
                day_kind: crate::metrics::daily::DayKind::Full,
            })
            .collect();
        let (points, downsampled) = load_points_with_flag(&rows, "2026-01-01", "2026-01-31", 500);
        assert!(points.len() <= 500);
        assert!(downsampled);
    }
}
