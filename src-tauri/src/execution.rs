//! Reconstruct observed intervals independently of any training target.
//! Coordinates are elapsed seconds from the source session start. Active
//! time, where known, is a separate quantity and drives duration and pace.
pub mod alignment;
pub mod boundaries;
pub mod history;
pub mod reviews;
use crate::{
    metrics::{
        MetricTimerEvent,
        timeline::{MAX_SAMPLE_INTERVAL_SECONDS, TIMER_TOLERANCE_SECONDS, build_timeline},
    },
    planner::{WorkoutBlock, WorkoutStep},
    storage::StorageError,
};
pub use reviews::{Execution, review, save, saved_execution};
pub(crate) use reviews::{backfill, capture};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

// Planner limits are 30 written steps and 50 repeats. Cap both axes of
// the alignment matrix. Do not silently truncate any of its inputs.
pub(crate) const MAX_INTERVALS: usize = 1_500;
const MAX_SAMPLES: usize = 100_000;
const MAX_EVENTS: usize = 4_096;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Interval {
    pub start_seconds: f64,
    pub end_seconds: f64,
    pub timer_seconds: Option<f64>,
    pub distance_m: Option<f64>,
    pub pace_seconds_per_km: Option<f64>,
    pub heart_rate_bpm: Option<f64>,
    pub source: String,
    pub lap_ordinal: Option<usize>,
}

/// A repeated step keeps its definition ID. Its position in the result
/// distinguishes occurrences of that step.
pub fn expand(blocks: &[WorkoutBlock]) -> Result<Vec<WorkoutStep>, StorageError> {
    let mut expanded = Vec::new();
    for block in blocks {
        let repeats = block.repeat_count.unwrap_or(1) as usize;
        if !(1..=50).contains(&repeats)
            || block.steps.is_empty()
            || block.steps.len() > (MAX_INTERVALS - expanded.len()) / repeats
        {
            return Err(StorageError::new(
                "Invalid workout repeat or too many steps",
            ));
        }
        for _ in 0..repeats {
            expanded.extend_from_slice(&block.steps);
        }
    }
    Ok(expanded)
}

fn pace(seconds: Option<f64>, metres: Option<f64>) -> Option<f64> {
    let value = seconds? * 1_000.0 / metres?;
    (value.is_finite() && value > 0.0).then_some(value)
}

pub fn reconstruct(db: &Connection, session_id: &str) -> Result<Vec<Interval>, StorageError> {
    reconstruct_source(db, session_id, false)
}

