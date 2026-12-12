import { m } from "@/paraglide/messages.js";
import { describe, expect, it } from "vitest";

import type { ActivityRoute, ActivityTerrainProfile } from "@/lib/maps";

import {
  RUNNER_MARKER_SIZE_PX,
  cursorPointAtElapsed,
  lapMarkerCandidates,
  lapMarkersVisibleAtZoom,
  routeLineFeatures,
  routeOverviewFeatures,
  routeMapGestureOptions,
  replayCameraTransitionDuration,
  replayFollowCameraOptions,
  routeReplayCameraFrame,
  routeReplayElapsedSeconds,
  routeReplayFrame,
  replayPoint,
  routeSpeedColor,
  runnerMarkerElement,
  selectedRouteFeatures,
  smoothReplayBearing,
  terrainHillshadePaint,
  terrainSampleAtElapsed,
} from "./activity-route-map";

const route: ActivityRoute = {
  activityId: "fit:test:0",
  sourceSessionId: "test:0",
  method: "selected-source recorded GPS projection",
  methodVersion: "activity-route/v1",
  segments: [
    {
      ordinal: 0,
      points: [
        {
          elapsedSeconds: 0,
          latitude: 43,
          longitude: -7.5,
          recordedSpeedMps: 3,
          lapOrdinal: 0,
        },
        {
          elapsedSeconds: 1,
          latitude: 43.001,
          longitude: -7.501,
          recordedSpeedMps: null,
          lapOrdinal: 0,
        },
      ],
    },
    {
      ordinal: 1,
      points: [
        {
          elapsedSeconds: 10,
          latitude: 43.01,
          longitude: -7.51,
          recordedSpeedMps: 4,
          lapOrdinal: 1,
        },
        {
          elapsedSeconds: 11,
          latitude: 43.011,
          longitude: -7.511,
          recordedSpeedMps: 4,
          lapOrdinal: 1,
        },
      ],
    },
  ],
  gaps: [
    { startElapsedSeconds: 1, endElapsedSeconds: 10, reason: "timerPause" },
  ],
  startPosition: {
    elapsedSeconds: 0,
    latitude: 43,
    longitude: -7.5,
    recordedSpeedMps: 3,
    lapOrdinal: 0,
  },
  endPosition: {
    elapsedSeconds: 11,
    latitude: 43.011,
    longitude: -7.511,
    recordedSpeedMps: 4,
    lapOrdinal: 1,
  },
  sourcePositionCount: 4,
  displayPositionCount: 4,
  downsampled: false,
  coverage: "covered",
  packBounds: [-9.31, 41.8, -6.73, 43.8],
};

const terrainProfile: ActivityTerrainProfile = {
  activityId: route.activityId,
  sourceSessionId: route.sourceSessionId,
  method: "nearest encoded DEM pixel at zoom 12; no route interpolation",
  methodVersion: "cnig-mdt25-terrarium-z12/v1",
  terrainSource: "CNIG/IGN MDT25",
  terrainSourceVersion: "CNIG MDT25 WCS snapshot 2026-09-16",
  terrainEncoding: "terrarium",
  samples: [
    {
      elapsedSeconds: 0,
      latitude: 43,
      longitude: -7.5,
      recordedFitAltitudeM: 490,
      terrainElevationM: 480,
      differenceM: 10,
    },
    {
      elapsedSeconds: 10,
      latitude: 43.01,
      longitude: -7.51,
      recordedFitAltitudeM: null,
      terrainElevationM: 500,
      differenceM: null,
    },
  ],
  sampledPositionCount: 2,
  missingTerrainCount: 0,
};

