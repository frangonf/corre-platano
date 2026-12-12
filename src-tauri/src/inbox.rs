use crate::{
    commands::{
        fit_ingress::read_fit_reader,
        imports::{enqueue, source_name},
    },
    import::{fit::sha256, queue::ImportJob, service::FitImportService},
    library::LibraryRuntime,
};
use serde::Serialize;
use tauri_plugin_fs::{FilePath, FsExt as _, OpenOptions};

#[cfg(target_os = "android")]
pub fn android() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri::Manager as _;
    tauri::plugin::Builder::new("workout-inbox")
        .setup(|app, api| {
            let handle =
                api.register_android_plugin("com.frangonf.correplatano", "WorkoutInbox")?;
            app.manage(handle);
            Ok(())
        })
        .build()
}

#[cfg(target_os = "android")]
fn paths(app: &tauri::AppHandle, action: &str) -> Result<Option<Vec<FilePath>>, String> {
    use tauri::Manager as _;
    #[derive(serde::Deserialize)]
    struct Folder {
        files: Option<Vec<FilePath>>,
        cancelled: Option<bool>,
    }
    let folder: Folder = app
        .state::<tauri::plugin::PluginHandle<tauri::Wry>>()
        .run_mobile_plugin(action, ())
        .map_err(|e| e.to_string())?;
    if folder.cancelled == Some(true) {
        return paths(app, "scan");
    }
    Ok(folder.files)
}
#[cfg(desktop)]
fn paths(app: &tauri::AppHandle, action: &str) -> Result<Option<Vec<FilePath>>, String> {
    use std::fs;
    use tauri::Manager as _;
    use tauri_plugin_dialog::DialogExt as _;
    let config = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let path = config.join("workout-inbox.json");
    if action == "disconnect" {
        if path.exists() {
            fs::remove_file(path).map_err(|e| e.to_string())?;
        }
        return Ok(None);
    }
    if action == "choose"
        && let Some(FilePath::Path(dir)) = app.dialog().file().blocking_pick_folder()
    {
        fs::create_dir_all(config).map_err(|e| e.to_string())?;
        fs::write(&path, serde_json::to_vec(&dir).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    }
    if !path.exists() {
        return Ok(None);
    }
    let folder: std::path::PathBuf =
        serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    Ok(Some(discover(&folder).map_err(|e| e.to_string())?))
}
#[cfg(desktop)]
fn discover(folder: &std::path::Path) -> std::io::Result<Vec<FilePath>> {
    let mut files = vec![];
    for entry in folder.read_dir()? {
        let e = entry?;
        if e.file_type()?.is_file()
            && e.path()
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|s| matches!(s.to_ascii_lowercase().as_str(), "fit" | "gpx" | "tcx"))
        {
            if files.len() >= 512 {
                return Err(std::io::Error::other("Choose a smaller workout folder"));
            }
            files.push(FilePath::Path(e.path()));
        }
    }
    Ok(files)
}
#[cfg(target_os = "ios")]
fn paths(_: &tauri::AppHandle, _: &str) -> Result<Option<Vec<FilePath>>, String> {
    Ok(None)
}

#[derive(Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Exercise {
    key: String,
    source: String,
    local_date: String,
    local_time: String,
    sport: String,
    duration_seconds: u64,
}

#[tauri::command]
pub async fn exercise_sessions(app: tauri::AppHandle) -> Result<Vec<Exercise>, String> {
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("Requires Health Connect".into())
    }
    #[cfg(target_os = "android")]
    {
        use tauri::Manager as _;
        #[derive(serde::Deserialize)]
        struct Page {
            sessions: Vec<Exercise>,
        }
        let page: Page = app
            .state::<tauri::plugin::PluginHandle<tauri::Wry>>()
            .run_mobile_plugin_async("sessions", ())
            .await
            .map_err(|_| "Exercise data unavailable")?;
        Ok(page
            .sessions
            .into_iter()
            .map(|mut row| {
                row.key = format!(
                    "hc-{}",
                    sha256(format!("{}:{}", row.source, row.key).as_bytes())
                );
                row
            })
            .collect())
    }
}

#[derive(Serialize)]
pub struct Scan {
    configured: bool,
    skipped: usize,
    job: Option<ImportJob>,
}
#[tauri::command]
pub async fn workout_inbox(app: tauri::AppHandle, action: String) -> Result<Scan, String> {
    if !matches!(action.as_str(), "scan" | "choose" | "disconnect") {
        return Err("Unknown folder operation".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager as _;
        static SCAN: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = SCAN.lock().map_err(|_| "Scan unavailable")?;
        let library = app.state::<LibraryRuntime>();
        let Some(paths) = paths(&app, &action)? else {
            return Ok(Scan {
                configured: false,
                skipped: 0,
                job: None,
            });
        };
        let decoder = FitImportService::new(library.storage.clone());
        let mut files = vec![];
        let mut skipped = 0;
        let mut total = 0;
        let mut seen = std::collections::HashSet::new();
        for path in paths {
            let name = source_name(&path);
            let mut opts = OpenOptions::new();
            opts.read(true);
            let bytes = match app
                .fs()
                .open(path, opts)
                .ok()
                .and_then(|mut source| read_fit_reader(&mut source).ok())
            {
                Some(bytes) => bytes,
                None => {
                    skipped += 1;
                    continue;
                }
            };
            let hash = sha256(&bytes);
            if library
                .storage
                .has_original(&hash)
                .map_err(|e| e.to_string())?
                || !seen.insert(hash)
            {
                continue;
            }
            if files.len() >= 64
                || total + bytes.len() > 64 * 1024 * 1024
                || decoder.decode_bytes(&bytes).is_err()
            {
                skipped += 1;
                continue;
            }
            total += bytes.len();
            files.push((name, bytes));
        }
        let job = if files.is_empty() {
            None
        } else {
            Some(enqueue(&library, app.clone(), files)?)
        };
        Ok(Scan {
            configured: true,
            skipped,
            job,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(all(test, desktop))]
mod tests {
    #[test]
    fn only_complete_file_names_and_no_subdirectories() {
        let d = tempfile::tempdir().unwrap();
        for f in [
            "walk.GPX",
            "run.fit",
            "other.tcx",
            "run.fit.tmp",
            "image.png",
        ] {
            std::fs::write(d.path().join(f), []).unwrap();
        }
        std::fs::create_dir(d.path().join("folder.fit")).unwrap();
        assert_eq!(super::discover(d.path()).unwrap().len(), 3);
    }
}
