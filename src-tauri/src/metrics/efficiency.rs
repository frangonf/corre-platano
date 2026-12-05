//! Selected-segment efficiency, cardiac cost, decoupling and efforts.
//!
//! Fixed eligibility gates (S2 decision record D3): segment ≥ 20 minutes,
//! ≥ 95% common speed+HR coverage, no timer pauses. No automatic segment
//! suggestion: the owner selects the segment (whole session by default).

use super::timeline::{ChannelInterval, Timeline};
use super::{
    EFFICIENCY_METHOD, EFFICIENCY_VERSION, MetricCoverage, MetricOrigin, MetricProvenance,
    MetricQualityFlag, MetricResult, MetricResultBuilder, MetricSession, input_ref,
};

pub const MIN_SEGMENT_SECONDS: f64 = 20.0 * 60.0;
pub const MIN_COMMON_COVERAGE: f64 = 0.95;

#[derive(Clone, Copy, Debug)]
pub struct Segment {
    pub start_timestamp: i64,
    pub end_timestamp: i64,
}

/// Overlap of two sorted interval lists, returning merged durations with
/// both channels' endpoint values rescaled onto the overlap.
fn clip_channel_interval(interval: ChannelInterval, segment: Segment) -> Option<ChannelInterval> {
    let start = interval.start_timestamp.max(segment.start_timestamp);
    let end = interval.end_timestamp.min(segment.end_timestamp);
    if end <= start {
        return None;
    }
    let full = (interval.end_timestamp - interval.start_timestamp) as f64;
    let start_fraction = (start - interval.start_timestamp) as f64 / full;
    let end_fraction = (end - interval.start_timestamp) as f64 / full;
    let values = interval.start_value.map(|(a, b)| {
        let slope = b - a;
        (a + slope * start_fraction, a + slope * end_fraction)
    });
    Some(ChannelInterval {
        start_timestamp: start,
        end_timestamp: end,
        duration_seconds: (end - start) as f64,
        start_value: values,
    })
}

fn common_intervals(hr: &[ChannelInterval], speed: &[ChannelInterval]) -> Vec<(f64, f64, f64)> {
    // (duration, mean-ish weight start HR, speed) handled by exact
    // intersection: overlap duration, overlap HR mean, overlap speed mean.
    let mut common = Vec::new();
    for h in hr {
        for s in speed {
            let start = h.start_timestamp.max(s.start_timestamp);
            let end = h.end_timestamp.min(s.end_timestamp);
            if end <= start {
                continue;
            }
            let duration = (end - start) as f64;
            let h_full = (h.end_timestamp - h.start_timestamp) as f64;
            let s_full = (s.end_timestamp - s.start_timestamp) as f64;
            let h_slope = (h.start_value.map(|(a, b)| b - a).unwrap_or(0.0)) / h_full;
            let s_slope = (s.start_value.map(|(a, b)| b - a).unwrap_or(0.0)) / s_full;
            let h_start = h
                .start_value
                .map(|(a, _)| a + h_slope * (start - h.start_timestamp) as f64)
                .unwrap_or(0.0);
            let s_start = s
                .start_value
                .map(|(a, _)| a + s_slope * (start - s.start_timestamp) as f64)
                .unwrap_or(0.0);
            let h_end = h_start + h_slope * duration;
            let s_end = s_start + s_slope * duration;
            common.push((duration, (h_start + h_end) / 2.0, (s_start + s_end) / 2.0));
        }
    }
    common
}

/// Duration-weighted mean HR (bpm) and speed (m/min) over identical accepted
/// intervals within the segment.
pub struct SegmentAverages {
    pub mean_hr_bpm: f64,
    pub mean_speed_m_per_min: f64,
    pub covered_seconds: f64,
}

pub fn segment_averages(timeline: &Timeline, segment: Segment) -> Option<SegmentAverages> {
    let hr: Vec<ChannelInterval> = timeline
        .hr_intervals
        .iter()
        .copied()
        .filter_map(|interval| clip_channel_interval(interval, segment))
        .filter(|interval| interval.start_value.is_some())
        .collect();
    let speed: Vec<ChannelInterval> = timeline
        .speed_intervals
        .iter()
        .copied()
        .filter_map(|interval| clip_channel_interval(interval, segment))
        .filter(|interval| interval.start_value.is_some())
        .collect();
    if hr.is_empty() || speed.is_empty() {
        return None;
    }
    let common = common_intervals(&hr, &speed);
    let total: f64 = common.iter().map(|(duration, _, _)| duration).sum();
    if total <= 0.0 {
        return None;
    }
    let hr_sum: f64 = common.iter().map(|(d, hr, _)| d * hr).sum();
    let speed_sum: f64 = common.iter().map(|(d, _, sp)| d * sp).sum();
    Some(SegmentAverages {
        mean_hr_bpm: hr_sum / total,
        mean_speed_m_per_min: speed_sum / total * 60.0,
        covered_seconds: total,
    })
}

