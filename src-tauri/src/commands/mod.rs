pub mod activities;
pub mod backup;
pub mod coach;
pub mod coach_probe;
pub mod credentials;
pub mod fit_ingress;
pub mod imports;
pub mod maps;
pub mod metrics;
pub mod opened_files;
pub mod planner;
pub mod recovery;
pub mod tracking;

// Keep database reads and sample processing off the WebView event thread.
async fn read_library<T: Send + 'static>(
    library: &crate::library::LibraryRuntime,
    read: impl FnOnce(crate::storage::LibraryStorage) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || read(storage))
        .await
        .map_err(|error| error.to_string())?
}
