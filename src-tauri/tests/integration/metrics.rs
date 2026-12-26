use corre_platano_lib::{
    import::service::{FitImportService, ImportFileStatus},
    metrics::{
        daily::{DayKind, LoadSeed, METHOD_HR_RESERVE_TRIMP, METHOD_SESSION_RPE},
        load::{AthleteProfileEntry, CadenceUnit},
        report::activity_metrics,
    },
    storage::LibraryStorage,
};

use super::fixtures::session_structural_fit;

const BASELINE_FIT: &[u8] = include_bytes!("../fixtures/synthetic-activity.fit");

// 40 min × (150 − 50)/(190 − 50) × 0.64 × exp(1.92 × 5/7).
const EXPECTED_TRIMP: f64 = 72.063_572_893_482_25;

fn baseline_profile() -> AthleteProfileEntry {
    AthleteProfileEntry {
        effective_date: "2026-01-01".to_owned(),
        resting_hr_bpm: 50,
        max_hr_bpm: 190,
        zone1_max_bpm: 100,
        zone2_max_bpm: 120,
        zone3_max_bpm: 140,
        zone4_max_bpm: 160,
        cadence_unit: CadenceUnit::Strides,
    }
}

fn import_baseline(storage: &LibraryStorage) -> String {
    let importer = FitImportService::new(storage.clone());
    let result = importer
        .import_bytes("synthetic-activity.fit", BASELINE_FIT)
        .expect("import baseline");
    assert_eq!(result.status, ImportFileStatus::Imported);
    result.activity_ids[0].clone()
}

#[test]
fn recent_activity_summary_uses_an_inclusive_seven_day_range_and_keeps_sports_separate() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    super::fixtures::mixed_journal(&storage);

    let summary = storage
        .recent_activity_summary("2026-09-12", "2026-09-18")
        .expect("summarize recent activities");

    assert_eq!(summary.start_date, "2026-09-12");
    assert_eq!(summary.end_date, "2026-09-18");
    assert_eq!(summary.activity_count, 2);
    assert_eq!(summary.sports.len(), 2);
    assert_eq!(summary.sports[0].sport, "running");
    assert_eq!(summary.sports[0].activity_count, 1);
    assert_eq!(summary.sports[0].distance_m, Some(6_000.0));
    assert_eq!(summary.sports[0].duration_seconds, Some(2_400.0));
    assert_eq!(summary.sports[0].missing_distance_count, 0);
    assert_eq!(summary.sports[0].missing_duration_count, 0);
    assert_eq!(summary.sports[1].sport, "walking");
    assert_eq!(summary.sports[1].activity_count, 1);
    assert_eq!(summary.sports[1].distance_m, None);
    assert_eq!(summary.sports[1].duration_seconds, Some(1_800.0));
    assert_eq!(summary.sports[1].missing_distance_count, 1);
    assert_eq!(summary.sports[1].missing_duration_count, 0);

    let earlier = storage
        .recent_activity_summary("2026-09-01", "2026-09-07")
        .expect("summarize empty range");
    assert_eq!(earlier.activity_count, 0);
    assert!(earlier.sports.is_empty());
}

fn assert_close(actual: f64, expected: f64, tolerance: f64, label: &str) {
    assert!(
        (actual - expected).abs() <= tolerance,
        "{label}: expected {expected}, got {actual}"
    );
}