fn segment_contains_no_pause(timeline: &Timeline, segment: Segment) -> bool {
    let covered: f64 = timeline
        .running_intervals
        .iter()
        .filter_map(|window| {
            let start = window.start_timestamp.max(segment.start_timestamp);
            let end = window.end_timestamp.min(segment.end_timestamp);
            (end > start).then_some((end - start) as f64)
        })
        .sum();
    let segment_seconds = (segment.end_timestamp - segment.start_timestamp) as f64;
    timeline.resolved
        && (covered - segment_seconds).abs() <= super::timeline::TIMER_TOLERANCE_SECONDS
}

fn whole_session_segment(session: &MetricSession) -> Segment {
    Segment {
        start_timestamp: session.start_time_utc,
        end_timestamp: session.end_time_utc,
    }
}

fn segment_inputs(session: &MetricSession, segment: Option<Segment>) -> Vec<String> {
    let mut inputs = vec![
        input_ref("activity", &session.activity_id),
        input_ref("session", &session.source_session_id),
    ];
    if let Some(segment) = segment {
        inputs.push(format!(
            "segment:{}-{}",
            segment.start_timestamp, segment.end_timestamp
        ));
    }
    inputs
}

fn efficiency_builder(session: &MetricSession, segment: Option<Segment>) -> MetricResultBuilder {
    MetricResultBuilder::new(
        "efficiency_factor",
        "Efficiency factor",
        "m/beat",
        MetricOrigin::Calculated,
        MetricProvenance::new(
            EFFICIENCY_METHOD,
            EFFICIENCY_VERSION,
            segment_inputs(session, segment),
        ),
    )
}

/// Efficiency factor: duration-weighted mean speed (m/min) divided by
/// duration-weighted mean HR (bpm) over identical accepted intervals.
pub fn efficiency_factor(
    session: &MetricSession,
    timeline: &Timeline,
    segment: Option<Segment>,
) -> MetricResult {
    let builder = efficiency_builder(session, segment);
    let segment = segment.unwrap_or_else(|| whole_session_segment(session));
    let segment_seconds = (segment.end_timestamp - segment.start_timestamp) as f64;
    if segment_seconds < MIN_SEGMENT_SECONDS {
        return builder.unavailable(format!(
            "segment shorter than the 20 minute minimum ({segment_seconds:.0} s)"
        ));
    }
    if !timeline.resolved {
        return builder.unavailable("no resolved running timeline for this session");
    }
    if !segment_contains_no_pause(timeline, segment) {
        return builder.unavailable("segment contains timer pauses");
    }
    let Some(averages) = segment_averages(timeline, segment) else {
        return builder.unavailable("no common speed and heart-rate intervals in the segment");
    };
    let coverage = MetricCoverage {
        covered_seconds: averages.covered_seconds,
        total_seconds: segment_seconds,
    };
    if coverage.ratio() < MIN_COMMON_COVERAGE {
        return builder.unavailable(format!(
            "common speed/HR coverage {:.1}% below the 95% gate",
            coverage.ratio() * 100.0
        ));
    }
    if averages.mean_hr_bpm <= 0.0 {
        return builder.unavailable("non-positive mean heart rate in the segment");
    }
    let mut flags = Vec::new();
    if timeline.assumed_unpaused {
        flags.push(MetricQualityFlag::AssumedUnpausedTimeline);
    }
    builder.value(
        averages.mean_speed_m_per_min / averages.mean_hr_bpm,
        Some(coverage),
        flags,
    )
}

