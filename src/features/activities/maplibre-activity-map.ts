import { m } from "@/paraglide/messages.js";
import { open, SeekMode } from "@tauri-apps/plugin-fs";
import * as maplibregl from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { PMTiles, Protocol } from "pmtiles";

import type { RoutePoint } from "@/lib/maps";

import type {
  ActivityRouteMapFactory,
  ActivityRouteMapUpdate,
  RouteColorMode,
  RouteReplayCameraMode,
  RouteReplayStatus,
} from "./ActivityRouteMap";
import {
  cursorPointAtElapsed,
  lapMarkerCandidates,
  replayCameraTransitionDuration,
  replayFollowCameraOptions,
  ROUTE_REPLAY_DURATION_MS,
  lapMarkersVisibleAtZoom,
  runnerMarkerElement,
  RUNNER_MARKER_SIZE_PX,
  routeLineFeatures,
  routeMapGestureOptions,
  routeOverviewFeatures,
  routeReplayCameraFrame,
  routeReplayElapsedSeconds,
  routeReplayFrame,
  selectedRouteFeatures,
  terrainHillshadePaint,
  type RouteLineFeature,
} from "./activity-route-map";
import {
  createOfflineMapStyle,
  offlineMapRequests,
  mapControlLocale,
} from "../probes/offline-map-style";
import { SeekableRangeSource } from "../probes/tauri-range-source";

const protocol = new Protocol();
let protocolRegistered = false;
const ROUTE_OVERVIEW_SOURCE = "activity-route-overview";
const ROUTE_SOURCE = "activity-route";
const SELECTED_SOURCE = "activity-route-selected";
const REPLAY_SOURCE = "activity-route-replay";
const ROUTE_OVERVIEW_LAYER = "activity-route-overview-line";
const ROUTE_LAYER = "activity-route-line";
const SELECTED_LAYER = "activity-route-selected-line";
const REPLAY_LAYER = "activity-route-replay-line";
const TERRAIN_SOURCE = "galicia-cnig-terrain";
const TERRAIN_HILLSHADE_LAYER = "galicia-cnig-terrain-hillshade";
const REPLAY_RENDER_INTERVAL_MS = 1_000 / 30;
const REPLAY_CAMERA_INTERVAL_MS = 100;

function registerProtocol() {
  if (!protocolRegistered) {
    maplibregl.addProtocol("pmtiles", protocol.tile);
    protocolRegistered = true;
  }
}

