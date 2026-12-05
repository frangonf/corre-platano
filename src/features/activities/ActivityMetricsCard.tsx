import type {
  ActivityMetricsReport,
  MetricResult,
  SourceMetadata,
} from "@/lib/tauri-metrics";
import { useQuery } from "@tanstack/react-query";

type ActivityMetricsCardProps = {
  api: Pick<import("@/lib/tauri-metrics").MetricsApi, "activityMetrics">;
  activityId: string;
};

export function ActivitySummary({ result }: { result: MetricResult }) {
  return (
    <section
      aria-label="Activity summary"
      className="rounded-3xl border border-lime-300/20 bg-lime-300/5 p-5"
    >
      <h2 className="text-lg font-bold">Summary</h2>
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
        Loading metrics…
      </p>
    );
  }
  if (metrics.isError || metrics.data === null) {
    return (
      <p className="text-sm text-stone-400">
        Metrics are unavailable for this activity.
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
  return (
    <section aria-label="Deterministic metrics" className="space-y-4">
      <header>
        <h2 className="text-lg font-bold">Metrics</h2>
        <p className="mt-1 text-xs text-stone-500">
          Every value carries its method, version, coverage and unavailable
          reasons. Nothing is invented to fill a chart.
        </p>
      </header>
      {report.sourceMetadata.length > 0 ? (
        <RecordedFitSummary metadata={report.sourceMetadata} />
      ) : null}
      <FitTrainingSummary report={report} />
      {report.zoneDistribution ? (
        <ZoneDistribution report={report} />
      ) : (
        <p className="text-sm text-stone-400">
          Zone distribution needs an effective athlete profile with configured
          boundaries.
        </p>
      )}
      <h3 className="text-base font-bold">Calculated metrics</h3>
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
            Unavailable metrics ({unavailableMetrics.length})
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
    </section>
  );
}

function metricKey(result: MetricResult, index: number): string {
  return `${result.metric}:${result.coverage?.coveredSeconds ?? "none"}:${index}`;
}

const FLAG_LABELS: Record<string, string> = {
  insufficient_coverage: "partial coverage",
  assumed_unpaused_timeline: "assumed unpaused timeline",
  reconstructed_inputs: "reconstructed inputs",
  partial_history: "partial history",
  seeded_from_zero: "zero-history seed",
  source_metadata: "source metadata",
  profile_incompatible: "profile-incompatible HR",
};

function MetricRow({ result }: { result: MetricResult }) {
  const coverage = result.coverage
    ? `${((result.coverage.coveredSeconds / Math.max(result.coverage.totalSeconds, 1)) * 100).toFixed(1)}% coverage`
    : null;
  return (
    <article className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{result.label}</h3>
        <p className="text-lg font-black">
          {result.value === null ? (
            <span className="text-sm font-medium text-stone-500">
              Unavailable
            </span>
          ) : (
            formatValue(result)
          )}
        </p>
      </div>
      <p className="mt-1 text-xs text-stone-500">
        {result.provenance.method} v{result.provenance.methodVersion}
        {result.origin !== "calculated" ? ` · ${result.origin}` : ""}
      </p>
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
              {FLAG_LABELS[flag] ?? flag}
            </li>
          ))}
        </ul>
      ) : null}
      {result.unavailableReason ? (
        <p className="mt-2 text-xs leading-5 text-stone-500">
          {result.value === null
            ? result.unavailableReason
            : `Note: ${result.unavailableReason}`}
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
    calories === null ? null : ["Calories", `${formatInteger(calories)} kcal`],
    ascent === null && descent === null
      ? null
      : [
          "Elevation gain / loss",
          `${ascent === null ? "Unavailable" : `+${formatInteger(ascent)} m`} / ${descent === null ? "Unavailable" : `−${formatInteger(descent)} m`}`,
        ],
    minimumHeartRate === null &&
    averageHeartRate === null &&
    maximumHeartRate === null
      ? null
      : [
          "Heart rate · min / mean / max",
          `${optionalInteger(minimumHeartRate)} / ${optionalInteger(averageHeartRate)} / ${optionalInteger(maximumHeartRate)} bpm`,
        ],
    averageSpeed === null && maximumSpeed === null
      ? null
      : [
          "Speed · mean / max",
          `${optionalFixed(averageSpeed, 2)} / ${optionalFixed(maximumSpeed, 2)} m/s`,
        ],
    minimumAltitude === null &&
    averageAltitude === null &&
    maximumAltitude === null
      ? null
      : [
          "Altitude · min / mean / max",
          `${optionalInteger(minimumAltitude)} / ${optionalInteger(averageAltitude)} / ${optionalInteger(maximumAltitude)} m`,
        ],
    averageCadence === null && maximumCadence === null
      ? null
      : [
          "Cadence · mean / max",
          `${optionalInteger(averageCadence)} / ${optionalInteger(maximumCadence)} strides/min`,
        ],
    averageStepLength === null
      ? null
      : ["Stride length · mean", `${formatInteger(averageStepLength / 10)} cm`],
    totalStrides === null
      ? null
      : [
          "FIT-reported total strides",
          `${formatInteger(totalStrides)} strides`,
        ],
  ].filter((fact): fact is [string, string] => fact !== null);
  if (facts.length === 0) return null;

  return (
    <section aria-label="Recorded FIT summary">
      <h3 className="text-base font-bold">Recorded FIT summary</h3>
      <p className="mt-1 text-xs text-stone-500">
        Session values reported by the FIT source; stream-derived charts remain
        separate.
      </p>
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
      {totalStrides !== null ? (
        <p className="mt-2 text-xs text-amber-200">
          The FIT field name is retained because this exporter’s stride/step
          semantics have not been independently verified.
        </p>
      ) : null}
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
    <section aria-label="FIT training summary">
      <h3 className="text-base font-bold">FIT training summary</h3>
      <p className="mt-1 text-xs text-stone-500">
        Vendor-reported values remain separate from configured zones and local
        training load.
      </p>
      {aerobic !== null || anaerobic !== null ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {aerobic !== null ? (
            <TrainingEffectMeter
              label="Aerobic Training Effect"
              value={aerobic}
              maximum={effectMaximum}
              color="#a3e635"
            />
          ) : null}
          {anaerobic !== null ? (
            <TrainingEffectMeter
              label="Anaerobic Training Effect"
              value={anaerobic}
              maximum={effectMaximum}
              color="#fb923c"
            />
          ) : null}
        </div>
      ) : null}
      {load !== null ? (
        <p className="mt-3 rounded-2xl border border-white/10 bg-white/[0.035] p-3 font-bold">
          Training load {formatInteger(load)}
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
        <strong>{value.toFixed(1)}</strong>
      </div>
      <meter
        aria-label={`${label} ${value.toFixed(1)}`}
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
      <h4 className="text-sm font-semibold">Vendor heart-rate bins</h4>
      <div
        role="img"
        aria-label="Vendor heart-rate zone distribution"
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
            Bin {index + 1}: {formatDuration(value)}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-stone-500">
        FIT provides these vendor durations, but their heart-rate boundaries are
        unavailable.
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
  return Math.round(value).toLocaleString("en-US");
}

function optionalInteger(value: number | null): string {
  return value === null ? "Unavailable" : formatInteger(value);
}

function optionalFixed(value: number | null, digits: number): string {
  return value === null ? "Unavailable" : value.toFixed(digits);
}

function SourceMetadataList({ metadata }: { metadata: SourceMetadata[] }) {
  return (
    <details className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
      <summary className="cursor-pointer text-sm font-semibold">
        All retained FIT source fields
      </summary>
      <p className="mt-2 text-xs leading-5 text-stone-500">
        FIT-reported values are shown as recorded. They are not relabeled as
        configured zones, local TRIMP or normalized load.
      </p>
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
            <p className="mt-1 text-[11px] text-stone-500">
              {item.provenance.method} v{item.provenance.methodVersion}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}

function formatSourceMetadataValue(value: number | number[]): string {
  return Array.isArray(value)
    ? value.map((item) => item.toFixed(1)).join(" / ")
    : value.toFixed(1);
}

function formatValue(result: MetricResult): string {
  if (result.unit === "s/km") {
    const seconds = Math.round(result.value ?? 0);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} /km`;
  }
  if (result.unit === "m") {
    return `${((result.value ?? 0) / 1000).toFixed(2)} km`;
  }
  if (result.unit === "m/s") {
    return `${(result.value ?? 0).toFixed(2)} m/s`;
  }
  if (result.unit === "%") {
    return `${(result.value ?? 0).toFixed(1)}%`;
  }
  return `${(result.value ?? 0).toFixed(1)} ${result.unit}`;
}

function ZoneDistribution({ report }: { report: ActivityMetricsReport }) {
  const zones = report.zoneDistribution ?? [];
  const total = report.activityElapsedSeconds;
  if (total <= 0) {
    return (
      <p className="text-sm text-stone-400">
        No elapsed activity time is available for zone percentages.
      </p>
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
      <h3 className="text-sm font-semibold">Zone distribution (configured)</h3>
      <p className="mt-1 text-xs text-stone-500">
        Total elapsed time · {formatDuration(total)}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-5">
        <div
          role="img"
          aria-label="Heart-rate zone pie chart"
          className="size-36 shrink-0 rounded-full border border-white/10"
          style={{ background: `conic-gradient(${stops.join(", ")})` }}
        />
        <ul
          className="min-w-48 flex-1 space-y-2"
          aria-label="Zone distribution"
        >
          {zones.map((bucket, index) => (
            <li key={bucket.zone} className="flex items-center gap-2 text-xs">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: colors[index] ?? "#78716c" }}
              />
              <span className="mr-auto text-stone-300">Zone {bucket.zone}</span>
              <span className="font-semibold text-stone-100">
                {percentages[index]?.toFixed(1)}%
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
              <span className="mr-auto text-stone-300">Unclassified</span>
              <span className="font-semibold text-stone-100">
                {((unclassifiedSeconds / total) * 100).toFixed(1)}%
              </span>
              <span className="w-12 text-right text-stone-400">
                {formatDuration(unclassifiedSeconds)}
              </span>
            </li>
          ) : null}
        </ul>
      </div>
      <p className="mt-3 text-xs text-stone-500">
        Percentages use the full elapsed activity duration. Pauses and missing
        accepted heart-rate intervals remain unclassified.
      </p>
      {report.profileEffectiveDate ? (
        <p className="mt-2 text-xs text-stone-500">
          Profile effective {report.profileEffectiveDate}. Vendor zone bins stay
          separate source metadata.
        </p>
      ) : null}
    </div>
  );
}

function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}
