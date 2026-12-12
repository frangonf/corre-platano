use crate::{
    library::LibraryRuntime,
    storage::{
        ActivityDetail, ActivityListItem, AnnotationUpdate, DuplicateResolution,
        SemanticDuplicateCandidate,
    },
};

#[tauri::command]
pub async fn list_activities(
    library: tauri::State<'_, LibraryRuntime>,
) -> Result<Vec<ActivityListItem>, String> {
    super::read_library(&library, move |storage| {
        storage.list_activities().map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn activity_detail(
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
) -> Result<Option<ActivityDetail>, String> {
    super::read_library(&library, move |storage| {
        storage
            .activity_detail(&activity_id)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub fn update_activity_annotations(
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
    expected_row_revision: i64,
    note: Option<String>,
    session_rpe: Option<i64>,
) -> Result<AnnotationUpdate, String> {
    library
        .storage
        .update_activity_annotations(
            &activity_id,
            expected_row_revision,
            note.as_deref(),
            session_rpe,
        )
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn list_duplicate_candidates(
    library: tauri::State<'_, LibraryRuntime>,
) -> Result<Vec<SemanticDuplicateCandidate>, String> {
    super::read_library(&library, move |storage| {
        storage
            .list_semantic_duplicate_candidates()
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub fn resolve_duplicate(
    library: tauri::State<'_, LibraryRuntime>,
    candidate_id: i64,
    resolution: DuplicateResolution,
) -> Result<i64, String> {
    library
        .storage
        .resolve_semantic_duplicate(candidate_id, resolution)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn select_activity_source(
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
    expected_row_revision: i64,
    source_session_id: String,
) -> Result<i64, String> {
    library
        .storage
        .select_activity_source(&activity_id, expected_row_revision, &source_session_id)
        .map_err(|error| error.to_string())
}
