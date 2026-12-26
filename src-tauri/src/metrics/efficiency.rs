//! Selected-segment efficiency, cardiac cost, decoupling and efforts.
//!
//! Fixed eligibility gates (S2 decision record D3): segment ≥ 20 minutes,
//! ≥ 95% common speed+HR coverage, no timer pauses. No automatic segment
//! suggestion: the owner selects the segment (whole session by default).

use super::MetricIssue;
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
    // Each channel is sorted and non-overlapping after timeline construction.
    // Once an interval ends it cannot overlap any later interval in the other channel.
    let mut common = Vec::new();
    let (mut i, mut j) = (0, 0);
    while let (Some(h), Some(s)) = (hr.get(i), speed.get(j)) {
        let start = h.start_timestamp.max(s.start_timestamp);
        let end = h.end_timestamp.min(s.end_timestamp);
        if h.end_timestamp == end {
            i += 1;
        }
        if s.end_timestamp == end {
            j += 1;
        }
        if end > start {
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
        return builder.unavailable(MetricIssue::ShortSegment {
            seconds: segment_seconds,
        });
    }
    if !timeline.resolved {
        return builder.unavailable(MetricIssue::NoTimeline);
    }
    if !segment_contains_no_pause(timeline, segment) {
        return builder.unavailable(MetricIssue::Paused);
    }
    let Some(averages) = segment_averages(timeline, segment) else {
        return builder.unavailable(MetricIssue::NoOverlap);
    };
    let coverage = MetricCoverage {
        covered_seconds: averages.covered_seconds,
        total_seconds: segment_seconds,
    };
    if coverage.ratio() < MIN_COMMON_COVERAGE {
        return builder.unavailable(MetricIssue::LowCoverage {
            percent: coverage.ratio() * 100.0,
        });
    }
    if averages.mean_hr_bpm <= 0.0 {
        return builder.unavailable(MetricIssue::InvalidHeartRate);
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
        return builder.unavailable(MetricIssue::MissingDistance);
    };
    if !timeline.resolved {
        return builder.unavailable(MetricIssue::NoTimeline);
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
        return builder.unavailable(MetricIssue::NoHeartRate);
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
    // A whole-session distance needs a whole-session numerator. Even a
    // short dropout would lower the apparent cost if treated as zero beats.
    let mut flags = Vec::new();
    if timeline.assumed_unpaused {
        flags.push(MetricQualityFlag::AssumedUnpausedTimeline);
    }
    if covered != timeline.active_seconds {
        flags.push(MetricQualityFlag::InsufficientCoverage);
        let mut result = builder.unavailable(MetricIssue::IncompleteHeartRate);
        result.coverage = Some(coverage);
        result.quality_flags = flags;
        return result;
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
        return builder.unavailable(MetricIssue::ShortSegment {
            seconds: segment_seconds,
        });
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
            return builder.unavailable(MetricIssue::HalfMissing);
        };
        let coverage = MetricCoverage {
            covered_seconds: averages.covered_seconds,
            total_seconds: (half.end_timestamp - half.start_timestamp) as f64,
        };
        if coverage.ratio() < MIN_COMMON_COVERAGE {
            return builder.unavailable(MetricIssue::HalfCoverage);
        }
        if averages.mean_hr_bpm <= 0.0 {
            return builder.unavailable(MetricIssue::HalfHeartRate);
        }
        covered_seconds += averages.covered_seconds;
        efficiencies[index] = averages.mean_speed_m_per_min / averages.mean_hr_bpm;
    }
    if !segment_contains_no_pause(timeline, segment) {
        return builder.unavailable(MetricIssue::Paused);
    }
    if efficiencies[0] <= 0.0 {
        return builder.unavailable(MetricIssue::FirstEfficiency);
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
        return builder.unavailable(MetricIssue::RunningOnly);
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
        None => builder.unavailable(MetricIssue::NoLap),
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
        return vec![builder.unavailable(MetricIssue::RecordsIneligible)];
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
                None => builder.unavailable(MetricIssue::NoWindow { seconds: *duration }),
            },
        )
        .collect()
}

fn max_mean_speed(
    intervals: &[super::distance::DistanceInterval],
    duration_seconds: f64,
) -> Option<f64> {
    best_window(intervals, duration_seconds).map(|w| w.speed_mps)
}

pub(crate) struct BestWindow {
    pub start_timestamp: f64,
    pub end_timestamp: f64,
    pub speed_mps: f64,
}

