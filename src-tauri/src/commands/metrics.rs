use chrono::{Duration, NaiveDate};

use crate::{
    library::LibraryRuntime,
    metrics::{
        chart::{ActivityChartData, DEFAULT_MAX_DISPLAY_POINTS, MAX_DISPLAY_POINTS},
        daily::{DailySeries, LoadSeed, METHOD_HR_RESERVE_TRIMP},
        load::AthleteProfileEntry,
        report::{
            ActivityMetricsReport, ActivitySegmentMetricsReport,
            activity_metrics as compute_activity_metrics, segment_from_elapsed, segment_metrics,
        },
    },
    storage::{RecentActivitySummary, StorageError},
};

#[tauri::command]
pub fn profile_history(
    library: tauri::State<'_, LibraryRuntime>,
) -> Result<Vec<AthleteProfileEntry>, String> {
    library.storage.profile_history().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn upsert_profile_entry(
    library: tauri::State<'_, LibraryRuntime>,
    entry: AthleteProfileEntry,
) -> Result<i64, String> {
    library
        .storage
        .upsert_profile_entry(&entry)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_profile_entry(
    library: tauri::State<'_, LibraryRuntime>,
    effective_date: String,
) -> Result<i64, String> {
    library
        .storage
        .delete_profile_entry(&effective_date)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn load_seed(
    method: String,
    library: tauri::State<'_, LibraryRuntime>,
) -> Result<Option<LoadSeed>, String> {
    library
        .storage
        .load_seed(&method)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn upsert_load_seed(
    library: tauri::State<'_, LibraryRuntime>,
    seed: LoadSeed,
) -> Result<i64, String> {
    library
        .storage
        .upsert_load_seed(&seed)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn clear_load_seed(
    method: String,
    library: tauri::State<'_, LibraryRuntime>,
) -> Result<i64, String> {
    library
        .storage
        .clear_load_seed(&method)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn activity_metrics(
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
) -> Result<Option<ActivityMetricsReport>, String> {
    super::read_library(&library, move |storage| {
        let data = storage
            .session_metric_data(&activity_id, None)
            .map_err(|e: StorageError| e.to_string())?;
        Ok(data.as_ref().map(compute_activity_metrics))
    })
    .await
}

#[tauri::command]
pub async fn activity_chart_data(
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
    max_points: Option<usize>,
) -> Result<Option<ActivityChartData>, String> {
    super::read_library(&library, move |storage| {
        let max_points = max_points.unwrap_or(DEFAULT_MAX_DISPLAY_POINTS);
        if !(2..=MAX_DISPLAY_POINTS).contains(&max_points) {
            return Err(format!(
                "chart point limit must be between 2 and {MAX_DISPLAY_POINTS}"
            ));
        }
        storage
            .activity_chart_data(&activity_id, max_points)
            .map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn activity_segment_metrics(
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
    start_elapsed_seconds: f64,
    end_elapsed_seconds: f64,
) -> Result<Option<ActivitySegmentMetricsReport>, String> {
    super::read_library(&library, move |storage| {
        let data = storage
            .session_metric_data(&activity_id, None)
            .map_err(|e: StorageError| e.to_string())?;
        let Some(data) = data else {
            return Ok(None);
        };
        let segment =
            segment_from_elapsed(&data.session, start_elapsed_seconds, end_elapsed_seconds)?;
        Ok(Some(segment_metrics(&data, segment)))
    })
    .await
}

#[tauri::command]
pub async fn recent_activity_summary(
    library: tauri::State<'_, LibraryRuntime>,
) -> Result<RecentActivitySummary, String> {
    super::read_library(&library, move |storage| {
        let end_date = storage
            .today_local_date()
            .map_err(|error| error.to_string())?;
        let end =
            NaiveDate::parse_from_str(&end_date, "%Y-%m-%d").map_err(|error| error.to_string())?;
        let start_date = (end - Duration::days(6)).format("%Y-%m-%d").to_string();
        storage
            .recent_activity_summary(&start_date, &end_date)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn daily_series(
    library: tauri::State<'_, LibraryRuntime>,
    method: Option<String>,
) -> Result<DailySeries, String> {
    super::read_library(&library, move |storage| {
        let method = method.unwrap_or_else(|| METHOD_HR_RESERVE_TRIMP.to_owned());
        if !crate::metrics::daily::DAILY_LOAD_METHODS.contains(&method.as_str()) {
            return Err(format!("unknown load method: {method}"));
        }
        let seed = storage.load_seed(&method).map_err(|e| e.to_string())?;
        storage
            .daily_series(&method, seed.as_ref(), false)
            .map_err(|e| e.to_string())
    })
    .await
}
