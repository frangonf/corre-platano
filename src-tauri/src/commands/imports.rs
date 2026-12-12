use tauri::Emitter as _;
use tauri_plugin_fs::{FilePath, FsExt as _, OpenOptions};

use crate::{
    commands::fit_ingress::read_fit_reader,
    import::queue::{ImportJob, ImportProgressEvent},
    library::LibraryRuntime,
    storage::DatasetRevisionEvent,
};

#[tauri::command]
pub async fn start_fit_import(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    paths: Vec<FilePath>,
) -> Result<ImportJob, String> {
    if paths.is_empty() {
        return Err("select at least one FIT file".to_string());
    }
    let mut files = Vec::with_capacity(paths.len());
    for path in paths {
        let source_name = source_name(&path);
        let mut options = OpenOptions::new();
        options.read(true);
        let mut source = app
            .fs()
            .open(path, options)
            .map_err(|error| format!("could not read {source_name}: {error}"))?;
        let bytes = tauri::async_runtime::spawn_blocking(move || read_fit_reader(&mut source))
            .await
            .map_err(|error| format!("FIT read task failed: {error}"))?
            .map_err(|error| format!("could not read {source_name}: {error}"))?;
        files.push((source_name, bytes));
    }

    enqueue(&library, app, files)
}

pub(crate) fn enqueue(
    library: &LibraryRuntime,
    app: tauri::AppHandle,
    files: Vec<(String, Vec<u8>)>,
) -> Result<ImportJob, String> {
    let job = library
        .imports
        .enqueue_bytes(files)
        .map_err(|error| error.to_string())?;
    let imports = library.imports.clone();
    let storage = library.storage.clone();
    let events = app.clone();
    let job_id = job.id;
    tauri::async_runtime::spawn_blocking(move || {
        let result = imports.run_job(job_id, |progress: ImportProgressEvent| {
            let _ = events.emit("fit-import-progress", progress);
        });
        if result.is_ok()
            && let Ok(dataset_revision) = storage.dataset_revision()
        {
            let _ = events.emit(
                "library-dataset-changed",
                DatasetRevisionEvent { dataset_revision },
            );
        }
    });
    Ok(job)
}

#[tauri::command]
pub fn get_import_job(
    library: tauri::State<'_, LibraryRuntime>,
    job_id: i64,
) -> Result<Option<ImportJob>, String> {
    library
        .imports
        .job(job_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn cancel_import_job(
    library: tauri::State<'_, LibraryRuntime>,
    job_id: i64,
) -> Result<ImportJob, String> {
    library
        .imports
        .cancel(job_id)
        .map_err(|error| error.to_string())?;
    library
        .imports
        .job(job_id)
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "import job does not exist".to_string())
}

pub(crate) fn source_name(path: &FilePath) -> String {
    match path {
        FilePath::Path(path) => path
            .file_name()
            .and_then(std::ffi::OsStr::to_str)
            .unwrap_or("selected.fit")
            .to_string(),
        FilePath::Url(url) => url
            .path_segments()
            .and_then(|mut segments| segments.next_back())
            .filter(|name| !name.is_empty())
            .unwrap_or("shared.fit")
            .to_string(),
    }
}
