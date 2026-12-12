use crate::library::LibraryRuntime;
use chrono::{Datelike, Days, NaiveDate};
use serde::Serialize;
use std::collections::BTreeMap;

struct Session {
    day: NaiveDate,
    id: Option<String>,
    distance: Option<f64>,
    seconds: Option<f64>,
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Season {
    year: i32,
    count: usize,
    days: usize,
    manual: usize,
    missing_time: usize,
    missing_distance: usize,
    seconds: f64,
    metres: f64,
    longest: Option<(String, String, f64)>,
}
#[derive(Serialize, Debug)]
pub struct Window {
    start: String,
    end: String,
    seconds: f64,
    count: usize,
    gaps: usize,
}
#[derive(Serialize, Debug)]
pub struct History {
    seasons: Vec<Season>,
    recent: Window,
    best: Option<Window>,
}

fn analyze(rows: &[Session], day: NaiveDate, weeks: u32) -> Result<History, String> {
    if !matches!(weeks, 4 | 8 | 12 | 16 | 24) {
        return Err("Unsupported window".into());
    }
    let start = |end: NaiveDate| {
        end.checked_sub_days(Days::new(u64::from(weeks) * 7 - 1))
            .ok_or_else(|| "Date outside range".to_string())
    };
    let mut years = BTreeMap::new();
    let mut previous = None;
    let mut best: Option<Window> = None;
    let (mut first, mut gaps, mut seconds) = (0, 0usize, 0.);
    let recent_start = start(day)?;
    let mut recent = Window {
        start: recent_start.to_string(),
        end: day.to_string(),
        count: 0,
        gaps: 0,
        seconds: 0.,
    };
    // Input is chronological. Slide over real dates, preserving missing timers and empty days.
    for (i, s) in rows.iter().enumerate() {
        if s.day > day {
            break;
        }
        let year = s.day.year();
        let entry = years.entry(year).or_insert_with(|| Season {
            year,
            count: 0,
            days: 0,
            manual: 0,
            missing_time: 0,
            missing_distance: 0,
            seconds: 0.,
            metres: 0.,
            longest: None,
        });
        entry.days += usize::from(previous != Some(s.day));
        previous = Some(s.day);
        entry.count += 1;
        entry.manual += usize::from(s.id.is_none());
        entry.missing_time += usize::from(s.seconds.is_none());
        entry.missing_distance += usize::from(s.distance.is_none());
        entry.seconds += s.seconds.unwrap_or_default();
        entry.metres += s.distance.unwrap_or_default();
        if let (Some(id), Some(d)) = (&s.id, s.distance)
            && d > 0.
            && entry.longest.as_ref().is_none_or(|v| d > v.2)
        {
            entry.longest = Some((id.clone(), s.day.to_string(), d));
        }
        if s.day >= recent_start {
            recent.count += 1;
            recent.gaps += usize::from(s.seconds.is_none());
            recent.seconds += s.seconds.unwrap_or_default();
        }
        seconds += s.seconds.unwrap_or_default();
        gaps += usize::from(s.seconds.is_none());
        let from = start(s.day)?;
        while rows[first].day < from {
            seconds -= rows[first].seconds.unwrap_or_default();
            gaps -= usize::from(rows[first].seconds.is_none());
            first += 1;
        }
        if gaps == 0
            && rows.get(i + 1).is_none_or(|next| next.day != s.day)
            && best.as_ref().is_none_or(|b| seconds > b.seconds)
        {
            best = Some(Window {
                start: from.to_string(),
                end: s.day.to_string(),
                seconds,
                count: i - first + 1,
                gaps: 0,
            });
        }
    }
    Ok(History {
        seasons: years.into_values().rev().collect(),
        recent,
        best,
    })
}

#[tauri::command]
pub async fn training_history(
    library: tauri::State<'_, LibraryRuntime>,
    day: String,
    weeks: u32,
    sport: String,
) -> Result<History, String> {
    if !matches!(sport.as_str(), "running" | "walking") {
        return Err("Invalid sport".into());
    }
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || query(&storage, &day, &sport, weeks))
        .await
        .map_err(|e| e.to_string())?
}
fn query(
    storage: &crate::storage::LibraryStorage,
    day: &str,
    sport: &str,
    weeks: u32,
) -> Result<History, String> {
    let end = day.parse().map_err(|_| "Invalid date")?;
    let db = storage.connection().map_err(|e| e.to_string())?;
    let mut stmt = db
        .prepare(
            "SELECT s.local_date, a.id, s.distance_m, s.timer_seconds
 FROM activities a JOIN source_sessions s ON a.selected_source_session_id=s.id
 WHERE a.library_status='active' AND a.duplicate_status='clear' AND s.sport=?1 AND s.local_date<=?2
 AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id=a.id)
 UNION ALL SELECT local_date,NULL,distance_m,duration_seconds FROM manual_activities
 WHERE removed=0 AND replaced=0 AND sport=?1 AND local_date<=?2
 ORDER BY 1,2",
        )
        .map_err(|e| e.to_string())?;
    let mut iter = stmt
        .query(rusqlite::params![sport, day])
        .map_err(|e| e.to_string())?;
    let mut rows = vec![];
    while let Some(row) = iter.next().map_err(|e| e.to_string())? {
        let metric = |i: usize| {
            row.get::<_, Option<f64>>(i)
                .map(|v| v.filter(|n| n.is_finite() && *n >= 0.))
                .map_err(|e| e.to_string())
        };
        rows.push(Session {
            day: row
                .get::<_, String>(0)
                .map_err(|e| e.to_string())?
                .parse()
                .map_err(|_| "Invalid session date")?,
            id: row.get(1).map_err(|e| e.to_string())?,
            distance: metric(2)?,
            seconds: metric(3)?.filter(|s| *s > 0.),
        });
    }
    analyze(&rows, end, weeks)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn query_includes_only_eligible_entries_through_cutoff() {
        use crate::planner::NewManualActivity;
        let root = tempfile::tempdir().unwrap();
        let db = crate::storage::LibraryStorage::open(root.path(), "UTC").unwrap();
        let calendar = db.planner_calendar("2025-01-01", "2026-12-31").unwrap();
        db.create_manual_activity(
            &NewManualActivity {
                local_date: "2026-01-01".into(),
                local_time: None,
                sport: "walking".into(),
                duration_seconds: 900.,
                distance_m: None,
                session_rpe: None,
                note: Some("private".into()),
                shoe_id: None,
                plan_id: None,
                expected_plan_revision: None,
            },
            calendar.calendar_revision,
            "history",
        )
        .unwrap();
        assert!(
            query(&db, "2025-12-31", "walking", 4)
                .unwrap()
                .seasons
                .is_empty()
        );
        assert!(
            query(&db, "2026-01-01", "running", 4)
                .unwrap()
                .seasons
                .is_empty()
        );
        let h = query(&db, "2026-01-01", "walking", 4).unwrap();
        assert_eq!(h.recent.seconds, 900.);
        assert_eq!(h.seasons[0].missing_distance, 1);
        assert!(!serde_json::to_string(&h).unwrap().contains("private"));
    }
    #[test]
    fn compares_calendar_windows_with_complete_timers_only() {
        let row = |date: &str, id: Option<&str>, seconds| Session {
            day: date.parse().unwrap(),
            id: id.map(str::to_owned),
            distance: Some(4000.),
            seconds,
        };
        let rows = [
            row("2023-12-31", Some("a"), Some(100.)),
            row("2024-01-27", None, Some(300.)),
            row("2024-01-28", Some("b"), Some(10.)),
            row("2024-02-29", Some("c"), Some(600.)),
            row("2024-02-29", None, None),
        ];
        let end = "2024-02-29".parse().unwrap();
        let h = analyze(&rows, end, 4).unwrap();
        assert_eq!(h.seasons.len(), 2);
        assert_eq!(h.seasons[0].days, 3);
        assert_eq!(h.seasons[0].manual, 2);
        assert_eq!(h.recent.gaps, 1);
        assert_eq!(h.recent.start, "2024-02-02");
        assert_eq!(h.best.unwrap().seconds, 400.);
        assert!(analyze(&rows, end, 0).is_err());
        assert!(analyze(&[], end, 4).unwrap().best.is_none());
    }
}
