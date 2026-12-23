use corre_platano_lib::{
    import::service::{FitImportService, ImportFileStatus},
    storage::{DuplicateResolution, LibraryStorage},
};

const BASELINE_FIT: &[u8] = include_bytes!("../fixtures/synthetic-activity.fit");
const BASELINE_SHA256: &str = "37cc3bf75f193c6135d2d950c177fa65b5b35d71298d7aa0b94547259c7a6d83";

use super::fixtures::two_session_structural_fit;

#[test]
fn imports_all_baseline_source_data_as_one_durable_activity() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let importer = FitImportService::new(storage.clone());

    let result = importer
        .import_bytes("synthetic-activity.fit", BASELINE_FIT)
        .expect("import baseline");

    assert_eq!(result.status, ImportFileStatus::Imported);
    assert_eq!(result.dataset_revision, 1);
    assert_eq!(
        result.activity_ids,
        vec![format!("fit:{BASELINE_SHA256}:0")]
    );
    assert_eq!(
        std::fs::read(
            storage
                .originals_path()
                .join(format!("{BASELINE_SHA256}.fit"))
        )
        .expect("read retained original"),
        BASELINE_FIT
    );

    drop(importer);
    let reopened =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("reopen library storage");
    let activities = reopened.list_activities().expect("list activities");
    assert_eq!(activities.len(), 1);
    assert_eq!(activities[0].id, format!("fit:{BASELINE_SHA256}:0"));
    assert_eq!(activities[0].sport, "running");
    assert_eq!(activities[0].local_date, "2026-09-18");
    assert_eq!(activities[0].distance_m, Some(6_000.0));
    assert_eq!(activities[0].timer_seconds, Some(2_400.0));
    assert_eq!(activities[0].lap_count, 6);

    let detail = reopened
        .activity_detail(&activities[0].id)
        .expect("load activity detail")
        .expect("activity exists");
    assert_eq!(detail.source.sha256, BASELINE_SHA256);
    assert_eq!(detail.source.bytes, 60_560);
    assert_eq!(
        detail.source.product_name.as_deref(),
        Some("Synthetic Runner")
    );
    assert_eq!(detail.sample_count, 2_401);
    assert_eq!(detail.non_null_heart_rate_count, 2_401);
    assert_eq!(detail.non_null_step_length_count, 2_401);
    assert_eq!(detail.laps.len(), 6);
    assert_eq!(detail.laps[5].avg_speed_mps, Some(2.5));
    assert_eq!(detail.laps[5].avg_heart_rate_bpm, Some(150));
}

#[test]
fn imports_every_session_in_one_structural_fit_as_one_atomic_revision() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let bytes = two_session_structural_fit();
    let importer = FitImportService::new(storage.clone());

    let result = importer
        .import_bytes("two-sessions.fit", &bytes)
        .expect("import all sessions");

    assert_eq!(result.activity_ids.len(), 2);
    assert_eq!(result.dataset_revision, 1);
    let activities = storage.list_activities().expect("list activities");
    assert_eq!(activities.len(), 2);
    assert_eq!(activities[0].sport, "running");
    assert_eq!(activities[1].sport, "walking");
    assert_eq!(
        std::fs::read_dir(storage.originals_path())
            .expect("read originals")
            .count(),
        1
    );
}

#[test]
fn exact_reimport_is_a_no_op() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let importer = FitImportService::new(storage.clone());
    let first = importer
        .import_bytes("first.fit", BASELINE_FIT)
        .expect("first import");

    let duplicate = importer
        .import_bytes("renamed.fit", BASELINE_FIT)
        .expect("exact duplicate");

    assert_eq!(duplicate.status, ImportFileStatus::ExactDuplicate);
    assert_eq!(duplicate.activity_ids, first.activity_ids);
    assert_eq!(duplicate.dataset_revision, first.dataset_revision);
    assert_eq!(storage.dataset_revision().expect("dataset revision"), 1);
    assert_eq!(storage.list_activities().expect("list activities").len(), 1);
}

#[test]
fn failed_database_commit_leaves_no_partial_activity_or_original() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    rusqlite::Connection::open(storage.database_path())
        .expect("open database")
        .execute_batch(
            "CREATE TRIGGER fail_session_insert
             BEFORE INSERT ON source_sessions
             BEGIN SELECT RAISE(ABORT, 'simulated disk failure'); END;",
        )
        .expect("install failure trigger");

    FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect_err("import fails atomically");

    assert!(
        storage
            .list_activities()
            .expect("list activities")
            .is_empty()
    );
    assert_eq!(storage.dataset_revision().expect("dataset revision"), 0);
    assert!(
        !storage
            .originals_path()
            .join(format!("{BASELINE_SHA256}.fit"))
            .exists()
    );
}

