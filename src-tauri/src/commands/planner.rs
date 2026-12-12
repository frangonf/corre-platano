use tauri_plugin_fs::{FilePath, FsExt as _, OpenOptions};

use crate::{
    import::service::{FitImportService, ReplaceManualWithFitResult},
    library::LibraryRuntime,
    planner::{
        NewManualActivity, NewPlan, NewPlanTemplate, PlanDeletionResult, PlanMutationResult,
        PlannerBatchChange, PlannerBatchResult, PlannerCalendar, PlannerUndoResult,
        PlanningContext, PlanningContextInput, TemplateMutationResult,
    },
};

#[tauri::command]
pub fn apply_planner_batch(
    library: tauri::State<'_, LibraryRuntime>,
    batch_id: String,
    changes: Vec<PlannerBatchChange>,
    expected_calendar_revision: i64,
) -> Result<PlannerBatchResult, String> {
    library
        .storage
        .apply_planner_batch(&batch_id, &changes, expected_calendar_revision)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn planning_context(
    library: tauri::State<'_, LibraryRuntime>,
) -> Result<PlanningContext, String> {
    super::read_library(&library, move |storage| {
        storage
            .planning_context()
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub fn update_planning_context(
    library: tauri::State<'_, LibraryRuntime>,
    input: PlanningContextInput,
    expected_row_revision: i64,
) -> Result<PlanningContext, String> {
    library
        .storage
        .update_planning_context(&input, expected_row_revision)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn planner_calendar(
    library: tauri::State<'_, LibraryRuntime>,
    range_start: String,
    range_end: String,
) -> Result<PlannerCalendar, String> {
    super::read_library(&library, move |storage| {
        storage
            .planner_calendar(&range_start, &range_end)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub fn create_plan(
    library: tauri::State<'_, LibraryRuntime>,
    input: NewPlan,
    expected_calendar_revision: i64,
    idempotency_key: String,
) -> Result<PlanMutationResult, String> {
    library
        .storage
        .create_plan(&input, expected_calendar_revision, &idempotency_key)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn update_plan(
    library: tauri::State<'_, LibraryRuntime>,
    plan_id: String,
    input: crate::planner::PlanUpdate,
    expected_plan_revision: i64,
    expected_calendar_revision: i64,
    idempotency_key: String,
) -> Result<PlanMutationResult, String> {
    library
        .storage
        .update_plan(
            &plan_id,
            &input,
            expected_plan_revision,
            expected_calendar_revision,
            &idempotency_key,
        )
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn delete_plan(
    library: tauri::State<'_, LibraryRuntime>,
    plan_id: String,
    expected_plan_revision: i64,
    expected_calendar_revision: i64,
    idempotency_key: String,
) -> Result<PlanDeletionResult, String> {
    library
        .storage
        .delete_plan(
            &plan_id,
            expected_plan_revision,
            expected_calendar_revision,
            &idempotency_key,
        )
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn copy_plan(
    library: tauri::State<'_, LibraryRuntime>,
    source_plan_id: String,
    local_date: String,
    local_time: Option<String>,
    expected_calendar_revision: i64,
    idempotency_key: String,
) -> Result<PlanMutationResult, String> {
    library
        .storage
        .copy_plan(
            &source_plan_id,
            &local_date,
            local_time.as_deref(),
            expected_calendar_revision,
            &idempotency_key,
        )
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn create_plan_template(
    library: tauri::State<'_, LibraryRuntime>,
    input: NewPlanTemplate,
    expected_calendar_revision: i64,
    idempotency_key: String,
) -> Result<TemplateMutationResult, String> {
    library
        .storage
        .create_plan_template(&input, expected_calendar_revision, &idempotency_key)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn create_plan_from_template(
    library: tauri::State<'_, LibraryRuntime>,
    template_id: String,
    local_date: String,
    local_time: Option<String>,
    expected_template_revision: i64,
    expected_calendar_revision: i64,
    idempotency_key: String,
) -> Result<PlanMutationResult, String> {
    library
        .storage
        .create_plan_from_template(
            &template_id,
            &local_date,
            local_time.as_deref(),
            expected_template_revision,
            expected_calendar_revision,
            &idempotency_key,
        )
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn create_manual_activity(
    library: tauri::State<'_, LibraryRuntime>,
    input: NewManualActivity,
    expected_calendar_revision: i64,
    idempotency_key: String,
) -> Result<crate::planner::ManualActivityMutationResult, String> {
    library
        .storage
        .create_manual_activity(&input, expected_calendar_revision, &idempotency_key)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn suggest_plan_actuals(
    library: tauri::State<'_, LibraryRuntime>,
    plan_id: String,
    limit: usize,
) -> Result<Vec<crate::planner::PlanActualSuggestion>, String> {
    library
        .storage
        .suggest_plan_actuals(&plan_id, limit)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn link_plan_actual(
    library: tauri::State<'_, LibraryRuntime>,
    plan_id: String,
    activity_id: String,
    expected_plan_revision: i64,
    expected_calendar_revision: i64,
    idempotency_key: String,
) -> Result<PlanMutationResult, String> {
    library
        .storage
        .link_plan_actual(
            &plan_id,
            &activity_id,
            expected_plan_revision,
            expected_calendar_revision,
            &idempotency_key,
        )
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn unlink_plan_actual(
    library: tauri::State<'_, LibraryRuntime>,
    plan_id: String,
    activity_id: String,
    expected_plan_revision: i64,
    expected_calendar_revision: i64,
    idempotency_key: String,
) -> Result<PlanMutationResult, String> {
    library
        .storage
        .unlink_plan_actual(
            &plan_id,
            &activity_id,
            expected_plan_revision,
            expected_calendar_revision,
            &idempotency_key,
        )
        .map_err(|error| error.to_string())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceManualWithFitInput {
    manual_activity_id: String,
    expected_manual_revision: i64,
    source_name: String,
    path: FilePath,
    selected_session_ordinal: usize,
    expected_calendar_revision: i64,
    idempotency_key: String,
}

#[tauri::command]
pub async fn replace_manual_with_fit(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    input: ReplaceManualWithFitInput,
) -> Result<ReplaceManualWithFitResult, String> {
    let ReplaceManualWithFitInput {
        manual_activity_id,
        expected_manual_revision,
        source_name,
        path,
        selected_session_ordinal,
        expected_calendar_revision,
        idempotency_key,
    } = input;
    let mut options = OpenOptions::new();
    options.read(true);
    let mut source = app
        .fs()
        .open(path, options)
        .map_err(|error| error.to_string())?;
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = crate::commands::fit_ingress::read_fit_reader(&mut source)
            .map_err(|error| error.to_string())?;
        FitImportService::new(storage)
            .replace_manual_with_fit(
                &manual_activity_id,
                expected_manual_revision,
                &source_name,
                &bytes,
                selected_session_ordinal,
                expected_calendar_revision,
                &idempotency_key,
            )
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn undo_planner_mutation(
    library: tauri::State<'_, LibraryRuntime>,
    target_idempotency_key: String,
    expected_calendar_revision: i64,
    idempotency_key: String,
) -> Result<PlannerUndoResult, String> {
    library
        .storage
        .undo_planner_mutation(
            &target_idempotency_key,
            expected_calendar_revision,
            &idempotency_key,
        )
        .map_err(|error| error.to_string())
}
#[tauri::command]
pub async fn reconcile_workout(
    library: tauri::State<'_, LibraryRuntime>,
    input: crate::planner::ReconcileWorkout,
    idempotency_key: String,
) -> Result<i64, String> {
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        storage
            .reconcile_workout(&input, &idempotency_key)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
