use corre_platano_lib::{
    import::service::FitImportService,
    planner::{
        NewManualActivity, NewPlan, NewPlanTemplate, PlanStatus, PlanUpdate, PlannerBatchChange,
        PlanningContextInput, StepIntensityKind, StepRole, StepTargetKind, WorkoutBlockInput,
        WorkoutStepInput,
    },
    storage::LibraryStorage,
};

const BASELINE_FIT: &[u8] = include_bytes!("../fixtures/synthetic-activity.fit");

#[test]
fn creates_a_date_stable_plan_and_replays_the_same_idempotency_key() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let input = NewPlan {
        local_date: "2026-09-21".to_owned(),
        local_time: Some("18:30".to_owned()),
        sport: "running".to_owned(),
        title: Some("Easy run".to_owned()),
        notes: None,
        target_rpe: Some(3),
        blocks: vec![WorkoutBlockInput {
            repeat_count: None,
            steps: vec![WorkoutStepInput {
                role: StepRole::Work,
                target_kind: StepTargetKind::Duration,
                target_value: 2_700.0,
                intensity_kind: Some(StepIntensityKind::HeartRateZone),
                intensity_low: Some(2.0),
                intensity_high: Some(2.0),
            }],
        }],
    };

    let created = storage
        .create_plan(&input, 0, "create-week-1-easy")
        .expect("create plan");
    assert_eq!(created.calendar_revision, 1);
    assert_eq!(created.plan.status, PlanStatus::Planned);
    assert_eq!(created.plan.local_date, "2026-09-21");
    assert_eq!(created.plan.target_duration_seconds, Some(2_700.0));
    assert_eq!(created.plan.target_distance_m, None);

    let replayed = storage
        .create_plan(&input, 0, "create-week-1-easy")
        .expect("replay create");
    assert_eq!(replayed, created);
    assert_eq!(storage.calendar_revision().unwrap(), 1);

    let week = storage
        .planner_calendar("2026-09-21", "2026-09-27")
        .expect("load week");
    assert_eq!(week.calendar_revision, 1);
    assert_eq!(week.plans, vec![created.plan]);
}

#[test]
fn calendar_projects_recorded_and_manual_activities_without_creating_plans() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let fit_activity_id = FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import FIT")
        .activity_ids[0]
        .clone();
    let manual = storage
        .create_manual_activity(
            &NewManualActivity {
                local_date: "2026-09-19".to_owned(),
                local_time: Some("08:30".to_owned()),
                sport: "walking".to_owned(),
                duration_seconds: 1_800.0,
                distance_m: None,
                session_rpe: Some(2),
                note: Some("Recovery walk".to_owned()),
                shoe_id: None,
                plan_id: None,
                expected_plan_revision: None,
            },
            0,
            "calendar-manual-actual",
        )
        .expect("manual activity");

    let calendar = storage
        .planner_calendar("2026-09-18", "2026-09-19")
        .expect("calendar actuals");
    assert!(calendar.plans.is_empty());
    assert_eq!(calendar.actual_activities.len(), 2);
    let fit = calendar
        .actual_activities
        .iter()
        .find(|actual| actual.activity_id == fit_activity_id)
        .expect("FIT calendar actual");
    assert_eq!(fit.origin, "fit");
    assert_eq!(fit.local_date, "2026-09-18");
    assert_eq!(fit.sport, "running");
    assert_eq!(fit.distance_m, Some(6_000.0));
    assert_eq!(fit.duration_seconds, Some(2_400.0));
    assert_eq!(fit.linked_plan_id, None);
    let logged = calendar
        .actual_activities
        .iter()
        .find(|actual| actual.activity_id == manual.activity.id)
        .expect("manual calendar actual");
    assert_eq!(logged.origin, "manual");
    assert_eq!(logged.local_time.as_deref(), Some("08:30"));
    assert_eq!(logged.distance_m, None);
    assert_eq!(logged.duration_seconds, Some(1_800.0));

    storage
        .remove_activity(&fit_activity_id)
        .expect("remove FIT");
    let after_removal = storage
        .planner_calendar("2026-09-18", "2026-09-18")
        .expect("calendar without removed actual");
    assert!(after_removal.actual_activities.is_empty());
}

