import { formatDecimal, formattingLocale } from "@/lib/locale";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { ActivityLap } from "@/lib/activity-library";
import type {
  ActivityRoute,
  ActivityTerrainProfile,
  MapPackManifest,
  TerrainPackManifest,
} from "@/lib/maps";
import type { ChartTimeRange } from "@/lib/tauri-metrics";

import { m } from "@/paraglide/messages.js";

import { routeReplayFrame, terrainSampleAtElapsed } from "./activity-route-map";
import { formatDuration } from "./format";

export type RouteColorMode = "solid" | "pace";
export type RouteReplayCameraMode = "overview" | "follow";
export type RouteReplayStatus = "idle" | "playing" | "paused" | "complete";

export type ActivityRouteMapUpdate = {
  selectedLapOrdinal: number | undefined;
  selectedRange: ChartTimeRange | undefined;
  scrubElapsedSeconds: number | undefined;
  colorMode: RouteColorMode;
};

export type ActivityRouteMapHandle = {
  update: (update: ActivityRouteMapUpdate) => void;
  fitRoute: () => void;
  playReplay: () => void;
  pauseReplay: () => void;
  setReplaySpeed: (speed: number) => void;
  seekReplayFraction: (fraction: number) => void;
  setReplayCameraMode: (mode: RouteReplayCameraMode) => void;
  recenterReplay: () => void;
  setCinematicMode: (enabled: boolean) => void;
  resize: () => void;
  destroy: () => void;
};

export type ActivityRouteMapFactory = (
  element: HTMLElement,
  route: ActivityRoute,
  laps: ActivityLap[],
  pack: MapPackManifest | null,
  onReady: () => void,
  onError: (message: string) => void,
  onReplayChange: (
    status: RouteReplayStatus,
    elapsedSeconds: number | undefined,
  ) => void,
  terrainPack: TerrainPackManifest | null,
) => ActivityRouteMapHandle;

type ActivityRouteMapProps = {
  route: ActivityRoute;
  laps: ActivityLap[];
  pack: MapPackManifest | null;
  terrainPack?: TerrainPackManifest | null | undefined;
  terrainProfile?: ActivityTerrainProfile | null | undefined;
  selectedLapOrdinal?: number | undefined;
  selectedRange?: ChartTimeRange | undefined;
  scrubElapsedSeconds?: number | undefined;
  mapFactory?: ActivityRouteMapFactory | undefined;
  onReplayElapsedChange?: (elapsedSeconds: number | undefined) => void;
  flyoverOpen?: boolean | undefined;
  onFlyoverOpenChange?: ((open: boolean) => void) | undefined;
};

export function ActivityRouteMap(props: ActivityRouteMapProps) {
  const hasRoute = props.route.displayPositionCount > 0;
  const [renderer, setRenderer] = useState<ActivityRouteMapFactory | null>();
  const factory = props.mapFactory ?? renderer;
  useEffect(() => {
    if (!hasRoute || factory !== undefined) return;
    let active = true;
    void import("./maplibre-activity-map").then(
      ({ mountActivityRouteMap }) => {
        if (active) setRenderer(() => mountActivityRouteMap);
      },
      () => {
        if (active) setRenderer(null);
      },
    );
    return () => {
      active = false;
    };
  }, [hasRoute, factory]);

  if (!hasRoute) {
    return (
      <section className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
        <h2 className="text-xl font-bold">{m.map_activity_title()}</h2>
        <p className="mt-2 text-sm leading-6 text-stone-400">
          {m.map_empty_message()}
        </p>
      </section>
    );
  }

  if (!factory) {
    return (
      <p role="status">
        {factory === null ? m.map_status_unavailable() : m.map_status_opening()}
      </p>
    );
  }
  return <RouteWithMap {...props} mapFactory={factory} />;
}

