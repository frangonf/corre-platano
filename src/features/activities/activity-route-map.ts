import { formatDecimal } from "@/lib/locale";
import { m } from "@/paraglide/messages.js";
import type { ActivityLap } from "@/lib/activity-library";
import type {
  ActivityRoute,
  ActivityTerrainProfile,
  RoutePoint,
  TerrainElevationSample,
} from "@/lib/maps";
import type { ChartTimeRange } from "@/lib/tauri-metrics";

const LAP_MARKER_MIN_ZOOM = 14;
export const ROUTE_REPLAY_DURATION_MS = 30_000;
export const RUNNER_MARKER_SIZE_PX = 44;

/**
 * Builds the replay runner marker element: the Platanito mascot anchored at
 * the recorded position. The image never intercepts pointer events so map
 * gestures (pan, pinch, rotate, pitch) stay fully owned by the map, and the
 * marker stays upright regardless of travel direction.
 */
export function runnerMarkerElement(sizePx: number): HTMLDivElement {
  const element = document.createElement("div");
  element.setAttribute("aria-label", m.map_replay_marker());
  element.style.width = `${sizePx}px`;
  element.style.height = `${sizePx}px`;
  element.style.pointerEvents = "none";
  const image = document.createElement("img");
  image.src = "/brand/correplatano-mascot.webp";
  image.alt = "";
  image.style.width = "100%";
  image.style.height = "100%";
  image.style.objectFit = "contain";
  image.style.display = "block";
  image.style.filter = "drop-shadow(0 2px 6px rgba(0, 0, 0, 0.65))";
  element.append(image);
  return element;
}

export function routeMapGestureOptions() {
  return { cooperativeGestures: true } as const;
}

export function terrainHillshadePaint() {
  return {
    "hillshade-shadow-color": "#1c1917",
    "hillshade-highlight-color": "#fef3c7",
    "hillshade-accent-color": "#57534e",
    "hillshade-exaggeration": 0.58,
  } as const;
}

export function lapMarkersVisibleAtZoom(zoom: number): boolean {
  return zoom >= LAP_MARKER_MIN_ZOOM;
}

export type RouteLineFeature = {
  type: "Feature";
  properties: {
    color: string;
    segmentOrdinal: number;
  };
  geometry: {
    type: "LineString";
    coordinates: [number, number][];
  };
};

export function routeSpeedColor(speedMps: number | null): string {
  if (speedMps === null || !Number.isFinite(speedMps)) return "#78716c";
  if (speedMps >= 1_000 / (4 * 60 + 30)) return "#22c55e";
  if (speedMps >= 1_000 / (5 * 60 + 30)) return "#a3e635";
  if (speedMps >= 1_000 / (6 * 60 + 30)) return "#facc15";
  return "#fb923c";
}

export function routeOverviewFeatures(
  route: ActivityRoute,
): RouteLineFeature[] {
  return route.segments.flatMap((segment) =>
    segment.points.length < 2
      ? []
      : [
          {
            type: "Feature" as const,
            properties: {
              color: "#bef264",
              segmentOrdinal: segment.ordinal,
            },
            geometry: {
              type: "LineString" as const,
              coordinates: segment.points.map(
                (point) =>
                  [point.longitude, point.latitude] as [number, number],
              ),
            },
          },
        ],
  );
}

export function routeLineFeatures(route: ActivityRoute): RouteLineFeature[] {
  return route.segments.flatMap((segment) =>
    pairFeatures(segment.ordinal, segment.points),
  );
}

export function routeReplayElapsedSeconds(
  route: ActivityRoute,
  playbackElapsedMs: number,
  replayDurationMs = ROUTE_REPLAY_DURATION_MS,
): number {
  const start =
    route.startPosition?.elapsedSeconds ??
    route.segments.find((s) => s.points.length)?.points[0]?.elapsedSeconds ??
    0;
  let last = route.endPosition;
  for (let i = route.segments.length - 1; i >= 0 && !last; i--)
    last = route.segments[i]!.points.at(-1) ?? null;
  const end = last?.elapsedSeconds ?? start;
  if (replayDurationMs <= 0 || playbackElapsedMs >= replayDurationMs)
    return end;
  const progress = Math.max(0, playbackElapsedMs) / replayDurationMs;
  return start + (end - start) * progress;
}

export type RouteReplayCameraFrame = {
  segmentOrdinal: number;
  point: RoutePoint;
  lookahead: RoutePoint;
  bearing: number;
};

export function smoothReplayBearing(
  previous: number,
  next: number,
  weight: number,
): number {
  const shortestDelta = ((next - previous + 540) % 360) - 180;
  const smoothed = previous + shortestDelta * Math.min(1, Math.max(0, weight));
  return ((smoothed + 540) % 360) - 180;
}

export type ReplayFollowCameraOptions = {
  center: [number, number];
  bearing: number;
  pitch: number;
  zoom: number;
  offset: [number, number];
  duration: number;
};