#[test]
fn calendar_orders_recorded_activities_by_their_local_time() {
    let directory = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").unwrap();
    FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .unwrap();
    for (revision, time) in [Some("18:00"), None, Some("08:30")].into_iter().enumerate() {
        storage
            .create_manual_activity(
                &NewManualActivity {
                    local_date: "2026-09-18".to_owned(),
                    local_time: time.map(str::to_owned),
                    sport: "walking".to_owned(),
                    duration_seconds: 1_800.0,
                    distance_m: None,
                    session_rpe: None,
                    note: None,
                    shoe_id: None,
                    plan_id: None,
                    expected_plan_revision: None,
                },
                revision as i64,
                &format!("manual-{revision}"),
            )
            .unwrap();
    }

    let day = storage
        .planner_calendar("2026-09-18", "2026-09-18")
        .unwrap();
    let order: Vec<_> = day
        .actual_activities
        .iter()
        .map(|actual| (actual.origin.as_str(), actual.local_time.as_deref()))
        .collect();
    assert_eq!(
        order,
        [
            ("manual", Some("08:30")),
            ("fit", Some("14:00")),
            ("manual", Some("18:00")),
            ("manual", None),
        ]
    );
}

#[test]
fn stores_local_planning_context_with_revision_checks() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let context = storage.planning_context().expect("empty context");
    assert_eq!(context.row_revision, 0);

    let base = corre_platano_lib::planner::TrainingPhase {
        start: "2026-09-01".into(),
        end: "2026-09-30".into(),
        name: "Base".into(),
    };
    let saved = storage
        .update_planning_context(
            &PlanningContextInput {
                phases: Some(vec![base.clone()]),
                unavailable_weekdays: Some(vec![7, 5]),
                availability: vec!["Tuesday evening".to_owned(), "Sunday morning".to_owned()],
                key_dates: vec!["2026-11-08 Valencia 10K".to_owned()],
                preferences: Some("Prefer trails and one interval day".to_owned()),
                constraints: Some("No training Friday".to_owned()),
            },
            0,
        )
        .expect("save context");
    assert_eq!(saved.row_revision, 1);
    assert_eq!(saved.availability.len(), 2);
    assert_eq!(saved.unavailable_weekdays, [5, 7]);
    assert_eq!(storage.calendar_revision().unwrap(), 1);
    let stale = storage.create_plan(&easy_plan("2026-09-23"), 0, "old-schedule");
    assert!(stale.is_err());
    let reopened = LibraryStorage::open(directory.path(), "Europe/Madrid").unwrap();
    assert_eq!(reopened.planning_context().unwrap(), saved);
    for days in [vec![0], vec![8], vec![2, 2]] {
        let input = PlanningContextInput {
            phases: None,
            unavailable_weekdays: Some(days),
            availability: vec![],
            key_dates: vec![],
            preferences: None,
            constraints: None,
        };
        let error = storage.update_planning_context(&input, 1).unwrap_err();
        assert_eq!(error.to_string(), "invalid or repeated weekday");
        assert_eq!(storage.planning_context().unwrap(), saved);
        assert_eq!(storage.calendar_revision().unwrap(), 1);
    }
    let mut notes_only = PlanningContextInput {
        phases: None,
        unavailable_weekdays: None,
        availability: Vec::new(),
        key_dates: Vec::new(),
        preferences: Some("Short runs".to_owned()),
        constraints: None,
    };
    assert_eq!(saved.phases, std::slice::from_ref(&base));
    for invalid in [
        vec![base.clone(), base.clone()],
        vec![corre_platano_lib::planner::TrainingPhase {
            end: "2026-08-31".into(),
            ..base.clone()
        }],
    ] {
        let input = PlanningContextInput {
            phases: Some(invalid),
            ..notes_only.clone()
        };
        assert!(storage.update_planning_context(&input, 1).is_err());
        assert_eq!(storage.planning_context().unwrap(), saved);
        assert_eq!(storage.calendar_revision().unwrap(), 1);
    }
    assert!(storage.update_planning_context(&notes_only, 0).is_err());
    let edited = storage.update_planning_context(&notes_only, 1).unwrap();
    assert_eq!(edited.unavailable_weekdays, [5, 7]);
    assert_eq!(edited.phases, [base]);
    notes_only.phases = Some(vec![]);
    notes_only.unavailable_weekdays = Some(vec![]);
    let cleared = storage.update_planning_context(&notes_only, 2).unwrap();
    assert!(cleared.unavailable_weekdays.is_empty());
    assert!(cleared.phases.is_empty());
}

