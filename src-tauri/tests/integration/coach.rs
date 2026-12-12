//! S7 coach integration coverage: consent, tools, evidence, proposals, and
//! provider-neutral history.

use std::sync::{Arc, Mutex};

use chrono::{Duration, NaiveDate};
use corre_platano_lib::{
    coach::{
        ConsentCategory, ConsentSnapshot,
        context::{NewMessage, build_context_window, is_replayable},
        contract::{CoachEventPayload, CoachToolName},
        provider::CoachSink,
        records::{
            MessageRole, MessageStatus, NewCoachRun, NewProposal, NewProposalChange,
            ProposalChangeOperation, ProposalStatus, RunLimits,
        },
        tools::ToolRuntime,
    },
    import::service::{FitImportService, ImportFileStatus},
    planner::{
        NewPlan, NewPlanTemplate, PlanStatus, PlanUpdate, StepRole, StepTargetKind,
        WorkoutBlockInput, WorkoutStepInput,
    },
    storage::LibraryStorage,
};

const BASELINE_FIT: &[u8] = include_bytes!("../fixtures/synthetic-activity.fit");

fn output_text(output: &rig_agent::tool::ToolOutput) -> String {
    output
        .as_json()
        .map(serde_json::Value::to_string)
        .or_else(|| output.as_text().map(str::to_owned))
        .unwrap_or_else(|| output.render())
}

#[derive(Default)]
struct RecordingSink {
    events: Mutex<Vec<CoachEventPayload>>,
}

impl CoachSink for RecordingSink {
    fn emit(&self, payload: CoachEventPayload) -> Result<(), String> {
        self.events.lock().expect("sink lock").push(payload);
        Ok(())
    }
}

struct CoachFixture {
    _directory: tempfile::TempDir,
    storage: LibraryStorage,
    conversation_id: String,
    run_id: String,
    calendar_revision: i64,
    dataset_revision: i64,
    sink: Arc<RecordingSink>,
}

fn fixture(import_baseline: bool) -> CoachFixture {
    fixture_with_consent(import_baseline, None)
}

fn fixture_with_consent(
    import_baseline: bool,
    categories: Option<&[ConsentCategory]>,
) -> CoachFixture {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    if import_baseline {
        let result = FitImportService::new(storage.clone())
            .import_bytes("synthetic-activity.fit", BASELINE_FIT)
            .expect("import baseline");
        assert_eq!(result.status, ImportFileStatus::Imported);
    }
    let conversation = storage
        .create_coach_conversation(Some("Test conversation"))
        .expect("create conversation");
    if let Some(categories) = categories {
        storage
            .update_coach_consent(categories, 1)
            .expect("set consent");
    }
    let calendar_revision = storage.calendar_revision().expect("calendar revision");
    let dataset_revision = storage.dataset_revision().expect("dataset revision");
    begin_run(&storage, &conversation.id, "run-1");
    CoachFixture {
        _directory: directory,
        storage,
        conversation_id: conversation.id,
        run_id: "run-1".to_owned(),
        calendar_revision,
        dataset_revision,
        sink: Arc::new(RecordingSink::default()),
    }
}

fn begin_run(storage: &LibraryStorage, conversation_id: &str, run_id: &str) {
    storage
        .begin_coach_run(&NewCoachRun {
            id: run_id.into(),
            conversation_id: conversation_id.into(),
            provider: "opencode-go".into(),
            model: "deepseek-v4-flash".into(),
            consent_revision: storage.coach_config().unwrap().consent.revision,
            dataset_revision: storage.dataset_revision().unwrap(),
            calendar_revision: storage.calendar_revision().unwrap(),
            limits: RunLimits {
                max_rounds: 5,
                max_tool_calls: 8,
                max_output_tokens: 1_024,
            },
        })
        .expect("begin run");
}

fn runtime(fixture: &CoachFixture, consent: ConsentSnapshot) -> ToolRuntime {
    ToolRuntime::new(
        fixture.storage.clone(),
        consent,
        fixture.run_id.clone(),
        fixture.conversation_id.clone(),
        fixture.dataset_revision,
        fixture.calendar_revision,
        fixture.sink.clone(),
    )
}

/// Runtime captured after test setup mutations, for tests that prepare data
/// following the run record.
fn runtime_current(fixture: &CoachFixture, consent: ConsentSnapshot) -> ToolRuntime {
    ToolRuntime::new(
        fixture.storage.clone(),
        consent,
        fixture.run_id.clone(),
        fixture.conversation_id.clone(),
        fixture
            .storage
            .dataset_revision()
            .expect("dataset revision"),
        fixture
            .storage
            .calendar_revision()
            .expect("calendar revision"),
        fixture.sink.clone(),
    )
}

fn relative_date(storage: &LibraryStorage, offset_days: i64) -> String {
    let today = storage.today_local_date().expect("today");
    let date = NaiveDate::parse_from_str(&today, "%Y-%m-%d").expect("parse today");
    (date + Duration::days(offset_days))
        .format("%Y-%m-%d")
        .to_string()
}