export const mountActivityRouteMap: ActivityRouteMapFactory = (
  element,
  route,
  laps,
  pack,
  onReady,
  onError,
  onReplayChange,
  terrainPack,
) => {
  maplibregl.setWorkerUrl(maplibreWorkerUrl);
  registerProtocol();
  const archiveKey = pack ? `galicia-${pack.sha256}` : undefined;
  if (pack && archiveKey) registerArchive(archiveKey, pack.archivePath);
  const terrainArchiveKey = terrainPack
    ? `galicia-terrain-${terrainPack.sha256}`
    : undefined;
  if (terrainPack && terrainArchiveKey)
    registerArchive(terrainArchiveKey, terrainPack.archivePath);

  const initial = route.startPosition ?? route.endPosition;
  const map = new maplibregl.Map({
    container: element,
    locale: mapControlLocale(),
    transformRequest: offlineMapRequests(archiveKey, terrainArchiveKey),
    style: archiveKey ? createOfflineMapStyle(archiveKey) : blankRouteStyle(),
    center: initial ? [initial.longitude, initial.latitude] : [-8.02, 42.8],
    zoom: 12,
    pitch: terrainPack ? 52 : 0,
    bearing: terrainPack ? -18 : 0,
    maxPitch: 70,
    attributionControl: false,
    ...routeMapGestureOptions(),
  });
  map.addControl(new maplibregl.NavigationControl(), "top-right");
  map.addControl(
    new maplibregl.ScaleControl({ maxWidth: 100, unit: "metric" }),
    "bottom-left",
  );

  let ready = false;
  let latestUpdate: ActivityRouteMapUpdate = {
    selectedLapOrdinal: undefined,
    selectedRange: undefined,
    scrubElapsedSeconds: undefined,
    colorMode: "solid",
  };
  const lapMarkerElements = lapMarkerCandidates(route, laps).map((lap) => ({
    element: lapMarkerElement(
      lap.label,
      m.map_marker_lap({ number: lap.lapOrdinal + 1, label: lap.label }),
    ),
    point: lap.point,
  }));
  const lapMarkers = lapMarkerElements.map(({ element, point }) =>
    new maplibregl.Marker({ element })
      .setLngLat([point.longitude, point.latitude])
      .addTo(map),
  );
  const endpointMarkers = [
    markerForEndpoint(
      map,
      route.startPosition,
      m.map_marker_start(),
      m.map_marker_first(),
    ),
    markerForEndpoint(
      map,
      route.endPosition,
      m.map_marker_end(),
      m.map_marker_last(),
    ),
  ].filter((marker): marker is maplibregl.Marker => marker !== undefined);
  const markers = [...endpointMarkers, ...lapMarkers];
  let cinematicMode = false;
  const updateLapMarkerVisibility = () => {
    const display =
      !cinematicMode && lapMarkersVisibleAtZoom(map.getZoom())
        ? "grid"
        : "none";
    for (const { element } of lapMarkerElements)
      element.style.display = display;
  };
  updateLapMarkerVisibility();
  map.on("zoom", updateLapMarkerVisibility);
  const cursorElement = markerElement("", m.map_marker_cursor(), true);
  const cursorMarker = new maplibregl.Marker({ element: cursorElement });
  let cursorVisible = false;
  const runnerElement = runnerMarkerElement(RUNNER_MARKER_SIZE_PX);
  const runnerMarker = new maplibregl.Marker({
    element: runnerElement,
    anchor: "bottom",
  });
  let runnerVisible = false;
  let replayStatus: RouteReplayStatus = "idle";
  let replayElapsedMs = 0;
  let replayStartedAtMs = 0;
  let replaySpeed = 1;
  let replayAnimationFrame: number | undefined;
  let replayRequestedBeforeReady = false;
  let replayRouteDimmed = false;
  let lastReplayRenderAtMs = Number.NEGATIVE_INFINITY;
  let lastReplayCameraAtMs = Number.NEGATIVE_INFINITY;
  let lastReplayElapsedSeconds: number | undefined;
  let replayCameraMode: RouteReplayCameraMode = "follow";
  let replayCameraSuspended = false;
  let replayCameraBearing = terrainPack ? -18 : 0;
  let replayCameraSegmentOrdinal: number | undefined;

  const updateReplayCamera = (
    elapsedSeconds: number,
    nowMs: number,
    force = false,
  ) => {
    if (
      replayCameraMode !== "follow" ||
      replayCameraSuspended ||
      (!force && nowMs - lastReplayCameraAtMs < REPLAY_CAMERA_INTERVAL_MS)
    ) {
      return;
    }
    const frame = routeReplayCameraFrame(route, elapsedSeconds);
    if (!frame) return;
    const options = replayFollowCameraOptions(
      frame,
      element.clientHeight,
      replayCameraBearing,
    );
    replayCameraBearing = options.bearing;
    lastReplayCameraAtMs = nowMs;
    const duration = replayCameraTransitionDuration(
      replayCameraSegmentOrdinal,
      frame.segmentOrdinal,
    );
    replayCameraSegmentOrdinal = frame.segmentOrdinal;
    map.easeTo({
      ...options,
      duration,
      easeId: "route-replay-follow",
      easing: (progress) => progress,
      essential: false,
      noMoveStart: true,
    });
  };

  const renderReplay = (playbackElapsedMs: number) => {
    if (!ready) return;
    const elapsedSeconds = routeReplayElapsedSeconds(route, playbackElapsedMs);
    const frame = routeReplayFrame(route, elapsedSeconds);
    lastReplayElapsedSeconds = elapsedSeconds;
    const source = map.getSource<maplibregl.GeoJSONSource>(REPLAY_SOURCE);
    void source?.setData(featureCollection(frame.features));
    if (frame.point) {
      runnerMarker.setLngLat([frame.point.longitude, frame.point.latitude]);
      if (!runnerVisible) {
        runnerMarker.addTo(map);
        runnerVisible = true;
      }
    } else if (runnerVisible) {
      runnerMarker.remove();
      runnerVisible = false;
    }
    updateReplayCamera(elapsedSeconds, performance.now());
    if (!replayRouteDimmed) {
      map.setPaintProperty(ROUTE_OVERVIEW_LAYER, "line-opacity", 0.35);
      map.setPaintProperty(ROUTE_LAYER, "line-opacity", 0.3);
      replayRouteDimmed = true;
    }
    onReplayChange(replayStatus, elapsedSeconds);
  };

  const replayTick = (nowMs: number) => {
    const elapsedMs =
      replayElapsedMs + (nowMs - replayStartedAtMs) * replaySpeed;
    if (
      routeReplayElapsedSeconds(route, elapsedMs) >=
      routeReplayElapsedSeconds(route, ROUTE_REPLAY_DURATION_MS)
    ) {
      replayElapsedMs = ROUTE_REPLAY_DURATION_MS;
      replayStatus = "complete";
      renderReplay(replayElapsedMs);
      replayAnimationFrame = undefined;
      return;
    }
    if (nowMs - lastReplayRenderAtMs >= REPLAY_RENDER_INTERVAL_MS) {
      renderReplay(elapsedMs);
      lastReplayRenderAtMs = nowMs;
    }
    replayAnimationFrame = requestAnimationFrame(replayTick);
  };

  const playReplay = () => {
    if (!ready) {
      replayRequestedBeforeReady = true;
      replayStatus = "playing";
      onReplayChange(replayStatus, routeReplayElapsedSeconds(route, 0));
      return;
    }
    replayRequestedBeforeReady = false;
    if (replayStatus === "complete") replayElapsedMs = 0;
    if (replayStatus === "playing" && replayAnimationFrame !== undefined)
      return;
    replayStatus = "playing";
    replayStartedAtMs = performance.now();
    renderReplay(replayElapsedMs);
    lastReplayRenderAtMs = replayStartedAtMs;
    replayAnimationFrame = requestAnimationFrame(replayTick);
  };

  const pauseReplay = () => {
    replayRequestedBeforeReady = false;
    if (replayStatus !== "playing") return;
    if (replayAnimationFrame !== undefined) {
      replayElapsedMs += (performance.now() - replayStartedAtMs) * replaySpeed;
      cancelAnimationFrame(replayAnimationFrame);
      replayAnimationFrame = undefined;
    }
    replayStatus = "paused";
    renderReplay(replayElapsedMs);
  };

  const setReplaySpeed = (speed: number) => {
    if (![0.5, 1, 2].includes(speed)) return;
    if (replayStatus === "playing" && replayAnimationFrame !== undefined) {
      const now = performance.now();
      replayElapsedMs += (now - replayStartedAtMs) * replaySpeed;
      replayStartedAtMs = now;
    }
    replaySpeed = speed;
  };

  const seekReplayFraction = (fraction: number) => {
    const boundedFraction = Math.min(1, Math.max(0, fraction));
    replayElapsedMs = ROUTE_REPLAY_DURATION_MS * boundedFraction;
    if (replayStatus === "playing") {
      replayStartedAtMs = performance.now();
    } else {
      replayStatus = boundedFraction >= 1 ? "complete" : "paused";
    }
    if (ready) {
      renderReplay(replayElapsedMs);
    } else {
      onReplayChange(
        replayStatus,
        routeReplayElapsedSeconds(route, replayElapsedMs),
      );
    }
  };

  const setReplayCameraMode = (mode: RouteReplayCameraMode) => {
    replayCameraMode = mode;
    replayCameraSuspended = false;
    if (!ready) return;
    if (mode === "overview") {
      fitRoute();
    } else if (lastReplayElapsedSeconds !== undefined) {
      updateReplayCamera(lastReplayElapsedSeconds, performance.now(), true);
    }
  };

  const recenterReplay = () => {
    replayCameraMode = "follow";
    replayCameraSuspended = false;
    const elapsedSeconds =
      lastReplayElapsedSeconds ??
      latestUpdate.scrubElapsedSeconds ??
      route.startPosition?.elapsedSeconds;
    if (ready && elapsedSeconds !== undefined) {
      updateReplayCamera(elapsedSeconds, performance.now(), true);
    }
  };

  const applyUpdate = (update: ActivityRouteMapUpdate) => {
    latestUpdate = update;
    if (!ready) return;
    const selected = map.getSource<maplibregl.GeoJSONSource>(SELECTED_SOURCE);
    void selected?.setData(
      featureCollection(
        selectedRouteFeatures(
          route,
          update.selectedLapOrdinal,
          update.selectedRange,
        ),
      ),
    );
    map.setPaintProperty(
      ROUTE_LAYER,
      "line-color",
      lineColorForMode(update.colorMode),
    );
    const cursor =
      update.scrubElapsedSeconds === undefined
        ? undefined
        : cursorPointAtElapsed(route, update.scrubElapsedSeconds);
    if (cursor) {
      cursorMarker.setLngLat([cursor.longitude, cursor.latitude]);
      if (!cursorVisible) {
        cursorMarker.addTo(map);
        cursorVisible = true;
      }
    } else if (cursorVisible) {
      cursorMarker.remove();
      cursorVisible = false;
    }
  };

  const fitRoute = () => {
    const coordinates = route.segments.flatMap((segment) =>
      segment.points.map(
        (point) => [point.longitude, point.latitude] as [number, number],
      ),
    );
    const first = coordinates[0];
    if (!first) return;
    const bounds = coordinates.reduce(
      (current, coordinate) => current.extend(coordinate),
      new maplibregl.LngLatBounds(first, first),
    );
    map.fitBounds(bounds, {
      padding: { top: 56, right: 48, bottom: 56, left: 48 },
      maxZoom: 16,
      pitch: terrainPack ? 52 : 0,
      bearing: terrainPack ? -18 : 0,
      duration: 0,
    });
    updateLapMarkerVisibility();
  };

  const suspendReplayCamera = (event: { originalEvent?: unknown }) => {
    if (
      (replayStatus === "playing" || replayStatus === "paused") &&
      replayCameraMode === "follow" &&
      event.originalEvent
    ) {
      replayCameraSuspended = true;
    }
  };
  map.on("dragstart", suspendReplayCamera);
  map.on("zoomstart", suspendReplayCamera);
  map.on("rotatestart", suspendReplayCamera);
  map.on("pitchstart", suspendReplayCamera);

  map.once("load", () => {
    if (terrainPack && terrainArchiveKey) {
      map.addSource(TERRAIN_SOURCE, {
        type: "raster-dem",
        url: `pmtiles://${terrainArchiveKey}`,
        encoding: "terrarium",
        tileSize: 256,
        minzoom: terrainPack.minimumZoom,
        maxzoom: terrainPack.maximumZoom,
        attribution: terrainPack.attribution,
      });
      const firstSymbolLayer = map
        .getStyle()
        .layers.find((layer) => layer.type === "symbol")?.id;
      map.addLayer(
        {
          id: TERRAIN_HILLSHADE_LAYER,
          type: "hillshade",
          source: TERRAIN_SOURCE,
          paint: terrainHillshadePaint(),
        },
        firstSymbolLayer,
      );
      map.setTerrain({ source: TERRAIN_SOURCE, exaggeration: 1 });
    }
    map.addSource(ROUTE_OVERVIEW_SOURCE, {
      type: "geojson",
      data: featureCollection(routeOverviewFeatures(route)),
      tolerance: 0,
    });
    map.addLayer({
      id: ROUTE_OVERVIEW_LAYER,
      type: "line",
      source: ROUTE_OVERVIEW_SOURCE,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#bef264",
        "line-width": 5,
        "line-opacity": 0.92,
      },
    });
    map.addSource(ROUTE_SOURCE, {
      type: "geojson",
      data: featureCollection(routeLineFeatures(route)),
      tolerance: 0,
    });
    map.addLayer({
      id: ROUTE_LAYER,
      type: "line",
      source: ROUTE_SOURCE,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": lineColorForMode(latestUpdate.colorMode),
        "line-width": 5,
        "line-opacity": 0.92,
      },
    });
    map.addSource(SELECTED_SOURCE, {
      type: "geojson",
      data: featureCollection([]),
    });
    map.addLayer({
      id: SELECTED_LAYER,
      type: "line",
      source: SELECTED_SOURCE,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#fef08a",
        "line-width": 9,
        "line-opacity": 0.72,
      },
    });
    map.addSource(REPLAY_SOURCE, {
      type: "geojson",
      data: featureCollection([]),
      tolerance: 0,
    });
    map.addLayer({
      id: REPLAY_LAYER,
      type: "line",
      source: REPLAY_SOURCE,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#facc15",
        "line-width": 7,
        "line-opacity": 1,
      },
    });
    ready = true;
    fitRoute();
    applyUpdate(latestUpdate);
    onReady();
    if (replayRequestedBeforeReady) playReplay();
  });
  map.on("error", (event) => onError(event.error.message));

  return {
    update: applyUpdate,
    fitRoute,
    playReplay,
    pauseReplay,
    setReplaySpeed,
    seekReplayFraction,
    setReplayCameraMode,
    recenterReplay,
    setCinematicMode: (enabled) => {
      cinematicMode = enabled;
      if (enabled) map.cooperativeGestures.disable();
      else map.cooperativeGestures.enable();
      for (const marker of endpointMarkers) {
        marker.getElement().style.display = enabled ? "none" : "grid";
      }
      updateLapMarkerVisibility();
      map.resize();
    },
    resize: () => map.resize(),
    destroy: () => {
      if (replayAnimationFrame !== undefined)
        cancelAnimationFrame(replayAnimationFrame);
      map.off("zoom", updateLapMarkerVisibility);
      map.off("dragstart", suspendReplayCamera);
      map.off("zoomstart", suspendReplayCamera);
      map.off("rotatestart", suspendReplayCamera);
      map.off("pitchstart", suspendReplayCamera);
      cursorMarker.remove();
      runnerMarker.remove();
      for (const marker of markers) marker.remove();
      map.remove();
    },
  };
};

