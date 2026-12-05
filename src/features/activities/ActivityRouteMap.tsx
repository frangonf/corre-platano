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

import { routeReplayFrame, terrainSampleAtElapsed } from "./activity-route-map";
import { formatDuration } from "./format";
import { mountActivityRouteMap } from "./maplibre-activity-map";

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

export function ActivityRouteMap({
  route,
  laps,
  pack,
  terrainPack = null,
  terrainProfile = null,
  selectedLapOrdinal,
  selectedRange,
  scrubElapsedSeconds,
  mapFactory = mountActivityRouteMap,
  onReplayElapsedChange,
  flyoverOpen,
  onFlyoverOpenChange,
}: ActivityRouteMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<ActivityRouteMapHandle | undefined>(undefined);
  const routeRef = useRef(route);
  const lapsRef = useRef(laps);
  const packRef = useRef(pack);
  const terrainPackRef = useRef(terrainPack);
  const [status, setStatus] = useState("Opening offline route map…");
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
  const hasRoute = route.displayPositionCount > 0;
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
    if (!element || !hasRoute) return;
    setStatus("Opening offline route map…");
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
        setStatus(mountedPack ? "Offline map ready" : "Route-only map ready"),
      (message) => setStatus(`Map unavailable: ${message}`),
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
    hasRoute,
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

  if (!hasRoute) {
    return (
      <section className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
        <p className="text-xs font-semibold tracking-[0.14em] text-lime-200 uppercase">
          S6 offline route
        </p>
        <h2 className="mt-1 text-xl font-bold">Activity map</h2>
        <p className="mt-2 text-sm leading-6 text-stone-400">
          No recorded GPS route is available for this activity. No position is
          estimated from speed, time, or nearby samples.
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label="Activity map"
      className="-mx-6 rounded-2xl border border-white/10 bg-white/[0.035] p-3 sm:-mx-10 sm:rounded-3xl sm:p-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-[0.14em] text-lime-200 uppercase">
            S6 offline route
          </p>
          <h2 className="mt-1 text-xl font-bold">Activity map</h2>
          <p className="mt-1 text-sm leading-6 text-stone-400">
            {coverageMessage(route, pack)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            aria-label="Open full-screen flyover"
            onClick={() => setFullScreen(true)}
          >
            Flyover
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setReplayCameraMode("overview");
              mapRef.current?.setReplayCameraMode("overview");
              mapRef.current?.fitRoute();
            }}
          >
            Fit route to view
          </Button>
        </div>
      </header>

      <div
        role={fullScreen ? "dialog" : undefined}
        aria-label={fullScreen ? "Activity flyover" : undefined}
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
            aria-label="Recorded activity route map"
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
                  label="Flyover elapsed time"
                  value={formatDuration(flyoverElapsedSeconds)}
                />
                <FlyoverValue
                  label="Flyover recorded pace"
                  value={formatRecordedPace(flyoverPoint?.recordedSpeedMps)}
                />
                {terrainProfile ? (
                  <>
                    <FlyoverValue
                      label="Flyover FIT altitude"
                      value={formatElevation(
                        terrainSample?.recordedFitAltitudeM ?? null,
                      )}
                    />
                    <FlyoverValue
                      label="Flyover CNIG terrain"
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
                aria-label="Close full-screen flyover"
                onClick={() => setFullScreen(false)}
              >
                Close
              </Button>
              <div className="absolute right-24 bottom-4 left-3 z-10 flex flex-wrap items-center gap-2 rounded-2xl bg-stone-950/80 p-2 shadow-lg backdrop-blur">
                <input
                  className="h-6 w-full basis-full accent-yellow-300"
                  type="range"
                  min="0"
                  max="1"
                  step="0.001"
                  value={flyoverProgress}
                  aria-label="Flyover progress"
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
                    aria-label={`${mode === "follow" ? "Follow" : "Overview"} camera`}
                    aria-pressed={replayCameraMode === mode}
                    onClick={() => {
                      setReplayCameraMode(mode);
                      mapRef.current?.setReplayCameraMode(mode);
                    }}
                  >
                    {mode === "follow" ? "Follow" : "Overview"}
                  </Button>
                ))}
                <Button
                  className="h-9 px-3"
                  variant="outline"
                  aria-label="Re-center replay camera"
                  onClick={() => {
                    setReplayCameraMode("follow");
                    mapRef.current?.recenterReplay();
                  }}
                >
                  Re-center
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
                    {speed}×
                  </Button>
                ))}
              </div>
            </>
          ) : null}
          <Button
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
            aria-label="Map data attribution"
            className="ml-auto flex w-fit max-w-full flex-wrap justify-end gap-x-2 gap-y-0.5 px-2 py-1 text-right text-xs leading-tight text-stone-300"
          >
            {pack ? <span>© OpenStreetMap · ODbL</span> : null}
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
                  scne.es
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
          Use solid route color
        </Button>
        {hasRecordedPace ? (
          <Button
            variant={colorMode === "pace" ? "default" : "outline"}
            aria-pressed={colorMode === "pace"}
            onClick={() => setColorMode("pace")}
          >
            Color route by recorded pace
          </Button>
        ) : null}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-xs text-stone-400">Replay camera</span>
        {(["overview", "follow"] as const).map((mode) => (
          <Button
            key={mode}
            className="h-9 px-3"
            variant={replayCameraMode === mode ? "default" : "outline"}
            aria-label={`${mode === "follow" ? "Follow" : "Overview"} camera`}
            aria-pressed={replayCameraMode === mode}
            onClick={() => {
              setReplayCameraMode(mode);
              mapRef.current?.setReplayCameraMode(mode);
            }}
          >
            {mode === "follow" ? "Follow" : "Overview"}
          </Button>
        ))}
        <Button
          className="h-9 px-3"
          variant="outline"
          aria-label="Re-center replay camera"
          onClick={() => {
            setReplayCameraMode("follow");
            mapRef.current?.recenterReplay();
          }}
        >
          Re-center
        </Button>
      </div>

      <div className="mt-2 flex items-center gap-2" aria-label="Replay speed">
        <span className="text-xs text-stone-400">Replay speed</span>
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
            {speed}×
          </Button>
        ))}
      </div>

      {colorMode === "pace" ? <PaceLegend /> : null}

      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-stone-400">
        <span>{status}</span>
        <span>
          {route.displayPositionCount.toLocaleString()} recorded GPS positions
        </span>
        <span>
          {route.gaps.length} recorded route gap
          {route.gaps.length === 1 ? "" : "s"}
        </span>
        <span>{route.methodVersion}</span>
        {terrainPack ? <span>Offline 3D terrain ready</span> : null}
        {route.downsampled ? (
          <span>
            Display-only route: {route.displayPositionCount.toLocaleString()} of{" "}
            {route.sourcePositionCount.toLocaleString()} populated positions
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-xs text-stone-500">
        Markers identify the first and last recorded GPS positions; they may not
        be the exact session boundaries. Recorded FIT lap markers appear as you
        zoom in.
      </p>
      {terrainSample ? (
        <div
          className="mt-3 grid grid-cols-3 gap-2"
          aria-label="Recorded point elevation comparison"
        >
          <ElevationValue
            label="FIT altitude"
            value={terrainSample.recordedFitAltitudeM}
          />
          <ElevationValue
            label="CNIG terrain"
            value={terrainSample.terrainElevationM}
          />
          <ElevationValue
            label="FIT − terrain"
            value={terrainSample.differenceM}
            diagnostic
          />
        </div>
      ) : null}
      {terrainPack ? (
        <p className="mt-1 text-xs text-stone-500">
          Terrain elevation is independent from recorded FIT altitude.
          {terrainProfile
            ? ` ${terrainProfile.method} (${terrainProfile.methodVersion}).`
            : ""}
        </p>
      ) : null}
    </section>
  );
}

