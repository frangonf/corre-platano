use tauri_plugin_fs::{FilePath, FsExt as _, OpenOptions};

use crate::{
    library::LibraryRuntime,
    maps::{ActivityRoute, ActivityTerrainProfile, MapPackManifest, MapPackService, MapPackStatus},
};

#[tauri::command]
pub async fn map_pack_status(
    maps: tauri::State<'_, MapPackService>,
) -> Result<MapPackStatus, String> {
    let service = maps.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.status())
        .await
        .map_err(|error| format!("map-pack status task failed: {error}"))?
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn install_map_pack(
    app: tauri::AppHandle,
    maps: tauri::State<'_, MapPackService>,
    path: FilePath,
) -> Result<MapPackManifest, String> {
    let mut options = OpenOptions::new();
    options.read(true);
    let mut source = app
        .fs()
        .open(path, options)
        .map_err(|error| format!("could not read the selected map pack: {error}"))?;
    let service = maps.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.install_reader(&mut source))
        .await
        .map_err(|error| format!("map-pack validation task failed: {error}"))?
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn remove_map_pack(maps: tauri::State<'_, MapPackService>) -> Result<bool, String> {
    maps.remove().map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn activity_route(
    library: tauri::State<'_, LibraryRuntime>,
    maps: tauri::State<'_, MapPackService>,
    activity_id: String,
) -> Result<Option<ActivityRoute>, String> {
    let maps = maps.inner().clone();
    super::read_library(&library, move |storage| {
        let bounds = maps.bounds().map_err(|error| error.to_string())?;
        storage
            .activity_route(&activity_id, bounds)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn activity_terrain_profile(
    library: tauri::State<'_, LibraryRuntime>,
    maps: tauri::State<'_, MapPackService>,
    activity_id: String,
) -> Result<Option<ActivityTerrainProfile>, String> {
    let storage = library.storage.clone();
    let maps = maps.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let bounds = maps.bounds().map_err(|error| error.to_string())?;
        let Some(route) = storage
            .activity_route(&activity_id, bounds)
            .map_err(|error| error.to_string())?
        else {
            return Ok(None);
        };
        maps.terrain_profile(&route)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| format!("terrain-profile task failed: {error}"))?
}