function registerArchive(key: string, archivePath: string): void {
  const source = new SeekableRangeSource(key, async () => {
    const file = await open(archivePath, { read: true });
    return {
      seek: (offset) => file.seek(offset, SeekMode.Start),
      read: (buffer) => file.read(buffer),
      close: () => file.close(),
    };
  });
  protocol.add(new PMTiles(source));
}

function blankRouteStyle(): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: {},
    layers: [
      {
        id: "route-only-background",
        type: "background",
        paint: { "background-color": "#1c1917" },
      },
    ],
  };
}

function featureCollection(features: RouteLineFeature[]) {
  return {
    type: "FeatureCollection" as const,
    features,
  };
}

function lineColorForMode(
  mode: RouteColorMode,
): string | maplibregl.ExpressionSpecification {
  return mode === "pace" ? (["get", "color"] as ["get", string]) : "#bef264";
}

function markerForEndpoint(
  map: maplibregl.Map,
  point: RoutePoint | null,
  label: string,
  accessibleLabel: string,
): maplibregl.Marker | undefined {
  if (!point) return undefined;
  return new maplibregl.Marker({
    element: markerElement(label, accessibleLabel, false),
  })
    .setLngLat([point.longitude, point.latitude])
    .addTo(map);
}

function lapMarkerElement(
  label: string,
  accessibleLabel: string,
): HTMLDivElement {
  const element = document.createElement("div");
  element.setAttribute("aria-label", accessibleLabel);
  element.textContent = label;
  Object.assign(element.style, {
    minWidth: "32px",
    height: "24px",
    padding: "0 7px",
    borderRadius: "9999px",
    border: "2px solid #1c1917",
    background: "#fef08a",
    color: "#1c1917",
    display: "none",
    placeItems: "center",
    fontSize: "11px",
    fontWeight: "800",
    whiteSpace: "nowrap",
    boxShadow: "0 2px 8px rgba(0,0,0,.45)",
  });
  return element;
}

function markerElement(
  label: string,
  accessibleLabel: string,
  cursor: boolean,
): HTMLDivElement {
  const element = document.createElement("div");
  element.setAttribute("aria-label", accessibleLabel);
  element.textContent = label;
  Object.assign(element.style, {
    width: cursor ? "14px" : "28px",
    height: cursor ? "14px" : "28px",
    borderRadius: "9999px",
    border: cursor ? "3px solid #fef08a" : "2px solid #1c1917",
    background: cursor ? "#facc15" : "#bef264",
    color: "#1c1917",
    display: "grid",
    placeItems: "center",
    fontSize: "12px",
    fontWeight: "800",
    boxShadow: "0 2px 8px rgba(0,0,0,.45)",
  });
  return element;
}
