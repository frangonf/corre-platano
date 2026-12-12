import { m } from "@/paraglide/messages.js";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";

import type {
  ActivityChartData,
  ActivityChartFactory,
  ActivityChartFactoryOptions,
  ActivityMetricChartFactory,
  ChartChannel,
} from "@/lib/tauri-metrics";

const COLORS: Record<ChartChannel, string> = {
  pace: "#facc15",
  heart_rate: "#bef264",
  elevation: "#38bdf8",
  cadence: "#fb923c",
  stride_length: "#c084fc",
};

const AREA_FILLS: Record<ChartChannel, string> = {
  pace: "rgba(250, 204, 21, 0.18)",
  heart_rate: "rgba(190, 242, 100, 0.16)",
  elevation: "rgba(56, 189, 248, 0.16)",
  cadence: "rgba(251, 146, 60, 0.16)",
  stride_length: "rgba(192, 132, 252, 0.16)",
};

const LABELS: Record<ChartChannel, string> = {
  pace: m.chart_channel_pace(),
  heart_rate: m.chart_channel_heart_rate(),
  elevation: m.chart_channel_elevation(),
  cadence: m.chart_channel_cadence(),
  stride_length: m.chart_channel_stride_length(),
};

const MIN_PINCH_RANGE_SECONDS = 15;
const ELAPSED_AXIS_TICK_COUNT = 5;
// Leaves room for the terminal mm:ss label without clipping it at the canvas edge.
const ELAPSED_AXIS_RIGHT_PADDING = 32;

/** Return the data value that maps to the visual bottom of a y scale. */
export function areaFillBaseline(
  direction: 1 | -1,
  minimum: number,
  maximum: number,
): number {
  return direction === -1 ? maximum : minimum;
}

function fillToVisualBottom(
  chart: uPlot,
  seriesIndex: number,
  dataMinimum: number,
  dataMaximum: number,
): number {
  const scaleKey = chart.series[seriesIndex]?.scale;
  const scale =
    typeof scaleKey === "string" ? chart.scales[scaleKey] : undefined;
  return areaFillBaseline(
    scale?.dir ?? 1,
    scale?.min ?? dataMinimum,
    scale?.max ?? dataMaximum,
  );
}