/// Cardiac cost: integrated HR (beats) divided by identified distance (km).
/// Incomplete HR coverage stays explicit.
pub fn cardiac_cost(
    session: &MetricSession,
    timeline: &Timeline,
    identified_distance_m: Option<f64>,
) -> MetricResult {
    let builder = MetricResultBuilder::new(
        "cardiac_cost",
        "Cardiac cost",
        "beats/km",
        MetricOrigin::Calculated,
        MetricProvenance::new(
            EFFICIENCY_METHOD,
            EFFICIENCY_VERSION,
            vec![
                input_ref("activity", &session.activity_id),
                input_ref("session", &session.source_session_id),
            ],
        ),
    );
    let Some(distance_m) = identified_distance_m.filter(|value| *value > 0.0) else {
        return builder.unavailable("no identified positive distance for this session");
    };
    if !timeline.resolved {
        return builder.unavailable("no resolved running timeline for this session");
    }
    let beats: f64 = timeline
        .hr_intervals
        .iter()
        .map(|interval| {
            interval
                .start_value
                .map(|(a, b)| (a + b) / 2.0)
                .unwrap_or(0.0)
                * interval.duration_seconds
                / 60.0
        })
        .sum();
    if beats <= 0.0 {
        return builder.unavailable("no accepted heart-rate intervals for this session");
    }
    let covered: f64 = timeline
        .hr_intervals
        .iter()
        .map(|interval| interval.duration_seconds)
        .sum();
    let coverage = MetricCoverage {
        covered_seconds: covered,
        total_seconds: timeline.active_seconds,
    };
    let mut flags = Vec::new();
    if coverage.ratio() < MIN_COMMON_COVERAGE {
        flags.push(MetricQualityFlag::InsufficientCoverage);
    }
    if timeline.assumed_unpaused {
        flags.push(MetricQualityFlag::AssumedUnpausedTimeline);
    }
    builder.value(beats / (distance_m / 1000.0), Some(coverage), flags)
}

/// HR decoupling over equal elapsed-time halves of the segment:
/// `100·(EF_first − EF_second)/EF_first`.
pub fn decoupling(
    session: &MetricSession,
    timeline: &Timeline,
    segment: Option<Segment>,
) -> MetricResult {
    let builder = MetricResultBuilder::new(
        "hr_decoupling",
        "HR decoupling",
        "%",
        MetricOrigin::Calculated,
        MetricProvenance::new(
            EFFICIENCY_METHOD,
            EFFICIENCY_VERSION,
            segment_inputs(session, segment),
        ),
    );
    let segment = segment.unwrap_or_else(|| whole_session_segment(session));
    let segment_seconds = (segment.end_timestamp - segment.start_timestamp) as f64;
    if segment_seconds < MIN_SEGMENT_SECONDS {
        return builder.unavailable(format!(
            "segment shorter than the 20 minute minimum ({segment_seconds:.0} s)"
        ));
    }
    let midpoint = segment.start_timestamp + (segment.end_timestamp - segment.start_timestamp) / 2;
    let halves = [
        Segment {
            start_timestamp: segment.start_timestamp,
            end_timestamp: midpoint,
        },
        Segment {
            start_timestamp: midpoint,
            end_timestamp: segment.end_timestamp,
        },
    ];
    let mut efficiencies = [0.0f64; 2];
    let mut covered_seconds = 0.0;
    for (index, half) in halves.iter().enumerate() {
        let Some(averages) = segment_averages(timeline, *half) else {
            return builder
                .unavailable("a segment half has no common speed and heart-rate intervals");
        };
        let coverage = MetricCoverage {
            covered_seconds: averages.covered_seconds,
            total_seconds: (half.end_timestamp - half.start_timestamp) as f64,
        };
        if coverage.ratio() < MIN_COMMON_COVERAGE {
            return builder
                .unavailable("a segment half is below the 95% common speed/HR coverage gate");
        }
        if averages.mean_hr_bpm <= 0.0 {
            return builder.unavailable("non-positive mean heart rate in a segment half");
        }
        covered_seconds += averages.covered_seconds;
        efficiencies[index] = averages.mean_speed_m_per_min / averages.mean_hr_bpm;
    }
    if !segment_contains_no_pause(timeline, segment) {
        return builder.unavailable("segment contains timer pauses");
    }
    if efficiencies[0] <= 0.0 {
        return builder.unavailable("non-positive first-half efficiency");
    }
    let mut flags = Vec::new();
    if timeline.assumed_unpaused {
        flags.push(MetricQualityFlag::AssumedUnpausedTimeline);
    }
    builder.value(
        100.0 * (efficiencies[0] - efficiencies[1]) / efficiencies[0],
        Some(MetricCoverage {
            covered_seconds,
            total_seconds: segment_seconds,
        }),
        flags,
    )
}

