//! Activity metrics report: assembles every calculator over one session.

use super::MetricIssue;
use serde::{Deserialize, Serialize};

use super::daily::{DailyLoadInput, LoadSeed};
use super::distance::{self, LapBounds};
use super::efficiency::{self, Segment};
use super::load::{self, AthleteProfileEntry};
use super::timeline::build_timeline;
use super::{
    LapRecord, MetricProvenance, MetricQualityFlag, MetricResult, MetricSample, MetricSession,
    MetricTimerEvent, RECORDED_PACE_METHOD, RECORDED_PACE_VERSION, input_ref,
};

/// Duration efforts exposed by the report (seconds).
pub const DURATION_EFFORTS_SECONDS: [f64; 4] = [60.0, 300.0, 600.0, 1800.0];

#[derive(Clone, Debug)]
pub struct SessionMetricData {
    pub session: MetricSession,
    pub samples: Vec<MetricSample>,
    pub timer_events: Vec<MetricTimerEvent>,
    pub laps: Vec<LapRecord>,
    pub profile: Option<AthleteProfileEntry>,
    pub source_metadata: Vec<SourceMetadata>,
}

const PHONE_GPS: &str = "phone-gps";

impl SessionMetricData {
    pub(crate) fn phone_gps(&self) -> Option<&SourceMetadata> {
        self.source_metadata
            .iter()
            .find(|field| field.provenance.method == PHONE_GPS)
    }

    fn speed_metric(&self, mut metric: MetricResult) -> MetricResult {
        if let Some(gps) = self.phone_gps() {
            metric.origin = super::MetricOrigin::Estimated;
            metric
                .provenance
                .inputs
                .push(input_ref("source", &gps.provenance.method_version));
            if metric.value.is_some()
                && !metric
                    .quality_flags
                    .contains(&MetricQualityFlag::ReconstructedInputs)
            {
                metric
                    .quality_flags
                    .push(MetricQualityFlag::ReconstructedInputs);
            }
        }
        metric
    }
}

