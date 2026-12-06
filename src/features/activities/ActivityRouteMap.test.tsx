import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ActivityLap } from "@/lib/activity-library";
import type {
  ActivityRoute,
  MapPackManifest,
  TerrainPackManifest,
} from "@/lib/maps";

import { m } from "@/paraglide/messages.js";

import {
  ActivityRouteMap,
  type ActivityRouteMapFactory,
} from "./ActivityRouteMap";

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
  ],
  gaps: [
    { startElapsedSeconds: 2, endElapsedSeconds: 4, reason: "missingPosition" },
  ],
  startPosition: {
    elapsedSeconds: 0,
    latitude: 43,
    longitude: -7.5,
    recordedSpeedMps: 3,
    lapOrdinal: 0,
  },
  endPosition: {
    elapsedSeconds: 1,
    latitude: 43.001,
    longitude: -7.501,
    recordedSpeedMps: null,
    lapOrdinal: 0,
  },
  sourcePositionCount: 2,
  displayPositionCount: 2,
  downsampled: false,
  coverage: "noPack",
  packBounds: null,
};

const laps: ActivityLap[] = [
  { ordinal: 0, distanceM: 1_000 },
  { ordinal: 1, distanceM: 1_000 },
];

const pack: MapPackManifest = {
  schemaVersion: 1,
  origin: "override",
  id: "galicia",
  name: "Galicia offline map",
  bytes: 120_246_929,
  sha256: "a9aa",
  bounds: [-9.31, 41.8, -6.73, 43.8],
  minimumZoom: 0,
  maximumZoom: 14,
  pmtilesSpecVersion: 3,
  tileType: "mvt",
  sourceUrl: "source",
  sourceVersion: "20260811",
  styleVersion: "protomaps-light-es/v1",
  glyphsVersion: "bundled-noto/v1",
  spritesVersion: "text-only-no-sprites/v1",
  attribution: "© OpenStreetMap contributors · Protomaps",
  rightsUrl: "https://www.openstreetmap.org/copyright",
  installedAtUtc: 0,
  archivePath: "/app/map-packs/active.pmtiles",
};

const terrainPack: TerrainPackManifest = {
  schemaVersion: 1,
  id: "galicia-cnig",
  name: "Galicia CNIG MDT25 terrain",
  bytes: 118_000_000,
  sha256: "terrain",
  bounds: pack.bounds,
  minimumZoom: 0,
  maximumZoom: 12,
  pmtilesSpecVersion: 3,
  tileType: "png",
  encoding: "terrarium",
  sourceUrl: "https://servicios.idee.es/wcs-inspire/mdt",
  sourceVersion: "CNIG MDT25 WCS snapshot 2026-09-16",
  attribution:
    "Obra derivada de CNIG MDT25 (PNOA-LiDAR, WCS 2026-09-16) · CC BY 4.0 scne.es",
  rightsUrl:
    "https://www.ign.es/resources/licencia/Condiciones_licenciaUso_IGN.pdf",
  archivePath: "/app/map-packs/bundled-terrain.pmtiles",
};

function mapFactory() {
  const handle = {
    update: vi.fn(),
    fitRoute: vi.fn(),
    playReplay: vi.fn(),
    pauseReplay: vi.fn(),
    setReplaySpeed: vi.fn(),
    seekReplayFraction: vi.fn(),
    setReplayCameraMode: vi.fn(),
    recenterReplay: vi.fn(),
    setCinematicMode: vi.fn(),
    resize: vi.fn(),
    destroy: vi.fn(),
  };
  return {
    handle,
    factory: vi.fn(() => handle) as ActivityRouteMapFactory,
  };
}