#[test]
fn stores_whole_number_rpe_and_notes_without_mutating_source_measurements() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let importer = FitImportService::new(storage.clone());
    let imported = importer
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import baseline");
    let activity_id = &imported.activity_ids[0];

    let updated = storage
        .update_activity_annotations(activity_id, 1, Some("Felt controlled"), Some(7))
        .expect("update annotations");

    assert_eq!(updated.row_revision, 2);
    assert_eq!(updated.dataset_revision, 2);
    let detail = storage
        .activity_detail(activity_id)
        .expect("load detail")
        .expect("activity exists");
    assert_eq!(detail.activity.note.as_deref(), Some("Felt controlled"));
    assert_eq!(detail.activity.session_rpe, Some(7));
    assert_eq!(detail.activity.distance_m, Some(6_000.0));
    assert_eq!(detail.sample_count, 2_401);
}

#[test]
fn rejects_rpe_outside_the_whole_number_cr10_scale() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let importer = FitImportService::new(storage.clone());
    let imported = importer
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import baseline");

    let error = storage
        .update_activity_annotations(&imported.activity_ids[0], 1, None, Some(11))
        .expect_err("reject invalid RPE");

    assert_eq!(
        error.to_string(),
        "session RPE must be a whole number from 0 to 10"
    );
    assert_eq!(storage.dataset_revision().expect("dataset revision"), 1);
}

#[test]
fn flags_a_semantic_duplicate_without_merging_it() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let importer = FitImportService::new(storage.clone());
    let first = importer
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import baseline");
    let alternative = same_workout_with_distinct_bytes();

    let second = importer
        .import_bytes("alternative.fit", &alternative)
        .expect("import alternative encoding");

    assert_eq!(second.status, ImportFileStatus::Imported);
    assert_ne!(second.activity_ids, first.activity_ids);
    let activities = storage.list_activities().expect("list activities");
    assert_eq!(activities.len(), 2);
    assert_eq!(
        activities
            .iter()
            .filter(|activity| activity.duplicate_status == "needs_review")
            .count(),
        1
    );
    let candidates = storage
        .list_semantic_duplicate_candidates()
        .expect("list duplicate candidates");
    assert_eq!(candidates.len(), 1);
    assert_eq!(candidates[0].existing_activity_id, first.activity_ids[0]);
    assert_eq!(candidates[0].candidate_activity_id, second.activity_ids[0]);
    assert_eq!(candidates[0].status, "pending");
    let date = &activities[0].local_date;
    let count = || {
        storage
            .recent_activity_summary(date, date)
            .unwrap()
            .activity_count
    };
    assert_eq!(count(), 1);
    assert_eq!(
        storage
            .planner_calendar(date, date)
            .unwrap()
            .actual_activities
            .len(),
        1
    );
    assert_eq!(storage.session_metric_data_all().unwrap().len(), 1);
    storage
        .resolve_semantic_duplicate(
            candidates[0].id,
            corre_platano_lib::storage::DuplicateResolution::KeepSeparate,
        )
        .unwrap();
    assert_eq!(count(), 2);
    assert_eq!(
        storage
            .planner_calendar(date, date)
            .unwrap()
            .actual_activities
            .len(),
        2
    );
    assert_eq!(storage.session_metric_data_all().unwrap().len(), 2);
}

