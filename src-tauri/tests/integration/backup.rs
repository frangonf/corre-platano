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

#[test]
fn readable_export_is_portable_and_separate_from_restore() {
    use corre_platano_lib::backup::create_readable_export;
    use sha2::{Digest, Sha256};
    let checksum = |bytes: &[u8]| {
        Sha256::digest(bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    };
    use std::io::Read;
    let root = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
    let imported = FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .unwrap();
    let id = &imported.activity_ids[0];
    storage
        .update_activity_annotations(id, 1, Some("=10,\"quoted\"\nsecond"), Some(7))
        .unwrap();
    storage.create_coach_conversation(Some("Training")).unwrap();
    let file = root.path().join("export.zip");
    create_readable_export(&storage, &file).unwrap();
    let mut zip = zip::ZipArchive::new(std::fs::File::open(&file).unwrap()).unwrap();
    assert!(
        !zip.file_names()
            .map(Result::unwrap)
            .any(|name| name.contains("sqlite") || name.contains("config"))
    );
    let mut read = |name: &str| {
        let mut bytes = Vec::new();
        zip.by_name(name).unwrap().read_to_end(&mut bytes).unwrap();
        bytes
    };
    let manifest: serde_json::Value = serde_json::from_slice(&read("manifest.json")).unwrap();
    for entry in manifest["entries"].as_array().unwrap() {
        let bytes = read(entry["path"].as_str().unwrap());
        assert_eq!(checksum(&bytes), entry["sha256"]);
    }
    assert_eq!(
        read(&format!("originals/{}.fit", checksum(BASELINE_FIT))),
        BASELINE_FIT
    );
    assert!(
        String::from_utf8(read("activities.csv"))
            .unwrap()
            .contains("'=10,\"\"quoted\"\"")
    );
    let metrics: serde_json::Value = serde_json::from_slice(&read("metrics.json")).unwrap();
    assert_eq!(metrics[0]["activityId"], *id);
    assert_eq!(metrics[0]["averagePace"]["value"], 400.0);
    assert!(!read("conversations/0001.md").is_empty());
    assert!(restore_snapshot(&storage, &file).is_err());
    assert_eq!(storage.list_activities().unwrap()[0].session_rpe, Some(7));
}

#[test]
fn clean_install_preserves_linked_history_and_keeps_maps_separate() {
    use corre_platano_lib::{
        metrics::load::{AthleteProfileEntry, CadenceUnit},
        tracking::{GoalCadence, GoalMeasure, NewGoal, NewShoe},
    };
    use std::io::Read;
    let origin = tempfile::tempdir().unwrap();
    let s = LibraryStorage::open(origin.path(), "Europe/Madrid").unwrap();
    let shoe = s
        .create_shoe(&NewShoe {
            name: "Daily".into(),
            brand: None,
            model: None,
            notes: None,
            reminder_distance_m: None,
        })
        .unwrap();
    s.set_default_shoe(Some(&shoe.id)).unwrap();
    let id = FitImportService::new(s.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .unwrap()
        .activity_ids[0]
        .clone();
    s.update_activity_annotations(&id, 1, Some("Easy"), Some(4))
        .unwrap();
    s.upsert_profile_entry(&AthleteProfileEntry {
        effective_date: "2026-01-01".into(),
        resting_hr_bpm: 50,
        max_hr_bpm: 190,
        zone1_max_bpm: 110,
        zone2_max_bpm: 130,
        zone3_max_bpm: 150,
        zone4_max_bpm: 170,
        cadence_unit: CadenceUnit::Steps,
    })
    .unwrap();
    s.create_goal(&NewGoal {
        sport: "running".into(),
        cadence: GoalCadence::Weekly,
        measure: GoalMeasure::Distance,
        target: 20000.0,
        effective_date: "2026-09-01".into(),
    })
    .unwrap();
    let date = "2026-09-18";
    let created = s
        .create_plan(
            &NewPlan {
                local_date: date.into(),
                local_time: None,
                sport: "running".into(),
                title: Some("Easy".into()),
                notes: Some("Steady".into()),
                target_rpe: Some(4),
                blocks: vec![WorkoutBlockInput {
                    repeat_count: None,
                    steps: vec![WorkoutStepInput {
                        role: StepRole::Work,
                        target_kind: StepTargetKind::Duration,
                        target_value: 2400.0,
                        intensity_kind: None,
                        intensity_low: None,
                        intensity_high: None,
                    }],
                }],
            },
            0,
            "create",
        )
        .unwrap();
    s.link_plan_actual(
        &created.plan.id,
        &id,
        created.plan.row_revision,
        created.calendar_revision,
        "link",
    )
    .unwrap();
    s.create_coach_conversation(Some("Review")).unwrap();
    let file = origin.path().join("archive");
    create_snapshot(&s, &file).unwrap();
    let mut zip = zip::ZipArchive::new(std::fs::File::open(&file).unwrap()).unwrap();
    let mut text = String::new();
    zip.by_name("manifest.json")
        .unwrap()
        .read_to_string(&mut text)
        .unwrap();
    let manifest: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(manifest["mapPacks"]["included"], false);
    assert!(!text.contains("archivePath"));
    let clean = tempfile::tempdir().unwrap();
    let dest = LibraryStorage::open(clean.path(), "UTC").unwrap();
    std::fs::create_dir(clean.path().join("map-packs")).unwrap();
    let pack = clean.path().join("map-packs/local.pmtiles");
    std::fs::write(&pack, b"device map").unwrap();
    restore_snapshot(&dest, &file).unwrap();
    drop(dest);
    let restored = LibraryStorage::open(clean.path(), "UTC").unwrap();
    assert_eq!(
        restored.list_activities().unwrap(),
        s.list_activities().unwrap()
    );
    assert_eq!(
        restored.profile_history().unwrap(),
        s.profile_history().unwrap()
    );
    assert_eq!(
        restored.tracking_dashboard(date).unwrap(),
        s.tracking_dashboard(date).unwrap()
    );
    assert_eq!(
        restored.planner_calendar(date, date).unwrap(),
        s.planner_calendar(date, date).unwrap()
    );
    assert_eq!(
        restored.list_coach_conversations().unwrap(),
        s.list_coach_conversations().unwrap()
    );
    assert_eq!(std::fs::read(pack).unwrap(), b"device map");
}

#[test]
fn legacy_snapshot_migrates_and_bad_history_leaves_current_data_untouched() {
    use sha2::{Digest, Sha256};
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    let checksum = |bytes: &[u8]| {
        Sha256::digest(bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    };
    let root = tempfile::tempdir().unwrap();
    let dest = LibraryStorage::open(root.path(), "UTC").unwrap();
    let migration = include_str!("../../migrations/0001_s1_library.sql");
    for valid in [true, false] {
        let source = root.path().join(format!("v1-{valid}"));
        let db = rusqlite::Connection::open(&source).unwrap();
        db.execute_batch(migration).unwrap();
        db.execute(
            "INSERT INTO schema_migrations VALUES(1,'s1_library',?1,1)",
            [if valid {
                checksum(migration.as_bytes())
            } else {
                "broken".into()
            }],
        )
        .unwrap();
        db.execute(
            "INSERT INTO workspace_state VALUES(1,42,'Europe/Madrid',1,1)",
            [],
        )
        .unwrap();
        db.pragma_update(None, "user_version", 1).unwrap();
        drop(db);
        let bytes = std::fs::read(&source).unwrap();
        let manifest = serde_json::json!({"formatVersion":1,"schemaVersion":1,"datasetRevision":42,"createdAtUtc":1,"database":{"path":"library.sqlite3","sha256":checksum(&bytes),"bytes":bytes.len()},"originals":[]});
        let file = root.path().join("legacy.zip");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&file).unwrap());
        for (name, data) in [
            ("manifest.json", manifest.to_string().into_bytes()),
            ("library.sqlite3", bytes),
        ] {
            zip.start_file(
                name,
                SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored),
            )
            .unwrap();
            zip.write_all(&data).unwrap();
        }
        zip.finish().unwrap();
        if valid {
            restore_snapshot(&dest, &file).unwrap();
            assert_eq!(dest.schema_version().unwrap(), CURRENT_SCHEMA_VERSION);
            assert_eq!(dest.dataset_revision().unwrap(), 42);
            dest.create_coach_conversation(Some("Keep")).unwrap();
        } else {
            assert!(
                restore_snapshot(&dest, &file)
                    .unwrap_err()
                    .to_string()
                    .contains("checksum")
            );
            assert_eq!(
                dest.list_coach_conversations().unwrap()[0].title.as_deref(),
                Some("Keep")
            );
        }
    }
}
