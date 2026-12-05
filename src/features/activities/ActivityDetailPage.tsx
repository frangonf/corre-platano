import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { ActivityLap, ActivityLibraryApi } from "@/lib/activity-library";
import type { MapsApi } from "@/lib/maps";

import type {
  ActivityChartFactory,
  ActivityMetricChartFactory,
  ActivitySegmentMetricsReport,
  ChartChannel,
  ChartTimeRange,
  MetricsApi,
  MetricResult,
} from "@/lib/tauri-metrics";
import { DEFAULT_CHART_MAX_POINTS } from "@/lib/tauri-metrics";

import { ActivityChart } from "./ActivityChart";
import {
  ActivityRouteMap,
  type ActivityRouteMapFactory,
} from "./ActivityRouteMap";
import { ActivityMetricCharts } from "./ActivityMetricCharts";
import { ActivityMetricsCard, ActivitySummary } from "./ActivityMetricsCard";
import { formatDistance, formatDuration, formatSport } from "./format";
import { activityDetailOptions, activityKeys } from "./queries";

export type ActivityDetailViewState = {
  channels: ChartChannel[];
  lapOrdinal?: number | undefined;
  selectedRange?: ChartTimeRange | undefined;
};

type ActivityDetailPageProps = {
  api: ActivityLibraryApi;
  activityId: string;
  view?: ActivityDetailViewState;
  onViewChange?: (change: Partial<ActivityDetailViewState>) => void;
  metricsApi?:
    | Pick<
        MetricsApi,
        "activityMetrics" | "activityChartData" | "activitySegmentMetrics"
      >
    | undefined;
  chartFactory?: ActivityChartFactory | undefined;
  metricChartFactory?: ActivityMetricChartFactory | undefined;
  mapsApi?: MapsApi | undefined;
  routeMapFactory?: ActivityRouteMapFactory | undefined;
  flyoverOpen?: boolean | undefined;
  onFlyoverOpenChange?: ((open: boolean) => void) | undefined;
};

export function ActivityDetailPage({
  api,
  activityId,
  metricsApi,
  chartFactory,
  metricChartFactory,
  mapsApi,
  routeMapFactory,
  view,
  onViewChange,
  flyoverOpen,
  onFlyoverOpenChange,
}: ActivityDetailPageProps) {
  const detail = useQuery({
    ...activityDetailOptions(api, activityId),
    networkMode: "always",
  });
  const [localSelectedLapOrdinal, setLocalSelectedLapOrdinal] =
    useState<number>();
  const selectedLapOrdinal = view ? view.lapOrdinal : localSelectedLapOrdinal;

  if (detail.isPending) {
    return <p role="status">Loading activity…</p>;
  }
  if (detail.isError || detail.data === null) {
    return (
      <section>
        <h2>Could not load activity</h2>
        <p role="alert">
          {detail.isError ? String(detail.error) : "Activity is unavailable."}
        </p>
      </section>
    );
  }
  const selected = detail.data;
  return (
    <section aria-label="Activity detail" className="space-y-6">
      <header>
        <p className="text-sm text-yellow-300">{selected.activity.localDate}</p>
        <h1 className="text-3xl font-black">
          {formatSport(selected.activity.sport)}
        </h1>
        <dl className="mt-4 grid max-w-xl grid-cols-2 gap-3">
          <SummaryFact
            label="Distance"
            value={formatDistance(selected.activity.distanceM)}
          />
          <SummaryFact
            label="Elapsed time"
            value={formatDuration(
              selected.activity.elapsedSeconds ??
                selected.activity.timerSeconds,
            )}
          />
          <SummaryFact
            label="Timer time"
            value={formatDuration(selected.activity.timerSeconds)}
          />
          <SummaryFact
            label="Start time"
            value={formatSourceStartTime(
              selected.activity.startTimeUtc,
              selected.source.localDateSource,
            )}
          />
          {selected.activity.movingSeconds != null ? (
            <SummaryFact
              label="Moving time"
              value={formatDuration(selected.activity.movingSeconds)}
            />
          ) : null}
        </dl>
      </header>
      {metricsApi ? (
        <ActivityAnalysis
          api={metricsApi}
          activityId={selected.activity.id}
          laps={selected.laps}
          chartFactory={chartFactory}
          metricChartFactory={metricChartFactory}
          mapsApi={mapsApi}
          routeMapFactory={routeMapFactory}
          selectedLapOrdinal={selectedLapOrdinal}
          selectedRange={view?.selectedRange}
          selectedChannels={view?.channels}
          onViewChange={onViewChange}
          flyoverOpen={flyoverOpen}
          onFlyoverOpenChange={onFlyoverOpenChange}
        />
      ) : null}
      <LapList
        laps={selected.laps}
        selectedLapOrdinal={selectedLapOrdinal}
        onSelectLap={(ordinal) => {
          const next = selectedLapOrdinal === ordinal ? undefined : ordinal;
          if (view) {
            onViewChange?.({ lapOrdinal: next });
          } else {
            setLocalSelectedLapOrdinal(next);
          }
        }}
      />
      <FitSourceDetails detail={selected} />
      <SourceSelector api={api} detail={selected} />
      <AnnotationEditor api={api} detail={selected} />
    </section>
  );
}

