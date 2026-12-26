//! Versioned distance reconstruction and grade/GAP.
//!
//! Per accepted interval (`0 < dt <= 5 s`): GPS haversine when both position
//! endpoints are valid, speed × time where position is invalid, gap masks
//! preserved otherwise. Residuals are measured against session **and** lap
//! totals; nothing is rescaled to force agreement (decision record D4).

use super::MetricIssue;
use super::timeline::Timeline;
use super::{
    DISTANCE_ELIGIBLE_RESIDUAL, DISTANCE_RECONSTRUCTION_METHOD, DISTANCE_RECONSTRUCTION_VERSION,
    GAP_METHOD, GAP_VERSION, GRADE_METHOD, GRADE_VERSION, MetricCoverage, MetricOrigin,
    MetricProvenance, MetricQualityFlag, MetricResult, MetricResultBuilder, MetricSample,
    MetricSession, input_ref,
};

const EARTH_RADIUS_M: f64 = 6_371_000.0;
const SEMICIRCLES_PER_RADIAN: f64 = std::f64::consts::PI / 2147483648.0;

/// Minetti-style grade energy cost `C(g) = 155.4g⁵ − 30.4g⁴ − 43.3g³ +
/// 46.3g² + 19.5g + 3.6` (J·kg⁻¹·m⁻¹), the standard grade–cost polynomial.
/// At equal metabolic power, flat speed = speed × C(g)/C(0).
/// Minetti et al., J Appl Physiol 2002, doi:10.1152/japplphysiol.01177.2001.
const MINETTI_COEFFICIENTS: [f64; 6] = [155.4, -30.4, -43.3, 46.3, 19.5, 3.6];

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DistanceInterval {
    pub start_timestamp: i64,
    pub end_timestamp: i64,
    pub distance_m: f64,
    pub altitude_start_m: Option<f64>,
    pub altitude_end_m: Option<f64>,
    /// `recorded`, `gps`, `speed` or `gap` (masked out of integration).
    pub source: &'static str,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DistanceResult {
    pub total_m: f64,
    pub covered_seconds: f64,
    /// Missing active time, including unobserved edges and long sample gaps.
    pub gap_seconds: f64,
    /// Signed `(reconstructed - recorded) / recorded` residual.
    pub session_residual: Option<f64>,
    /// Signed residual for the lap with the largest absolute discrepancy.
    pub worst_lap_residual: Option<f64>,
    pub eligible_for_records: bool,
    /// True when every integrated interval came from recorded per-sample
    /// distance (no reconstruction contributed).
    pub recorded_samples: bool,
    pub intervals: Vec<DistanceInterval>,
}

#[derive(Clone, Debug)]
pub struct LapBounds {
    pub ordinal: usize,
    pub start_timestamp: i64,
    pub end_timestamp: i64,
    pub distance_m: Option<f64>,
}

