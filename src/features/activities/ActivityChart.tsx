import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type {
  ActivityChartData,
  ActivityChartFactory,
  ActivityChartHandle,
  ChartChannel,
  ChartTimeRange,
} from "@/lib/tauri-metrics";

import { mountUPlotActivityChart } from "./uplot-activity-chart";

const CHANNEL_LABELS: Record<ChartChannel, string> = {
  pace: "Pace",
  heart_rate: "Heart rate",
  elevation: "Elevation",
  cadence: "Cadence",
  stride_length: "Stride length",
};

const DEFAULT_CHANNELS: ChartChannel[] = ["pace", "heart_rate"];
const CHANNEL_ORDER: ChartChannel[] = [
  "pace",
  "heart_rate",
  "elevation",
  "cadence",
  "stride_length",
];

type ActivityChartProps = {
  data: ActivityChartData;
  chartFactory?: ActivityChartFactory | undefined;
  selectedChannels?: ChartChannel[] | undefined;
  onChannelsChange?: (channels: ChartChannel[]) => void;
  onScrubChange?: (elapsedSeconds: number | undefined) => void;
  cursorElapsedSeconds?: number | undefined;
  selectedRange?: ChartTimeRange | undefined;
  selectionControlled?: boolean;
  highlightedRange?: ChartTimeRange | undefined;
  onSelectionChange?: (range: ChartTimeRange | undefined) => void;
  onAnalyzeSegment?: (range: ChartTimeRange) => void;
  analyzingSegment?: boolean;
};