#[test]
fn creates_a_week_as_one_atomic_idempotent_batch() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let easy = simple_plan("2026-09-21", "Easy", 2_400.0);
    let long = simple_plan("2026-09-27", "Long", 5_400.0);

    let changes = vec![
        PlannerBatchChange::CreatePlan(easy.clone()),
        PlannerBatchChange::CreatePlan(long.clone()),
    ];
    let result = storage
        .apply_planner_batch("coach-week-2026-39", &changes, 0)
        .expect("batch");
    assert_eq!(result.calendar_revision, 1);
    assert_eq!(result.plans.len(), 2);
    assert_eq!(
        storage
            .apply_planner_batch("coach-week-2026-39", &changes, 0)
            .expect("replay"),
        result
    );

    let before = storage
        .planner_calendar("2026-09-01", "2026-10-01")
        .expect("before");
    let week = serde_json::to_value(&before.weeks["2026-09-21"]).unwrap();
    assert_eq!(week["planned"], 2);
    assert_eq!(week["plannedSeconds"], 7800.0);
    assert_eq!(week["recorded"], 0);
    assert!(week["plannedMetres"].is_null());
    let mut invalid = simple_plan("2026-09-22", "Invalid", 1_200.0);
    invalid.local_date = "not-a-date".to_owned();
    assert!(
        storage
            .apply_planner_batch(
                "invalid-week",
                &[
                    PlannerBatchChange::CreatePlan(simple_plan(
                        "2026-09-22",
                        "Would insert",
                        1_200.0,
                    )),
                    PlannerBatchChange::CreatePlan(invalid),
                ],
                before.calendar_revision,
            )
            .is_err()
    );
    assert_eq!(
        storage
            .planner_calendar("2026-09-01", "2026-10-01")
            .expect("after"),
        before
    );
}

#[test]
fn logs_a_basic_manual_activity_and_links_it_without_claiming_recorded_data() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let created = storage
        .create_plan(&easy_plan("2026-09-21"), 0, "manual-plan")
        .unwrap();

    let logged = storage
        .create_manual_activity(
            &NewManualActivity {
                local_date: "2026-09-21".to_owned(),
                local_time: None,
                sport: "running".to_owned(),
                duration_seconds: 2_500.0,
                distance_m: None,
                session_rpe: Some(4),
                note: Some("Felt relaxed".to_owned()),
                shoe_id: None,
                plan_id: Some(created.plan.id.clone()),
                expected_plan_revision: Some(created.plan.row_revision),
            },
            created.calendar_revision,
            "log-manual-run",
        )
        .expect("log manual activity");

    assert_eq!(logged.activity.origin, "manual");
    assert_eq!(logged.activity.duration_seconds, 2_500.0);
    assert_eq!(logged.calendar_revision, 2);
    let day = storage
        .planner_calendar("2026-09-21", "2026-09-21")
        .unwrap();
    assert_eq!(day.manual_activities, vec![logged.activity]);
    assert_eq!(day.plans[0].status, PlanStatus::Completed);
    assert_eq!(day.plans[0].actual_duration_seconds, Some(2_500.0));
    assert_eq!(day.plans[0].missing_distance_count, 1);
    assert_eq!(day.plans[0].distance_delta_m, None);

    storage
        .undo_planner_mutation(
            "log-manual-run",
            day.calendar_revision,
            "undo-log-manual-run",
        )
        .expect("undo manual activity");
    let undone = storage
        .planner_calendar("2026-09-21", "2026-09-21")
        .expect("calendar after undo");
    assert!(undone.manual_activities.is_empty());
    assert_eq!(undone.plans[0].status, PlanStatus::Planned);
    assert!(undone.plans[0].actuals.is_empty());
}

