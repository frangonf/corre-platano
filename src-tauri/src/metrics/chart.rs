//! Display-only activity chart projection.
//!
//! The chart payload is a bounded view of the retained FIT samples. Metric
//! calculations continue to consume the complete original sample set. Nulls,
//! long sampling gaps and timer pauses are represented explicitly so a chart
//! never implies data that was not recorded.

use serde::{Deserialize, Serialize};

use super::load::{AthleteProfileEntry, CadenceUnit};
use super::timeline::{self, Timeline, build_timeline};
use super::{
    LapRecord, MetricOrigin, MetricProvenance, MetricSample, MetricSession, MetricTimerEvent,
    input_ref,
};

pub const CHART_METHOD: &str = "activity-chart";
pub const CHART_VERSION: &str = "3";
pub const DEFAULT_MAX_DISPLAY_POINTS: usize = 2_400;
pub const MAX_DISPLAY_POINTS: usize = 5_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChartChannel {
    Pace,
    HeartRate,
    Elevation,
    Cadence,
    StrideLength,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChartGapKind {
    Sensor,
    TimerPause,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartGap {
    pub start_elapsed_seconds: f64,
    pub end_elapsed_seconds: f64,
    pub kind: ChartGapKind,
    /// The affected channels. A long sample gap affects every channel that is
    /// available in the activity; channel-specific nulls affect only those
    /// channels.
    pub channels: Vec<ChartChannel>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartPoint {
    pub elapsed_seconds: f64,
    pub pace_seconds_per_km: Option<f64>,
    pub heart_rate_bpm: Option<f64>,
    pub elevation_m: Option<f64>,
    pub cadence: Option<f64>,
    /// Recorded FIT step length, converted from millimetres to centimetres.
    pub stride_length_cm: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartLapMarker {
    pub ordinal: usize,
    pub start_elapsed_seconds: Option<f64>,
    pub end_elapsed_seconds: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartChannelSummary {
    pub channel: ChartChannel,
    pub mean: f64,
    pub minimum: f64,
    pub maximum: f64,
    pub source_sample_count: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartHistogramBin {
    pub lower_bound: f64,
    pub upper_bound: f64,
    pub seconds: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartHistogram {
    pub channel: ChartChannel,
    pub unit: String,
    pub bins: Vec<ChartHistogramBin>,
    pub accepted_seconds: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityChartData {
    pub activity_id: String,
    pub source_session_id: String,
    pub duration_seconds: f64,
    pub points: Vec<ChartPoint>,
    pub gaps: Vec<ChartGap>,
    pub laps: Vec<ChartLapMarker>,
    /// Statistics calculated from all retained source points, never the
    /// bounded display projection.
    pub summaries: Vec<ChartChannelSummary>,
    /// Active-time distributions calculated from complete source intervals.
    pub histograms: Vec<ChartHistogram>,
    pub source_sample_count: usize,
    pub display_sample_count: usize,
    pub downsampled: bool,
    pub max_points: usize,
    pub pace_basis: String,
    pub cadence_unit: Option<String>,
    pub cadence_origin: Option<MetricOrigin>,
    pub provenance: MetricProvenance,
}

/// Build a bounded, source-faithful chart projection.
///
/// `max_points` limits only the returned display points. The caller must use
/// the original samples for all calculations, including segment analysis.
pub fn build_chart_data(
    session: &MetricSession,
    samples: &[MetricSample],
    timer_events: &[MetricTimerEvent],
    laps: &[LapRecord],
    profile: Option<&AthleteProfileEntry>,
    max_points: usize,
) -> ActivityChartData {
    let max_points = max_points.clamp(2, MAX_DISPLAY_POINTS);
    let duration_seconds = (session.end_time_utc - session.start_time_utc).max(0) as f64;
    let timeline = build_timeline(
        samples,
        timer_events,
        session.start_time_utc,
        session.end_time_utc,
        session.timer_seconds,
        session.elapsed_seconds,
    );

    let mut ordered: Vec<MetricSample> = samples
        .iter()
        .copied()
        .filter(|sample| {
            sample.timestamp_utc >= session.start_time_utc
                && sample.timestamp_utc <= session.end_time_utc
        })
        .collect();
    ordered.sort_by_key(|sample| sample.timestamp_utc);

    let full_points: Vec<ChartPoint> = ordered
        .iter()
        .map(|sample| point_for_sample(session, sample, profile))
        .collect();
    let histograms = chart_histograms(session, &ordered, &timeline, profile);
    let available_channels = available_channels(&full_points);
    let summaries = channel_summaries(&full_points, session.raw_avg_step_length_mm);
    let gaps = chart_gaps(
        &ordered,
        &full_points,
        &available_channels,
        &timeline,
        session.start_time_utc,
    );
    let points = downsample(&full_points, max_points);
    let (cadence_unit, cadence_origin) = cadence_descriptor(session.sport.as_str(), profile);
    let mut provenance_inputs = vec![
        input_ref("activity", &session.activity_id),
        input_ref("session", &session.source_session_id),
        input_ref("parser", "retained-samples"),
    ];
    if available_channels.contains(&ChartChannel::StrideLength) {
        provenance_inputs.push(input_ref("field", "step_length"));
        if session.raw_avg_step_length_mm.is_some() {
            provenance_inputs.push(input_ref("field", "avg_step_length"));
        }
    }
    let lap_markers = laps
        .iter()
        .map(|lap| ChartLapMarker {
            ordinal: lap.ordinal,
            start_elapsed_seconds: lap
                .start_time_utc
                .map(|timestamp| (timestamp - session.start_time_utc) as f64),
            end_elapsed_seconds: lap
                .end_time_utc
                .map(|timestamp| (timestamp - session.start_time_utc) as f64),
        })
        .collect();

    ActivityChartData {
        activity_id: session.activity_id.clone(),
        source_session_id: session.source_session_id.clone(),
        duration_seconds,
        source_sample_count: ordered.len(),
        display_sample_count: points.len(),
        downsampled: points.len() < full_points.len(),
        max_points,
        points,
        gaps,
        laps: lap_markers,
        summaries,
        histograms,
        pace_basis: "recorded_speed".to_owned(),
        cadence_unit,
        cadence_origin,
        provenance: MetricProvenance::new(CHART_METHOD, CHART_VERSION, provenance_inputs),
    }
}

fn point_for_sample(
    session: &MetricSession,
    sample: &MetricSample,
    profile: Option<&AthleteProfileEntry>,
) -> ChartPoint {
    let pace_seconds_per_km = sample
        .speed_mps
        .filter(|speed| speed.is_finite() && *speed > 0.0)
        .map(|speed| 1_000.0 / speed);
    let heart_rate_bpm = sample
        .heart_rate_bpm
        .map(|heart_rate| heart_rate as f64)
        .filter(|heart_rate| heart_rate.is_finite() && *heart_rate > 0.0);
    let elevation_m = sample.altitude_m.filter(|elevation| elevation.is_finite());
    let raw_cadence = sample
        .raw_cadence
        .filter(|cadence| cadence.is_finite() && *cadence > 0.0);
    let cadence = raw_cadence.and_then(|raw| cadence_value(session.sport.as_str(), raw, profile));
    let stride_length_cm = sample
        .step_length_mm
        .filter(|length| length.is_finite() && *length > 0.0)
        .and_then(|length| (session.sport == "running").then_some(length / 10.0));

    ChartPoint {
        elapsed_seconds: (sample.timestamp_utc - session.start_time_utc) as f64,
        pace_seconds_per_km,
        heart_rate_bpm,
        elevation_m,
        cadence,
        stride_length_cm,
    }
}

fn chart_histograms(
    session: &MetricSession,
    samples: &[MetricSample],
    timeline: &Timeline,
    profile: Option<&AthleteProfileEntry>,
) -> Vec<ChartHistogram> {
    [ChartChannel::Cadence, ChartChannel::StrideLength]
        .into_iter()
        .filter_map(|channel| {
            let weighted_values: Vec<(f64, f64)> = samples
                .windows(2)
                .filter_map(|pair| {
                    let start = pair[0];
                    let end = pair[1];
                    let duration = end.timestamp_utc - start.timestamp_utc;
                    if duration <= 0 || duration as f64 > timeline::MAX_SAMPLE_INTERVAL_SECONDS {
                        return None;
                    }
                    let start_value = sample_channel_value(session, &start, profile, channel)?;
                    let end_value = sample_channel_value(session, &end, profile, channel)?;
                    let accepted_seconds = timeline
                        .running_intervals
                        .iter()
                        .map(|running| {
                            (end.timestamp_utc.min(running.end_timestamp)
                                - start.timestamp_utc.max(running.start_timestamp))
                            .max(0) as f64
                        })
                        .sum::<f64>();
                    (accepted_seconds > 0.0)
                        .then_some(((start_value + end_value) / 2.0, accepted_seconds))
                })
                .collect();
            histogram(
                channel,
                weighted_values,
                cadence_descriptor(session.sport.as_str(), profile).0,
            )
        })
        .collect()
}

fn sample_channel_value(
    session: &MetricSession,
    sample: &MetricSample,
    profile: Option<&AthleteProfileEntry>,
    channel: ChartChannel,
) -> Option<f64> {
    match channel {
        ChartChannel::Cadence => sample
            .raw_cadence
            .filter(|value| value.is_finite() && *value > 0.0)
            .and_then(|value| cadence_value(session.sport.as_str(), value, profile)),
        ChartChannel::StrideLength => sample
            .step_length_mm
            .filter(|value| value.is_finite() && *value > 0.0)
            .and_then(|value| (session.sport == "running").then_some(value / 10.0)),
        _ => None,
    }
}

fn histogram(
    channel: ChartChannel,
    weighted_values: Vec<(f64, f64)>,
    cadence_unit: Option<String>,
) -> Option<ChartHistogram> {
    const BIN_COUNT: usize = 10;
    if weighted_values.is_empty() {
        return None;
    }
    let minimum = weighted_values
        .iter()
        .map(|(value, _)| *value)
        .fold(f64::INFINITY, f64::min);
    let maximum = weighted_values
        .iter()
        .map(|(value, _)| *value)
        .fold(f64::NEG_INFINITY, f64::max);
    let (lower, upper) = if (maximum - minimum).abs() < f64::EPSILON {
        (minimum - 0.5, maximum + 0.5)
    } else {
        (minimum, maximum)
    };
    let width = (upper - lower) / BIN_COUNT as f64;
    let mut seconds = [0.0; BIN_COUNT];
    for (value, duration) in &weighted_values {
        let index = (((*value - lower) / width).floor() as usize).min(BIN_COUNT - 1);
        seconds[index] += duration;
    }
    Some(ChartHistogram {
        channel,
        unit: match channel {
            ChartChannel::Cadence => cadence_unit.unwrap_or_else(|| "source units".to_owned()),
            ChartChannel::StrideLength => "cm".to_owned(),
            _ => return None,
        },
        bins: seconds
            .into_iter()
            .enumerate()
            .map(|(index, seconds)| ChartHistogramBin {
                lower_bound: lower + width * index as f64,
                upper_bound: lower + width * (index + 1) as f64,
                seconds,
            })
            .collect(),
        accepted_seconds: weighted_values.iter().map(|(_, duration)| duration).sum(),
    })
}

fn channel_summaries(
    points: &[ChartPoint],
    raw_avg_step_length_mm: Option<f64>,
) -> Vec<ChartChannelSummary> {
    [
        ChartChannel::Pace,
        ChartChannel::HeartRate,
        ChartChannel::Elevation,
        ChartChannel::Cadence,
        ChartChannel::StrideLength,
    ]
    .into_iter()
    .filter_map(|channel| {
        let values: Vec<f64> = points
            .iter()
            .filter_map(|point| point_value(point, channel))
            .filter(|value| value.is_finite())
            .collect();
        let source_sample_count = values.len();
        if source_sample_count == 0 {
            return None;
        }
        let calculated_mean = values.iter().sum::<f64>() / source_sample_count as f64;
        let mean = if channel == ChartChannel::StrideLength {
            raw_avg_step_length_mm
                .filter(|value| value.is_finite() && *value > 0.0)
                .map_or(calculated_mean, |value| value / 10.0)
        } else {
            calculated_mean
        };
        Some(ChartChannelSummary {
            channel,
            mean,
            minimum: values.iter().copied().fold(f64::INFINITY, f64::min),
            maximum: values.iter().copied().fold(f64::NEG_INFINITY, f64::max),
            source_sample_count,
        })
    })
    .collect()
}

fn cadence_descriptor(
    sport: &str,
    profile: Option<&AthleteProfileEntry>,
) -> (Option<String>, Option<MetricOrigin>) {
    match (sport, profile.map(|profile| profile.cadence_unit)) {
        ("running", Some(CadenceUnit::Steps)) => {
            (Some("steps/min".to_owned()), Some(MetricOrigin::Calculated))
        }
        ("running", Some(CadenceUnit::Strides)) => {
            (Some("strides/min".to_owned()), Some(MetricOrigin::Recorded))
        }
        ("running", None) => (Some("strides/min".to_owned()), Some(MetricOrigin::Recorded)),
        ("walking", Some(CadenceUnit::Steps)) => {
            (Some("steps/min".to_owned()), Some(MetricOrigin::Recorded))
        }
        ("walking", Some(CadenceUnit::Strides)) => (
            Some("strides/min".to_owned()),
            Some(MetricOrigin::Calculated),
        ),
        ("walking", None) => (Some("steps/min".to_owned()), Some(MetricOrigin::Recorded)),
        _ => (None, None),
    }
}

fn cadence_value(sport: &str, raw: f64, profile: Option<&AthleteProfileEntry>) -> Option<f64> {
    match (sport, profile.map(|profile| profile.cadence_unit)) {
        ("running", Some(CadenceUnit::Steps)) => Some(raw * 2.0),
        ("running", Some(CadenceUnit::Strides) | None) => Some(raw),
        ("walking", Some(CadenceUnit::Steps) | None) => Some(raw),
        ("walking", Some(CadenceUnit::Strides)) => Some(raw / 2.0),
        _ => None,
    }
}

fn available_channels(points: &[ChartPoint]) -> Vec<ChartChannel> {
    [
        (
            ChartChannel::Pace,
            points
                .iter()
                .any(|point| point.pace_seconds_per_km.is_some()),
        ),
        (
            ChartChannel::HeartRate,
            points.iter().any(|point| point.heart_rate_bpm.is_some()),
        ),
        (
            ChartChannel::Elevation,
            points.iter().any(|point| point.elevation_m.is_some()),
        ),
        (
            ChartChannel::Cadence,
            points.iter().any(|point| point.cadence.is_some()),
        ),
        (
            ChartChannel::StrideLength,
            points.iter().any(|point| point.stride_length_cm.is_some()),
        ),
    ]
    .into_iter()
    .filter_map(|(channel, present)| present.then_some(channel))
    .collect()
}

fn chart_gaps(
    samples: &[MetricSample],
    points: &[ChartPoint],
    available: &[ChartChannel],
    timeline: &Timeline,
    session_start: i64,
) -> Vec<ChartGap> {
    let mut gaps = Vec::new();
    for pair in samples.windows(2).zip(points.windows(2)) {
        let ([sample_start, sample_end], [point_start, point_end]) = pair else {
            continue;
        };
        let duration = (sample_end.timestamp_utc - sample_start.timestamp_utc) as f64;
        if duration <= 0.0 {
            continue;
        }
        let start_elapsed = (sample_start.timestamp_utc - session_start) as f64;
        let end_elapsed = (sample_end.timestamp_utc - session_start) as f64;
        let kind = if interval_crosses_timer_pause(
            timeline,
            sample_start.timestamp_utc,
            sample_end.timestamp_utc,
        ) {
            Some(ChartGapKind::TimerPause)
        } else if duration > timeline::MAX_SAMPLE_INTERVAL_SECONDS {
            Some(ChartGapKind::Sensor)
        } else {
            None
        };
        if let Some(kind) = kind {
            push_gap(
                &mut gaps,
                ChartGap {
                    start_elapsed_seconds: start_elapsed,
                    end_elapsed_seconds: end_elapsed,
                    kind,
                    channels: available.to_vec(),
                },
            );
            continue;
        }

        let missing = available
            .iter()
            .copied()
            .filter(|channel| {
                !point_has_channel(point_start, *channel) || !point_has_channel(point_end, *channel)
            })
            .collect::<Vec<_>>();
        if !missing.is_empty() {
            push_gap(
                &mut gaps,
                ChartGap {
                    start_elapsed_seconds: start_elapsed,
                    end_elapsed_seconds: end_elapsed,
                    kind: ChartGapKind::Sensor,
                    channels: missing,
                },
            );
        }
    }
    gaps
}

fn point_has_channel(point: &ChartPoint, channel: ChartChannel) -> bool {
    match channel {
        ChartChannel::Pace => point.pace_seconds_per_km.is_some(),
        ChartChannel::HeartRate => point.heart_rate_bpm.is_some(),
        ChartChannel::Elevation => point.elevation_m.is_some(),
        ChartChannel::Cadence => point.cadence.is_some(),
        ChartChannel::StrideLength => point.stride_length_cm.is_some(),
    }
}

fn interval_crosses_timer_pause(timeline: &Timeline, start: i64, end: i64) -> bool {
    if !timeline.resolved || end <= start {
        return false;
    }
    let total = (end - start) as f64;
    let running: f64 = timeline
        .running_intervals
        .iter()
        .map(|window| {
            let overlap_start = start.max(window.start_timestamp);
            let overlap_end = end.min(window.end_timestamp);
            (overlap_end - overlap_start).max(0) as f64
        })
        .sum();
    running + timeline::TIMER_TOLERANCE_SECONDS < total
}

fn push_gap(gaps: &mut Vec<ChartGap>, gap: ChartGap) {
    if let Some(last) = gaps.last_mut()
        && last.kind == gap.kind
        && last.channels == gap.channels
        && gap.start_elapsed_seconds <= last.end_elapsed_seconds
    {
        last.end_elapsed_seconds = last.end_elapsed_seconds.max(gap.end_elapsed_seconds);
    } else {
        gaps.push(gap);
    }
}

fn downsample(points: &[ChartPoint], max_points: usize) -> Vec<ChartPoint> {
    if points.len() <= max_points {
        return points.to_vec();
    }

    // Keep the endpoints and choose one locally representative point per
    // bucket. The score favors peaks and troughs across every available
    // channel instead of simply dropping every nth sample.
    let interior_count = points.len() - 2;
    let bucket_count = max_points - 2;
    let scales = channel_scales(points);
    let mut selected = Vec::with_capacity(max_points);
    selected.push(0);
    for bucket in 0..bucket_count {
        let start = 1 + bucket * interior_count / bucket_count;
        let end = 1 + (bucket + 1) * interior_count / bucket_count;
        let index = (start..end)
            .max_by(|left, right| {
                point_importance(points, *left, &scales)
                    .total_cmp(&point_importance(points, *right, &scales))
            })
            .unwrap_or(start);
        selected.push(index);
    }
    selected.push(points.len() - 1);
    selected.sort_unstable();
    selected
        .into_iter()
        .map(|index| points[index].clone())
        .collect()
}

fn channel_scales(points: &[ChartPoint]) -> [f64; 5] {
    [
        ChartChannel::Pace,
        ChartChannel::HeartRate,
        ChartChannel::Elevation,
        ChartChannel::Cadence,
        ChartChannel::StrideLength,
    ]
    .map(|channel| {
        let values = points
            .iter()
            .filter_map(|point| point_value(point, channel));
        let (min, max) = values.fold((f64::INFINITY, f64::NEG_INFINITY), |(min, max), value| {
            (min.min(value), max.max(value))
        });
        (max - min).max(1.0)
    })
}

fn point_importance(points: &[ChartPoint], index: usize, scales: &[f64; 5]) -> f64 {
    let Some(previous) = points.get(index.wrapping_sub(1)) else {
        return 0.0;
    };
    let Some(current) = points.get(index) else {
        return 0.0;
    };
    let Some(next) = points.get(index + 1) else {
        return 0.0;
    };
    if is_gap_boundary(previous, current, next) {
        return f64::INFINITY;
    }
    [
        ChartChannel::Pace,
        ChartChannel::HeartRate,
        ChartChannel::Elevation,
        ChartChannel::Cadence,
        ChartChannel::StrideLength,
    ]
    .into_iter()
    .enumerate()
    .filter_map(|(channel_index, channel)| {
        let current = point_value(current, channel)?;
        let previous = point_value(previous, channel)?;
        let next = point_value(next, channel)?;
        Some((current - (previous + next) / 2.0).abs() / scales[channel_index])
    })
    .fold(0.0, f64::max)
}

fn is_gap_boundary(previous: &ChartPoint, current: &ChartPoint, next: &ChartPoint) -> bool {
    [
        ChartChannel::Pace,
        ChartChannel::HeartRate,
        ChartChannel::Elevation,
        ChartChannel::Cadence,
        ChartChannel::StrideLength,
    ]
    .into_iter()
    .any(|channel| {
        !point_has_channel(current, channel)
            && (point_has_channel(previous, channel) || point_has_channel(next, channel))
    })
}

fn point_value(point: &ChartPoint, channel: ChartChannel) -> Option<f64> {
    match channel {
        ChartChannel::Pace => point.pace_seconds_per_km,
        ChartChannel::HeartRate => point.heart_rate_bpm,
        ChartChannel::Elevation => point.elevation_m,
        ChartChannel::Cadence => point.cadence,
        ChartChannel::StrideLength => point.stride_length_cm,
    }
}

#[cfg(test)]
mod tests {
    use super::super::load::{AthleteProfileEntry, CadenceUnit};
    use super::super::{LapRecord, MetricSample, MetricSession, MetricTimerEvent};
    use super::{ChartChannel, ChartGapKind, build_chart_data};

    fn profile() -> AthleteProfileEntry {
        AthleteProfileEntry {
            effective_date: "2026-01-01".to_owned(),
            resting_hr_bpm: 50,
            max_hr_bpm: 190,
            zone1_max_bpm: 100,
            zone2_max_bpm: 120,
            zone3_max_bpm: 140,
            zone4_max_bpm: 160,
            cadence_unit: CadenceUnit::Steps,
        }
    }

    fn session() -> MetricSession {
        MetricSession {
            source_session_id: "session".to_owned(),
            activity_id: "activity".to_owned(),
            local_date: "2026-01-01".to_owned(),
            sport: "running".to_owned(),
            start_time_utc: 1_000,
            end_time_utc: 1_020,
            distance_m: Some(60.0),
            timer_seconds: Some(20.0),
            elapsed_seconds: Some(20.0),
            session_rpe: None,
            raw_avg_cadence: Some(80.0),
            raw_avg_step_length_mm: None,
            lap_distances_m: Vec::new(),
        }
    }

    #[test]
    fn downsampling_preserves_endpoints_and_channel_peaks() {
        let session = MetricSession {
            source_session_id: "session".to_owned(),
            activity_id: "activity".to_owned(),
            local_date: "2026-01-01".to_owned(),
            sport: "running".to_owned(),
            start_time_utc: 0,
            end_time_utc: 5,
            distance_m: Some(10.0),
            timer_seconds: Some(5.0),
            elapsed_seconds: Some(5.0),
            session_rpe: None,
            raw_avg_cadence: None,
            raw_avg_step_length_mm: None,
            lap_distances_m: Vec::new(),
        };
        let samples = (0..=5)
            .map(|timestamp| MetricSample {
                timestamp_utc: timestamp,
                heart_rate_bpm: Some(120),
                speed_mps: Some(if timestamp == 4 { 10.0 } else { 2.0 }),
                raw_cadence: None,
                step_length_mm: None,
                altitude_m: Some(100.0),
                position_lat_semicircles: None,
                position_long_semicircles: None,
                distance_m: None,
            })
            .collect::<Vec<_>>();
        let result = build_chart_data(
            &session,
            &samples,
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
            &[],
            None,
            3,
        );

        assert!(result.downsampled);
        assert_eq!(result.display_sample_count, 3);
        assert_eq!(result.points.first().unwrap().elapsed_seconds, 0.0);
        assert_eq!(result.points.last().unwrap().elapsed_seconds, 5.0);
        assert!(
            result
                .points
                .iter()
                .any(|point| point.pace_seconds_per_km == Some(100.0))
        );
    }

    #[test]
    fn downsampling_preserves_stride_length_extrema() {
        let mut data = session();
        data.end_time_utc = 1_005;
        let samples = [1_000.0, 1_100.0, 900.0, 1_480.0, 1_050.0, 1_080.0]
            .into_iter()
            .enumerate()
            .map(|(offset, step_length_mm)| MetricSample {
                timestamp_utc: 1_000 + offset as i64,
                heart_rate_bpm: Some(120),
                speed_mps: Some(4.0),
                raw_cadence: Some(80.0),
                step_length_mm: Some(step_length_mm),
                altitude_m: Some(100.0),
                position_lat_semicircles: None,
                position_long_semicircles: None,
                distance_m: None,
            })
            .collect::<Vec<_>>();

        let result = build_chart_data(&data, &samples, &[], &[], Some(&profile()), 3);

        assert!(
            result
                .points
                .iter()
                .any(|point| point.stride_length_cm == Some(148.0))
        );
    }

    #[test]
    fn marks_timer_pauses_without_compressing_elapsed_time() {
        let session = MetricSession {
            source_session_id: "session".to_owned(),
            activity_id: "activity".to_owned(),
            local_date: "2026-01-01".to_owned(),
            sport: "running".to_owned(),
            start_time_utc: 0,
            end_time_utc: 20,
            distance_m: Some(60.0),
            timer_seconds: Some(15.0),
            elapsed_seconds: Some(20.0),
            session_rpe: None,
            raw_avg_cadence: None,
            raw_avg_step_length_mm: None,
            lap_distances_m: Vec::new(),
        };
        let samples = (0..=20)
            .step_by(5)
            .map(|timestamp| MetricSample {
                timestamp_utc: timestamp,
                heart_rate_bpm: Some(120),
                speed_mps: Some(3.0),
                raw_cadence: None,
                step_length_mm: None,
                altitude_m: Some(100.0),
                position_lat_semicircles: None,
                position_long_semicircles: None,
                distance_m: None,
            })
            .collect::<Vec<_>>();
        let result = build_chart_data(
            &session,
            &samples,
            &[
                MetricTimerEvent {
                    timestamp_utc: 0,
                    event_type: "start".to_owned(),
                },
                MetricTimerEvent {
                    timestamp_utc: 5,
                    event_type: "stop_all".to_owned(),
                },
                MetricTimerEvent {
                    timestamp_utc: 10,
                    event_type: "start".to_owned(),
                },
                MetricTimerEvent {
                    timestamp_utc: 20,
                    event_type: "stop_all".to_owned(),
                },
            ],
            &[],
            None,
            100,
        );

        assert_eq!(result.points.len(), 5);
        assert!(result.gaps.iter().any(|gap| {
            gap.kind == ChartGapKind::TimerPause
                && gap.start_elapsed_seconds == 5.0
                && gap.end_elapsed_seconds == 10.0
        }));
    }

    #[test]
    fn downsampling_keeps_a_null_boundary_for_a_channel_gap() {
        let mut data = session();
        data.end_time_utc = 1_100;
        let samples = (0..=100)
            .map(|offset| MetricSample {
                timestamp_utc: 1_000 + offset,
                heart_rate_bpm: (offset != 53).then_some(120),
                speed_mps: Some(3.0 + offset as f64 * 0.001),
                raw_cadence: None,
                step_length_mm: None,
                altitude_m: None,
                position_lat_semicircles: None,
                position_long_semicircles: None,
                distance_m: None,
            })
            .collect::<Vec<_>>();

        let result = build_chart_data(&data, &samples, &[], &[], None, 10);

        assert_eq!(result.display_sample_count, 10);
        assert!(
            result
                .points
                .iter()
                .any(|point| { point.elapsed_seconds == 53.0 && point.heart_rate_bpm.is_none() })
        );
    }

    #[test]
    fn leaves_unsupported_sport_cadence_source_only() {
        let mut session = session();
        session.sport = "cycling".to_owned();
        let samples = vec![MetricSample {
            timestamp_utc: 1_000,
            heart_rate_bpm: Some(120),
            speed_mps: Some(3.0),
            raw_cadence: Some(90.0),
            step_length_mm: None,
            altitude_m: None,
            position_lat_semicircles: None,
            position_long_semicircles: None,
            distance_m: None,
        }];

        let result = build_chart_data(&session, &samples, &[], &[], Some(&profile()), 100);

        assert_eq!(result.cadence_unit, None);
        assert_eq!(result.points[0].cadence, None);
    }

    #[test]
    fn projects_recorded_step_length_in_centimetres_without_estimating_from_cadence() {
        let samples = vec![MetricSample {
            timestamp_utc: 1_000,
            heart_rate_bpm: Some(100),
            speed_mps: Some(10.0),
            raw_cadence: Some(10.0),
            step_length_mm: Some(1_100.0),
            altitude_m: Some(10.0),
            position_lat_semicircles: None,
            position_long_semicircles: None,
            distance_m: None,
        }];

        let result = build_chart_data(&session(), &samples, &[], &[], Some(&profile()), 100);
        let encoded = serde_json::to_value(&result.points[0]).expect("chart point serializes");

        assert_eq!(encoded["strideLengthCm"], 110.0);
    }

    #[test]
    fn uses_recorded_session_mean_and_full_source_max_for_stride_summary() {
        let mut data = session();
        data.raw_avg_step_length_mm = Some(1_100.0);
        data.end_time_utc = 1_001;
        let samples = [1_000.0, 1_480.0].map(|step_length_mm| MetricSample {
            timestamp_utc: if step_length_mm == 1_000.0 {
                1_000
            } else {
                1_001
            },
            heart_rate_bpm: None,
            speed_mps: None,
            raw_cadence: None,
            step_length_mm: Some(step_length_mm),
            altitude_m: None,
            position_lat_semicircles: None,
            position_long_semicircles: None,
            distance_m: None,
        });

        let result = build_chart_data(&data, &samples, &[], &[], None, 100);
        let summary = result
            .summaries
            .iter()
            .find(|summary| summary.channel == ChartChannel::StrideLength)
            .expect("stride summary");

        assert_eq!(summary.mean, 110.0);
        assert_eq!(summary.maximum, 148.0);
        assert_eq!(summary.source_sample_count, 2);
        assert!(
            result
                .provenance
                .inputs
                .contains(&"field:step_length".to_owned())
        );
        assert!(
            result
                .provenance
                .inputs
                .contains(&"field:avg_step_length".to_owned())
        );
    }

    #[test]
    fn histograms_use_full_valid_running_intervals_without_bridging_missing_values() {
        let mut data = session();
        data.start_time_utc = 0;
        data.end_time_utc = 4;
        data.timer_seconds = Some(4.0);
        data.elapsed_seconds = Some(4.0);
        let samples = (0..=4)
            .map(|timestamp| MetricSample {
                timestamp_utc: timestamp,
                heart_rate_bpm: None,
                speed_mps: None,
                raw_cadence: Some(80.0 + timestamp as f64),
                step_length_mm: (timestamp != 2).then_some(1_000.0 + timestamp as f64 * 100.0),
                altitude_m: None,
                position_lat_semicircles: None,
                position_long_semicircles: None,
                distance_m: None,
            })
            .collect::<Vec<_>>();
        let timer_events = [
            MetricTimerEvent {
                timestamp_utc: 0,
                event_type: "start".to_owned(),
            },
            MetricTimerEvent {
                timestamp_utc: 4,
                event_type: "stop_all".to_owned(),
            },
        ];

        let result = build_chart_data(&data, &samples, &timer_events, &[], Some(&profile()), 2);
        let cadence = result
            .histograms
            .iter()
            .find(|histogram| histogram.channel == ChartChannel::Cadence)
            .expect("cadence histogram");
        let stride = result
            .histograms
            .iter()
            .find(|histogram| histogram.channel == ChartChannel::StrideLength)
            .expect("stride histogram");

        assert_eq!(cadence.accepted_seconds, 4.0);
        assert_eq!(stride.accepted_seconds, 2.0);
        assert_eq!(cadence.bins.iter().map(|bin| bin.seconds).sum::<f64>(), 4.0);
        assert_eq!(stride.bins.iter().map(|bin| bin.seconds).sum::<f64>(), 2.0);
    }

    #[test]
    fn projects_recorded_channels_without_filling_a_sensor_gap() {
        let samples = vec![
            MetricSample {
                timestamp_utc: 1_000,
                heart_rate_bpm: Some(100),
                speed_mps: Some(2.0),
                raw_cadence: Some(80.0),
                step_length_mm: None,
                altitude_m: Some(10.0),
                position_lat_semicircles: None,
                position_long_semicircles: None,
                distance_m: None,
            },
            MetricSample {
                timestamp_utc: 1_005,
                heart_rate_bpm: Some(110),
                speed_mps: Some(4.0),
                raw_cadence: Some(90.0),
                step_length_mm: None,
                altitude_m: Some(12.0),
                position_lat_semicircles: None,
                position_long_semicircles: None,
                distance_m: None,
            },
            MetricSample {
                timestamp_utc: 1_015,
                heart_rate_bpm: Some(120),
                speed_mps: None,
                raw_cadence: None,
                step_length_mm: None,
                altitude_m: Some(14.0),
                position_lat_semicircles: None,
                position_long_semicircles: None,
                distance_m: None,
            },
            MetricSample {
                timestamp_utc: 1_020,
                heart_rate_bpm: Some(130),
                speed_mps: Some(3.0),
                raw_cadence: Some(88.0),
                step_length_mm: None,
                altitude_m: Some(15.0),
                position_lat_semicircles: None,
                position_long_semicircles: None,
                distance_m: None,
            },
        ];
        let result = build_chart_data(
            &session(),
            &samples,
            &[
                MetricTimerEvent {
                    timestamp_utc: 1_000,
                    event_type: "start".to_owned(),
                },
                MetricTimerEvent {
                    timestamp_utc: 1_020,
                    event_type: "stop_all".to_owned(),
                },
            ],
            &[LapRecord {
                ordinal: 0,
                start_time_utc: Some(1_000),
                end_time_utc: Some(1_010),
                distance_m: Some(30.0),
                timer_seconds: Some(10.0),
                avg_speed_mps: Some(3.0),
            }],
            Some(&profile()),
            100,
        );

        assert_eq!(result.points.len(), 4);
        assert_eq!(result.points[0].elapsed_seconds, 0.0);
        assert_eq!(result.points[0].pace_seconds_per_km, Some(500.0));
        assert_eq!(result.points[0].cadence, Some(160.0));
        assert_eq!(result.points[2].pace_seconds_per_km, None);
        assert_eq!(result.cadence_unit.as_deref(), Some("steps/min"));
        assert!(result.gaps.iter().any(|gap| {
            gap.kind == ChartGapKind::Sensor
                && gap.channels.contains(&ChartChannel::Pace)
                && gap.start_elapsed_seconds == 5.0
                && gap.end_elapsed_seconds == 15.0
        }));
        assert!(result.gaps.iter().any(|gap| {
            gap.kind == ChartGapKind::Sensor
                && gap.channels.contains(&ChartChannel::Pace)
                && gap.start_elapsed_seconds == 15.0
                && gap.end_elapsed_seconds == 20.0
        }));
        assert_eq!(result.laps[0].start_elapsed_seconds, Some(0.0));
    }
}