/// Reconstruct distance per accepted interval. The session total is never
/// forced; residuals drive eligibility instead.
pub fn reconstruct_distance(
    session: &MetricSession,
    timeline: &Timeline,
    samples: &[MetricSample],
    laps: &[LapBounds],
) -> DistanceResult {
    let mut ordered: Vec<&MetricSample> = samples.iter().collect();
    ordered.sort_by_key(|sample| sample.timestamp_utc);

    let mut intervals = Vec::new();
    for pair in ordered.windows(2) {
        let (start, end) = (pair[0], pair[1]);
        let duration = (end.timestamp_utc - start.timestamp_utc) as f64;
        if duration <= 0.0 || duration > super::timeline::MAX_SAMPLE_INTERVAL_SECONDS {
            continue;
        }
        let distance = match (start.distance_m, end.distance_m) {
            (Some(start_distance), Some(end_distance)) => {
                Some((end_distance - start_distance, "recorded"))
            }
            _ => match (
                start.position_lat_semicircles,
                start.position_long_semicircles,
                end.position_lat_semicircles,
                end.position_long_semicircles,
            ) {
                (Some(lat1), Some(lon1), Some(lat2), Some(lon2)) => {
                    Some((haversine_m(lat1, lon1, lat2, lon2), "gps"))
                }
                _ => start
                    .speed_mps
                    .zip(end.speed_mps)
                    .map(|(a, b)| ((a + b) / 2.0 * duration, "speed")),
            },
        };
        let (distance_m, source) = match distance.filter(|(m, _)| m.is_finite() && *m >= 0.0) {
            Some((meters, source)) => (meters, source),
            None => {
                intervals.push(DistanceInterval {
                    start_timestamp: start.timestamp_utc,
                    end_timestamp: end.timestamp_utc,
                    distance_m: 0.0,
                    altitude_start_m: start.altitude_m,
                    altitude_end_m: end.altitude_m,
                    source: "gap",
                });
                continue;
            }
        };
        intervals.push(DistanceInterval {
            start_timestamp: start.timestamp_utc,
            end_timestamp: end.timestamp_utc,
            distance_m,
            altitude_start_m: start.altitude_m,
            altitude_end_m: end.altitude_m,
            source,
        });
    }

    // Intersect with running time. Pauses break the trace but do not enter
    // the active coverage denominator. Distance and altitude are
    // interpolated at the boundaries; a paused half of a sample interval must
    // not receive the distance measured over the whole interval.
    let mut clipped = Vec::new();
    for interval in intervals {
        let segment = super::timeline::RunningInterval {
            start_timestamp: interval.start_timestamp,
            end_timestamp: interval.end_timestamp,
        };
        let full_seconds = (segment.end_timestamp - segment.start_timestamp) as f64;
        let mut cursor = segment.start_timestamp;
        for window in &timeline.running_intervals {
            let start = segment.start_timestamp.max(window.start_timestamp);
            let end = segment.end_timestamp.min(window.end_timestamp);
            if end <= start {
                continue;
            }
            if start > cursor {
                clipped.push(gap_interval(&interval, cursor, start, full_seconds));
            }
            clipped.push(clipped_interval(&interval, start, end, full_seconds));
            cursor = cursor.max(end);
        }
        if cursor < segment.end_timestamp {
            clipped.push(gap_interval(
                &interval,
                cursor,
                segment.end_timestamp,
                full_seconds,
            ));
        }
    }

    let total_m: f64 = clipped
        .iter()
        .filter(|interval| interval.source != "gap")
        .map(|interval| interval.distance_m)
        .sum();
    let distance_intervals = clipped
        .iter()
        .filter(|interval| interval.source != "gap")
        .collect::<Vec<_>>();
    let recorded_samples = !distance_intervals.is_empty()
        && distance_intervals
            .iter()
            .all(|interval| interval.source == "recorded");
    let covered_seconds: f64 = clipped
        .iter()
        .filter(|interval| interval.source != "gap")
        .map(|interval| (interval.end_timestamp - interval.start_timestamp) as f64)
        .sum();
    // The sample list cannot tell us how much of the session is missing.
    // Count against the timer union, even if the first or last samples are absent.
    let gap_seconds = (timeline.active_seconds - covered_seconds).max(0.0);

    let session_residual = session
        .distance_m
        .filter(|total| *total > 0.0)
        .map(|total| (total_m - total) / total);
    let worst_lap_residual = worst_lap_residual(&clipped, laps);

    // Agreement at the finish cannot detect a stalled counter followed
    // by a catch-up jump. Keep the observation but exclude suspect bests.
    let plausible = session.sport != "running"
        || distance_intervals.iter().all(|edge| {
            edge.distance_m <= 12.0 * (edge.end_timestamp - edge.start_timestamp) as f64
        });
    let eligible_for_records = timeline.resolved
        && plausible
        && session_residual.is_some_and(|residual| residual.abs() <= DISTANCE_ELIGIBLE_RESIDUAL)
        && worst_lap_residual.is_none_or(|residual| residual.abs() <= DISTANCE_ELIGIBLE_RESIDUAL);

    DistanceResult {
        total_m,
        covered_seconds,
        gap_seconds,
        session_residual,
        worst_lap_residual,
        eligible_for_records,
        recorded_samples,
        intervals: clipped,
    }
}