#[test]
fn pending_duplicates_cannot_be_suggested_or_linked_until_resolved() {
    use corre_platano_lib::{
        planner::{
            NewPlan, PlanStatus, StepRole, StepTargetKind, WorkoutBlockInput, WorkoutStepInput,
        },
        storage::DuplicateResolution,
    };
    let directory = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").unwrap();
    let importer = FitImportService::new(storage.clone());
    importer.import_bytes("baseline.fit", BASELINE_FIT).unwrap();
    let duplicate = importer
        .import_bytes("alternative.fit", &same_workout_with_distinct_bytes())
        .unwrap()
        .activity_ids[0]
        .clone();
    let activity = storage.list_activities().unwrap().remove(0);
    let created = storage
        .create_plan(
            &NewPlan {
                local_date: activity.local_date,
                local_time: None,
                sport: activity.sport,
                title: None,
                notes: None,
                target_rpe: None,
                blocks: vec![WorkoutBlockInput {
                    repeat_count: None,
                    steps: vec![WorkoutStepInput {
                        role: StepRole::Work,
                        target_kind: StepTargetKind::Duration,
                        target_value: 2_400.0,
                        intensity_kind: None,
                        intensity_low: None,
                        intensity_high: None,
                    }],
                }],
            },
            0,
            "plan",
        )
        .unwrap();
    let suggested = || {
        storage
            .suggest_plan_actuals(&created.plan.id, 10)
            .unwrap()
            .iter()
            .any(|suggestion| suggestion.activity_id == duplicate)
    };
    let link = |key: &str| {
        storage.link_plan_actual(
            &created.plan.id,
            &duplicate,
            created.plan.row_revision,
            created.calendar_revision,
            key,
        )
    };

    assert!(!suggested());
    assert_eq!(
        link("pending").unwrap_err().to_string(),
        "actual activity is unavailable"
    );
    let candidate = storage.list_semantic_duplicate_candidates().unwrap()[0].id;
    storage
        .resolve_semantic_duplicate(candidate, DuplicateResolution::KeepSeparate)
        .unwrap();
    assert!(suggested());
    let linked = link("resolved").unwrap();
    assert_eq!(linked.plan.status, PlanStatus::Completed);
    assert_eq!(linked.plan.actuals.len(), 1);
}

#[test]
fn reverse_import_order_preserves_source_identity_and_activity_count() {
    let forward_directory = tempfile::tempdir().expect("create forward directory");
    let forward_storage = LibraryStorage::open(forward_directory.path(), "Europe/Madrid")
        .expect("open forward storage");
    let forward = FitImportService::new(forward_storage.clone());
    let alternative = same_workout_with_distinct_bytes();
    forward
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("forward baseline");
    forward
        .import_bytes("alternative.fit", &alternative)
        .expect("forward alternative");

    let reverse_directory = tempfile::tempdir().expect("create reverse directory");
    let reverse_storage = LibraryStorage::open(reverse_directory.path(), "Europe/Madrid")
        .expect("open reverse storage");
    let reverse = FitImportService::new(reverse_storage.clone());
    reverse
        .import_bytes("alternative.fit", &alternative)
        .expect("reverse alternative");
    reverse
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("reverse baseline");

    let mut forward_ids = forward_storage
        .list_activities()
        .expect("forward activities")
        .into_iter()
        .map(|activity| activity.id)
        .collect::<Vec<_>>();
    let mut reverse_ids = reverse_storage
        .list_activities()
        .expect("reverse activities")
        .into_iter()
        .map(|activity| activity.id)
        .collect::<Vec<_>>();
    forward_ids.sort();
    reverse_ids.sort();
    assert_eq!(forward_ids, reverse_ids);
    assert_eq!(forward_storage.dataset_revision().expect("revision"), 2);
    assert_eq!(reverse_storage.dataset_revision().expect("revision"), 2);
}

#[test]
fn duplicate_review_can_keep_both_activities_separate() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let importer = FitImportService::new(storage.clone());
    importer
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import baseline");
    importer
        .import_bytes("alternative.fit", &same_workout_with_distinct_bytes())
        .expect("import alternative");
    let candidate = storage
        .list_semantic_duplicate_candidates()
        .expect("list candidates")
        .remove(0);

    let revision = storage
        .resolve_semantic_duplicate(candidate.id, DuplicateResolution::KeepSeparate)
        .expect("keep separate");

    assert_eq!(revision, 3);
    assert_eq!(
        storage
            .list_semantic_duplicate_candidates()
            .expect("list candidates")[0]
            .status,
        "kept_separate"
    );
    assert!(
        storage
            .list_activities()
            .expect("list activities")
            .iter()
            .all(|activity| activity.duplicate_status == "clear")
    );
}

