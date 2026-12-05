import { useEffect, useRef } from "react";

import type {
  ActivityChartData,
  ActivityMetricChartFactory,
  ChartChannel,
  ChartHistogram,
} from "@/lib/tauri-metrics";

import { mountUPlotMetricAreaChart } from "./uplot-activity-chart";

const CHANNELS: ChartChannel[] = [
  "pace",
  "heart_rate",
  "elevation",
  "cadence",
  "stride_length",
];

const TITLES: Record<ChartChannel, string> = {
  pace: "Pace",
  heart_rate: "Heart rate",
  elevation: "Elevation",
  cadence: "Cadence",
  stride_length: "Stride length",
};

type ActivityMetricChartsProps = {
  data: ActivityChartData;
  chartFactory?: ActivityMetricChartFactory | undefined;
};

export function ActivityMetricCharts({
  data,
  chartFactory = mountUPlotMetricAreaChart,
}: ActivityMetricChartsProps) {
  const channels = CHANNELS.filter((channel) =>
    channelHasValues(data, channel),
  );
  if (channels.length === 0) {
    return null;
  }

  return (
    <section aria-label="Metric charts" className="space-y-4">
      <header>
        <h2 className="text-lg font-bold">Metric charts</h2>
        <p className="mt-1 text-sm text-stone-400">
          Each retained channel is shown independently on the elapsed timeline.
        </p>
      </header>
      <div className="space-y-4">
        {channels.map((channel) => (
          <article
            key={channel}
            className="rounded-3xl border border-white/10 bg-white/[0.035] p-4"
          >
            <h3 className="text-base font-bold">{TITLES[channel]} chart</h3>
            <dl className="mt-3 grid grid-cols-2 gap-3">
              {summariesForChannel(data, channel).map((summary) => (
                <div
                  key={summary.label}
                  className="rounded-2xl border border-white/8 bg-stone-950/30 px-3 py-2"
                >
                  <dt className="text-xs font-medium text-stone-400">
                    {summary.label}
                  </dt>
                  <dd className="mt-1 text-lg font-bold text-stone-100">
                    {summary.value}
                  </dd>
                </div>
              ))}
            </dl>
            <MetricAreaChart
              data={data}
              channel={channel}
              chartFactory={chartFactory}
            />
          </article>
        ))}
      </div>
      {data.histograms.length > 0 ? (
        <section
          aria-label="Running dynamics distributions"
          className="space-y-3"
        >
          <header>
            <h2 className="text-lg font-bold">
              Running dynamics distributions
            </h2>
            <p className="mt-1 text-sm text-stone-400">
              Full-source accepted active time; missing values and pauses are
              excluded.
            </p>
          </header>
          <div className="grid gap-4 sm:grid-cols-2">
            {data.histograms.map((histogram) => (
              <HistogramCard key={histogram.channel} histogram={histogram} />
            ))}
          </div>
          <CadenceStrideScatter data={data} />
        </section>
      ) : null}
    </section>
  );
}

function MetricAreaChart({
  data,
  channel,
  chartFactory,
}: {
  data: ActivityChartData;
  channel: ChartChannel;
  chartFactory: ActivityMetricChartFactory;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const chart = chartFactory(container, data, channel);
    return () => chart.destroy();
  }, [channel, chartFactory, data]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={`${TITLES[channel]} area chart`}
      className="mt-4 h-52 overflow-hidden rounded-2xl bg-stone-950/50"
    />
  );
}

