//! Preserve the first linked prescription separately from the mutable calendar.
//! The whole-activity comparison, totals and planner undo log remain authoritative.
use super::{
    Interval, MAX_INTERVALS,
    alignment::{Assignment, align},
    boundaries, expand, reconstruct, reconstruct_source,
};
use crate::{
    coach::{ConsentCategory, ConsentSnapshot},
    import::fit::{markers::Marker, sha256},
    library::LibraryRuntime,
    planner::{WorkoutBlock, WorkoutStep, coach_plan_shareable_categories, load_blocks},
    storage::{LibraryStorage, StorageError, bump_dataset_revision, now_utc},
};
use rusqlite::{Connection, params};
use serde::Serialize;

pub(super) const VERSION: &str = "ordered-intervals/v1";
type Result<T> = std::result::Result<T, StorageError>;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Execution {
    pub plan_id: String,
    pub version: String,
    pub revision: String,
    pub saved: bool,
    pub watch_conflict: bool,
    pub phone_gps: bool,
    #[serde(skip)]
    pub(super) source_session: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub assessments: Vec<Option<boundaries::Assessment>>,
    pub snapshot_at_link: bool,
    pub steps: Vec<WorkoutStep>,
    pub intervals: Vec<Interval>,
    pub assignments: Vec<Assignment>,
    #[serde(skip)]
    pub snapshot_lineage: Option<Vec<ConsentCategory>>,
}

fn json_error(e: serde_json::Error) -> StorageError {
    StorageError::new(e.to_string())
}

pub(crate) fn backfill(db: &Connection) -> Result<()> {
    let mut links = db.prepare(
        "SELECT l.plan_id,l.activity_id FROM plan_actual_links l
         JOIN plans p ON p.id=l.plan_id WHERE p.deleted=0",
    )?;
    let mut rows = links.query([])?;
    while let Some(row) = rows.next()? {
        capture(
            db,
            &row.get::<_, String>(0)?,
            &row.get::<_, String>(1)?,
            false,
        )?;
    }
    Ok(())
}