fn clipped_interval(
    interval: &DistanceInterval,
    start_timestamp: i64,
    end_timestamp: i64,
    full_seconds: f64,
) -> DistanceInterval {
    let start_fraction =
        (start_timestamp - interval.start_timestamp) as f64 / full_seconds.max(1.0);
    let end_fraction = (end_timestamp - interval.start_timestamp) as f64 / full_seconds.max(1.0);
    let altitude_at = |fraction: f64| {
        interval
            .altitude_start_m
            .zip(interval.altitude_end_m)
            .map(|(start, end)| start + (end - start) * fraction)
    };
    DistanceInterval {
        start_timestamp,
        end_timestamp,
        distance_m: interval.distance_m * (end_fraction - start_fraction),
        altitude_start_m: altitude_at(start_fraction),
        altitude_end_m: altitude_at(end_fraction),
        source: interval.source,
    }
}

fn gap_interval(
    interval: &DistanceInterval,
    start_timestamp: i64,
    end_timestamp: i64,
    full_seconds: f64,
) -> DistanceInterval {
    let mut result = clipped_interval(interval, start_timestamp, end_timestamp, full_seconds);
    result.distance_m = 0.0;
    result.source = "gap";
    result
}

fn worst_lap_residual(intervals: &[DistanceInterval], laps: &[LapBounds]) -> Option<f64> {
    laps.iter()
        .filter_map(|lap| {
            let total = lap.distance_m?;
            if total <= 0.0 {
                return None;
            }
            let reconstructed: f64 = intervals
                .iter()
                .filter(|interval| interval.source != "gap")
                .map(|interval| {
                    let start = interval.start_timestamp.max(lap.start_timestamp);
                    let end = interval.end_timestamp.min(lap.end_timestamp);
                    if end <= start {
                        return 0.0;
                    }
                    let full = (interval.end_timestamp - interval.start_timestamp) as f64;
                    interval.distance_m * (end - start) as f64 / full.max(1.0)
                })
                .sum();
            Some((reconstructed - total) / total)
        })
        .max_by(|a, b| a.abs().total_cmp(&b.abs()))
}

pub fn haversine_m(lat1: i64, lon1: i64, lat2: i64, lon2: i64) -> f64 {
    let (lat1, lon1, lat2, lon2) = (
        lat1 as f64 * SEMICIRCLES_PER_RADIAN,
        lon1 as f64 * SEMICIRCLES_PER_RADIAN,
        lat2 as f64 * SEMICIRCLES_PER_RADIAN,
        lon2 as f64 * SEMICIRCLES_PER_RADIAN,
    );
    let (d_lat, d_lon) = (lat2 - lat1, lon2 - lon1);
    let a = (d_lat / 2.0).sin().powi(2) + lat1.cos() * lat2.cos() * (d_lon / 2.0).sin().powi(2);
    2.0 * EARTH_RADIUS_M * a.sqrt().asin()
}

/// Distance metric result for the report: approximate or eligible, never
/// silently rescaled.
pub fn distance_result_metric(
    session: &MetricSession,
    reconstruction: &DistanceResult,
) -> MetricResult {
    let builder = MetricResultBuilder::new(
        "reconstructed_distance",
        "Reconstructed distance",
        "m",
        MetricOrigin::Estimated,
        MetricProvenance::new(
            DISTANCE_RECONSTRUCTION_METHOD,
            DISTANCE_RECONSTRUCTION_VERSION,
            vec![
                input_ref("activity", &session.activity_id),
                input_ref("session", &session.source_session_id),
            ],
        ),
    );
    if reconstruction.covered_seconds <= 0.0 {
        return builder.unavailable(MetricIssue::NoReconstruction);
    }
    let mut flags = vec![MetricQualityFlag::ReconstructedInputs];
    if reconstruction.eligible_for_records {
        flags.clear();
    }
    if reconstruction.gap_seconds > 0.0 {
        flags.push(MetricQualityFlag::InsufficientCoverage);
    }
    builder
        .value(
            reconstruction.total_m,
            Some(MetricCoverage {
                covered_seconds: reconstruction.covered_seconds,
                total_seconds: reconstruction.covered_seconds + reconstruction.gap_seconds,
            }),
            flags,
        )
        .with_unavailable_note(MetricIssue::Residual {
            session: reconstruction.session_residual.unwrap_or(0.0) * 100.0,
            lap: reconstruction.worst_lap_residual.unwrap_or(0.0) * 100.0,
        })
}