export function ActivityChart({
  data,
  chartFactory = mountUPlotActivityChart,
  selectedChannels: selectedChannelsProp,
  onChannelsChange,
  onScrubChange,
  cursorElapsedSeconds,
  selectedRange,
  selectionControlled = false,
  highlightedRange,
  onSelectionChange,
  onAnalyzeSegment,
  analyzingSegment = false,
}: ActivityChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ActivityChartHandle | undefined>(undefined);
  const availableChannels = useMemo(
    () => CHANNEL_ORDER.filter((channel) => channelHasValues(data, channel)),
    [data],
  );
  const [localSelectedChannels, setLocalSelectedChannels] =
    useState<ChartChannel[]>(DEFAULT_CHANNELS);
  const selectedChannels = selectedChannelsProp ?? localSelectedChannels;
  const channels = useMemo(
    () =>
      selectedChannels.filter((channel) => availableChannels.includes(channel)),
    [availableChannels, selectedChannels],
  );
  const visibleChannels = useMemo(
    () => (channels.length > 0 ? channels : availableChannels.slice(0, 2)),
    [availableChannels, channels],
  );
  const [selection, setSelection] = useState<ChartTimeRange>();
  const [scrubElapsedSeconds, setScrubElapsedSeconds] = useState<number>();
  const selectedRangeStart = selectedRange?.startElapsedSeconds;
  const selectedRangeEnd = selectedRange?.endElapsedSeconds;
  const highlightedRangeStart = highlightedRange?.startElapsedSeconds;
  const highlightedRangeEnd = highlightedRange?.endElapsedSeconds;
  const plotRange = useMemo(() => {
    const start = selectedRangeStart ?? highlightedRangeStart;
    const end = selectedRangeEnd ?? highlightedRangeEnd;
    return start === undefined || end === undefined
      ? undefined
      : { startElapsedSeconds: start, endElapsedSeconds: end };
  }, [
    highlightedRangeEnd,
    highlightedRangeStart,
    selectedRangeEnd,
    selectedRangeStart,
  ]);

  const onScrub = useCallback(
    (elapsedSeconds: number | null) => {
      const next = elapsedSeconds ?? undefined;
      setScrubElapsedSeconds(next);
      onScrubChange?.(next);
    },
    [onScrubChange],
  );
  const onRangeSelect = useCallback(
    (startElapsedSeconds: number, endElapsedSeconds: number) => {
      const start = Math.min(startElapsedSeconds, endElapsedSeconds);
      const end = Math.max(startElapsedSeconds, endElapsedSeconds);
      if (end > start) {
        const range = {
          startElapsedSeconds: start,
          endElapsedSeconds: end,
        };
        setSelection(range);
        onSelectionChange?.(range);
      }
    },
    [onSelectionChange],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container || data.points.length === 0) {
      return;
    }
    const chart = chartFactory(container, data, {
      channels: visibleChannels,
      highlightedRange: plotRange,
      onScrub,
      onRangeSelect,
    });
    chartRef.current = chart;
    return () => {
      chart.destroy();
      chartRef.current = undefined;
    };
  }, [chartFactory, data, onRangeSelect, onScrub, plotRange, visibleChannels]);

  useEffect(() => {
    chartRef.current?.setCursorElapsed?.(cursorElapsedSeconds);
  }, [cursorElapsedSeconds]);

  const interactiveChartLabel = `Interactive ${visibleChannels
    .map((channel) => CHANNEL_LABELS[channel])
    .join(" and ")} chart`;
  const gapCounts = data.gaps.reduce(
    (counts, gap) => {
      counts[gap.kind] += 1;
      return counts;
    },
    { sensor: 0, timer_pause: 0 },
  );
  const visibleCursorElapsedSeconds =
    cursorElapsedSeconds ?? scrubElapsedSeconds;
  const scrubbedPoint =
    visibleCursorElapsedSeconds === undefined
      ? undefined
      : nearestPoint(data, visibleCursorElapsedSeconds);
  const currentSelection = selectionControlled
    ? (selectedRange ?? highlightedRange)
    : (selection ?? selectedRange ?? highlightedRange);

  return (
    <section
      aria-label="Activity chart"
      className="-mx-6 rounded-2xl border border-white/10 bg-white/[0.035] p-3 sm:-mx-10 sm:rounded-3xl sm:p-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-[0.14em] text-lime-200 uppercase">
            S3 analysis
          </p>
          <h2 className="mt-1 text-xl font-bold">Activity chart</h2>
          <p className="mt-1 max-w-xl text-sm leading-6 text-stone-400">
            Time stays on the elapsed axis. Recorded speed-derived pace keeps
            sensor gaps visible instead of filling them.
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => chartRef.current?.reset()}
          aria-label="Reset chart zoom"
        >
          Reset view
        </Button>
      </header>

      <div
        ref={containerRef}
        className="mt-3 min-h-72 overflow-hidden rounded-xl bg-stone-900 p-0"
        role="img"
        aria-label={interactiveChartLabel}
      >
        {data.points.length === 0 ? (
          <p className="p-4 text-sm text-stone-400">
            No retained samples are available for charting.
          </p>
        ) : null}
      </div>

      <div
        role="list"
        aria-label="Chart scales"
        className="mt-2 flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs text-stone-400"
      >
        {visibleChannels.map((channel) => (
          <span key={channel} role="listitem">
            {scaleLabel(channel, data)}
          </span>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap gap-2" aria-label="Chart channels">
        {availableChannels.map((channel) => {
          const active = visibleChannels.includes(channel);
          const label = CHANNEL_LABELS[channel];
          return (
            <Button
              key={channel}
              variant={active ? "default" : "outline"}
              aria-pressed={active}
              onClick={() => {
                const baseChannels =
                  channels.length > 0 ? selectedChannels : visibleChannels;
                const next = active
                  ? baseChannels.filter((item) => item !== channel)
                  : [...baseChannels, channel];
                if (selectedChannelsProp === undefined) {
                  setLocalSelectedChannels(next);
                }
                onChannelsChange?.(next);
              }}
            >
              {active
                ? `Hide ${label.toLowerCase()}`
                : `Show ${label.toLowerCase()}`}
            </Button>
          );
        })}
      </div>

      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-stone-400">
        <span>
          Projection: {data.provenance.method} v{data.provenance.methodVersion}
        </span>
        <span>Pace basis: {data.paceBasis.replaceAll("_", " ")}</span>
        {data.downsampled ? (
          <span>
            Display-only view: {data.displaySampleCount.toLocaleString()} of{" "}
            {data.sourceSampleCount.toLocaleString()} samples
          </span>
        ) : (
          <span>
            Showing all {data.sourceSampleCount.toLocaleString()} source samples
          </span>
        )}
      </div>

      {gapCounts.sensor > 0 ? (
        <p className="mt-2 text-xs text-amber-200">
          {gapCounts.sensor} sensor gap{gapCounts.sensor === 1 ? "" : "s"} shown
          as blank data.
        </p>
      ) : null}
      {gapCounts.timer_pause > 0 ? (
        <p className="mt-2 text-xs text-amber-200">
          {gapCounts.timer_pause} timer pause
          {gapCounts.timer_pause === 1 ? "" : "s"} shown on the elapsed axis.
        </p>
      ) : null}

      {scrubbedPoint ? (
        <p className="mt-3 rounded-xl border border-lime-300/20 bg-lime-300/5 px-3 py-2 text-sm text-lime-100">
          At {formatElapsed(scrubbedPoint.elapsedSeconds)}:{" "}
          {formatPointSummary(scrubbedPoint, data)}
        </p>
      ) : null}

      {currentSelection ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-yellow-300/30 bg-yellow-300/5 p-3">
          <p className="text-sm text-yellow-100">
            Selected segment:{" "}
            {formatElapsed(currentSelection.startElapsedSeconds)}–
            {formatElapsed(currentSelection.endElapsedSeconds)}
          </p>
          {onAnalyzeSegment ? (
            <Button
              disabled={analyzingSegment}
              onClick={() => onAnalyzeSegment(currentSelection)}
            >
              {analyzingSegment
                ? "Analyzing segment…"
                : "Analyze selected segment"}
            </Button>
          ) : null}
          <Button
            variant="outline"
            onClick={() => {
              setSelection(undefined);
              onSelectionChange?.(undefined);
            }}
          >
            Clear selection
          </Button>
        </div>
      ) : (
        <p className="mt-3 text-sm text-stone-400">
          Drag horizontally to select a segment for efficiency and decoupling;
          pinch with two fingers to zoom.
        </p>
      )}
    </section>
  );
}

