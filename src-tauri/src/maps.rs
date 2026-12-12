use std::{
    collections::HashMap,
    fmt,
    fs::{self, File, OpenOptions},
    io::{self, Read as _, Seek as _, SeekFrom, Write as _},
    path::{Path, PathBuf},
    sync::{Arc, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};

use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

use crate::{
    metrics::{
        LapRecord, MetricSample, MetricSession, MetricTimerEvent,
        timeline::{MAX_SAMPLE_INTERVAL_SECONDS, build_timeline},
    },
    storage::{LibraryStorage, StorageError},
};

pub const ACTIVITY_ROUTE_METHOD_VERSION: &str = "activity-route/v1";
pub const TERRAIN_ELEVATION_METHOD_VERSION: &str = "cnig-mdt25-terrarium-z12/v1";
pub const GALICIA_PACK_SHA256: &str =
    "d46cc193ea281675821237c58b87aea8c223939d7556862cc9e9d10a2c24afb9";
pub const GALICIA_PACK_BYTES: u64 = 120_246_929;
pub const GALICIA_PACK_BOUNDS: [f64; 4] = [-9.31, 41.80, -6.73, 43.80];
pub const GALICIA_PACK_MAXIMUM_ZOOM: u8 = 14;
pub const GALICIA_PACK_SOURCE_VERSION: &str = "20260811";
pub const GALICIA_PACK_SOURCE_URL: &str = "https://build.protomaps.com/20260811.pmtiles";
const GALICIA_PACK_ID: &str = "galicia-protomaps-20260811-z14";
const LEGACY_GALICIA_PACK_SHA256: &str =
    "a9aae7c7889d8423a59038657c8699aadb24d2d4993fa9b1d352a4d62092599e";
const LEGACY_GALICIA_PACK_BYTES: u64 = 120_601_195;
pub const GALICIA_TERRAIN_SHA256: &str =
    "170abb2cc7428673f3645698e7876e69160dd3548079dea974e1aff491b67fc6";
pub const GALICIA_TERRAIN_BYTES: u64 = 118_359_490;
pub const GALICIA_TERRAIN_MAXIMUM_ZOOM: u8 = 12;
pub const GALICIA_TERRAIN_SOURCE_VERSION: &str = "CNIG MDT25 WCS snapshot 2026-09-16";
pub const GALICIA_TERRAIN_SOURCE_URL: &str = "https://servicios.idee.es/wcs-inspire/mdt";
const GALICIA_TERRAIN_ATTRIBUTION: &str =
    "Obra derivada de CNIG MDT25 (PNOA-LiDAR, WCS 2026-09-16) · CC BY 4.0 scne.es";
pub const GALICIA_TERRAIN_RIGHTS_URL: &str =
    "https://www.ign.es/resources/licencia/Condiciones_licenciaUso_IGN.pdf";
pub const MAP_STYLE_VERSION: &str = "protomaps-light-es/v1";
pub const MAP_GLYPHS_VERSION: &str = "bundled-noto/v1";
pub const MAP_SPRITES_VERSION: &str = "text-only-no-sprites/v1";
pub const MAP_PACK_MAX_BYTES: u64 = 150 * 1024 * 1024;
pub const MAX_ROUTE_DISPLAY_POINTS: usize = 12_000;
const PMTILES_HEADER_BYTES: usize = 127;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MapCoverage {
    Covered,
    Partial,
    Outside,
    NoPack,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RouteGapReason {
    MissingPosition,
    InvalidPosition,
    TimerPause,
    ExcessiveTimeGap,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutePoint {
    pub elapsed_seconds: f64,
    pub latitude: f64,
    pub longitude: f64,
    pub recorded_speed_mps: Option<f64>,
    pub recorded_altitude_m: Option<f64>,
    pub lap_ordinal: Option<usize>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteSegment {
    pub ordinal: usize,
    pub points: Vec<RoutePoint>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteGap {
    pub start_elapsed_seconds: f64,
    pub end_elapsed_seconds: f64,
    pub reason: RouteGapReason,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityRoute {
    pub activity_id: String,
    pub source_session_id: String,
    pub method: String,
    pub method_version: String,
    pub segments: Vec<RouteSegment>,
    pub gaps: Vec<RouteGap>,
    pub start_position: Option<RoutePoint>,
    pub end_position: Option<RoutePoint>,
    pub source_position_count: usize,
    pub display_position_count: usize,
    pub downsampled: bool,
    pub coverage: MapCoverage,
    pub pack_bounds: Option<[f64; 4]>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerrainElevationSample {
    pub elapsed_seconds: f64,
    pub latitude: f64,
    pub longitude: f64,
    pub recorded_fit_altitude_m: Option<f64>,
    pub terrain_elevation_m: Option<f64>,
    pub difference_m: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityTerrainProfile {
    pub activity_id: String,
    pub source_session_id: String,
    pub method: String,
    pub method_version: String,
    pub terrain_source: String,
    pub terrain_source_version: String,
    pub terrain_encoding: String,
    pub samples: Vec<TerrainElevationSample>,
    pub sampled_position_count: usize,
    pub missing_terrain_count: usize,
}

pub fn build_activity_route(
    session: &MetricSession,
    samples: &[MetricSample],
    timer_events: &[MetricTimerEvent],
    laps: &[LapRecord],
    pack_bounds: Option<[f64; 4]>,
) -> ActivityRoute {
    let timeline = build_timeline(
        samples,
        timer_events,
        session.start_time_utc,
        session.end_time_utc,
        session.timer_seconds,
        session.elapsed_seconds,
    );
    let source_position_count = samples
        .iter()
        .filter(|sample| {
            sample.position_lat_semicircles.is_some() && sample.position_long_semicircles.is_some()
        })
        .count();
    let mut segments = Vec::new();
    let mut current = Vec::new();
    let mut gaps = Vec::new();
    let mut previous_valid_timestamp = None;
    let mut barrier = false;

    for sample in samples {
        let elapsed = (sample.timestamp_utc - session.start_time_utc).max(0) as f64;
        let position = match (
            sample.position_lat_semicircles,
            sample.position_long_semicircles,
        ) {
            (Some(latitude), Some(longitude)) => {
                let latitude = semicircles_to_degrees(latitude);
                let longitude = semicircles_to_degrees(longitude);
                if latitude.is_finite()
                    && longitude.is_finite()
                    && (-90.0..=90.0).contains(&latitude)
                    && (-180.0..=180.0).contains(&longitude)
                {
                    Ok((latitude, longitude))
                } else {
                    Err(RouteGapReason::InvalidPosition)
                }
            }
            _ => Err(RouteGapReason::MissingPosition),
        };
        let (latitude, longitude) = match position {
            Ok(position) => position,
            Err(reason) => {
                push_segment(&mut segments, &mut current);
                gaps.push(RouteGap {
                    start_elapsed_seconds: elapsed,
                    end_elapsed_seconds: elapsed,
                    reason,
                });
                barrier = true;
                continue;
            }
        };

        if let Some(previous) = previous_valid_timestamp
            && !barrier
        {
            let duration = sample.timestamp_utc - previous;
            let reason = if interval_crosses_pause(
                &timeline.running_intervals,
                previous,
                sample.timestamp_utc,
            ) {
                Some(RouteGapReason::TimerPause)
            } else if duration <= 0 || duration as f64 > MAX_SAMPLE_INTERVAL_SECONDS {
                Some(RouteGapReason::ExcessiveTimeGap)
            } else {
                None
            };
            if let Some(reason) = reason {
                push_segment(&mut segments, &mut current);
                gaps.push(RouteGap {
                    start_elapsed_seconds: (previous - session.start_time_utc).max(0) as f64,
                    end_elapsed_seconds: elapsed,
                    reason,
                });
            }
        }

        current.push(RoutePoint {
            elapsed_seconds: elapsed,
            latitude,
            longitude,
            recorded_speed_mps: sample
                .speed_mps
                .filter(|speed| speed.is_finite() && *speed >= 0.0),
            recorded_altitude_m: sample.altitude_m.filter(|altitude| altitude.is_finite()),
            lap_ordinal: lap_at(laps, sample.timestamp_utc),
        });
        previous_valid_timestamp = Some(sample.timestamp_utc);
        barrier = false;
    }
    push_segment(&mut segments, &mut current);

    let valid_position_count = segments.iter().map(|segment| segment.points.len()).sum();
    let coverage = route_coverage(&segments, pack_bounds);
    let downsampled = valid_position_count > MAX_ROUTE_DISPLAY_POINTS;
    if downsampled {
        segments = downsample_route_segments(segments, valid_position_count);
    }
    let display_position_count = segments.iter().map(|segment| segment.points.len()).sum();
    let start_position = segments
        .iter()
        .find_map(|segment| segment.points.first())
        .cloned();
    let end_position = segments
        .iter()
        .rev()
        .find_map(|segment| segment.points.last())
        .cloned();
    ActivityRoute {
        activity_id: session.activity_id.clone(),
        source_session_id: session.source_session_id.clone(),
        method: "selected-source recorded GPS projection".to_owned(),
        method_version: ACTIVITY_ROUTE_METHOD_VERSION.to_owned(),
        segments,
        gaps,
        start_position,
        end_position,
        source_position_count,
        display_position_count,
        downsampled,
        coverage,
        pack_bounds,
    }
}

fn downsample_route_segments(segments: Vec<RouteSegment>, point_count: usize) -> Vec<RouteSegment> {
    let stride = point_count
        .div_ceil(MAX_ROUTE_DISPLAY_POINTS.saturating_sub(2))
        .max(1);
    let mut global_index = 0_usize;
    let mut displayed = Vec::new();
    for segment in segments {
        let points = segment
            .points
            .into_iter()
            .filter(|_| {
                let keep = global_index == 0
                    || global_index + 1 == point_count
                    || global_index.is_multiple_of(stride);
                global_index += 1;
                keep
            })
            .collect::<Vec<_>>();
        if !points.is_empty() {
            displayed.push(RouteSegment {
                ordinal: displayed.len(),
                points,
            });
        }
    }
    displayed
}

fn push_segment(segments: &mut Vec<RouteSegment>, current: &mut Vec<RoutePoint>) {
    if current.is_empty() {
        return;
    }
    segments.push(RouteSegment {
        ordinal: segments.len(),
        points: std::mem::take(current),
    });
}

fn interval_crosses_pause(
    running_intervals: &[crate::metrics::timeline::RunningInterval],
    start: i64,
    end: i64,
) -> bool {
    if end <= start || running_intervals.is_empty() {
        return false;
    }
    let covered = running_intervals
        .iter()
        .map(|interval| {
            (interval.end_timestamp.min(end) - interval.start_timestamp.max(start)).max(0)
        })
        .sum::<i64>();
    covered < end - start
}

fn lap_at(laps: &[LapRecord], timestamp: i64) -> Option<usize> {
    laps.iter().find_map(|lap| {
        let start = lap.start_time_utc?;
        let end = lap.end_time_utc?;
        (timestamp >= start && timestamp <= end).then_some(lap.ordinal)
    })
}

fn semicircles_to_degrees(value: i64) -> f64 {
    value as f64 * 180.0 / 2_147_483_648.0
}

fn route_coverage(segments: &[RouteSegment], bounds: Option<[f64; 4]>) -> MapCoverage {
    let Some([west, south, east, north]) = bounds else {
        return MapCoverage::NoPack;
    };
    let points = segments.iter().flat_map(|segment| &segment.points);
    let (inside, total) = points.fold((0_usize, 0_usize), |(inside, total), point| {
        (
            inside
                + usize::from(
                    point.longitude >= west
                        && point.longitude <= east
                        && point.latitude >= south
                        && point.latitude <= north,
                ),
            total + 1,
        )
    });
    match (inside, total) {
        (_, 0) | (0, _) => MapCoverage::Outside,
        (inside, total) if inside == total => MapCoverage::Covered,
        _ => MapCoverage::Partial,
    }
}

#[derive(Clone, Debug)]
pub struct MapPackContract {
    bytes: u64,
    sha256: String,
    bounds: [f64; 4],
    maximum_zoom: u8,
}

impl MapPackContract {
    pub fn galicia() -> Self {
        Self {
            bytes: GALICIA_PACK_BYTES,
            sha256: GALICIA_PACK_SHA256.to_owned(),
            bounds: GALICIA_PACK_BOUNDS,
            maximum_zoom: GALICIA_PACK_MAXIMUM_ZOOM,
        }
    }

    #[cfg(test)]
    fn for_test(bytes: u64, sha256: String, bounds: [f64; 4], maximum_zoom: u8) -> Self {
        Self {
            bytes,
            sha256,
            bounds,
            maximum_zoom,
        }
    }
}

#[derive(Clone, Debug)]
pub struct TerrainPackContract {
    bytes: u64,
    sha256: String,
    bounds: [f64; 4],
    maximum_zoom: u8,
    verify_archive: bool,
}

impl TerrainPackContract {
    pub fn galicia() -> Self {
        Self {
            bytes: GALICIA_TERRAIN_BYTES,
            sha256: GALICIA_TERRAIN_SHA256.to_owned(),
            bounds: GALICIA_PACK_BOUNDS,
            maximum_zoom: GALICIA_TERRAIN_MAXIMUM_ZOOM,
            verify_archive: true,
        }
    }

    #[cfg(test)]
    fn for_test(bytes: u64, sha256: String, bounds: [f64; 4], maximum_zoom: u8) -> Self {
        Self {
            bytes,
            sha256,
            bounds,
            maximum_zoom,
            verify_archive: false,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MapPackOrigin {
    Bundled,
    #[default]
    Override,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapPackManifest {
    pub schema_version: u8,
    #[serde(default)]
    pub origin: MapPackOrigin,
    pub id: String,
    pub name: String,
    pub bytes: u64,
    pub sha256: String,
    pub bounds: [f64; 4],
    pub minimum_zoom: u8,
    pub maximum_zoom: u8,
    pub pmtiles_spec_version: u8,
    pub tile_type: String,
    pub source_url: String,
    pub source_version: String,
    pub style_version: String,
    pub glyphs_version: String,
    pub sprites_version: String,
    pub attribution: String,
    pub rights_url: String,
    pub installed_at_utc: i64,
    pub archive_path: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerrainPackManifest {
    pub schema_version: u8,
    pub id: String,
    pub name: String,
    pub bytes: u64,
    pub sha256: String,
    pub bounds: [f64; 4],
    pub minimum_zoom: u8,
    pub maximum_zoom: u8,
    pub pmtiles_spec_version: u8,
    pub tile_type: String,
    pub encoding: String,
    pub source_url: String,
    pub source_version: String,
    pub attribution: String,
    pub rights_url: String,
    pub archive_path: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapPackStatus {
    pub pack: Option<MapPackManifest>,
    pub terrain_pack: Option<TerrainPackManifest>,
}

#[derive(Debug)]
pub struct MapError(String);

impl MapError {
    fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }
}

impl fmt::Display for MapError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for MapError {}

impl From<io::Error> for MapError {
    fn from(error: io::Error) -> Self {
        Self::new(error.to_string())
    }
}

impl From<serde_json::Error> for MapError {
    fn from(error: serde_json::Error) -> Self {
        Self::new(error.to_string())
    }
}

#[derive(Clone, Debug)]
pub struct MapPackService {
    root: PathBuf,
    bundled_archive: Option<PathBuf>,
    bundled_terrain_archive: Option<PathBuf>,
    contract: MapPackContract,
    terrain_contract: TerrainPackContract,
    terrain_verification: Arc<OnceLock<Result<(), String>>>,
}

impl MapPackService {
    pub(crate) fn for_workspace(root: &Path) -> Self {
        let directory = root.join("map-packs");
        #[cfg(target_os = "android")]
        {
            Self::with_bundled_terrain(
                &directory,
                directory.join("bundled.pmtiles"),
                directory.join("bundled-terrain.pmtiles"),
            )
        }
        #[cfg(not(target_os = "android"))]
        {
            Self::new(directory)
        }
    }

    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self::with_contract(root, MapPackContract::galicia())
    }

    pub fn with_bundled(root: impl Into<PathBuf>, bundled_archive: impl Into<PathBuf>) -> Self {
        Self::with_bundled_contract(root, bundled_archive, MapPackContract::galicia())
    }

    pub fn with_bundled_terrain(
        root: impl Into<PathBuf>,
        bundled_archive: impl Into<PathBuf>,
        bundled_terrain_archive: impl Into<PathBuf>,
    ) -> Self {
        Self::with_bundled_contracts(
            root,
            bundled_archive,
            MapPackContract::galicia(),
            bundled_terrain_archive,
            TerrainPackContract::galicia(),
        )
    }

    pub fn with_contract(root: impl Into<PathBuf>, contract: MapPackContract) -> Self {
        Self {
            root: root.into(),
            bundled_archive: None,
            bundled_terrain_archive: None,
            contract,
            terrain_contract: TerrainPackContract::galicia(),
            terrain_verification: Arc::new(OnceLock::new()),
        }
    }

    fn with_bundled_contract(
        root: impl Into<PathBuf>,
        bundled_archive: impl Into<PathBuf>,
        contract: MapPackContract,
    ) -> Self {
        Self {
            root: root.into(),
            bundled_archive: Some(bundled_archive.into()),
            bundled_terrain_archive: None,
            contract,
            terrain_contract: TerrainPackContract::galicia(),
            terrain_verification: Arc::new(OnceLock::new()),
        }
    }

    fn with_bundled_contracts(
        root: impl Into<PathBuf>,
        bundled_archive: impl Into<PathBuf>,
        contract: MapPackContract,
        bundled_terrain_archive: impl Into<PathBuf>,
        terrain_contract: TerrainPackContract,
    ) -> Self {
        Self {
            root: root.into(),
            bundled_archive: Some(bundled_archive.into()),
            bundled_terrain_archive: Some(bundled_terrain_archive.into()),
            contract,
            terrain_contract,
            terrain_verification: Arc::new(OnceLock::new()),
        }
    }

    pub fn install_reader(&self, reader: &mut impl io::Read) -> Result<MapPackManifest, MapError> {
        fs::create_dir_all(&self.root)?;
        let staging = self.root.join(".installing.pmtiles");
        let _ = fs::remove_file(&staging);
        let result = self.stage_and_validate(reader, &staging);
        let manifest = match result {
            Ok(manifest) => manifest,
            Err(error) => {
                let _ = fs::remove_file(&staging);
                return Err(error);
            }
        };
        let archive = self.archive_path();
        fs::rename(&staging, &archive)?;
        let manifest_path = self.manifest_path();
        let manifest_staging = self.root.join(".manifest.json");
        fs::write(&manifest_staging, serde_json::to_vec_pretty(&manifest)?)?;
        fs::rename(manifest_staging, manifest_path)?;
        Ok(manifest)
    }

    pub fn status(&self) -> Result<MapPackStatus, MapError> {
        let terrain_pack = self.bundled_terrain_manifest()?;
        let manifest_path = self.manifest_path();
        let archive_path = self.archive_path();
        if !manifest_path.exists() && !archive_path.exists() {
            if let Some(bundled) = &self.bundled_archive
                && (!bundled.exists() || fs::metadata(bundled)?.len() != self.contract.bytes)
            {
                return Err(MapError::new(
                    "bundled Galicia map is unavailable or incomplete",
                ));
            }
            return Ok(MapPackStatus {
                pack: self.bundled_manifest(),
                terrain_pack,
            });
        }
        if !manifest_path.exists() || !archive_path.exists() {
            return Err(MapError::new(
                "offline map pack is incomplete; remove and add it again",
            ));
        }
        let manifest: MapPackManifest = serde_json::from_slice(&fs::read(manifest_path)?)?;
        let bytes = fs::metadata(archive_path)?.len();
        let current = bytes == self.contract.bytes && manifest.sha256 == self.contract.sha256;
        // Repinning the bundled map does not take away an already validated override.
        let legacy =
            bytes == LEGACY_GALICIA_PACK_BYTES && manifest.sha256 == LEGACY_GALICIA_PACK_SHA256;
        if bytes != manifest.bytes || !(current || legacy) {
            return Err(MapError::new(
                "offline map pack no longer matches its validated manifest",
            ));
        }
        Ok(MapPackStatus {
            pack: Some(manifest),
            terrain_pack,
        })
    }

    pub fn remove(&self) -> Result<bool, MapError> {
        let manifest = self.manifest_path();
        let archive = self.archive_path();
        let existed = manifest.exists() || archive.exists();
        if manifest.exists() {
            fs::remove_file(manifest)?;
        }
        if archive.exists() {
            fs::remove_file(archive)?;
        }
        let _ = fs::remove_file(self.root.join(".installing.pmtiles"));
        let _ = fs::remove_file(self.root.join(".manifest.json"));
        Ok(existed)
    }

    pub fn bounds(&self) -> Result<Option<[f64; 4]>, MapError> {
        Ok(self.status()?.pack.map(|pack| pack.bounds))
    }

    pub fn terrain_profile(
        &self,
        route: &ActivityRoute,
    ) -> Result<Option<ActivityTerrainProfile>, MapError> {
        let Some(manifest) = self.bundled_terrain_manifest()? else {
            return Ok(None);
        };
        let mut archive = TerrainArchive::open(Path::new(&manifest.archive_path))?;
        let samples = route
            .segments
            .iter()
            .flat_map(|segment| &segment.points)
            .map(|point| {
                let terrain_elevation_m = archive.elevation_at(point.longitude, point.latitude)?;
                Ok(TerrainElevationSample {
                    elapsed_seconds: point.elapsed_seconds,
                    latitude: point.latitude,
                    longitude: point.longitude,
                    recorded_fit_altitude_m: point.recorded_altitude_m,
                    terrain_elevation_m,
                    difference_m: point
                        .recorded_altitude_m
                        .zip(terrain_elevation_m)
                        .map(|(recorded, terrain)| recorded - terrain),
                })
            })
            .collect::<Result<Vec<_>, MapError>>()?;
        let missing_terrain_count = samples
            .iter()
            .filter(|sample| sample.terrain_elevation_m.is_none())
            .count();
        Ok(Some(ActivityTerrainProfile {
            activity_id: route.activity_id.clone(),
            source_session_id: route.source_session_id.clone(),
            method: "nearest encoded DEM pixel at zoom 12; no route interpolation".to_owned(),
            method_version: TERRAIN_ELEVATION_METHOD_VERSION.to_owned(),
            terrain_source: "CNIG/IGN MDT25".to_owned(),
            terrain_source_version: manifest.source_version,
            terrain_encoding: manifest.encoding,
            sampled_position_count: samples.len(),
            missing_terrain_count,
            samples,
        }))
    }

    fn bundled_manifest(&self) -> Option<MapPackManifest> {
        let archive_path = self.bundled_archive.as_ref()?;
        Some(MapPackManifest {
            schema_version: 1,
            origin: MapPackOrigin::Bundled,
            id: GALICIA_PACK_ID.to_owned(),
            name: "Galicia offline map".to_owned(),
            bytes: self.contract.bytes,
            sha256: self.contract.sha256.clone(),
            bounds: self.contract.bounds,
            minimum_zoom: 0,
            maximum_zoom: self.contract.maximum_zoom,
            pmtiles_spec_version: 3,
            tile_type: "mvt".to_owned(),
            source_url: GALICIA_PACK_SOURCE_URL.to_owned(),
            source_version: GALICIA_PACK_SOURCE_VERSION.to_owned(),
            style_version: MAP_STYLE_VERSION.to_owned(),
            glyphs_version: MAP_GLYPHS_VERSION.to_owned(),
            sprites_version: MAP_SPRITES_VERSION.to_owned(),
            attribution: "© OpenStreetMap contributors · Protomaps".to_owned(),
            rights_url: "https://www.openstreetmap.org/copyright".to_owned(),
            installed_at_utc: 0,
            archive_path: archive_path.to_string_lossy().into_owned(),
        })
    }

    fn bundled_terrain_manifest(&self) -> Result<Option<TerrainPackManifest>, MapError> {
        let Some(archive_path) = &self.bundled_terrain_archive else {
            return Ok(None);
        };
        if !archive_path.exists()
            || fs::metadata(archive_path)?.len() != self.terrain_contract.bytes
        {
            return Err(MapError::new(
                "bundled Galicia terrain is unavailable or incomplete",
            ));
        }
        if self.terrain_contract.verify_archive {
            self.terrain_verification
                .get_or_init(|| {
                    verify_terrain_archive(archive_path, &self.terrain_contract)
                        .map_err(|error| error.to_string())
                })
                .clone()
                .map_err(MapError::new)?;
        }
        Ok(Some(TerrainPackManifest {
            schema_version: 1,
            id: "galicia-cnig-mdt25-20260916-z12".to_owned(),
            name: "Galicia CNIG MDT25 terrain".to_owned(),
            bytes: self.terrain_contract.bytes,
            sha256: self.terrain_contract.sha256.clone(),
            bounds: self.terrain_contract.bounds,
            minimum_zoom: 0,
            maximum_zoom: self.terrain_contract.maximum_zoom,
            pmtiles_spec_version: 3,
            tile_type: "png".to_owned(),
            encoding: "terrarium".to_owned(),
            source_url: GALICIA_TERRAIN_SOURCE_URL.to_owned(),
            source_version: GALICIA_TERRAIN_SOURCE_VERSION.to_owned(),
            attribution: GALICIA_TERRAIN_ATTRIBUTION.to_owned(),
            rights_url: GALICIA_TERRAIN_RIGHTS_URL.to_owned(),
            archive_path: archive_path.to_string_lossy().into_owned(),
        }))
    }

    fn archive_path(&self) -> PathBuf {
        self.root.join("active.pmtiles")
    }

    fn manifest_path(&self) -> PathBuf {
        self.root.join("manifest.json")
    }

    fn stage_and_validate(
        &self,
        reader: &mut impl io::Read,
        staging: &Path,
    ) -> Result<MapPackManifest, MapError> {
        let mut file = OpenOptions::new()
            .create(true)
            .truncate(true)
            .read(true)
            .write(true)
            .open(staging)?;
        let mut hasher = Sha256::new();
        let mut bytes = 0_u64;
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            let count = reader.read(&mut buffer)?;
            if count == 0 {
                break;
            }
            bytes += count as u64;
            if bytes > MAP_PACK_MAX_BYTES {
                return Err(MapError::new("selected map pack exceeds the 150 MiB limit"));
            }
            hasher.update(&buffer[..count]);
            file.write_all(&buffer[..count])?;
        }
        file.sync_all()?;
        let sha256 = hex_digest(hasher.finalize().as_slice());
        if bytes != self.contract.bytes || sha256 != self.contract.sha256 {
            return Err(MapError::new(
                "selected file does not match the curated Galicia pack",
            ));
        }
        let header = read_pmtiles_header(&mut file)?;
        validate_header(&header, &self.contract)?;
        let metadata = read_metadata(&mut file, &header)?;
        validate_metadata(&metadata)?;
        let archive_path = self.archive_path().to_string_lossy().into_owned();
        Ok(MapPackManifest {
            schema_version: 1,
            origin: MapPackOrigin::Override,
            id: GALICIA_PACK_ID.to_owned(),
            name: "Galicia offline map".to_owned(),
            bytes,
            sha256,
            bounds: header.bounds,
            minimum_zoom: header.minimum_zoom,
            maximum_zoom: header.maximum_zoom,
            pmtiles_spec_version: header.spec_version,
            tile_type: "mvt".to_owned(),
            source_url: GALICIA_PACK_SOURCE_URL.to_owned(),
            source_version: GALICIA_PACK_SOURCE_VERSION.to_owned(),
            style_version: MAP_STYLE_VERSION.to_owned(),
            glyphs_version: MAP_GLYPHS_VERSION.to_owned(),
            sprites_version: MAP_SPRITES_VERSION.to_owned(),
            attribution: "© OpenStreetMap contributors · Protomaps".to_owned(),
            rights_url: "https://www.openstreetmap.org/copyright".to_owned(),
            installed_at_utc: now_utc(),
            archive_path,
        })
    }
}

#[derive(Debug)]
struct PmtilesHeader {
    spec_version: u8,
    root_directory_offset: u64,
    root_directory_length: u64,
    metadata_offset: u64,
    metadata_length: u64,
    leaf_directory_offset: u64,
    tile_data_offset: u64,
    internal_compression: u8,
    tile_compression: u8,
    tile_type: u8,
    minimum_zoom: u8,
    maximum_zoom: u8,
    bounds: [f64; 4],
}

fn read_pmtiles_header(file: &mut File) -> Result<PmtilesHeader, MapError> {
    file.seek(SeekFrom::Start(0))?;
    let mut bytes = [0_u8; PMTILES_HEADER_BYTES];
    file.read_exact(&mut bytes)
        .map_err(|_| MapError::new("selected file is not a complete PMTiles archive"))?;
    if &bytes[0..7] != b"PMTiles" {
        return Err(MapError::new("selected file is not a PMTiles archive"));
    }
    Ok(PmtilesHeader {
        spec_version: bytes[7],
        root_directory_offset: u64::from_le_bytes(
            bytes[8..16].try_into().expect("root directory offset"),
        ),
        root_directory_length: u64::from_le_bytes(
            bytes[16..24].try_into().expect("root directory length"),
        ),
        metadata_offset: u64::from_le_bytes(bytes[24..32].try_into().expect("metadata offset")),
        metadata_length: u64::from_le_bytes(bytes[32..40].try_into().expect("metadata length")),
        leaf_directory_offset: u64::from_le_bytes(
            bytes[40..48].try_into().expect("leaf directory offset"),
        ),
        tile_data_offset: u64::from_le_bytes(bytes[56..64].try_into().expect("tile data offset")),
        internal_compression: bytes[97],
        tile_compression: bytes[98],
        tile_type: bytes[99],
        minimum_zoom: bytes[100],
        maximum_zoom: bytes[101],
        bounds: [
            i32::from_le_bytes(bytes[102..106].try_into().expect("minimum longitude")) as f64
                / 10_000_000.0,
            i32::from_le_bytes(bytes[106..110].try_into().expect("minimum latitude")) as f64
                / 10_000_000.0,
            i32::from_le_bytes(bytes[110..114].try_into().expect("maximum longitude")) as f64
                / 10_000_000.0,
            i32::from_le_bytes(bytes[114..118].try_into().expect("maximum latitude")) as f64
                / 10_000_000.0,
        ],
    })
}

fn verify_terrain_archive(path: &Path, contract: &TerrainPackContract) -> Result<(), MapError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let count = file.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    if hex_digest(hasher.finalize().as_slice()) != contract.sha256 {
        return Err(MapError::new(
            "bundled Galicia terrain checksum does not match its pinned contract",
        ));
    }
    let header = read_pmtiles_header(&mut file)?;
    if header.spec_version != 3
        || header.tile_type != 2
        || header.tile_compression != 1
        || header.minimum_zoom != 0
        || header.maximum_zoom != contract.maximum_zoom
        || header
            .bounds
            .iter()
            .zip(contract.bounds)
            .any(|(actual, expected)| (actual - expected).abs() > 0.000_001)
    {
        return Err(MapError::new(
            "bundled Galicia terrain header does not match its pinned contract",
        ));
    }
    let metadata = read_metadata(&mut file, &header)?;
    let expected = [
        ("name", "Galicia CNIG MDT25 terrain"),
        ("format", "png"),
        ("encoding", "terrarium"),
        ("source", GALICIA_TERRAIN_SOURCE_URL),
        ("source_version", GALICIA_TERRAIN_SOURCE_VERSION),
        ("rights_url", GALICIA_TERRAIN_RIGHTS_URL),
        ("attribution", GALICIA_TERRAIN_ATTRIBUTION),
        ("access_constraints", GALICIA_TERRAIN_ATTRIBUTION),
    ];
    if expected
        .iter()
        .any(|(key, value)| metadata.get(key).and_then(serde_json::Value::as_str) != Some(*value))
    {
        return Err(MapError::new(
            "bundled Galicia terrain metadata does not match its pinned provenance",
        ));
    }
    Ok(())
}

#[derive(Clone, Copy, Debug)]
struct DirectoryEntry {
    tile_id: u64,
    offset: u64,
    length: u64,
    run_length: u64,
}

#[derive(Clone, Debug)]
struct DemTile {
    width: usize,
    height: usize,
    rgba: Vec<u8>,
}

struct TerrainArchive {
    file: File,
    header: PmtilesHeader,
    root: Vec<DirectoryEntry>,
    tiles: HashMap<(u32, u32), Option<DemTile>>,
}

impl TerrainArchive {
    fn open(path: &Path) -> Result<Self, MapError> {
        let mut file = File::open(path)?;
        let header = read_pmtiles_header(&mut file)?;
        if header.spec_version != 3
            || header.tile_type != 2
            || header.maximum_zoom != GALICIA_TERRAIN_MAXIMUM_ZOOM
            || header.tile_compression != 1
        {
            return Err(MapError::new(
                "bundled terrain is not the expected uncompressed PNG PMTiles v3 archive",
            ));
        }
        let root = read_directory(
            &mut file,
            header.root_directory_offset,
            header.root_directory_length,
            header.internal_compression,
        )?;
        Ok(Self {
            file,
            header,
            root,
            tiles: HashMap::new(),
        })
    }

    fn elevation_at(&mut self, longitude: f64, latitude: f64) -> Result<Option<f64>, MapError> {
        if !longitude.is_finite()
            || !latitude.is_finite()
            || longitude < self.header.bounds[0]
            || longitude > self.header.bounds[2]
            || latitude < self.header.bounds[1]
            || latitude > self.header.bounds[3]
        {
            return Ok(None);
        }
        let zoom = self.header.maximum_zoom;
        let scale = f64::from(1_u32 << zoom);
        let world_x = (longitude + 180.0) / 360.0 * scale;
        let latitude_radians = latitude.to_radians();
        let world_y = (1.0 - latitude_radians.tan().asinh() / std::f64::consts::PI) / 2.0 * scale;
        let x = world_x.floor().clamp(0.0, scale - 1.0) as u32;
        let y = world_y.floor().clamp(0.0, scale - 1.0) as u32;
        if !self.tiles.contains_key(&(x, y)) {
            let tile = self
                .read_tile(zoom, x, y)?
                .map(decode_dem_tile)
                .transpose()?;
            self.tiles.insert((x, y), tile);
        }
        let Some(tile) = self.tiles.get(&(x, y)).and_then(Option::as_ref) else {
            return Ok(None);
        };
        let pixel_x = ((world_x.fract() * tile.width as f64).floor() as usize)
            .min(tile.width.saturating_sub(1));
        let pixel_y = ((world_y.fract() * tile.height as f64).floor() as usize)
            .min(tile.height.saturating_sub(1));
        Ok(decode_terrarium_pixel(tile, pixel_x, pixel_y))
    }

    fn read_tile(&mut self, zoom: u8, x: u32, y: u32) -> Result<Option<Vec<u8>>, MapError> {
        let tile_id = zxy_to_tile_id(zoom, x, y)?;
        let mut entries = self.root.clone();
        for _ in 0..=3 {
            let Some(entry) = find_directory_entry(&entries, tile_id) else {
                return Ok(None);
            };
            if entry.run_length > 0 {
                return read_range(
                    &mut self.file,
                    self.header.tile_data_offset + entry.offset,
                    entry.length,
                )
                .map(Some);
            }
            entries = read_directory(
                &mut self.file,
                self.header.leaf_directory_offset + entry.offset,
                entry.length,
                self.header.internal_compression,
            )?;
        }
        Err(MapError::new(
            "terrain PMTiles directory depth exceeds v3 limits",
        ))
    }
}

fn read_range(file: &mut File, offset: u64, length: u64) -> Result<Vec<u8>, MapError> {
    let length = usize::try_from(length)
        .map_err(|_| MapError::new("PMTiles range exceeds platform limits"))?;
    if length > 16 * 1024 * 1024 {
        return Err(MapError::new("PMTiles range exceeds the validation limit"));
    }
    file.seek(SeekFrom::Start(offset))?;
    let mut bytes = vec![0_u8; length];
    file.read_exact(&mut bytes)?;
    Ok(bytes)
}

fn read_directory(
    file: &mut File,
    offset: u64,
    length: u64,
    compression: u8,
) -> Result<Vec<DirectoryEntry>, MapError> {
    let bytes = read_range(file, offset, length)?;
    let decoded = match compression {
        1 => bytes,
        2 => {
            let mut decoded = Vec::new();
            GzDecoder::new(bytes.as_slice()).read_to_end(&mut decoded)?;
            decoded
        }
        _ => return Err(MapError::new("unsupported PMTiles directory compression")),
    };
    decode_directory(&decoded)
}

fn decode_directory(bytes: &[u8]) -> Result<Vec<DirectoryEntry>, MapError> {
    let mut position = 0_usize;
    let count = usize::try_from(read_varint(bytes, &mut position)?)
        .map_err(|_| MapError::new("PMTiles directory is too large"))?;
    if count > 1_000_000 {
        return Err(MapError::new(
            "PMTiles directory exceeds the validation limit",
        ));
    }
    let mut entries = Vec::with_capacity(count);
    let mut tile_id = 0_u64;
    for _ in 0..count {
        tile_id = tile_id
            .checked_add(read_varint(bytes, &mut position)?)
            .ok_or_else(|| MapError::new("PMTiles tile ID overflow"))?;
        entries.push(DirectoryEntry {
            tile_id,
            offset: 0,
            length: 0,
            run_length: 0,
        });
    }
    for entry in &mut entries {
        entry.run_length = read_varint(bytes, &mut position)?;
    }
    for entry in &mut entries {
        entry.length = read_varint(bytes, &mut position)?;
    }
    for index in 0..entries.len() {
        let value = read_varint(bytes, &mut position)?;
        entries[index].offset = if value == 0 && index > 0 {
            entries[index - 1]
                .offset
                .checked_add(entries[index - 1].length)
                .ok_or_else(|| MapError::new("PMTiles directory offset overflow"))?
        } else {
            value
                .checked_sub(1)
                .ok_or_else(|| MapError::new("invalid PMTiles directory offset"))?
        };
    }
    Ok(entries)
}

fn read_varint(bytes: &[u8], position: &mut usize) -> Result<u64, MapError> {
    let mut value = 0_u64;
    for shift in (0..70).step_by(7) {
        let byte = *bytes
            .get(*position)
            .ok_or_else(|| MapError::new("truncated PMTiles directory varint"))?;
        *position += 1;
        value |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Ok(value);
        }
    }
    Err(MapError::new("PMTiles directory varint exceeds 10 bytes"))
}

fn find_directory_entry(entries: &[DirectoryEntry], tile_id: u64) -> Option<DirectoryEntry> {
    match entries.binary_search_by_key(&tile_id, |entry| entry.tile_id) {
        Ok(index) => entries.get(index).copied(),
        Err(0) => None,
        Err(index) => entries
            .get(index - 1)
            .copied()
            .filter(|entry| entry.run_length == 0 || tile_id - entry.tile_id < entry.run_length),
    }
}

fn zxy_to_tile_id(zoom: u8, x: u32, y: u32) -> Result<u64, MapError> {
    if zoom > 26 || x >= 1_u32 << zoom || y >= 1_u32 << zoom {
        return Err(MapError::new(
            "terrain tile coordinate is outside PMTiles limits",
        ));
    }
    let dimension = 1_u64 << zoom;
    let mut tile_id = (dimension * dimension - 1) / 3;
    let mut transformed_x = i64::from(x);
    let mut transformed_y = i64::from(y);
    let mut scale = dimension / 2;
    while scale > 0 {
        let signed_scale = scale as i64;
        let rx = u64::from(transformed_x & signed_scale != 0);
        let ry = u64::from(transformed_y & signed_scale != 0);
        tile_id += scale * scale * ((3 * rx) ^ ry);
        if ry == 0 {
            if rx != 0 {
                transformed_x = signed_scale - 1 - transformed_x;
                transformed_y = signed_scale - 1 - transformed_y;
            }
            std::mem::swap(&mut transformed_x, &mut transformed_y);
        }
        scale /= 2;
    }
    Ok(tile_id)
}

fn decode_dem_tile(bytes: Vec<u8>) -> Result<DemTile, MapError> {
    let decoder = png::Decoder::new(io::Cursor::new(bytes));
    let mut reader = decoder
        .read_info()
        .map_err(|error| MapError::new(format!("could not decode terrain PNG: {error}")))?;
    let size = reader
        .output_buffer_size()
        .ok_or_else(|| MapError::new("terrain PNG output exceeds platform limits"))?;
    let mut rgba = vec![0_u8; size];
    let info = reader
        .next_frame(&mut rgba)
        .map_err(|error| MapError::new(format!("could not read terrain PNG: {error}")))?;
    rgba.truncate(info.buffer_size());
    if info.color_type != png::ColorType::Rgba || info.bit_depth != png::BitDepth::Eight {
        return Err(MapError::new("terrain PNG must use 8-bit RGBA pixels"));
    }
    Ok(DemTile {
        width: info.width as usize,
        height: info.height as usize,
        rgba,
    })
}

fn decode_terrarium_pixel(tile: &DemTile, x: usize, y: usize) -> Option<f64> {
    let index = y.checked_mul(tile.width)?.checked_add(x)?.checked_mul(4)?;
    let pixel = tile.rgba.get(index..index + 4)?;
    (pixel[3] != 0).then(|| {
        f64::from(pixel[0]) * 256.0 + f64::from(pixel[1]) + f64::from(pixel[2]) / 256.0 - 32_768.0
    })
}

fn validate_header(header: &PmtilesHeader, contract: &MapPackContract) -> Result<(), MapError> {
    if header.spec_version != 3 || header.tile_type != 1 {
        return Err(MapError::new("map pack must be a PMTiles v3 MVT archive"));
    }
    if header.maximum_zoom != contract.maximum_zoom
        || header.minimum_zoom > header.maximum_zoom
        || header
            .bounds
            .iter()
            .zip(contract.bounds)
            .any(|(actual, expected)| (actual - expected).abs() > 0.000_001)
    {
        return Err(MapError::new(
            "map pack coverage or zoom range does not match Galicia",
        ));
    }
    Ok(())
}

fn read_metadata(file: &mut File, header: &PmtilesHeader) -> Result<serde_json::Value, MapError> {
    if header.metadata_length > 4 * 1024 * 1024 {
        return Err(MapError::new(
            "map pack metadata exceeds the validation limit",
        ));
    }
    file.seek(SeekFrom::Start(header.metadata_offset))?;
    let mut bytes = vec![0_u8; header.metadata_length as usize];
    file.read_exact(&mut bytes)?;
    let decoded = match header.internal_compression {
        1 => bytes,
        2 => {
            let mut decoded = Vec::new();
            GzDecoder::new(bytes.as_slice()).read_to_end(&mut decoded)?;
            decoded
        }
        _ => {
            return Err(MapError::new(
                "map pack uses unsupported metadata compression",
            ));
        }
    };
    Ok(serde_json::from_slice(&decoded)?)
}

fn validate_metadata(metadata: &serde_json::Value) -> Result<(), MapError> {
    let name = metadata.get("name").and_then(serde_json::Value::as_str);
    let attribution = metadata
        .get("attribution")
        .and_then(serde_json::Value::as_str);
    let layers = metadata
        .get("vector_layers")
        .and_then(serde_json::Value::as_array);
    if name != Some("Protomaps Basemap")
        || attribution.is_none_or(|value| !value.contains("OpenStreetMap"))
        || layers.is_none_or(Vec::is_empty)
    {
        return Err(MapError::new(
            "map pack metadata is missing the expected basemap layers or attribution",
        ));
    }
    Ok(())
}

impl LibraryStorage {
    pub fn activity_route(
        &self,
        activity_id: &str,
        pack_bounds: Option<[f64; 4]>,
    ) -> Result<Option<ActivityRoute>, StorageError> {
        let data = self.session_metric_data(activity_id, None)?;
        Ok(data.map(|data| {
            build_activity_route(
                &data.session,
                &data.samples,
                &data.timer_events,
                &data.laps,
                pack_bounds,
            )
        }))
    }
}

fn now_utc() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

#[cfg(test)]
fn sha256_hex(bytes: &[u8]) -> String {
    hex_digest(Sha256::digest(bytes).as_slice())
}

fn hex_digest(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
fn build_test_pmtiles(bounds: [f64; 4], maximum_zoom: u8, metadata: serde_json::Value) -> Vec<u8> {
    use flate2::{Compression, write::GzEncoder};

    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(
            serde_json::to_string(&metadata)
                .expect("metadata json")
                .as_bytes(),
        )
        .expect("compress metadata");
    let metadata = encoder.finish().expect("finish metadata");
    let mut bytes = vec![0_u8; PMTILES_HEADER_BYTES];
    bytes[0..7].copy_from_slice(b"PMTiles");
    bytes[7] = 3;
    bytes[24..32].copy_from_slice(&(PMTILES_HEADER_BYTES as u64).to_le_bytes());
    bytes[32..40].copy_from_slice(&(metadata.len() as u64).to_le_bytes());
    bytes[97] = 2;
    bytes[98] = 2;
    bytes[99] = 1;
    bytes[100] = 0;
    bytes[101] = maximum_zoom;
    for (range, value) in [
        (102..106, bounds[0]),
        (106..110, bounds[1]),
        (110..114, bounds[2]),
        (114..118, bounds[3]),
    ] {
        bytes[range].copy_from_slice(&((value * 10_000_000.0).round() as i32).to_le_bytes());
    }
    bytes.extend(metadata);
    bytes
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use super::*;
    use crate::metrics::{LapRecord, MetricSample, MetricSession, MetricTimerEvent};

    const SEMICIRCLES_PER_DEGREE: f64 = 2_147_483_648.0 / 180.0;

    fn semicircles(degrees: f64) -> i64 {
        (degrees * SEMICIRCLES_PER_DEGREE).round() as i64
    }

    #[test]
    fn pmtiles_tile_ids_match_the_v3_hilbert_curve() {
        assert_eq!(zxy_to_tile_id(0, 0, 0).expect("z0 tile"), 0);
        assert_eq!(zxy_to_tile_id(1, 0, 0).expect("z1 tile"), 1);
        assert_eq!(zxy_to_tile_id(1, 1, 0).expect("z1 tile"), 4);
        assert_eq!(zxy_to_tile_id(1, 1, 1).expect("z1 tile"), 3);
        assert_eq!(zxy_to_tile_id(2, 3, 2).expect("z2 tile"), 16);
        assert_eq!(
            zxy_to_tile_id(12, 1961, 1494).expect("Galicia tile"),
            8_129_746
        );
    }

    #[test]
    fn terrarium_pixels_preserve_fractional_elevation_and_transparent_nodata() {
        let tile = DemTile {
            width: 2,
            height: 1,
            rgba: vec![128, 1, 128, 255, 128, 0, 0, 0],
        };
        assert_eq!(decode_terrarium_pixel(&tile, 0, 0), Some(1.5));
        assert_eq!(decode_terrarium_pixel(&tile, 1, 0), None);
    }

    fn session() -> MetricSession {
        MetricSession {
            source_session_id: "selected:0".to_owned(),
            activity_id: "fit:selected:0".to_owned(),
            local_date: "2024-04-12".to_owned(),
            sport: "running".to_owned(),
            start_time_utc: 1_000,
            end_time_utc: 1_020,
            distance_m: Some(100.0),
            timer_seconds: Some(15.0),
            elapsed_seconds: Some(20.0),
            session_rpe: None,
            raw_avg_cadence: None,
            raw_avg_step_length_mm: None,
            lap_distances_m: vec![],
        }
    }

    fn sample(
        timestamp_utc: i64,
        latitude: Option<f64>,
        longitude: Option<f64>,
        speed_mps: Option<f64>,
    ) -> MetricSample {
        MetricSample {
            timestamp_utc,
            heart_rate_bpm: None,
            speed_mps,
            raw_cadence: None,
            step_length_mm: None,
            altitude_m: None,
            position_lat_semicircles: latitude.map(semicircles),
            position_long_semicircles: longitude.map(semicircles),
            distance_m: None,
        }
    }

    #[test]
    fn route_projection_keeps_missing_positions_pauses_and_time_gaps_separate() {
        let samples = vec![
            sample(1_000, Some(43.01), Some(-7.56), Some(3.0)),
            sample(1_001, Some(43.011), Some(-7.561), None),
            sample(1_002, None, None, Some(3.2)),
            sample(1_003, Some(43.012), Some(-7.562), Some(3.3)),
            sample(1_010, Some(43.013), Some(-7.563), Some(3.4)),
            sample(1_011, Some(95.0), Some(-7.564), Some(3.5)),
            sample(1_012, Some(43.014), Some(-7.565), Some(3.6)),
            sample(1_020, Some(43.015), Some(-7.566), Some(3.7)),
        ];
        let timer_events = vec![
            MetricTimerEvent {
                timestamp_utc: 1_000,
                event_type: "start".to_owned(),
            },
            MetricTimerEvent {
                timestamp_utc: 1_004,
                event_type: "stop".to_owned(),
            },
            MetricTimerEvent {
                timestamp_utc: 1_009,
                event_type: "start".to_owned(),
            },
            MetricTimerEvent {
                timestamp_utc: 1_020,
                event_type: "stop_all".to_owned(),
            },
        ];
        let laps = vec![LapRecord {
            ordinal: 0,
            start_time_utc: Some(1_000),
            end_time_utc: Some(1_010),
            distance_m: Some(50.0),
            timer_seconds: Some(10.0),
            avg_speed_mps: Some(3.0),
        }];

        let route = build_activity_route(
            &session(),
            &samples,
            &timer_events,
            &laps,
            Some([-9.31, 41.80, -6.73, 43.80]),
        );

        assert_eq!(route.method_version, ACTIVITY_ROUTE_METHOD_VERSION);
        assert_eq!(route.source_session_id, "selected:0");
        assert_eq!(route.source_position_count, 7);
        assert_eq!(route.display_position_count, 6);
        assert!(!route.downsampled);
        assert_eq!(route.coverage, MapCoverage::Covered);
        assert_eq!(route.segments.len(), 5);
        assert_eq!(route.segments[0].points.len(), 2);
        assert!((route.segments[0].points[0].latitude - 43.01).abs() < 0.000_001);
        assert_eq!(route.segments[0].points[0].lap_ordinal, Some(0));
        assert_eq!(route.segments[0].points[1].recorded_speed_mps, None);
        assert_eq!(
            route.gaps.iter().map(|gap| gap.reason).collect::<Vec<_>>(),
            vec![
                RouteGapReason::MissingPosition,
                RouteGapReason::TimerPause,
                RouteGapReason::InvalidPosition,
                RouteGapReason::ExcessiveTimeGap,
            ]
        );
        assert_eq!(
            route
                .start_position
                .as_ref()
                .map(|point| point.elapsed_seconds),
            Some(0.0)
        );
        assert_eq!(
            route
                .end_position
                .as_ref()
                .map(|point| point.elapsed_seconds),
            Some(20.0)
        );
    }

    #[test]
    fn route_projection_bounds_display_points_without_changing_source_counts_or_endpoints() {
        let mut session = session();
        session.end_time_utc = 14_000;
        session.elapsed_seconds = Some(13_000.0);
        session.timer_seconds = Some(13_000.0);
        let samples = (1_000..=14_000)
            .map(|timestamp| {
                sample(
                    timestamp,
                    Some(if timestamp == 1_001 {
                        44.0
                    } else {
                        43.0 + (timestamp - 1_000) as f64 / 1_000_000.0
                    }),
                    Some(-7.5),
                    Some(3.0),
                )
            })
            .collect::<Vec<_>>();

        let route = build_activity_route(
            &session,
            &samples,
            &[],
            &[],
            Some([-9.31, 41.80, -6.73, 43.80]),
        );

        assert_eq!(route.source_position_count, 13_001);
        assert_eq!(route.coverage, MapCoverage::Partial);
        assert!(route.display_position_count <= MAX_ROUTE_DISPLAY_POINTS);
        assert!(route.downsampled);
        assert_eq!(
            route
                .start_position
                .as_ref()
                .map(|point| point.elapsed_seconds),
            Some(0.0)
        );
        assert_eq!(
            route
                .end_position
                .as_ref()
                .map(|point| point.elapsed_seconds),
            Some(13_000.0)
        );
    }

    #[test]
    fn route_projection_marks_partial_outside_and_no_pack_coverage_without_inventing_points() {
        let samples = vec![
            sample(1_000, Some(43.0), Some(-7.5), Some(3.0)),
            sample(1_001, Some(44.0), Some(-7.5), Some(3.0)),
        ];
        let route = build_activity_route(
            &session(),
            &samples,
            &[],
            &[],
            Some([-9.31, 41.80, -6.73, 43.80]),
        );
        assert_eq!(route.coverage, MapCoverage::Partial);

        let outside = build_activity_route(
            &session(),
            &[sample(1_000, Some(40.0), Some(-7.5), None)],
            &[],
            &[],
            Some([-9.31, 41.80, -6.73, 43.80]),
        );
        assert_eq!(outside.coverage, MapCoverage::Outside);

        let no_pack = build_activity_route(&session(), &samples, &[], &[], None);
        assert_eq!(no_pack.coverage, MapCoverage::NoPack);

        let no_gps = build_activity_route(
            &session(),
            &[sample(1_000, None, None, Some(3.0))],
            &[],
            &[],
            None,
        );
        assert!(no_gps.segments.is_empty());
        assert!(no_gps.start_position.is_none());
        assert!(no_gps.end_position.is_none());
    }

    #[test]
    fn bundled_pack_is_the_default_and_returns_after_override_removal() {
        let root = tempfile::tempdir().expect("temporary map directory");
        let valid = test_pack_bytes([-9.31, 41.80, -6.73, 43.80], 14, "Protomaps Basemap");
        let contract = MapPackContract::for_test(
            valid.len() as u64,
            sha256_hex(&valid),
            [-9.31, 41.80, -6.73, 43.80],
            14,
        );
        let bundled_path = root.path().join("bundled.pmtiles");
        let terrain_path = root.path().join("bundled-terrain.pmtiles");
        let terrain = b"terrain";
        let terrain_contract = TerrainPackContract::for_test(
            terrain.len() as u64,
            sha256_hex(terrain),
            [-9.31, 41.80, -6.73, 43.80],
            12,
        );
        let service = MapPackService::with_bundled_contracts(
            root.path(),
            bundled_path.clone(),
            contract,
            terrain_path.clone(),
            terrain_contract,
        );
        fs::write(&bundled_path, &valid).expect("write extracted bundled pack");
        fs::write(&terrain_path, terrain).expect("write extracted bundled terrain");

        let status = service.status().expect("bundled status");
        let bundled = status.pack.expect("bundled pack");
        let bundled_terrain = status.terrain_pack.expect("bundled terrain");
        assert_eq!(bundled.origin, MapPackOrigin::Bundled);
        assert_eq!(bundled.archive_path, bundled_path.to_string_lossy());
        assert_eq!(bundled_terrain.archive_path, terrain_path.to_string_lossy());
        assert_eq!(bundled_terrain.encoding, "terrarium");
        assert_eq!(bundled_terrain.maximum_zoom, 12);

        let installed = service
            .install_reader(&mut Cursor::new(valid))
            .expect("install override");
        assert_eq!(installed.origin, MapPackOrigin::Override);
        assert_eq!(
            service
                .status()
                .expect("override status")
                .pack
                .expect("override pack")
                .origin,
            MapPackOrigin::Override
        );

        assert!(service.remove().expect("remove override"));
        assert_eq!(
            service
                .status()
                .expect("fallback status")
                .pack
                .expect("bundled fallback")
                .origin,
            MapPackOrigin::Bundled
        );
        assert!(!service.remove().expect("repeat override removal"));
    }

    #[test]
    fn repinning_the_bundle_preserves_an_installed_20260913_override() {
        let root = tempfile::tempdir().expect("temporary map directory");
        let replacement = test_pack_bytes(GALICIA_PACK_BOUNDS, 14, "Protomaps Basemap");
        let bundled_path = root.path().join("bundled.pmtiles");
        fs::write(&bundled_path, &replacement).expect("write replacement bundled pack");
        let service = MapPackService::with_bundled_contract(
            root.path(),
            bundled_path,
            MapPackContract::for_test(
                replacement.len() as u64,
                sha256_hex(&replacement),
                GALICIA_PACK_BOUNDS,
                14,
            ),
        );
        // The original archive was validated when installed. A sparse stand-in is
        // enough to exercise the on-disk size and manifest checks during upgrade.
        let mut old = service.bundled_manifest().unwrap();
        old.origin = MapPackOrigin::Override;
        old.bytes = 120_601_195;
        old.sha256 = "a9aae7c7889d8423a59038657c8699aadb24d2d4993fa9b1d352a4d62092599e".into();
        old.id = "galicia-protomaps-20260913-z14".into();
        old.source_version = "20260913".into();
        old.source_url = "https://build.protomaps.com/20260913.pmtiles".into();
        old.archive_path = service.archive_path().to_string_lossy().into_owned();
        let archive = File::create(service.archive_path()).unwrap();
        archive.set_len(old.bytes).unwrap();
        fs::write(service.manifest_path(), serde_json::to_vec(&old).unwrap()).unwrap();

        let retained = service.status().unwrap().pack.unwrap();
        assert_eq!(retained.origin, MapPackOrigin::Override);
        assert_eq!(retained.source_version, "20260913");
        archive.set_len(old.bytes - 1).unwrap();
        assert!(
            service.status().is_err(),
            "truncated legacy archive must not be used"
        );
        drop(archive);
        assert!(service.remove().unwrap());
        let bundled = service.status().unwrap().pack.unwrap();
        assert_eq!(bundled.origin, MapPackOrigin::Bundled);
        assert_eq!(bundled.bytes, replacement.len() as u64);
    }

    #[test]
    fn legacy_override_manifest_without_origin_remains_readable() {
        let root = tempfile::tempdir().expect("temporary map directory");
        let valid = test_pack_bytes([-9.31, 41.80, -6.73, 43.80], 14, "Protomaps Basemap");
        let contract = MapPackContract::for_test(
            valid.len() as u64,
            sha256_hex(&valid),
            [-9.31, 41.80, -6.73, 43.80],
            14,
        );
        let service = MapPackService::with_contract(root.path(), contract);
        service
            .install_reader(&mut Cursor::new(valid))
            .expect("install override");
        let manifest_path = root.path().join("manifest.json");
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&manifest_path).expect("read manifest"))
                .expect("parse manifest");
        manifest
            .as_object_mut()
            .expect("manifest object")
            .remove("origin");
        fs::write(
            &manifest_path,
            serde_json::to_vec(&manifest).expect("serialize legacy manifest"),
        )
        .expect("write legacy manifest");

        assert_eq!(
            service
                .status()
                .expect("legacy status")
                .pack
                .expect("legacy override")
                .origin,
            MapPackOrigin::Override
        );
    }

    #[test]
    fn curated_pack_install_validates_metadata_and_preserves_the_active_pack_after_failure() {
        let root = tempfile::tempdir().expect("temporary map directory");
        let valid = test_pack_bytes([-9.31, 41.80, -6.73, 43.80], 14, "Protomaps Basemap");
        let contract = MapPackContract::for_test(
            valid.len() as u64,
            sha256_hex(&valid),
            [-9.31, 41.80, -6.73, 43.80],
            14,
        );
        let service = MapPackService::with_contract(root.path(), contract);

        let installed = service
            .install_reader(&mut Cursor::new(valid.clone()))
            .expect("install curated test pack");
        assert_eq!(installed.bytes, valid.len() as u64);
        assert_eq!(installed.maximum_zoom, 14);
        assert_eq!(installed.name, "Galicia offline map");
        assert!(service.status().expect("pack status").pack.is_some());

        let error = service
            .install_reader(&mut Cursor::new(b"not pmtiles".to_vec()))
            .expect_err("reject unrelated content");
        assert!(
            error
                .to_string()
                .contains("does not match the curated Galicia pack")
        );
        let retained = service
            .status()
            .expect("retained status")
            .pack
            .expect("active pack");
        assert_eq!(retained.sha256, sha256_hex(&valid));
    }

    #[test]
    fn curated_pack_rejects_generic_pmtiles_even_when_the_header_is_valid() {
        let root = tempfile::tempdir().expect("temporary map directory");
        let expected = test_pack_bytes([-9.31, 41.80, -6.73, 43.80], 14, "Protomaps Basemap");
        let generic = test_pack_bytes([-10.0, 40.0, -5.0, 45.0], 12, "Other region");
        let contract = MapPackContract::for_test(
            expected.len() as u64,
            sha256_hex(&expected),
            [-9.31, 41.80, -6.73, 43.80],
            14,
        );
        let service = MapPackService::with_contract(root.path(), contract);

        let error = service
            .install_reader(&mut Cursor::new(generic))
            .expect_err("reject generic archive");
        assert!(
            error
                .to_string()
                .contains("does not match the curated Galicia pack")
        );
        assert!(service.status().expect("empty status").pack.is_none());
    }

    #[test]
    fn pack_removal_is_idempotent_and_keeps_map_bytes_outside_the_library_database() {
        let root = tempfile::tempdir().expect("temporary map directory");
        let valid = test_pack_bytes([-9.31, 41.80, -6.73, 43.80], 14, "Protomaps Basemap");
        let contract = MapPackContract::for_test(
            valid.len() as u64,
            sha256_hex(&valid),
            [-9.31, 41.80, -6.73, 43.80],
            14,
        );
        let service = MapPackService::with_contract(root.path().join("map-packs"), contract);
        service
            .install_reader(&mut Cursor::new(valid))
            .expect("install pack");

        assert!(service.remove().expect("remove pack"));
        assert!(!service.remove().expect("repeat removal"));
        assert!(service.status().expect("empty status").pack.is_none());
        assert!(!root.path().join("library.sqlite3").exists());
    }

    fn test_pack_bytes(bounds: [f64; 4], maximum_zoom: u8, name: &str) -> Vec<u8> {
        build_test_pmtiles(
            bounds,
            maximum_zoom,
            serde_json::json!({
                "name": name,
                "description": "Test vector basemap",
                "attribution": "© OpenStreetMap contributors",
                "vector_layers": [{"id": "roads", "fields": {}}]
            }),
        )
    }
}