describe("activity route map", () => {
  it("shows an honest no-GPS state without mounting MapLibre", () => {
    const { factory } = mapFactory();
    render(
      <ActivityRouteMap
        route={{
          ...route,
          segments: [],
          startPosition: null,
          endPosition: null,
          sourcePositionCount: 0,
          displayPositionCount: 0,
        }}
        laps={laps}
        pack={pack}
        mapFactory={factory}
      />,
    );

    expect(screen.getByText(m.map_empty_message())).toBeVisible();
    expect(factory).not.toHaveBeenCalled();
  });

  it("renders a route-only fallback and exposes gaps and stable provenance", () => {
    const { factory } = mapFactory();
    render(
      <ActivityRouteMap
        route={route}
        laps={laps}
        pack={null}
        mapFactory={factory}
      />,
    );

    expect(screen.getByText(m.map_coverage_no_pack())).toBeVisible();
    expect(screen.getByText(m.map_gap_count({ count: 1 }))).toBeVisible();
    expect(
      screen.getByText(
        m.map_technical_method({
          method: route.method,
          version: route.methodVersion,
        }),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(m.map_markers_note())).toBeVisible();
    expect(factory).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      route,
      laps,
      null,
      expect.any(Function),
      expect.any(Function),
      expect.any(Function),
      null,
    );
  });

  it("starts replay only on request and exposes pause through the same control", () => {
    const { factory, handle } = mapFactory();
    render(
      <ActivityRouteMap
        route={route}
        laps={laps}
        pack={null}
        mapFactory={factory}
      />,
    );

    expect(handle.playReplay).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", {
        name: m.map_replay_control_label_idle(),
      }),
    );
    expect(handle.playReplay).toHaveBeenCalledOnce();

    const onReplayChange = vi.mocked(factory).mock.calls[0]?.[6];
    expect(onReplayChange).toBeTypeOf("function");
    act(() => onReplayChange?.("playing", 0));
    fireEvent.click(
      screen.getByRole("button", {
        name: m.map_replay_control_label_playing(),
      }),
    );
    expect(handle.pauseReplay).toHaveBeenCalledOnce();

    fireEvent.click(
      screen.getByRole("button", {
        name: m.map_replay_speed_value({ speed: 2 }),
      }),
    );
    expect(handle.setReplaySpeed).toHaveBeenCalledWith(2);
  });

  it("opens and closes a full-screen flyover without remounting the map", () => {
    const { factory, handle } = mapFactory();
    render(
      <ActivityRouteMap
        route={route}
        laps={laps}
        pack={pack}
        terrainPack={terrainPack}
        scrubElapsedSeconds={1}
        mapFactory={factory}
      />,
    );

    const credits = screen.getByRole("group", {
      name: m.map_attribution_label(),
    });
    expect(credits).toHaveTextContent(m.map_attribution_osm());
    expect(credits).toHaveTextContent(
      "Obra derivada de CNIG MDT25 (WCS 2026-09-16) · CC BY 4.0 scne.es",
    );
    expect(
      within(credits).getByRole("link", {
        name: m.map_attribution_source_link(),
      }),
    ).toHaveAttribute("href", "https://www.scne.es/");
    expect(within(credits).getAllByRole("link")).toHaveLength(1);

    fireEvent.click(
      screen.getByRole("button", { name: m.map_flyover_open_label() }),
    );
    const player = screen.getByRole("dialog", {
      name: m.map_flyover_dialog_label(),
    });
    expect(player).toBeVisible();
    expect(
      within(player).getByRole("group", { name: m.map_attribution_label() }),
    ).toBe(credits);
    expect(screen.getByLabelText(m.map_flyover_elapsed())).toHaveTextContent(
      "0:01",
    );
    expect(document.body.style.overflow).toBe("hidden");
    expect(handle.resize).toHaveBeenCalled();
    expect(handle.setCinematicMode).toHaveBeenCalledWith(true);
    expect(handle.recenterReplay).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", { name: m.map_flyover_dialog_label() }),
    ).not.toBeInTheDocument();
    expect(handle.setCinematicMode).toHaveBeenLastCalledWith(false);

    fireEvent.click(
      screen.getByRole("button", { name: m.map_flyover_open_label() }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: m.map_flyover_close_label() }),
    );
    expect(
      screen.queryByRole("dialog", { name: m.map_flyover_dialog_label() }),
    ).not.toBeInTheDocument();
    expect(factory).toHaveBeenCalledOnce();
  });

  it("delegates full-screen flyover state to the activity route", () => {
    const { factory } = mapFactory();
    const onFlyoverOpenChange = vi.fn();
    const view = render(
      <ActivityRouteMap
        route={route}
        laps={laps}
        pack={pack}
        flyoverOpen={false}
        onFlyoverOpenChange={onFlyoverOpenChange}
        mapFactory={factory}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: m.map_flyover_open_label() }),
    );
    expect(onFlyoverOpenChange).toHaveBeenCalledWith(true);

    view.rerender(
      <ActivityRouteMap
        route={route}
        laps={laps}
        pack={pack}
        flyoverOpen
        onFlyoverOpenChange={onFlyoverOpenChange}
        mapFactory={factory}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: m.map_flyover_close_label() }),
    );
    expect(onFlyoverOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("keeps replay controls and recorded telemetry inside the full-screen player", () => {
    const { factory, handle } = mapFactory();
    render(
      <ActivityRouteMap
        route={route}
        laps={laps}
        pack={pack}
        terrainProfile={{
          activityId: "activity-1",
          sourceSessionId: "session-1",
          method: "CNIG MDT25 terrain sampling",
          methodVersion: "cnig-mdt25-terrarium-z12/v1",
          terrainSource: "CNIG MDT25",
          terrainSourceVersion: "snapshot",
          terrainEncoding: "terrarium",
          samples: [
            {
              elapsedSeconds: 0,
              latitude: 43,
              longitude: -7.5,
              recordedFitAltitudeM: null,
              terrainElevationM: 123.4,
              differenceM: null,
            },
          ],
          sampledPositionCount: 1,
          missingTerrainCount: 0,
        }}
        mapFactory={factory}
      />,
    );
    const onReplayChange = vi.mocked(factory).mock.calls[0]?.[6];
    act(() => onReplayChange?.("playing", 0.5));
    fireEvent.click(
      screen.getByRole("button", { name: m.map_flyover_open_label() }),
    );

    const player = within(
      screen.getByRole("dialog", { name: m.map_flyover_dialog_label() }),
    );
    expect(
      player.getByRole("button", { name: m.map_camera_follow_label() }),
    ).toBeVisible();
    expect(
      player.getByRole("button", { name: m.map_camera_recenter_label() }),
    ).toBeVisible();
    expect(
      player.getByRole("button", {
        name: m.map_replay_speed_value({ speed: 2 }),
      }),
    ).toBeVisible();
    fireEvent.input(
      player.getByRole("slider", { name: m.map_flyover_progress_label() }),
      {
        target: { value: "0.5" },
      },
    );
    expect(handle.seekReplayFraction).toHaveBeenCalledWith(0.5);
    expect(player.getByLabelText(m.map_flyover_elapsed())).toHaveTextContent(
      "0:01",
    );
    expect(player.getByLabelText(m.map_flyover_pace())).toHaveTextContent(
      "5:33 /km",
    );
    expect(
      player.getByLabelText(m.map_elevation_fit_altitude()),
    ).toHaveTextContent("—");
    expect(player.getByLabelText(m.map_elevation_terrain())).toHaveTextContent(
      "123.4 m",
    );
  });

  it("defaults to overview when reduced motion is requested", () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const { factory } = mapFactory();

    try {
      render(
        <ActivityRouteMap
          route={route}
          laps={laps}
          pack={pack}
          mapFactory={factory}
        />,
      );
      expect(
        screen.getByRole("button", { name: m.map_camera_overview_label() }),
      ).toHaveAttribute("aria-pressed", "true");
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("offers follow and overview replay cameras with an explicit re-center action", () => {
    const { factory, handle } = mapFactory();
    render(
      <ActivityRouteMap
        route={route}
        laps={laps}
        pack={pack}
        mapFactory={factory}
      />,
    );

    expect(
      screen.getByRole("button", { name: m.map_camera_follow_label() }),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(
      screen.getByRole("button", { name: m.map_camera_overview_label() }),
    );
    expect(handle.setReplayCameraMode).toHaveBeenCalledWith("overview");
    fireEvent.click(
      screen.getByRole("button", { name: m.map_camera_follow_label() }),
    );
    expect(handle.setReplayCameraMode).toHaveBeenCalledWith("follow");
    fireEvent.click(
      screen.getByRole("button", { name: m.map_camera_recenter_label() }),
    );
    expect(handle.recenterReplay).toHaveBeenCalledOnce();
  });

  it("updates lap range cursor and pace mode without remounting or resetting the camera", async () => {
    const { factory, handle } = mapFactory();
    const view = render(
      <ActivityRouteMap
        route={{ ...route, coverage: "covered", packBounds: pack.bounds }}
        laps={laps}
        pack={pack}
        selectedLapOrdinal={0}
        selectedRange={{ startElapsedSeconds: 0, endElapsedSeconds: 1 }}
        scrubElapsedSeconds={0}
        mapFactory={factory}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: m.map_color_pace_button() }),
    );
    await waitFor(() => {
      expect(handle.update).toHaveBeenLastCalledWith({
        colorMode: "pace",
        scrubElapsedSeconds: 0,
        selectedLapOrdinal: 0,
        selectedRange: { startElapsedSeconds: 0, endElapsedSeconds: 1 },
      });
    });
    expect(
      screen.getByRole("list", { name: m.map_legend_label() }),
    ).toBeVisible();

    view.rerender(
      <ActivityRouteMap
        route={{ ...route, coverage: "covered", packBounds: pack.bounds }}
        laps={laps}
        pack={pack}
        selectedLapOrdinal={undefined}
        selectedRange={undefined}
        scrubElapsedSeconds={1}
        mapFactory={factory}
      />,
    );
    expect(factory).toHaveBeenCalledOnce();
    expect(handle.update).toHaveBeenLastCalledWith({
      colorMode: "pace",
      scrubElapsedSeconds: 1,
      selectedLapOrdinal: undefined,
      selectedRange: undefined,
    });

    fireEvent.click(
      screen.getByRole("button", { name: m.map_fit_route_button() }),
    );
    expect(handle.fitRoute).toHaveBeenCalledOnce();
  });

  it("warns when some or all route positions are outside active pack coverage", () => {
    const partialFactory = mapFactory();
    const view = render(
      <ActivityRouteMap
        route={{ ...route, coverage: "partial", packBounds: pack.bounds }}
        laps={laps}
        pack={pack}
        mapFactory={partialFactory.factory}
      />,
    );
    expect(screen.getByText(m.map_coverage_partial())).toBeVisible();

    view.rerender(
      <ActivityRouteMap
        route={{ ...route, coverage: "outside", packBounds: pack.bounds }}
        laps={laps}
        pack={pack}
        mapFactory={partialFactory.factory}
      />,
    );
    expect(screen.getByText(m.map_coverage_outside())).toBeVisible();
  });
});
