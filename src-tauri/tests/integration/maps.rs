use corre_platano_lib::{
    import::service::FitImportService,
    maps::{
        ACTIVITY_ROUTE_METHOD_VERSION, GALICIA_TERRAIN_BYTES, GALICIA_TERRAIN_SHA256, MapCoverage,
        MapPackService,
    },
    storage::LibraryStorage,
};

const BASELINE_FIT: &[u8] = include_bytes!("../fixtures/synthetic-activity.fit");

#[test]
fn storage_projects_the_selected_fit_source_as_an_honest_activity_route() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let result = FitImportService::new(storage.clone())
        .import_bytes("synthetic-activity.fit", BASELINE_FIT)
        .expect("import baseline");

    let route = storage
        .activity_route(&result.activity_ids[0], Some([-9.31, 41.80, -6.73, 43.80]))
        .expect("project route")
        .expect("activity route");

    assert_eq!(route.activity_id, result.activity_ids[0]);
    assert_eq!(
        route.source_session_id,
        "37cc3bf75f193c6135d2d950c177fa65b5b35d71298d7aa0b94547259c7a6d83:0"
    );
    assert_eq!(route.method_version, ACTIVITY_ROUTE_METHOD_VERSION);
    assert_eq!(route.source_position_count, 2_396);
    assert_eq!(route.display_position_count, 2_396);
    assert_eq!(route.coverage, MapCoverage::Covered);
    assert!(
        route.segments.len() > 1,
        "source GPS gaps must remain split"
    );
    assert!(route.start_position.is_some());
    assert!(route.end_position.is_some());
    assert!(
        route
            .segments
            .iter()
            .flat_map(|segment| &segment.points)
            .any(|point| point.recorded_speed_mps.is_none())
    );
}

#[test]
#[ignore = "requires mise run map:galicia:prepare"]
fn prepared_galicia_pack_passes_the_production_validator() {
    let project = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("project root");
    let mut archive = std::fs::File::open(project.join(".cache/maps/galicia-s6.pmtiles"))
        .expect("prepare Galicia pack first");
    let output = tempfile::tempdir().expect("temporary map directory");

    let manifest = MapPackService::new(output.path())
        .install_reader(&mut archive)
        .expect("validate prepared Galicia pack");

    assert_eq!(manifest.bytes, 120_246_929);
    assert_eq!(manifest.source_version, "20260811");
    assert_eq!(manifest.maximum_zoom, 14);
    assert_eq!(manifest.bounds, [-9.31, 41.8, -6.73, 43.8]);
}

#[test]
#[ignore = "requires both mise run map:galicia:prepare and map:galicia:terrain:prepare"]
fn prepared_terrain_pack_is_exposed_with_pinned_provenance() {
    let project = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("project root");
    let output = tempfile::tempdir().expect("temporary map directory");
    let status = MapPackService::with_bundled_terrain(
        output.path(),
        project.join(".cache/maps/galicia-s6.pmtiles"),
        project.join(".cache/maps/galicia-mdt25-terrain.pmtiles"),
    )
    .status()
    .expect("read prepared bundled status");
    let terrain = status.terrain_pack.expect("bundled terrain manifest");

    assert_eq!(terrain.bytes, GALICIA_TERRAIN_BYTES);
    assert_eq!(terrain.sha256, GALICIA_TERRAIN_SHA256);
    assert_eq!(terrain.maximum_zoom, 12);
    assert_eq!(terrain.encoding, "terrarium");
    assert!(terrain.attribution.contains("CNIG MDT25"));

    let library_root = tempfile::tempdir().expect("temporary library directory");
    let storage =
        LibraryStorage::open(library_root.path(), "Europe/Madrid").expect("open library storage");
    let imported = FitImportService::new(storage.clone())
        .import_bytes("synthetic-activity.fit", BASELINE_FIT)
        .expect("import baseline");
    let route = storage
        .activity_route(
            &imported.activity_ids[0],
            Some([-9.31, 41.80, -6.73, 43.80]),
        )
        .expect("project route")
        .expect("activity route");
    let profile = MapPackService::with_bundled_terrain(
        output.path(),
        project.join(".cache/maps/galicia-s6.pmtiles"),
        project.join(".cache/maps/galicia-mdt25-terrain.pmtiles"),
    )
    .terrain_profile(&route)
    .expect("sample prepared terrain")
    .expect("terrain profile");

    assert_eq!(profile.sampled_position_count, route.display_position_count);
    assert_eq!(profile.missing_terrain_count, 0);
    assert!(
        profile
            .samples
            .iter()
            .all(|sample| sample.terrain_elevation_m.is_some())
    );
    assert!(
        profile
            .samples
            .iter()
            .any(|sample| sample.recorded_fit_altitude_m.is_some() && sample.difference_m.is_some())
    );
}

#[test]
fn storage_returns_none_for_an_unknown_or_removed_activity() {
    let directory = tempfile::tempdir().expect("create test directory");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");

    assert!(
        storage
            .activity_route("fit:missing:0", None)
            .expect("unknown route")
            .is_none()
    );
}
