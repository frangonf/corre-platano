use corre_platano_lib::{
    backup::{create_snapshot, restore_snapshot},
    coach::{
        ConsentCategory,
        context::NewMessage,
        records::{
            MessageRole, MessageStatus, NewCoachRun, NewProposal, NewProposalChange,
            ProposalChangeOperation, RunLimits, RunStatus,
        },
    },
    import::service::FitImportService,
    planner::{NewPlan, StepRole, StepTargetKind, WorkoutBlockInput, WorkoutStepInput},
    storage::{CURRENT_SCHEMA_VERSION, LibraryStorage},
};

const BASELINE_FIT: &[u8] = include_bytes!("../fixtures/synthetic-activity.fit");

#[test]
fn snapshot_restore_replaces_the_complete_s1_workspace() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let imported = FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import baseline");
    let activity_id = &imported.activity_ids[0];
    storage
        .update_activity_annotations(activity_id, 1, Some("snapshot note"), Some(6))
        .expect("add annotations");
    let snapshot = directory.path().join("library.correplatano-backup");

    create_snapshot(&storage, &snapshot).expect("create snapshot");
    storage
        .update_activity_annotations(activity_id, 2, Some("newer note"), Some(9))
        .expect("change live library");
    restore_snapshot(&storage, &snapshot).expect("restore snapshot");

    let restored = LibraryStorage::open(directory.path(), "America/New_York")
        .expect("reopen restored library");
    let detail = restored
        .activity_detail(activity_id)
        .expect("load detail")
        .expect("restored activity exists");
    assert_eq!(detail.activity.note.as_deref(), Some("snapshot note"));
    assert_eq!(detail.activity.session_rpe, Some(6));
    assert_eq!(
        restored.library_timezone().expect("timezone"),
        "Europe/Madrid"
    );
    assert_eq!(detail.sample_count, 2_401);
    assert_eq!(
        std::fs::read(
            restored
                .originals_path()
                .join(format!("{}.fit", detail.source.sha256))
        )
        .expect("read restored original"),
        BASELINE_FIT
    );
}

#[test]
fn invalid_snapshot_never_replaces_the_current_workspace() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let imported = FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import baseline");
    storage
        .update_activity_annotations(&imported.activity_ids[0], 1, Some("current"), Some(3))
        .expect("annotate current workspace");
    let invalid = directory.path().join("invalid.correplatano-backup");
    std::fs::write(&invalid, b"not a portable snapshot").expect("write invalid snapshot");

    restore_snapshot(&storage, &invalid).expect_err("reject invalid snapshot");

    let current = storage
        .activity_detail(&imported.activity_ids[0])
        .expect("load current detail")
        .expect("current activity remains");
    assert_eq!(current.activity.note.as_deref(), Some("current"));
    assert_eq!(current.activity.session_rpe, Some(3));
    assert_eq!(storage.dataset_revision().expect("dataset revision"), 2);
}

#[test]
fn snapshot_restore_preserves_coach_history() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let conversation = storage
        .create_coach_conversation(Some("Week review"))
        .expect("create conversation");
    storage
        .begin_coach_run(&NewCoachRun {
            id: "restore-run".to_owned(),
            conversation_id: conversation.id.clone(),
            provider: "opencode-go".to_owned(),
            model: "deepseek-v4-flash".to_owned(),
            consent_revision: 1,
            dataset_revision: 0,
            calendar_revision: 0,
            limits: RunLimits {
                max_rounds: 5,
                max_tool_calls: 8,
                max_output_tokens: 1_024,
            },
        })
        .expect("begin run");
    storage
        .append_coach_message(&NewMessage {
            conversation_id: conversation.id.clone(),
            run_id: None,
            role: MessageRole::User,
            status: MessageStatus::Complete,
            content: "How was last week?".to_owned(),
            consent_revision: 1,
            categories: Vec::new(),
            dataset_revision: 0,
            calendar_revision: 0,
        })
        .expect("append user message");
    storage
        .append_coach_message(&NewMessage {
            conversation_id: conversation.id.clone(),
            run_id: Some("restore-run".to_owned()),
            role: MessageRole::Assistant,
            status: MessageStatus::Complete,
            content: "Steady volume with one hard session.".to_owned(),
            consent_revision: 1,
            categories: vec![ConsentCategory::ActivityFacts],
            dataset_revision: 0,
            calendar_revision: 0,
        })
        .expect("append assistant message");
    storage
        .finish_coach_run(
            "restore-run",
            RunStatus::Finished,
            Some(2),
            Default::default(),
            None,
        )
        .expect("finish run");
    let plan = NewPlan {
        local_date: "2026-09-21".to_owned(),
        local_time: None,
        sport: "running".to_owned(),
        title: Some("Recovery jog".to_owned()),
        notes: None,
        target_rpe: Some(2),
        blocks: vec![WorkoutBlockInput {
            repeat_count: None,
            steps: vec![WorkoutStepInput {
                role: StepRole::Work,
                target_kind: StepTargetKind::Duration,
                target_value: 1_200.0,
                intensity_kind: None,
                intensity_low: None,
                intensity_high: None,
            }],
        }],
    };
    storage
        .insert_coach_proposal(&NewProposal {
            conversation_id: conversation.id.clone(),
            run_id: "restore-run".to_owned(),
            rationale: "Add recovery".to_owned(),
            base_calendar_revision: 0,
            categories: vec![ConsentCategory::GoalsAndSchedule],
            dataset_revision: 0,
            changes: vec![NewProposalChange {
                operation: ProposalChangeOperation::Create,
                plan_id: None,
                expected_row_revision: None,
                before_json: None,
                after_json: Some(serde_json::to_string(&plan).expect("plan json")),
                reason: "Balance the week".to_owned(),
            }],
        })
        .expect("insert proposal");
    let snapshot = directory.path().join("coach.backup");
    create_snapshot(&storage, &snapshot).expect("create snapshot");

    let restored_directory = tempfile::tempdir().expect("create restored directory");
    let restored = LibraryStorage::open(restored_directory.path(), "Europe/Madrid")
        .expect("open restored storage");
    restore_snapshot(&restored, &snapshot).expect("restore snapshot");
    let reopened = LibraryStorage::open(restored_directory.path(), "Europe/Madrid")
        .expect("reopen restored library");
    assert_eq!(
        reopened.schema_version().expect("schema version"),
        CURRENT_SCHEMA_VERSION
    );
    let conversations = reopened
        .list_coach_conversations()
        .expect("restored conversations");
    assert_eq!(conversations.len(), 1);
    assert_eq!(conversations[0].title.as_deref(), Some("Week review"));
    let messages = reopened
        .list_coach_messages(&conversation.id)
        .expect("restored messages");
    assert_eq!(messages.len(), 2);
    assert_eq!(messages[1].categories, vec![ConsentCategory::ActivityFacts]);
    let proposals = reopened
        .list_coach_proposals(&conversation.id)
        .expect("restored proposals");
    assert_eq!(proposals.len(), 1);
    assert_eq!(proposals[0].changes.len(), 1);
}
