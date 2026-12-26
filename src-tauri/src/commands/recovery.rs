//! Voluntary daily observations. Only the private check-in screen and an
//! explicitly selected readable export receive these values. The journal,
//! Coach and nearby sharing continue to operate on their own projections.
use crate::{
    library::LibraryRuntime,
    storage::{LibraryStorage, StorageError, now_utc},
};
use chrono::{Days, NaiveDate};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const DAYS: u64 = 28;
const MIN_OBSERVATIONS: usize = 7;
const INVALID: &str = "invalid_checkin";
const STALE: &str = "stale_checkin";

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Window {
    MorningLying,
    MorningSeated,
    MorningStanding,
    Overnight,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Protocol {
    // Change the source label if the device or processing algorithm changes.
    source: String,
    window: Window,
    minutes: u16,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Quality {
    Unchecked,
    Accepted,
    Flagged,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Measurement {
    value: f64,
    protocol: Protocol,
    quality: Quality,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Entry {
    rest_day: Option<bool>,
    fatigue: Option<u8>,
    soreness: Option<u8>,
    stress: Option<u8>,
    sleep_quality: Option<u8>,
    sleep_minutes: Option<u16>,
    resting_hr_bpm: Option<Measurement>,
    rmssd_ms: Option<Measurement>,
}

impl Entry {
    fn validate(&self) -> Result<(), StorageError> {
        let ratings = [self.fatigue, self.soreness, self.stress, self.sleep_quality];
        let empty = self.rest_day.is_none()
            && ratings.iter().all(Option::is_none)
            && self.sleep_minutes.is_none()
            && self.resting_hr_bpm.is_none()
            && self.rmssd_ms.is_none();
        if empty
            || ratings.into_iter().flatten().any(|r| !(1..=5).contains(&r))
            || self.sleep_minutes.is_some_and(|minutes| minutes > 1440)
        {
            return Err(StorageError::new(INVALID));
        }
        for measurement in [&self.resting_hr_bpm, &self.rmssd_ms].into_iter().flatten() {
            let source = &measurement.protocol.source;
            if source.is_empty()
                || source != source.trim()
                || source.chars().count() > 80
                || source.chars().any(char::is_control)
                || !(1..=1440).contains(&measurement.protocol.minutes)
                || !measurement.value.is_finite()
                || measurement.value < 0.
            {
                return Err(StorageError::new(INVALID));
            }
        }
        // Technical input limits only. No classification of how a runner feels.
        if self
            .resting_hr_bpm
            .as_ref()
            .is_some_and(|m| m.value == 0. || m.value > 999.)
            || self.rmssd_ms.as_ref().is_some_and(|m| m.value > 60_000.)
        {
            return Err(StorageError::new(INVALID));
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Metric {
    Fatigue,
    Soreness,
    Stress,
    SleepQuality,
    SleepMinutes,
    RestingHrBpm,
    RmssdMs,
}

impl Metric {
    fn measured(self, e: &Entry) -> Option<&Measurement> {
        match self {
            Self::RestingHrBpm => e.resting_hr_bpm.as_ref(),
            Self::RmssdMs => e.rmssd_ms.as_ref(),
            _ => None,
        }
    }

    fn point(self, e: &Entry, reference: Option<&Protocol>) -> Option<Point> {
        let value = match self {
            Self::Fatigue => f64::from(e.fatigue?),
            Self::Soreness => f64::from(e.soreness?),
            Self::Stress => f64::from(e.stress?),
            Self::SleepQuality => f64::from(e.sleep_quality?),
            Self::SleepMinutes => f64::from(e.sleep_minutes?),
            Self::RestingHrBpm | Self::RmssdMs => {
                let m = self.measured(e)?;
                let excluded = if m.quality != Quality::Accepted {
                    Some(Exclusion::Quality)
                } else if Some(&m.protocol) != reference {
                    Some(Exclusion::Protocol)
                } else {
                    None
                };
                return Some(Point {
                    value: m.value,
                    excluded,
                });
            }
        };
        Some(Point {
            value,
            excluded: None,
        })
    }
}

#[derive(Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Exclusion {
    Protocol,
    Quality,
}

#[derive(Serialize)]
struct Point {
    value: f64,
    excluded: Option<Exclusion>,
}

#[derive(Serialize)]
struct Range {
    minimum: f64,
    median: f64,
    maximum: f64,
}

#[derive(Serialize)]
struct Series {
    metric: Metric,
    reference: Option<Protocol>,
    points: Vec<Option<Point>>,
    count: usize,
    baseline: Option<Range>,
}

// In descending date order. Index 0 is the selected day. Never include it in
// its own baseline or fill missing observations with zero. This minimum is a
// display rule, not a normative threshold or a readiness model.
fn series(metric: Metric, days: &[Option<&Entry>]) -> Series {
    let reference = days
        .iter()
        .flatten()
        .find_map(|e| metric.measured(e))
        .map(|m| m.protocol.clone());
    let points: Vec<_> = days
        .iter()
        .map(|day| day.and_then(|e| metric.point(e, reference.as_ref())))
        .collect();
    let mut prior: Vec<_> = points
        .iter()
        .skip(1)
        .flatten()
        .filter(|p| p.excluded.is_none())
        .map(|p| p.value)
        .collect();
    let count = prior.len();
    let baseline = (count >= MIN_OBSERVATIONS).then(|| {
        prior.sort_by(f64::total_cmp);
        Range {
            minimum: prior[0],
            median: prior[(count - 1) / 2].midpoint(prior[count / 2]),
            maximum: prior[count - 1],
        }
    });
    Series {
        metric,
        reference,
        points,
        count,
        baseline,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Day {
    local_date: String,
    recorded: bool,
    rest_day: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    today: String,
    local_date: String,
    revision: Option<String>,
    entry: Option<Entry>,
    days: Vec<Day>,
    series: Vec<Series>,
}

fn check_date(date: &str, today: &str) -> Result<NaiveDate, StorageError> {
    let day = date
        .parse::<NaiveDate>()
        .map_err(|_| StorageError::new(INVALID))?;
    if day.to_string() != date || date.len() != 10 || date > today || date < "0001-01-29" {
        return Err(StorageError::new(INVALID));
    }
    Ok(day)
}

fn review(db: &Connection, today: String, date: Option<String>) -> Result<Review, StorageError> {
    let local_date = date.unwrap_or_else(|| today.clone());
    let day = check_date(&local_date, &today)?;
    let start = (day - Days::new(DAYS)).to_string();
    let mut query = db.prepare(
        "SELECT local_date, revision, entry_json FROM recovery_entries
         WHERE local_date BETWEEN ?1 AND ?2",
    )?;
    let mut rows = query.query(params![start, local_date])?;
    let mut entries = BTreeMap::new();
    let mut revision = None;
    while let Some(row) = rows.next()? {
        let date: String = row.get(0)?;
        if date == local_date {
            revision = Some(row.get(1)?);
        }
        let entry: Entry = serde_json::from_str(&row.get::<_, String>(2)?)
            .map_err(|_| StorageError::new("invalid record"))?;
        entry.validate()?;
        entries.insert(date, entry);
    }
    let mut days = Vec::new();
    let mut inputs = Vec::new();
    for offset in 0..=DAYS {
        let date = (day - Days::new(offset)).to_string();
        let entry = entries.get(&date);
        inputs.push(entry);
        days.push(Day {
            local_date: date,
            recorded: entry.is_some(),
            rest_day: entry.and_then(|e| e.rest_day),
        });
    }
    let series = [
        Metric::Fatigue,
        Metric::Soreness,
        Metric::Stress,
        Metric::SleepQuality,
        Metric::SleepMinutes,
        Metric::RestingHrBpm,
        Metric::RmssdMs,
    ]
    .into_iter()
    .map(|metric| series(metric, &inputs))
    .collect();
    Ok(Review {
        today,
        entry: entries.remove(&local_date),
        local_date,
        revision,
        days,
        series,
    })
}

// Per-row revisions are independent from the training dataset. A check-in
// cannot invalidate a Coach request or appear in Coach's revision history.
fn change(
    storage: &LibraryStorage,
    local_date: String,
    expected: Option<String>,
    entry: Option<Entry>,
) -> Result<Review, StorageError> {
    let _guard = storage.mutation_guard()?;
    let today = storage.today_local_date()?;
    check_date(&local_date, &today)?;
    let mut db = storage.connection()?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let current: Option<String> = tx
        .query_row(
            "SELECT revision FROM recovery_entries WHERE local_date=?1",
            [&local_date],
            |row| row.get(0),
        )
        .optional()?;
    if expected != current || (entry.is_none() && current.is_none()) {
        return Err(StorageError::new(STALE));
    }
    if let Some(entry) = entry {
        entry.validate()?;
        let json = serde_json::to_string(&entry).map_err(|_| StorageError::new(INVALID))?;
        tx.execute(
            "INSERT INTO recovery_entries(local_date,revision,updated_at_utc,entry_json)
             VALUES(?1,lower(hex(randomblob(16))),?2,?3)
             ON CONFLICT(local_date) DO UPDATE SET revision=excluded.revision,
             updated_at_utc=excluded.updated_at_utc,entry_json=excluded.entry_json",
            params![local_date, now_utc(), json],
        )?;
    } else {
        tx.execute(
            "DELETE FROM recovery_entries WHERE local_date=?1",
            [&local_date],
        )?;
    }
    let result = review(&tx, today, Some(local_date))?;
    tx.commit()?;
    Ok(result)
}

fn public_error(error: StorageError) -> String {
    match error.to_string().as_str() {
        INVALID => INVALID,
        STALE => STALE,
        _ => "recovery_unavailable",
    }
    .to_owned()
}

#[tauri::command]
pub async fn recovery_review(
    library: tauri::State<'_, LibraryRuntime>,
    local_date: Option<String>,
) -> Result<Review, String> {
    super::read_library(&library, move |storage| {
        let today = storage.today_local_date().map_err(public_error)?;
        let db = storage.connection().map_err(public_error)?;
        review(&db, today, local_date).map_err(public_error)
    })
    .await
}

#[tauri::command]
pub async fn save_recovery_entry(
    library: tauri::State<'_, LibraryRuntime>,
    local_date: String,
    expected_revision: Option<String>,
    entry: Entry,
) -> Result<Review, String> {
    super::read_library(&library, move |storage| {
        change(&storage, local_date, expected_revision, Some(entry)).map_err(public_error)
    })
    .await
}

#[tauri::command]
pub async fn delete_recovery_entry(
    library: tauri::State<'_, LibraryRuntime>,
    local_date: String,
    expected_revision: String,
) -> Result<Review, String> {
    super::read_library(&library, move |storage| {
        change(&storage, local_date, Some(expected_revision), None).map_err(public_error)
    })
    .await
}

#[cfg(test)]
mod tests;