#[test]
fn manual_activity_contributes_only_to_the_optional_session_rpe_load() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let today = storage.today_local_date().expect("today");
    storage
        .create_manual_activity(
            &NewManualActivity {
                local_date: today.clone(),
                local_time: None,
                sport: "running".to_owned(),
                duration_seconds: 1_500.0,
                distance_m: Some(5_000.0),
                session_rpe: Some(4),
                note: None,
                shoe_id: None,
                plan_id: None,
                expected_plan_revision: None,
            },
            0,
            "manual-rpe-load",
        )
        .expect("manual activity");

    let rpe = storage
        .daily_series("session-rpe", None, true)
        .expect("RPE series");
    assert_eq!(
        rpe.rows.last().map(|row| row.local_date.as_str()),
        Some(today.as_str())
    );
    assert_eq!(rpe.rows.last().map(|row| row.load), Some(100.0));
    let trimp = storage
        .daily_series("hr-reserve-trimp", None, true)
        .expect("TRIMP series");
    assert_eq!(trimp.rows.len(), 1);
    assert_eq!(trimp.rows[0].load, 0.);
    assert_eq!(
        trimp.rows[0].day_kind,
        corre_platano_lib::metrics::daily::DayKind::KnownPartial
    );
}

#[test]
fn suggests_unlinked_actuals_by_sport_date_and_closest_target_without_linking() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let activity_id = FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("import")
        .activity_ids[0]
        .clone();
    let plan = storage
        .create_plan(&easy_plan("2026-09-18"), 0, "create-for-match")
        .expect("plan");

    let suggestions = storage
        .suggest_plan_actuals(&plan.plan.id, 10)
        .expect("suggestions");
    assert_eq!(suggestions[0].activity_id, activity_id);
    assert_eq!(suggestions[0].date_offset_days, 0);
    assert!(suggestions[0].same_sport);
    assert!(plan.plan.actuals.is_empty());
}

#[test]
fn linking_actual_work_completes_the_plan_and_preserves_unknown_deltas() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let activity_id = FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .unwrap()
        .activity_ids[0]
        .clone();
    let created = storage
        .create_plan(
            &NewPlan {
                local_date: "2026-09-18".to_owned(),
                blocks: vec![simple_step(
                    StepRole::Work,
                    StepTargetKind::Duration,
                    2_500.0,
                )],
                ..easy_plan("2026-09-18")
            },
            0,
            "create-link-target",
        )
        .unwrap();

    let linked = storage
        .link_plan_actual(
            &created.plan.id,
            &activity_id,
            created.plan.row_revision,
            created.calendar_revision,
            "link-baseline",
        )
        .expect("link actual");

    assert_eq!(linked.plan.status, PlanStatus::Completed);
    assert_eq!(linked.plan.actuals.len(), 1);
    assert_eq!(linked.plan.actual_duration_seconds, Some(2_400.0));
    assert_eq!(linked.plan.duration_delta_seconds, Some(-100.0));
    assert_eq!(linked.plan.actual_distance_m, Some(6_000.0));
    assert_eq!(linked.plan.distance_delta_m, None);
    assert_eq!(linked.plan.missing_distance_count, 0);

    let unlinked = storage
        .unlink_plan_actual(
            &linked.plan.id,
            &activity_id,
            linked.plan.row_revision,
            linked.calendar_revision,
            "unlink-actual",
        )
        .expect("unlink actual");
    assert_eq!(unlinked.plan.status, PlanStatus::Planned);
    assert!(unlinked.plan.actuals.is_empty());

    let undone = storage
        .undo_planner_mutation(
            "unlink-actual",
            unlinked.calendar_revision,
            "undo-unlink-actual",
        )
        .expect("undo unlink");
    let restored = storage
        .planner_calendar("2026-09-18", "2026-09-18")
        .expect("calendar after undo");
    assert_eq!(restored.calendar_revision, undone.calendar_revision);
    assert_eq!(restored.plans[0].status, PlanStatus::Completed);
    assert_eq!(restored.plans[0].actuals[0].activity_id, activity_id);
}

