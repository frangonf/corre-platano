use corre_platano_lib::{
    import::service::FitImportService,
    storage::LibraryStorage,
    tracking::{
        GoalCadence, GoalMeasure, GoalRevision, NewGoal, NewRouteGroup, NewSavedComparison, NewShoe,
    },
};

use super::fixtures::session_structural_fit;

const BASELINE_FIT: &[u8] = include_bytes!("../fixtures/synthetic-activity.fit");

#[test]
fn weekly_running_goal_uses_recorded_distance_from_active_running_activities() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import baseline");

    storage
        .create_goal(&NewGoal {
            sport: "running".to_owned(),
            cadence: GoalCadence::Weekly,
            measure: GoalMeasure::Distance,
            target: 20_000.0,
            effective_date: "2026-09-01".to_owned(),
        })
        .expect("create goal");

    let dashboard = storage
        .tracking_dashboard("2026-09-18")
        .expect("tracking dashboard");
    let progress = dashboard.goal_progress.first().expect("goal progress");
    assert_eq!(progress.period_start, "2026-09-14");
    assert_eq!(progress.period_end, "2026-09-20");
    assert_eq!(progress.value, 6_000.0);
    assert_eq!(progress.target, 20_000.0);
    assert_eq!(progress.measured_activity_count, 1);
    assert_eq!(progress.missing_activity_count, 0);
    assert_eq!(progress.sport, "running");
    assert_eq!(progress.method_version, "calendar-goal/v2");
    assert!(
        progress
            .definition
            .contains("recorded selected-source distance_m")
    );
}

#[test]
fn manual_duration_counts_as_of_review_date_without_inventing_distance() {
    let dir = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(dir.path(), "Europe/Madrid").unwrap();
    for measure in [GoalMeasure::Distance, GoalMeasure::Duration] {
        storage
            .create_goal(&NewGoal {
                sport: "walking".into(),
                cadence: GoalCadence::Weekly,
                measure,
                target: 3600.,
                effective_date: "2026-09-01".into(),
            })
            .unwrap();
    }
    for day in ["2026-09-14", "2026-09-16"] {
        storage
            .create_manual_activity(
                &corre_platano_lib::planner::NewManualActivity {
                    local_date: day.into(),
                    local_time: None,
                    sport: "walking".into(),
                    duration_seconds: 900.,
                    distance_m: None,
                    session_rpe: None,
                    note: None,
                    shoe_id: None,
                    plan_id: None,
                    expected_plan_revision: None,
                },
                storage.calendar_revision().unwrap(),
                day,
            )
            .unwrap();
    }
    let goals = storage
        .tracking_dashboard("2026-09-15")
        .unwrap()
        .goal_progress;
    assert_eq!(goals.len(), 2);
    for goal in goals {
        let counts = (
            goal.value,
            goal.measured_activity_count,
            goal.missing_activity_count,
        );
        match goal.goal.measure {
            GoalMeasure::Duration => assert_eq!(counts, (900., 1, 0)),
            GoalMeasure::Distance => assert_eq!(counts, (0., 0, 1)),
        }
    }
}

#[test]
fn default_shoe_is_assigned_on_import_and_tracks_only_recorded_kilometres() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let shoe = storage
        .create_shoe(&NewShoe {
            name: "Daily banana".to_owned(),
            brand: Some("Platanito".to_owned()),
            model: None,
            notes: None,
            reminder_distance_m: Some(500_000.0),
        })
        .expect("create shoe");
    storage
        .set_default_shoe(Some(&shoe.id))
        .expect("set default shoe");

    let imported = FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import baseline");
    let dashboard = storage
        .tracking_dashboard("2026-09-18")
        .expect("tracking dashboard");

    assert_eq!(dashboard.shoes[0].distance_m, 6_000.0);
    assert_eq!(dashboard.shoes[0].activity_count, 1);
    assert!(dashboard.shoes[0].is_default);
    assert_eq!(dashboard.shoes[0].method_version, "shoe-usage/v1");
    assert!(dashboard.shoes[0].definition.contains("starts at 0 km"));
    assert_eq!(
        dashboard.activity_shoe_ids[&imported.activity_ids[0]],
        shoe.id
    );
    assert_eq!(
        storage
            .activity_shoe(&imported.activity_ids[0])
            .unwrap()
            .unwrap()
            .id,
        shoe.id
    );
}