/// Distance-weighted mean grade over reconstructed intervals with altitude
/// endpoints.
pub fn grade_metric(
    session: &MetricSession,
    reconstruction: Option<&DistanceResult>,
) -> MetricResult {
    let origin = if reconstruction.is_some_and(|result| result.recorded_samples) {
        MetricOrigin::Calculated
    } else {
        MetricOrigin::Estimated
    };
    let builder = MetricResultBuilder::new(
        "grade",
        "Average grade",
        "%",
        origin,
        MetricProvenance::new(
            GRADE_METHOD,
            GRADE_VERSION,
            vec![
                input_ref("activity", &session.activity_id),
                input_ref("session", &session.source_session_id),
            ],
        ),
    );
    let Some(reconstruction) = reconstruction else {
        return builder.unavailable(MetricIssue::NoReconstruction);
    };
    if !reconstruction.eligible_for_records {
        return builder.unavailable(MetricIssue::GradeIneligible);
    }
    let Some((rise, run)) = smoothed_grade(&reconstruction.intervals) else {
        return builder.unavailable(MetricIssue::NoAltitude);
    };
    let flags = if reconstruction.recorded_samples {
        Vec::new()
    } else {
        vec![MetricQualityFlag::ReconstructedInputs]
    };
    builder.value(100.0 * rise / run, None, flags)
}

/// Grade-adjusted pace via the Minetti-style energy-cost ratio, labeled
/// estimated and eligibility-gated.
pub fn gap_pace_metric(
    session: &MetricSession,
    timeline: &Timeline,
    reconstruction: Option<&DistanceResult>,
) -> MetricResult {
    let builder = MetricResultBuilder::new(
        "gap_pace",
        "Grade-adjusted pace",
        "s/km",
        MetricOrigin::Estimated,
        MetricProvenance::new(
            GAP_METHOD,
            GAP_VERSION,
            vec![
                input_ref("activity", &session.activity_id),
                input_ref("session", &session.source_session_id),
            ],
        ),
    );
    if !session.sport.eq_ignore_ascii_case("running") {
        return builder.unavailable(MetricIssue::RunningOnly);
    }
    let Some(reconstruction) = reconstruction else {
        return builder.unavailable(MetricIssue::NoReconstruction);
    };
    if !reconstruction.eligible_for_records || reconstruction.gap_seconds > 0. {
        return builder.unavailable(MetricIssue::GapIneligible);
    }
    let Some(seconds) = timeline.resolved_running_seconds.filter(|s| *s > 0.) else {
        return builder.unavailable(MetricIssue::NoTime);
    };
    let Some(flat_metres) = equivalent_flat_distance(&reconstruction.intervals) else {
        return builder.unavailable(MetricIssue::NoGrade);
    };
    let flags = if reconstruction.recorded_samples {
        Vec::new()
    } else {
        vec![MetricQualityFlag::ReconstructedInputs]
    };
    builder.value(
        1000.0 * seconds / flat_metres,
        Some(MetricCoverage {
            covered_seconds: seconds,
            total_seconds: seconds,
        }),
        flags,
    )
}

// Integrate local cost before combining climbs and descents. Aggregate
// consecutive edges for at least 25 m to avoid amplifying one-second
// elevation jitter. A shorter remainder joins the section before it; never
// smooth over stops.
fn equivalent_flat_distance(intervals: &[DistanceInterval]) -> Option<f64> {
    const SECTION_M: f64 = 25.;
    // Sections of (rise, metres), grouped by uninterrupted run.
    let mut runs: Vec<Vec<(f64, f64)>> = vec![Vec::new()];
    let mut previous_end = None;
    for edge in intervals {
        if edge.source == "gap" || previous_end.is_some_and(|t| t != edge.start_timestamp) {
            runs.push(Vec::new());
        }
        previous_end = Some(edge.end_timestamp);
        if edge.source == "gap" || edge.distance_m == 0. {
            continue;
        }
        let rise = edge.altitude_end_m? - edge.altitude_start_m?;
        let run = runs.last_mut()?;
        match run.last_mut() {
            Some(section) if section.1 < SECTION_M => {
                section.0 += rise;
                section.1 += edge.distance_m;
            }
            _ => run.push((rise, edge.distance_m)),
        }
    }
    let (mut equivalent, mut measured) = (0., false);
    for mut run in runs {
        if run.len() > 1
            && let Some((rise, metres)) = run.pop_if(|section| section.1 < SECTION_M)
            && let Some(section) = run.last_mut()
        {
            section.0 += rise;
            section.1 += metres;
        }
        for (rise, metres) in run {
            // Too short to measure a slope on its own: count it as flat.
            if metres < SECTION_M {
                equivalent += metres;
                continue;
            }
            let grade = rise / metres;
            // Outside the treadmill study's slope range the polynomial is unsupported.
            if !(-0.45..=0.45).contains(&grade) {
                return None;
            }
            equivalent += metres * minetti_cost(grade) / minetti_cost(0.);
            measured = true;
        }
    }
    (measured && equivalent.is_finite()).then_some(equivalent)
}