// With constant speed inside each recorded edge, the distance in a
// sliding window is piecewise linear. Its maximum occurs when either
// end touches a sample. Sweep from both directions in linear time.
pub(crate) fn best_window(
    intervals: &[super::distance::DistanceInterval],
    duration_seconds: f64,
) -> Option<BestWindow> {
    if !duration_seconds.is_finite() || duration_seconds <= 0. {
        return None;
    }
    let mut best: Option<BestWindow> = None;
    for reversed in [false, true] {
        let edge = |i: usize| &intervals[if reversed { intervals.len() - 1 - i } else { i }];
        let dt = |i| (edge(i).end_timestamp - edge(i).start_timestamp) as f64;
        let (mut first, mut metres, mut seconds) = (0, 0., 0.);
        for last in 0..intervals.len() {
            let item = edge(last);
            let broken = last > first
                && if reversed {
                    item.end_timestamp != edge(last - 1).start_timestamp
                } else {
                    item.start_timestamp != edge(last - 1).end_timestamp
                };
            let gap = item.source == "gap" || dt(last) <= 0.;
            if broken || gap {
                first = last + usize::from(gap);
                metres = 0.;
                seconds = 0.;
                if gap {
                    continue;
                }
            }
            seconds += dt(last);
            metres += item.distance_m;
            while first < last && seconds - dt(first) >= duration_seconds {
                seconds -= dt(first);
                metres -= edge(first).distance_m;
                first += 1;
            }
            if seconds >= duration_seconds {
                let excess = (seconds - duration_seconds) / dt(first);
                let speed = (metres - excess * edge(first).distance_m) / duration_seconds;
                let start_timestamp = if reversed {
                    item.start_timestamp as f64
                } else {
                    item.end_timestamp as f64 - duration_seconds
                };
                if best.as_ref().is_none_or(|old| {
                    speed > old.speed_mps
                        || (speed == old.speed_mps && start_timestamp < old.start_timestamp)
                }) {
                    best = Some(BestWindow {
                        start_timestamp,
                        end_timestamp: start_timestamp + duration_seconds,
                        speed_mps: speed,
                    });
                }
            }
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn best_window_can_start_or_finish_between_samples_but_never_cross_a_gap() {
        let times: Vec<i64> = (0..=60).step_by(5).chain([63]).collect();
        let mut segments: Vec<_> = times
            .windows(2)
            .map(|p| super::super::distance::DistanceInterval {
                start_timestamp: p[0],
                end_timestamp: p[1],
                distance_m: (p[1] - p[0]) as f64 * if p[0] == 0 { 1. } else { 4. },
                altitude_start_m: None,
                altitude_end_m: None,
                source: "recorded",
            })
            .collect();
        assert_eq!(max_mean_speed(&segments, 60.), Some(234. / 60.));
        let window = best_window(&segments, 60.).unwrap();
        assert_eq!((window.start_timestamp, window.end_timestamp), (3., 63.));
        segments[0].distance_m = 20.;
        segments.last_mut().unwrap().distance_m = 0.;
        assert_eq!(max_mean_speed(&segments, 60.), Some(4.));
        assert_eq!(max_mean_speed(&segments, 61.), Some(240. / 61.));
        let window = best_window(&segments, 61.).unwrap();
        assert_eq!((window.start_timestamp, window.end_timestamp), (0., 61.));
        segments[4].source = "gap";
        assert_eq!(max_mean_speed(&segments, 60.), None);
        segments.remove(4);
        assert_eq!(max_mean_speed(&segments, 60.), None);
        assert_eq!(max_mean_speed(&segments, 10.), Some(4.));
    }

    #[test]
    fn interval_sweep_matches_all_pair_intersections_with_gaps_and_ties() {
        let channel = |start, end, a, b| ChannelInterval {
            start_timestamp: start,
            end_timestamp: end,
            duration_seconds: (end - start) as f64,
            start_value: Some((a, b)),
        };
        let hr = [
            channel(0, 4, 120., 128.),
            channel(5, 8, 130., 121.),
            channel(8, 10, 121., 125.),
        ];
        let speed = [
            channel(1, 2, 2., 4.),
            channel(2, 6, 3., 5.),
            channel(7, 8, 2., 3.),
            channel(10, 12, 4., 5.),
        ];
        let mut expected = Vec::new();
        for h in hr {
            for s in speed {
                let overlap = Segment {
                    start_timestamp: h.start_timestamp.max(s.start_timestamp),
                    end_timestamp: h.end_timestamp.min(s.end_timestamp),
                };
                if overlap.end_timestamp <= overlap.start_timestamp {
                    continue;
                }
                let mean = |i| {
                    let (a, b) = clip_channel_interval(i, overlap)
                        .unwrap()
                        .start_value
                        .unwrap();
                    (a + b) / 2.
                };
                expected.push((
                    (overlap.end_timestamp - overlap.start_timestamp) as f64,
                    mean(h),
                    mean(s),
                ));
            }
        }
        assert_eq!(common_intervals(&hr, &speed), expected);
        assert!(common_intervals(&hr, &[]).is_empty());
    }
}