function HistogramCard({ histogram }: { histogram: ChartHistogram }) {
  const maximumSeconds = Math.max(
    ...histogram.bins.map((bin) => bin.seconds),
    1,
  );
  const color = histogram.channel === "stride_length" ? "#c084fc" : "#fb923c";
  return (
    <article className="rounded-3xl border border-white/10 bg-white/[0.035] p-4">
      <h3 className="font-bold">{TITLES[histogram.channel]} histogram</h3>
      <p className="mt-1 text-xs text-stone-400">
        Accepted time {formatHistogramDuration(histogram.acceptedSeconds)}
      </p>
      <div
        role="img"
        aria-label={`${TITLES[histogram.channel]} histogram`}
        className="mt-4 flex h-36 items-end gap-1 rounded-2xl bg-stone-950/50 px-3 pt-3"
      >
        {histogram.bins.map((bin) => (
          <span
            key={`${bin.lowerBound}-${bin.upperBound}`}
            title={`${formatNumber(bin.lowerBound)}–${formatNumber(bin.upperBound)} ${histogram.unit}: ${formatHistogramDuration(bin.seconds)}`}
            className="min-h-0 flex-1 rounded-t-sm"
            style={{
              backgroundColor: color,
              height: `${(bin.seconds / maximumSeconds) * 100}%`,
            }}
          />
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-stone-500">
        <span>
          {formatNumber(histogram.bins[0]?.lowerBound ?? 0)} {histogram.unit}
        </span>
        <span>
          {formatNumber(histogram.bins.at(-1)?.upperBound ?? 0)}{" "}
          {histogram.unit}
        </span>
      </div>
    </article>
  );
}

function formatHistogramDuration(seconds: number): string {
  const rounded = Math.round(seconds);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`;
}

function CadenceStrideScatter({ data }: { data: ActivityChartData }) {
  const paired = data.points.flatMap((point) =>
    point.cadence !== null &&
    point.strideLengthCm !== null &&
    point.strideLengthCm !== undefined &&
    Number.isFinite(point.cadence) &&
    Number.isFinite(point.strideLengthCm)
      ? [{ cadence: point.cadence, stride: point.strideLengthCm }]
      : [],
  );
  if (paired.length < 2) return null;
  const stride = Math.max(1, Math.ceil(paired.length / 300));
  const displayed = paired.filter((_, index) => index % stride === 0);
  const cadenceMinimum = Math.min(...paired.map((point) => point.cadence));
  const cadenceMaximum = Math.max(...paired.map((point) => point.cadence));
  const lengthMinimum = Math.min(...paired.map((point) => point.stride));
  const lengthMaximum = Math.max(...paired.map((point) => point.stride));
  const cadenceRange = Math.max(cadenceMaximum - cadenceMinimum, 1);
  const lengthRange = Math.max(lengthMaximum - lengthMinimum, 1);

  return (
    <article className="rounded-3xl border border-white/10 bg-white/[0.035] p-4">
      <h3 className="font-bold">Cadence and stride length</h3>
      <p className="mt-1 text-xs text-stone-400">
        Display-only relationship from paired retained chart points.
      </p>
      <svg
        role="img"
        aria-label="Cadence and stride length relationship"
        viewBox="0 0 320 180"
        className="mt-3 w-full rounded-2xl bg-stone-950/50"
      >
        <line x1="28" y1="155" x2="310" y2="155" stroke="#57534e" />
        <line x1="28" y1="10" x2="28" y2="155" stroke="#57534e" />
        {displayed.map((point, index) => (
          <circle
            key={`${point.cadence}-${point.stride}-${index}`}
            cx={28 + ((point.cadence - cadenceMinimum) / cadenceRange) * 282}
            cy={155 - ((point.stride - lengthMinimum) / lengthRange) * 145}
            r="2.5"
            fill="#c084fc"
            fillOpacity="0.65"
          />
        ))}
        <text x="169" y="175" textAnchor="middle" fill="#a8a29e" fontSize="10">
          Cadence · {data.cadenceUnit ?? "source units"}
        </text>
        <text x="4" y="14" fill="#a8a29e" fontSize="10">
          cm
        </text>
      </svg>
    </article>
  );
}

type ChannelSummary = {
  label: string;
  value: string;
};

function summariesForChannel(
  data: ActivityChartData,
  channel: ChartChannel,
): ChannelSummary[] {
  const summary = data.summaries.find((item) => item.channel === channel);
  if (!summary) {
    return [];
  }

  if (channel === "pace") {
    return [
      { label: "Mean pace", value: formatPace(summary.mean) },
      { label: "Fastest pace", value: formatPace(summary.minimum) },
    ];
  }

  const unit =
    channel === "cadence"
      ? (data.cadenceUnit ?? "source units")
      : channel === "heart_rate"
        ? "bpm"
        : channel === "stride_length"
          ? "cm"
          : "m";
  return [
    { label: "Min", value: `${formatNumber(summary.minimum)} ${unit}` },
    { label: "Mean", value: `${formatNumber(summary.mean)} ${unit}` },
    { label: "Max", value: `${formatNumber(summary.maximum)} ${unit}` },
  ];
}

function channelHasValues(
  data: ActivityChartData,
  channel: ChartChannel,
): boolean {
  return data.points.some((point) => channelValue(point, channel) !== null);
}

function channelValue(
  point: ActivityChartData["points"][number],
  channel: ChartChannel,
): number | null {
  switch (channel) {
    case "pace":
      return point.paceSecondsPerKm;
    case "heart_rate":
      return point.heartRateBpm;
    case "elevation":
      return point.elevationM;
    case "cadence":
      return point.cadence;
    case "stride_length":
      return point.strideLengthCm ?? null;
  }
}

function formatPace(secondsPerKm: number): string {
  const seconds = Math.round(secondsPerKm);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} /km`;
}

function formatNumber(value: number): string {
  return Math.round(value).toString();
}