function FlyoverValue({ label, value }: { label: string; value: string }) {
  return (
    <div aria-label={label} className="min-w-16 px-2 py-1">
      <p className="text-[10px] tracking-wide text-stone-300 uppercase">
        {label.replace("Flyover ", "")}
      </p>
      <p className="text-sm font-bold text-white">{value}</p>
    </div>
  );
}

function formatRecordedPace(speedMps: number | null | undefined): string {
  if (speedMps === null || speedMps === undefined || speedMps <= 0) return "—";
  const secondsPerKilometre = Math.round(1_000 / speedMps);
  return `${Math.floor(secondsPerKilometre / 60)}:${String(
    secondsPerKilometre % 60,
  ).padStart(2, "0")} /km`;
}

function formatElevation(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(1)} m`;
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
      <p className="text-[0.65rem] tracking-wide text-stone-500 uppercase">
        {label}
      </p>
      <p className="mt-1 text-sm font-bold">
        {value === null ? "Unavailable" : `${value.toFixed(1)} m`}
      </p>
      {diagnostic ? (
        <p className="text-[0.65rem] text-stone-500">Diagnostic only</p>
      ) : null}
    </div>
  );
}

function replayControlLabel(status: RouteReplayStatus): string {
  if (status === "playing") return "Pause route replay";
  if (status === "complete") return "Replay route replay";
  if (status === "paused") return "Resume route replay";
  return "Play route replay";
}

function replayControlText(status: RouteReplayStatus): string {
  if (status === "playing") return "Pause";
  if (status === "complete") return "Replay";
  if (status === "paused") return "Resume";
  return "Play";
}

function coverageMessage(
  route: ActivityRoute,
  pack: MapPackManifest | null,
): string {
  if (!pack || route.coverage === "noPack") {
    return "Route only — no offline Galicia map is installed. Add the prepared pack in Settings for labels and geographic context.";
  }
  if (route.coverage === "partial") {
    return "Part of this route is outside the active Galicia pack; recorded geometry remains visible without basemap context there.";
  }
  if (route.coverage === "outside") {
    return "This route is outside the Galicia pack; recorded geometry remains available as a route-only fallback.";
  }
  return "The route, labels, and geographic context are loaded from local device storage.";
}

function PaceLegend() {
  return (
    <ul
      role="list"
      aria-label="Recorded pace colors"
      className="mt-3 grid grid-cols-2 gap-2 text-xs text-stone-300 sm:grid-cols-5"
    >
      {[
        ["#22c55e", "≤ 4:30 /km"],
        ["#a3e635", "4:31–5:30 /km"],
        ["#facc15", "5:31–6:30 /km"],
        ["#fb923c", "> 6:30 /km"],
        ["#78716c", "Pace unavailable"],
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