describe("activity route map projection", () => {
  it("keeps one complete overview line per recorded segment at distant zoom levels", () => {
    const features = routeOverviewFeatures(route);

    expect(features).toHaveLength(2);
    expect(features[0]?.geometry.coordinates).toEqual([
      [-7.5, 43],
      [-7.501, 43.001],
    ]);
    expect(features[1]?.geometry.coordinates).toEqual([
      [-7.51, 43.01],
      [-7.511, 43.011],
    ]);
  });

  it("reveals only completed recorded geometry without drawing across gaps", () => {
    const frame = routeReplayFrame(route, 10);

    expect(frame.features).toHaveLength(1);
    expect(frame.features[0]?.geometry.coordinates).toEqual([
      [-7.5, 43],
      [-7.501, 43.001],
    ]);
  });

  it("aims the replay camera toward a recorded lookahead in the same segment", () => {
    const frame = routeReplayCameraFrame(route, 0, 100);

    expect(frame?.segmentOrdinal).toBe(0);
    expect(frame?.point).toBe(route.segments[0]?.points[0]);
    expect(frame?.lookahead).toBe(route.segments[0]?.points[1]);
    expect(frame?.bearing).toBeCloseTo(-36, 0);
  });

  it("smooths replay bearings across north by the shortest rotation", () => {
    expect(smoothReplayBearing(179, -179, 0.5)).toBe(-180);
  });

  it("keeps the follow camera above and farther from the runner", () => {
    const frame = routeReplayCameraFrame(route, 0, 100);
    expect(frame).toBeDefined();

    expect(replayFollowCameraOptions(frame!, 1_000, -30)).toEqual({
      center: [-7.5, 43],
      bearing: -33,
      pitch: 50,
      zoom: 14.4,
      offset: [0, 100],
      duration: 300,
    });
  });

  it("cuts instead of flying the camera across recorded route segments", () => {
    expect(replayCameraTransitionDuration(0, 0)).toBe(300);
    expect(replayCameraTransitionDuration(0, 1)).toBe(0);
  });

  it("does not create a replay camera frame inside a declared GPS gap", () => {
    const first = route.segments[0]?.points[0];
    const last = route.segments[1]?.points[0];
    expect(first).toBeDefined();
    expect(last).toBeDefined();

    expect(
      routeReplayCameraFrame(
        {
          ...route,
          segments: [{ ordinal: 0, points: [first!, last!] }],
          gaps: [
            {
              startElapsedSeconds: 2,
              endElapsedSeconds: 8,
              reason: "missingPosition",
            },
          ],
        },
        5,
      ),
    ).toBeUndefined();
  });

  it("compresses the recorded elapsed timeline into a bounded replay", () => {
    expect(routeReplayElapsedSeconds(route, 15_000)).toBe(5.5);
    expect(routeReplayElapsedSeconds(route, 45_000)).toBe(11);
  });

  it("keeps source route segments separate and makes missing pace neutral", () => {
    const features = routeLineFeatures(route);

    expect(features).toHaveLength(2);
    expect(features[0]?.geometry.coordinates).toEqual([
      [-7.5, 43],
      [-7.501, 43.001],
    ]);
    expect(features[0]?.properties.color).toBe("#78716c");
    expect(features[1]?.properties.color).toBe(routeSpeedColor(4));
  });

  it("places intermediate recorded lap markers on the final GPS point of each lap", () => {
    expect(
      lapMarkerCandidates(route, [
        { ordinal: 0, distanceM: 1_000 },
        { ordinal: 1, distanceM: 1_000 },
      ]),
    ).toEqual([
      {
        lapOrdinal: 0,
        label: "1 km",
        point: route.segments[0]?.points[1],
      },
    ]);
  });

  it("shows recorded lap markers only at a close route-reading zoom", () => {
    expect(lapMarkersVisibleAtZoom(12)).toBe(false);
    expect(lapMarkersVisibleAtZoom(13.99)).toBe(false);
    expect(lapMarkersVisibleAtZoom(14)).toBe(true);
    expect(lapMarkersVisibleAtZoom(16)).toBe(true);
  });

  it("filters highlighting by lap and selected elapsed range without joining gaps", () => {
    expect(selectedRouteFeatures(route, 1, undefined)).toHaveLength(1);
    expect(
      selectedRouteFeatures(route, undefined, {
        startElapsedSeconds: 0,
        endElapsedSeconds: 1,
      }),
    ).toHaveLength(1);
    expect(
      selectedRouteFeatures(route, undefined, {
        startElapsedSeconds: 2,
        endElapsedSeconds: 9,
      }),
    ).toHaveLength(0);
    expect(
      selectedRouteFeatures(route, 0, {
        startElapsedSeconds: 10,
        endElapsedSeconds: 11,
      }),
    ).toHaveLength(1);
  });

  it("uses a recorded point near the cursor but never places a marker inside a known gap", () => {
    expect(cursorPointAtElapsed(route, 0.2)?.elapsedSeconds).toBe(0);
    expect(cursorPointAtElapsed(route, 5)).toBeUndefined();
    expect(cursorPointAtElapsed(route, 10)?.elapsedSeconds).toBe(10);
  });

  it("shows only recorded-point altitude comparisons and hides them in route gaps", () => {
    expect(terrainSampleAtElapsed(route, terrainProfile, 0.2)).toEqual(
      terrainProfile.samples[0],
    );
    expect(terrainSampleAtElapsed(route, terrainProfile, 5)).toBeUndefined();
    expect(terrainSampleAtElapsed(route, terrainProfile, 10)).toEqual(
      terrainProfile.samples[1],
    );
  });

  it("keeps one-finger page scrolling while reserving two-finger gestures for the map", () => {
    expect(routeMapGestureOptions()).toEqual({ cooperativeGestures: true });
  });

  it("uses stronger offline hillshade for cinematic terrain readability", () => {
    expect(terrainHillshadePaint()).toEqual({
      "hillshade-shadow-color": "#1c1917",
      "hillshade-highlight-color": "#fef3c7",
      "hillshade-accent-color": "#57534e",
      "hillshade-exaggeration": 0.58,
    });
  });

  it("defines stable numeric pace colors and a neutral unavailable color", () => {
    expect(routeSpeedColor(null)).toBe("#78716c");
    expect(routeSpeedColor(4)).toBe("#22c55e");
    expect(routeSpeedColor(3.2)).toBe("#a3e635");
    expect(routeSpeedColor(2.7)).toBe("#facc15");
    expect(routeSpeedColor(2)).toBe("#fb923c");
  });

  it("builds the Platanito runner marker at the requested size", () => {
    const element = runnerMarkerElement(44);
    expect(element.getAttribute("aria-label")).toBe(m.map_replay_marker());
    expect(element.style.width).toBe("44px");
    expect(element.style.height).toBe("44px");
    expect(element.style.pointerEvents).toBe("none");
    const image = element.querySelector("img");
    expect(image?.getAttribute("src")).toBe("/brand/correplatano-mascot.webp");
    expect(image?.getAttribute("alt")).toBe("");
    expect(image?.style.objectFit).toBe("contain");
    expect(image?.style.filter).toContain("drop-shadow");
  });

  it("defaults the runner marker to the production size constant", () => {
    expect(RUNNER_MARKER_SIZE_PX).toBe(44);
  });
});
it("reads replay endpoints without flattening points, even with empty segments", () => {
  const empty = { ordinal: 9, points: [] };
  const recorded = {
    ...route,
    segments: [empty, ...route.segments, empty],
    startPosition: null,
    endPosition: null,
  };
  expect(routeReplayElapsedSeconds(recorded, 0)).toBe(
    route.segments[0]!.points[0]!.elapsedSeconds,
  );
  expect(routeReplayElapsedSeconds(recorded, 30000)).toBe(
    route.segments.at(-1)!.points.at(-1)!.elapsedSeconds,
  );
  expect(replayPoint(recorded, -1)).toBeUndefined();
  expect(replayPoint(recorded, 1)).toBe(route.segments[0]!.points[1]);
  for (const gap of route.gaps)
    expect(
      replayPoint(
        recorded,
        (gap.startElapsedSeconds + gap.endElapsedSeconds) / 2,
      ),
    ).toBeUndefined();
});