function formatSourceStartTime(
  timestampUtc: number,
  localDateSource: unknown,
): string {
  if (isRecord(localDateSource)) {
    const offset = localDateSource.offsetMinutes;
    if (localDateSource.kind === "fitOffset" && typeof offset === "number") {
      return new Date((timestampUtc + offset * 60) * 1_000)
        .toISOString()
        .slice(11, 16);
    }
    const timezone = localDateSource.timezone;
    if (
      localDateSource.kind === "libraryTimezone" &&
      typeof timezone === "string"
    ) {
      try {
        return new Intl.DateTimeFormat("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          timeZone: timezone,
        }).format(new Date(timestampUtc * 1_000));
      } catch {
        // Retained UTC fallback below for malformed legacy metadata.
      }
    }
  }
  return `${new Date(timestampUtc * 1_000).toISOString().slice(11, 16)} UTC`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function SummaryFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.035] p-3">
      <dt className="text-xs font-semibold tracking-wide text-stone-400 uppercase">
        {label}
      </dt>
      <dd className="mt-1 text-lg font-black">{value}</dd>
    </div>
  );
}

function FitSourceDetails({
  detail,
}: {
  detail: NonNullable<
    Awaited<ReturnType<ActivityLibraryApi["activityDetail"]>>
  >;
}) {
  const source = detail.source;
  const coverage = [
    ["Heart rate", detail.nonNullHeartRateCount],
    ["Speed", detail.nonNullSpeedCount],
    ["Cadence", detail.nonNullCadenceCount],
    ["Altitude", detail.nonNullAltitudeCount],
    ["Stride length", detail.nonNullStepLengthCount],
  ] as const;
  return (
    <section
      aria-label="FIT source details"
      className="rounded-3xl border border-white/10 bg-white/[0.035] p-5"
    >
      <h2 className="font-semibold">FIT source details</h2>
      <p className="mt-2 text-lg font-bold">
        {source.productName ?? source.manufacturer ?? "FIT source"}
      </p>
      <dl className="mt-3 grid min-w-0 gap-2 text-sm sm:grid-cols-2">
        {source.sourceName ? (
          <SourceProperty label="Original file">
            {source.sourceName}
          </SourceProperty>
        ) : null}
        {source.manufacturer ? (
          <SourceProperty label="Manufacturer">
            {source.manufacturer}
          </SourceProperty>
        ) : null}
        <SourceProperty label="Source size">
          {source.bytes.toLocaleString()} bytes
        </SourceProperty>
        <SourceProperty label="Parser">{source.parserVersion}</SourceProperty>
        <SourceProperty label="Source session">
          {source.sourceSessionId}
        </SourceProperty>
        <SourceProperty label="Original SHA-256">
          {source.sha256}
        </SourceProperty>
        <SourceProperty label="Local-time source">
          {formatLocalDateSource(source.localDateSource)}
        </SourceProperty>
      </dl>
      <h3 className="mt-4 text-sm font-semibold">Recorded channel coverage</h3>
      <ul className="mt-2 grid gap-1 text-xs text-stone-400 sm:grid-cols-2">
        {coverage.map(([label, count]) => (
          <li key={label}>
            {label} · {count.toLocaleString()} /{" "}
            {detail.sampleCount.toLocaleString()}
          </li>
        ))}
      </ul>
    </section>
  );
}

function SourceProperty({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-stone-500">{label}</dt>
      <dd className="break-all">{children}</dd>
    </div>
  );
}

