import { formatDecimal, formattingLocale } from "@/lib/locale";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useState,
  useEffect,
  useRef,
  type ReactNode,
} from "react";

import type { PlannerApi } from "@/lib/planner";
import { WorkoutMatch } from "./WorkoutMatch";
import { SessionEffort } from "./SessionEffort";
import { ShareCard } from "./ShareCard";
import { Insights } from "@/features/tracking/Insights";
import { WeekReview } from "@/features/today/WeekReview";
import { Button } from "@/components/ui/button";
import { formatLocalDateWithYear } from "@/lib/date";
import type { ActivityLap, ActivityLibraryApi } from "@/lib/activity-library";
import type { MapsApi } from "@/lib/maps";
import { m } from "@/paraglide/messages.js";

import type {
  ActivityChartFactory,
  ActivityMetricChartFactory,
  ActivitySegmentMetricsReport,
  ChartChannel,
  ChartTimeRange,
  MetricsApi,
  MetricResult,
} from "@/lib/tauri-metrics";
import {
  DEFAULT_CHART_MAX_POINTS,
  metricLabel,
  metricReason,
} from "@/lib/tauri-metrics";

import { ActivityChart } from "./ActivityChart";
import {
  ActivityRouteMap,
  type ActivityRouteMapFactory,
} from "./ActivityRouteMap";
import { ActivityMetricCharts } from "./ActivityMetricCharts";
import { ActivityMetricsCard, ActivitySummary } from "./ActivityMetricsCard";
import {
  formatDistance,
  formatDuration,
  formatSport,
  metricUnit,
} from "./format";
import { activityDetailOptions, activityKeys } from "./queries";

export type ActivityDetailViewState = {
  channels: ChartChannel[];
  lapOrdinal?: number | undefined;
  selectedRange?: ChartTimeRange | undefined;
};