#[test]
fn profile_validation_rejects_invalid_entries() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let mut entry = baseline_profile();
    storage
        .upsert_profile_entry(&entry)
        .expect("valid profile entry");

    entry.max_hr_bpm = entry.resting_hr_bpm;
    assert!(storage.upsert_profile_entry(&entry).is_err());

    let mut inverted = baseline_profile();
    inverted.zone2_max_bpm = inverted.zone1_max_bpm;
    assert!(storage.upsert_profile_entry(&inverted).is_err());

    let mut bad_date = baseline_profile();
    bad_date.effective_date = "2026-13-01".to_owned();
    assert!(storage.upsert_profile_entry(&bad_date).is_err());
    bad_date.effective_date = "2026-02-31".to_owned();
    assert!(storage.upsert_profile_entry(&bad_date).is_err());

    let history = storage.profile_history().expect("profile history");
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].effective_date, "2026-01-01");
    assert_eq!(
        storage.profile_at("2025-12-31").expect("profile lookup"),
        None,
        "no profile effective before its date"
    );
    assert_eq!(
        storage
            .profile_at("2026-09-18")
            .expect("profile lookup")
            .map(|entry| entry.effective_date),
        Some("2026-01-01".to_owned())
    );
}

#[test]
fn baseline_metrics_match_independent_reference() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let activity_id = import_baseline(&storage);
    storage
        .upsert_profile_entry(&baseline_profile())
        .expect("save profile");

    let data = storage
        .session_metric_data(&activity_id, None)
        .expect("load session data")
        .expect("session exists");
    let report = activity_metrics(&data);

    assert_close(
        report.activity_elapsed_seconds,
        2_400.0,
        1e-12,
        "activity elapsed seconds",
    );

    // 2,401 samples bound 2,400 one-second intervals; there is no bonus second.
    let trimp = &report.trimp;
    assert_close(
        trimp.value.expect("trimp value"),
        EXPECTED_TRIMP,
        1e-3,
        "trimp",
    );
    let coverage = trimp.coverage.as_ref().expect("trimp coverage");
    assert_close(
        coverage.covered_seconds,
        2_400.0,
        0.01,
        "hr accepted seconds",
    );
    assert_close(coverage.total_seconds, 2_400.0, 1e-9, "active");
    assert_close(coverage.ratio(), 1.0, 1e-9, "hr coverage");
    assert!(
        trimp.quality_flags.is_empty(),
        "gated flags {:?}",
        trimp.quality_flags
    );
    assert!(trimp.unavailable_reason.is_none());
    assert_close(
        report.cadence.value.expect("normalized cadence"),
        80.0,
        1e-12,
        "stride cadence",
    );
    assert_eq!(report.cadence.unit, "strides/min");
    for key in ["avg_heart_rate", "max_heart_rate"] {
        let item = report
            .source_metadata
            .iter()
            .find(|item| item.key == key)
            .expect("imported FIT metadata");
        assert_eq!(item.value.as_f64(), Some(150.0));
        assert_eq!(item.unit.as_deref(), Some("bpm"));
    }
    assert_close(
        report.average_pace.value.expect("average pace"),
        400.0,
        1e-9,
        "average pace",
    );
    // Zone distribution over configured zones, never vendor bins.
    let zones = report.zone_distribution.as_ref().expect("zones");
    for (index, expected) in [0.0, 0.0, 0.0, 2_400.0, 0.0].iter().enumerate() {
        assert_close(
            zones[index].seconds,
            *expected,
            0.51,
            &format!("zone {}", index + 1),
        );
    }

    // 2.5 m/s = 150 m/min; at 150 bpm efficiency is 1 m/beat.
    let efficiency = &report.efficiency_factor;
    assert_close(
        efficiency.value.expect("efficiency value"),
        1.0,
        1e-4,
        "efficiency",
    );
    assert_close(
        efficiency
            .coverage
            .as_ref()
            .expect("efficiency coverage")
            .covered_seconds,
        2_398.0,
        0.01,
        "common seconds",
    );
    assert_close(
        efficiency
            .coverage
            .as_ref()
            .expect("efficiency coverage")
            .ratio(),
        2_398.0 / 2_400.0,
        1e-9,
        "common coverage",
    );

    // Both halves have the same speed and HR, so their efficiency is equal.
    assert_close(
        report.hr_decoupling.value.expect("decoupling"),
        0.0,
        1e-9,
        "decoupling",
    );

    // 150 beats/min × 40 min / 6 km = 1,000 beats/km.
    assert!(report.cardiac_cost.value.is_some());
    assert_close(
        report.cardiac_cost.value.unwrap(),
        1_000.0,
        1e-3,
        "cardiac cost",
    );
    assert!(report.cardiac_cost.coverage.is_some());

    // Fastest recorded lap is a recorded fact.
    assert_close(
        report
            .fastest_recorded_lap
            .value
            .expect("fastest lap value"),
        2.5,
        1e-9,
        "fastest recorded lap",
    );

    // Session RPE load without an annotation is unknown, not zero.
    assert!(report.rpe_load.value.is_none());
}

