use super::*;
use crate::backup::{
    create_export_with_recovery, create_readable_export, create_snapshot, restore_snapshot,
};
use std::io::Read;

const DAY: &str = "2024-03-01";

fn measured(value: f64) -> Measurement {
    Measurement {
        value,
        quality: Quality::Accepted,
        protocol: Protocol {
            source: "Test sensor v1".into(),
            window: Window::MorningSeated,
            minutes: 5,
        },
    }
}

fn entry(value: f64) -> Entry {
    Entry {
        fatigue: Some(2),
        rmssd_ms: Some(measured(value)),
        ..Entry::default()
    }
}

#[test]
fn rejects_empty_future_invalid_and_undocumented_inputs() {
    for bad in ["2024-02-31", "2024-2-29", "2024-03-02", ""] {
        assert!(check_date(bad, DAY).is_err());
    }
    assert!(check_date("2024-02-29", DAY).is_ok());
    assert!(Entry::default().validate().is_err());
    for bad in [
        Entry {
            fatigue: Some(0),
            ..entry(15.)
        },
        Entry {
            sleep_quality: Some(6),
            ..entry(15.)
        },
        Entry {
            sleep_minutes: Some(1441),
            ..entry(15.)
        },
        Entry {
            resting_hr_bpm: Some(measured(0.)),
            ..entry(15.)
        },
        entry(f64::NAN),
        entry(-1.),
    ] {
        assert!(bad.validate().is_err());
    }
    let mut bad = entry(35.);
    bad.rmssd_ms.as_mut().unwrap().protocol.minutes = 0;
    assert!(bad.validate().is_err());
    let mut bad = entry(35.);
    bad.rmssd_ms.as_mut().unwrap().protocol.source = " ".into();
    assert!(bad.validate().is_err());
    assert!(serde_json::from_str::<Entry>(r#"{"rmssdMs":45}"#).is_err());
    assert!(serde_json::from_str::<Entry>(r#"{"fatigue":3,"notes":"text"}"#).is_err());
}

#[test]
fn comparison_rejects_source_posture_duration_and_quality_changes_per_metric() {
    let mut rows: Vec<_> = (0..14).map(|i| entry(i as f64)).collect();
    rows[0] = entry(500.);
    rows[9].rmssd_ms.as_mut().unwrap().protocol.minutes = 2;
    rows[10].rmssd_ms.as_mut().unwrap().protocol.source = "Another device".into();
    rows[11].rmssd_ms.as_mut().unwrap().protocol.window = Window::Overnight;
    rows[12].rmssd_ms.as_mut().unwrap().quality = Quality::Flagged;
    rows[13].rmssd_ms.as_mut().unwrap().quality = Quality::Unchecked;
    let inputs: Vec<_> = rows.iter().map(Some).collect();
    let data = series(Metric::RmssdMs, &inputs);
    assert_eq!(data.count, 8);
    let baseline = data.baseline.unwrap();
    assert_eq!(
        (baseline.minimum, baseline.median, baseline.maximum),
        (1., 4.5, 8.)
    );
    for point in &data.points[9..12] {
        assert!(point.as_ref().unwrap().excluded == Some(Exclusion::Protocol));
    }
    for point in &data.points[12..] {
        assert!(point.as_ref().unwrap().excluded == Some(Exclusion::Quality));
    }
    assert_eq!(series(Metric::Fatigue, &inputs).count, 13);
    assert!(series(Metric::RmssdMs, &inputs[..7]).baseline.is_none());
}

#[test]
fn previous_28_local_days_exclude_today_and_preserve_missing_rest_and_zero() {
    let root = tempfile::tempdir().unwrap();
    let db = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
    let date = DAY.parse::<NaiveDate>().unwrap();
    for offset in [1, 2, 3, 4, 5, 6, 28, 29] {
        change(
            &db,
            (date - Days::new(offset)).to_string(),
            None,
            Some(entry(offset as f64)),
        )
        .unwrap();
    }
    let current = change(
        &db,
        DAY.into(),
        None,
        Some(Entry {
            sleep_minutes: Some(0),
            rest_day: Some(true),
            ..Entry::default()
        }),
    )
    .unwrap();
    assert_eq!(current.days.len(), 29);
    assert_eq!(current.days[0].rest_day, Some(true));
    assert_eq!(current.days[1].local_date, "2024-02-29");
    assert!(current.days[1].recorded);
    assert_eq!(current.days[1].rest_day, None);
    assert!(!current.days[7].recorded);
    let metric = |which| current.series.iter().find(|s| s.metric == which).unwrap();
    let hrv = metric(Metric::RmssdMs);
    assert_eq!(hrv.count, 7);
    assert_eq!(hrv.baseline.as_ref().unwrap().median, 4.);
    assert!(hrv.points[0].is_none());
    assert_eq!(
        metric(Metric::SleepMinutes).points[0]
            .as_ref()
            .unwrap()
            .value,
        0.
    );
    let prior = review(
        &db.connection().unwrap(),
        DAY.into(),
        Some("2024-02-29".into()),
    )
    .unwrap();
    assert_eq!(prior.days[0].local_date, "2024-02-29");
    assert!(prior.days.iter().all(|d| d.rest_day.is_none()));
}

#[test]
fn edits_and_deletes_are_versioned_and_do_not_mutate_training_or_coach_inputs() {
    let root = tempfile::tempdir().unwrap();
    let db = LibraryStorage::open(root.path(), "UTC").unwrap();
    let initial = db.dataset_revision().unwrap();
    let calendar = db.calendar_revision().unwrap();
    let create = || change(&db, DAY.into(), None, Some(entry(30.)));
    let old = create().unwrap().revision;
    assert!(create().is_err());
    let updated = change(&db, DAY.into(), old.clone(), Some(entry(42.))).unwrap();
    assert!(change(&db, DAY.into(), old, None).is_err());
    assert_eq!(updated.entry.unwrap().rmssd_ms.unwrap().value, 42.);
    assert!(
        change(&db, DAY.into(), updated.revision.clone(), None)
            .unwrap()
            .entry
            .is_none()
    );
    create().unwrap();
    assert!(change(&db, DAY.into(), updated.revision, None).is_err());
    assert_eq!(db.dataset_revision().unwrap(), initial);
    assert_eq!(db.calendar_revision().unwrap(), calendar);
    assert_eq!(
        db.recent_activity_summary(DAY, DAY).unwrap().activity_count,
        0
    );
    assert!(db.list_activities().unwrap().is_empty());
}

#[test]
fn private_entries_survive_restore_but_readable_export_requires_opt_in_each_time() {
    let root = tempfile::tempdir().unwrap();
    let db = LibraryStorage::open(root.path(), "UTC").unwrap();
    let saved = change(&db, DAY.into(), None, Some(entry(44.))).unwrap();
    let backup = root.path().join("full.backup");
    create_snapshot(&db, &backup).unwrap();
    change(&db, DAY.into(), saved.revision, None).unwrap();
    restore_snapshot(&db, &backup).unwrap();
    let restored = review(&db.connection().unwrap(), DAY.into(), None).unwrap();
    assert_eq!(restored.entry.unwrap().rmssd_ms.unwrap().value, 44.);
    let all = root.path().join("with-health.zip");
    create_export_with_recovery(&db, &all).unwrap();
    let mut archive = zip::ZipArchive::new(std::fs::File::open(all).unwrap()).unwrap();
    let mut raw = String::new();
    archive
        .by_name("recovery.json")
        .unwrap()
        .read_to_string(&mut raw)
        .unwrap();
    let exported: serde_json::Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(exported[0]["entry"]["rmssdMs"]["value"], 44.);
    assert_eq!(exported[0]["localDate"], DAY);
    let usual = root.path().join("no-health.zip");
    create_readable_export(&db, &usual).unwrap();
    let mut archive = zip::ZipArchive::new(std::fs::File::open(usual).unwrap()).unwrap();
    assert!(archive.by_name("recovery.json").is_err());
    for index in 0..archive.len() {
        let mut file = archive.by_index(index).unwrap();
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("Test sensor v1"));
    }
}

#[test]
fn upgrade_from_method_seeds_preserves_settings_without_creating_observations() {
    let dir = tempfile::tempdir().unwrap();
    {
        let storage = LibraryStorage::open(dir.path(), "UTC").unwrap();
        let db = storage.connection().unwrap();
        db.execute_batch(
            "DROP TABLE recovery_entries;
             DELETE FROM schema_migrations WHERE version>=16;
             PRAGMA user_version=15;
             INSERT INTO method_load_seeds(method,effective_date,ctl,atl,created_at_utc)
             VALUES('session-rpe','2024-02-29',38,35,0);",
        )
        .unwrap();
    }
    let upgraded = LibraryStorage::open(dir.path(), "UTC").unwrap();
    assert_eq!(upgraded.load_seed("session-rpe").unwrap().unwrap().ctl, 38.);
    let db = upgraded.connection().unwrap();
    assert!(review(&db, DAY.into(), None).unwrap().entry.is_none());
}