function RouteWithMap({
  route,
  laps,
  pack,
  terrainPack = null,
  terrainProfile = null,
  selectedLapOrdinal,
  selectedRange,
  scrubElapsedSeconds,
  mapFactory,
  onReplayElapsedChange,
  flyoverOpen,
  onFlyoverOpenChange,
}: ActivityRouteMapProps & { mapFactory: ActivityRouteMapFactory }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<ActivityRouteMapHandle | undefined>(undefined);
  const routeRef = useRef(route);
  const lapsRef = useRef(laps);
  const packRef = useRef(pack);
  const terrainPackRef = useRef(terrainPack);
  const [status, setStatus] = useState(m.map_status_opening());
  const [mapErrorDetail, setMapErrorDetail] = useState<string>();
  const [colorMode, setColorMode] = useState<RouteColorMode>("solid");
  const [replayStatus, setReplayStatus] = useState<RouteReplayStatus>("idle");
  const [replayElapsedSeconds, setReplayElapsedSeconds] = useState<number>();
  const [replaySpeed, setReplaySpeed] = useState(1);
  const [replayCameraMode, setReplayCameraMode] =
    useState<RouteReplayCameraMode>(() =>
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "overview"
        : "follow",
    );
  const [internalFlyoverOpen, setInternalFlyoverOpen] = useState(false);
  const fullScreen = flyoverOpen ?? internalFlyoverOpen;
  const setFullScreen = useCallback(
    (open: boolean) => {
      if (onFlyoverOpenChange) onFlyoverOpenChange(open);
      else setInternalFlyoverOpen(open);
    },
    [onFlyoverOpenChange],
  );
  const replayCameraModeRef = useRef(replayCameraMode);
  const hasRecordedPace = route.segments.some((segment) =>
    segment.points.some((point) => point.recordedSpeedMps !== null),
  );

  useEffect(() => {
    replayCameraModeRef.current = replayCameraMode;
  }, [replayCameraMode]);

  useEffect(() => {
    routeRef.current = route;
    lapsRef.current = laps;
    packRef.current = pack;
    terrainPackRef.current = terrainPack;
  }, [laps, pack, route, terrainPack]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    setStatus(m.map_status_opening());
    const mountedRoute = routeRef.current;
    const mountedLaps = lapsRef.current;
    const mountedPack = packRef.current;
    const mountedTerrainPack = terrainPackRef.current;
    const map = mapFactory(
      element,
      mountedRoute,
      mountedLaps,
      mountedPack,
      () =>
        setStatus(
          mountedPack ? m.map_status_pack_ready() : m.map_status_route_only(),
        ),
      (message) => {
        setMapErrorDetail(message);
        setStatus(m.map_status_unavailable());
      },
      (nextStatus, elapsedSeconds) => {
        setReplayStatus(nextStatus);
        setReplayElapsedSeconds(elapsedSeconds);
        onReplayElapsedChange?.(elapsedSeconds);
      },
      mountedTerrainPack,
    );
    mapRef.current = map;
    map.setReplayCameraMode(replayCameraModeRef.current);
    return () => {
      map.destroy();
      mapRef.current = undefined;
    };
  }, [
    mapFactory,
    onReplayElapsedChange,
    pack?.sha256,
    terrainPack?.sha256,
    route.activityId,
    route.sourceSessionId,
  ]);

  useEffect(() => {
    if (!fullScreen) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFullScreen(false);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [fullScreen, setFullScreen]);

  useEffect(() => {
    mapRef.current?.setCinematicMode(fullScreen);
    mapRef.current?.resize();
    if (fullScreen && replayCameraMode === "follow") {
      mapRef.current?.recenterReplay();
    }
  }, [fullScreen, replayCameraMode]);

  useEffect(() => {
    mapRef.current?.update({
      selectedLapOrdinal,
      selectedRange,
      scrubElapsedSeconds,
      colorMode,
    });
  }, [colorMode, scrubElapsedSeconds, selectedLapOrdinal, selectedRange]);

  const comparisonElapsedSeconds = replayElapsedSeconds ?? scrubElapsedSeconds;
  const flyoverElapsedSeconds =
    replayElapsedSeconds ??
    scrubElapsedSeconds ??
    route.startPosition?.elapsedSeconds;
  const flyoverPoint =
    flyoverElapsedSeconds === undefined
      ? undefined
      : routeReplayFrame(route, flyoverElapsedSeconds).point;
  const routeStartElapsedSeconds = route.startPosition?.elapsedSeconds ?? 0;
  const routeEndElapsedSeconds =
    route.endPosition?.elapsedSeconds ?? routeStartElapsedSeconds;
  const flyoverProgress =
    flyoverElapsedSeconds === undefined ||
    routeEndElapsedSeconds <= routeStartElapsedSeconds
      ? 0
      : Math.min(
          1,
          Math.max(
            0,
            (flyoverElapsedSeconds - routeStartElapsedSeconds) /
              (routeEndElapsedSeconds - routeStartElapsedSeconds),
          ),
        );
  const terrainSample =
    terrainProfile && comparisonElapsedSeconds !== undefined
      ? terrainSampleAtElapsed(route, terrainProfile, comparisonElapsedSeconds)
      : undefined;

  return (
    <section
      aria-label={m.map_activity_title()}
      className="-mx-4 rounded-2xl border border-white/10 bg-white/[0.035] p-3 sm:-mx-10 sm:rounded-3xl sm:p-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{m.map_activity_title()}</h2>
          <p className="mt-1 text-sm leading-6 text-stone-400">
            {coverageMessage(route, pack)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            aria-label={m.map_flyover_open_label()}
            onClick={() => setFullScreen(true)}
          >
            {m.map_flyover_button()}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setReplayCameraMode("overview");
              mapRef.current?.setReplayCameraMode("overview");
              mapRef.current?.fitRoute();
            }}
          >
            {m.map_fit_route_button()}
          </Button>
        </div>
      </header>

      <div
        role={fullScreen ? "dialog" : undefined}
        aria-label={fullScreen ? m.map_flyover_dialog_label() : undefined}
        aria-modal={fullScreen ? true : undefined}
        className={
          fullScreen
            ? "fixed inset-0 z-[100] flex flex-col bg-stone-950 pb-[env(safe-area-inset-bottom)] pointer-coarse:pb-[max(1rem,env(safe-area-inset-bottom))]"
            : "mt-3"
        }
      >
        <div className={fullScreen ? "relative min-h-0 flex-1" : "relative"}>
          <div
            ref={containerRef}
            role="img"
            aria-label={m.map_route_label()}
            className={
              fullScreen
                ? "h-full w-full overflow-hidden bg-stone-900"
                : "h-[52vh] min-h-80 overflow-hidden rounded-2xl bg-stone-900"
            }
          />
          {fullScreen ? (
            <>
              <div className="absolute top-4 left-4 z-10 grid grid-cols-2 gap-2 rounded-2xl bg-stone-950/80 p-2 shadow-lg backdrop-blur sm:grid-cols-4">
                <FlyoverValue
                  id="flyover-elapsed"
                  label={m.map_flyover_elapsed()}
                  value={formatDuration(flyoverElapsedSeconds)}
                />
                <FlyoverValue
                  label={m.map_flyover_pace()}
                  value={formatRecordedPace(flyoverPoint?.recordedSpeedMps)}
                />
                {terrainProfile ? (
                  <>
                    <FlyoverValue
                      label={m.map_elevation_fit_altitude()}
                      value={formatElevation(
                        terrainSample?.recordedFitAltitudeM ?? null,
                      )}
                    />
                    <FlyoverValue
                      label={m.map_elevation_terrain()}
                      value={formatElevation(
                        terrainSample?.terrainElevationM ?? null,
                      )}
                    />
                  </>
                ) : null}
              </div>
              <Button
                className="absolute top-36 right-4 z-10 shadow-lg"
                variant="outline"
                aria-label={m.map_flyover_close_label()}
                onClick={() => setFullScreen(false)}
              >
                {m.map_flyover_close_button()}
              </Button>
              <div className="absolute right-24 bottom-4 left-3 z-10 flex flex-wrap items-center gap-2 rounded-2xl bg-stone-950/80 p-2 shadow-lg backdrop-blur">
                <input
                  className="h-6 w-full basis-full accent-yellow-300"
                  type="range"
                  min="0"
                  max="1"
                  step="0.001"
                  value={flyoverProgress}
                  aria-label={m.map_flyover_progress_label()}
                  onInput={(event) =>
                    mapRef.current?.seekReplayFraction(
                      Number(event.currentTarget.value),
                    )
                  }
                />
                {(["overview", "follow"] as const).map((mode) => (
                  <Button
                    key={mode}
                    className="h-9 px-3"
                    variant={replayCameraMode === mode ? "default" : "outline"}
                    aria-label={
                      mode === "follow"
                        ? m.map_camera_follow_label()
                        : m.map_camera_overview_label()
                    }
                    aria-pressed={replayCameraMode === mode}
                    onClick={() => {
                      setReplayCameraMode(mode);
                      mapRef.current?.setReplayCameraMode(mode);
                    }}
                  >
                    {mode === "follow"
                      ? m.map_camera_follow()
                      : m.map_camera_overview()}
                  </Button>
                ))}
                <Button
                  className="h-9 px-3"
                  variant="outline"
                  aria-label={m.map_camera_recenter_label()}
                  onClick={() => {
                    setReplayCameraMode("follow");
                    mapRef.current?.recenterReplay();
                  }}
                >
                  {m.map_camera_recenter()}
                </Button>
                {[0.5, 1, 2].map((speed) => (
                  <Button
                    key={speed}
                    className="h-9 px-3"
                    variant={replaySpeed === speed ? "default" : "outline"}
                    aria-pressed={replaySpeed === speed}
                    onClick={() => {
                      setReplaySpeed(speed);
                      mapRef.current?.setReplaySpeed(speed);
                    }}
                  >
                    {m.map_replay_speed_value({ speed })}
                  </Button>
                ))}
              </div>
            </>
          ) : null}
          <Button
            id="route-replay-play"
            className="absolute right-3 bottom-7 z-10 shadow-lg select-none"
            aria-label={replayControlLabel(replayStatus)}
            onClick={() => {
              if (replayStatus === "playing") mapRef.current?.pauseReplay();
              else mapRef.current?.playReplay();
            }}
          >
            {replayControlText(replayStatus)}
          </Button>
        </div>
        {pack || terrainPack ? (
          <div
            role="group"
            aria-label={m.map_attribution_label()}
            className="ml-auto flex w-fit max-w-full flex-wrap justify-end gap-x-2 gap-y-0.5 px-2 py-1 text-right text-xs leading-tight text-stone-300"
          >
            {pack ? <span>{m.map_attribution_osm()}</span> : null}
            {terrainPack ? (
              <span>
                {terrainPack.attribution
                  .replace("PNOA-LiDAR, ", "")
                  .replace(" scne.es", "")}{" "}
                <a
                  className="underline decoration-stone-400 underline-offset-2"
                  href="https://www.scne.es/"
                  target="_blank"
                  rel="noreferrer"
                >
                  {m.map_attribution_source_link()}
                </a>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant={colorMode === "solid" ? "default" : "outline"}
          aria-pressed={colorMode === "solid"}
          onClick={() => setColorMode("solid")}
        >
          {m.map_color_solid_button()}
        </Button>
        {hasRecordedPace ? (
          <Button
            variant={colorMode === "pace" ? "default" : "outline"}
            aria-pressed={colorMode === "pace"}
            onClick={() => setColorMode("pace")}
          >
            {m.map_color_pace_button()}
          </Button>
        ) : null}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-xs text-stone-400">
          {m.map_replay_camera_label()}
        </span>
        {(["overview", "follow"] as const).map((mode) => (
          <Button
            key={mode}
            className="h-9 px-3"
            variant={replayCameraMode === mode ? "default" : "outline"}
            aria-label={
              mode === "follow"
                ? m.map_camera_follow_label()
                : m.map_camera_overview_label()
            }
            aria-pressed={replayCameraMode === mode}
            onClick={() => {
              setReplayCameraMode(mode);
              mapRef.current?.setReplayCameraMode(mode);
            }}
          >
            {mode === "follow"
              ? m.map_camera_follow()
              : m.map_camera_overview()}
          </Button>
        ))}
        <Button
          className="h-9 px-3"
          variant="outline"
          aria-label={m.map_camera_recenter_label()}
          onClick={() => {
            setReplayCameraMode("follow");
            mapRef.current?.recenterReplay();
          }}
        >
          {m.map_camera_recenter()}
        </Button>
      </div>

      <div
        className="mt-2 flex items-center gap-2"
        aria-label={m.map_replay_speed_label()}
      >
        <span className="text-xs text-stone-400">
          {m.map_replay_speed_label()}
        </span>
        {[0.5, 1, 2].map((speed) => (
          <Button
            key={speed}
            className="h-9 px-3"
            variant={replaySpeed === speed ? "default" : "outline"}
            aria-pressed={replaySpeed === speed}
            onClick={() => {
              setReplaySpeed(speed);
              mapRef.current?.setReplaySpeed(speed);
            }}
          >
            {m.map_replay_speed_value({ speed })}
          </Button>
        ))}
      </div>

      {colorMode === "pace" ? <PaceLegend /> : null}

      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-stone-400">
        <span>{status}</span>
        <span>
          {m.map_position_count({ count: route.displayPositionCount })}
        </span>
        <span>{m.map_gap_count({ count: route.gaps.length })}</span>
        {terrainPack ? <span>{m.map_terrain_ready()}</span> : null}
        {route.downsampled ? (
          <span>
            {m.map_positions_display({
              display:
                route.displayPositionCount.toLocaleString(formattingLocale()),
              total:
                route.sourcePositionCount.toLocaleString(formattingLocale()),
            })}
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-xs text-stone-400">{m.map_markers_note()}</p>
      <details className="mt-2 text-xs text-stone-400">
        <summary className="cursor-pointer">
          {m.common_technical_details()}
        </summary>
        <div className="mt-2 space-y-1">
          <p>
            {m.map_technical_method({
              method: route.method,
              version: route.methodVersion,
            })}
          </p>
          {route.coverage === "partial" ? (
            <p>{m.map_technical_fallback_partial()}</p>
          ) : null}
          {route.coverage === "outside" ? (
            <p>{m.map_technical_fallback_outside()}</p>
          ) : null}
          {terrainProfile ? (
            <p>
              {m.map_terrain_technical_definition()}{" "}
              {m.map_technical_method({
                method: terrainProfile.method,
                version: terrainProfile.methodVersion,
              })}
            </p>
          ) : null}
          {mapErrorDetail ? (
            <pre className="whitespace-pre-wrap">{mapErrorDetail}</pre>
          ) : null}
        </div>
      </details>
      {terrainSample ? (
        <div
          className="mt-3 grid grid-cols-3 gap-2"
          aria-label={m.map_elevation_comparison_label()}
        >
          <ElevationValue
            label={m.map_elevation_fit_altitude()}
            value={terrainSample.recordedFitAltitudeM}
          />
          <ElevationValue
            label={m.map_elevation_terrain()}
            value={terrainSample.terrainElevationM}
          />
          <ElevationValue
            label={m.map_elevation_difference()}
            value={terrainSample.differenceM}
            diagnostic
          />
        </div>
      ) : null}
    </section>
  );
}

function FlyoverValue({
  label,
  value,
  id,
}: {
  label: string;
  value: string;
  id?: string | undefined;
}) {
  return (
    <div id={id} aria-label={label} className="min-w-16 px-2 py-1">
      <p className="text-[10px] tracking-wide text-stone-300">{label}</p>
      <p className="text-sm font-bold text-white">{value}</p>
    </div>
  );
}

function formatRecordedPace(speedMps: number | null | undefined): string {
  if (speedMps === null || speedMps === undefined || speedMps <= 0) return "—";
  const secondsPerKilometre = Math.round(1_000 / speedMps);
  return m.common_pace({
    value: `${Math.floor(secondsPerKilometre / 60)}:${String(
      secondsPerKilometre % 60,
    ).padStart(2, "0")}`,
  });
}

function formatElevation(value: number | null): string {
  return value === null
    ? "—"
    : m.common_metres({ value: formatDecimal(value, 1) });
}

function ElevationValue({
  label,
  value,
  diagnostic = false,
}: {
  label: string;
  value: number | null;
  diagnostic?: boolean;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-stone-950/40 p-2">
      <p className="text-[0.65rem] tracking-wide text-stone-400">{label}</p>
      <p className="mt-1 text-sm font-bold">
        {value === null
          ? m.map_value_unavailable()
          : m.common_metres({ value: formatDecimal(value, 1) })}
      </p>
      {diagnostic ? (
        <p className="text-[0.65rem] text-stone-400">
          {m.map_diagnostic_note()}
        </p>
      ) : null}
    </div>
  );
}

function replayControlLabel(status: RouteReplayStatus): string {
  if (status === "playing") return m.map_replay_control_label_playing();
  if (status === "complete") return m.map_replay_control_label_complete();
  if (status === "paused") return m.map_replay_control_label_paused();
  return m.map_replay_control_label_idle();
}

function replayControlText(status: RouteReplayStatus): string {
  if (status === "playing") return m.map_replay_control_text_playing();
  if (status === "complete") return m.map_replay_control_text_complete();
  if (status === "paused") return m.map_replay_control_text_paused();
  return m.map_replay_control_text_idle();
}

function coverageMessage(
  route: ActivityRoute,
  pack: MapPackManifest | null,
): string {
  if (!pack || route.coverage === "noPack") {
    return m.map_coverage_no_pack();
  }
  if (route.coverage === "partial") {
    return m.map_coverage_partial();
  }
  if (route.coverage === "outside") {
    return m.map_coverage_outside();
  }
  return m.map_coverage_full();
}

function PaceLegend() {
  return (
    <ul
      role="list"
      aria-label={m.map_legend_label()}
      className="mt-3 grid grid-cols-2 gap-2 text-xs text-stone-300 sm:grid-cols-5"
    >
      {[
        ["#22c55e", m.map_legend_pace_under_430()],
        ["#a3e635", m.map_legend_pace_431_530()],
        ["#facc15", m.map_legend_pace_531_630()],
        ["#fb923c", m.map_legend_pace_over_630()],
        ["#78716c", m.map_legend_pace_unavailable()],
      ].map(([color, label]) => (
        <li key={label} className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="h-2.5 w-5 rounded-full"
            style={{ backgroundColor: color }}
          />
          {label}
        </li>
      ))}
    </ul>
  );
}