#[test]
fn synthetic_gaps_and_distance_residual_gate_derived_metrics() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let activity_id = import_baseline(&storage);
    let mut data = storage
        .session_metric_data(&activity_id, None)
        .expect("load session data")
        .expect("session exists");
    data.profile = Some(baseline_profile());

    for last in [1_200, 2_399] {
        let mut partial = data.clone();
        for sample in &mut partial.samples[last + 1..] {
            sample.heart_rate_bpm = None;
        }
        let cost = activity_metrics(&partial).cardiac_cost;
        assert_eq!(cost.value, None);
        assert_eq!(cost.coverage.unwrap().covered_seconds, last as f64);
        assert!(
            cost.quality_flags
                .contains(&corre_platano_lib::metrics::MetricQualityFlag::InsufficientCoverage)
        );
    }

    // One hundred missing starting speeds remove 100 seconds from the first
    // 1,200-second half, but leave 2,300/2,400 seconds overall (> 95%).
    for (index, sample) in data.samples.iter_mut().enumerate() {
        sample.speed_mps = (index >= 100).then_some(2.5);
    }
    let report = activity_metrics(&data);
    assert_close(
        report.efficiency_factor.value.expect("efficiency"),
        1.0,
        1e-9,
        "efficiency",
    );
    assert_close(
        report
            .efficiency_factor
            .coverage
            .as_ref()
            .expect("coverage")
            .covered_seconds,
        2_300.0,
        1e-9,
        "common coverage seconds",
    );
    assert!(report.hr_decoupling.value.is_none());
    assert!(
        report
            .hr_decoupling
            .unavailable_reason
            .as_deref()
            .unwrap_or_default()
            .contains("95% common speed/HR coverage gate")
    );

    // Identical GPS positions contribute zero distance; five missing GPS
    // points force six 1-second intervals to use 2 m/s speed instead.
    for (index, sample) in data.samples.iter_mut().enumerate() {
        sample.distance_m = None;
        sample.position_lat_semicircles =
            (!(1_000..=1_004).contains(&index)).then_some(500_000_000);
        sample.position_long_semicircles =
            (!(1_000..=1_004).contains(&index)).then_some(-100_000_000);
        sample.speed_mps = Some(2.0);
    }
    let report = activity_metrics(&data);
    assert_close(
        report
            .reconstructed_distance
            .as_ref()
            .expect("GPS reconstruction")
            .value
            .expect("distance"),
        12.0,
        1e-9,
        "GPS with speed fallback",
    );

    // Force speed-only reconstruction: 2 m/s × 2,400 s = 4,800 m,
    // 20% below the independently recorded 6,000 m (and each 1 km lap).
    for sample in &mut data.samples {
        sample.position_lat_semicircles = None;
        sample.position_long_semicircles = None;
    }
    let report = activity_metrics(&data);
    let reconstructed = report
        .reconstructed_distance
        .as_ref()
        .expect("reconstructed distance");
    assert_close(
        reconstructed.value.expect("reconstructed value"),
        4_800.0,
        1e-9,
        "reconstructed distance",
    );
    assert!(
        reconstructed
            .unavailable_reason
            .as_deref()
            .unwrap_or_default()
            .contains("residual session -20.0%")
    );
    assert!(report.grade.value.is_none());
    assert!(report.gap_pace.value.is_none());
    assert!(
        report
            .duration_efforts
            .iter()
            .all(|effort| effort.value.is_none())
    );
    assert_close(
        report.cardiac_cost.value.expect("cardiac cost"),
        1_000.0,
        1e-9,
        "recorded distance cardiac cost",
    );
}