function formatLocalDateSource(source: unknown): string {
  if (!isRecord(source)) return "Unavailable";
  if (source.kind === "fitOffset" && typeof source.offsetMinutes === "number") {
    const minutes = source.offsetMinutes;
    const sign = minutes >= 0 ? "+" : "−";
    const absolute = Math.abs(minutes);
    return `FIT offset ${sign}${String(Math.floor(absolute / 60)).padStart(2, "0")}:${String(absolute % 60).padStart(2, "0")}`;
  }
  if (
    source.kind === "libraryTimezone" &&
    typeof source.timezone === "string"
  ) {
    return `Library timezone ${source.timezone}`;
  }
  return "Unavailable";
}

function LapList({
  laps,
  selectedLapOrdinal,
  onSelectLap,
}: {
  laps: ActivityLap[];
  selectedLapOrdinal: number | undefined;
  onSelectLap: (ordinal: number) => void;
}) {
  return (
    <section aria-label="Recorded laps">
      <h2 className="text-lg font-bold">{laps.length} recorded laps</h2>
      <LapComparison laps={laps} />
      <ol className="mt-3 space-y-2">
        {laps.map((lap) => {
          const selected = selectedLapOrdinal === lap.ordinal;
          return (
            <li key={lap.ordinal}>
              <button
                type="button"
                aria-label={`${selected ? "Deselect" : "Select"} lap ${lap.ordinal + 1}`}
                aria-pressed={selected}
                onClick={() => onSelectLap(lap.ordinal)}
                className={`grid min-h-14 w-full grid-cols-2 gap-x-3 gap-y-1 rounded-2xl border px-4 py-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none sm:flex sm:items-center sm:justify-between ${
                  selected
                    ? "border-lime-300/60 bg-lime-300/10 text-lime-50"
                    : "border-white/10 hover:bg-white/5"
                }`}
              >
                <span className="font-medium">Lap {lap.ordinal + 1}</span>
                <span>{formatDistance(lap.distanceM)}</span>
                <span>{formatDuration(lap.timerSeconds)}</span>
                <span>{formatLapSources(lap)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function LapComparison({ laps }: { laps: ActivityLap[] }) {
  const maximumDistance = Math.max(...laps.map((lap) => lap.distanceM ?? 0), 0);
  const comparable = laps.flatMap((lap) => {
    const speed = lap.avgSpeedMps;
    const distance = lap.distanceM;
    if (
      speed == null ||
      !Number.isFinite(speed) ||
      speed <= 0 ||
      distance == null ||
      distance < maximumDistance * 0.9
    ) {
      return [];
    }
    return [{ lap, speed, paceSeconds: 1_000 / speed }];
  });
  if (comparable.length < 2) return null;
  const maximumSpeed = Math.max(...comparable.map((item) => item.speed));
  const hasPartialLap = laps.some(
    (lap) =>
      lap.distanceM != null &&
      maximumDistance > 0 &&
      lap.distanceM < maximumDistance * 0.9,
  );

  return (
    <div className="mt-3 rounded-3xl border border-white/10 bg-white/[0.035] p-4">
      <h3 className="text-sm font-semibold">Lap pace comparison</h3>
      <div
        role="img"
        aria-label="Recorded lap pace comparison"
        className="mt-3 space-y-2"
      >
        {comparable.map(({ lap, speed, paceSeconds }) => (
          <div key={lap.ordinal}>
            <p className="text-xs text-stone-300">
              Lap {lap.ordinal + 1} · {formatCompactPace(paceSeconds)}
              {lap.avgHeartRateBpm != null
                ? ` · ${lap.avgHeartRateBpm} bpm`
                : ""}
            </p>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/5">
              <span
                className="block h-full rounded-full bg-lime-300"
                style={{ width: `${(speed / maximumSpeed) * 100}%` }}
              />
            </div>
          </div>
        ))}
      </div>
      {hasPartialLap ? (
        <p className="mt-3 text-xs text-stone-500">
          Short partial laps remain listed below and are not treated as full-lap
          comparisons.
        </p>
      ) : null}
    </div>
  );
}

function formatCompactPace(secondsPerKm: number): string {
  const rounded = Math.round(secondsPerKm);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}/km`;
}

function formatLapSources(lap: ActivityLap): string {
  const values = [];
  if (lap.avgSpeedMps != null && Number.isFinite(lap.avgSpeedMps)) {
    values.push(`${lap.avgSpeedMps.toFixed(2)} m/s`);
  }
  if (lap.avgHeartRateBpm != null && Number.isFinite(lap.avgHeartRateBpm)) {
    values.push(`${lap.avgHeartRateBpm} bpm`);
  }
  return values.length > 0 ? values.join(" · ") : "Unavailable";
}

function ActivityAnalysis({
  api,
  activityId,
  laps,
  chartFactory,
  metricChartFactory,
  mapsApi,
  routeMapFactory,
  selectedLapOrdinal,
  selectedRange,
  selectedChannels,
  onViewChange,
  flyoverOpen,
  onFlyoverOpenChange,
}: {
  api: Pick<
    MetricsApi,
    "activityMetrics" | "activityChartData" | "activitySegmentMetrics"
  >;
  activityId: string;
  laps: ActivityLap[];
  chartFactory?: ActivityChartFactory | undefined;
  metricChartFactory?: ActivityMetricChartFactory | undefined;
  mapsApi: MapsApi | undefined;
  routeMapFactory: ActivityRouteMapFactory | undefined;
  selectedLapOrdinal: number | undefined;
  selectedRange: ChartTimeRange | undefined;
  selectedChannels: ChartChannel[] | undefined;
  onViewChange:
    ((change: Partial<ActivityDetailViewState>) => void) | undefined;
  flyoverOpen: boolean | undefined;
  onFlyoverOpenChange: ((open: boolean) => void) | undefined;
}) {
  const chart = useQuery({
    queryKey: ["activity-chart", activityId],
    queryFn: () => api.activityChartData(activityId, DEFAULT_CHART_MAX_POINTS),
    networkMode: "always",
  });
  const metrics = useQuery({
    queryKey: ["activity-metrics", activityId],
    queryFn: () => api.activityMetrics(activityId),
    networkMode: "always",
  });
  const route = useQuery({
    queryKey: ["activity-route", activityId],
    queryFn: () => mapsApi?.activityRoute(activityId) ?? Promise.resolve(null),
    enabled: mapsApi !== undefined,
    networkMode: "always",
  });
  const terrainProfile = useQuery({
    queryKey: ["activity-terrain-profile", activityId],
    queryFn: () =>
      mapsApi?.activityTerrainProfile(activityId) ?? Promise.resolve(null),
    enabled: mapsApi !== undefined,
    networkMode: "always",
  });
  const pack = useQuery({
    queryKey: ["map-pack"],
    queryFn: () =>
      mapsApi?.packStatus() ??
      Promise.resolve({ pack: null, terrainPack: null }),
    enabled: mapsApi !== undefined,
    networkMode: "always",
  });
  const [scrubElapsedSeconds, setScrubElapsedSeconds] = useState<number>();
  const [replayElapsedSeconds, setReplayElapsedSeconds] = useState<number>();
  const [localSegmentRange, setLocalSegmentRange] = useState<ChartTimeRange>();
  const segmentRange = onViewChange ? selectedRange : localSegmentRange;
  const [analyzedSegment, setAnalyzedSegment] = useState<{
    activityId: string;
    range: ChartTimeRange;
  }>();
  const selectedRangeStart = segmentRange?.startElapsedSeconds;
  const selectedRangeEnd = segmentRange?.endElapsedSeconds;
  const analyzedSegmentRange =
    analyzedSegment?.activityId === activityId &&
    analyzedSegment.range.startElapsedSeconds === selectedRangeStart &&
    analyzedSegment.range.endElapsedSeconds === selectedRangeEnd
      ? analyzedSegment.range
      : undefined;
  const updateSegmentRange = useCallback(
    (range: ChartTimeRange | undefined) => {
      setAnalyzedSegment(undefined);
      if (onViewChange) {
        onViewChange({ selectedRange: range });
      } else {
        setLocalSegmentRange(range);
      }
    },
    [onViewChange],
  );
  const analyzeSegment = useCallback(
    (range: ChartTimeRange) => {
      setAnalyzedSegment({ activityId, range });
    },
    [activityId],
  );
  const segment = useQuery({
    queryKey: [
      "activity-segment-metrics",
      activityId,
      analyzedSegmentRange?.startElapsedSeconds,
      analyzedSegmentRange?.endElapsedSeconds,
    ],
    queryFn: () =>
      api.activitySegmentMetrics(
        activityId,
        analyzedSegmentRange as ChartTimeRange,
      ),
    enabled: analyzedSegmentRange !== undefined,
    networkMode: "always",
  });
  const selectedLap = chart.data?.laps.find(
    (lap) => lap.ordinal === selectedLapOrdinal,
  );
  const highlightedRange =
    selectedLap?.startElapsedSeconds !== null &&
    selectedLap?.startElapsedSeconds !== undefined &&
    selectedLap.endElapsedSeconds !== null &&
    selectedLap.endElapsedSeconds !== undefined
      ? {
          startElapsedSeconds: selectedLap.startElapsedSeconds,
          endElapsedSeconds: selectedLap.endElapsedSeconds,
        }
      : undefined;

  return (
    <>
      {metrics.data ? (
        <ActivitySummary result={metrics.data.averagePace} />
      ) : null}
      {mapsApi ? (
        route.isPending || pack.isPending ? (
          <p role="status" className="text-sm text-stone-400">
            Loading activity map…
          </p>
        ) : route.isError || pack.isError ? (
          <p role="alert" className="text-sm text-amber-200">
            Activity map is unavailable: {String(route.error ?? pack.error)}
          </p>
        ) : route.data ? (
          <ActivityRouteMap
            route={route.data}
            laps={laps}
            pack={pack.data?.pack ?? null}
            terrainPack={pack.data?.terrainPack ?? null}
            terrainProfile={terrainProfile.data ?? null}
            selectedLapOrdinal={selectedLapOrdinal}
            selectedRange={segmentRange}
            scrubElapsedSeconds={scrubElapsedSeconds}
            mapFactory={routeMapFactory}
            onReplayElapsedChange={setReplayElapsedSeconds}
            flyoverOpen={flyoverOpen}
            onFlyoverOpenChange={onFlyoverOpenChange}
          />
        ) : (
          <p className="text-sm text-stone-400">
            No recorded route is available for this activity.
          </p>
        )
      ) : null}
      {chart.isPending ? (
        <p role="status" className="text-sm text-stone-400">
          Loading activity chart…
        </p>
      ) : chart.isError || chart.data === null ? (
        <p className="text-sm text-stone-400">
          Chart data is unavailable for this activity.
        </p>
      ) : (
        <ActivityChart
          data={chart.data}
          chartFactory={chartFactory}
          highlightedRange={highlightedRange}
          selectedRange={segmentRange}
          selectionControlled={onViewChange !== undefined}
          selectedChannels={selectedChannels}
          onChannelsChange={(channels) => onViewChange?.({ channels })}
          onScrubChange={setScrubElapsedSeconds}
          cursorElapsedSeconds={replayElapsedSeconds}
          onSelectionChange={updateSegmentRange}
          onAnalyzeSegment={analyzeSegment}
          analyzingSegment={
            analyzedSegmentRange !== undefined && segment.isFetching
          }
        />
      )}
      {analyzedSegmentRange ? <SegmentAnalysis query={segment} /> : null}
      <ActivityMetricsCard api={api} activityId={activityId} />
      {chart.data ? (
        <ActivityMetricCharts
          data={chart.data}
          chartFactory={metricChartFactory}
        />
      ) : null}
    </>
  );
}

function SegmentAnalysis({
  query,
}: {
  query: ReturnType<typeof useQuery<ActivitySegmentMetricsReport | null>>;
}) {
  if (query.isPending) {
    return (
      <p role="status" className="text-sm text-stone-400">
        Analyzing the selected segment…
      </p>
    );
  }
  if (query.isError) {
    return (
      <p role="alert" className="text-sm text-amber-200">
        Could not analyze the selected segment: {String(query.error)}
      </p>
    );
  }
  if (query.data === null) {
    return (
      <p className="text-sm text-stone-400">
        The selected segment is unavailable for this activity.
      </p>
    );
  }
  const report = query.data;
  return (
    <section
      aria-label="Selected segment metrics"
      className="rounded-3xl border border-yellow-300/20 bg-yellow-300/5 p-5"
    >
      <h2 className="text-lg font-bold">Selected segment metrics</h2>
      <p className="mt-1 text-sm text-stone-400">
        {formatDuration(report.endElapsedSeconds - report.startElapsedSeconds)}
        {" · "}calculated from the original samples
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <SegmentMetric result={report.efficiencyFactor} />
        <SegmentMetric result={report.hrDecoupling} />
      </div>
    </section>
  );
}

function SegmentMetric({ result }: { result: MetricResult }) {
  return (
    <article className="rounded-2xl border border-white/10 bg-stone-950/30 p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{result.label}</h3>
        <p className="text-lg font-black">
          {result.value === null
            ? "Unavailable"
            : result.unit === "%"
              ? `${result.value.toFixed(1)}%`
              : `${result.value.toFixed(2)} ${result.unit}`}
        </p>
      </div>
      <p className="mt-1 text-xs text-stone-500">
        {result.provenance.method} v{result.provenance.methodVersion}
      </p>
      {result.coverage ? (
        <p className="mt-1 text-xs text-stone-400">
          {(
            (result.coverage.coveredSeconds /
              Math.max(result.coverage.totalSeconds, 1)) *
            100
          ).toFixed(1)}
          % common coverage
        </p>
      ) : null}
      {result.unavailableReason ? (
        <p className="mt-2 text-xs leading-5 text-stone-500">
          {result.unavailableReason}
        </p>
      ) : null}
    </article>
  );
}

function SourceSelector({
  api,
  detail,
}: {
  api: ActivityLibraryApi;
  detail: NonNullable<
    Awaited<ReturnType<ActivityLibraryApi["activityDetail"]>>
  >;
}) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (sourceSessionId: string) =>
      api.selectActivitySource({
        activityId: detail.activity.id,
        expectedRowRevision: detail.activity.rowRevision,
        sourceSessionId,
      }),
    networkMode: "always",
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: activityKeys.list }),
        queryClient.invalidateQueries({
          queryKey: activityKeys.detail(detail.activity.id),
        }),
        queryClient.invalidateQueries({
          queryKey: ["activity-metrics", detail.activity.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ["activity-chart", detail.activity.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ["activity-route", detail.activity.id],
        }),
        queryClient.invalidateQueries({ queryKey: ["daily-series"] }),
      ]);
    },
  });

  if (detail.availableSources.length < 2) {
    return null;
  }
  return (
    <section className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
      <label className="block font-semibold" htmlFor="activity-data-source">
        Activity data source
      </label>
      <p className="mt-1 text-sm text-stone-400">
        Select one complete source. Measurements are never blended.
      </p>
      <select
        id="activity-data-source"
        className="mt-3 h-11 w-full rounded-xl border border-white/15 bg-stone-950 px-3"
        disabled={mutation.isPending}
        value={detail.source.sourceSessionId}
        onChange={(event) => mutation.mutate(event.target.value)}
      >
        {detail.availableSources.map((source) => (
          <option key={source.sourceSessionId} value={source.sourceSessionId}>
            {source.sourceName ?? source.sha256.slice(0, 12)}
          </option>
        ))}
      </select>
      {mutation.isError ? <p role="alert">Could not switch source.</p> : null}
    </section>
  );
}

function AnnotationEditor({
  api,
  detail,
}: {
  api: ActivityLibraryApi;
  detail: NonNullable<
    Awaited<ReturnType<ActivityLibraryApi["activityDetail"]>>
  >;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState(detail.activity.note ?? "");
  const [sessionRpe, setSessionRpe] = useState(
    detail.activity.sessionRpe?.toString() ?? "",
  );
  const mutation = useMutation({
    mutationFn: () =>
      api.updateAnnotations({
        activityId: detail.activity.id,
        expectedRowRevision: detail.activity.rowRevision,
        note: note.trim() === "" ? undefined : note,
        sessionRpe: sessionRpe === "" ? undefined : Number(sessionRpe),
      }),
    networkMode: "always",
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: activityKeys.list }),
        queryClient.invalidateQueries({
          queryKey: activityKeys.detail(detail.activity.id),
        }),
        queryClient.invalidateQueries({
          queryKey: ["activity-metrics", detail.activity.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ["activity-chart", detail.activity.id],
        }),
        queryClient.invalidateQueries({ queryKey: ["daily-series"] }),
      ]);
    },
  });

  return (
    <section className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
      <h2 className="font-semibold">Your activity notes</h2>
      <label className="mt-4 block text-sm font-medium" htmlFor="session-notes">
        Session notes
      </label>
      <textarea
        id="session-notes"
        className="mt-2 min-h-28 w-full rounded-xl border border-white/15 bg-stone-950 p-3"
        maxLength={10_000}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <label className="mt-4 block text-sm font-medium" htmlFor="session-rpe">
        Session RPE (CR-10)
      </label>
      <select
        id="session-rpe"
        className="mt-2 h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
        value={sessionRpe}
        onChange={(event) => setSessionRpe(event.target.value)}
      >
        <option value="">Not recorded</option>
        {Array.from({ length: 11 }, (_, value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
      <div className="mt-4 flex items-center gap-3">
        <Button disabled={mutation.isPending} onClick={() => mutation.mutate()}>
          {mutation.isPending ? "Saving…" : "Save activity notes"}
        </Button>
        {mutation.isSuccess ? <p role="status">Saved</p> : null}
        {mutation.isError ? (
          <p role="alert">Could not save: {String(mutation.error)}</p>
        ) : null}
      </div>
    </section>
  );
}