/// Fastest recorded lap by average speed — a recorded fact, not a rolling
/// best effort. Only laps with an average speed and a positive duration
/// qualify; source attribution stays on the lap records.
pub fn fastest_recorded_lap(session: &MetricSession, laps: &[super::LapRecord]) -> MetricResult {
    let builder = MetricResultBuilder::new(
        "fastest_recorded_lap",
        "Fastest recorded lap",
        "m/s",
        MetricOrigin::Recorded,
        MetricProvenance::new(
            EFFICIENCY_METHOD,
            EFFICIENCY_VERSION,
            vec![
                input_ref("activity", &session.activity_id),
                input_ref("session", &session.source_session_id),
            ],
        ),
    );
    if session.sport != "running" {
        return builder.unavailable("recorded lap bests are running-scoped");
    }
    let best = laps
        .iter()
        .filter(|lap| lap.avg_speed_mps.is_some_and(|speed| speed > 0.0))
        .filter(|lap| lap.timer_seconds.is_some_and(|seconds| seconds > 0.0))
        .max_by(|a, b| {
            a.avg_speed_mps
                .unwrap_or(0.0)
                .total_cmp(&b.avg_speed_mps.unwrap_or(0.0))
        });
    match best {
        Some(lap) => builder.value(lap.avg_speed_mps.unwrap_or(0.0), None, Vec::new()),
        None => builder.unavailable("no recorded lap with average speed and duration"),
    }
}

/// Maximum mean speed held for fixed durations from an eligible distance
/// pipeline. Returned per duration in seconds; empty when ineligible.
pub fn duration_efforts(
    session: &MetricSession,
    timeline: &Timeline,
    reconstruction: Option<&super::distance::DistanceResult>,
    durations_seconds: &[f64],
) -> Vec<MetricResult> {
    let builder = MetricResultBuilder::new(
        "duration_effort",
        "Duration effort",
        "m/s",
        MetricOrigin::Estimated,
        MetricProvenance::new(
            EFFICIENCY_METHOD,
            EFFICIENCY_VERSION,
            vec![
                input_ref("activity", &session.activity_id),
                input_ref("session", &session.source_session_id),
            ],
        ),
    );
    let Some(reconstruction) = reconstruction.filter(|result| result.eligible_for_records) else {
        return vec![builder.unavailable("distance reconstruction is not eligible for records")];
    };
    let mut flags = if reconstruction.recorded_samples {
        Vec::new()
    } else {
        vec![MetricQualityFlag::ReconstructedInputs]
    };
    if timeline.assumed_unpaused {
        flags.push(MetricQualityFlag::AssumedUnpausedTimeline);
    }
    durations_seconds
        .iter()
        .map(
            |duration| match max_mean_speed(&reconstruction.intervals, *duration) {
                Some(speed) => builder.value(
                    speed,
                    Some(MetricCoverage {
                        covered_seconds: *duration,
                        total_seconds: *duration,
                    }),
                    flags.clone(),
                ),
                None => builder.unavailable(format!(
                    "no continuous reconstructed window of {duration:.0} s"
                )),
            },
        )
        .collect()
}

fn max_mean_speed(
    intervals: &[super::distance::DistanceInterval],
    duration_seconds: f64,
) -> Option<f64> {
    if intervals.is_empty() {
        return None;
    }
    // Sliding accumulation over accepted distance intervals: each window
    // covers `duration_seconds` of accepted time; mean speed is distance
    // over time within the window (window edges split proportionally).
    let mut best: Option<f64> = None;
    for start_index in 0..intervals.len() {
        if intervals[start_index].source == "gap" {
            continue;
        }
        let start_time = intervals[start_index].start_timestamp as f64;
        let window_end = start_time + duration_seconds;
        let mut distance = 0.0;
        let mut time = 0.0;
        let mut previous_end = intervals[start_index].start_timestamp;
        for interval in &intervals[start_index..] {
            if interval.source == "gap" || interval.start_timestamp != previous_end {
                break;
            }
            let interval_start = interval.start_timestamp as f64;
            let interval_end = interval.end_timestamp as f64;
            if interval_start >= window_end {
                break;
            }
            let clipped_end = interval_end.min(window_end);
            if clipped_end <= interval_start {
                continue;
            }
            let fraction = (clipped_end - interval_start) / (interval_end - interval_start);
            distance += interval.distance_m * fraction;
            time += clipped_end - interval_start;
            previous_end = interval.end_timestamp;
        }
        if time >= duration_seconds {
            let speed = distance / time;
            best = Some(match best {
                Some(current) if current >= speed => current,
                _ => speed,
            });
        }
    }
    best
}