#[test]
fn synthetic_vendor_metadata_stays_attributed_and_does_not_change_zones() {
    use corre_platano_lib::metrics::report::source_metadata_from_fields;

    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let activity_id = import_baseline(&storage);
    let mut data = storage
        .session_metric_data(&activity_id, None)
        .expect("load session data")
        .expect("session exists");
    data.profile = Some(baseline_profile());
    let fields = r#"{"fields":[
        {"name":"total_training_effect","value":3.5,"units":""},
        {"name":"time_in_hr_zone","value":[1,2,3,4,5],"units":"s"},
        {"name":"total_calories","value":400,"units":"kcal"},
        {"name":"total_ascent","value":0,"units":"m"},
        {"name":"total_descent","value":0,"units":"m"},
        {"name":"min_heart_rate","value":150,"units":"bpm"},
        {"name":"avg_heart_rate","value":150,"units":"bpm"},
        {"name":"max_heart_rate","value":150,"units":"bpm"},
        {"name":"enhanced_avg_speed","value":2.5,"units":"m/s"},
        {"name":"enhanced_max_speed","value":2.5,"units":"m/s"},
        {"name":"enhanced_min_altitude","value":100,"units":"m"},
        {"name":"enhanced_avg_altitude","value":100,"units":"m"},
        {"name":"enhanced_max_altitude","value":100,"units":"m"},
        {"name":"total_strides","value":3200,"units":"strides"}
    ]}"#;
    data.source_metadata = source_metadata_from_fields(fields, &data.session, "synthetic-parser");
    let report = activity_metrics(&data);
    for (key, expected, unit) in [
        ("total_training_effect", 3.5, None),
        ("total_calories", 400.0, Some("kcal")),
        ("total_ascent", 0.0, Some("m")),
        ("total_descent", 0.0, Some("m")),
        ("min_heart_rate", 150.0, Some("bpm")),
        ("avg_heart_rate", 150.0, Some("bpm")),
        ("max_heart_rate", 150.0, Some("bpm")),
        ("enhanced_avg_speed", 2.5, Some("m/s")),
        ("enhanced_max_speed", 2.5, Some("m/s")),
        ("enhanced_min_altitude", 100.0, Some("m")),
        ("enhanced_avg_altitude", 100.0, Some("m")),
        ("enhanced_max_altitude", 100.0, Some("m")),
        ("total_strides", 3_200.0, Some("strides")),
    ] {
        let item = report
            .source_metadata
            .iter()
            .find(|item| item.key == key)
            .expect("source metadata");
        assert_eq!(item.value.as_f64(), Some(expected), "{key}");
        assert_eq!(item.unit.as_deref(), unit);
        assert_eq!(
            item.origin,
            corre_platano_lib::metrics::MetricOrigin::Recorded
        );
    }
    let vendor_zones = report
        .source_metadata
        .iter()
        .find(|item| item.key == "time_in_hr_zone")
        .expect("vendor zones");
    assert_eq!(vendor_zones.unit.as_deref(), Some("s"));
    assert_eq!(vendor_zones.value, serde_json::json!([1, 2, 3, 4, 5]));
    let zones = report.zone_distribution.expect("local zones");
    assert_eq!(
        zones.iter().map(|zone| zone.seconds).collect::<Vec<_>>(),
        vec![0.0, 0.0, 0.0, 2_400.0, 0.0]
    );
    assert_close(
        report.trimp.value.expect("trimp"),
        EXPECTED_TRIMP,
        1e-6,
        "local trimp",
    );
}