/// Compute distance-weighted grade after a deterministic three-point moving
/// average of each contiguous altitude run. Missing altitude and distance
/// gaps break a run instead of being bridged.
fn smoothed_grade(intervals: &[DistanceInterval]) -> Option<(f64, f64)> {
    let mut points = Vec::<(i64, f64)>::new();
    let mut distances = Vec::<f64>::new();
    let mut rise = 0.0;
    let mut run = 0.0;

    let flush =
        |points: &mut Vec<(i64, f64)>, distances: &mut Vec<f64>, rise: &mut f64, run: &mut f64| {
            if points.len() < 2 || distances.len() + 1 != points.len() {
                points.clear();
                distances.clear();
                return;
            }
            let smoothed: Vec<f64> = (0..points.len())
                .map(|index| {
                    if index == 0 || index + 1 == points.len() {
                        points[index].1
                    } else {
                        (points[index - 1].1 + points[index].1 + points[index + 1].1) / 3.0
                    }
                })
                .collect();
            for (index, distance) in distances.iter().enumerate() {
                *rise += smoothed[index + 1] - smoothed[index];
                *run += *distance;
            }
            points.clear();
            distances.clear();
        };

    for interval in intervals {
        let (Some(start_altitude), Some(end_altitude)) =
            (interval.altitude_start_m, interval.altitude_end_m)
        else {
            flush(&mut points, &mut distances, &mut rise, &mut run);
            continue;
        };
        if interval.source == "gap" {
            flush(&mut points, &mut distances, &mut rise, &mut run);
            continue;
        }
        if let Some((last_timestamp, _)) = points.last()
            && *last_timestamp != interval.start_timestamp
        {
            flush(&mut points, &mut distances, &mut rise, &mut run);
        }
        if points.is_empty() {
            points.push((interval.start_timestamp, start_altitude));
        }
        points.push((interval.end_timestamp, end_altitude));
        distances.push(interval.distance_m);
    }
    flush(&mut points, &mut distances, &mut rise, &mut run);

    (run > 0.0).then_some((rise, run))
}

pub fn minetti_cost(grade: f64) -> f64 {
    MINETTI_COEFFICIENTS
        .iter()
        .fold(0.0, |acc, coefficient| acc * grade + coefficient)
}