export function replayCameraTransitionDuration(
  previousSegmentOrdinal: number | undefined,
  nextSegmentOrdinal: number,
): number {
  return previousSegmentOrdinal === undefined ||
    previousSegmentOrdinal === nextSegmentOrdinal
    ? 300
    : 0;
}

export function replayFollowCameraOptions(
  frame: RouteReplayCameraFrame,
  viewportHeight: number,
  previousBearing: number,
): ReplayFollowCameraOptions {
  return {
    center: [frame.point.longitude, frame.point.latitude],
    bearing: Math.round(
      smoothReplayBearing(previousBearing, frame.bearing, 0.5),
    ),
    pitch: 50,
    zoom: 14.4,
    offset: [0, Math.round(viewportHeight * 0.1)],
    duration: 300,
  };
}

export function routeReplayCameraFrame(
  route: ActivityRoute,
  elapsedSeconds: number,
  lookaheadDistanceM = 100,
): RouteReplayCameraFrame | undefined {
  if (
    route.gaps.some(
      (gap) =>
        elapsedSeconds > gap.startElapsedSeconds &&
        elapsedSeconds < gap.endElapsedSeconds,
    )
  ) {
    return undefined;
  }

  const segment = route.segments.find((candidate) => {
    const first = candidate.points[0];
    const last = candidate.points.at(-1);
    return (
      first !== undefined &&
      last !== undefined &&
      elapsedSeconds >= first.elapsedSeconds &&
      elapsedSeconds <= last.elapsedSeconds
    );
  });
  if (!segment) return undefined;
  let pointIndex = segment.points.length - 1;
  while (
    pointIndex >= 0 &&
    (segment.points[pointIndex]?.elapsedSeconds ?? Number.POSITIVE_INFINITY) >
      elapsedSeconds
  ) {
    pointIndex -= 1;
  }
  const point = segment.points[pointIndex];
  if (!point) return undefined;
  const laterPoints = segment.points.slice(pointIndex + 1);
  const lookahead =
    laterPoints.find(
      (candidate) => pointDistanceM(point, candidate) >= lookaheadDistanceM,
    ) ?? laterPoints.at(-1);
  if (!lookahead) return undefined;

  return {
    segmentOrdinal: segment.ordinal,
    point,
    lookahead,
    bearing: pointBearing(point, lookahead),
  };
}

export type RouteReplayFrame = {
  features: RouteLineFeature[];
  point: RoutePoint | undefined;
  complete: boolean;
};

// The HUD only needs the last recorded point. Do not construct GeoJSON for it.
export function replayPoint(route: ActivityRoute, elapsedSeconds: number) {
  if (
    route.gaps.some(
      (gap) =>
        elapsedSeconds > gap.startElapsedSeconds &&
        elapsedSeconds < gap.endElapsedSeconds,
    )
  )
    return;
  for (let i = route.segments.length - 1; i >= 0; i--) {
    const points = route.segments[i]!.points;
    for (let j = points.length - 1; j >= 0; j--) {
      const point = points[j]!;
      if (point.elapsedSeconds <= elapsedSeconds) return point;
    }
  }
}

export function routeReplayFrame(
  route: ActivityRoute,
  elapsedSeconds: number,
): RouteReplayFrame {
  const features = route.segments.flatMap((segment) => {
    const revealed = segment.points.filter(
      (point) => point.elapsedSeconds <= elapsedSeconds,
    );
    return revealed.length < 2
      ? []
      : [
          {
            type: "Feature" as const,
            properties: {
              color: "#facc15",
              segmentOrdinal: segment.ordinal,
            },
            geometry: {
              type: "LineString" as const,
              coordinates: revealed.map(
                (point) =>
                  [point.longitude, point.latitude] as [number, number],
              ),
            },
          },
        ];
  });
  const point = replayPoint(route, elapsedSeconds);
  return {
    features,
    point,
    complete:
      elapsedSeconds >=
      routeReplayElapsedSeconds(route, ROUTE_REPLAY_DURATION_MS),
  };
}

export type RouteLapMarker = {
  lapOrdinal: number;
  label: string;
  point: RoutePoint;
};

export function lapMarkerCandidates(
  route: ActivityRoute,
  laps: ActivityLap[],
): RouteLapMarker[] {
  const points = route.segments.flatMap((segment) => segment.points);
  let cumulativeDistanceM = 0;
  let hasCompleteDistance = true;
  return laps.slice(0, -1).flatMap((lap) => {
    if (lap.distanceM === null || lap.distanceM === undefined) {
      hasCompleteDistance = false;
    } else if (hasCompleteDistance) {
      cumulativeDistanceM += lap.distanceM;
    }
    const point = lastPointForLap(points, lap.ordinal);
    if (!point) return [];
    return [
      {
        lapOrdinal: lap.ordinal,
        label: hasCompleteDistance
          ? formatLapDistance(cumulativeDistanceM)
          : m.activities_lap_number({ number: lap.ordinal + 1 }),
        point,
      },
    ];
  });
}

