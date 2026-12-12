import { formatDecimal, formattingLocale } from "@/lib/locale";
import { metricUnit } from "./format";
import {
  metricLabel,
  metricReason,
  type ActivityMetricsReport,
  type MetricResult,
  type MetricQualityFlag,
  type SourceMetadata,
} from "@/lib/tauri-metrics";
import { useQuery } from "@tanstack/react-query";

import { m } from "@/paraglide/messages.js";

type ActivityMetricsCardProps = {
  api: Pick<import("@/lib/tauri-metrics").MetricsApi, "activityMetrics">;
  activityId: string;
};

export function ActivitySummary({ result }: { result: MetricResult }) {
  return (
    <section
      aria-label={m.activities_summary_label()}
      className="rounded-3xl border border-white/10 bg-white/[0.035] p-5"
    >
      <h2 className="text-lg font-bold">{m.activities_summary_title()}</h2>
      <div className="mt-3 max-w-sm">
        <MetricRow result={result} />
      </div>
    </section>
  );
}

export function ActivityMetricsCard({
  api,
  activityId,
}: ActivityMetricsCardProps) {
  const metrics = useQuery({
    queryKey: ["activity-metrics", activityId],
    queryFn: () => api.activityMetrics(activityId),
    networkMode: "always",
  });

  if (metrics.isPending) {
    return (
      <p role="status" className="text-sm text-stone-400">
        {m.activities_metrics_loading()}
      </p>
    );
  }
  if (metrics.isError || metrics.data === null) {
    return (
      <p className="text-sm text-stone-400">
        {m.activities_metrics_unavailable()}
      </p>
    );
  }

  const report = metrics.data;
  const metricResults: MetricResult[] = [
    report.averagePace,
    report.trimp,
    report.rpeLoad,
    report.cadence,
    report.efficiencyFactor,
    report.cardiacCost,
    report.hrDecoupling,
    report.fastestRecordedLap,
    ...(report.reconstructedDistance ? [report.reconstructedDistance] : []),
    report.grade,
    report.gapPace,
    ...report.durationEfforts,
  ];
  const availableMetrics = metricResults.filter(
    (result) => result.value !== null,
  );
  const unavailableMetrics = metricResults.filter(
    (result) => result.value === null,
  );
  const technicalDetails = [
    ...metricResults.map((result, index) => ({
      key: `metric:${metricKey(result, index)}`,
      label: metricLabel(result),
      detail: `${m.activities_method_version({
        method: result.provenance.method,
        version: result.provenance.methodVersion,
      })}${result.origin !== "calculated" ? ` · ${result.origin}` : ""}`,
    })),
    ...report.sourceMetadata.map((item) => ({
      key: `source:${item.key}`,
      label: item.label,
      detail: m.activities_method_version({
        method: item.provenance.method,
        version: item.provenance.methodVersion,
      }),
    })),
  ];
  return (
    <section aria-label={m.activities_metrics_label()} className="space-y-4">
      <header>
        <h2 className="text-lg font-bold">{m.activities_metrics_title()}</h2>
      </header>
      {report.sourceMetadata.length > 0 ? (
        <RecordedFitSummary metadata={report.sourceMetadata} />
      ) : null}
      <FitTrainingSummary report={report} />
      {report.zoneDistribution ? (
        <ZoneDistribution report={report} />
      ) : (
        <p className="text-sm text-stone-400">
          {m.activities_zones_missing_profile()}
        </p>
      )}
      <h3 className="text-base font-bold">
        {m.activities_calculated_metrics_title()}
      </h3>
      {availableMetrics.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {availableMetrics.map((result, index) => (
            <MetricRow key={metricKey(result, index)} result={result} />
          ))}
        </div>
      ) : null}
      {unavailableMetrics.length > 0 ? (
        <details className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
          <summary className="cursor-pointer text-sm font-semibold text-stone-300">
            {m.activities_unavailable_metrics_count({
              count: unavailableMetrics.length,
            })}
          </summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {unavailableMetrics.map((result, index) => (
              <MetricRow key={metricKey(result, index)} result={result} />
            ))}
          </div>
        </details>
      ) : null}
      {report.sourceMetadata.length > 0 ? (
        <SourceMetadataList metadata={report.sourceMetadata} />
      ) : null}
      <details className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
        <summary className="cursor-pointer text-sm font-semibold">
          {m.common_technical_details()}
        </summary>
        <dl className="mt-3 grid gap-2 sm:grid-cols-2">
          {technicalDetails.map((entry) => (
            <div key={entry.key} className="min-w-0">
              <dt className="text-xs text-stone-500">{entry.label}</dt>
              <dd className="text-xs text-stone-300">{entry.detail}</dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}

function metricKey(result: MetricResult, index: number): string {
  return `${result.metric}:${result.coverage?.coveredSeconds ?? "none"}:${index}`;
}

const FLAG_LABELS: Record<MetricQualityFlag, () => string> = {
  insufficient_coverage: m.activities_flag_insufficient_coverage,
  assumed_unpaused_timeline: m.activities_flag_assumed_unpaused_timeline,
  reconstructed_inputs: m.activities_flag_reconstructed_inputs,
  partial_history: m.activities_flag_partial_history,
  seeded_from_zero: m.activities_flag_seeded_from_zero,
  source_metadata: m.activities_flag_source_metadata,
  profile_incompatible: m.activities_flag_profile_incompatible,
};

function MetricRow({ result }: { result: MetricResult }) {
  const coverage = result.coverage
    ? m.activities_metric_coverage({
        value: formatDecimal(
          (result.coverage.coveredSeconds /
            Math.max(result.coverage.totalSeconds, 1)) *
            100,
          1,
        ),
      })
    : null;
  return (
    <article className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{metricLabel(result)}</h3>
        <p className="text-lg font-black">
          {result.value === null ? (
            <span className="text-sm font-medium text-stone-500">
              {m.activities_value_unavailable()}
            </span>
          ) : (
            formatValue(result)
          )}
        </p>
      </div>
      {coverage ? (
        <p className="mt-1 text-xs text-stone-400">{coverage}</p>
      ) : null}
      {result.qualityFlags.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1">
          {result.qualityFlags.map((flag) => (
            <li
              key={flag}
              className="rounded-full border border-amber-300/30 bg-amber-300/5 px-2 py-0.5 text-[11px] text-amber-200"
            >
              {FLAG_LABELS[flag]?.() ?? m.activities_flag_unknown()}
            </li>
          ))}
        </ul>
      ) : null}
      {result.unavailableReason ? (
        <p className="mt-2 text-xs leading-5 text-stone-500">
          {result.value === null
            ? metricReason(result)
            : m.activities_metric_note({ reason: metricReason(result) })}
        </p>
      ) : null}
    </article>
  );
}

function RecordedFitSummary({ metadata }: { metadata: SourceMetadata[] }) {
  const number = (key: string) => sourceNumber(metadata, key);
  const calories = number("total_calories");
  const ascent = number("total_ascent");
  const descent = number("total_descent");
  const minimumHeartRate = number("min_heart_rate");
  const averageHeartRate = number("avg_heart_rate");
  const maximumHeartRate = number("max_heart_rate");
  const averageSpeed = number("enhanced_avg_speed");
  const maximumSpeed = number("enhanced_max_speed");
  const minimumAltitude = number("enhanced_min_altitude");
  const averageAltitude = number("enhanced_avg_altitude");
  const maximumAltitude = number("enhanced_max_altitude");
  const averageCadence = number("avg_running_cadence");
  const maximumCadence = number("max_running_cadence");
  const averageStepLength = number("avg_step_length");
  const totalStrides = number("total_strides");
  const facts = [
    calories === null
      ? null
      : [
          m.activities_fact_calories(),
          m.activities_value_calories({ value: formatInteger(calories) }),
        ],
    ascent === null && descent === null
      ? null
      : [
          m.activities_fact_elevation(),
          `${ascent === null ? m.activities_value_unavailable() : m.activities_value_elevation_gain({ value: formatInteger(ascent) })} / ${descent === null ? m.activities_value_unavailable() : m.activities_value_elevation_loss({ value: formatInteger(descent) })}`,
        ],
    minimumHeartRate === null &&
    averageHeartRate === null &&
    maximumHeartRate === null
      ? null
      : [
          m.activities_fact_heart_rate(),
          `${optionalInteger(minimumHeartRate)} / ${optionalInteger(averageHeartRate)} / ${optionalInteger(maximumHeartRate)} ${m.activities_unit_bpm()}`,
        ],
    averageSpeed === null && maximumSpeed === null
      ? null
      : [
          m.activities_fact_pace(),
          `${optionalPace(averageSpeed)} / ${optionalPace(maximumSpeed)} ${m.activities_unit_min_per_km()}`,
        ],
    minimumAltitude === null &&
    averageAltitude === null &&
    maximumAltitude === null
      ? null
      : [
          m.activities_fact_altitude(),
          `${optionalInteger(minimumAltitude)} / ${optionalInteger(averageAltitude)} / ${optionalInteger(maximumAltitude)} ${m.activities_unit_m()}`,
        ],
    averageCadence === null && maximumCadence === null
      ? null
      : [
          m.activities_fact_cadence(),
          `${optionalInteger(averageCadence)} / ${optionalInteger(maximumCadence)} ${m.activities_unit_strides_per_min()}`,
        ],
    averageStepLength === null
      ? null
      : [
          m.activities_fact_stride_length(),
          `${formatInteger(averageStepLength / 10)} ${m.activities_unit_cm()}`,
        ],
    totalStrides === null
      ? null
      : [
          m.activities_fact_total_strides(),
          `${formatInteger(totalStrides)} ${m.activities_unit_strides()}`,
        ],
  ].filter((fact): fact is [string, string] => fact !== null);
  if (facts.length === 0) return null;

  return (
    <section aria-label={m.activities_fit_summary_title()}>
      <h3 className="text-base font-bold">
        {m.activities_fit_summary_title()}
      </h3>
      <dl className="mt-3 grid gap-2 sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div
            key={label}
            className="rounded-2xl border border-white/10 bg-white/[0.035] p-3"
          >
            <dt className="text-xs text-stone-400">{label}</dt>
            <dd className="mt-1 text-base font-bold">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function FitTrainingSummary({ report }: { report: ActivityMetricsReport }) {
  const aerobic = sourceNumber(report.sourceMetadata, "total_training_effect");
  const anaerobic = sourceNumber(
    report.sourceMetadata,
    "total_anaerobic_training_effect",
  );
  const load = sourceNumber(report.sourceMetadata, "training_load_peak");
  const vendorZones = sourceNumbers(report.sourceMetadata, "time_in_hr_zone");
  if (aerobic === null && anaerobic === null && load === null && !vendorZones) {
    return null;
  }
  const effectMaximum = Math.max(aerobic ?? 0, anaerobic ?? 0, 1);

  return (
    <section aria-label={m.activities_training_summary_title()}>
      <h3 className="text-base font-bold">
        {m.activities_training_summary_title()}
      </h3>
      {aerobic !== null || anaerobic !== null ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {aerobic !== null ? (
            <TrainingEffectMeter
              label={m.activities_training_effect_aerobic()}
              value={aerobic}
              maximum={effectMaximum}
              color="#a3e635"
            />
          ) : null}
          {anaerobic !== null ? (
            <TrainingEffectMeter
              label={m.activities_training_effect_anaerobic()}
              value={anaerobic}
              maximum={effectMaximum}
              color="#fb923c"
            />
          ) : null}
        </div>
      ) : null}
      {load !== null ? (
        <p className="mt-3 rounded-2xl border border-white/10 bg-white/[0.035] p-3 font-bold">
          {m.activities_training_load({ value: formatInteger(load) })}
        </p>
      ) : null}
      {vendorZones ? (
        <VendorZoneDistribution
          seconds={vendorZones}
          activitySeconds={report.activityElapsedSeconds}
        />
      ) : null}
    </section>
  );
}

function TrainingEffectMeter({
  label,
  value,
  maximum,
  color,
}: {
  label: string;
  value: number;
  maximum: number;
  color: string;
}) {
  return (
    <article className="rounded-2xl border border-white/10 bg-white/[0.035] p-3">
      <div className="flex justify-between gap-3 text-sm">
        <span>{label}</span>
        <strong>{formatDecimal(value, 1)}</strong>
      </div>
      <meter
        aria-label={`${label} ${formatDecimal(value, 1)}`}
        className="mt-2 h-3 w-full"
        min={0}
        max={maximum}
        value={value}
        style={{ accentColor: color }}
      />
    </article>
  );
}

function VendorZoneDistribution({
  seconds,
  activitySeconds,
}: {
  seconds: number[];
  activitySeconds: number;
}) {
  const colors = [
    "#57534e",
    "#38bdf8",
    "#a3e635",
    "#facc15",
    "#fb923c",
    "#fb7185",
  ];
  const classifiedSeconds = seconds.reduce((sum, value) => sum + value, 0);
  const denominator = Math.max(activitySeconds, classifiedSeconds, 1);
  const unclassifiedSeconds = Math.max(0, activitySeconds - classifiedSeconds);
  return (
    <div className="mt-4">
      <h4 className="text-sm font-semibold">
        {m.activities_watch_zones_title()}
      </h4>
      <div
        role="img"
        aria-label={m.activities_watch_zones_title()}
        className="mt-2 flex h-5 overflow-hidden rounded-full bg-stone-800"
      >
        {seconds.map((value, index) => (
          <span
            key={index}
            aria-hidden="true"
            style={{
              backgroundColor: colors[index] ?? "#78716c",
              width: `${(value / denominator) * 100}%`,
            }}
          />
        ))}
        {unclassifiedSeconds > 0 ? (
          <span
            aria-hidden="true"
            className="bg-stone-800"
            style={{ width: `${(unclassifiedSeconds / denominator) * 100}%` }}
          />
        ) : null}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-stone-400">
        {seconds.map((value, index) => (
          <li key={index}>
            {m.activities_zone_bin({
              number: index + 1,
              duration: formatDuration(value),
            })}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-stone-500">
        {m.activities_watch_zones_note()}
      </p>
    </div>
  );
}

function sourceNumber(metadata: SourceMetadata[], key: string): number | null {
  const value = metadata.find((item) => item.key === key)?.value;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function sourceNumbers(
  metadata: SourceMetadata[],
  key: string,
): number[] | null {
  const value = metadata.find((item) => item.key === key)?.value;
  return Array.isArray(value) && value.every(Number.isFinite) ? value : null;
}

function formatInteger(value: number): string {
  return Math.round(value).toLocaleString(formattingLocale());
}

function optionalInteger(value: number | null): string {
  return value === null
    ? m.activities_value_unavailable()
    : formatInteger(value);
}

function optionalPace(speedMps: number | null): string {
  return speedMps === null || !Number.isFinite(speedMps) || speedMps <= 0
    ? m.activities_value_unavailable()
    : paceMinutesSeconds(1_000 / speedMps);
}

function paceMinutesSeconds(secondsPerKm: number): string {
  const seconds = Math.round(secondsPerKm);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function SourceMetadataList({ metadata }: { metadata: SourceMetadata[] }) {
  return (
    <details className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
      <summary className="cursor-pointer text-sm font-semibold">
        {m.activities_source_fields_title()}
      </summary>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {metadata.map((item) => (
          <li
            key={item.key}
            className="rounded-2xl border border-white/10 bg-white/[0.02] p-3"
          >
            <p className="text-xs font-semibold text-stone-300">{item.label}</p>
            <p className="mt-1 text-sm text-stone-100">
              {formatSourceMetadataValue(item.value)}
              {item.unit ? ` ${item.unit}` : ""}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}

function formatSourceMetadataValue(value: number | number[]): string {
  return Array.isArray(value)
    ? value.map((item) => formatDecimal(item, 1)).join(" / ")
    : formatDecimal(value, 1);
}

function formatValue(result: MetricResult): string {
  if (result.unit === "s/km" || result.unit === "m/s") {
    const paceOrSpeed = result.value;
    if (
      paceOrSpeed == null ||
      !Number.isFinite(paceOrSpeed) ||
      paceOrSpeed <= 0
    ) {
      return m.activities_value_unavailable();
    }
    const secondsPerKm =
      result.unit === "m/s" ? 1_000 / paceOrSpeed : paceOrSpeed;
    return m.common_pace({ value: `${paceMinutesSeconds(secondsPerKm)}` });
  }
  if (result.unit === "m") {
    return m.common_distance_km({
      value: formatDecimal((result.value ?? 0) / 1000, 2),
    });
  }
  if (result.unit === "%") {
    return `${formatDecimal(result.value ?? 0, 1)}%`;
  }
  return `${formatDecimal(result.value ?? 0, 1)} ${metricUnit(result.unit)}`;
}

function ZoneDistribution({ report }: { report: ActivityMetricsReport }) {
  const zones = report.zoneDistribution ?? [];
  const total = report.activityElapsedSeconds;
  if (total <= 0) {
    return (
      <p className="text-sm text-stone-400">{m.activities_zones_no_time()}</p>
    );
  }
  const classifiedSeconds = zones.reduce(
    (sum, bucket) => sum + bucket.seconds,
    0,
  );
  const unclassifiedSeconds = Math.max(0, total - classifiedSeconds);
  const colors = ["#78716c", "#38bdf8", "#a3e635", "#fb923c", "#fb7185"];
  const percentages = zones.map((bucket) => (bucket.seconds / total) * 100);
  const slices = [
    ...percentages.map((percentage, index) => ({
      color: colors[index] ?? "#78716c",
      percentage,
    })),
    ...(unclassifiedSeconds > 0
      ? [
          {
            color: "#292524",
            percentage: (unclassifiedSeconds / total) * 100,
          },
        ]
      : []),
  ];
  let offset = 0;
  const stops = slices.map((slice) => {
    const start = offset;
    offset += slice.percentage;
    return `${slice.color} ${start}% ${offset}%`;
  });

  return (
    <div>
      <h3 className="text-sm font-semibold">{m.activities_zones_title()}</h3>
      <p className="mt-1 text-xs text-stone-500">
        {m.activities_zones_total_time({ duration: formatDuration(total) })}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-5">
        <div
          role="img"
          aria-label={m.activities_zones_chart_label()}
          className="size-36 shrink-0 rounded-full border border-white/10"
          style={{ background: `conic-gradient(${stops.join(", ")})` }}
        />
        <ul
          className="min-w-48 flex-1 space-y-2"
          aria-label={m.activities_zones_label()}
        >
          {zones.map((bucket, index) => (
            <li key={bucket.zone} className="flex items-center gap-2 text-xs">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: colors[index] ?? "#78716c" }}
              />
              <span className="mr-auto text-stone-300">
                {m.activities_zone_name({ number: bucket.zone })}
              </span>
              <span className="font-semibold text-stone-100">
                {formatDecimal(percentages[index] ?? 0, 1)}%
              </span>
              <span className="w-12 text-right text-stone-400">
                {formatDuration(bucket.seconds)}
              </span>
            </li>
          ))}
          {unclassifiedSeconds > 0 ? (
            <li className="flex items-center gap-2 text-xs">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-stone-800"
              />
              <span className="mr-auto text-stone-300">
                {m.activities_zone_unclassified()}
              </span>
              <span className="font-semibold text-stone-100">
                {formatDecimal((unclassifiedSeconds / total) * 100, 1)}%
              </span>
              <span className="w-12 text-right text-stone-400">
                {formatDuration(unclassifiedSeconds)}
              </span>
            </li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}

function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}
