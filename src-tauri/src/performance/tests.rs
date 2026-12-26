use super::*;
use crate::import::service::FitImportService;

fn run(storage: &LibraryStorage, bytes: &[u8]) -> SessionMetricData {
    let id = FitImportService::new(storage.clone())
        .import_bytes("run.fit", bytes)
        .unwrap()
        .activity_ids
        .remove(0);
    storage.session_metric_data(&id, None).unwrap().unwrap()
}

const STEADY: &[u8] = include_bytes!("../../tests/fixtures/synthetic-activity.fit");

#[test]
fn observed_window_links_to_its_elapsed_range_and_disappears_on_removal() {
    let dir = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(dir.path(), "UTC").unwrap();
    let data = run(&storage, STEADY);
    let date = "2024-06-30";
    storage
        .connection()
        .unwrap()
        .execute("UPDATE source_sessions SET local_date=?1", [date])
        .unwrap();
    let report = performance(&storage, date.into()).unwrap();
    assert_eq!(report.start, "2024-04-02");
    assert_eq!(
        (report.available, report.checked, report.contributing),
        (1, 1, 1)
    );
    let best = &report.points[0].efforts[0];
    assert_eq!(best.activity_id, data.session.activity_id);
    assert_eq!(
        (best.start_seconds, best.end_seconds, best.metres),
        (0., 60., 150.)
    );
    assert_eq!(best.pace_seconds_per_km, 400.);
    assert!(report.points.last().unwrap().efforts.is_empty());
    assert!(report.trials.is_empty());
    storage.remove_activity(&data.session.activity_id).unwrap();
    assert_eq!(performance(&storage, date.into()).unwrap().available, 0);
}

#[test]
fn two_best_days_are_distinct_and_a_timer_pause_excludes_a_whole_trial() {
    let dir = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(dir.path(), "UTC").unwrap();
    let mut data = run(
        &storage,
        include_bytes!("../../tests/fixtures/synthetic-intervals.fit"),
    );
    let inputs = evidence(&data).unwrap();
    assert!(inputs.whole_trial.is_none());
    let mut point = Point {
        seconds: 60,
        runs: 0,
        efforts: vec![],
    };
    for day in ["2024-06-30", "2024-06-30", "2024-06-29"] {
        data.session.local_date = day.into();
        assert!(point.observe(&data, &inputs));
    }
    assert_eq!(point.runs, 3);
    assert_eq!(point.efforts.len(), 2);
    assert_eq!(point.efforts[0].local_date, "2024-06-30");
    assert_eq!(point.efforts[1].local_date, "2024-06-29");
    assert_eq!(point.efforts[0].metres, 240.);
    assert!(point.efforts[0].start_seconds >= 120.);
}

#[test]
fn whole_trials_require_complete_recorded_distance_and_consistent_clocks() {
    let dir = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(dir.path(), "UTC").unwrap();
    let mut data = run(&storage, STEADY);
    data.timer_events.clear();
    data.laps.clear();
    data.samples.truncate(601);
    data.session.end_time_utc = data.session.start_time_utc + 600;
    data.session.elapsed_seconds = Some(600.);
    data.session.timer_seconds = Some(600.);
    data.session.distance_m = Some(1500.);
    let trial = evidence(&data).unwrap().whole_trial.unwrap();
    assert_eq!((trial.seconds, trial.metres), (600., 1500.));
    assert!(trial.assumed_timer);
    let mut stalled = data.clone();
    for sample in &mut stalled.samples[..=100] {
        sample.distance_m = Some(0.);
    }
    assert!(evidence(&stalled).is_none());
    data.session.timer_seconds = Some(500.);
    assert!(evidence(&data).is_none());
    data.session.timer_seconds = Some(600.);
    data.samples.truncate(600);
    assert!(evidence(&data).unwrap().whole_trial.is_none());
    data.samples[200].distance_m = None;
    assert!(evidence(&data).is_none());
    data.session.sport = "walking".into();
    assert!(evidence(&data).is_none());
}
