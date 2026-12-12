use crate::{
    library::LibraryRuntime,
    tracking::{
        GoalDefinition, GoalRevision, NewGoal, NewRouteGroup, NewSavedComparison, NewShoe,
        RouteGroup, SavedComparison, Shoe, TrackingDashboard,
    },
};

#[tauri::command]
pub async fn tracking_dashboard(
    library: tauri::State<'_, LibraryRuntime>,
    on_date: String,
) -> Result<TrackingDashboard, String> {
    super::read_library(&library, move |storage| {
        storage
            .tracking_dashboard(&on_date)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub fn create_goal(
    library: tauri::State<'_, LibraryRuntime>,
    input: NewGoal,
) -> Result<GoalDefinition, String> {
    library
        .storage
        .create_goal(&input)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn revise_goal(
    library: tauri::State<'_, LibraryRuntime>,
    input: GoalRevision,
) -> Result<GoalDefinition, String> {
    library
        .storage
        .revise_goal(&input)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn archive_goal(
    library: tauri::State<'_, LibraryRuntime>,
    id: String,
    expected_row_revision: i64,
) -> Result<i64, String> {
    library
        .storage
        .archive_goal(&id, expected_row_revision)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn create_shoe(
    library: tauri::State<'_, LibraryRuntime>,
    input: NewShoe,
) -> Result<Shoe, String> {
    library
        .storage
        .create_shoe(&input)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn archive_shoe(
    library: tauri::State<'_, LibraryRuntime>,
    id: String,
    expected_row_revision: i64,
) -> Result<i64, String> {
    library
        .storage
        .archive_shoe(&id, expected_row_revision)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_default_shoe(
    library: tauri::State<'_, LibraryRuntime>,
    shoe_id: Option<String>,
) -> Result<i64, String> {
    library
        .storage
        .set_default_shoe(shoe_id.as_deref())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn assign_activity_shoe(
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
    shoe_id: Option<String>,
) -> Result<i64, String> {
    library
        .storage
        .assign_activity_shoe(&activity_id, shoe_id.as_deref())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn create_saved_comparison(
    library: tauri::State<'_, LibraryRuntime>,
    input: NewSavedComparison,
) -> Result<SavedComparison, String> {
    library
        .storage
        .create_saved_comparison(&input)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn create_route_group(
    library: tauri::State<'_, LibraryRuntime>,
    input: NewRouteGroup,
) -> Result<RouteGroup, String> {
    library
        .storage
        .create_route_group(&input)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn remove_activity(
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
) -> Result<i64, String> {
    library
        .storage
        .remove_activity(&activity_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn restore_activity(
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
) -> Result<i64, String> {
    library
        .storage
        .restore_activity(&activity_id)
        .map_err(|error| error.to_string())
}