#[test]
fn atomically_replaces_a_manual_activity_with_fit_and_can_undo_it() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let plan = storage
        .create_plan(&easy_plan("2026-09-18"), 0, "replace-plan")
        .expect("plan");
    let manual = storage
        .create_manual_activity(
            &NewManualActivity {
                local_date: "2026-09-18".to_owned(),
                local_time: None,
                sport: "running".to_owned(),
                duration_seconds: 2_300.0,
                distance_m: None,
                session_rpe: Some(4),
                note: Some("Keep this journal note".to_owned()),
                shoe_id: None,
                plan_id: Some(plan.plan.id.clone()),
                expected_plan_revision: Some(plan.plan.row_revision),
            },
            plan.calendar_revision,
            "manual-before-fit",
        )
        .expect("manual activity");
    let replaced = FitImportService::new(storage.clone())
        .replace_manual_with_fit(
            &manual.activity.id,
            manual.activity.row_revision,
            "baseline.fit",
            BASELINE_FIT,
            0,
            manual.calendar_revision,
            "replace-manual-with-fit",
        )
        .expect("replace with fit");
    assert_eq!(replaced.activity_id, manual.activity.id);
    let detail = storage
        .activity_detail(&manual.activity.id)
        .expect("activity detail")
        .expect("activity");
    assert_eq!(
        detail.activity.note.as_deref(),
        Some("Keep this journal note")
    );
    assert_eq!(detail.activity.session_rpe, Some(4));
    let calendar = storage
        .planner_calendar("2026-09-18", "2026-09-18")
        .expect("calendar");
    assert!(calendar.manual_activities.is_empty());
    assert_eq!(calendar.plans[0].actual_distance_m, Some(6_000.0));

    storage
        .undo_planner_mutation(
            "replace-manual-with-fit",
            replaced.calendar_revision,
            "undo-replace-manual-with-fit",
        )
        .expect("undo replacement");
    assert!(
        storage
            .activity_detail(&manual.activity.id)
            .expect("detail after undo")
            .is_none()
    );
    let restored = storage
        .planner_calendar("2026-09-18", "2026-09-18")
        .expect("restored calendar");
    assert_eq!(restored.manual_activities[0].id, manual.activity.id);
    assert_eq!(restored.plans[0].actual_distance_m, None);

    let imported_after_undo = FitImportService::new(storage.clone())
        .import_bytes("baseline.fit", BASELINE_FIT)
        .expect("retained source remains importable after undo");
    assert_eq!(imported_after_undo.activity_ids.len(), 1);
    assert_ne!(imported_after_undo.activity_ids[0], manual.activity.id);
}

#[test]
fn applying_a_template_creates_an_independent_dated_snapshot() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let template = storage
        .create_plan_template(
            &NewPlanTemplate {
                name: "Easy 45".to_owned(),
                sport: "running".to_owned(),
                title: Some("Easy run".to_owned()),
                notes: Some("Keep it conversational".to_owned()),
                target_rpe: Some(3),
                blocks: easy_plan("2026-01-01").blocks,
            },
            0,
            "create-easy-template",
        )
        .expect("create template");

    let applied = storage
        .create_plan_from_template(
            &template.template.id,
            "2026-09-24",
            None,
            template.template.row_revision,
            template.calendar_revision,
            "apply-easy-template",
        )
        .expect("apply template");

    assert_eq!(applied.plan.local_date, "2026-09-24");
    assert_eq!(applied.plan.title.as_deref(), Some("Easy run"));
    assert_eq!(applied.plan.target_duration_seconds, Some(2_700.0));
    assert_ne!(applied.plan.blocks[0].id, template.template.blocks[0].id);
}