fn reconstruct_source(
    db: &Connection,
    session_id: &str,
    watch_steps: bool,
) -> Result<Vec<Interval>, StorageError> {
    let (start, end, timer, elapsed): (i64, i64, Option<f64>, Option<f64>) = db.query_row(
        "SELECT start_time_utc, end_time_utc, timer_seconds, elapsed_seconds
         FROM source_sessions WHERE id = ?1",
        [session_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    if end <= start || end.checked_sub(start).is_none() {
        return Ok(vec![]);
    }

    let mut laps = Vec::new();
    let mut manual = false;
    let mut lap_query = db.prepare(
        "SELECT ordinal, start_time_utc, end_time_utc, timer_seconds, distance_m,
                avg_heart_rate_bpm, trigger
         FROM laps WHERE source_session_id = ?1 ORDER BY ordinal",
    )?;
    let mut rows = lap_query.query([session_id])?;
    let mut previous_end = start;
    let mut count = 0;
    while let Some(row) = rows.next()? {
        count += 1;
        if count > MAX_INTERVALS {
            return Err(StorageError::new("Too many laps for interval review"));
        }
        let (Some(a), Some(b)) = (row.get::<_, Option<i64>>(1)?, row.get::<_, Option<i64>>(2)?)
        else {
            continue;
        };
        if a < previous_end || b <= a || b > end {
            continue;
        }
        let timer_seconds = row
            .get::<_, Option<f64>>(3)?
            .filter(|s| *s >= 0.0 && *s <= (b - a) as f64 + TIMER_TOLERANCE_SECONDS);
        let distance_m = row
            .get::<_, Option<f64>>(4)?
            .filter(|d| d.is_finite() && *d >= 0.0);
        manual |= row.get::<_, Option<String>>(6)?.as_deref() == Some("manual");
        laps.push(Interval {
            start_seconds: (a - start) as f64,
            end_seconds: (b - start) as f64,
            timer_seconds,
            distance_m,
            pace_seconds_per_km: pace(timer_seconds, distance_m),
            heart_rate_bpm: row
                .get::<_, Option<f64>>(5)?
                .filter(|v| *v > 0.0 && *v < 255.0),
            source: "lap".into(),
            lap_ordinal: Some(row.get::<_, u32>(0)? as usize),
        });
        previous_end = b;
    }
    // Never trade explicit lap presses for a speed heuristic.
    if manual || watch_steps {
        return Ok(laps);
    }

    let Some(recording) = recording(db, session_id, start, end, timer, elapsed)? else {
        return Ok(laps);
    };
    let mut windows = recording.windows.iter().peekable();
    let mut previous: Option<Sample> = None;
    let mut run = Vec::new();
    let mut observed = Vec::new();
    let mut changes = 0;
    for sample in recording.samples {
        let Some(a) = previous.replace(sample) else {
            continue;
        };
        while windows.peek().is_some_and(|w| w.end_timestamp <= a.time) {
            windows.next();
        }
        if windows
            .peek()
            .is_some_and(|w| w.start_timestamp <= a.time && sample.time <= w.end_timestamp)
            && let Some(edge) = edge(a, sample)
        {
            run.push(edge);
        } else if !run.is_empty() {
            changes += segment(&run, start, &mut observed)?;
            run.clear();
        }
    }
    changes += segment(&run, start, &mut observed)?;
    // A gap isn't a change of speed. Require at least two sustained changes
    // before replacing watch splits, even if they look like auto-laps.
    if laps.is_empty() || changes >= 2 {
        Ok(observed)
    } else {
        Ok(laps)
    }
}

struct Recording {
    start: i64,
    windows: Vec<crate::metrics::timeline::RunningInterval>,
    samples: Vec<Sample>,
}

fn recording(
    db: &Connection,
    session_id: &str,
    start: i64,
    end: i64,
    timer: Option<f64>,
    elapsed: Option<f64>,
) -> Result<Option<Recording>, StorageError> {
    // Reuse the metrics engine's pause policy. Resolve just the timer windows
    // here so matching samples against them takes a single ordered scan.
    let mut timers = db.prepare(
        "SELECT timestamp_utc, event_type FROM timer_events
         WHERE source_session_id = ?1 AND event = 'timer' AND event_type IS NOT NULL
         ORDER BY ordinal",
    )?;
    let events = timers
        .query_map([session_id], |r| {
            Ok(MetricTimerEvent {
                timestamp_utc: r.get(0)?,
                event_type: r.get(1)?,
            })
        })?
        .take(MAX_EVENTS + 1)
        .collect::<Result<Vec<_>, _>>()?;
    if events.len() > MAX_EVENTS {
        return Ok(None);
    }
    let timeline = build_timeline(&[], &events, start, end, timer, elapsed);
    if !timeline.resolved
        || !timer.is_some_and(|s| (s - timeline.active_seconds).abs() <= TIMER_TOLERANCE_SECONDS)
    {
        return Ok(None);
    }

    let mut statement = db.prepare(
        "SELECT timestamp_utc, speed_mps, distance_m, heart_rate_bpm FROM samples
         WHERE source_session_id = ?1 ORDER BY timestamp_utc, ordinal",
    )?;
    let samples = statement.query_map([session_id], |r| {
        Ok(Sample {
            time: r.get(0)?,
            speed: r.get(1)?,
            distance: r.get(2)?,
            hr: r
                .get::<_, Option<f64>>(3)?
                .filter(|v| *v > 0.0 && *v < 255.0),
        })
    })?;

    let samples = samples
        .take(MAX_SAMPLES + 1)
        .collect::<Result<Vec<_>, _>>()?;
    if samples.len() > MAX_SAMPLES {
        return Ok(None);
    }
    Ok(Some(Recording {
        start,
        windows: timeline.running_intervals,
        samples,
    }))
}

#[derive(Clone, Copy)]
struct Sample {
    time: i64,
    speed: Option<f64>,
    distance: Option<f64>,
    hr: Option<f64>,
}

struct Edge {
    start: i64,
    end: i64,
    metres: f64,
    hr_seconds: Option<f64>,
}

fn edge(a: Sample, b: Sample) -> Option<Edge> {
    let dt = b.time.checked_sub(a.time)? as f64;
    if dt <= 0.0 || dt > MAX_SAMPLE_INTERVAL_SECONDS {
        return None;
    }
    let recorded = a.distance.zip(b.distance).map(|(x, y)| y - x);
    let speeds = a
        .speed
        .zip(b.speed)
        .filter(|(x, y)| x.is_finite() && *x >= 0.0 && y.is_finite() && *y >= 0.0);
    // Prefer cumulative distance for totals. With only speed, integrate
    // over this pair alone; never extrapolate from a single measurement.
    let metres = recorded.or_else(|| speeds.map(|(x, y)| (x + y) * 0.5 * dt))?;
    if !metres.is_finite() || metres < 0.0 {
        return None;
    }
    Some(Edge {
        start: a.time,
        end: b.time,
        metres,
        hr_seconds: a.hr.zip(b.hr).map(|(x, y)| (x + y) * 0.5 * dt),
    })
}

// A change must persist over three consecutive five-second windows
// on either side. Each scan visits at most 15 edges, independent of the
// recording length. Weight irregular samples by their overlap in seconds.
const WINDOW: i64 = 15;
fn bands<'a>(edges: impl Iterator<Item = &'a Edge>) -> Option<[f64; 3]> {
    let mut values = [0.0; 3];
    let mut covered = 0_i64;
    for edge in edges {
        let dt = edge.end - edge.start;
        let speed = edge.metres / dt as f64;
        let next = (covered + dt).min(WINDOW);
        for second in covered..next {
            values[(second / 5) as usize] += speed / 5.0;
        }
        if next == WINDOW {
            return Some(values);
        }
        covered = next;
    }
    None
}

fn segment(run: &[Edge], start: i64, output: &mut Vec<Interval>) -> Result<usize, StorageError> {
    if run.is_empty() {
        return Ok(0);
    }
    let mut changes: Vec<(usize, f64)> = Vec::new();
    for i in 1..run.len() {
        let Some(left) = bands(run[..i].iter().rev()) else {
            continue;
        };
        let Some(right) = bands(run[i..].iter()) else {
            continue;
        };
        let direction = (right[0] - left[0]).signum();
        let contrast = left
            .into_iter()
            .zip(right)
            .map(|(a, b)| direction * (b - a))
            .fold(f64::INFINITY, f64::min);
        if contrast < 0.4_f64.max(left[0].min(right[0]) * 0.20) {
            continue;
        }
        // Keep only the strongest candidate within one transition.
        if let Some((j, best)) = changes.last_mut()
            && run[i].start - run[*j].start < WINDOW
        {
            if contrast > *best {
                *j = i;
                *best = contrast;
            }
        } else {
            changes.push((i, contrast));
        }
    }
    if output.len() + changes.len() + 1 > MAX_INTERVALS {
        return Err(StorageError::new("Too many intervals for review"));
    }
    let mut first = 0;
    for end in changes.iter().map(|(i, _)| *i).chain([run.len()]) {
        let part = &run[first..end];
        let a = run[first].start;
        let b = run[end - 1].end;
        let seconds = (b - a) as f64;
        let distance_m = part.iter().map(|edge| edge.metres).sum::<f64>();
        let distance_m = distance_m.is_finite().then_some(distance_m);
        let hr = part.iter().map(|edge| edge.hr_seconds).sum::<Option<f64>>();
        output.push(Interval {
            start_seconds: (a - start) as f64,
            end_seconds: (b - start) as f64,
            timer_seconds: Some(seconds),
            distance_m,
            pace_seconds_per_km: pace(Some(seconds), distance_m),
            heart_rate_bpm: hr.map(|total| total / seconds),
            source: "samples".into(),
            lap_ordinal: None,
        });
        first = end;
    }
    Ok(changes.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{import::service::FitImportService, storage::LibraryStorage};

    fn recorded(bytes: &[u8], edit: &str) -> Vec<Interval> {
        let tmp = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(tmp.path(), "UTC").unwrap();
        FitImportService::new(storage.clone())
            .import_bytes("workout.fit", bytes)
            .unwrap();
        let db = storage.connection().unwrap();
        db.execute_batch(edit).unwrap();
        let id: String = db
            .query_row("SELECT id FROM source_sessions", [], |r| r.get(0))
            .unwrap();
        reconstruct(&db, &id).unwrap()
    }

    const AUTO: &[u8] = include_bytes!("../tests/fixtures/synthetic-autolaps.fit");

    #[test]
    fn manual_splits_and_auto_laps_recover_the_same_repetitions() {
        let manual = recorded(
            include_bytes!("../tests/fixtures/synthetic-intervals.fit"),
            "",
        );
        let auto = recorded(AUTO, "");
        assert_eq!(manual.len(), 8);
        assert_eq!(auto.len(), 8);
        for (i, (lap, sample)) in manual.iter().zip(&auto).enumerate() {
            assert_eq!(lap.source, "lap");
            assert_eq!(lap.lap_ordinal, Some(i));
            assert_eq!(sample.source, "samples");
            assert_eq!(sample.lap_ordinal, None);
            assert_eq!(sample.start_seconds, lap.start_seconds);
            assert_eq!(sample.end_seconds, lap.end_seconds);
            assert_eq!(sample.timer_seconds, lap.timer_seconds);
            assert_eq!(sample.distance_m, lap.distance_m);
        }
        for (index, start) in [(1, 120.), (3, 270.), (5, 440.)] {
            let work = &auto[index];
            assert_eq!(work.start_seconds, start);
            assert_eq!(work.end_seconds, start + 100.);
            assert_eq!(work.distance_m, Some(400.));
            assert_eq!(work.pace_seconds_per_km, Some(250.));
            assert_eq!(manual[index].heart_rate_bpm, Some(165.));
        }
        assert_eq!(auto[4].end_seconds, 420.);
        assert_eq!(auto[5].start_seconds, 440.);
    }

    #[test]
    fn no_inference_over_unknown_pauses_or_missing_samples() {
        assert!(recorded(AUTO, "DELETE FROM laps; DELETE FROM timer_events;").is_empty());
        let segments = recorded(
            AUTO,
            "DELETE FROM samples WHERE ordinal BETWEEN 140 AND 150;
             UPDATE samples SET heart_rate_bpm = NULL WHERE ordinal = 180;",
        );
        assert!(
            segments
                .iter()
                .all(|i| i.end_seconds <= 139. || i.start_seconds >= 151.)
        );
        let fragment = segments.iter().find(|i| i.start_seconds == 151.).unwrap();
        assert_eq!(fragment.heart_rate_bpm, None);
        assert_eq!(fragment.timer_seconds, Some(69.));
        assert_eq!(fragment.distance_m, Some(276.));
    }

    #[test]
    fn steady_auto_laps_survive_a_single_speed_spike() {
        let laps = recorded(
            include_bytes!("../tests/fixtures/synthetic-activity.fit"),
            "UPDATE samples SET distance_m = NULL;
             UPDATE samples SET speed_mps = 12.0 WHERE ordinal = 100;",
        );
        assert_eq!(laps.len(), 6);
        assert!(laps.iter().all(|lap| lap.source == "lap"));
    }
}