/** Render elapsed time as mm:ss, switching to compact h:mm after one hour. */
export function formatElapsedAxis(value: number): string {
  const total = Math.max(0, Math.round(value));
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}`;
  }
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

/** Include the active x-range endpoints in a compact, duration-aware axis. */
export function elapsedAxisSplits(minimum: number, maximum: number): number[] {
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) {
    return [];
  }
  const min = Math.min(minimum, maximum);
  const max = Math.max(minimum, maximum);
  if (min === max) {
    return [min];
  }
  const interval = (max - min) / (ELAPSED_AXIS_TICK_COUNT - 1);
  return Array.from({ length: ELAPSED_AXIS_TICK_COUNT }, (_, index) =>
    index === ELAPSED_AXIS_TICK_COUNT - 1 ? max : min + interval * index,
  );
}

/**
 * Keep uPlot's explicit x-scale changes intact while preventing views outside
 * the recorded session. A fixed `[min, max]` range would override every zoom.
 */
export function boundedChartXRange(
  durationSeconds: number,
  minimum: number,
  maximum: number,
): [number, number] {
  const duration = Math.max(durationSeconds, 1);
  const min = Math.min(Math.max(minimum, 0), duration);
  const max = Math.min(Math.max(maximum, 0), duration);
  return min <= max ? [min, max] : [max, min];
}

type PinchZoomRangeOptions = {
  startDistance: number;
  currentDistance: number;
  startRange: [number, number];
  anchorValue: number;
  anchorRatio: number;
  durationSeconds: number;
};

/** Calculate a bounded x-axis range for a two-finger pinch gesture. */
export function pinchZoomRange({
  startDistance,
  currentDistance,
  startRange,
  anchorValue,
  anchorRatio,
  durationSeconds,
}: PinchZoomRangeOptions): { min: number; max: number } | undefined {
  if (
    !Number.isFinite(startDistance) ||
    !Number.isFinite(currentDistance) ||
    startDistance <= 0 ||
    currentDistance <= 0 ||
    !Number.isFinite(anchorValue) ||
    !Number.isFinite(anchorRatio) ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0
  ) {
    return undefined;
  }

  const duration = Math.max(durationSeconds, 1);
  const startMin = Math.max(0, Math.min(startRange[0], duration));
  const startMax = Math.min(duration, Math.max(startRange[1], 0));
  const startSpan = startMax - startMin;
  if (
    !Number.isFinite(startRange[0]) ||
    !Number.isFinite(startRange[1]) ||
    startSpan <= 0
  ) {
    return undefined;
  }

  const zoomSpan = Math.min(
    duration,
    Math.max(
      Math.min(MIN_PINCH_RANGE_SECONDS, duration),
      startSpan * (startDistance / currentDistance),
    ),
  );
  const anchor = Math.min(Math.max(anchorValue, startMin), startMax);
  const ratio = Math.min(Math.max(anchorRatio, 0), 1);
  let min = anchor - ratio * zoomSpan;
  let max = min + zoomSpan;

  if (min < 0) {
    min = 0;
    max = zoomSpan;
  }
  if (max > duration) {
    max = duration;
    min = duration - zoomSpan;
  }

  return { min, max };
}

export const mountUPlotActivityChart: ActivityChartFactory = (
  element,
  data,
  options,
) => {
  const plotData = createPlotData(data, options.channels);
  const lastRecordedElapsedSeconds = lastRecordedElapsed(data);
  const chart = new uPlot(
    {
      width: Math.max(element.clientWidth, 280),
      height: 320,
      padding: [8, ELAPSED_AXIS_RIGHT_PADDING, 8, 4],
      scales: {
        x: {
          time: false,
          range: (_chart, minimum, maximum) =>
            boundedChartXRange(lastRecordedElapsedSeconds, minimum, maximum),
        },
        ...Object.fromEntries(
          options.channels.map((channel) => [
            channel,
            { dir: channel === "pace" ? -1 : 1 },
          ]),
        ),
      },
      axes: [
        {
          stroke: "#a8a29e",
          grid: { stroke: "rgba(255,255,255,0.08)" },
          splits: (_chart, _axis, minimum, maximum) =>
            elapsedAxisSplits(minimum, maximum),
          values: (_chart, values) => values.map(formatElapsedAxis),
        },
        ...options.channels.map((channel, index) =>
          axisForChannel(channel, index),
        ),
      ],
      cursor: {
        x: true,
        y: false,
        drag: { setScale: false, x: true, y: false, dist: 12 },
        focus: { prox: 24 },
      },
      legend: { show: false },
      series: [
        {},
        ...options.channels.map((channel) => ({
          label: LABELS[channel],
          scale: channel,
          stroke: COLORS[channel],
          fill: AREA_FILLS[channel],
          fillTo: fillToVisualBottom,
          width: 2,
          spanGaps: false,
        })),
      ],
      hooks: {
        setCursor: [notifyScrub(options.onScrub)],
        setSelect: [notifyRangeSelect(options.onRangeSelect)],
        draw: [gapAndLapPlugin(data, options.highlightedRange)],
      },
      plugins: [touchPlugin(lastRecordedElapsedSeconds)],
    },
    plotData,
    element,
  );

  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      chart.setSize({
        width: Math.max(entry.contentRect.width, 280),
        height: 320,
      });
    }
  });
  observer.observe(element);

  return {
    setCursorElapsed: (elapsedSeconds) => {
      if (elapsedSeconds === undefined) {
        chart.setCursor({ left: -10, top: -10 }, false);
        return;
      }
      chart.setCursor(
        {
          left: chart.valToPos(elapsedSeconds, "x"),
          top: chart.bbox.height / 2,
        },
        false,
      );
    },
    reset: () => {
      chart.setScale("x", {
        min: 0,
        max: lastRecordedElapsedSeconds,
      });
      chart.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
      options.onScrub(null);
    },
    destroy: () => {
      observer.disconnect();
      chart.destroy();
    },
  };
};

export const mountUPlotMetricAreaChart: ActivityMetricChartFactory = (
  element,
  data,
  channel,
) => {
  const lastRecordedElapsedSeconds = lastRecordedElapsed(data);
  const chart = new uPlot(
    {
      width: Math.max(element.clientWidth, 280),
      height: 208,
      padding: [8, ELAPSED_AXIS_RIGHT_PADDING, 4, 4],
      scales: {
        x: {
          time: false,
          range: (_chart, minimum, maximum) =>
            boundedChartXRange(lastRecordedElapsedSeconds, minimum, maximum),
        },
        [channel]: { dir: channel === "pace" ? -1 : 1 },
      },
      axes: [
        {
          stroke: "#a8a29e",
          grid: { stroke: "rgba(255,255,255,0.08)" },
          splits: (_chart, _axis, minimum, maximum) =>
            elapsedAxisSplits(minimum, maximum),
          values: (_chart, values) => values.map(formatElapsedAxis),
        },
        axisForChannel(channel, 0),
      ],
      cursor: { show: false },
      legend: { show: false },
      series: [
        {},
        {
          label: LABELS[channel],
          scale: channel,
          stroke: COLORS[channel],
          fill: AREA_FILLS[channel],
          fillTo: fillToVisualBottom,
          width: 2,
          spanGaps: false,
        },
      ],
      hooks: { draw: [gapAndLapPlugin(data, undefined)] },
    },
    createPlotData(data, [channel]),
    element,
  );
  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      chart.setSize({
        width: Math.max(entry.contentRect.width, 280),
        height: 208,
      });
    }
  });
  observer.observe(element);

  return {
    destroy: () => {
      observer.disconnect();
      chart.destroy();
    },
  };
};

function lastRecordedElapsed(data: ActivityChartData): number {
  return data.points.reduce(
    (latest, point) =>
      Number.isFinite(point.elapsedSeconds)
        ? Math.max(latest, point.elapsedSeconds)
        : latest,
    0,
  );
}

function createPlotData(
  data: ActivityChartData,
  channels: ChartChannel[],
): uPlot.AlignedData {
  const rows = data.points.map((point) => ({
    x: point.elapsedSeconds,
    pace: point.paceSecondsPerKm,
    heart_rate: point.heartRateBpm,
    elevation: point.elevationM,
    cadence: point.cadence,
    stride_length: point.strideLengthCm ?? null,
  }));

  // A global gap needs an explicit null row for uPlot's spanGaps=false to
  // prevent a line between the samples on either side. Channel-specific gaps
  // already retain null endpoints in the source projection.
  for (const gap of data.gaps) {
    if (
      gap.channels.length === 0 ||
      channels.every((channel) => gap.channels.includes(channel))
    ) {
      const elapsedSeconds =
        (gap.startElapsedSeconds + gap.endElapsedSeconds) / 2;
      rows.push({
        x: elapsedSeconds,
        pace: null,
        heart_rate: null,
        elevation: null,
        cadence: null,
        stride_length: null,
      });
    }
  }
  rows.sort((left, right) => left.x - right.x);

  return [
    rows.map((row) => row.x),
    ...channels.map((channel) => rows.map((row) => row[channel])),
  ] as uPlot.AlignedData;
}

function axisForChannel(channel: ChartChannel, index: number): uPlot.Axis {
  const axis: uPlot.Axis = {
    scale: channel,
    side: index % 2 === 0 ? 3 : 1,
    stroke: COLORS[channel],
    grid: { show: index === 0 },
    ticks: { stroke: "rgba(255,255,255,0.28)", size: 3 },
    gap: 4,
    size: index % 2 === 0 ? 38 : 42,
    labelSize: 0,
    labelGap: 0,
  };
  if (channel === "pace") {
    axis.values = formatPaceValues;
  }
  return axis;
}

function notifyScrub(
  onScrub: ActivityChartFactoryOptions["onScrub"],
): (chart: uPlot) => void {
  return (chart) => {
    const left = chart.cursor.left;
    if (left === undefined || left < 0) {
      onScrub(null);
      return;
    }
    onScrub(chart.posToVal(left, "x"));
  };
}

function notifyRangeSelect(
  onRangeSelect: ActivityChartFactoryOptions["onRangeSelect"],
): (chart: uPlot) => void {
  return (chart) => {
    if (chart.select.width <= 0) {
      return;
    }
    const start = chart.posToVal(chart.select.left, "x");
    const end = chart.posToVal(chart.select.left + chart.select.width, "x");
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      onRangeSelect(start, end);
    }
  };
}

type TouchPosition = {
  x: number;
  y: number;
  distance: number;
};

function touchPosition(
  touches: TouchList,
  rect: DOMRect,
): TouchPosition | undefined {
  const first = touches.item(0);
  const second = touches.item(1);
  if (!first || !second) {
    return undefined;
  }
  const firstX = first.clientX - rect.left;
  const firstY = first.clientY - rect.top;
  const secondX = second.clientX - rect.left;
  const secondY = second.clientY - rect.top;
  return {
    x: (firstX + secondX) / 2,
    y: (firstY + secondY) / 2,
    distance: Math.hypot(secondX - firstX, secondY - firstY),
  };
}

function touchPlugin(durationSeconds: number): uPlot.Plugin {
  let overlay: HTMLDivElement | undefined;
  let chart: uPlot | undefined;
  let gesture:
    | {
        startDistance: number;
        startRange: [number, number];
        anchorValue: number;
        anchorRatio: number;
        rect: DOMRect;
      }
    | undefined;
  let pendingDistance: number | undefined;
  let pendingAnchorRatio: number | undefined;
  let animationFrame: number | undefined;

  const cancelAnimation = () => {
    if (animationFrame !== undefined) {
      cancelAnimationFrame(animationFrame);
      animationFrame = undefined;
    }
    pendingDistance = undefined;
    pendingAnchorRatio = undefined;
  };

  const applyZoom = () => {
    animationFrame = undefined;
    if (
      !chart ||
      !gesture ||
      pendingDistance === undefined ||
      pendingAnchorRatio === undefined
    ) {
      return;
    }
    const range = pinchZoomRange({
      startDistance: gesture.startDistance,
      currentDistance: pendingDistance,
      startRange: gesture.startRange,
      anchorValue: gesture.anchorValue,
      anchorRatio: pendingAnchorRatio,
      durationSeconds,
    });
    pendingDistance = undefined;
    pendingAnchorRatio = undefined;
    if (range) {
      chart.setScale("x", range);
    }
  };

  const scheduleZoom = () => {
    if (animationFrame === undefined) {
      animationFrame = requestAnimationFrame(applyZoom);
    }
  };

  const flushZoom = () => {
    if (animationFrame !== undefined) {
      cancelAnimationFrame(animationFrame);
      animationFrame = undefined;
    }
    applyZoom();
  };

  const onTouchStart = (event: TouchEvent) => {
    if (!overlay || !chart || event.touches.length !== 2) {
      return;
    }
    const rect = overlay.getBoundingClientRect();
    const position = touchPosition(event.touches, rect);
    const scale = chart.scales.x;
    const min = scale?.min ?? 0;
    const max = scale?.max ?? durationSeconds;
    if (
      !position ||
      position.distance <= 0 ||
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      max <= min
    ) {
      gesture = undefined;
      return;
    }
    gesture = {
      startDistance: position.distance,
      startRange: [min, max],
      anchorValue: chart.posToVal(position.x, "x"),
      anchorRatio: clampRatio(position.x / Math.max(rect.width, 1)),
      rect,
    };
  };

  const onTouchMove = (event: TouchEvent) => {
    if (event.touches.length === 1) {
      const touch = event.touches.item(0);
      if (!touch || !chart || !overlay) {
        return;
      }
      const rect = overlay.getBoundingClientRect();
      chart.setCursor({
        left: touch.clientX - rect.left,
        top: touch.clientY - rect.top,
      });
      return;
    }
    if (!gesture || !chart || event.touches.length !== 2) {
      return;
    }
    const position = touchPosition(event.touches, gesture.rect);
    if (!position || position.distance <= 0) {
      return;
    }
    event.preventDefault();
    pendingDistance = position.distance;
    pendingAnchorRatio = clampRatio(
      position.x / Math.max(gesture.rect.width, 1),
    );
    scheduleZoom();
  };

  const onTouchEnd = (event: TouchEvent) => {
    if (event.touches.length >= 2) {
      return;
    }
    flushZoom();
    gesture = undefined;
  };

  return {
    hooks: {
      ready: (readyChart) => {
        chart = readyChart;
        overlay = readyChart.over;
        // Keep one-finger vertical page scrolling available while horizontal
        // scrubbing/selection and two-finger data-scale zoom stay chart-local.
        overlay.style.touchAction = "pan-y";
        overlay.addEventListener("touchstart", onTouchStart, {
          passive: true,
        });
        overlay.addEventListener("touchmove", onTouchMove, { passive: false });
        overlay.addEventListener("touchend", onTouchEnd, { passive: true });
        overlay.addEventListener("touchcancel", onTouchEnd, {
          passive: true,
        });
      },
      destroy: () => {
        cancelAnimation();
        if (overlay) {
          overlay.removeEventListener("touchstart", onTouchStart);
          overlay.removeEventListener("touchmove", onTouchMove);
          overlay.removeEventListener("touchend", onTouchEnd);
          overlay.removeEventListener("touchcancel", onTouchEnd);
        }
        gesture = undefined;
        overlay = undefined;
        chart = undefined;
      },
    },
  };
}

function clampRatio(value: number): number {
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 0.5;
}

function gapAndLapPlugin(
  data: ActivityChartData,
  highlightedRange: ActivityChartFactoryOptions["highlightedRange"],
): (chart: uPlot) => void {
  return (chart) => {
    const { ctx } = chart;
    ctx.save();
    if (highlightedRange) {
      const start = Math.round(
        chart.valToPos(highlightedRange.startElapsedSeconds, "x", true),
      );
      const end = Math.round(
        chart.valToPos(highlightedRange.endElapsedSeconds, "x", true),
      );
      ctx.fillStyle = "rgba(190, 242, 100, 0.12)";
      ctx.fillRect(
        start,
        chart.bbox.top,
        Math.max(end - start, 2),
        chart.bbox.height,
      );
    }
    for (const gap of data.gaps) {
      const start = Math.round(
        chart.valToPos(gap.startElapsedSeconds, "x", true),
      );
      const end = Math.round(chart.valToPos(gap.endElapsedSeconds, "x", true));
      ctx.fillStyle =
        gap.kind === "timer_pause"
          ? "rgba(251, 146, 60, 0.12)"
          : "rgba(250, 204, 21, 0.09)";
      ctx.fillRect(
        start,
        chart.bbox.top,
        Math.max(end - start, 2),
        chart.bbox.height,
      );
    }
    ctx.strokeStyle = "rgba(250, 204, 21, 0.36)";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 5]);
    for (const lap of data.laps) {
      const elapsed = lap.endElapsedSeconds ?? lap.startElapsedSeconds;
      if (elapsed === null || elapsed === undefined) {
        continue;
      }
      const x = Math.round(chart.valToPos(elapsed, "x", true));
      ctx.beginPath();
      ctx.moveTo(x, chart.bbox.top);
      ctx.lineTo(x, chart.bbox.top + chart.bbox.height);
      ctx.stroke();
    }
    ctx.restore();
  };
}

function formatPaceValues(_chart: uPlot, values: number[]): string[] {
  return values.map((value) => {
    if (!Number.isFinite(value)) {
      return "";
    }
    const total = Math.round(value);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  });
}