#[test]
fn duplicate_review_can_link_an_alternative_without_blending_sources() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let importer = FitImportService::new(storage.clone());
    let first = importer
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import baseline");
    storage
        .update_activity_annotations(&first.activity_ids[0], 1, Some("keep me"), Some(5))
        .expect("annotate primary");
    importer
        .import_bytes("alternative.fit", &same_workout_with_distinct_bytes())
        .expect("import alternative");
    let candidate = storage
        .list_semantic_duplicate_candidates()
        .expect("list candidates")
        .remove(0);

    let revision = storage
        .resolve_semantic_duplicate(candidate.id, DuplicateResolution::SameWorkout)
        .expect("link alternative");

    assert_eq!(revision, 4);
    let activities = storage.list_activities().expect("list activities");
    assert_eq!(activities.len(), 1);
    assert_eq!(activities[0].id, first.activity_ids[0]);
    let detail = storage
        .activity_detail(&first.activity_ids[0])
        .expect("load detail")
        .expect("activity exists");
    assert_eq!(detail.activity.note.as_deref(), Some("keep me"));
    assert_eq!(detail.activity.session_rpe, Some(5));
    assert_eq!(detail.available_sources.len(), 2);
    assert_eq!(detail.source.sha256, BASELINE_SHA256);
}

#[test]
fn selects_one_linked_source_without_blending_measurements() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let importer = FitImportService::new(storage.clone());
    let primary = importer
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import baseline");
    let alternative = same_workout_with_distinct_bytes();
    importer
        .import_bytes("alternative.fit", &alternative)
        .expect("import alternative");
    let candidate = storage
        .list_semantic_duplicate_candidates()
        .expect("list candidates")
        .remove(0);
    storage
        .resolve_semantic_duplicate(candidate.id, DuplicateResolution::SameWorkout)
        .expect("link alternative");
    let before = storage
        .activity_detail(&primary.activity_ids[0])
        .expect("load detail")
        .expect("activity exists");
    let primary_samples = storage
        .session_metric_data(&primary.activity_ids[0], None)
        .expect("load primary measurements")
        .expect("primary exists");
    assert_eq!(primary_samples.samples[0].heart_rate_bpm, Some(150));
    assert_eq!(primary_samples.samples[0].speed_mps, Some(2.5));
    let alternative_source = before
        .available_sources
        .iter()
        .find(|source| source.sha256 != BASELINE_SHA256)
        .expect("alternative source");

    let revision = storage
        .select_activity_source(
            &primary.activity_ids[0],
            before.activity.row_revision,
            &alternative_source.source_session_id,
        )
        .expect("select alternative source");

    assert_eq!(revision, 4);
    let selected = storage
        .activity_detail(&primary.activity_ids[0])
        .expect("load detail")
        .expect("activity exists");
    assert_ne!(selected.source.sha256, BASELINE_SHA256);
    assert_eq!(selected.available_sources.len(), 2);
    assert_eq!(selected.sample_count, 2_401);
    let selected_samples = storage
        .session_metric_data(&primary.activity_ids[0], None)
        .expect("load selected measurements")
        .expect("selected source exists");
    assert_eq!(selected_samples.samples[0].heart_rate_bpm, Some(140));
    assert_eq!(selected_samples.samples[0].speed_mps, Some(2.4));
    assert_eq!(selected.laps[0].avg_heart_rate_bpm, Some(140));
}

#[test]
fn exact_reimport_finds_an_original_linked_as_an_alternative() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let importer = FitImportService::new(storage.clone());
    let primary = importer
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import baseline");
    importer
        .import_bytes("alternative.fit", &same_workout_with_distinct_bytes())
        .expect("import alternative");
    let candidate = storage
        .list_semantic_duplicate_candidates()
        .expect("list candidates")
        .remove(0);
    storage
        .resolve_semantic_duplicate(candidate.id, DuplicateResolution::SameWorkout)
        .expect("link alternative");
    let detail = storage
        .activity_detail(&primary.activity_ids[0])
        .expect("load detail")
        .expect("activity exists");
    let alternative_source = detail
        .available_sources
        .iter()
        .find(|source| source.sha256 != BASELINE_SHA256)
        .expect("alternative source");
    storage
        .select_activity_source(
            &primary.activity_ids[0],
            detail.activity.row_revision,
            &alternative_source.source_session_id,
        )
        .expect("select alternative");

    let duplicate = importer
        .import_bytes("baseline-again.fit", BASELINE_FIT)
        .expect("exact duplicate");

    assert_eq!(duplicate.status, ImportFileStatus::ExactDuplicate);
    assert_eq!(duplicate.activity_ids, primary.activity_ids);
    assert_eq!(duplicate.dataset_revision, 4);
}

fn same_workout_with_distinct_bytes() -> Vec<u8> {
    include_bytes!("../fixtures/synthetic-alternative.fit").to_vec()
}
