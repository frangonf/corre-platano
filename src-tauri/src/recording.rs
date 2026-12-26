//! Native Android captures observations. Only Rust can commit the sealed journal
//! to the library. Keep the draft until that transaction succeeds so a retry
//! after a crash reuses the original content hash and activity identity.
use crate::{
    commands::fit_ingress::read_fit_reader,
    import::service::{FitImportService, ImportFileResult},
    library::LibraryRuntime,
    storage::{DatasetRevisionEvent, LibraryStorage},
};
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::Emitter;

#[cfg(target_os = "android")]
struct Recorder(tauri::plugin::PluginHandle<tauri::Wry>);

#[cfg(target_os = "android")]
pub fn android() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri::Manager as _;
    tauri::plugin::Builder::new("phone-recorder")
        .setup(|app, api| {
            let handle =
                api.register_android_plugin("com.frangonf.correplatano", "RecorderPlugin")?;
            app.manage(Recorder(handle));
            Ok(())
        })
        .build()
}

#[derive(Deserialize, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Status,
    Devices,
    Start,
    Pause,
    Resume,
    Lap,
    Finish,
    Save,
    Discard,
}

#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    action: Action,
    id: Option<String>,
    sport: Option<String>,
    sensor: Option<String>,
}

#[cfg(target_os = "android")]
async fn control(app: &tauri::AppHandle, request: &Request) -> Result<Value, String> {
    use tauri::Manager as _;
    app.state::<Recorder>()
        .inner()
        .0
        .run_mobile_plugin_async("control", request)
        .await
        .map_err(|error| error.to_string())
}

#[cfg(not(target_os = "android"))]
async fn control(_app: &tauri::AppHandle, _request: &Request) -> Result<Value, String> {
    Err("unsupported".into())
}

fn import_draft(storage: LibraryStorage, id: &str) -> Result<ImportFileResult, &'static str> {
    // Android getDataDir() is Tauri's app data dir. The fixed app-private
    // path is never supplied by a caller and is outside library snapshots.
    let path = storage.root().join("no_backup/recording-v1.jsonl");
    let file = std::fs::File::open(path).map_err(|_| "missing")?;
    let bytes = read_fit_reader(&mut std::io::BufReader::new(file)).map_err(|_| "read")?;
    let header = bytes
        .split(|&b| b == b'\n')
        .next()
        .filter(|v| v.len() <= 1024)
        .ok_or("invalid")?;
    let start: Value = serde_json::from_slice(header).map_err(|_| "invalid")?;
    if start["id"].as_str() != Some(id) {
        return Err("stale");
    }
    let decoded = crate::import::phone::decode(&bytes).map_err(|_| "invalid")?;
    FitImportService::new(storage)
        .import_decoded("phone-workout.jsonl", &bytes, &decoded)
        .map_err(|_| "save")
}

#[tauri::command]
pub async fn phone_recording(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    mut request: Request,
) -> Result<Value, String> {
    static COMMAND: tauri::async_runtime::Mutex<()> = tauri::async_runtime::Mutex::const_new(());
    let _guard = COMMAND.lock().await;
    if request.action != Action::Save {
        return control(&app, &request).await;
    }
    let id = request.id.clone().ok_or("missing")?;
    request.action = Action::Status;
    let status = control(&app, &request).await?;
    if status["state"] != "ready" || status["id"].as_str() != Some(&id) {
        return Err("stale".into());
    }
    let storage = library.storage.clone();
    let result = tauri::async_runtime::spawn_blocking(move || import_draft(storage, &id))
        .await
        .map_err(|_| "save")??;
    let _ = app.emit(
        "library-dataset-changed",
        DatasetRevisionEvent {
            dataset_revision: result.dataset_revision,
        },
    );
    request.action = Action::Discard;
    control(&app, &request).await?;
    Ok(json!({"state":"idle","activityId":result.activity_ids.first()}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn commits_only_a_matching_sealed_draft_and_leaves_cleanup_to_native() {
        let dir = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(dir.path(), "UTC").unwrap();
        let root = storage.root().join("no_backup");
        std::fs::create_dir(&root).unwrap();
        let path = root.join("recording-v1.jsonl");
        let start = r#"{"event":"start","id":"a","version":1,"sport":"walking","t":0,"utc":1798155000000,"offset":60}
"#;
        std::fs::write(&path, start).unwrap();
        assert!(import_draft(storage.clone(), "a").is_err());
        let sealed = format!("{start}{{\"event\":\"stop\",\"t\":22000}}\n");
        std::fs::write(&path, &sealed).unwrap();
        assert!(import_draft(storage.clone(), "b").is_err());
        assert_eq!(storage.dataset_revision().unwrap(), 0);
        let once = import_draft(storage.clone(), "a").unwrap();
        let again = import_draft(storage.clone(), "a").unwrap();
        assert_eq!(once.activity_ids, again.activity_ids);
        assert_eq!(storage.dataset_revision().unwrap(), 1);
        assert_eq!(std::fs::read_to_string(path).unwrap(), sealed);
    }
}