#[test]
fn deletes_and_undoes_an_unchanged_plan_with_conflict_checks() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let created = storage
        .create_plan(&easy_plan("2026-09-23"), 0, "create-delete-target")
        .expect("create");
    let deleted = storage
        .delete_plan(
            &created.plan.id,
            created.plan.row_revision,
            created.calendar_revision,
            "delete-plan",
        )
        .expect("delete");
    assert!(
        storage
            .planner_calendar("2026-09-23", "2026-09-23")
            .unwrap()
            .plans
            .is_empty()
    );

    storage
        .undo_planner_mutation("delete-plan", deleted.calendar_revision, "undo-delete-plan")
        .expect("undo delete");
    let restored = storage
        .planner_calendar("2026-09-23", "2026-09-23")
        .unwrap();
    assert_eq!(restored.plans[0].id, created.plan.id);
    assert!(restored.plans[0].row_revision > created.plan.row_revision);
}

#[test]
fn copies_a_plan_to_a_new_date_without_reusing_identity_or_status() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let created = storage
        .create_plan(&easy_plan("2026-09-21"), 0, "create-copy-source")
        .unwrap();
    let skipped = storage
        .update_plan(
            &created.plan.id,
            &PlanUpdate {
                plan: easy_plan("2026-09-21"),
                status: PlanStatus::Skipped,
            },
            1,
            1,
            "skip-copy-source",
        )
        .unwrap();

    let copied = storage
        .copy_plan(
            &skipped.plan.id,
            "2026-09-28",
            Some("07:00"),
            skipped.calendar_revision,
            "copy-next-week",
        )
        .expect("copy plan");

    assert_ne!(copied.plan.id, skipped.plan.id);
    assert_eq!(copied.plan.local_date, "2026-09-28");
    assert_eq!(copied.plan.local_time.as_deref(), Some("07:00"));
    assert_eq!(copied.plan.status, PlanStatus::Planned);
    assert_eq!(copied.plan.target_duration_seconds, Some(2_700.0));
}

#[test]
fn undoing_creation_removes_only_the_unchanged_plan_and_is_idempotent() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let created = storage
        .create_plan(&easy_plan("2026-09-21"), 0, "create-to-undo")
        .unwrap();

    let undone = storage
        .undo_planner_mutation("create-to-undo", 1, "undo-create")
        .expect("undo creation");
    assert_eq!(undone.calendar_revision, 2);
    assert_eq!(undone.undone_idempotency_key, "create-to-undo");
    assert!(
        storage
            .planner_calendar("2026-09-21", "2026-09-21")
            .unwrap()
            .plans
            .is_empty()
    );

    let replayed = storage
        .undo_planner_mutation("create-to-undo", 1, "undo-create")
        .expect("replay undo");
    assert_eq!(replayed, undone);
    assert_eq!(storage.calendar_revision().unwrap(), 2);

    assert!(
        storage
            .update_plan(
                &created.plan.id,
                &PlanUpdate {
                    plan: easy_plan("2026-09-22"),
                    status: PlanStatus::Planned,
                },
                1,
                2,
                "edit-deleted-plan",
            )
            .is_err()
    );
}

#[test]
fn updates_a_plan_with_row_and_calendar_conflict_protection() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let created = storage
        .create_plan(&easy_plan("2026-09-21"), 0, "create-before-update")
        .unwrap();
    let update = PlanUpdate {
        plan: NewPlan {
            local_date: "2026-09-22".to_owned(),
            title: Some("Moved easy run".to_owned()),
            ..easy_plan("2026-09-22")
        },
        status: PlanStatus::Skipped,
    };

    let updated = storage
        .update_plan(
            &created.plan.id,
            &update,
            created.plan.row_revision,
            created.calendar_revision,
            "move-and-skip",
        )
        .expect("update plan");
    assert_eq!(updated.calendar_revision, 2);
    assert_eq!(updated.plan.row_revision, 2);
    assert_eq!(updated.plan.local_date, "2026-09-22");
    assert_eq!(updated.plan.status, PlanStatus::Skipped);

    assert!(
        storage
            .update_plan(
                &created.plan.id,
                &update,
                created.plan.row_revision,
                updated.calendar_revision,
                "stale-row",
            )
            .is_err()
    );

    storage
        .undo_planner_mutation(
            "move-and-skip",
            updated.calendar_revision,
            "undo-move-and-skip",
        )
        .expect("undo update");
    let restored = storage
        .planner_calendar("2026-09-21", "2026-09-21")
        .expect("restored calendar");
    assert_eq!(restored.plans[0].title.as_deref(), Some("Easy run"));
    assert_eq!(restored.plans[0].status, PlanStatus::Planned);
}