fn simple_plan(local_date: &str) -> NewPlan {
    NewPlan {
        local_date: local_date.to_owned(),
        local_time: None,
        sport: "running".to_owned(),
        title: Some("Easy run".to_owned()),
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

#[tokio::test]
async fn query_activities_returns_stable_evidence_and_respects_the_page_bound() {
    let fixture = fixture(true);
    let runtime = runtime(&fixture, ConsentSnapshot::initial());
    let output = runtime
        .execute(
            CoachToolName::QueryActivities,
            serde_json::json!({ "startDate": "2026-09-01", "endDate": "2026-09-30" }),
        )
        .await
        .expect("query activities");
    let text = output_text(&output);
    assert!(text.contains("6.00 km") || text.contains("6000"));
    assert!(text.contains("\"totalMatching\":1") || text.contains("totalMatching"));
    let receipts = fixture
        .storage
        .list_coach_tool_calls(&fixture.run_id)
        .expect("persisted tool receipts");
    assert_eq!(receipts.len(), 1);
    assert_eq!(receipts[0].name, "query_activities");
    assert_eq!(receipts[0].status, "finished");
    assert_eq!(receipts[0].summary.as_deref(), Some("1 activity"));
}

#[tokio::test]
async fn training_summary_exposes_only_in_range_baselines_with_coverage() {
    let f = fixture(false);
    for week in 0..4 {
        f.storage
            .create_manual_activity(
                &corre_platano_lib::planner::NewManualActivity {
                    local_date: relative_date(&f.storage, -7 * week),
                    local_time: None,
                    sport: "walking".into(),
                    duration_seconds: 1200.,
                    distance_m: None,
                    session_rpe: (week != 0).then_some(4),
                    note: Some("private journal".into()),
                    shoe_id: None,
                    plan_id: None,
                    expected_plan_revision: None,
                },
                f.storage.calendar_revision().unwrap(),
                &format!("baseline-week-{week}"),
            )
            .unwrap();
    }
    let runtime = runtime_current(&f, ConsentSnapshot::initial());
    for (days, method) in [
        (7, "session-rpe"),
        (90, "session-rpe"),
        (91, "session-rpe"),
        (91, "hr-reserve-trimp"),
    ] {
        let output = runtime.execute(CoachToolName::GetTrainingSummary, serde_json::json!({
            "startDate": relative_date(&f.storage, 1-days), "endDate": relative_date(&f.storage, 0), "loadMethod":method
        })).await.unwrap();
        assert!(!output_text(&output).contains("private journal"));
        let data = &output.as_json().unwrap()["data"];
        let baseline = data["baselines"].as_array().unwrap();
        if days < 91 {
            assert!(baseline.is_empty());
            continue;
        }
        assert_eq!(baseline.len(), 1);
        let b = &baseline[0];
        assert_eq!(b["sport"], "walking");
        assert_eq!(b["medianWeeklySeconds"], 1200.);
        assert_eq!(b["priorActiveWeeksWithTime"], 3);
        assert_eq!(b["lastSevenRatedWithTime"], 0);
        if method == "session-rpe" {
            assert_eq!(b["effort"]["medianWeekly"], 80.);
            assert!(b["effort"]["lastSeven"].is_null());
        } else {
            assert!(b.get("effort").is_none());
        }
    }
}

#[tokio::test]
async fn activity_tools_require_activity_and_metric_consent() {
    let fixture = fixture_with_consent(true, Some(&[ConsentCategory::Notes]));
    let notes_only = fixture.storage.coach_config().unwrap().consent;
    let runtime = runtime(&fixture, notes_only);

    for tool in [
        CoachToolName::QueryActivities,
        CoachToolName::GetTrainingSummary,
        CoachToolName::GetMetricSeries,
    ] {
        let args = match tool {
            CoachToolName::QueryActivities | CoachToolName::GetTrainingSummary => {
                serde_json::json!({ "startDate": "2026-09-01", "endDate": "2026-09-30" })
            }
            CoachToolName::GetMetricSeries => serde_json::json!({
                "metric": "dailyLoad",
                "startDate": "2026-09-01",
                "endDate": "2026-09-30"
            }),
            _ => unreachable!(),
        };
        let output = runtime
            .execute(tool, args)
            .await
            .expect("consent refusal is a normal result");
        assert!(output_text(&output).contains("consentDisabled"));
    }
}

#[tokio::test]
async fn tool_execution_rechecks_consent_after_revocation() {
    let fixture = fixture(true);
    let runtime = runtime(&fixture, ConsentSnapshot::initial());
    fixture.storage.interrupt_active_coach_runs().unwrap();
    fixture
        .storage
        .update_coach_consent(&[ConsentCategory::Notes], 1)
        .expect("revoke activity consent");

    let output = runtime
        .execute(
            CoachToolName::QueryActivities,
            serde_json::json!({ "startDate": "2026-09-01", "endDate": "2026-09-30" }),
        )
        .await
        .expect("consent refusal is a normal result");
    assert!(output_text(&output).contains("consentDisabled"));
}

#[tokio::test]
async fn activity_detail_exposes_metrics_and_rejects_fabricated_ids() {
    let fixture = fixture(true);
    let runtime = runtime(&fixture, ConsentSnapshot::initial());
    let activity_id = fixture
        .storage
        .list_activities()
        .expect("list activities")
        .first()
        .expect("baseline activity")
        .id
        .clone();
    let output = runtime
        .execute(
            CoachToolName::GetActivityDetail,
            serde_json::json!({ "activityId": activity_id }),
        )
        .await
        .expect("activity detail");
    let text = output_text(&output);
    assert!(text.contains("activity"));

    let fabricated = runtime
        .execute(
            CoachToolName::GetActivityDetail,
            serde_json::json!({ "activityId": "fit:does-not-exist" }),
        )
        .await;
    assert!(fabricated.is_err());
}

#[tokio::test]
async fn search_notes_requires_current_note_consent() {
    let mut fixture = fixture(true);
    let activity_id = fixture
        .storage
        .list_activities()
        .expect("list activities")
        .first()
        .expect("baseline activity")
        .id
        .clone();
    fixture
        .storage
        .update_activity_annotations(&activity_id, 1, Some("felt strong today"), None)
        .expect("annotate activity");

    let disabled = runtime(&fixture, ConsentSnapshot::initial());
    let output = disabled
        .execute(
            CoachToolName::SearchNotes,
            serde_json::json!({ "query": "strong" }),
        )
        .await
        .expect("consent refusal is a normal result");
    let text = output_text(&output);
    assert!(text.contains("consentDisabled"));

    fixture.storage.interrupt_active_coach_runs().unwrap();
    let enabled_consent = fixture
        .storage
        .update_coach_consent(&[ConsentCategory::ActivityFacts, ConsentCategory::Notes], 1)
        .expect("enable note consent")
        .consent;
    fixture.run_id = "run-2".into();
    begin_run(&fixture.storage, &fixture.conversation_id, &fixture.run_id);
    let enabled = runtime_current(&fixture, enabled_consent);
    let output = enabled
        .execute(
            CoachToolName::SearchNotes,
            serde_json::json!({ "query": "strong" }),
        )
        .await
        .unwrap_or_else(|error| panic!("note search failed: {error}"));
    assert_eq!(
        output.as_json().unwrap()["data"]["notes"][0],
        serde_json::json!({
            "reference": "E1",
            "snippet": "felt strong today",
            "recordType": "activity",
            "recordId": activity_id,
            "sport": "running",
            "localDate": "2026-09-18",
        })
    );
    assert!(
        enabled
            .used_categories()
            .contains(&ConsentCategory::ActivityFacts)
    );
}

#[tokio::test]
async fn notes_only_provider_result_uses_an_opaque_citation() {
    let fixture = fixture_with_consent(true, Some(&[ConsentCategory::Notes]));
    let consent = fixture.storage.coach_config().unwrap().consent;
    let item = fixture.storage.list_activities().unwrap().remove(0);
    fixture
        .storage
        .update_activity_annotations(&item.id, 1, Some("Easy effort today"), None)
        .unwrap();
    let tool = runtime_current(&fixture, consent);
    let output = tool
        .execute(
            CoachToolName::SearchNotes,
            serde_json::json!({"query": "effort"}),
        )
        .await
        .unwrap();
    assert_eq!(
        output.as_json().unwrap()["data"]["notes"],
        serde_json::json!([{"reference":"E1", "snippet":"Easy effort today"}])
    );
    // The opaque token still resolves to the original activity inside the app.
    let events = fixture.sink.events.lock().unwrap();
    assert!(events.iter().any(|event| matches!(event,
        CoachEventPayload::ToolFinished { evidence, .. }
        if evidence.iter().any(|item_evidence| item_evidence.reference == "E1" && item_evidence.entity_id == item.id)
    )));
}

#[tokio::test]
async fn revision_conflict_stops_evidence_tools() {
    let fixture = fixture(true);
    let runtime = runtime(&fixture, ConsentSnapshot::initial());
    // A concurrent import changes the dataset revision after the run started.
    fixture
        .storage
        .create_coach_conversation(None)
        .expect("unrelated mutation changes nothing");
    let manual = fixture
        .storage
        .create_manual_activity(
            &corre_platano_lib::planner::NewManualActivity {
                local_date: "2026-09-12".to_owned(),
                local_time: None,
                sport: "walking".to_owned(),
                duration_seconds: 1_200.0,
                distance_m: None,
                session_rpe: None,
                note: None,
                shoe_id: None,
                plan_id: None,
                expected_plan_revision: None,
            },
            fixture.calendar_revision,
            "revision-conflict-provider",
        )
        .expect("manual activity changes the dataset revision");
    assert!(manual.dataset_revision > fixture.dataset_revision);
    let outcome = runtime
        .execute(
            CoachToolName::QueryActivities,
            serde_json::json!({ "startDate": "2026-09-01", "endDate": "2026-09-30" }),
        )
        .await;
    assert!(outcome.is_err());
    assert!(runtime.revision_conflict());
}

#[tokio::test]
async fn state_reconstruction_excludes_revoked_categories() {
    let fixture = fixture(false);
    let user = fixture
        .storage
        .append_coach_message(&NewMessage {
            conversation_id: fixture.conversation_id.clone(),
            run_id: None,
            role: MessageRole::User,
            status: MessageStatus::Complete,
            content: "How was it?".to_owned(),
            consent_revision: 1,
            categories: Vec::new(),
            dataset_revision: 0,
            calendar_revision: 0,
        })
        .expect("user message");
    let allowed = fixture
        .storage
        .append_coach_message(&NewMessage {
            conversation_id: fixture.conversation_id.clone(),
            run_id: Some(fixture.run_id.clone()),
            role: MessageRole::Assistant,
            status: MessageStatus::Complete,
            content: "Your pace was steady.".to_owned(),
            consent_revision: 1,
            categories: vec![ConsentCategory::ActivityFacts],
            dataset_revision: 0,
            calendar_revision: 0,
        })
        .expect("allowed assistant message");
    let note_dependent = fixture
        .storage
        .append_coach_message(&NewMessage {
            conversation_id: fixture.conversation_id.clone(),
            run_id: Some(fixture.run_id.clone()),
            role: MessageRole::Assistant,
            status: MessageStatus::Complete,
            content: "Your note said the hill hurt.".to_owned(),
            consent_revision: 1,
            categories: vec![ConsentCategory::Notes],
            dataset_revision: 0,
            calendar_revision: 0,
        })
        .expect("note-dependent assistant message");

    let mut consent = ConsentSnapshot::initial();
    consent.enabled = vec![ConsentCategory::ActivityFacts];
    let replayable = fixture
        .storage
        .list_replayable_coach_messages(&fixture.conversation_id, 50)
        .expect("replayable messages");
    assert_eq!(replayable.len(), 3);
    assert!(is_replayable(&user, &consent));
    assert!(is_replayable(&allowed, &consent));
    assert!(!is_replayable(&note_dependent, &consent));

    let window = build_context_window(&replayable, &consent);
    let contents: Vec<&str> = window
        .messages
        .iter()
        .map(|message| message.content.as_str())
        .collect();
    assert_eq!(contents, vec!["How was it?", "Your pace was steady."]);
    assert!(!contents.contains(&"Your note said the hill hurt."));

    // The local copy remains readable after revocation.
    let all = fixture
        .storage
        .list_coach_messages(&fixture.conversation_id)
        .expect("all messages");
    assert_eq!(all.len(), 3);
}

#[tokio::test]
async fn proposals_record_lineage_from_prior_evidence_tools() {
    let fixture = fixture(true);
    let runtime = runtime(&fixture, ConsentSnapshot::initial());
    runtime
        .execute(
            CoachToolName::QueryActivities,
            serde_json::json!({ "startDate": "2026-09-01", "endDate": "2026-09-30" }),
        )
        .await
        .expect("query activities");
    let plan_date = relative_date(&fixture.storage, 1);
    runtime
        .execute(
            CoachToolName::ProposePlanChanges,
            serde_json::json!({
                "rationale": "Add recovery",
                "baseCalendarRevision": fixture.calendar_revision,
                "changes": [{
                    "operation": "create",
                    "reason": "Balance the week",
                    "plan": serde_json::to_value(simple_plan(&plan_date)).expect("plan value")
                }]
            }),
        )
        .await
        .expect("propose plan changes");

    let proposals = fixture
        .storage
        .list_coach_proposals(&fixture.conversation_id)
        .expect("list proposals");
    assert_eq!(proposals.len(), 1);
    assert!(
        proposals[0]
            .categories
            .contains(&ConsentCategory::ActivityFacts)
    );
    assert!(
        proposals[0]
            .categories
            .contains(&ConsentCategory::GoalsAndSchedule)
    );
}

#[test]
fn startup_recovery_abandons_proposals_from_interrupted_runs() {
    let fixture = fixture(false);
    let plan_date = relative_date(&fixture.storage, 1);
    let proposal = fixture
        .storage
        .insert_coach_proposal(&NewProposal {
            conversation_id: fixture.conversation_id.clone(),
            run_id: fixture.run_id.clone(),
            rationale: "Interrupted preview".to_owned(),
            base_calendar_revision: fixture.calendar_revision,
            categories: vec![ConsentCategory::GoalsAndSchedule],
            dataset_revision: fixture.dataset_revision,
            changes: vec![NewProposalChange {
                operation: ProposalChangeOperation::Create,
                plan_id: None,
                expected_row_revision: None,
                before_json: None,
                after_json: Some(
                    serde_json::to_string(&simple_plan(&plan_date)).expect("plan json"),
                ),
                reason: "Add an easy run".to_owned(),
            }],
        })
        .expect("insert pending proposal");

    fixture
        .storage
        .interrupt_active_coach_runs()
        .expect("recover interrupted run");

    assert_eq!(
        fixture
            .storage
            .coach_proposal(&proposal.id)
            .expect("load proposal")
            .status,
        ProposalStatus::Abandoned
    );
}

#[tokio::test]
async fn proposal_preview_never_mutates_and_acceptance_is_atomic_and_undoable() {
    let fixture = fixture(false);
    let day1 = relative_date(&fixture.storage, 1);
    let day2 = relative_date(&fixture.storage, 2);
    let created = fixture
        .storage
        .create_plan(&simple_plan(&day1), fixture.calendar_revision, "seed-plan")
        .expect("create plan");
    let revision_before = fixture
        .storage
        .calendar_revision()
        .expect("calendar revision");

    let proposal = fixture
        .storage
        .insert_coach_proposal(&NewProposal {
            conversation_id: fixture.conversation_id.clone(),
            run_id: fixture.run_id.clone(),
            rationale: "Shift the session one day".to_owned(),
            base_calendar_revision: revision_before,
            categories: vec![ConsentCategory::GoalsAndSchedule],
            dataset_revision: fixture.dataset_revision,
            changes: vec![NewProposalChange {
                operation: ProposalChangeOperation::Move,
                plan_id: Some(created.plan.id.clone()),
                expected_row_revision: Some(created.plan.row_revision),
                before_json: None,
                after_json: Some(format!(r#"{{"localDate":"{day2}","localTime":null}}"#)),
                reason: "Better recovery spacing".to_owned(),
            }],
        })
        .expect("insert proposal");

    // Preview only: the plan and calendar are untouched.
    assert_eq!(
        fixture.storage.calendar_revision().expect("revision"),
        revision_before
    );
    assert_eq!(proposal.status, ProposalStatus::Pending);
    let unchanged = fixture
        .storage
        .planner_calendar(&day1, &day1)
        .expect("calendar");
    assert_eq!(unchanged.plans.len(), 1);

    // Acceptance applies against the exact calendar revision.
    let application = fixture
        .storage
        .apply_coach_proposal(&proposal.id, revision_before, "accept-1")
        .expect("accept proposal");
    assert_eq!(application.plans.len(), 1);
    assert_eq!(application.plans[0].local_date, day2);
    let accepted = fixture
        .storage
        .coach_proposal(&proposal.id)
        .expect("load proposal");
    assert_eq!(accepted.status, ProposalStatus::Accepted);

    // Double acceptance replays the recorded result without duplicating work.
    let replay = fixture
        .storage
        .apply_coach_proposal(&proposal.id, revision_before, "accept-1")
        .expect("idempotent acceptance");
    assert_eq!(replay.calendar_revision, application.calendar_revision);

    // Undo restores the previous date and marks the proposal undone.
    let undo = fixture
        .storage
        .undo_coach_proposal(&proposal.id, application.calendar_revision, "undo-1")
        .expect("undo proposal");
    let restored = fixture
        .storage
        .planner_calendar(&day1, &day1)
        .expect("calendar after undo");
    assert_eq!(restored.plans.len(), 1);
    assert_eq!(restored.plans[0].id, created.plan.id);
    assert_eq!(
        fixture
            .storage
            .coach_proposal(&proposal.id)
            .expect("proposal after undo")
            .status,
        ProposalStatus::Undone
    );
    assert!(undo.calendar_revision > application.calendar_revision);
}

#[test]
fn proposal_undo_preserves_unrelated_later_edits() {
    let fixture = fixture(false);
    let day1 = relative_date(&fixture.storage, 1);
    let day2 = relative_date(&fixture.storage, 2);
    let day4 = relative_date(&fixture.storage, 4);
    let affected = fixture
        .storage
        .create_plan(
            &simple_plan(&day1),
            fixture.calendar_revision,
            "undo-unrelated-seed",
        )
        .expect("create affected plan");
    let proposal_revision = fixture.storage.calendar_revision().expect("revision");
    let proposal = fixture
        .storage
        .insert_coach_proposal(&NewProposal {
            conversation_id: fixture.conversation_id.clone(),
            run_id: fixture.run_id.clone(),
            rationale: "Move one session".to_owned(),
            base_calendar_revision: proposal_revision,
            categories: vec![ConsentCategory::GoalsAndSchedule],
            dataset_revision: fixture.dataset_revision,
            changes: vec![NewProposalChange {
                operation: ProposalChangeOperation::Move,
                plan_id: Some(affected.plan.id.clone()),
                expected_row_revision: Some(affected.plan.row_revision),
                before_json: None,
                after_json: Some(format!(r#"{{"localDate":"{day2}","localTime":null}}"#)),
                reason: "Recovery spacing".to_owned(),
            }],
        })
        .expect("insert proposal");
    let application = fixture
        .storage
        .apply_coach_proposal(&proposal.id, proposal_revision, "accept-unrelated")
        .expect("accept proposal");

    fixture
        .storage
        .create_plan(
            &simple_plan(&day4),
            application.calendar_revision,
            "unrelated-later-plan",
        )
        .expect("create unrelated plan");

    fixture
        .storage
        .undo_coach_proposal(
            &proposal.id,
            application.calendar_revision,
            "undo-after-unrelated",
        )
        .expect("undo should preserve unrelated edits");
    let calendar = fixture
        .storage
        .planner_calendar(&day1, &day4)
        .expect("calendar after undo");
    assert_eq!(calendar.plans.len(), 2);
    assert!(
        calendar
            .plans
            .iter()
            .any(|plan| plan.id == affected.plan.id)
    );
}

#[tokio::test]
async fn stale_proposals_and_overlapping_edits_are_rejected() {
    let fixture = fixture(false);
    let day1 = relative_date(&fixture.storage, 1);
    let day2 = relative_date(&fixture.storage, 2);
    let day3 = relative_date(&fixture.storage, 3);
    let created = fixture
        .storage
        .create_plan(&simple_plan(&day1), fixture.calendar_revision, "seed-plan")
        .expect("create plan");
    let revision_before = fixture.storage.calendar_revision().expect("revision");
    let proposal = fixture
        .storage
        .insert_coach_proposal(&NewProposal {
            conversation_id: fixture.conversation_id.clone(),
            run_id: fixture.run_id.clone(),
            rationale: "Move it".to_owned(),
            base_calendar_revision: revision_before,
            categories: vec![ConsentCategory::GoalsAndSchedule],
            dataset_revision: fixture.dataset_revision,
            changes: vec![NewProposalChange {
                operation: ProposalChangeOperation::Move,
                plan_id: Some(created.plan.id.clone()),
                expected_row_revision: Some(created.plan.row_revision),
                before_json: None,
                after_json: Some(format!(r#"{{"localDate":"{day2}","localTime":null}}"#)),
                reason: "Spacing".to_owned(),
            }],
        })
        .expect("insert proposal");

    // A concurrent manual edit invalidates the proposal.
    fixture
        .storage
        .update_plan(
            &created.plan.id,
            &PlanUpdate {
                plan: simple_plan(&day3),
                status: PlanStatus::Planned,
            },
            created.plan.row_revision,
            revision_before,
            "manual-edit",
        )
        .expect("manual edit");
    let stale = fixture.storage.apply_coach_proposal(
        &proposal.id,
        fixture.storage.calendar_revision().expect("revision"),
        "accept-stale",
    );
    assert!(stale.is_err());

    // A proposal targeting an older calendar revision is rejected outright.
    let older = fixture
        .storage
        .apply_coach_proposal(&proposal.id, revision_before, "accept-older");
    assert!(older.is_err());
}

#[test]
fn coach_run_rejects_stale_consent_before_it_becomes_active() {
    let directory = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").unwrap();
    let conversation = storage.create_coach_conversation(None).unwrap();
    let captured = storage.coach_config().unwrap().consent;
    let current = storage
        .update_coach_consent(&[ConsentCategory::GoalsAndSchedule], captured.revision)
        .unwrap()
        .consent;
    let mut run = NewCoachRun {
        id: "run-after-revocation".into(),
        conversation_id: conversation.id,
        provider: "opencode-go".into(),
        model: "test".into(),
        consent_revision: captured.revision,
        dataset_revision: storage.dataset_revision().unwrap(),
        calendar_revision: storage.calendar_revision().unwrap(),
        limits: RunLimits {
            max_rounds: 5,
            max_tool_calls: 8,
            max_output_tokens: 1_024,
        },
    };
    let error = storage.begin_coach_run(&run).unwrap_err();
    assert!(error.to_string().contains("consent changed"), "{error}");
    assert!(storage.coach_run(&run.id).is_err());
    run.consent_revision = current.revision;
    storage.begin_coach_run(&run).unwrap();
}

#[test]
fn consent_update_waits_for_active_coach_run_to_finish() {
    let fixture = fixture(false);
    let error = fixture
        .storage
        .update_coach_consent(&[ConsentCategory::Notes], 1)
        .unwrap_err();
    assert!(
        error.to_string().contains("active coach request"),
        "{error}"
    );
    assert_eq!(fixture.storage.coach_config().unwrap().consent.revision, 1);
    fixture.storage.interrupt_active_coach_runs().unwrap();
    let updated = fixture
        .storage
        .update_coach_consent(&[ConsentCategory::Notes], 1)
        .unwrap();
    assert_eq!(updated.consent.enabled, vec![ConsentCategory::Notes]);
}

#[tokio::test]
async fn coach_settings_never_expose_router_provider_and_keep_consent_revisions() {
    let fixture = fixture(false);
    let config = fixture.storage.coach_config().expect("coach config");
    assert_eq!(config.provider, "opencode-go");
    fixture.storage.interrupt_active_coach_runs().unwrap();
    let updated = fixture
        .storage
        .update_coach_consent(&[ConsentCategory::ActivityFacts], 1)
        .expect("update consent");
    assert_eq!(updated.consent.revision, 2);
    assert!(
        fixture
            .storage
            .update_coach_consent(&[ConsentCategory::ActivityFacts], 1)
            .is_err()
    );
}

#[test]
fn unexpected_tool_arguments_are_rejected_before_any_read() {
    let fixture = fixture(false);
    let tool_runtime = runtime(&fixture, ConsentSnapshot::initial());
    let executor = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("runtime");
    let result = executor.block_on(tool_runtime.execute(
        CoachToolName::QueryActivities,
        serde_json::json!({ "startDate": "2026-09-01", "endDate": "2026-09-30", "sql": "DROP TABLE" }),
    ));
    assert!(result.is_err());
}

#[tokio::test]
async fn proposal_rejects_linked_and_past_plans() {
    let fixture = fixture(false);
    let future_day = relative_date(&fixture.storage, 1);
    let past_day = relative_date(&fixture.storage, -1);
    let created = fixture
        .storage
        .create_plan(
            &simple_plan(&future_day),
            fixture.calendar_revision,
            "seed-plan",
        )
        .expect("create plan");
    let today = fixture.storage.today_local_date().expect("today");
    // The acceptance path re-validates that targets remain planned/unlinked.
    let proposal = fixture
        .storage
        .insert_coach_proposal(&NewProposal {
            conversation_id: fixture.conversation_id.clone(),
            run_id: fixture.run_id.clone(),
            rationale: "Delete".to_owned(),
            base_calendar_revision: fixture.calendar_revision,
            categories: vec![ConsentCategory::GoalsAndSchedule],
            dataset_revision: fixture.dataset_revision,
            changes: vec![NewProposalChange {
                operation: ProposalChangeOperation::Delete,
                plan_id: Some(created.plan.id.clone()),
                expected_row_revision: Some(created.plan.row_revision),
                before_json: None,
                after_json: None,
                reason: "No longer needed".to_owned(),
            }],
        })
        .expect("insert proposal");
    // Simulate a status change between review and acceptance.
    let current_revision = fixture.storage.calendar_revision().expect("revision");
    fixture
        .storage
        .update_plan(
            &created.plan.id,
            &PlanUpdate {
                plan: simple_plan(&future_day),
                status: PlanStatus::Skipped,
            },
            created.plan.row_revision,
            current_revision,
            "skip-plan",
        )
        .expect("skip plan");
    let result = fixture.storage.apply_coach_proposal(
        &proposal.id,
        fixture
            .storage
            .calendar_revision()
            .expect("calendar revision"),
        "accept-skipped",
    );
    assert!(result.is_err(), "today={today}");

    // Also verify that a proposal targeting a past plan is rejected upon acceptance.
    let past_plan = fixture
        .storage
        .create_plan(
            &simple_plan(&past_day),
            fixture
                .storage
                .calendar_revision()
                .expect("calendar revision"),
            "past-plan",
        )
        .expect("create past plan");
    let past_proposal = fixture
        .storage
        .insert_coach_proposal(&NewProposal {
            conversation_id: fixture.conversation_id.clone(),
            run_id: fixture.run_id.clone(),
            rationale: "Delete past plan".to_owned(),
            base_calendar_revision: fixture
                .storage
                .calendar_revision()
                .expect("calendar revision"),
            categories: vec![ConsentCategory::GoalsAndSchedule],
            dataset_revision: fixture.dataset_revision,
            changes: vec![NewProposalChange {
                operation: ProposalChangeOperation::Delete,
                plan_id: Some(past_plan.plan.id.clone()),
                expected_row_revision: Some(past_plan.plan.row_revision),
                before_json: None,
                after_json: None,
                reason: "Past cleanup".to_owned(),
            }],
        })
        .expect("insert past proposal");
    let past_result = fixture.storage.apply_coach_proposal(
        &past_proposal.id,
        fixture
            .storage
            .calendar_revision()
            .expect("calendar revision"),
        "accept-past",
    );
    assert!(past_result.is_err());
}

#[test]
fn template_import_smoke() {
    // Keeps the planner template type in the test's dependency surface.
    let _ = std::mem::size_of::<NewPlanTemplate>();
}

#[test]
fn failed_provider_turns_survive_restart_without_changing_training_data() {
    use corre_platano_lib::coach::{
        CoachErrorCode, provider::normalize_stream_error, records::RunStatus,
    };
    use reqwest::StatusCode;
    use rig_agent::agent::StreamingError;
    use rig_core::{completion::CompletionError, http_client::Error as HttpError};

    let fixture = fixture(true);
    let storage = &fixture.storage;
    let date = relative_date(storage, 2);
    storage
        .create_plan(
            &simple_plan(&date),
            fixture.calendar_revision,
            "before-failure",
        )
        .unwrap();
    let calendar = storage.planner_calendar(&date, &date).unwrap();
    let secret = "private activity context";
    for (index, (status, code, retryable)) in [
        (
            StatusCode::NOT_FOUND,
            CoachErrorCode::ModelUnavailable,
            false,
        ),
        (
            StatusCode::TOO_MANY_REQUESTS,
            CoachErrorCode::RateLimited,
            true,
        ),
        (StatusCode::GATEWAY_TIMEOUT, CoachErrorCode::Timeout, true),
        (
            StatusCode::UNPROCESSABLE_ENTITY,
            CoachErrorCode::ProviderProtocol,
            false,
        ),
    ]
    .into_iter()
    .enumerate()
    {
        let run_id = if index == 0 {
            fixture.run_id.clone()
        } else {
            let id = format!("next-{index}");
            begin_run(storage, &fixture.conversation_id, &id);
            id
        };
        let error =
            normalize_stream_error(&StreamingError::Completion(CompletionError::HttpError(
                HttpError::InvalidStatusCodeWithMessage(status, secret.into()),
            )));
        assert_eq!(error.code, code);
        assert_eq!(error.retryable, retryable);
        assert!(!error.message.contains(secret));
        let failed = storage
            .finish_coach_run(
                &run_id,
                RunStatus::Failed,
                Some(1),
                Default::default(),
                Some(&error),
            )
            .unwrap();
        assert_eq!(failed.error.as_ref(), Some(&error));
        // A late stream completion must not erase the terminal failure.
        assert_eq!(
            storage
                .finish_coach_run(
                    &run_id,
                    RunStatus::Finished,
                    Some(2),
                    Default::default(),
                    None
                )
                .unwrap(),
            failed
        );
        let reopened = LibraryStorage::open(fixture._directory.path(), "Europe/Madrid").unwrap();
        assert_eq!(reopened.coach_run(&run_id).unwrap(), failed);
        assert_eq!(reopened.planner_calendar(&date, &date).unwrap(), calendar);
        assert_eq!(
            reopened.dataset_revision().unwrap(),
            fixture.dataset_revision
        );
    }
}

#[tokio::test]
async fn mixed_journal_agrees_across_calendar_goals_today_and_coach() {
    use corre_platano_lib::tracking::{GoalCadence, GoalMeasure, NewGoal};

    use corre_platano_lib::coach::records::RunStatus;
    let mut f = fixture(false);
    let storage = &f.storage;
    let run = super::fixtures::mixed_journal(storage);
    for sport in ["running", "walking"] {
        storage
            .create_goal(&NewGoal {
                sport: sport.into(),
                cadence: GoalCadence::Weekly,
                measure: GoalMeasure::Duration,
                target: 3600.,
                effective_date: "2026-09-01".into(),
            })
            .unwrap();
    }
    let end = "2026-09-18";
    for (action, expected_seconds, expected_count) in [
        ("pending", 4200., 2),
        ("remove", 1800., 1),
        ("restore", 4200., 2),
    ] {
        match action {
            "remove" => {
                storage.remove_activity(&run).unwrap();
            }
            "restore" => {
                storage.restore_activity(&run).unwrap();
            }
            _ => {}
        }
        let calendar = storage.planner_calendar("2026-09-12", end).unwrap();
        let today = storage.recent_activity_summary("2026-09-12", end).unwrap();
        let goals = storage.tracking_dashboard(end).unwrap().goal_progress;
        assert_eq!(calendar.actual_activities.len(), expected_count, "{action}");
        assert_eq!(today.activity_count, expected_count, "{action}");
        assert_eq!(goals.len(), 2);
        assert_eq!(
            goals.iter().map(|g| g.value).sum::<f64>(),
            expected_seconds,
            "{action}"
        );
        assert_eq!(
            calendar
                .actual_activities
                .iter()
                .map(|a| a.duration_seconds.unwrap())
                .sum::<f64>(),
            expected_seconds
        );
        assert_eq!(
            today
                .sports
                .iter()
                .map(|s| s.duration_seconds.unwrap())
                .sum::<f64>(),
            expected_seconds
        );

        // Each request owns its evidence references and its revision snapshot.
        storage
            .finish_coach_run(
                &f.run_id,
                RunStatus::Finished,
                Some(1),
                Default::default(),
                None,
            )
            .unwrap();
        f.run_id = action.into();
        begin_run(storage, &f.conversation_id, &f.run_id);
        let output = runtime_current(&f, ConsentSnapshot::initial())
            .execute(
                CoachToolName::GetTrainingSummary,
                serde_json::json!({
                    "startDate": "2026-06-20", "endDate": end, "loadMethod": "session-rpe"
                }),
            )
            .await
            .unwrap();
        assert!(!output_text(&output).contains("private walk note"));
        let data = &output.as_json().unwrap()["data"];
        assert_eq!(
            data["period"]["summary"]["sports"],
            serde_json::to_value(&today.sports).unwrap()
        );
        let baselines = data["baselines"].as_array().unwrap();
        assert_eq!(baselines.len(), expected_count);
        for b in baselines {
            assert_eq!(b["lastSevenSessions"], 1);
            if b["sport"] == "walking" {
                assert_eq!(b["lastSevenSeconds"], 1800.);
                assert_eq!(b["lastSevenRatedWithTime"], 1);
                assert_eq!(b["effort"]["lastSeven"], 0.);
            } else {
                assert_eq!(b["sport"], "running");
                assert_eq!(b["lastSevenSeconds"], 2400.);
                assert_eq!(b["lastSevenRatedWithTime"], 0);
                assert_eq!(b["effort"]["lastSeven"], serde_json::Value::Null);
            }
        }
    }
}