#[test]
fn changing_default_shoe_does_not_reassign_existing_activities() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let first = storage
        .create_shoe(&NewShoe {
            name: "First".to_owned(),
            brand: None,
            model: None,
            notes: None,
            reminder_distance_m: None,
        })
        .unwrap();
    let second = storage
        .create_shoe(&NewShoe {
            name: "Second".to_owned(),
            brand: None,
            model: None,
            notes: None,
            reminder_distance_m: None,
        })
        .unwrap();
    storage.set_default_shoe(Some(&first.id)).unwrap();
    let activity_id = FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .unwrap()
        .activity_ids[0]
        .clone();

    storage.set_default_shoe(Some(&second.id)).unwrap();
    assert_eq!(
        storage.activity_shoe(&activity_id).unwrap().unwrap().id,
        first.id
    );
    storage
        .assign_activity_shoe(&activity_id, Some(&second.id))
        .unwrap();
    assert_eq!(
        storage.activity_shoe(&activity_id).unwrap().unwrap().id,
        second.id
    );
}

#[test]
fn archiving_a_shoe_clears_the_default_but_retains_recorded_usage() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let shoe = storage
        .create_shoe(&NewShoe {
            name: "Daily".to_owned(),
            brand: None,
            model: None,
            notes: None,
            reminder_distance_m: None,
        })
        .unwrap();
    storage.set_default_shoe(Some(&shoe.id)).unwrap();
    FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .unwrap();

    storage.archive_shoe(&shoe.id, 1).unwrap();
    let dashboard = storage.tracking_dashboard("2026-09-18").unwrap();
    assert!(dashboard.shoes[0].shoe.archived);
    assert!(!dashboard.shoes[0].is_default);
    assert_eq!(dashboard.shoes[0].distance_m, 6_000.0);
}

#[test]
fn removing_and_restoring_an_activity_reflows_goal_and_shoe_totals_once() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let shoe = storage
        .create_shoe(&NewShoe {
            name: "Daily".to_owned(),
            brand: None,
            model: None,
            notes: None,
            reminder_distance_m: None,
        })
        .unwrap();
    storage.set_default_shoe(Some(&shoe.id)).unwrap();
    let activity_id = FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .unwrap()
        .activity_ids[0]
        .clone();
    storage
        .create_goal(&NewGoal {
            sport: "running".to_owned(),
            cadence: GoalCadence::Weekly,
            measure: GoalMeasure::Distance,
            target: 20_000.0,
            effective_date: "2026-09-01".to_owned(),
        })
        .unwrap();

    let removed_revision = storage.remove_activity(&activity_id).unwrap();
    assert_eq!(
        storage.remove_activity(&activity_id).unwrap(),
        removed_revision
    );
    let removed = storage.tracking_dashboard("2026-09-18").unwrap();
    assert_eq!(removed.goal_progress[0].value, 0.0);
    assert_eq!(removed.shoes[0].distance_m, 0.0);
    assert_eq!(removed.removed_activities[0].id, activity_id);
    assert!(storage.list_activities().unwrap().is_empty());

    let exact_reimport = FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .unwrap();
    assert_eq!(exact_reimport.activity_ids, vec![activity_id.clone()]);
    assert!(storage.list_activities().unwrap().is_empty());
    assert_eq!(
        storage.list_removed_activities().unwrap()[0].id,
        activity_id
    );

    let restored_revision = storage.restore_activity(&activity_id).unwrap();
    assert_eq!(
        storage.restore_activity(&activity_id).unwrap(),
        restored_revision
    );
    let restored = storage.tracking_dashboard("2026-09-18").unwrap();
    assert_eq!(restored.goal_progress[0].value, 6_000.0);
    assert_eq!(restored.shoes[0].distance_m, 6_000.0);
    assert!(restored.removed_activities.is_empty());
}