#[test]
fn repeated_steps_contribute_to_derived_plan_targets() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let input = NewPlan {
        local_date: "2026-09-23".to_owned(),
        local_time: None,
        sport: "running".to_owned(),
        title: Some("Intervals".to_owned()),
        notes: None,
        target_rpe: Some(7),
        blocks: vec![
            simple_step(StepRole::Warmup, StepTargetKind::Duration, 600.0),
            WorkoutBlockInput {
                repeat_count: Some(6),
                steps: vec![
                    step(StepRole::Work, StepTargetKind::Distance, 400.0),
                    step(StepRole::Recovery, StepTargetKind::Distance, 200.0),
                ],
            },
            simple_step(StepRole::Cooldown, StepTargetKind::Duration, 600.0),
        ],
    };

    let created = storage
        .create_plan(&input, 0, "create-intervals")
        .expect("create intervals");

    assert_eq!(created.plan.target_duration_seconds, Some(1_200.0));
    assert_eq!(created.plan.target_distance_m, Some(3_600.0));
    assert_eq!(created.plan.blocks[1].repeat_count, Some(6));
    assert_eq!(created.plan.blocks[1].steps.len(), 2);
}

fn simple_plan(local_date: &str, title: &str, duration_seconds: f64) -> NewPlan {
    NewPlan {
        local_date: local_date.to_owned(),
        local_time: None,
        sport: "running".to_owned(),
        title: Some(title.to_owned()),
        notes: None,
        target_rpe: Some(3),
        blocks: vec![simple_step(
            StepRole::Work,
            StepTargetKind::Duration,
            duration_seconds,
        )],
    }
}

fn easy_plan(local_date: &str) -> NewPlan {
    NewPlan {
        local_date: local_date.to_owned(),
        local_time: None,
        sport: "running".to_owned(),
        title: Some("Easy run".to_owned()),
        notes: None,
        target_rpe: Some(3),
        blocks: vec![simple_step(
            StepRole::Work,
            StepTargetKind::Duration,
            2_700.0,
        )],
    }
}

fn simple_step(
    role: StepRole,
    target_kind: StepTargetKind,
    target_value: f64,
) -> WorkoutBlockInput {
    WorkoutBlockInput {
        repeat_count: None,
        steps: vec![step(role, target_kind, target_value)],
    }
}