export function selectedRouteFeatures(
  route: ActivityRoute,
  lapOrdinal: number | undefined,
  selectedRange: ChartTimeRange | undefined,
): RouteLineFeature[] {
  if (lapOrdinal === undefined && selectedRange === undefined) return [];
  return route.segments.flatMap((segment) => {
    const selected = segment.points.map((point) => ({
      point,
      selected: selectedRange
        ? point.elapsedSeconds >= selectedRange.startElapsedSeconds &&
          point.elapsedSeconds <= selectedRange.endElapsedSeconds
        : point.lapOrdinal === lapOrdinal,
    }));
    const features: RouteLineFeature[] = [];
    for (let index = 1; index < selected.length; index += 1) {
      const previous = selected[index - 1];
      const current = selected[index];
      if (previous?.selected && current?.selected) {
        features.push(
          ...pairFeatures(segment.ordinal, [previous.point, current.point]),
        );
      }
    }
    return features;
  });
}

export function terrainSampleAtElapsed(
  route: ActivityRoute,
  profile: ActivityTerrainProfile,
  elapsedSeconds: number,
): TerrainElevationSample | undefined {
  const point = cursorPointAtElapsed(route, elapsedSeconds);
  if (!point) return undefined;
  return profile.samples.find(
    (sample) =>
      sample.elapsedSeconds === point.elapsedSeconds &&
      sample.latitude === point.latitude &&
      sample.longitude === point.longitude,
  );
}

export function cursorPointAtElapsed(
  route: ActivityRoute,
  elapsedSeconds: number,
): RoutePoint | undefined {
  if (
    route.gaps.some(
      (gap) =>
        elapsedSeconds > gap.startElapsedSeconds &&
        elapsedSeconds < gap.endElapsedSeconds,
    )
  ) {
    return undefined;
  }
  let nearest: RoutePoint | undefined;
  for (const point of route.segments.flatMap((segment) => segment.points)) {
    if (
      nearest === undefined ||
      Math.abs(point.elapsedSeconds - elapsedSeconds) <
        Math.abs(nearest.elapsedSeconds - elapsedSeconds)
    ) {
      nearest = point;
    }
  }
  return nearest && Math.abs(nearest.elapsedSeconds - elapsedSeconds) <= 2
    ? nearest
    : undefined;
}

function lastPointForLap(
  points: RoutePoint[],
  lapOrdinal: number,
): RoutePoint | undefined {
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const point = points[index];
    if (point?.lapOrdinal === lapOrdinal) return point;
  }
  return undefined;
}

function formatLapDistance(distanceM: number): string {
  const kilometres = distanceM / 1_000;
  const rounded = Math.round(kilometres);
  return Math.abs(kilometres - rounded) < 0.05
    ? m.common_distance_km({ value: rounded })
    : m.common_distance_km({ value: formatDecimal(kilometres, 1) });
}

function pointDistanceM(from: RoutePoint, to: RoutePoint): number {
  const earthRadiusM = 6_371_000;
  const latitudeDelta = degreesToRadians(to.latitude - from.latitude);
  const longitudeDelta = degreesToRadians(to.longitude - from.longitude);
  const fromLatitude = degreesToRadians(from.latitude);
  const toLatitude = degreesToRadians(to.latitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(fromLatitude) *
      Math.cos(toLatitude) *
      Math.sin(longitudeDelta / 2) ** 2;
  return 2 * earthRadiusM * Math.asin(Math.sqrt(haversine));
}

function pointBearing(from: RoutePoint, to: RoutePoint): number {
  const fromLatitude = degreesToRadians(from.latitude);
  const toLatitude = degreesToRadians(to.latitude);
  const longitudeDelta = degreesToRadians(to.longitude - from.longitude);
  const y = Math.sin(longitudeDelta) * Math.cos(toLatitude);
  const x =
    Math.cos(fromLatitude) * Math.sin(toLatitude) -
    Math.sin(fromLatitude) * Math.cos(toLatitude) * Math.cos(longitudeDelta);
  const bearing = (Math.atan2(y, x) * 180) / Math.PI;
  return ((bearing + 540) % 360) - 180;
}

function degreesToRadians(value: number): number {
  return (value * Math.PI) / 180;
}

function pairFeatures(
  segmentOrdinal: number,
  points: RoutePoint[],
): RouteLineFeature[] {
  const features: RouteLineFeature[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    if (!previous || !current) continue;
    const speed =
      previous.recordedSpeedMps === null || current.recordedSpeedMps === null
        ? null
        : (previous.recordedSpeedMps + current.recordedSpeedMps) / 2;
    features.push({
      type: "Feature",
      properties: {
        color: routeSpeedColor(speed),
        segmentOrdinal,
      },
      geometry: {
        type: "LineString",
        coordinates: [
          [previous.longitude, previous.latitude],
          [current.longitude, current.latitude],
        ],
      },
    });
  }
  return features;
}