#[test]
fn eligible_derived_metrics_match_independent_reference() {
    let samples = (0..=1_800)
        .map(|timestamp| corre_platano_lib::metrics::MetricSample {
            timestamp_utc: timestamp,
            heart_rate_bpm: Some(120),
            speed_mps: Some(3.0),
            raw_cadence: Some(80.0),
            step_length_mm: Some(if timestamp == 900 { 1_300.0 } else { 1_200.0 }),
            altitude_m: Some(timestamp as f64 * 0.01),
            position_lat_semicircles: None,
            position_long_semicircles: None,
            distance_m: Some(timestamp as f64 * 3.0),
        })
        .collect();
    let data = corre_platano_lib::metrics::report::SessionMetricData {
        session: corre_platano_lib::metrics::MetricSession {
            source_session_id: "eligible-session".to_owned(),
            activity_id: "eligible-activity".to_owned(),
            local_date: "2026-09-12".to_owned(),
            sport: "running".to_owned(),
            start_time_utc: 0,
            end_time_utc: 1_800,
            distance_m: Some(5_400.0),
            timer_seconds: Some(1_800.0),
            elapsed_seconds: Some(1_800.0),
            session_rpe: Some(5),
            raw_avg_cadence: Some(80.0),
            raw_avg_step_length_mm: Some(1_200.0),
            lap_distances_m: vec![Some(5_400.0)],
        },
        samples,
        // No timer events: matching elapsed/timer/session totals permit the
        // documented assumed-unpaused fallback, which must remain usable but
        // visibly flagged.
        timer_events: Vec::new(),
        laps: vec![corre_platano_lib::metrics::LapRecord {
            ordinal: 0,
            start_time_utc: Some(0),
            end_time_utc: Some(1_800),
            distance_m: Some(5_400.0),
            timer_seconds: Some(1_800.0),
            avg_speed_mps: Some(3.0),
        }],
        profile: Some(baseline_profile()),
        source_metadata: Vec::new(),
    };
    let report = activity_metrics(&data);

    // Independent hand-computed references for a constant 3 m/s, 120 bpm,
    // 1,800-second session with 5,400 m recorded distance and 18 m ascent.
    assert_close(
        report.cadence.value.expect("normalized cadence"),
        80.0,
        1e-12,
        "eligible cadence",
    );
    assert_eq!(report.cadence.unit, "strides/min");
    assert_close(
        report.efficiency_factor.value.expect("efficiency"),
        1.5,
        1e-12,
        "eligible efficiency",
    );
    assert!(
        report
            .efficiency_factor
            .quality_flags
            .contains(&corre_platano_lib::metrics::MetricQualityFlag::AssumedUnpausedTimeline)
    );
    assert!(
        report
            .cardiac_cost
            .quality_flags
            .contains(&corre_platano_lib::metrics::MetricQualityFlag::AssumedUnpausedTimeline)
    );
    assert_close(
        report.hr_decoupling.value.expect("decoupling"),
        0.0,
        1e-12,
        "eligible decoupling",
    );
    assert_close(
        report.cardiac_cost.value.expect("cardiac cost"),
        666.666_666_666_666_6,
        1e-9,
        "eligible cardiac cost",
    );
    assert_close(
        report.grade.value.expect("grade"),
        1.0 / 3.0,
        1e-12,
        "eligible grade",
    );
    assert_close(
        report.gap_pace.value.expect("GAP"),
        327.375_746_135_766_63,
        1e-9,
        "eligible GAP",
    );
    assert!(report.reconstructed_distance.is_none());
    assert_eq!(report.duration_efforts.len(), 4);
    for effort in &report.duration_efforts {
        assert_close(
            effort.value.expect("duration effort"),
            3.0,
            1e-12,
            "eligible duration effort",
        );
        assert!(
            effort
                .quality_flags
                .contains(&corre_platano_lib::metrics::MetricQualityFlag::AssumedUnpausedTimeline,)
        );
    }
    assert_close(
        report.fastest_recorded_lap.value.expect("recorded lap"),
        3.0,
        1e-12,
        "eligible recorded lap",
    );

    // The session-recorded mean is separate from the full-source maximum,
    // even when the chart projection is downsampled.
    let chart = corre_platano_lib::metrics::chart::build_chart_data(
        &data.session,
        &data.samples,
        &data.timer_events,
        &data.laps,
        data.profile.as_ref(),
        100,
    );
    let stride = chart
        .summaries
        .iter()
        .find(|summary| {
            summary.channel == corre_platano_lib::metrics::chart::ChartChannel::StrideLength
        })
        .expect("recorded stride-length summary");
    assert_close(stride.mean, 120.0, 1e-12, "recorded mean stride length");
    assert_close(stride.maximum, 130.0, 1e-12, "recorded max stride length");
    assert_eq!(stride.source_sample_count, 1_801);
}