impl MetricResult {
    fn with_unavailable_note(mut self, note: MetricIssue) -> Self {
        // Approximate results carry their residual summary even when a value
        // exists, via the unavailable_reason slot reserved for it.
        if self.unavailable_reason.is_none() && self.value.is_some() {
            self.unavailable_reason = Some(note.diagnostic());
            self.issue = Some(note);
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::metrics::timeline::build_timeline;
    use crate::metrics::{MetricSession, MetricTimerEvent};

    fn gps_sample(timestamp: i64, lat: i64, lon: i64, altitude: Option<f64>) -> MetricSample {
        MetricSample {
            timestamp_utc: timestamp,
            heart_rate_bpm: None,
            speed_mps: None,
            raw_cadence: None,
            step_length_mm: None,
            altitude_m: altitude,
            position_lat_semicircles: Some(lat),
            position_long_semicircles: Some(lon),
            distance_m: None,
        }
    }

    fn session_with_distance(distance_m: Option<f64>) -> MetricSession {
        MetricSession {
            source_session_id: "s".to_owned(),
            activity_id: "a".to_owned(),
            local_date: "2026-01-01".to_owned(),
            sport: "running".to_owned(),
            start_time_utc: 0,
            end_time_utc: 10,
            distance_m,
            timer_seconds: Some(10.0),
            elapsed_seconds: Some(10.0),
            session_rpe: None,
            raw_avg_cadence: None,
            raw_avg_step_length_mm: None,
            lap_distances_m: Vec::new(),
        }
    }

    fn continuous_timeline() -> crate::metrics::timeline::Timeline {
        build_timeline(
            &[],
            &[MetricTimerEvent {
                timestamp_utc: 0,
                event_type: "start".to_owned(),
            }],
            0,
            10,
            Some(10.0),
            Some(10.0),
        )
    }

    #[test]
    fn recorded_per_sample_distance_wins_and_is_not_reconstruction() {
        let mut first = gps_sample(0, 100_000, 100_000, None);
        let mut second = gps_sample(5, 100_000, 100_000, None);
        first.distance_m = Some(0.0);
        second.distance_m = Some(25.0);
        let timeline = continuous_timeline();
        let session = session_with_distance(Some(25.0));
        let result = reconstruct_distance(&session, &timeline, &[first, second], &[]);
        assert!(result.recorded_samples);
        assert!((result.total_m - 25.0).abs() < 1e-9);
        assert!(result.eligible_for_records);
    }

    #[test]
    fn paused_half_breaks_the_trace_without_counting_as_missing_active_time() {
        let mut first = gps_sample(0, 0, 0, None);
        let mut middle = gps_sample(5, 0, 0, None);
        let mut second = gps_sample(10, 0, 0, None);
        first.distance_m = Some(0.0);
        middle.distance_m = Some(50.0);
        second.distance_m = Some(100.0);
        let timeline = build_timeline(
            &[],
            &[
                MetricTimerEvent {
                    timestamp_utc: 0,
                    event_type: "start".to_owned(),
                },
                MetricTimerEvent {
                    timestamp_utc: 5,
                    event_type: "stop_all".to_owned(),
                },
            ],
            0,
            10,
            Some(5.0),
            Some(10.0),
        );
        let result = reconstruct_distance(
            &session_with_distance(Some(50.0)),
            &timeline,
            &[first, middle, second],
            &[],
        );
        assert!((result.total_m - 50.0).abs() < 1e-9);
        assert!((result.covered_seconds - 5.0).abs() < 1e-9);
        assert_eq!(result.gap_seconds, 0.0);
        assert_eq!(result.intervals.last().unwrap().source, "gap");
    }

    #[test]
    fn gps_reconstruction_residual_gates_eligibility() {
        // Two points ~200.15 m apart (21,475 semicircles of latitude).
        let first = gps_sample(0, 0, 0, None);
        let second = gps_sample(5, 21_475, 0, None);
        let timeline = continuous_timeline();
        let session = session_with_distance(Some(20_000.0));
        let result = reconstruct_distance(&session, &timeline, &[first, second], &[]);
        assert!(!result.recorded_samples);
        assert!((result.total_m - 200.152_392).abs() < 0.05);
        // Residual ~ -99.9%: approximate view only.
        assert!(!result.eligible_for_records);
        assert!(result.session_residual.unwrap().abs() > 0.9);
    }

    #[test]
    fn gap_masking_keeps_missing_time_honest() {
        let first = gps_sample(0, 0, 0, None);
        let mut hole = gps_sample(2, 0, 0, None);
        hole.position_lat_semicircles = None;
        hole.position_long_semicircles = None;
        let second = gps_sample(4, 0, 0, None);
        let timeline = continuous_timeline();
        let session = session_with_distance(None);
        let result = reconstruct_distance(&session, &timeline, &[first, hole, second], &[]);
        assert!(result.gap_seconds >= 4.0);
        assert!(result.covered_seconds <= 6.0);
        assert!(!result.eligible_for_records);
    }

    #[test]
    fn coverage_counts_unobserved_active_time_and_rejects_counter_resets() {
        let session = session_with_distance(None);
        let timeline = build_timeline(&[], &[], 0, 100, Some(100.), Some(100.));
        let samples: Vec<_> = [0, 5, 10, 90, 95, 100]
            .into_iter()
            .map(|t| {
                let mut s = gps_sample(t, 0, 0, None);
                s.distance_m = Some(t as f64 * 3.);
                s
            })
            .collect();
        let result = reconstruct_distance(&session, &timeline, &samples, &[]);
        assert_eq!(result.total_m, 60.);
        assert_eq!(result.gap_seconds, 80.);
        let measure = distance_result_metric(&session, &result);
        assert_eq!(measure.coverage.unwrap().ratio(), 0.2);
        assert!(
            measure
                .quality_flags
                .contains(&MetricQualityFlag::InsufficientCoverage)
        );
        let edges = reconstruct_distance(&session, &timeline, &samples[1..5], &[]);
        assert_eq!(edges.gap_seconds, 90.);
        let mut reset = samples[0..2].to_vec();
        reset[0].distance_m = Some(100.);
        let missing = reconstruct_distance(&session, &timeline, &reset, &[]);
        assert_eq!(missing.covered_seconds, 0.);
        assert_eq!(distance_result_metric(&session, &missing).value, None);
    }

    #[test]
    fn flat_equivalence_preserves_climbs_on_a_loop_and_rejects_missing_elevation() {
        let session = session_with_distance(Some(50.));
        let timeline = continuous_timeline();
        let simulate = |sport: &str, middle: Option<f64>, end: f64| {
            let mut s = session.clone();
            s.sport = sport.into();
            let samples: Vec<_> = [Some(0.), middle, Some(end)]
                .into_iter()
                .enumerate()
                .map(|(i, h)| {
                    let mut sample = gps_sample(i as i64 * 5, 0, 0, h);
                    sample.distance_m = Some(25. * i as f64);
                    sample
                })
                .collect();
            let d = reconstruct_distance(&s, &timeline, &samples, &[]);
            gap_pace_metric(&s, &timeline, Some(&d)).value
        };
        let flat = simulate("running", Some(0.), 0.).unwrap();
        let uphill = simulate("running", Some(1.25), 2.5).unwrap();
        let downhill = simulate("running", Some(-1.25), -2.5).unwrap();
        let loop_pace = simulate("running", Some(1.25), 0.).unwrap();
        assert_eq!(flat, 200.);
        assert!(uphill < loop_pace && loop_pace < flat && flat < downhill);
        // Equal-distance halves combine by cost, not by pace or net elevation.
        assert!((loop_pace - 2. / (1. / uphill + 1. / downhill)).abs() < 1e-9);
        assert!(simulate("walking", Some(0.), 0.).is_none());
        assert!(simulate("running", None, 0.).is_none());
        assert!(simulate("running", Some(20.), 40.).is_none());
    }

    #[test]
    fn altitude_jitter_in_short_leftovers_does_not_withhold_flat_equivalence() {
        let edge = |start: i64, metres: f64, rise: f64| DistanceInterval {
            start_timestamp: start,
            end_timestamp: start + 1,
            distance_m: metres,
            source: "recorded",
            altitude_start_m: Some(0.),
            altitude_end_m: Some(rise),
        };
        let flat = |metres: f64| metres;
        let climb =
            |metres: f64, rise: f64| metres * minetti_cost(rise / metres) / minetti_cost(0.);
        let close = |edges: &[DistanceInterval], expected: f64| {
            let actual = equivalent_flat_distance(edges).unwrap();
            assert!((actual - expected).abs() < 1e-9, "{actual} != {expected}");
        };
        // A steep 3 m remainder joins the section before it.
        close(&[edge(0, 25., 0.), edge(1, 3., 1.6)], climb(28., 1.6));
        // The same applies before a pause, without smoothing over the stop.
        close(
            &[edge(0, 25., 0.), edge(1, 3., 1.6), edge(9, 25., 1.)],
            climb(28., 1.6) + climb(25., 1.),
        );
        // A fragment alone between pauses is too short to measure a slope.
        close(
            &[edge(0, 25., 1.), edge(5, 3., 1.6), edge(9, 25., 0.)],
            climb(25., 1.) + flat(3.) + flat(25.),
        );
        assert!(equivalent_flat_distance(&[edge(0, 3., 0.)]).is_none());
        assert!(equivalent_flat_distance(&[edge(0, 25., 0.), edge(1, 25., 12.)]).is_none());
    }

    #[test]
    fn minetti_cost_matches_reference_points() {
        assert!((minetti_cost(0.0) - 3.6).abs() < 1e-9);
        // The polynomial is strictly positive on runnable grades.
        for grade in [-0.45, -0.2, -0.05, 0.05, 0.2, 0.45] {
            assert!(minetti_cost(grade) > 0.0);
        }
    }
}