type ActivityDetailPageProps = {
  planner?: PlannerApi;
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

function focusDetail(section: string) {
  const target = document.getElementById("detail-" + section);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView?.({ block: "start" });
}

export function ActivityDetailPage({
  api,
  planner,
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
  const [localView, setLocalView] = useState<
    Partial<ActivityDetailViewState> & { activityId: string }
  >();
  const currentView =
    view ?? (localView?.activityId === activityId ? localView : undefined);
  const selectedLapOrdinal = currentView?.lapOrdinal;
  const updateView = useCallback(
    (change: Partial<ActivityDetailViewState>) => {
      if (onViewChange) {
        onViewChange(change);
      } else {
        setLocalView((previous) => ({
          ...(previous?.activityId === activityId ? previous : undefined),
          activityId,
          ...change,
        }));
      }
    },
    [activityId, onViewChange],
  );

  if (detail.isPending) {
    return <p role="status">{m.activities_detail_loading()}</p>;
  }
  if (detail.isError || detail.data === null) {
    return (
      <section>
        <h2>{m.activities_detail_load_error()}</h2>
        {detail.isError ? (
          <>
            <p role="alert">{m.common_error_generic()}</p>
            <details>
              <summary>{m.common_technical_details()}</summary>
              <pre>{String(detail.error)}</pre>
            </details>
          </>
        ) : (
          <p role="alert">{m.activities_detail_unavailable()}</p>
        )}
      </section>
    );
  }
  const selected = detail.data;
  return (
    <section aria-label={m.activities_detail_label()} className="space-y-6">
      <header id="detail-summary" tabIndex={-1} className="scroll-mt-20">
        <p className="text-sm text-yellow-300">
          {formatLocalDateWithYear(selected.activity.localDate)}
        </p>
        <h1 className="page-title">{formatSport(selected.activity.sport)}</h1>
        {selected.source.parserVersion.startsWith("phone-recording/") && (
          <p className="mt-2 text-sm text-amber-200">
            {m.activities_phone_note()}
          </p>
        )}
        <dl className="panel mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <SummaryFact
            label={m.activities_summary_distance()}
            value={formatDistance(selected.activity.distanceM)}
          />
          <SummaryFact
            label={m.activities_summary_elapsed_time()}
            value={formatDuration(
              selected.activity.elapsedSeconds ??
                selected.activity.timerSeconds,
            )}
          />
          <SummaryFact
            label={m.activities_summary_timer_time()}
            value={formatDuration(selected.activity.timerSeconds)}
          />
          <SummaryFact
            label={m.activities_summary_start_time()}
            value={formatSourceStartTime(
              selected.activity.startTimeUtc,
              selected.source.localDateSource,
            )}
          />
          {selected.activity.movingSeconds != null ? (
            <SummaryFact
              label={m.activities_summary_moving_time()}
              value={formatDuration(selected.activity.movingSeconds)}
            />
          ) : null}
        </dl>
      </header>
      <nav
        aria-label={m.ux_jump()}
        className="border-divider sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto border-y bg-stone-950/95 px-1 py-1 backdrop-blur"
      >
        {[
          ["summary", m.ux_overview()],
          ...(metricsApi && mapsApi ? [["map", m.map_control_title()]] : []),
          ...(metricsApi ? [["charts", m.ux_charts()]] : []),
          ["laps", m.ux_laps()],
          ["notes", m.ux_notes()],
          ...(metricsApi ? [["metrics", m.activities_metrics_title()]] : []),
          ["source", m.ux_source()],
        ].map(([section, label]) => (
          <button
            type="button"
            className="min-h-11 shrink-0 rounded-xl px-3 text-sm font-semibold text-stone-200 hover:bg-white/10 focus-visible:outline-offset-[-2px]"
            key={section}
            onClick={() => focusDetail(section!)}
          >
            {label}
          </button>
        ))}
      </nav>
      <div
        id="detail-notes"
        tabIndex={-1}
        className="panel scroll-mt-20"
        key={activityId}
      >
        {planner && selected.activity.duplicateStatus === "clear" && (
          <WorkoutMatch
            planner={planner}
            activity={selected.activity}
            onSelectInterval={
              metricsApi
                ? (interval) => {
                    updateView({
                      lapOrdinal: undefined,
                      selectedRange: {
                        startElapsedSeconds: interval.startSeconds,
                        endElapsedSeconds: interval.endSeconds,
                      },
                    });
                    focusDetail("charts");
                  }
                : undefined
            }
          />
        )}
        <AnnotationEditor api={api} detail={selected} />
      </div>
      {metricsApi ? (
        <ActivityAnalysis
          key={activityId}
          api={metricsApi}
          activityId={selected.activity.id}
          laps={selected.laps}
          chartFactory={chartFactory}
          metricChartFactory={metricChartFactory}
          mapsApi={mapsApi}
          routeMapFactory={routeMapFactory}
          selectedLapOrdinal={selectedLapOrdinal}
          selectedRange={currentView?.selectedRange}
          selectedChannels={currentView?.channels}
          onViewChange={updateView}
          flyoverOpen={flyoverOpen}
          onFlyoverOpenChange={onFlyoverOpenChange}
        />
      ) : null}
      <div id="detail-laps" tabIndex={-1} className="scroll-mt-20">
        <LapList
          laps={selected.laps}
          selectedLapOrdinal={selectedLapOrdinal}
          onSelectLap={(ordinal) => {
            const next = selectedLapOrdinal === ordinal ? undefined : ordinal;
            updateView({ lapOrdinal: next, selectedRange: undefined });
          }}
        />
      </div>
      <details className="mt-4">
        <summary className="text-brand font-semibold">
          {m.rd_workout_week()}
        </summary>
        <WeekReview day={selected.activity.localDate} />
      </details>
      <Insights
        day={selected.activity.localDate}
        activity={selected.activity}
      />
      <ShareCard
        key={selected.activity.id}
        sport={selected.activity.sport}
        metres={selected.activity.distanceM}
        seconds={selected.activity.timerSeconds}
      />
      <div id="detail-source" tabIndex={-1} className="scroll-mt-20 space-y-3">
        <FitSourceDetails detail={selected} />
        <SourceSelector api={api} detail={selected} />
      </div>
    </section>
  );
}

function formatSourceStartTime(
  timestampUtc: number,
  localDateSource: unknown,
): string {
  if (isRecord(localDateSource)) {
    const offset =
      localDateSource.offsetMinutes ?? localDateSource.offset_minutes;
    if (
      (localDateSource.kind === "fitOffset" ||
        localDateSource.kind === "phoneOffset") &&
      typeof offset === "number"
    ) {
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
        return new Intl.DateTimeFormat(formattingLocale(), {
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
  return m.activities_start_time_utc({
    value: `${new Date(timestampUtc * 1_000).toISOString().slice(11, 16)}`,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function SummaryFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold text-stone-400">{label}</dt>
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
  const title = source.parserVersion.startsWith("phone-recording/")
    ? m.activities_phone_source()
    : m.activities_source_title();
  const coverage = [
    [m.activities_channel_heart_rate(), detail.nonNullHeartRateCount],
    [m.activities_channel_speed(), detail.nonNullSpeedCount],
    [m.activities_channel_cadence(), detail.nonNullCadenceCount],
    [m.activities_channel_altitude(), detail.nonNullAltitudeCount],
    [m.activities_channel_stride_length(), detail.nonNullStepLengthCount],
  ] as const;
  return (
    <section
      aria-label={title}
      className="rounded-3xl border border-white/10 bg-white/[0.035] p-5"
    >
      <h2 className="font-semibold">{title}</h2>
      <p className="mt-2 text-lg font-bold">
        {source.productName ??
          source.manufacturer ??
          m.activities_source_name_fallback()}
      </p>
      <dl className="mt-3 grid min-w-0 gap-2 text-sm sm:grid-cols-2">
        {source.sourceName ? (
          <SourceProperty label={m.activities_source_file_label()}>
            {source.sourceName}
          </SourceProperty>
        ) : null}
        {source.manufacturer ? (
          <SourceProperty label={m.activities_source_manufacturer_label()}>
            {source.manufacturer}
          </SourceProperty>
        ) : null}
      </dl>
      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-semibold">
          {m.common_technical_details()}
        </summary>
        <dl className="mt-3 grid min-w-0 gap-2 text-sm sm:grid-cols-2">
          <SourceProperty label={m.activities_source_size_label()}>
            {m.activities_source_size_value({
              value: source.bytes.toLocaleString(formattingLocale()),
            })}
          </SourceProperty>
          <SourceProperty label={m.activities_source_parser_label()}>
            {source.parserVersion}
          </SourceProperty>
          <SourceProperty label={m.activities_source_session_label()}>
            {source.sourceSessionId}
          </SourceProperty>
          <SourceProperty label={m.activities_source_hash_label()}>
            {source.sha256}
          </SourceProperty>
          <SourceProperty label={m.activities_source_local_time_label()}>
            {formatLocalDateSource(source.localDateSource)}
          </SourceProperty>
        </dl>
        <h3 className="mt-4 text-sm font-semibold">
          {m.activities_coverage_title()}
        </h3>
        <ul className="mt-2 grid gap-1 text-xs text-stone-400 sm:grid-cols-2">
          {coverage.map(([label, count]) => (
            <li key={label}>
              {m.activities_coverage_row({
                label,
                count: count.toLocaleString(formattingLocale()),
                total: detail.sampleCount.toLocaleString(formattingLocale()),
              })}
            </li>
          ))}
        </ul>
      </details>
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
      <dt className="text-stone-400">{label}</dt>
      <dd className="break-all">{children}</dd>
    </div>
  );
}

function formatLocalDateSource(source: unknown): string {
  if (!isRecord(source)) return m.activities_value_unavailable();
  const minutes = source.offsetMinutes ?? source.offset_minutes;
  if (
    (source.kind === "fitOffset" || source.kind === "phoneOffset") &&
    typeof minutes === "number"
  ) {
    const sign = minutes >= 0 ? "+" : "−";
    const absolute = Math.abs(minutes);
    const format =
      source.kind === "phoneOffset"
        ? m.activities_phone_offset
        : m.activities_local_time_fit_offset;
    return format({
      value: `${sign}${String(Math.floor(absolute / 60)).padStart(2, "0")}:${String(absolute % 60).padStart(2, "0")}`,
    });
  }
  if (
    source.kind === "libraryTimezone" &&
    typeof source.timezone === "string"
  ) {
    return m.activities_local_time_timezone({ timezone: source.timezone });
  }
  return m.activities_value_unavailable();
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
    <section aria-label={m.activities_laps_label()}>
      <h2 className="text-lg font-bold">
        {m.activities_recorded_laps_count({ count: laps.length })}
      </h2>
      <LapComparison laps={laps} />
      <ol className="mt-3 space-y-2">
        {laps.map((lap) => {
          const selected = selectedLapOrdinal === lap.ordinal;
          return (
            <li key={lap.ordinal}>
              <button
                type="button"
                aria-label={
                  selected
                    ? m.activities_deselect_lap({ number: lap.ordinal + 1 })
                    : m.activities_select_lap({ number: lap.ordinal + 1 })
                }
                aria-pressed={selected}
                onClick={() => onSelectLap(lap.ordinal)}
                className={`grid min-h-14 w-full grid-cols-2 gap-x-3 gap-y-1 rounded-2xl border px-4 py-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none sm:flex sm:items-center sm:justify-between ${
                  selected
                    ? "border-yellow-300/60 bg-yellow-300/10 text-yellow-50"
                    : "border-white/10 hover:bg-white/5"
                }`}
              >
                <span className="font-medium">
                  {m.activities_lap_number({ number: lap.ordinal + 1 })}
                </span>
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

  return (
    <div className="mt-3 rounded-3xl border border-white/10 bg-white/[0.035] p-4">
      <h3 className="text-sm font-semibold">
        {m.activities_lap_comparison_title()}
      </h3>
      <div
        role="img"
        aria-label={m.activities_lap_comparison_label()}
        className="mt-3 space-y-2"
      >
        {comparable.map(({ lap, speed, paceSeconds }) => (
          <div key={lap.ordinal}>
            <p className="text-xs text-stone-300">
              {lap.avgHeartRateBpm != null
                ? m.activities_lap_pace_row({
                    number: lap.ordinal + 1,
                    pace: formatCompactPace(paceSeconds),
                    heartRate: lap.avgHeartRateBpm,
                  })
                : m.activities_lap_pace_row_no_heart_rate({
                    number: lap.ordinal + 1,
                    pace: formatCompactPace(paceSeconds),
                  })}
            </p>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/5">
              <span
                className="block h-full rounded-full bg-stone-400"
                style={{ width: `${(speed / maximumSpeed) * 100}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function formatCompactPace(secondsPerKm: number): string {
  const rounded = Math.round(secondsPerKm);
  return m.common_pace_compact({
    value: `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`,
  });
}

function formatLapSources(lap: ActivityLap): string {
  const values = [];
  if (
    lap.avgSpeedMps != null &&
    Number.isFinite(lap.avgSpeedMps) &&
    lap.avgSpeedMps > 0
  ) {
    values.push(formatCompactPace(1_000 / lap.avgSpeedMps));
  }
  if (lap.avgHeartRateBpm != null && Number.isFinite(lap.avgHeartRateBpm)) {
    values.push(`${lap.avgHeartRateBpm} ${m.activities_unit_bpm()}`);
  }
  return values.length > 0
    ? values.join(" · ")
    : m.activities_value_unavailable();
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
  onViewChange: (change: Partial<ActivityDetailViewState>) => void;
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
  const mapSection = useRef<HTMLDivElement>(null);
  const [approaching, loadMap] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  const mapEnabled = !!mapsApi && (approaching || !!flyoverOpen);
  useEffect(() => {
    if (!mapsApi || mapEnabled || !mapSection.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMap(true);
      },
      { rootMargin: "160px" },
    );
    observer.observe(mapSection.current);
    return () => observer.disconnect();
  }, [mapEnabled, mapsApi]);
  const route = useQuery({
    queryKey: ["activity-route", activityId],
    queryFn: () => mapsApi?.activityRoute(activityId) ?? Promise.resolve(null),
    enabled: mapEnabled,
    networkMode: "always",
  });
  const terrainProfile = useQuery({
    queryKey: ["activity-terrain-profile", activityId],
    queryFn: () =>
      mapsApi?.activityTerrainProfile(activityId) ?? Promise.resolve(null),
    enabled: mapEnabled && !!route.data?.displayPositionCount,
    networkMode: "always",
  });
  const pack = useQuery({
    queryKey: ["map-pack"],
    queryFn: () =>
      mapsApi?.packStatus() ??
      Promise.resolve({ pack: null, terrainPack: null }),
    enabled: mapEnabled,
    networkMode: "always",
  });
  const [scrubElapsedSeconds, setScrubElapsedSeconds] = useState<number>();
  const [replayElapsedSeconds, setReplayElapsedSeconds] = useState<number>();
  const [analyzedSegment, setAnalyzedSegment] = useState<{
    activityId: string;
    range: ChartTimeRange;
  }>();
  const selectedRangeStart = selectedRange?.startElapsedSeconds;
  const selectedRangeEnd = selectedRange?.endElapsedSeconds;
  const analyzedSegmentRange =
    analyzedSegment?.activityId === activityId &&
    analyzedSegment.range.startElapsedSeconds === selectedRangeStart &&
    analyzedSegment.range.endElapsedSeconds === selectedRangeEnd
      ? analyzedSegment.range
      : undefined;
  const updateSegmentRange = useCallback(
    (range: ChartTimeRange | undefined) => {
      setAnalyzedSegment(undefined);
      onViewChange({ selectedRange: range, lapOrdinal: undefined });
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
  const [expanded, setExpanded] = useState(false);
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
      <div
        ref={mapSection}
        onFocus={() => loadMap(true)}
        id="detail-map"
        tabIndex={-1}
        className="scroll-mt-20 empty:hidden"
      >
        {mapsApi ? (
          !mapEnabled ? (
            <Button variant="outline" onClick={() => loadMap(true)}>
              {m.map_activity_title()}
            </Button>
          ) : route.isPending || pack.isPending ? (
            <p role="status" className="text-sm text-stone-400">
              {m.activities_map_loading()}
            </p>
          ) : route.isError || pack.isError ? (
            <>
              <p role="alert" className="text-sm text-amber-200">
                {m.common_error_generic()}
              </p>
              <details>
                <summary>{m.common_technical_details()}</summary>
                <pre>{String(route.error ?? pack.error)}</pre>
              </details>
            </>
          ) : route.data ? (
            <ActivityRouteMap
              route={route.data}
              laps={laps}
              pack={pack.data?.pack ?? null}
              terrainPack={pack.data?.terrainPack ?? null}
              terrainProfile={terrainProfile.data ?? null}
              selectedLapOrdinal={selectedLapOrdinal}
              selectedRange={selectedRange}
              scrubElapsedSeconds={scrubElapsedSeconds}
              mapFactory={routeMapFactory}
              onReplayElapsedChange={setReplayElapsedSeconds}
              flyoverOpen={flyoverOpen}
              onFlyoverOpenChange={onFlyoverOpenChange}
            />
          ) : (
            <p className="text-sm text-stone-400">
              {m.activities_route_unavailable()}
            </p>
          )
        ) : null}
      </div>
      <div id="detail-charts" tabIndex={-1} className="scroll-mt-20 space-y-4">
        {chart.isPending ? (
          <p role="status" className="text-sm text-stone-400">
            {m.activities_chart_loading()}
          </p>
        ) : chart.isError || chart.data === null ? (
          <p className="text-sm text-stone-400">
            {m.activities_chart_unavailable()}
          </p>
        ) : (
          <ActivityChart
            data={chart.data}
            chartFactory={chartFactory}
            highlightedRange={highlightedRange}
            selectedRange={selectedRange}
            selectionControlled
            selectedChannels={selectedChannels}
            onChannelsChange={(channels) => onViewChange({ channels })}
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
      </div>
      <div id="detail-metrics" tabIndex={-1} className="scroll-mt-20 space-y-4">
        <ActivityMetricsCard api={api} activityId={activityId} />
        {chart.data && (
          <>
            <Button
              className="w-full"
              variant="outline"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? m.ux_fewer_charts() : m.ux_all_charts()}
            </Button>
            {expanded && (
              <ActivityMetricCharts
                data={chart.data}
                chartFactory={metricChartFactory}
              />
            )}
          </>
        )}
      </div>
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
        {m.activities_segment_loading()}
      </p>
    );
  }
  if (query.isError) {
    return (
      <>
        <p role="alert" className="text-sm text-amber-200">
          {m.common_error_generic()}
        </p>
        <details>
          <summary>{m.common_technical_details()}</summary>
          <pre>{String(query.error)}</pre>
        </details>
      </>
    );
  }
  if (query.data === null) {
    return (
      <p className="text-sm text-stone-400">
        {m.activities_segment_unavailable()}
      </p>
    );
  }
  const report = query.data;
  return (
    <section
      aria-label={m.activities_segment_title()}
      className="rounded-3xl border border-yellow-300/20 bg-yellow-300/5 p-5"
    >
      <h2 className="text-lg font-bold">{m.activities_segment_title()}</h2>
      <p className="mt-1 text-sm text-stone-400">
        {formatDuration(report.endElapsedSeconds - report.startElapsedSeconds)}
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
        <h3 className="text-sm font-semibold">{metricLabel(result)}</h3>
        <p className="text-lg font-black">
          {result.value === null
            ? m.activities_value_unavailable()
            : result.unit === "%"
              ? `${formatDecimal(result.value, 1)}%`
              : `${formatDecimal(result.value, 2)} ${metricUnit(result.unit)}`}
        </p>
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs font-semibold text-stone-400">
          {m.common_technical_details()}
        </summary>
        <p className="mt-1 text-xs text-stone-400">
          {m.activities_method_version({
            method: result.provenance.method,
            version: result.provenance.methodVersion,
          })}
        </p>
        {result.coverage ? (
          <p className="mt-1 text-xs text-stone-400">
            {m.activities_metric_common_coverage({
              value: formatDecimal(
                (result.coverage.coveredSeconds /
                  Math.max(result.coverage.totalSeconds, 1)) *
                  100,
                1,
              ),
            })}
          </p>
        ) : null}
      </details>
      {result.unavailableReason ? (
        <p className="mt-2 text-xs leading-5 text-stone-400">
          {metricReason(result)}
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
        queryClient.invalidateQueries({ queryKey: activityKeys.all }),
        queryClient.invalidateQueries({
          queryKey: ["activity-metrics", detail.activity.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ["activity-chart", detail.activity.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ["workout-execution", detail.activity.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ["activity-route", detail.activity.id],
        }),
        queryClient.invalidateQueries({ queryKey: ["daily-series"] }),
        queryClient.invalidateQueries({ queryKey: ["planner-calendar"] }),
      ]);
    },
  });

  if (detail.availableSources.length < 2) {
    return null;
  }
  return (
    <section className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
      <label className="block font-semibold" htmlFor="activity-data-source">
        {m.activities_source_select_label()}
      </label>
      <p className="mt-1 text-sm text-stone-400">
        {m.activities_source_select_hint()}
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
      {mutation.isError ? (
        <p role="alert">{m.activities_source_switch_error()}</p>
      ) : null}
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
  const [draft, setDraft] = useState<{
    note: string;
    sessionRpe: string;
    revision: number;
  }>();
  const note = draft?.note ?? detail.activity.note ?? "";
  const sessionRpe =
    draft?.sessionRpe ?? detail.activity.sessionRpe?.toString() ?? "";
  const revision = draft?.revision ?? detail.activity.rowRevision;
  const mutation = useMutation({
    mutationFn: () =>
      api.updateAnnotations({
        activityId: detail.activity.id,
        expectedRowRevision: revision,
        note: note.trim() === "" ? undefined : note,
        sessionRpe: sessionRpe === "" ? undefined : Number(sessionRpe),
      }),
    networkMode: "always",
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: activityKeys.all }),
        queryClient.invalidateQueries({
          queryKey: ["activity-metrics", detail.activity.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ["activity-chart", detail.activity.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ["workout-execution-history"],
        }),
        queryClient.invalidateQueries({ queryKey: ["daily-series"] }),
        queryClient.invalidateQueries({ queryKey: ["planner-calendar"] }),
      ]);
      setDraft(undefined);
    },
  });

  return (
    <section>
      {draft &&
        revision !== detail.activity.rowRevision &&
        !mutation.isPending && (
          <div role="alert">
            {m.rd_stale()}{" "}
            <Button variant="outline" onClick={() => setDraft(undefined)}>
              {m.agenda_close()}
            </Button>
          </div>
        )}
      <SessionEffort
        label={m.finish_effort()}
        id="session-rpe"
        value={sessionRpe}
        disabled={mutation.isPending}
        onChange={(event) => {
          setDraft({ note, sessionRpe: event.target.value, revision });
          mutation.reset();
        }}
      />
      <details open={Boolean(detail.activity.note)}>
        <summary className="text-sm font-semibold text-stone-300">
          {m.activities_notes_label()}
        </summary>
        <textarea
          aria-label={m.activities_notes_label()}
          id="session-notes"
          className="mt-2 min-h-20 w-full rounded-xl border border-white/15 bg-stone-950 p-3"
          maxLength={10_000}
          disabled={mutation.isPending}
          value={note}
          onChange={(event) => {
            setDraft({ sessionRpe, note: event.target.value, revision });
            mutation.reset();
          }}
        />
      </details>
      <div className="mt-4 flex items-center gap-3">
        <Button
          disabled={
            mutation.isPending || revision !== detail.activity.rowRevision
          }
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? m.activities_notes_saving() : m.finish_save()}
        </Button>
        {mutation.isSuccess ? (
          <p role="status">{m.activities_notes_saved()}</p>
        ) : null}
        {mutation.isError ? (
          <>
            <p role="alert">{m.common_error_generic()}</p>
            <details>
              <summary>{m.common_technical_details()}</summary>
              <pre>{String(mutation.error)}</pre>
            </details>
          </>
        ) : null}
      </div>
    </section>
  );
}