function scaleLabel(channel: ChartChannel, data: ActivityChartData): string {
  switch (channel) {
    case "pace":
      return "Pace · min/km";
    case "heart_rate":
      return "Heart rate · bpm";
    case "elevation":
      return "Elevation · m";
    case "cadence":
      return `Cadence · ${data.cadenceUnit ?? "source units"}`;
    case "stride_length":
      return "Stride length · cm";
  }
}

function channelHasValues(
  data: ActivityChartData,
  channel: ChartChannel,
): boolean {
  return data.points.some((point) => {
    switch (channel) {
      case "pace":
        return point.paceSecondsPerKm !== null;
      case "heart_rate":
        return point.heartRateBpm !== null;
      case "elevation":
        return point.elevationM !== null;
      case "cadence":
        return point.cadence !== null;
      case "stride_length":
        return (
          point.strideLengthCm !== null && point.strideLengthCm !== undefined
        );
    }
  });
}

function nearestPoint(
  data: ActivityChartData,
  elapsedSeconds: number,
): ActivityChartData["points"][number] | undefined {
  return data.points.reduce<ActivityChartData["points"][number] | undefined>(
    (closest, point) => {
      if (!closest) return point;
      return Math.abs(point.elapsedSeconds - elapsedSeconds) <
        Math.abs(closest.elapsedSeconds - elapsedSeconds)
        ? point
        : closest;
    },
    undefined,
  );
}

function formatPointSummary(
  point: ActivityChartData["points"][number],
  data: ActivityChartData,
): string {
  const values = [
    point.paceSecondsPerKm === null
      ? "pace unavailable"
      : `${formatPace(point.paceSecondsPerKm)}/km pace`,
    point.heartRateBpm === null
      ? "HR unavailable"
      : `${Math.round(point.heartRateBpm)} bpm`,
  ];
  if (point.elevationM !== null) {
    values.push(`${point.elevationM.toFixed(0)} m elevation`);
  }
  if (point.cadence !== null && data.cadenceUnit) {
    values.push(`${point.cadence.toFixed(0)} ${data.cadenceUnit}`);
  }
  if (point.strideLengthCm !== null && point.strideLengthCm !== undefined) {
    values.push(`${point.strideLengthCm.toFixed(0)} cm stride length`);
  }
  return values.join(" · ");
}

function formatPace(secondsPerKm: number): string {
  const rounded = Math.round(secondsPerKm);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`;
}

function formatElapsed(seconds: number): string {
  const rounded = Math.max(0, Math.round(seconds));
  const hours = Math.floor(rounded / 3_600);
  const minutes = Math.floor((rounded % 3_600) / 60);
  const rest = rounded % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  }
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}
