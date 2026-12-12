use std::sync::{Arc, Mutex};

use corre_platano_lib::{
    coach::{
        ConsentCategory, ConsentSnapshot,
        contract::{CoachEventPayload, CoachToolName, EvidenceKind},
        provider::CoachSink,
        records::{NewCoachRun, RunLimits, RunStatus},
        tools::ToolRuntime,
    },
    planner::{
        NewPlan, PlannerBatchChange, StepRole, StepTargetKind, WorkoutBlockInput, WorkoutStepInput,
    },
    storage::LibraryStorage,
};
use serde_json::{Value, json};

#[derive(Default)]
struct EvidenceSink(Mutex<Vec<String>>);

impl CoachSink for EvidenceSink {
    fn emit(&self, payload: CoachEventPayload) -> Result<(), String> {
        if let CoachEventPayload::ToolFinished { evidence, .. } = payload {
            self.0.lock().unwrap().extend(
                evidence
                    .into_iter()
                    .filter(|entry| matches!(entry.kind, EvidenceKind::Plan | EvidenceKind::Note))
                    .map(|entry| entry.entity_id),
            );
        }
        Ok(())
    }
}

fn run(
    storage: &LibraryStorage,
    consent: ConsentSnapshot,
    id: &str,
    sink: Arc<EvidenceSink>,
) -> (ToolRuntime, String) {
    let conversation_id = storage.create_coach_conversation(None).unwrap().id;
    let dataset_revision = storage.dataset_revision().unwrap();
    let calendar_revision = storage.calendar_revision().unwrap();
    storage
        .begin_coach_run(&NewCoachRun {
            id: id.into(),
            conversation_id: conversation_id.clone(),
            provider: "opencode-go".into(),
            model: "deepseek-v4-flash".into(),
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
    (
        ToolRuntime::new(
            storage.clone(),
            consent,
            id.into(),
            conversation_id.clone(),
            dataset_revision,
            calendar_revision,
            sink,
        ),
        conversation_id,
    )
}

fn plan(day: &str, title: &str) -> NewPlan {
    NewPlan {
        local_date: day.into(),
        local_time: None,
        sport: "running".into(),
        title: Some(title.into()),
        notes: Some(format!("Training marker: {title}")),
        target_rpe: Some(3),
        blocks: vec![WorkoutBlockInput {
            repeat_count: None,
            steps: vec![WorkoutStepInput {
                role: StepRole::Work,
                target_kind: StepTargetKind::Duration,
                target_value: 1200.0,
                intensity_kind: None,
                intensity_low: None,
                intensity_high: None,
            }],
        }],
    }
}

async fn call(runtime: &ToolRuntime, tool: CoachToolName, arguments: Value) -> Value {
    runtime
        .execute(tool, arguments)
        .await
        .unwrap()
        .as_json()
        .unwrap()
        .clone()
}

async fn propose_create(runtime: &ToolRuntime, revision: i64, day: &str, title: &str) -> String {
    let response = call(
        runtime,
        CoachToolName::ProposePlanChanges,
        json!({
            "rationale": "Follow up on training",
            "baseCalendarRevision": revision,
            "changes": [{
                "operation": "create",
                "reason": "Add recovery",
                "plan": plan(day, title)
            }]
        }),
    )
    .await;
    response["data"]["proposalId"].as_str().unwrap().into()
}

fn finish_run(storage: &LibraryStorage, id: &str) {
    storage
        .finish_coach_run(id, RunStatus::Finished, Some(2), Default::default(), None)
        .unwrap();
}

#[tokio::test]
async fn accepted_coach_proposal_plan_remains_local_after_revoke() {
    let root = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
    let day = storage.today_local_date().unwrap();
    let copy_day = chrono::NaiveDate::parse_from_str(&day, "%Y-%m-%d")
        .unwrap()
        .succ_opt()
        .unwrap()
        .to_string();
    let range = json!({ "startDate": day, "endDate": copy_day });
    let owner = storage
        .create_plan(&plan(&day, "Owner easy run"), 0, "owner-plan")
        .unwrap()
        .plan;
    let revision = storage.calendar_revision().unwrap();
    let (runtime, conversation_id) = run(
        &storage,
        ConsentSnapshot::initial(),
        "original-run",
        Arc::default(),
    );
    call(&runtime, CoachToolName::QueryActivities, range.clone()).await;
    propose_create(&runtime, revision, &day, "Coach recovery session").await;
    finish_run(&storage, "original-run");
    let proposal = &storage.list_coach_proposals(&conversation_id).unwrap()[0];
    assert!(
        proposal
            .categories
            .contains(&ConsentCategory::ActivityFacts)
    );
    let application = storage
        .apply_coach_proposal(&proposal.id, revision, "accept-plan")
        .unwrap();
    let accepted = &application.plans[0];
    let copy = storage
        .copy_plan(
            &accepted.id,
            &copy_day,
            None,
            application.calendar_revision,
            "copy-plan",
        )
        .unwrap();
    let repeat = storage
        .apply_planner_batch(
            "repeat-plan",
            &[PlannerBatchChange::CopyPlan {
                source_plan_id: accepted.id.clone(),
                expected_row_revision: accepted.row_revision,
                local_date: copy_day.clone(),
            }],
            copy.calendar_revision,
        )
        .unwrap();
    assert_eq!(repeat.plans[0].title, accepted.title);
    let (reader, _) = run(
        &storage,
        ConsentSnapshot::initial(),
        "before-revoke",
        Arc::default(),
    );
    let visible = call(&reader, CoachToolName::GetGoalsAndSchedule, range.clone()).await;
    assert_eq!(
        visible["data"]["followThrough"],
        json!([{
            "planId":accepted.id,"date":day,"sport":"running","acceptedChanges":1,
            "currentStatus":"planned","linkedWorkouts":0
        }])
    );
    finish_run(&storage, "before-revoke");
    let consent = storage
        .update_coach_consent(
            &[ConsentCategory::GoalsAndSchedule, ConsentCategory::Notes],
            1,
        )
        .unwrap()
        .consent;
    let evidence = Arc::<EvidenceSink>::default();
    let (runtime, _) = run(&storage, consent, "restricted-run", evidence.clone());
    let schedule = call(&runtime, CoachToolName::GetGoalsAndSchedule, range).await;
    let provider_plans = schedule["data"]["plans"].as_array().unwrap();
    assert_eq!(provider_plans.len(), 1);
    assert_eq!(schedule["data"]["followThrough"], json!([]));
    assert_eq!(provider_plans[0]["id"], owner.id);

    let notes = call(
        &runtime,
        CoachToolName::SearchNotes,
        json!({ "query": "Training marker" }),
    )
    .await;
    assert_eq!(notes["data"]["returnedCount"], 1);
    {
        let emitted = evidence.0.lock().unwrap();
        assert!(emitted.contains(&owner.id));
        assert!(!emitted.contains(&accepted.id));
        assert!(!emitted.contains(&copy.plan.id));
        assert!(!emitted.contains(&repeat.plans[0].id));
    }
    assert_eq!(
        storage
            .planner_calendar(&day, &copy_day)
            .unwrap()
            .plans
            .len(),
        4
    );
    storage
        .undo_coach_proposal(&proposal.id, repeat.calendar_revision, "undo-plan")
        .unwrap();
    assert_eq!(
        storage.planner_calendar(&day, &day).unwrap().plans[0].id,
        owner.id
    );
    finish_run(&storage, "restricted-run");
    let consent = storage.coach_config().unwrap().consent;
    let (runtime, _) = run(&storage, consent, "after-undo", Arc::default());
    let schedule = call(
        &runtime,
        CoachToolName::GetGoalsAndSchedule,
        json!({"startDate": copy_day, "endDate": copy_day}),
    )
    .await;
    assert_eq!(schedule["data"]["plans"], json!([]));
}

#[tokio::test]
async fn schedule_actual_links_follow_plan_consent_even_outside_the_requested_dates() {
    use corre_platano_lib::planner::NewManualActivity;

    let root = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
    let plan_day = storage.today_local_date().unwrap();
    let actual_day = chrono::NaiveDate::parse_from_str(&plan_day, "%Y-%m-%d")
        .unwrap()
        .pred_opt()
        .unwrap()
        .to_string();
    let (runtime, _) = run(
        &storage,
        ConsentSnapshot::initial(),
        "plan-run",
        Arc::default(),
    );
    let runtime = runtime.with_history_categories(vec![ConsentCategory::DeterministicMetrics]);
    let proposal = propose_create(&runtime, 0, &plan_day, "Metrics-derived plan").await;
    finish_run(&storage, "plan-run");
    let application = storage.apply_coach_proposal(&proposal, 0, "apply").unwrap();
    let plan = &application.plans[0];
    let activity = storage
        .create_manual_activity(
            &NewManualActivity {
                local_date: actual_day.clone(),
                local_time: None,
                sport: "running".into(),
                duration_seconds: 1200.0,
                distance_m: None,
                session_rpe: None,
                note: None,
                shoe_id: None,
                plan_id: Some(plan.id.clone()),
                expected_plan_revision: Some(plan.row_revision),
            },
            application.calendar_revision,
            "record-actual",
        )
        .unwrap();
    let range = json!({"startDate": actual_day, "endDate": actual_day});
    for (id, enabled, revision) in [("restricted", false, 1), ("allowed", true, 2)] {
        let mut categories = vec![
            ConsentCategory::GoalsAndSchedule,
            ConsentCategory::ActivityFacts,
        ];
        if enabled {
            categories.push(ConsentCategory::DeterministicMetrics);
        }
        let consent = storage
            .update_coach_consent(&categories, revision)
            .unwrap()
            .consent;
        let (runtime, _) = run(&storage, consent, id, Arc::default());
        let result = call(&runtime, CoachToolName::GetGoalsAndSchedule, range.clone()).await;
        assert_eq!(result["data"]["plans"], json!([]));
        assert_eq!(result["data"]["followThrough"], json!([]));
        let full = call(
            &runtime,
            CoachToolName::GetGoalsAndSchedule,
            json!({"startDate":actual_day,"endDate":plan_day}),
        )
        .await;
        if enabled {
            assert_eq!(full["data"]["followThrough"][0]["linkedWorkouts"], 1);
            assert_eq!(
                full["data"]["followThrough"][0]["currentStatus"],
                "completed"
            );
        } else {
            assert_eq!(full["data"]["followThrough"], json!([]));
        }
        let actual = &result["data"]["actualActivities"][0];
        assert_eq!(actual["activityId"], activity.activity.id);
        if enabled {
            assert_eq!(actual["linkedPlanId"], plan.id);
        } else {
            assert!(actual["linkedPlanId"].is_null());
        }
        assert_eq!(
            runtime
                .used_categories()
                .contains(&ConsentCategory::DeterministicMetrics),
            enabled
        );
        finish_run(&storage, id);
    }
}

#[tokio::test]
async fn coach_plan_keeps_history_and_transitive_lineage_but_not_failed_tools() {
    let root = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
    let day = storage.today_local_date().unwrap();
    let range = json!({ "startDate": day, "endDate": day });
    let (runtime, _) = run(
        &storage,
        ConsentSnapshot::initial(),
        "history-run",
        Arc::default(),
    );
    let runtime = runtime.with_history_categories(vec![ConsentCategory::DeterministicMetrics]);
    assert!(
        runtime
            .execute(CoachToolName::QueryActivities, json!({}))
            .await
            .is_err()
    );
    let proposal = propose_create(&runtime, 0, &day, "Metric-informed plan").await;
    let expected = [
        ConsentCategory::DeterministicMetrics,
        ConsentCategory::GoalsAndSchedule,
    ];
    assert_eq!(
        storage.coach_proposal(&proposal).unwrap().categories,
        expected
    );
    finish_run(&storage, "history-run");
    let applied = storage
        .apply_coach_proposal(&proposal, 0, "apply-1")
        .unwrap();

    let consent = storage.update_coach_consent(&expected, 1).unwrap().consent;
    let (runtime, _) = run(&storage, consent, "read-run", Arc::default());
    let schedule = call(&runtime, CoachToolName::GetGoalsAndSchedule, range.clone()).await;
    assert_eq!(schedule["data"]["plans"][0]["id"], applied.plans[0].id);
    let item = &schedule["data"]["followThrough"][0];
    assert_eq!(item["acceptedChanges"], 1);
    assert!(item.get("linkedWorkouts").is_none());
    assert!(item.get("rationale").is_none());
    let audited_calls = storage.list_coach_tool_calls("read-run").unwrap();
    assert_eq!(
        audited_calls[0].categories,
        [
            ConsentCategory::GoalsAndSchedule,
            ConsentCategory::DeterministicMetrics
        ]
    );
    let follow_up =
        propose_create(&runtime, applied.calendar_revision, &day, "Follow-up plan").await;
    assert_eq!(
        storage.coach_proposal(&follow_up).unwrap().categories,
        expected
    );
    finish_run(&storage, "read-run");

    let consent = storage
        .update_coach_consent(&[ConsentCategory::GoalsAndSchedule], 2)
        .unwrap()
        .consent;
    let (runtime, _) = run(&storage, consent, "revoke-run", Arc::default());
    let schedule = call(&runtime, CoachToolName::GetGoalsAndSchedule, range).await;
    assert_eq!(schedule["data"]["plans"], json!([]));
    let attempt = runtime
        .execute(
            CoachToolName::ProposePlanChanges,
            json!({
                "rationale": "Modify by remembered ID",
                "baseCalendarRevision": applied.calendar_revision,
                "changes": [{
                    "operation": "delete",
                    "reason": "Remove the session",
                    "planId": applied.plans[0].id,
                    "expectedRowRevision": applied.plans[0].row_revision,
                }]
            }),
        )
        .await;
    assert!(attempt.is_err());
}

#[tokio::test]
async fn coach_v9_migration_withholds_legacy_plans() {
    assert_migration_withholds_legacy_plans(9).await;
}

#[tokio::test]
async fn coach_v10_migration_withholds_legacy_plans() {
    assert_migration_withholds_legacy_plans(10).await;
}

async fn assert_migration_withholds_legacy_plans(version: i64) {
    let root = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
    let day = storage.today_local_date().unwrap();
    let copy_day = chrono::NaiveDate::parse_from_str(&day, "%Y-%m-%d")
        .unwrap()
        .succ_opt()
        .unwrap()
        .to_string();
    let legacy_owner = storage
        .create_plan(&plan(&day, "Legacy owner-authored run"), 0, "legacy-owner")
        .unwrap()
        .plan;
    let mut revision = storage.calendar_revision().unwrap();
    let mut legacy_copy = None;
    for (id, delete_conversation) in [
        ("legacy-response", false),
        ("legacy-idempotency", true),
        ("legacy-pruned", true),
    ] {
        let (runtime, conversation_id) =
            run(&storage, ConsentSnapshot::initial(), id, Arc::default());
        let proposal_id = propose_create(&runtime, revision, &day, id).await;
        finish_run(&storage, id);
        let applied = storage
            .apply_coach_proposal(&proposal_id, revision, id)
            .unwrap();
        revision = applied.calendar_revision;
        if id == "legacy-response" {
            let copied = storage
                .copy_plan(
                    &applied.plans[0].id,
                    &copy_day,
                    None,
                    revision,
                    "legacy-copy",
                )
                .unwrap();
            revision = copied.calendar_revision;
            legacy_copy = Some(copied.plan);
        }
        if delete_conversation {
            storage.delete_coach_conversation(&conversation_id).unwrap();
        }
    }
    let (runtime, _) = run(
        &storage,
        ConsentSnapshot::initial(),
        "legacy-pending",
        Arc::default(),
    );
    let pending = propose_create(&runtime, revision, &day, "Legacy pending plan").await;
    finish_run(&storage, "legacy-pending");
    drop(runtime);

    let legacy_copy = legacy_copy.unwrap();
    let db = rusqlite::Connection::open(storage.database_path()).unwrap();
    db.execute_batch(
        "ALTER TABLE plans DROP COLUMN provenance_known;
         DELETE FROM planner_idempotency WHERE idempotency_key = 'legacy-pruned';
         UPDATE planner_idempotency SET request_json = json_remove(request_json, '$[2]')
             WHERE idempotency_key = 'legacy-copy';
         UPDATE plans SET created_at_utc = 42 WHERE title = 'legacy-pruned';
         UPDATE coach_proposals SET reviewed_at_utc = 42 WHERE apply_idempotency_key = 'legacy-pruned';",
    )
    .unwrap();
    if version == 9 {
        db.execute_batch(
            "DROP TABLE coach_plan_lineage;
             ALTER TABLE coach_proposals DROP COLUMN lineage_verified;",
        )
        .unwrap();
    } else {
        // Schema 10 may already have migrated from a schema with no copy lineage.
        db.execute(
            "DELETE FROM coach_plan_lineage WHERE plan_id = ?1",
            [&legacy_copy.id],
        )
        .unwrap();
        // A schema-10 pending proposal can appear verified even if it relied on
        // legacy assistant history. Keep that flag intact until migration 0011.
    }
    db.execute(
        "DELETE FROM schema_migrations WHERE version > ?1",
        [version],
    )
    .unwrap();
    db.pragma_update(None, "user_version", version).unwrap();
    drop(db);
    drop(storage);
    let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
    let applied = storage
        .apply_coach_proposal(&pending, revision, "accept-legacy-pending")
        .unwrap();
    let copied_again = storage
        .copy_plan(
            &legacy_copy.id,
            &day,
            None,
            applied.calendar_revision,
            "new-copy",
        )
        .unwrap();
    let owner = storage
        .create_plan(
            &plan(&day, "Fresh owner-authored run"),
            copied_again.calendar_revision,
            "fresh-owner",
        )
        .unwrap()
        .plan;
    let calendar = storage.planner_calendar(&day, &copy_day).unwrap();
    assert_eq!(calendar.plans.len(), 8);
    let unclassified = [
        legacy_owner.id.as_str(),
        legacy_copy.id.as_str(),
        copied_again.plan.id.as_str(),
        applied.plans[0].id.as_str(),
    ];
    for id in unclassified.into_iter().chain([owner.id.as_str()]) {
        assert!(calendar.plans.iter().any(|plan| plan.id == id));
    }

    let consent = storage
        .update_coach_consent(&ConsentCategory::ALL, 1)
        .unwrap()
        .consent;
    let evidence = Arc::<EvidenceSink>::default();
    let (runtime, _) = run(&storage, consent, "after-migration", evidence.clone());
    let schedule = call(
        &runtime,
        CoachToolName::GetGoalsAndSchedule,
        json!({ "startDate": day, "endDate": copy_day }),
    )
    .await;
    let shared_ids: Vec<_> = schedule["data"]["plans"]
        .as_array()
        .unwrap()
        .iter()
        .map(|plan| plan["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        unclassified.map(|id| shared_ids.contains(&id)),
        [false, false, false, false],
        "legacy owner, legacy copy, new copy, or legacy pending proposal leaked"
    );
    assert_eq!(shared_ids, [owner.id.as_str()]);
    let notes = call(
        &runtime,
        CoachToolName::SearchNotes,
        json!({ "query": "Training marker" }),
    )
    .await;
    assert_eq!(notes["data"]["returnedCount"], 1);
    assert_eq!(*evidence.0.lock().unwrap(), [owner.id.clone(), owner.id]);
}