#[test]
fn activity_chart_projection_is_bounded_without_changing_source_counts() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let activity_id = import_baseline(&storage);

    let chart = storage
        .activity_chart_data(&activity_id, 100)
        .expect("load chart data")
        .expect("activity exists");

    assert_eq!(chart.source_sample_count, 2_401);
    assert_eq!(chart.display_sample_count, 100);
    assert!(chart.downsampled);
    assert_eq!(
        chart.points.first().map(|point| point.elapsed_seconds),
        Some(0.0)
    );
    assert_eq!(
        chart.points.last().map(|point| point.elapsed_seconds),
        Some(2_400.0)
    );
    assert_eq!(chart.laps.len(), 6);
    assert_eq!(chart.pace_basis, "recorded_speed");
    for (channel, expected, count) in [
        (
            corre_platano_lib::metrics::chart::ChartChannel::Pace,
            400.0,
            2_400,
        ),
        (
            corre_platano_lib::metrics::chart::ChartChannel::HeartRate,
            150.0,
            2_401,
        ),
        (
            corre_platano_lib::metrics::chart::ChartChannel::Elevation,
            100.0,
            2_401,
        ),
        (
            corre_platano_lib::metrics::chart::ChartChannel::Cadence,
            80.0,
            2_401,
        ),
        (
            corre_platano_lib::metrics::chart::ChartChannel::StrideLength,
            93.75,
            2_401,
        ),
    ] {
        let summary = chart
            .summaries
            .iter()
            .find(|summary| summary.channel == channel)
            .expect("recorded channel summary");
        assert_eq!(summary.source_sample_count, count);
        assert_close(summary.mean, expected, 1e-9, "channel mean");
        assert_close(summary.minimum, expected, 1e-9, "channel minimum");
        assert_close(summary.maximum, expected, 1e-9, "channel maximum");
    }
}

#[test]
fn trimp_without_profile_is_explicitly_unavailable() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let activity_id = import_baseline(&storage);

    let data = storage
        .session_metric_data(&activity_id, None)
        .expect("load session data")
        .expect("session exists");
    let report = activity_metrics(&data);
    assert!(report.trimp.value.is_none());
    assert_eq!(
        report
            .trimp
            .unavailable_reason
            .as_deref()
            .unwrap_or_default(),
        "no effective athlete profile with resting and max HR"
    );
    assert!(report.zone_distribution.is_none());
}

