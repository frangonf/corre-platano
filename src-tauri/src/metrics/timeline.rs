//! Half-open interval construction and running-time resolution.
//!
//! Adjacent original samples form `[t_i, t_(i+1))` intervals accepted only
//! when `0 < dt <= 5 s`. Channel masks reject pairs bridging explicit nulls.
//! Running time comes from `timer` events; without usable events one
//! continuous interval is inferred only when start/end, elapsed and timer
//! totals agree within a 1 s tolerance (flagged `assumed_unpaused`).

use super::{MetricSample, MetricTimerEvent};

pub const MAX_SAMPLE_INTERVAL_SECONDS: f64 = 5.0;
pub const TIMER_TOLERANCE_SECONDS: f64 = 1.0;

/// An accepted interval with the channel values at both endpoints.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ChannelInterval {
    pub start_timestamp: i64,
    pub end_timestamp: i64,
    pub duration_seconds: f64,
    /// `(start_value, end_value)` for the interval's channel.
    pub start_value: Option<(f64, f64)>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RunningInterval {
    pub start_timestamp: i64,
    pub end_timestamp: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Timeline {
    /// Accepted HR-value intervals intersected with running time.
    pub hr_intervals: Vec<ChannelInterval>,
    /// Accepted speed-value intervals intersected with running time.
    pub speed_intervals: Vec<ChannelInterval>,
    /// Resolved running intervals (union, sorted).
    pub running_intervals: Vec<RunningInterval>,
    /// Total resolved running seconds (0 when unresolved).
    pub active_seconds: f64,
    /// Timer seconds reported by the source, preserved even on disagreement.
    pub reported_timer_seconds: Option<f64>,
    /// Elapsed seconds reported by the source.
    pub reported_elapsed_seconds: Option<f64>,
    /// True when running time was inferred as one continuous interval.
    pub assumed_unpaused: bool,
    /// False when running time could not be resolved; active-time metrics
    /// must then be unavailable.
    pub resolved: bool,
    /// Running seconds if they were derived from FIT timer events or an
    /// agreed inferred timeline; `None` keeps the distinction explicit.
    pub resolved_running_seconds: Option<f64>,
}

#[derive(Debug, PartialEq)]
enum ChannelKind {
    HeartRate,
    Speed,
}

pub fn build_timeline(
    samples: &[MetricSample],
    timer_events: &[MetricTimerEvent],
    session_start: i64,
    session_end: i64,
    reported_timer_seconds: Option<f64>,
    reported_elapsed_seconds: Option<f64>,
) -> Timeline {
    let running = resolve_running_intervals(
        timer_events,
        session_start,
        session_end,
        reported_timer_seconds,
        reported_elapsed_seconds,
    );
    let (running_intervals, assumed_unpaused, resolved) = match running {
        Some((intervals, assumed)) => (intervals, assumed, true),
        None => (Vec::new(), false, false),
    };
    let active_seconds = running_intervals
        .iter()
        .map(|interval| (interval.end_timestamp - interval.start_timestamp) as f64)
        .sum::<f64>()
        .max(0.0);
    let hr_intervals = channel_intervals(samples, &running_intervals, ChannelKind::HeartRate);
    let speed_intervals = channel_intervals(samples, &running_intervals, ChannelKind::Speed);
    Timeline {
        hr_intervals,
        speed_intervals,
        running_intervals,
        active_seconds,
        reported_timer_seconds,
        reported_elapsed_seconds,
        assumed_unpaused,
        resolved,
        resolved_running_seconds: resolved.then_some(active_seconds),
    }
}

/// Resolve running intervals from `timer` events. Returns `None` when the
/// events are absent or unusable and the totals do not agree within the
/// documented tolerance.
fn resolve_running_intervals(
    timer_events: &[MetricTimerEvent],
    session_start: i64,
    session_end: i64,
    reported_timer_seconds: Option<f64>,
    reported_elapsed_seconds: Option<f64>,
) -> Option<(Vec<RunningInterval>, bool)> {
    let mut events: Vec<&MetricTimerEvent> = timer_events
        .iter()
        .filter(|event| {
            matches!(
                event.event_type.as_str(),
                "start" | "stop" | "stop_all" | "partial"
            )
        })
        .collect();
    events.sort_by_key(|event| event.timestamp_utc);

    if events.is_empty() {
        return infer_unpaused_interval(
            session_start,
            session_end,
            reported_timer_seconds,
            reported_elapsed_seconds,
        );
    }

    let mut intervals = Vec::new();
    let mut open_since: Option<i64> = None;
    for event in &events {
        // A malformed exporter may place timer events just outside the
        // session bounds. Clamping keeps the event evidence useful without
        // allowing active time to exceed the authoritative session window.
        let timestamp = event.timestamp_utc.clamp(session_start, session_end);
        match event.event_type.as_str() {
            "start" => {
                if open_since.is_none() {
                    open_since = Some(timestamp);
                }
            }
            "stop" | "stop_all" => {
                if let Some(start) = open_since.take() {
                    if timestamp > start {
                        intervals.push(RunningInterval {
                            start_timestamp: start,
                            end_timestamp: timestamp,
                        });
                    }
                } else {
                    // An unmatched stop still bounds the session start; Zepp's
                    // stop_all closes the file. Treat it as session-bound to
                    // avoid dropping the whole timeline.
                    if timestamp > session_start {
                        intervals.push(RunningInterval {
                            start_timestamp: session_start,
                            end_timestamp: timestamp,
                        });
                    }
                }
            }
            _ => {}
        }
    }
    if let Some(start) = open_since
        && session_end > start
    {
        intervals.push(RunningInterval {
            start_timestamp: start,
            end_timestamp: session_end,
        });
    }
    if intervals.is_empty() {
        return infer_unpaused_interval(
            session_start,
            session_end,
            reported_timer_seconds,
            reported_elapsed_seconds,
        );
    }
    Some((merge_running_intervals(intervals), false))
}

fn merge_running_intervals(mut intervals: Vec<RunningInterval>) -> Vec<RunningInterval> {
    intervals.sort_by_key(|interval| interval.start_timestamp);
    let mut merged: Vec<RunningInterval> = Vec::with_capacity(intervals.len());
    for interval in intervals {
        if let Some(last) = merged.last_mut()
            && interval.start_timestamp <= last.end_timestamp
        {
            last.end_timestamp = last.end_timestamp.max(interval.end_timestamp);
        } else {
            merged.push(interval);
        }
    }
    merged
}

fn infer_unpaused_interval(
    session_start: i64,
    session_end: i64,
    reported_timer_seconds: Option<f64>,
    reported_elapsed_seconds: Option<f64>,
) -> Option<(Vec<RunningInterval>, bool)> {
    // Infer one continuous interval only when start/end, elapsed and timer
    // totals agree within the documented tolerance.
    let elapsed = (session_end - session_start) as f64;
    let agrees = |a: f64, b: f64| (a - b).abs() <= TIMER_TOLERANCE_SECONDS;
    (elapsed > 0.0
        && reported_elapsed_seconds.is_some_and(|value| agrees(value, elapsed))
        && reported_timer_seconds.is_some_and(|value| agrees(value, elapsed)))
    .then_some((
        vec![RunningInterval {
            start_timestamp: session_start,
            end_timestamp: session_end,
        }],
        true,
    ))
}

fn channel_intervals(
    samples: &[MetricSample],
    running: &[RunningInterval],
    channel: ChannelKind,
) -> Vec<ChannelInterval> {
    let mut intervals = Vec::new();
    let mut ordered: Vec<&MetricSample> = samples.iter().collect();
    ordered.sort_by_key(|sample| sample.timestamp_utc);
    for pair in ordered.windows(2) {
        let (start, end) = (pair[0], pair[1]);
        let duration = (end.timestamp_utc - start.timestamp_utc) as f64;
        if duration <= 0.0 || duration > MAX_SAMPLE_INTERVAL_SECONDS {
            continue;
        }
        let values = match channel {
            ChannelKind::HeartRate => start
                .heart_rate_bpm
                .zip(end.heart_rate_bpm)
                .map(|(a, b)| (a as f64, b as f64)),
            ChannelKind::Speed => start.speed_mps.zip(end.speed_mps),
        };
        let Some((start_value, end_value)) = values else {
            continue; // bridging an explicit null is rejected
        };
        let segment = RunningInterval {
            start_timestamp: start.timestamp_utc,
            end_timestamp: end.timestamp_utc,
        };
        let intersected = running
            .iter()
            .filter_map(|window| intersect(segment, *window))
            .collect::<Vec<_>>();
        if intersected.is_empty() {
            continue;
        }
        for window in intersected {
            // Scale endpoint values linearly onto the intersected window so
            // trapezoidal integration over running time stays exact.
            let full = (segment.end_timestamp - segment.start_timestamp) as f64;
            let part = (window.end_timestamp - window.start_timestamp) as f64;
            let slope = end_value - start_value;
            let window_start_value = start_value
                + slope * (window.start_timestamp - segment.start_timestamp) as f64 / full;
            let window_end_value = window_start_value + slope * part / full;
            intervals.push(ChannelInterval {
                start_timestamp: window.start_timestamp,
                end_timestamp: window.end_timestamp,
                duration_seconds: part,
                start_value: Some((window_start_value, window_end_value)),
            });
        }
    }
    intervals
}

fn intersect(a: RunningInterval, b: RunningInterval) -> Option<RunningInterval> {
    let start = a.start_timestamp.max(b.start_timestamp);
    let end = a.end_timestamp.min(b.end_timestamp);
    (end > start).then_some(RunningInterval {
        start_timestamp: start,
        end_timestamp: end,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(timestamp: i64, hr: Option<i64>) -> MetricSample {
        MetricSample {
            timestamp_utc: timestamp,
            heart_rate_bpm: hr,
            speed_mps: None,
            raw_cadence: None,
            step_length_mm: None,
            altitude_m: None,
            position_lat_semicircles: None,
            position_long_semicircles: None,
            distance_m: None,
        }
    }

    fn timer(timestamp: i64, event_type: &str) -> MetricTimerEvent {
        MetricTimerEvent {
            timestamp_utc: timestamp,
            event_type: event_type.to_owned(),
        }
    }

    #[test]
    fn continuous_session_with_agreeing_totals_is_inferred() {
        let timeline = build_timeline(
            &[sample(0, Some(100)), sample(100, Some(110))],
            &[],
            0,
            100,
            Some(100.0),
            Some(100.0),
        );
        assert!(timeline.resolved);
        assert!(timeline.assumed_unpaused);
        assert_eq!(timeline.active_seconds, 100.0);
    }

    #[test]
    fn disagreeing_totals_leave_the_timeline_unresolved() {
        let timeline = build_timeline(&[], &[], 0, 100, Some(90.0), Some(100.0));
        assert!(!timeline.resolved);
        assert_eq!(timeline.active_seconds, 0.0);
    }

    #[test]
    fn timer_events_resolve_running_intervals() {
        let timeline = build_timeline(
            &[
                sample(0, Some(100)),
                sample(5, Some(120)),
                sample(10, Some(130)),
                sample(100, Some(140)),
            ],
            &[timer(0, "start"), timer(10, "stop_all")],
            0,
            100,
            Some(10.0),
            Some(100.0),
        );
        assert!(timeline.resolved);
        assert!(!timeline.assumed_unpaused);
        assert_eq!(timeline.active_seconds, 10.0);
        // Samples after the stop fall outside the running window; only the
        // two accepted running pairs remain.
        assert_eq!(timeline.hr_intervals.len(), 2);
        assert_eq!(timeline.hr_intervals[0].duration_seconds, 5.0);
    }

    #[test]
    fn timer_events_are_clamped_and_overlaps_are_not_double_counted() {
        let timeline = build_timeline(
            &[],
            &[
                timer(-10, "start"),
                timer(5, "stop_all"),
                timer(7, "stop_all"),
            ],
            0,
            10,
            Some(10.0),
            Some(10.0),
        );
        assert_eq!(timeline.running_intervals.len(), 1);
        assert_eq!(timeline.running_intervals[0].start_timestamp, 0);
        assert_eq!(timeline.running_intervals[0].end_timestamp, 7);
        assert_eq!(timeline.active_seconds, 7.0);
    }

    #[test]
    fn unusable_timer_events_can_use_the_agreed_unpaused_fallback() {
        let timeline = build_timeline(&[], &[timer(5, "partial")], 0, 10, Some(10.0), Some(10.0));
        assert!(timeline.resolved);
        assert!(timeline.assumed_unpaused);
        assert_eq!(timeline.active_seconds, 10.0);
    }

    #[test]
    fn null_bridging_pairs_are_rejected_per_channel() {
        let timeline = build_timeline(
            &[
                sample(0, Some(100)),
                sample(10, None),
                sample(20, Some(120)),
            ],
            &[timer(0, "start"), timer(20, "stop_all")],
            0,
            20,
            Some(20.0),
            Some(20.0),
        );
        assert_eq!(timeline.hr_intervals.len(), 0);
    }

    #[test]
    fn oversize_gaps_are_rejected() {
        let timeline = build_timeline(
            &[sample(0, Some(100)), sample(30, Some(110))],
            &[timer(0, "start"), timer(30, "stop_all")],
            0,
            30,
            Some(30.0),
            Some(30.0),
        );
        assert_eq!(timeline.hr_intervals.len(), 0);
        assert_eq!(timeline.active_seconds, 30.0);
    }

    #[test]
    fn missing_heart_rate_samples_reduce_pair_coverage() {
        // In a synthetic one-hour run, each of 36 isolated missing samples
        // removes both adjacent one-second HR pairs from coverage.
        let mut samples = Vec::new();
        for index in 0..=3600i64 {
            let hr = if index % 100 == 50 { None } else { Some(120) };
            samples.push(sample(index, hr));
        }
        let timeline = build_timeline(
            &samples,
            &[timer(0, "start"), timer(3600, "stop_all")],
            0,
            3600,
            Some(3600.0),
            Some(3600.0),
        );
        assert_eq!(timeline.active_seconds, 3600.0);
        let covered: f64 = timeline
            .hr_intervals
            .iter()
            .map(|i| i.duration_seconds)
            .sum();
        assert_eq!(covered, 3528.0);
    }
}