pub(crate) fn capture(
    db: &Connection,
    plan_id: &str,
    activity_id: &str,
    at_link: bool,
) -> Result<()> {
    let (definition, sport): (String, String) = db.query_row(
        "SELECT workout_definition_id,sport FROM plans WHERE id=?1",
        [plan_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let blocks = load_blocks(db, &definition)?;
    // The fingerprint excludes random row IDs, notes, calendar dates and names.
    let mut shape = expand(&blocks)?;
    for step in &mut shape {
        step.id.clear();
    }
    let key = sha256(&serde_json::to_vec(&shape).map_err(json_error)?);
    // Record dependencies, never a permission grant. Sharing must check both
    // this lineage and the current plan against the athlete's current choices.
    let all = ConsentSnapshot {
        revision: 1,
        enabled: ConsentCategory::ALL.to_vec(),
    };
    let lineage = coach_plan_shareable_categories(db, plan_id, &all)?
        .map(|categories| serde_json::to_string(&categories))
        .transpose()
        .map_err(json_error)?;
    db.execute(
        "INSERT INTO execution_prescriptions(plan_id,activity_id,sport,blocks_json,structure_key,snapshot_at_link,lineage_json)
         VALUES(?1,?2,?3,?4,?5,?6,?7)
         ON CONFLICT(plan_id,activity_id) DO NOTHING",
        params![
            plan_id, activity_id, sport,
            serde_json::to_string(&blocks).map_err(json_error)?,
            key, at_link, lineage,
        ],
    )?;
    Ok(())
}

fn confirmed(matches: Vec<Option<usize>>, n: usize, m: usize) -> Result<Vec<Assignment>> {
    let mut previous = None;
    for &index in matches.iter().flatten() {
        if index >= m || previous.is_some_and(|p| p >= index) {
            return Err(StorageError::new("intervals must be distinct and in order"));
        }
        previous = Some(index);
    }
    if matches.len() != n || m > MAX_INTERVALS {
        return Err(StorageError::new("invalid interval review size"));
    }
    Ok(matches
        .into_iter()
        .map(|interval| Assignment {
            interval,
            confidence: if interval.is_some() {
                "confirmed"
            } else {
                "unmatched"
            }
            .into(),
        })
        .collect())
}

// A recording alone cannot establish which steps were in a second file.
// Eligibility is evaluated again on every read, including Coach/history reads.
fn load(db: &Connection, id: &str, saved_only: bool) -> Result<Option<Execution>> {
    let mut stmt = db.prepare(
        "SELECT l.plan_id,s.id,p.row_revision,a.row_revision,x.blocks_json,x.snapshot_at_link,x.lineage_json,
                r.revision,r.matches_json,r.intervals_json,s.raw_fields_json,s.parser_version=?3
         FROM plan_actual_links l JOIN plans p ON p.id=l.plan_id
         JOIN execution_prescriptions x ON x.plan_id=l.plan_id AND x.activity_id=l.activity_id
         JOIN activities a ON a.id=l.activity_id
         JOIN source_sessions s ON s.id=a.selected_source_session_id
         LEFT JOIN execution_reviews r ON r.plan_id=l.plan_id AND r.activity_id=l.activity_id
           AND r.source_session_id=s.id AND r.method=?2
         WHERE l.activity_id=?1 AND p.deleted=0 AND p.status='completed'
           AND a.library_status='active' AND a.duplicate_status='clear'
           AND s.sport=x.sport COLLATE NOCASE AND (s.parser_version LIKE 'fitparser-%' OR s.parser_version=?3)
           AND NOT EXISTS(SELECT 1 FROM activity_removals WHERE activity_id=a.id)
           AND NOT EXISTS(SELECT 1 FROM plan_actual_links other WHERE other.plan_id=l.plan_id AND other.activity_id<>a.id)")?;
    let mut rows = stmt.query(params![id, VERSION, crate::import::phone::VERSION])?;
    let Some(row) = rows.next()? else {
        return Ok(None);
    };
    let saved_revision: Option<i64> = row.get(7)?;
    if saved_only && saved_revision.is_none() {
        return Ok(None);
    }
    let plan_id: String = row.get(0)?;
    let session: String = row.get(1)?;
    let blocks_json: String = row.get(4)?;
    let steps =
        expand(&serde_json::from_str::<Vec<WorkoutBlock>>(&blocks_json).map_err(json_error)?)?;
    if steps.len() < 2 {
        return Ok(None);
    }
    let revision = sha256(
        &serde_json::to_vec(&(
            VERSION,
            "watch-steps/v1",
            &plan_id,
            id,
            &session,
            row.get::<_, i64>(2)?,
            row.get::<_, i64>(3)?,
            saved_revision,
            &blocks_json,
        ))
        .map_err(json_error)?,
    );
    let phone_gps: bool = row.get(11)?;
    let mut watch_conflict = false;
    let (intervals, assignments) = if saved_revision.is_some() {
        let intervals: Vec<Interval> =
            serde_json::from_str(&row.get::<_, String>(9)?).map_err(json_error)?;
        let matches = serde_json::from_str(&row.get::<_, String>(8)?).map_err(json_error)?;
        let assignments = confirmed(matches, steps.len(), intervals.len())?;
        (intervals, assignments)
    } else {
        #[derive(serde::Deserialize)]
        struct Source {
            #[serde(rename = "watchStepsV1")]
            markers: Option<Vec<Marker>>,
        }
        let markers = serde_json::from_str::<Source>(&row.get::<_, String>(10)?)
            .ok()
            .and_then(|s| s.markers);
        let mut anchored = None;
        if let Some(markers) = markers.filter(|_| !phone_gps) {
            if markers.len() == steps.len() && markers.iter().zip(&steps).all(|(m, s)| m.agrees(s))
            {
                let mut laps = reconstruct_source(db, &session, true)?;
                if laps.len() == steps.len()
                    && laps
                        .iter()
                        .enumerate()
                        .all(|(i, l)| l.lap_ordinal == Some(i))
                {
                    // A device reports step identity, never target attainment.
                    for lap in &mut laps {
                        lap.source = "device".into();
                    }
                    let assignments = (0..steps.len())
                        .map(|i| Assignment {
                            interval: Some(i),
                            confidence: "device".into(),
                        })
                        .collect();
                    anchored = Some((laps, assignments));
                }
            }
            watch_conflict = anchored.is_none();
        }
        if let Some(pair) = anchored {
            pair
        } else {
            let intervals = reconstruct(db, &session)?;
            if intervals.is_empty() {
                return Ok(None);
            }
            let assignments = align(&steps, &intervals);
            (intervals, assignments)
        }
    };
    Ok(Some(Execution {
        plan_id,
        version: VERSION.into(),
        revision,
        saved: saved_revision.is_some(),
        watch_conflict,
        phone_gps,
        source_session: session,
        assessments: Vec::new(),
        snapshot_at_link: row.get(5)?,
        snapshot_lineage: row
            .get::<_, Option<String>>(6)?
            .and_then(|v| serde_json::from_str(&v).ok()),
        steps,
        intervals,
        assignments,
    }))
}

pub fn review(db: &Connection, activity_id: &str) -> Result<Option<Execution>> {
    load(db, activity_id, false)
}
pub fn saved_execution(db: &Connection, activity_id: &str) -> Result<Option<Execution>> {
    load(db, activity_id, true)
}

pub fn save(
    storage: &LibraryStorage,
    activity_id: &str,
    expected_revision: &str,
    matches: Vec<Option<usize>>,
) -> Result<Execution> {
    save_changes(storage, activity_id, expected_revision, matches, None)
}

fn save_changes(
    storage: &LibraryStorage,
    activity_id: &str,
    expected_revision: &str,
    matches: Vec<Option<usize>>,
    ranges: Option<Vec<[i64; 2]>>,
) -> Result<Execution> {
    let _guard = storage.mutation_guard()?;
    let mut db = storage.connection()?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let stale = || StorageError::new("stale_execution");
    let mut current = review(&tx, activity_id)?
        .filter(|e| e.revision == expected_revision)
        .ok_or_else(stale)?;
    if let Some(bounds) = ranges {
        current.intervals = boundaries::revise(&tx, &current, &bounds)?;
    }
    confirmed(
        matches.clone(),
        current.steps.len(),
        current.intervals.len(),
    )?;
    tx.execute(
        "INSERT INTO execution_reviews(plan_id,activity_id,source_session_id,method,intervals_json,matches_json,revision)
        VALUES(?1,?2,(SELECT selected_source_session_id FROM activities WHERE id=?2),?3,?4,?5,1)
        ON CONFLICT(plan_id,activity_id,source_session_id,method)
        DO UPDATE SET matches_json=excluded.matches_json,intervals_json=excluded.intervals_json, revision=revision+1",
        params![
            current.plan_id, activity_id, VERSION,
            serde_json::to_string(&current.intervals).map_err(json_error)?,
            serde_json::to_string(&matches).map_err(json_error)?,
        ],
    )?;
    bump_dataset_revision(&tx, now_utc())?;
    let mut saved = saved_execution(&tx, activity_id)?.ok_or_else(stale)?;
    saved.assessments = boundaries::assess(&tx, &saved)?;
    tx.commit()?;
    Ok(saved)
}

#[tauri::command]
pub async fn workout_execution(
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
) -> std::result::Result<Option<Execution>, String> {
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut db = storage.connection()?;
        let tx = db.transaction()?;
        let mut result = review(&tx, &activity_id)?;
        if let Some(r) = result.as_mut().filter(|r| r.saved) {
            r.assessments = boundaries::assess(&tx, r)?;
        }
        tx.commit()?;
        Result::Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

fn preview(
    storage: &LibraryStorage,
    id: &str,
    expected: &str,
    ranges: &[[i64; 2]],
) -> Result<Vec<Interval>> {
    let mut db = storage.connection()?;
    let tx = db.transaction()?;
    let current = review(&tx, id)?
        .filter(|r| r.revision == expected)
        .ok_or_else(|| StorageError::new("stale_execution"))?;
    let result = boundaries::revise(&tx, &current, ranges)?;
    tx.commit()?;
    Ok(result)
}

#[tauri::command]
pub async fn preview_workout_intervals(
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
    expected_revision: String,
    ranges: Vec<[i64; 2]>,
) -> std::result::Result<Vec<Interval>, String> {
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        preview(&storage, &activity_id, &expected_revision, &ranges)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_workout_execution(
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
    expected_revision: String,
    matches: Vec<Option<usize>>,
    ranges: Option<Vec<[i64; 2]>>,
) -> std::result::Result<Execution, String> {
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        save_changes(&storage, &activity_id, &expected_revision, matches, ranges)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::{
        import::service::FitImportService,
        planner::{
            NewPlan, PlanStatus, PlanUpdate, StepRole, StepTargetKind, WorkoutBlockInput,
            WorkoutStepInput,
        },
    };

    pub fn plan(metres: f64) -> NewPlan {
        let step = |role, target_kind, target_value| WorkoutStepInput {
            role,
            target_kind,
            target_value,
            intensity_kind: None,
            intensity_low: None,
            intensity_high: None,
        };
        use StepRole::*;
        use StepTargetKind::*;
        NewPlan {
            local_date: "2026-09-18".into(),
            local_time: None,
            title: None,
            notes: None,
            sport: "running".into(),
            target_rpe: None,
            blocks: vec![
                WorkoutBlockInput {
                    repeat_count: None,
                    steps: vec![step(Warmup, Duration, 120.)],
                },
                WorkoutBlockInput {
                    repeat_count: Some(3),
                    steps: vec![step(Work, Distance, metres), step(Recovery, Duration, 50.)],
                },
                WorkoutBlockInput {
                    repeat_count: None,
                    steps: vec![step(Cooldown, Duration, 60.)],
                },
            ],
        }
    }

    pub fn linked() -> (tempfile::TempDir, LibraryStorage, String) {
        with_file(
            include_bytes!("../../tests/fixtures/synthetic-autolaps.fit"),
            400.,
        )
    }

    fn with_file(bytes: &[u8], metres: f64) -> (tempfile::TempDir, LibraryStorage, String) {
        let dir = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(dir.path(), "UTC").unwrap();
        let id = FitImportService::new(storage.clone())
            .import_bytes("work.fit", bytes)
            .unwrap()
            .activity_ids
            .remove(0);
        let created = storage
            .create_plan(&plan(metres), 0, "create-series")
            .unwrap();
        storage
            .link_plan_actual(&created.plan.id, &id, 1, 1, "link-series")
            .unwrap();
        (dir, storage, id)
    }

    #[test]
    fn phone_laps_preserve_active_time_when_distance_is_unknown() {
        let bytes = br#"{"event":"start","t":0,"version":1,"id":"review","utc":1789725600000,"sport":"running","offset":0}
{"event":"fix","t":0,"lat":0.0,"lon":0.0,"age":100,"speed":3.3,"accuracy":3}
{"event":"fix","t":5000,"lat":0.0,"lon":0.00015,"age":100,"speed":3.3,"accuracy":3}
{"event":"lap","t":5000}
{"event":"pause","t":6000}
{"event":"resume","t":16000}
{"event":"stop","t":20000}
"#;
        let (_dir, storage, id) = with_file(bytes, 400.);
        let db = storage.connection().unwrap();
        let r = review(&db, &id).unwrap().unwrap();
        assert!(r.phone_gps);
        assert_eq!(r.intervals.len(), 2);
        assert_eq!(r.intervals[0].source, "lap");
        assert!(r.intervals[0].distance_m.is_some());
        assert_eq!(r.intervals[1].distance_m, None);
        assert_eq!(r.intervals[1].pace_seconds_per_km, None);
        assert_eq!(r.intervals[1].timer_seconds, Some(5.));
        let mut matches = vec![None; r.steps.len()];
        matches[1] = Some(1);
        let saved = save(&storage, &id, &r.revision, matches).unwrap();
        assert!(saved.phone_gps);
        assert_eq!(saved.assessments[1].as_ref().unwrap().delta, None);
        let data = storage.session_metric_data(&id, None).unwrap().unwrap();
        let report = crate::metrics::report::activity_metrics(&data);
        assert!(report.average_pace.value.is_none());
        let distance = report.reconstructed_distance.unwrap();
        assert!(distance.value.is_none());
        assert_eq!(distance.coverage.unwrap().covered_seconds, 5.);
        assert_eq!(distance.coverage.unwrap().total_seconds, 10.);
    }

    #[test]
    fn device_indices_resolve_repeated_definitions_before_measuring_attainment() {
        let bytes = include_bytes!("../../tests/fixtures/synthetic-tagged.fit");
        let (_dir, storage, id) = with_file(bytes, 400.);
        let db = storage.connection().unwrap();
        // Missing the actual target never changes the reported step identity.
        db.execute("UPDATE laps SET distance_m=50 WHERE ordinal=5", [])
            .unwrap();
        let r = review(&db, &id).unwrap().unwrap();
        assert!(!r.watch_conflict);
        assert!(r.intervals.iter().all(|i| i.source == "device"));
        assert_eq!(r.intervals[5].distance_m, Some(50.));
        assert_eq!(r.assignments[5].interval, Some(5));
        assert_eq!(r.assignments[5].confidence, "device");
        let saved = save(&storage, &id, &r.revision, (0..8).map(Some).collect()).unwrap();
        assert_eq!(saved.intervals[5].source, "device");
        assert_eq!(saved.assignments[5].confidence, "confirmed");

        let (_dir, storage, id) = with_file(bytes, 800.);
        let r = review(&storage.connection().unwrap(), &id)
            .unwrap()
            .unwrap();
        assert!(r.watch_conflict);
        assert!(r.intervals.iter().all(|i| i.source == "samples"));
        assert_eq!(r.assignments[5].interval, None);
    }

    #[test]
    fn split_merge_and_move_require_explicit_confirmation_and_a_current_revision() {
        let (_dir, storage, id) = linked();
        let db = storage.connection().unwrap();
        let initial = review(&db, &id).unwrap().unwrap();
        let mut ranges: Vec<_> = initial
            .intervals
            .iter()
            .map(|i| [i.start_seconds as i64, i.end_seconds as i64])
            .collect();
        ranges.splice(1..2, [[120, 160], [160, 220]]);
        let revision = storage.dataset_revision().unwrap();
        let first = preview(&storage, &id, &initial.revision, &ranges).unwrap();
        assert_eq!(storage.dataset_revision().unwrap(), revision);
        assert!(saved_execution(&db, &id).unwrap().is_none());
        assert_eq!(first[1].distance_m, Some(160.));
        assert_eq!(first[2].distance_m, Some(240.));
        let assignments = (0..8)
            .map(|i| Some(if i >= 2 { i + 1 } else { i }))
            .collect();
        let split = save_changes(
            &storage,
            &id,
            &initial.revision,
            assignments,
            Some(ranges.clone()),
        )
        .unwrap();
        assert_eq!(split.intervals, first);
        assert_eq!(split.assessments[1].as_ref().unwrap().delta, Some(-240.));
        assert!(preview(&storage, &id, &initial.revision, &ranges).is_err());
        let reload = review(&db, &id).unwrap().unwrap();
        assert_eq!(reload.intervals[2].source, "edited");
        ranges.splice(1..3, [[120, 219]]);
        ranges[2][0] = 219;
        let assignments = (0..8).map(Some).collect();
        let merged = save_changes(
            &storage,
            &id,
            &split.revision,
            assignments,
            Some(ranges.clone()),
        )
        .unwrap();
        assert_eq!(merged.intervals[1].distance_m, Some(396.));
        assert_eq!(merged.intervals[2].distance_m, Some(104.));
        assert!(
            save_changes(
                &storage,
                &id,
                &split.revision,
                (0..8).map(Some).collect(),
                Some(ranges)
            )
            .is_err()
        );
        assert_eq!(
            saved_execution(&db, &id).unwrap().unwrap().intervals,
            merged.intervals
        );
    }

    #[test]
    fn reviews_preserve_the_linked_targets_and_reject_stale_or_invalid_corrections() {
        let (dir, storage, id) = linked();
        let original = review(&storage.connection().unwrap(), &id)
            .unwrap()
            .unwrap();
        assert!(!original.saved);
        assert!(original.snapshot_at_link);
        assert_eq!(original.snapshot_lineage, Some(vec![]));
        assert_eq!(original.assignments.len(), 8);
        let mut matches: Vec<_> = (0..8).map(Some).collect();
        for (i, a) in original.assignments.iter().enumerate() {
            assert_eq!(a.interval, Some(i));
        }
        let rev = storage.dataset_revision().unwrap();
        for invalid in [
            vec![None; 7],
            vec![Some(1); 8],
            vec![Some(9); 8],
            vec![Some(2), Some(1), None, None, None, None, None, None],
        ] {
            assert!(save(&storage, &id, &original.revision, invalid).is_err());
        }
        assert_eq!(storage.dataset_revision().unwrap(), rev);
        matches[3] = None;
        let saved = save(&storage, &id, &original.revision, matches.clone()).unwrap();
        assert!(saved.saved);
        assert_eq!(saved.assignments[3].interval, None);
        assert_eq!(saved.assignments[5].confidence, "confirmed");
        assert_eq!(storage.dataset_revision().unwrap(), rev + 1);
        assert_eq!(storage.calendar_revision().unwrap(), 2);
        assert_eq!(
            save(&storage, &id, &original.revision, matches.clone())
                .unwrap_err()
                .to_string(),
            "stale_execution"
        );
        storage
            .update_plan(
                &original.plan_id,
                &PlanUpdate {
                    plan: plan(800.),
                    status: PlanStatus::Completed,
                },
                2,
                2,
                "edit-series",
            )
            .unwrap();
        assert!(save(&storage, &id, &saved.revision, matches).is_err());
        drop(storage);
        let storage = LibraryStorage::open(dir.path(), "UTC").unwrap();
        let again = saved_execution(&storage.connection().unwrap(), &id)
            .unwrap()
            .unwrap();
        assert_eq!(again.steps[1].target_value, 400.);
        assert_eq!(again.assignments, saved.assignments);
        storage
            .unlink_plan_actual(&original.plan_id, &id, 3, 3, "unlink-series")
            .unwrap();
        assert!(
            review(&storage.connection().unwrap(), &id)
                .unwrap()
                .is_none()
        );
        storage
            .undo_planner_mutation("unlink-series", 4, "undo-series")
            .unwrap();
        assert_eq!(
            saved_execution(&storage.connection().unwrap(), &id)
                .unwrap()
                .unwrap()
                .assignments,
            saved.assignments
        );
        storage.remove_activity(&id).unwrap();
        assert!(
            saved_execution(&storage.connection().unwrap(), &id)
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn backup_restores_confirmed_intervals_and_skips() {
        let (dir, storage, id) = linked();
        let current = review(&storage.connection().unwrap(), &id)
            .unwrap()
            .unwrap();
        let mut matches: Vec<_> = (0..8).map(Some).collect();
        matches[3] = None;
        let saved = save(&storage, &id, &current.revision, matches).unwrap();
        let snapshot = dir.path().join("workout.backup");
        crate::backup::create_snapshot(&storage, &snapshot).unwrap();
        save(&storage, &id, &saved.revision, vec![None; 8]).unwrap();
        crate::backup::restore_snapshot(&storage, &snapshot).unwrap();
        let reopened = LibraryStorage::open(dir.path(), "UTC").unwrap();
        let restored = saved_execution(&reopened.connection().unwrap(), &id)
            .unwrap()
            .unwrap();
        assert_eq!(restored.assignments, saved.assignments);
        assert_eq!(restored.intervals, saved.intervals);
        assert_eq!(restored.steps, saved.steps);
    }

    #[test]
    fn undoing_an_old_unlink_recovers_a_legacy_snapshot() {
        let (dir, storage, id) = linked();
        let current = review(&storage.connection().unwrap(), &id)
            .unwrap()
            .unwrap();
        storage
            .unlink_plan_actual(&current.plan_id, &id, 2, 2, "before-upgrade")
            .unwrap();
        storage
            .connection()
            .unwrap()
            .execute_batch(
                "DROP TABLE execution_reviews; DROP TABLE execution_prescriptions;
             DELETE FROM schema_migrations WHERE version>=14; PRAGMA user_version=13;",
            )
            .unwrap();
        drop(storage);
        let reopened = LibraryStorage::open(dir.path(), "UTC").unwrap();
        reopened
            .undo_planner_mutation("before-upgrade", 3, "after-upgrade")
            .unwrap();
        let legacy = review(&reopened.connection().unwrap(), &id)
            .unwrap()
            .unwrap();
        assert!(!legacy.snapshot_at_link);
        assert_eq!(legacy.steps, current.steps);
    }

    #[test]
    fn upgrade_marks_existing_links_as_migration_time_snapshots() {
        let (dir, storage, id) = linked();
        storage
            .connection()
            .unwrap()
            .execute_batch(
                "DROP TABLE execution_reviews; DROP TABLE execution_prescriptions;
            DELETE FROM schema_migrations WHERE version>=14; PRAGMA user_version=13;",
            )
            .unwrap();
        drop(storage);
        let reopened = LibraryStorage::open(dir.path(), "UTC").unwrap();
        let legacy = review(&reopened.connection().unwrap(), &id)
            .unwrap()
            .unwrap();
        assert!(!legacy.saved);
        assert!(!legacy.snapshot_at_link);
        assert_eq!(legacy.steps[1].target_value, 400.);
    }
}