// Use the estimate already gated during phone replay. Running a second
// reconstruction against the very same fixes would validate them against
// themselves, and could fill distance deliberately withheld at import.
fn phone_distance(session: &MetricSession, gps: &SourceMetadata) -> MetricResult {
    let builder = super::MetricResultBuilder::new(
        "reconstructed_distance",
        "Phone GPS distance",
        "m",
        super::MetricOrigin::Estimated,
        gps.provenance.clone(),
    );
    let coverage = gps.value.as_f64().zip(session.timer_seconds).and_then(
        |(covered_seconds, total_seconds)| {
            (total_seconds > 0. && (0.0..=total_seconds).contains(&covered_seconds)).then_some(
                super::MetricCoverage {
                    covered_seconds,
                    total_seconds,
                },
            )
        },
    );
    if let Some(metres) = session.distance_m.filter(|m| m.is_finite() && *m > 0.) {
        return builder.value(
            metres,
            coverage,
            vec![MetricQualityFlag::ReconstructedInputs],
        );
    }
    let mut missing = builder.unavailable(MetricIssue::NoReconstruction);
    missing.coverage = coverage;
    if coverage.is_some_and(|c| c.ratio() < 0.95) {
        missing
            .quality_flags
            .push(MetricQualityFlag::InsufficientCoverage);
    }
    missing
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ZoneBucket {
    pub zone: usize,
    pub seconds: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceMetadata {
    pub key: String,
    pub label: String,
    pub value: serde_json::Value,
    pub unit: Option<String>,
    pub origin: super::MetricOrigin,
    pub provenance: MetricProvenance,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityMetricsReport {
    pub activity_id: String,
    /// Full elapsed session duration, including pauses and unclassified gaps.
    pub activity_elapsed_seconds: f64,
    pub profile_effective_date: Option<String>,
    /// Configured-zone distribution (seconds per zone 1–5). `None` without an
    /// effective profile; vendor bins remain separate source metadata.
    pub zone_distribution: Option<Vec<ZoneBucket>>,
    pub average_pace: MetricResult,
    pub cadence_unit: Option<String>,
    pub source_metadata: Vec<SourceMetadata>,
    pub trimp: MetricResult,
    pub rpe_load: MetricResult,
    pub cadence: MetricResult,
    pub efficiency_factor: MetricResult,
    pub cardiac_cost: MetricResult,
    pub hr_decoupling: MetricResult,
    pub fastest_recorded_lap: MetricResult,
    /// Present when the session lacks recorded distance.
    pub reconstructed_distance: Option<MetricResult>,
    pub grade: MetricResult,
    pub gap_pace: MetricResult,
    pub duration_efforts: Vec<MetricResult>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySegmentMetricsReport {
    pub activity_id: String,
    pub start_elapsed_seconds: f64,
    pub end_elapsed_seconds: f64,
    pub efficiency_factor: MetricResult,
    pub hr_decoupling: MetricResult,
}

/// Convert chart-relative seconds into safe whole-second source timestamps.
pub fn segment_from_elapsed(
    session: &MetricSession,
    start_elapsed_seconds: f64,
    end_elapsed_seconds: f64,
) -> Result<Segment, String> {
    let duration_seconds = (session.end_time_utc - session.start_time_utc).max(0) as f64;
    if !start_elapsed_seconds.is_finite() || !end_elapsed_seconds.is_finite() {
        return Err("segment bounds must be finite".to_owned());
    }
    if start_elapsed_seconds < 0.0
        || end_elapsed_seconds <= start_elapsed_seconds
        || end_elapsed_seconds > duration_seconds
    {
        return Err(format!(
            "segment must lie within 0–{duration_seconds:.0} seconds and have positive duration"
        ));
    }
    let start_timestamp = session.start_time_utc + start_elapsed_seconds.round() as i64;
    let end_timestamp = session.start_time_utc + end_elapsed_seconds.round() as i64;
    if end_timestamp <= start_timestamp
        || start_timestamp < session.start_time_utc
        || end_timestamp > session.end_time_utc
    {
        return Err("segment bounds resolve to an empty source interval".to_owned());
    }
    Ok(Segment {
        start_timestamp,
        end_timestamp,
    })
}

/// Recorded-distance average pace uses only the source distance and timer.
/// It is separate from speed-derived chart pace and unavailable when either
/// source input is missing or non-positive.
pub fn recorded_average_pace(session: &MetricSession) -> MetricResult {
    let builder = super::MetricResultBuilder::new(
        "average_pace",
        "Average pace",
        "s/km",
        super::MetricOrigin::Calculated,
        MetricProvenance::new(
            RECORDED_PACE_METHOD,
            RECORDED_PACE_VERSION,
            vec![
                input_ref("activity", &session.activity_id),
                input_ref("session", &session.source_session_id),
            ],
        ),
    );
    let Some(distance_m) = session
        .distance_m
        .filter(|distance| distance.is_finite() && *distance > 0.0)
    else {
        return builder.unavailable(MetricIssue::PaceDistance);
    };
    let Some(timer_seconds) = session
        .timer_seconds
        .filter(|seconds| seconds.is_finite() && *seconds > 0.0)
    else {
        return builder.unavailable(MetricIssue::PaceTime);
    };
    builder.value(timer_seconds / (distance_m / 1_000.0), None, Vec::new())
}

/// Compute metrics for an owner-selected segment using the complete retained
/// sample set. The caller validates that the segment lies within the session.
pub fn segment_metrics(data: &SessionMetricData, segment: Segment) -> ActivitySegmentMetricsReport {
    let timeline = build_timeline(
        &data.samples,
        &data.timer_events,
        data.session.start_time_utc,
        data.session.end_time_utc,
        data.session.timer_seconds,
        data.session.elapsed_seconds,
    );
    ActivitySegmentMetricsReport {
        activity_id: data.session.activity_id.clone(),
        start_elapsed_seconds: (segment.start_timestamp - data.session.start_time_utc) as f64,
        end_elapsed_seconds: (segment.end_timestamp - data.session.start_time_utc) as f64,
        efficiency_factor: data.speed_metric(efficiency::efficiency_factor(
            &data.session,
            &timeline,
            Some(segment),
        )),
        hr_decoupling: data.speed_metric(efficiency::decoupling(
            &data.session,
            &timeline,
            Some(segment),
        )),
    }
}

/// Extract known vendor fields from FIT, or the coverage of phone GPS fixes.
/// These values remain source-attributed and are never fed into local zones,
/// TRIMP or the normalized cadence result.
pub fn source_metadata_from_fields(
    raw_fields_json: &str,
    session: &MetricSession,
    parser_version: &str,
) -> Vec<SourceMetadata> {
    // Classify from the selected source parser even if its coverage metadata
    // is absent. A similarly named field in an unrelated file has no effect.
    if parser_version.starts_with("phone-recording/") {
        let covered = serde_json::from_str::<serde_json::Value>(raw_fields_json)
            .ok()
            .and_then(|v| v.get("gpsCoveredSeconds")?.as_u64());
        return vec![SourceMetadata {
            key: "gps_covered_seconds".into(),
            label: "Phone GPS coverage".into(),
            value: serde_json::json!(covered),
            unit: Some("s".into()),
            origin: super::MetricOrigin::Calculated,
            provenance: MetricProvenance::new(
                PHONE_GPS,
                parser_version,
                vec![
                    input_ref("activity", &session.activity_id),
                    input_ref("session", &session.source_session_id),
                ],
            ),
        }];
    }
    const KNOWN_FIELDS: [(&str, &str); 19] = [
        ("total_calories", "FIT total calories"),
        ("total_ascent", "FIT total ascent"),
        ("total_descent", "FIT total descent"),
        ("min_heart_rate", "FIT minimum heart rate"),
        ("avg_heart_rate", "FIT average heart rate"),
        ("max_heart_rate", "FIT maximum heart rate"),
        ("enhanced_avg_speed", "FIT average speed"),
        ("enhanced_max_speed", "FIT maximum speed"),
        ("enhanced_min_altitude", "FIT minimum altitude"),
        ("enhanced_avg_altitude", "FIT average altitude"),
        ("enhanced_max_altitude", "FIT maximum altitude"),
        ("total_strides", "FIT-reported total strides"),
        ("avg_running_cadence", "FIT average running cadence"),
        ("max_running_cadence", "FIT maximum running cadence"),
        ("avg_step_length", "FIT average step length"),
        ("time_in_hr_zone", "Vendor HR zone time"),
        ("total_training_effect", "Vendor aerobic Training Effect"),
        (
            "total_anaerobic_training_effect",
            "Vendor anaerobic Training Effect",
        ),
        ("training_load_peak", "Vendor training load peak"),
    ];
    let Ok(document) = serde_json::from_str::<serde_json::Value>(raw_fields_json) else {
        return Vec::new();
    };
    let Some(fields) = document.get("fields").and_then(serde_json::Value::as_array) else {
        return Vec::new();
    };
    KNOWN_FIELDS
        .iter()
        .filter_map(|(key, label)| {
            let field = fields.iter().find(|field| {
                field.get("name").and_then(serde_json::Value::as_str) == Some(*key)
            })?;
            let value = field.get("value")?;
            let supported = value.is_number()
                || value
                    .as_array()
                    .is_some_and(|items| items.iter().all(serde_json::Value::is_number));
            if !supported {
                return None;
            }
            let unit = field
                .get("units")
                .and_then(serde_json::Value::as_str)
                .filter(|unit| !unit.is_empty())
                .map(str::to_owned);
            Some(SourceMetadata {
                key: (*key).to_owned(),
                label: (*label).to_owned(),
                value: value.clone(),
                unit,
                origin: super::MetricOrigin::Recorded,
                provenance: MetricProvenance::new(
                    "fit-source-metadata",
                    parser_version,
                    vec![
                        input_ref("activity", &session.activity_id),
                        input_ref("session", &session.source_session_id),
                        input_ref("field", key),
                    ],
                ),
            })
        })
        .collect()
}

/// Compute the full deterministic report for one session.
pub fn activity_metrics(data: &SessionMetricData) -> ActivityMetricsReport {
    let session = &data.session;
    let timeline = build_timeline(
        &data.samples,
        &data.timer_events,
        session.start_time_utc,
        session.end_time_utc,
        session.timer_seconds,
        session.elapsed_seconds,
    );
    let profile = data.profile.as_ref();

    let lap_bounds: Vec<LapBounds> = data
        .laps
        .iter()
        .filter_map(|lap| {
            Some(LapBounds {
                ordinal: lap.ordinal,
                start_timestamp: lap.start_time_utc?,
                end_timestamp: lap.end_time_utc?,
                distance_m: lap.distance_m,
            })
        })
        .collect();

    let trimp = load::hr_reserve_trimp(session, &timeline, profile);
    let rpe_load = load::session_rpe_load(session);

    let zone_distribution = profile.map(|profile| {
        load::zone_distribution(&timeline, profile)
            .iter()
            .enumerate()
            .map(|(index, seconds)| ZoneBucket {
                zone: index + 1,
                seconds: *seconds,
            })
            .collect()
    });

    // Distance identity: recorded source distance when present, otherwise an
    // eligible reconstruction (approximate or per decision D4). Keep the full
    // pipeline for recorded-distance efforts, while exposing a separate
    // approximate-distance result only when reconstruction contributed.
    let phone = data.phone_gps();
    let distance_pipeline = phone
        .is_none()
        .then(|| distance::reconstruct_distance(session, &timeline, &data.samples, &lap_bounds));
    let reconstruction = distance_pipeline.as_ref().filter(|d| !d.recorded_samples);
    let eligible_distance = distance_pipeline
        .as_ref()
        .filter(|d| d.eligible_for_records);
    let identified_distance_reconstructed =
        session.distance_m.is_none() && eligible_distance.is_some();
    let identified_distance_m = session
        .distance_m
        .or_else(|| eligible_distance.map(|result| result.total_m));

    let mut cardiac_cost = efficiency::cardiac_cost(session, &timeline, identified_distance_m);
    if identified_distance_reconstructed && cardiac_cost.value.is_some() {
        cardiac_cost
            .quality_flags
            .push(MetricQualityFlag::ReconstructedInputs);
    }

    let reconstructed_distance_metric = phone
        .map(|gps| phone_distance(session, gps))
        .or_else(|| reconstruction.map(|result| distance::distance_result_metric(session, result)));
    let mut average_pace = data.speed_metric(recorded_average_pace(session));
    if let Some(gps) = phone {
        average_pace.provenance.method = "phone-gps-average-pace".into();
        average_pace
            .provenance
            .method_version
            .clone_from(&gps.provenance.method_version);
        average_pace.coverage = reconstructed_distance_metric
            .as_ref()
            .and_then(|m| m.coverage);
    }
    let grade = distance::grade_metric(session, eligible_distance);
    let gap_pace = distance::gap_pace_metric(session, &timeline, eligible_distance);

    ActivityMetricsReport {
        activity_id: session.activity_id.clone(),
        activity_elapsed_seconds: session
            .elapsed_seconds
            .filter(|seconds| seconds.is_finite() && *seconds >= 0.0)
            .unwrap_or_else(|| (session.end_time_utc - session.start_time_utc).max(0) as f64),
        profile_effective_date: profile.map(|profile| profile.effective_date.clone()),
        zone_distribution,
        average_pace,
        cadence_unit: profile.map(|profile| match profile.cadence_unit {
            super::load::CadenceUnit::Steps => "steps".to_owned(),
            super::load::CadenceUnit::Strides => "strides".to_owned(),
        }),
        // The phone coverage belongs to the distance metric, outside the FIT vendor summary.
        source_metadata: if phone.is_some() {
            Vec::new()
        } else {
            data.source_metadata.clone()
        },
        trimp,
        rpe_load,
        cadence: load::normalized_average_cadence(session, profile),
        efficiency_factor: data
            .speed_metric(efficiency::efficiency_factor(session, &timeline, None)),
        cardiac_cost: data.speed_metric(cardiac_cost),
        hr_decoupling: data.speed_metric(efficiency::decoupling(session, &timeline, None)),
        fastest_recorded_lap: efficiency::fastest_recorded_lap(
            session,
            if phone.is_some() { &[] } else { &data.laps },
        ),
        reconstructed_distance: reconstructed_distance_metric,
        grade,
        gap_pace,
        duration_efforts: efficiency::duration_efforts(
            session,
            &timeline,
            eligible_distance,
            &DURATION_EFFORTS_SECONDS,
        ),
    }
}

/// Compute one session's load for a selected daily-series method.
/// A missing value marks a known session without the method. A retained value
/// can still be marked partial when its metric coverage is below the method's
/// interpretation gate.
pub fn session_load_for_method(
    data: &SessionMetricData,
    method: &str,
) -> Result<DailyLoadInput, String> {
    let result = match method {
        super::daily::METHOD_HR_RESERVE_TRIMP => {
            let timeline = build_timeline(
                &data.samples,
                &data.timer_events,
                data.session.start_time_utc,
                data.session.end_time_utc,
                data.session.timer_seconds,
                data.session.elapsed_seconds,
            );
            load::hr_reserve_trimp(&data.session, &timeline, data.profile.as_ref())
        }
        super::daily::METHOD_SESSION_RPE => load::session_rpe_load(&data.session),
        other => return Err(format!("unknown load method: {other}")),
    };
    Ok(DailyLoadInput {
        local_date: data.session.local_date.clone(),
        load: result.value,
        partial: result
            .quality_flags
            .contains(&MetricQualityFlag::InsufficientCoverage),
    })
}

/// Seed version fingerprint used for series invalidation.
pub fn seed_fingerprint(seed: Option<&LoadSeed>) -> String {
    seed.map(|seed| format!("{}:{:.3}:{:.3}", seed.effective_date, seed.ctl, seed.atl))
        .unwrap_or_else(|| "none".to_owned())
}

#[cfg(test)]
mod tests {
    use super::super::efficiency::Segment;
    use super::super::load::{AthleteProfileEntry, CadenceUnit};
    use super::super::{MetricSample, MetricSession};
    use super::{SessionMetricData, recorded_average_pace, segment_from_elapsed, segment_metrics};

    #[test]
    fn recorded_average_pace_uses_distance_and_timer_without_filling_missing_inputs() {
        let session = MetricSession {
            source_session_id: "session".to_owned(),
            activity_id: "activity".to_owned(),
            local_date: "2026-01-01".to_owned(),
            sport: "running".to_owned(),
            start_time_utc: 1_000,
            end_time_utc: 2_823,
            distance_m: Some(5_273.0),
            timer_seconds: Some(1_791.0),
            elapsed_seconds: Some(1_823.0),
            session_rpe: None,
            raw_avg_cadence: None,
            raw_avg_step_length_mm: None,
            lap_distances_m: Vec::new(),
        };

        let result = recorded_average_pace(&session);

        assert_eq!(result.unit, "s/km");
        assert_eq!(result.value, Some(1_791.0 / 5.273));
        assert_eq!(result.origin, super::super::MetricOrigin::Calculated);

        let mut missing_distance = session.clone();
        missing_distance.distance_m = None;
        let unavailable = recorded_average_pace(&missing_distance);
        assert_eq!(unavailable.value, None);
        assert_eq!(
            serde_json::to_value(&unavailable).unwrap()["issue"],
            serde_json::json!({"code":"pace_distance"})
        );
        assert_eq!(
            unavailable.unavailable_reason.as_deref(),
            Some("no recorded positive distance for average pace")
        );
    }

    #[test]
    fn segment_elapsed_bounds_are_rejected_outside_the_session() {
        let session = MetricSession {
            source_session_id: "session".to_owned(),
            activity_id: "activity".to_owned(),
            local_date: "2026-01-01".to_owned(),
            sport: "running".to_owned(),
            start_time_utc: 1_000,
            end_time_utc: 2_000,
            distance_m: None,
            timer_seconds: Some(1_000.0),
            elapsed_seconds: Some(1_000.0),
            session_rpe: None,
            raw_avg_cadence: None,
            raw_avg_step_length_mm: None,
            lap_distances_m: Vec::new(),
        };

        assert!(segment_from_elapsed(&session, -1.0, 20.0).is_err());
        assert!(segment_from_elapsed(&session, 20.0, 20.0).is_err());
        assert!(segment_from_elapsed(&session, 20.0, 1_001.0).is_err());
        assert!(segment_from_elapsed(&session, f64::NAN, 20.0).is_err());
    }

    #[test]
    fn selected_segment_reuses_original_samples_and_records_its_bounds() {
        let samples = (0..=1_800)
            .map(|timestamp| MetricSample {
                timestamp_utc: timestamp,
                heart_rate_bpm: Some(120),
                speed_mps: Some(3.0),
                raw_cadence: Some(83.0),
                step_length_mm: None,
                altitude_m: Some(100.0),
                position_lat_semicircles: None,
                position_long_semicircles: None,
                distance_m: None,
            })
            .collect();
        let data = SessionMetricData {
            session: MetricSession {
                source_session_id: "session".to_owned(),
                activity_id: "activity".to_owned(),
                local_date: "2026-01-01".to_owned(),
                sport: "running".to_owned(),
                start_time_utc: 0,
                end_time_utc: 1_800,
                distance_m: Some(5_400.0),
                timer_seconds: Some(1_800.0),
                elapsed_seconds: Some(1_800.0),
                session_rpe: None,
                raw_avg_cadence: Some(83.0),
                raw_avg_step_length_mm: None,
                lap_distances_m: Vec::new(),
            },
            samples,
            timer_events: Vec::new(),
            laps: Vec::new(),
            profile: Some(AthleteProfileEntry {
                effective_date: "2026-01-01".to_owned(),
                resting_hr_bpm: 50,
                max_hr_bpm: 190,
                zone1_max_bpm: 100,
                zone2_max_bpm: 120,
                zone3_max_bpm: 140,
                zone4_max_bpm: 160,
                cadence_unit: CadenceUnit::Strides,
            }),
            source_metadata: Vec::new(),
        };

        let report = segment_metrics(
            &data,
            Segment {
                start_timestamp: 0,
                end_timestamp: 1_800,
            },
        );

        assert_eq!(report.efficiency_factor.value, Some(1.5));
        assert_eq!(report.hr_decoupling.value, Some(0.0));
        assert!(
            report
                .efficiency_factor
                .provenance
                .inputs
                .contains(&"segment:0-1800".to_owned())
        );
        assert_eq!(report.start_elapsed_seconds, 0.0);
        assert_eq!(report.end_elapsed_seconds, 1_800.0);
    }

    #[test]
    fn phone_distance_has_one_estimate_and_no_independent_record_evidence() {
        let mut data = SessionMetricData {
            session: MetricSession {
                source_session_id: "session".into(),
                activity_id: "activity".into(),
                local_date: "2026-01-01".into(),
                sport: "running".into(),
                start_time_utc: 0,
                end_time_utc: 1800,
                distance_m: Some(5400.),
                timer_seconds: Some(1800.),
                elapsed_seconds: Some(1800.),
                session_rpe: Some(4),
                raw_avg_cadence: None,
                raw_avg_step_length_mm: None,
                lap_distances_m: vec![],
            },
            samples: (0..=1800)
                .map(|timestamp_utc| MetricSample {
                    timestamp_utc,
                    heart_rate_bpm: Some(120),
                    speed_mps: Some(3.),
                    raw_cadence: None,
                    step_length_mm: None,
                    altitude_m: None,
                    position_lat_semicircles: None,
                    position_long_semicircles: None,
                    distance_m: None,
                })
                .collect(),
            timer_events: vec![],
            laps: vec![],
            profile: None,
            source_metadata: vec![],
        };
        let raw = r#"{"gpsCoveredSeconds":1730,"estimatedDistance":true}"#;
        assert!(super::source_metadata_from_fields(raw, &data.session, "fitparser-1").is_empty());
        data.source_metadata =
            super::source_metadata_from_fields(raw, &data.session, crate::import::phone::VERSION);
        let report = super::activity_metrics(&data);
        assert!(report.source_metadata.is_empty());
        assert_eq!(
            report.average_pace.provenance.method,
            "phone-gps-average-pace"
        );
        assert_eq!(report.average_pace.coverage.unwrap().covered_seconds, 1730.);
        assert_eq!(
            report.reconstructed_distance.as_ref().unwrap().value,
            Some(5400.)
        );
        assert!(report.duration_efforts.iter().all(|m| m.value.is_none()));
        assert!(report.fastest_recorded_lap.value.is_none());
        let segment = segment_metrics(
            &data,
            Segment {
                start_timestamp: 0,
                end_timestamp: 1800,
            },
        );
        for value in [
            report.average_pace,
            report.efficiency_factor,
            report.hr_decoupling,
            report.cardiac_cost,
            segment.efficiency_factor,
            segment.hr_decoupling,
        ] {
            assert!(value.value.is_some());
            assert_eq!(value.origin, super::super::MetricOrigin::Estimated);
            assert!(
                value
                    .quality_flags
                    .contains(&super::MetricQualityFlag::ReconstructedInputs)
            );
        }
        data.session.distance_m = None;
        let unavailable = super::activity_metrics(&data);
        assert!(unavailable.reconstructed_distance.unwrap().value.is_none());
        assert!(unavailable.cardiac_cost.value.is_none());
        assert!(unavailable.average_pace.value.is_none());
    }
}
