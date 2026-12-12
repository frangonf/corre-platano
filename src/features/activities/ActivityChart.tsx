import { formatDecimal, formattingLocale } from "@/lib/locale";
import { metricUnit } from "./format";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type {
  ActivityChartData,
  ActivityChartFactory,
  ActivityChartHandle,
  ChartChannel,
  ChartTimeRange,
} from "@/lib/tauri-metrics";

import { m } from "@/paraglide/messages.js";

import { mountUPlotActivityChart } from "./uplot-activity-chart";

const CHANNEL_LABELS: Record<ChartChannel, () => string> = {
  pace: m.chart_channel_pace,
  heart_rate: m.chart_channel_heart_rate,
  elevation: m.chart_channel_elevation,
  cadence: m.chart_channel_cadence,
  stride_length: m.chart_channel_stride_length,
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

  const interactiveChartLabel = m.chart_interactive_label({
    channels: new Intl.ListFormat(formattingLocale()).format(
      visibleChannels.map((channel) => CHANNEL_LABELS[channel]()),
    ),
  });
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
      aria-label={m.chart_activity_title()}
      className="-mx-6 rounded-2xl border border-white/10 bg-white/[0.035] p-3 sm:-mx-10 sm:rounded-3xl sm:p-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{m.chart_activity_title()}</h2>
        </div>
        <Button variant="outline" onClick={() => chartRef.current?.reset()}>
          {m.chart_reset_button()}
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
            {m.chart_empty_message()}
          </p>
        ) : null}
      </div>

      <div
        role="list"
        aria-label={m.chart_scales_label()}
        className="mt-2 flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs text-stone-400"
      >
        {visibleChannels.map((channel) => (
          <span key={channel} role="listitem">
            {scaleLabel(channel, data)}
          </span>
        ))}
      </div>

      <div
        className="mt-2 flex flex-wrap gap-2"
        aria-label={m.chart_channels_label()}
      >
        {availableChannels.map((channel) => {
          const active = visibleChannels.includes(channel);
          const label = CHANNEL_LABELS[channel]();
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
              {label}
            </Button>
          );
        })}
      </div>

      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-stone-400">
        {data.downsampled ? (
          <span>
            {m.chart_samples_display({
              display:
                data.displaySampleCount.toLocaleString(formattingLocale()),
              total: data.sourceSampleCount.toLocaleString(formattingLocale()),
            })}
          </span>
        ) : (
          <span>
            {m.chart_samples_all({
              count: data.sourceSampleCount.toLocaleString(formattingLocale()),
            })}
          </span>
        )}
      </div>

      <details className="mt-2 text-xs text-stone-500">
        <summary className="cursor-pointer">
          {m.common_technical_details()}
        </summary>
        <div className="mt-2 space-y-1">
          <p>{m.chart_technical_definition()}</p>
          <p>
            {m.chart_technical_projection({
              method: data.provenance.method,
              version: data.provenance.methodVersion,
            })}
          </p>
          <p>
            {m.chart_technical_pace_basis({
              value: data.paceBasis.replaceAll("_", " "),
            })}
          </p>
        </div>
      </details>

      {gapCounts.sensor > 0 ? (
        <p className="mt-2 text-xs text-amber-200">
          {m.chart_gap_sensor({ count: gapCounts.sensor })}
        </p>
      ) : null}
      {gapCounts.timer_pause > 0 ? (
        <p className="mt-2 text-xs text-amber-200">
          {m.chart_gap_timer_pause({ count: gapCounts.timer_pause })}
        </p>
      ) : null}

      {scrubbedPoint ? (
        <p className="mt-3 rounded-xl border border-white/10 bg-white/[0.035] px-3 py-2 text-sm text-stone-200">
          {m.chart_scrub_summary({
            elapsed: formatElapsed(scrubbedPoint.elapsedSeconds),
            values: formatPointSummary(scrubbedPoint, data),
          })}
        </p>
      ) : null}

      {currentSelection ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-yellow-300/30 bg-yellow-300/5 p-3">
          <p className="text-sm text-yellow-100">
            {m.chart_selection_range({
              start: formatElapsed(currentSelection.startElapsedSeconds),
              end: formatElapsed(currentSelection.endElapsedSeconds),
            })}
          </p>
          {onAnalyzeSegment ? (
            <Button
              disabled={analyzingSegment}
              onClick={() => onAnalyzeSegment(currentSelection)}
            >
              {analyzingSegment
                ? m.chart_analyze_running()
                : m.chart_analyze_button()}
            </Button>
          ) : null}
          <Button
            variant="outline"
            onClick={() => {
              setSelection(undefined);
              onSelectionChange?.(undefined);
            }}
          >
            {m.chart_clear_button()}
          </Button>
        </div>
      ) : (
        <p className="mt-3 text-sm text-stone-400">{m.chart_drag_hint()}</p>
      )}
    </section>
  );
}

function scaleLabel(channel: ChartChannel, data: ActivityChartData): string {
  switch (channel) {
    case "pace":
      return m.chart_scale_pace();
    case "heart_rate":
      return m.chart_scale_heart_rate();
    case "elevation":
      return m.chart_scale_elevation();
    case "cadence":
      return m.chart_scale_cadence({
        unit: metricUnit(data.cadenceUnit),
      });
    case "stride_length":
      return m.chart_scale_stride_length();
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
      ? m.chart_point_pace_unavailable()
      : m.chart_point_pace({ value: formatPace(point.paceSecondsPerKm) }),
    point.heartRateBpm === null
      ? m.chart_point_heart_rate_unavailable()
      : m.chart_point_heart_rate({
          value: `${Math.round(point.heartRateBpm)}`,
        }),
  ];
  if (point.elevationM !== null) {
    values.push(
      m.chart_point_elevation({ value: formatDecimal(point.elevationM, 0) }),
    );
  }
  if (point.cadence !== null && data.cadenceUnit) {
    values.push(
      m.chart_point_cadence({
        value: formatDecimal(point.cadence, 0),
        unit: metricUnit(data.cadenceUnit),
      }),
    );
  }
  if (point.strideLengthCm !== null && point.strideLengthCm !== undefined) {
    values.push(
      m.chart_point_stride_length({
        value: formatDecimal(point.strideLengthCm, 0),
      }),
    );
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
