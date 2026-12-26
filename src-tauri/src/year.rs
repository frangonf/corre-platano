use crate::{library::LibraryRuntime, planner::CalendarActualActivity};
use chrono::{Datelike, NaiveDate};
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Year {
    months: [usize; 12],
    sessions: usize,
    days: usize,
    metres: Option<f64>,
    seconds: Option<f64>,
    milestone: Option<usize>,
    highlights: Vec<(String, String, f64)>,
}
fn report(data: &[CalendarActualActivity], sport: &str) -> Year {
    let rows = data.iter().filter(|a| a.sport == sport).collect::<Vec<_>>();
    let mut months = [0; 12];
    let mut dates = std::collections::BTreeSet::new();
    for a in &rows {
        if let Ok(day) = a.local_date.parse::<NaiveDate>() {
            dates.insert(day);
            months[day.month0() as usize] += 1;
        }
    }
    let mut highlights = vec![];
    let mut best = 0.;
    for a in &rows {
        if let Some(distance) = a.distance_m
            && a.origin != "manual"
            && distance > best
        {
            best = distance;
            highlights.push((a.activity_id.clone(), a.local_date.clone(), distance));
        }
    }
    let sessions = rows.len();
    Year {
        months,
        sessions,
        days: dates.len(),
        metres: rows.iter().map(|a| a.distance_m).sum(),
        seconds: rows.iter().map(|a| a.duration_seconds).sum(),
        milestone: [500, 365, 250, 100, 50, 25, 10, 5, 1]
            .into_iter()
            .find(|&n| n <= sessions),
        highlights,
    }
}
#[tauri::command]
pub async fn training_year(
    library: tauri::State<'_, LibraryRuntime>,
    year: u16,
    sport: String,
) -> Result<Year, String> {
    if !(1900..=9999).contains(&year) || !matches!(sport.as_str(), "walking" | "running") {
        return Err("Invalid year or sport".into());
    }
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let records = storage
            .planner_calendar(&format!("{year}-01-01"), &format!("{year}-12-31"))
            .map_err(|e| e.to_string())?;
        Ok(report(&records.actual_activities, &sport))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn save_training_card(app: tauri::AppHandle, png: Vec<u8>) -> Result<bool, String> {
    if png.len() > 2 * 1024 * 1024 || !png.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("Invalid image".into());
    }
    tauri::async_runtime::spawn_blocking(move || save_artifact(&app, "png", &png))
        .await
        .map_err(|e| e.to_string())?
}
pub(crate) fn save_artifact(
    app: &tauri::AppHandle,
    extension: &str,
    bytes: &[u8],
) -> Result<bool, String> {
    use std::io::Write as _;
    use tauri_plugin_dialog::DialogExt as _;
    use tauri_plugin_fs::{FsExt as _, OpenOptions};
    let Some(path) = app
        .dialog()
        .file()
        .set_file_name(format!("CorrePlatano.{extension}"))
        .add_filter(extension.to_ascii_uppercase(), &[extension])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let mut opts = OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    let mut file = app.fs().open(path, opts).map_err(|e| e.to_string())?;
    file.write_all(bytes)
        .and_then(|_| file.flush())
        .map_err(|e| e.to_string())?;
    Ok(true)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn separate_sports_and_include_manual_once() {
        let row = CalendarActualActivity {
            activity_id: "a".into(),
            local_date: "2024-02-29".into(),
            local_time: None,
            origin: "fit".into(),
            sport: "running".into(),
            distance_m: Some(4000.),
            duration_seconds: Some(1200.),
            session_rpe: None,
            note: None,
            linked_plan_id: None,
        };
        let result = report(
            &[
                row.clone(),
                CalendarActualActivity {
                    sport: "walking".into(),
                    ..row.clone()
                },
                CalendarActualActivity {
                    origin: "manual".into(),
                    distance_m: None,
                    ..row
                },
            ],
            "running",
        );
        assert_eq!(result.days, 1);
        assert_eq!(result.months[1], 2);
        assert_eq!(result.metres, None);
        assert_eq!(result.seconds, Some(2400.));
        assert_eq!(result.highlights.len(), 1);
    }
}