#[test]
fn daily_series_rebuilds_after_annotation_edit() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    let activity_id = import_baseline(&storage);
    storage
        .upsert_profile_entry(&baseline_profile())
        .expect("save profile");

    // First read: TRIMP day full; RPE day partial (known session, no RPE).
    let trimp_series = storage
        .daily_series(METHOD_HR_RESERVE_TRIMP, None, false)
        .expect("trimp series");
    let rpe_series = storage
        .daily_series(METHOD_SESSION_RPE, None, false)
        .expect("rpe series");
    let trimp_day = trimp_series
        .rows
        .iter()
        .find(|row| row.local_date == "2026-09-18")
        .expect("trimp day");
    assert_eq!(trimp_day.day_kind, DayKind::Full);
    assert_close(trimp_day.load, EXPECTED_TRIMP, 1e-6, "trimp day load");
    let rpe_day = rpe_series
        .rows
        .iter()
        .find(|row| row.local_date == "2026-09-18")
        .expect("rpe day");
    assert_eq!(rpe_day.day_kind, DayKind::KnownPartial);
    assert_close(rpe_day.load, 0.0, 1e-12, "no rpe load");

    // Annotate RPE 7: the annotation bump forces a deterministic rebuild of
    // the RPE series only; the TRIMP series stays byte-identical.
    let detail_row_revision = storage
        .list_activities()
        .expect("list activities")
        .into_iter()
        .find(|activity| activity.id == activity_id)
        .expect("activity")
        .row_revision;
    storage
        .update_activity_annotations(&activity_id, detail_row_revision, None, Some(7))
        .expect("annotate rpe");

    let rebuilt_rpe = storage
        .daily_series(METHOD_SESSION_RPE, None, false)
        .expect("rpe series");
    let rebuilt_day = rebuilt_rpe
        .rows
        .iter()
        .find(|row| row.local_date == "2026-09-18")
        .expect("rpe day");
    assert_eq!(rebuilt_day.day_kind, DayKind::Full);
    // 7 × 40 timer minutes.
    assert_close(rebuilt_day.load, 280.0, 1e-9, "rpe day load");
    assert!(
        rebuilt_rpe
            .quality_flags()
            .contains(&corre_platano_lib::metrics::MetricQualityFlag::SeededFromZero)
    );

    let trimp_again = storage
        .daily_series(METHOD_HR_RESERVE_TRIMP, None, false)
        .expect("trimp series");
    assert_eq!(trimp_again.rows, trimp_series.rows);
}

#[test]
fn reverse_import_order_and_seed_produce_identical_series() {
    let build = |reverse: bool| -> Vec<corre_platano_lib::metrics::daily::DailyLoadRow> {
        let directory = tempfile::tempdir().expect("create test directory");
        let storage =
            LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
        // Two single-session structural FITs on different local dates.
        let early = session_structural_fit(&[(1_699_900_000, 1_699_900_100, 1)]);
        let late = session_structural_fit(&[(1_700_000_000, 1_700_000_100, 1)]);
        let order: Vec<(&str, Vec<u8>)> = if reverse {
            vec![("late.fit", late), ("early.fit", early)]
        } else {
            vec![("early.fit", early), ("late.fit", late)]
        };
        let importer = FitImportService::new(storage.clone());
        let mut ids = Vec::new();
        for (name, bytes) in &order {
            let result = importer
                .import_bytes(name, bytes)
                .expect("import structural fit");
            ids.push(result.activity_ids[0].clone());
        }
        drop(importer);
        for (index, id) in ids.iter().enumerate() {
            let revision = storage
                .list_activities()
                .expect("list activities")
                .into_iter()
                .find(|activity| &activity.id == id)
                .expect("activity")
                .row_revision;
            storage
                .update_activity_annotations(id, revision, None, Some((index as i64) + 4))
                .expect("annotate rpe");
        }
        let series = storage
            .daily_series(METHOD_SESSION_RPE, None, false)
            .expect("series");
        series.rows
    };

    let forward = build(false);
    let reverse = build(true);
    assert_eq!(forward, reverse, "import order must not change history");
    assert!(forward.len() >= 2);
}

