//! All edits are re-measured from the selected recording. The UI can propose
//! a partition of the current intervals, never a pace or a substitute timer.
use super::{Interval, MAX_INTERVALS, Recording, edge, pace, recording, reviews::Execution};
use crate::{
    planner::{StepIntensityKind, StepTargetKind, WorkoutStep},
    storage::StorageError,
};
use rusqlite::Connection;
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Assessment {
    /// Actual minus prescribed, in the step's own units (seconds or metres).
    pub(super) delta: Option<f64>,
    in_range_seconds: Option<f64>,
    observed_seconds: Option<f64>,
}

#[derive(Default)]
struct Evidence {
    distance: f64,
    distance_seconds: f64,
    heart_rate_integral: f64,
    heart_rate_seconds: f64,
    in_range_seconds: f64,
}

fn session(db: &Connection, id: &str) -> Result<Option<Recording>, StorageError> {
    let (a,b,timer,elapsed) = db.query_row(
        "SELECT start_time_utc,end_time_utc,timer_seconds,elapsed_seconds FROM source_sessions WHERE id=?1",
        [id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?;
    recording(db, id, a, b, timer, elapsed)
}

// Fraction of a linear HR ramp inside the prescribed closed band.
fn inside(a: f64, b: f64, low: f64, high: f64) -> f64 {
    if a == b {
        return if (low..=high).contains(&a) { 1. } else { 0. };
    }
    (a.max(b).min(high) - a.min(b).max(low)).max(0.) / (b - a).abs()
}

fn measure(
    recording: &Recording,
    range: [i64; 2],
    target: Option<(StepIntensityKind, f64, f64)>,
) -> Evidence {
    let mut out = Evidence::default();
    let Some(from) = recording.start.checked_add(range[0]) else {
        return out;
    };
    let Some(to) = recording.start.checked_add(range[1]) else {
        return out;
    };
    let first = recording
        .samples
        .partition_point(|s| s.time < from)
        .saturating_sub(1);
    let mut active = recording
        .windows
        .partition_point(|w| w.end_timestamp <= from);
    for pair in recording.samples[first..].windows(2) {
        let (a, b) = (pair[0], pair[1]);
        if a.time >= to {
            break;
        }
        if b.time <= from {
            continue;
        }
        while recording
            .windows
            .get(active)
            .is_some_and(|w| w.end_timestamp <= a.time)
        {
            active += 1;
        }
        if !recording
            .windows
            .get(active)
            .is_some_and(|w| w.start_timestamp <= a.time && b.time <= w.end_timestamp)
        {
            continue;
        }
        let dt = (b.time - a.time) as f64;
        if dt <= 0. || dt > super::MAX_SAMPLE_INTERVAL_SECONDS {
            continue;
        }
        let left = (from.max(a.time) - a.time) as f64;
        let right = (to.min(b.time) - a.time) as f64;
        let seconds = right - left;
        if let Some(e) = edge(a, b) {
            // Use the same piecewise-constant edge speed as sample segmentation.
            let metres_per_second = e.metres / dt;
            out.distance += metres_per_second * seconds;
            out.distance_seconds += seconds;
            if let Some((StepIntensityKind::Pace, low, high)) = target
                && metres_per_second > 0.
                && (low..=high).contains(&(1000. / metres_per_second))
            {
                out.in_range_seconds += seconds;
            }
        }
        if let Some((x, y)) = a.hr.zip(b.hr) {
            let h0 = x + (y - x) * left / dt;
            let h1 = x + (y - x) * right / dt;
            out.heart_rate_seconds += seconds;
            out.heart_rate_integral += (h0 + h1) * 0.5 * seconds;
            if let Some((StepIntensityKind::HeartRate, low, high)) = target {
                out.in_range_seconds += seconds * inside(h0, h1, low, high);
            }
        }
    }
    out
}

fn range(i: &Interval) -> [i64; 2] {
    [i.start_seconds as i64, i.end_seconds as i64]
}

// Preserve gaps, outer edges and total extent. A missing second cannot be
// relabelled as rest or become part of a faster/different repetition.
fn spans(ranges: &[[i64; 2]]) -> Result<Vec<[i64; 2]>, StorageError> {
    let mut result: Vec<[i64; 2]> = Vec::new();
    for &[a, b] in ranges {
        if a < 0 || b <= a {
            return Err(invalid());
        }
        if let Some(last) = result.last_mut() {
            if a < last[1] {
                return Err(invalid());
            }
            if a == last[1] {
                last[1] = b;
                continue;
            }
        }
        result.push([a, b]);
    }
    Ok(result)
}
fn invalid() -> StorageError {
    StorageError::new("unsupported_boundary")
}

pub(super) fn revise(
    db: &Connection,
    current: &Execution,
    ranges: &[[i64; 2]],
) -> Result<Vec<Interval>, StorageError> {
    if ranges.is_empty() || ranges.len() > MAX_INTERVALS {
        return Err(invalid());
    }
    let original: Vec<_> = current.intervals.iter().map(range).collect();
    if spans(&original)? != spans(ranges)? {
        return Err(invalid());
    }
    let recording = session(db, &current.source_session)?.ok_or_else(invalid)?;
    ranges
        .iter()
        .map(|&bounds| {
            if let Ok(index) = original.binary_search(&bounds) {
                return Ok(current.intervals[index].clone());
            }
            let evidence = measure(&recording, bounds, None);
            let seconds = (bounds[1] - bounds[0]) as f64;
            if evidence.distance_seconds != seconds || !evidence.distance.is_finite() {
                return Err(invalid());
            }
            let distance_m = Some(evidence.distance);
            let timer_seconds = Some(seconds);
            Ok(Interval {
                start_seconds: bounds[0] as f64,
                end_seconds: bounds[1] as f64,
                timer_seconds,
                distance_m,
                pace_seconds_per_km: pace(timer_seconds, distance_m),
                heart_rate_bpm: (evidence.heart_rate_seconds == seconds)
                    .then_some(evidence.heart_rate_integral / seconds),
                source: "edited".into(),
                lap_ordinal: None,
            })
        })
        .collect()
}

fn intensity(step: &WorkoutStep) -> Option<(StepIntensityKind, f64, f64)> {
    Some((
        step.intensity_kind?,
        step.intensity_low?,
        step.intensity_high?,
    ))
}

pub(super) fn assess(
    db: &Connection,
    current: &Execution,
) -> Result<Vec<Option<Assessment>>, StorageError> {
    let recording = if current.steps.iter().any(|s| intensity(s).is_some()) {
        session(db, &current.source_session)?
    } else {
        None
    };
    Ok(current
        .steps
        .iter()
        .zip(&current.assignments)
        .map(|(step, assignment)| {
            let interval = &current.intervals[assignment.interval?];
            let delta = match step.target_kind {
                StepTargetKind::Duration => interval.timer_seconds,
                StepTargetKind::Distance => interval.distance_m,
            }
            .map(|actual| actual - step.target_value);
            let coverage = recording.as_ref().and_then(|recording| {
                let target = intensity(step)?;
                let timer = interval.timer_seconds?;
                let evidence = measure(recording, range(interval), Some(target));
                let observed = match target.0 {
                    StepIntensityKind::HeartRate => evidence.heart_rate_seconds,
                    StepIntensityKind::Pace => evidence.distance_seconds,
                    // The original zone boundaries weren't captured with this plan.
                    StepIntensityKind::HeartRateZone => return None,
                };
                (observed > 0. && observed <= timer)
                    .then_some((observed, evidence.in_range_seconds))
            });
            Some(Assessment {
                delta,
                observed_seconds: coverage.map(|c| c.0),
                in_range_seconds: coverage.map(|c| c.1),
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::execution::reviews::{review, tests::linked};
    #[test]
    fn inconsistent_boundaries_and_incomplete_signal_are_rejected() {
        let (_dir, storage, id) = linked();
        let db = storage.connection().unwrap();
        let r = review(&db, &id).unwrap().unwrap();
        let mut cuts: Vec<_> = r.intervals.iter().map(range).collect();
        cuts[1][0] += 1;
        assert!(revise(&db, &r, &cuts).is_err());
        cuts[1][0] -= 2;
        assert!(revise(&db, &r, &cuts).is_err());
        cuts[1][0] += 1;
        cuts[4][1] = 440; // timer stopped at 420
        assert!(revise(&db, &r, &cuts).is_err());
        cuts[4][1] = 420;
        cuts[0][1] = 119;
        cuts[1][0] = 119;
        assert!(revise(&db, &r, &cuts).is_ok());
        db.execute("DELETE FROM samples WHERE ordinal BETWEEN 100 AND 110", [])
            .unwrap();
        assert!(revise(&db, &r, &cuts).is_err());
    }
    #[test]
    fn pace_and_heart_rate_coverage_are_separate_from_identity() {
        let (_dir, storage, id) = linked();
        let db = storage.connection().unwrap();
        let mut r = review(&db, &id).unwrap().unwrap();
        let step = &mut r.steps[1];
        step.intensity_kind = Some(StepIntensityKind::Pace);
        step.intensity_low = Some(245.);
        step.intensity_high = Some(255.);
        let result = assess(&db, &r).unwrap();
        let work = result[1].as_ref().unwrap();
        assert_eq!(work.delta, Some(0.));
        assert_eq!(work.observed_seconds, Some(100.));
        assert_eq!(work.in_range_seconds, Some(100.));
        r.steps[1].intensity_kind = Some(StepIntensityKind::HeartRate);
        db.execute(
            "UPDATE samples SET heart_rate_bpm=NULL WHERE ordinal=160",
            [],
        )
        .unwrap();
        let result = assess(&db, &r).unwrap();
        let work = result[1].as_ref().unwrap();
        assert_eq!(work.observed_seconds, Some(98.));
        assert_eq!(work.in_range_seconds, Some(0.));
        assert_eq!(inside(110., 130., 120., 160.), 0.5);
        assert_eq!(inside(130., 110., 120., 160.), 0.5);
        r.steps[1].intensity_kind = Some(StepIntensityKind::HeartRateZone);
        assert!(
            assess(&db, &r).unwrap()[1]
                .as_ref()
                .unwrap()
                .observed_seconds
                .is_none()
        );
    }
}