#[test]
fn saved_comparisons_and_manual_route_groups_keep_stable_activity_members() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let importer = FitImportService::new(storage.clone());
    let first = importer
        .import_bytes("baseline.fit", BASELINE_FIT)
        .unwrap()
        .activity_ids[0]
        .clone();
    let second = importer
        .import_bytes(
            "walk.fit",
            &session_structural_fit(&[(1_789_120_000, 1_789_120_600, 11)]),
        )
        .unwrap()
        .activity_ids[0]
        .clone();

    let comparison = storage
        .create_saved_comparison(&NewSavedComparison {
            name: "Park sessions".to_owned(),
            activity_ids: vec![first.clone(), second.clone()],
        })
        .expect("save comparison");
    let group = storage
        .create_route_group(&NewRouteGroup {
            name: "River loop".to_owned(),
            activity_ids: vec![first.clone(), second.clone()],
        })
        .expect("save route group");

    let dashboard = storage.tracking_dashboard("2026-09-18").unwrap();
    assert_eq!(dashboard.saved_comparisons[0].id, comparison.id);
    assert_eq!(dashboard.saved_comparisons[0].activities.len(), 2);
    assert_eq!(dashboard.saved_comparisons[0].deltas.len(), 2);
    assert_eq!(
        dashboard.saved_comparisons[0].deltas[0].distance_delta_m,
        Some(0.0)
    );
    assert_eq!(
        dashboard.saved_comparisons[0].deltas[1].distance_delta_m,
        None
    );
    assert_eq!(dashboard.route_groups[0].id, group.id);
    assert_eq!(dashboard.route_groups[0].activities.len(), 2);
    assert!(
        storage
            .create_saved_comparison(&NewSavedComparison {
                name: "Too small".to_owned(),
                activity_ids: vec![first],
            })
            .is_err()
    );
}

#[test]
fn achievements_expose_stable_source_and_method_definitions() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let activity_id = FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .unwrap()
        .activity_ids[0]
        .clone();

    let dashboard = storage.tracking_dashboard("2026-09-18").unwrap();
    let achievement = dashboard
        .achievements
        .iter()
        .find(|achievement| achievement.kind == "sourceLap")
        .expect("recorded lap achievement");
    assert_eq!(achievement.activity_id, activity_id);
    assert_eq!(achievement.target, 1_000.0);
    assert_eq!(achievement.origin, "recorded");
    assert_eq!(achievement.sport, "running");
    assert!(achievement.definition.contains("recorded FIT lap"));
    assert!(!achievement.method_version.is_empty());
}

#[test]
fn archiving_a_goal_stops_future_progress_without_rewriting_prior_versions() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let goal = storage
        .create_goal(&NewGoal {
            sport: "walking".to_owned(),
            cadence: GoalCadence::Annual,
            measure: GoalMeasure::Duration,
            target: 100_000.0,
            effective_date: "2026-01-01".to_owned(),
        })
        .unwrap();

    storage.archive_goal(&goal.id, 1).unwrap();
    assert!(storage.archive_goal(&goal.id, 1).is_err());
    for expected_row_revision in [1, 2] {
        assert!(
            storage
                .revise_goal(&GoalRevision {
                    id: goal.id.clone(),
                    expected_row_revision,
                    effective_date: "2027-01-01".to_owned(),
                    target: 120_000.0,
                })
                .is_err()
        );
    }
    assert!(
        storage
            .tracking_dashboard("2026-09-18")
            .unwrap()
            .goal_progress
            .is_empty()
    );
}

#[test]
fn goal_revisions_keep_historical_targets_stable() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let goal = storage
        .create_goal(&NewGoal {
            sport: "running".to_owned(),
            cadence: GoalCadence::Monthly,
            measure: GoalMeasure::Distance,
            target: 50_000.0,
            effective_date: "2026-01-01".to_owned(),
        })
        .expect("create goal");

    storage
        .revise_goal(&GoalRevision {
            id: goal.id,
            expected_row_revision: 1,
            effective_date: "2026-02-01".to_owned(),
            target: 75_000.0,
        })
        .expect("revise goal");

    assert_eq!(
        storage
            .tracking_dashboard("2026-01-20")
            .unwrap()
            .goal_progress[0]
            .target,
        50_000.0
    );
    let february = storage.tracking_dashboard("2026-02-20").unwrap();
    assert_eq!(february.goal_progress[0].target, 75_000.0);
    assert_eq!(
        february.goal_progress[0].history.last().unwrap().target,
        75_000.0
    );
    let january = february.goal_progress[0]
        .history
        .iter()
        .find(|period| period.period_start == "2026-01-01")
        .expect("January history");
    assert_eq!(january.target, 50_000.0);
}
