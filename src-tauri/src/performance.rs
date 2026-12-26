//! Descriptive running performances from the current selected recording.
//! The curve never labels a training window as an independent maximal test.
pub mod critical;

use crate::{
    library::LibraryRuntime,
    metrics::{
        distance::{DistanceResult, LapBounds, reconstruct_distance},
        efficiency::best_window,
        report::SessionMetricData,
        timeline::{TIMER_TOLERANCE_SECONDS, build_timeline},
    },
    storage::{LibraryStorage, StorageError},
};
use chrono::{Days, NaiveDate};
use rusqlite::params;
use serde::Serialize;

const DURATIONS: [u32; 8] = [60, 180, 300, 600, 900, 1200, 1800, 3600];
const MAX_RUNS: i64 = 64;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Effort {
    activity_id: String,
    local_date: String,
    start_seconds: f64,
    end_seconds: f64,
    metres: f64,
    pace_seconds_per_km: f64,
    assumed_timer: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Point {
    seconds: u32,
    runs: usize,
    // At most the two fastest observations on different dates.
    efforts: Vec<Effort>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Trial {
    #[serde(skip)]
    start_utc: i64,
    #[serde(skip)]
    end_utc: i64,
    source_id: String,
    activity_id: String,
    local_date: String,
    seconds: f64,
    metres: f64,
    assumed_timer: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Performance {
    method: &'static str,
    start: String,
    end: String,
    available: i64,
    checked: usize,
    contributing: usize,
    points: Vec<Point>,
    trials: Vec<Trial>,
}

struct Evidence {
    distance: DistanceResult,
    assumed_timer: bool,
    whole_trial: Option<Trial>,
}

fn evidence(data: &SessionMetricData) -> Option<Evidence> {
    let s = &data.session;
    if s.sport != "running" || s.end_time_utc <= s.start_time_utc {
        return None;
    }
    let timer = s.timer_seconds.filter(|v| v.is_finite() && *v > 0.)?;
    let metres = s.distance_m.filter(|v| v.is_finite() && *v > 0.)?;
    // Only the timer union is needed here, not HR or speed averages.
    let timeline = build_timeline(
        &[],
        &data.timer_events,
        s.start_time_utc,
        s.end_time_utc,
        s.timer_seconds,
        s.elapsed_seconds,
    );
    if !timeline.resolved || (timeline.active_seconds - timer).abs() > TIMER_TOLERANCE_SECONDS {
        return None;
    }
    let laps: Vec<_> = data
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
    let distance = reconstruct_distance(s, &timeline, &data.samples, &laps);
    if !distance.eligible_for_records
        || !distance.recorded_samples
        || distance
            .intervals
            .iter()
            .any(|e| !e.distance_m.is_finite() || e.distance_m < 0.)
    {
        return None;
    }
    let span = (s.end_time_utc - s.start_time_utc) as f64;
    let whole_trial = ((120.0..=1200.).contains(&timer)
        && s.elapsed_seconds
            .is_some_and(|elapsed| (elapsed - timer).abs() <= TIMER_TOLERANCE_SECONDS)
        && span == timeline.active_seconds
        && distance.covered_seconds == span)
        .then(|| Trial {
            start_utc: s.start_time_utc,
            end_utc: s.end_time_utc,
            source_id: s.source_session_id.clone(),
            activity_id: s.activity_id.clone(),
            local_date: s.local_date.clone(),
            seconds: timer,
            metres,
            assumed_timer: timeline.assumed_unpaused,
        });
    Some(Evidence {
        distance,
        assumed_timer: timeline.assumed_unpaused,
        whole_trial,
    })
}

impl Point {
    fn observe(&mut self, data: &SessionMetricData, inputs: &Evidence) -> bool {
        let duration = f64::from(self.seconds);
        let Some(window) = best_window(&inputs.distance.intervals, duration)
            .filter(|w| w.speed_mps.is_finite() && w.speed_mps > 0.)
        else {
            return false;
        };
        let s = &data.session;
        let offset = s.start_time_utc as f64;
        self.runs += 1;
        self.efforts.push(Effort {
            activity_id: s.activity_id.clone(),
            local_date: s.local_date.clone(),
            start_seconds: window.start_timestamp - offset,
            end_seconds: window.end_timestamp - offset,
            metres: window.speed_mps * duration,
            pace_seconds_per_km: 1000. / window.speed_mps,
            assumed_timer: inputs.assumed_timer,
        });
        // Keep one observation per day. Stable ordering preserves the newest
        // recording first on a tie, even with multiple sessions on a day.
        self.efforts.sort_by(|a, b| b.metres.total_cmp(&a.metres));
        let best_day = self.efforts[0].local_date.clone();
        let other = self.efforts.iter().position(|e| e.local_date != best_day);
        if let Some(i) = other {
            self.efforts.swap(1, i);
        }
        self.efforts.truncate(if other.is_some() { 2 } else { 1 });
        true
    }
}

fn performance(storage: &LibraryStorage, day: String) -> Result<Performance, StorageError> {
    collect(storage, day, None)
}

// Re-read selected sources when the runner requests a fit. The client never
// supplies the numerical observations or the eligibility decision.
fn collect(
    storage: &LibraryStorage,
    day: String,
    selected: Option<&[String]>,
) -> Result<Performance, StorageError> {
    let end = day
        .parse::<NaiveDate>()
        .map_err(|_| StorageError::new("invalid day"))?;
    if day.len() != 10 || day != end.to_string() || day > storage.today_local_date()? {
        return Err(StorageError::new("invalid day"));
    }
    let start = end
        .checked_sub_days(Days::new(89))
        .ok_or_else(|| StorageError::new("invalid day"))?;
    let revision = storage.dataset_revision()?;
    let mut report = Performance {
        method: "recorded-running-windows/v1",
        start: start.to_string(),
        end: day,
        available: 0,
        checked: 0,
        contributing: 0,
        trials: vec![],
        points: DURATIONS
            .map(|seconds| Point {
                seconds,
                runs: 0,
                efforts: vec![],
            })
            .into(),
    };
    let db = storage.connection()?;
    let mut query = db.prepare(
        "SELECT a.id, s.id, count(*) OVER (),
          NOT EXISTS(SELECT 1 FROM samples WHERE source_session_id=s.id LIMIT 1 OFFSET 100000)
          AND NOT EXISTS(SELECT 1 FROM timer_events WHERE source_session_id=s.id LIMIT 1 OFFSET 512)
          AND NOT EXISTS(SELECT 1 FROM laps WHERE source_session_id=s.id LIMIT 1 OFFSET 1500)
         FROM activities a JOIN source_sessions s ON s.id=a.selected_source_session_id
         WHERE a.library_status='active' AND a.duplicate_status='clear' AND s.sport='running'
           AND s.parser_version LIKE 'fitparser-%' AND s.local_date BETWEEN ?1 AND ?2
           AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id=a.id)
         ORDER BY s.start_time_utc DESC,a.id LIMIT ?3",
    )?;
    let mut rows = query.query(params![report.start, report.end, MAX_RUNS])?;
    while let Some(row) = rows.next()? {
        report.available = row.get(2)?;
        report.checked += 1;
        if !row.get::<_, bool>(3)? {
            continue;
        }
        let id: String = row.get(0)?;
        let source: String = row.get(1)?;
        if selected.is_some_and(|ids| !ids.contains(&source)) {
            continue;
        }
        let Some(data) = storage.session_metric_data(&id, None)? else {
            continue;
        };
        if data.session.source_session_id != source {
            continue;
        }
        let Some(inputs) = evidence(&data) else {
            continue;
        };
        if selected.is_none() {
            let mut contributed = false;
            for point in &mut report.points {
                contributed |= point.observe(&data, &inputs);
            }
            report.contributing += usize::from(contributed);
        }
        if let Some(trial) = inputs.whole_trial {
            report.trials.push(trial);
        }
    }
    if storage.dataset_revision()? != revision {
        return Err(StorageError::new("activity data changed"));
    }
    Ok(report)
}

#[tauri::command]
pub async fn running_performance(
    library: tauri::State<'_, LibraryRuntime>,
) -> Result<Performance, String> {
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || performance(&storage, storage.today_local_date()?))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests;