fn step(role: StepRole, target_kind: StepTargetKind, target_value: f64) -> WorkoutStepInput {
    WorkoutStepInput {
        role,
        target_kind,
        target_value,
        intensity_kind: None,
        intensity_low: None,
        intensity_high: None,
    }
}
#[test]
fn weekly_copies_use_the_source_revision_and_undo_together() {
    let dir = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(dir.path(), "Europe/Madrid").unwrap();
    let mut input = easy_plan("2026-12-28");
    input.target_rpe = Some(0);
    input.notes = Some("Grass".to_owned());
    input.local_time = Some("08:00".to_owned());
    input.blocks[0].repeat_count = Some(2);
    let source = storage.create_plan(&input, 0, "original").unwrap().plan;
    let copy = |date: &str, revision: i64| {
        serde_json::from_value::<PlannerBatchChange>(serde_json::json!({
            "operation":"copyPlan",
            "input":{"sourcePlanId":source.id,"expectedRowRevision":revision,"localDate":date}
        }))
        .unwrap()
    };
    assert!(
        storage
            .apply_planner_batch("stale", &[copy("2027-01-04", 1), copy("2027-01-11", 2)], 1)
            .is_err()
    );
    assert!(
        storage
            .apply_planner_batch("same-day", &[copy("2026-12-28", 1)], 1)
            .is_err()
    );
    assert!(
        storage
            .planner_calendar("2027-01-01", "2027-01-31")
            .unwrap()
            .plans
            .is_empty()
    );
    let changes = [copy("2027-01-04", 1), copy("2027-01-11", 1)];
    let batch = storage.apply_planner_batch("repeat", &changes, 1).unwrap();
    assert_eq!(
        storage.apply_planner_batch("repeat", &changes, 1).unwrap(),
        batch
    );
    assert_eq!(batch.plans.len(), 2);
    for p in &batch.plans {
        assert_eq!(p.target_rpe, Some(0));
        assert_eq!(p.local_time, input.local_time);
        assert_eq!(p.notes, input.notes);
        assert_eq!(p.blocks[0].repeat_count, Some(2));
        assert_ne!(p.blocks[0].id, source.blocks[0].id);
    }
    storage
        .undo_planner_mutation("repeat", batch.calendar_revision, "undo-repeat")
        .unwrap();
    assert_eq!(
        storage
            .planner_calendar("2026-12-28", "2027-01-31")
            .unwrap()
            .plans,
        vec![source]
    );
}
#[test]
fn reconcile_existing_import_preserves_links_effort_and_gear_and_is_reversible() {
    let dir = tempfile::tempdir().unwrap();
    let db = LibraryStorage::open(dir.path(), "Europe/Madrid").unwrap();
    let shoe = db
        .create_shoe(&corre_platano_lib::tracking::NewShoe {
            name: "Day".into(),
            brand: None,
            model: None,
            notes: None,
            reminder_distance_m: None,
        })
        .unwrap();
    let id = FitImportService::new(db.clone())
        .import_bytes("run.fit", BASELINE_FIT)
        .unwrap()
        .activity_ids[0]
        .clone();
    let date = "2026-09-18";
    let p = db.create_plan(&easy_plan(date), 0, "plan").unwrap();
    let manual = db
        .create_manual_activity(
            &NewManualActivity {
                local_date: date.into(),
                local_time: Some("12:00".into()),
                sport: "running".into(),
                duration_seconds: 2500.,
                distance_m: None,
                note: Some("Walked a little".into()),
                session_rpe: Some(0),
                shoe_id: Some(shoe.id.clone()),
                plan_id: Some(p.plan.id),
                expected_plan_revision: Some(1),
            },
            1,
            "m",
        )
        .unwrap()
        .activity;
    let mut input = corre_platano_lib::planner::ReconcileWorkout {
        recorded_id: id.clone(),
        manual_id: manual.id.clone(),
        manual_revision: manual.row_revision,
        recorded_revision: 1,
        calendar_revision: 1,
    };
    assert!(db.reconcile_workout(&input, "stale").is_err());
    input.calendar_revision = 2;
    let total = || {
        db.recent_activity_summary(date, date)
            .unwrap()
            .activity_count
    };
    assert_eq!(total(), 2);
    assert_eq!(db.reconcile_workout(&input, "combine").unwrap(), 3);
    assert_eq!(db.reconcile_workout(&input, "combine").unwrap(), 3);
    assert_eq!(total(), 1);
    let calendar = db.planner_calendar(date, date).unwrap();
    assert_eq!(calendar.actual_activities.len(), 1);
    assert_eq!(calendar.plans[0].actuals[0].activity_id, id);
    assert_eq!(calendar.actual_activities[0].session_rpe, Some(0));
    assert_eq!(calendar.actual_activities[0].note, manual.note);
    assert_eq!(db.activity_shoe(&id).unwrap().unwrap().id, shoe.id);
    db.undo_planner_mutation("combine", 3, "undo").unwrap();
    assert_eq!(total(), 2);
    assert!(db.activity_shoe(&id).unwrap().is_none());
    assert_eq!(
        db.planner_calendar(date, date).unwrap().plans[0].actuals[0].activity_id,
        manual.id
    );
    let recorded = db.activity_detail(&id).unwrap().unwrap().activity;
    assert_eq!(recorded.session_rpe, None);
    assert_eq!(recorded.note, None);
    db.update_activity_annotations(&id, recorded.row_revision, Some("Different"), Some(9))
        .unwrap();
    input.recorded_revision = recorded.row_revision + 1;
    input.manual_revision += 2;
    input.calendar_revision = 4;
    assert!(db.reconcile_workout(&input, "conflict").is_err());
    assert_eq!(total(), 2);
    assert_eq!(db.calendar_revision().unwrap(), 4);
}