#[test]
fn profile_change_invalidates_and_rebuilds_the_series() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    import_baseline(&storage);
    storage
        .upsert_profile_entry(&baseline_profile())
        .expect("save profile");
    let first = storage
        .daily_series(METHOD_HR_RESERVE_TRIMP, None, false)
        .expect("first series");
    let first_load = first
        .rows
        .iter()
        .find(|row| row.local_date == "2026-09-18")
        .expect("day")
        .load;
    assert!(first_load > 0.0);

    // A later-dated profile entry with a different HR range changes the load.
    let mut revised = baseline_profile();
    revised.effective_date = "2026-09-01".to_owned();
    revised.resting_hr_bpm = 60;
    revised.max_hr_bpm = 195;
    revised.zone1_max_bpm = 105;
    revised.zone2_max_bpm = 125;
    revised.zone3_max_bpm = 145;
    revised.zone4_max_bpm = 165;
    storage
        .upsert_profile_entry(&revised)
        .expect("save revised profile");
    let second = storage
        .daily_series(METHOD_HR_RESERVE_TRIMP, None, false)
        .expect("second series");
    let second_load = second
        .rows
        .iter()
        .find(|row| row.local_date == "2026-09-18")
        .expect("day")
        .load;
    assert!(
        (second_load - first_load).abs() > 1.0,
        "profile change must rebuild the load: {first_load} vs {second_load}"
    );
}

#[test]
fn owner_seed_replaces_the_zero_estimate() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open storage");
    import_baseline(&storage);
    storage
        .upsert_profile_entry(&baseline_profile())
        .expect("save profile");
    storage
        .upsert_load_seed(&LoadSeed {
            method: METHOD_HR_RESERVE_TRIMP.into(),
            effective_date: "2026-01-01".to_owned(),
            ctl: 40.0,
            atl: 15.0,
        })
        .expect("save seed");

    let series = storage
        .daily_series(
            METHOD_HR_RESERVE_TRIMP,
            storage
                .load_seed(METHOD_HR_RESERVE_TRIMP)
                .expect("seed")
                .as_ref(),
            false,
        )
        .expect("series");
    assert!(!series.seeded_from_zero);
    let day = series
        .rows
        .iter()
        .find(|row| row.local_date == "2026-09-18")
        .expect("day");
    // The day's TSB still reads the state before the day's load, built up
    // from the seed through the empty days that precede it.
    assert!(day.ctl > 0.0);
}

#[test]
fn old_untyped_seeds_are_visible_but_never_applied_to_either_method() {
    let dir = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(dir.path(), "UTC").unwrap();
    let db = rusqlite::Connection::open(storage.database_path()).unwrap();
    db.execute_batch("DROP TABLE recovery_entries; DROP TABLE method_load_seeds; DELETE FROM schema_migrations WHERE version>=15;
        PRAGMA user_version=14; INSERT INTO load_seeds(effective_date,ctl,atl,created_at_utc) VALUES('2026-01-01',42,17,0);").unwrap();
    drop(db);
    drop(storage);
    let storage = LibraryStorage::open(dir.path(), "UTC").unwrap();
    let old = storage.load_seed("unassigned").unwrap().unwrap();
    for method in [METHOD_HR_RESERVE_TRIMP, METHOD_SESSION_RPE] {
        assert!(storage.load_seed(method).unwrap().is_none());
        assert!(
            storage
                .daily_series(method, Some(&old), false)
                .unwrap()
                .seeded_from_zero
        );
        storage
            .upsert_load_seed(&LoadSeed {
                method: method.into(),
                ..old.clone()
            })
            .unwrap();
    }
    let trimp = storage.load_seed(METHOD_HR_RESERVE_TRIMP).unwrap().unwrap();
    assert!(
        storage
            .daily_series(METHOD_SESSION_RPE, Some(&trimp), false)
            .unwrap()
            .seeded_from_zero
    );
    storage.clear_load_seed(METHOD_HR_RESERVE_TRIMP).unwrap();
    assert!(storage.load_seed(METHOD_SESSION_RPE).unwrap().is_some());
    assert!(
        storage
            .load_seed(METHOD_HR_RESERVE_TRIMP)
            .unwrap()
            .is_none()
    );
    assert_eq!(storage.load_seed("unassigned").unwrap(), Some(old));
}
