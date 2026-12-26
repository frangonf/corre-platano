import { formatDecimal } from "@/lib/locale";

import { invoke } from "@tauri-apps/api/core";

import { m } from "@/paraglide/messages.js";

export type MetricOrigin = "recorded" | "calculated" | "estimated";

export type MetricProvenance = {
  method: string;
  methodVersion: string;
  inputs: string[];
};

export type MetricCoverage = {
  coveredSeconds: number;
  totalSeconds: number;
};

export type MetricQualityFlag =
  | "insufficient_coverage"
  | "assumed_unpaused_timeline"
  | "reconstructed_inputs"
  | "partial_history"
  | "seeded_from_zero"
  | "source_metadata"
  | "profile_incompatible";

export type MetricResult = {
  metric: string;
  label: string;
  unit: string;
  origin: MetricOrigin;
  value: number | null;
  provenance: MetricProvenance;
  coverage: MetricCoverage | null;
  qualityFlags: MetricQualityFlag[];
  unavailableReason: string | null;
  issue?: MetricIssue | null;
};

export type ZoneBucket = {
  zone: number;
  seconds: number;
};

export type SourceMetadata = {
  key: string;
  label: string;
  value: number | number[];
  unit: string | null;
  origin: MetricOrigin;
  provenance: MetricProvenance;
};

export type ActivityMetricsReport = {
  activityId: string;
  activityElapsedSeconds: number;
  profileEffectiveDate: string | null;
  zoneDistribution: ZoneBucket[] | null;
  averagePace: MetricResult;
  cadenceUnit: string | null;
  sourceMetadata: SourceMetadata[];
  trimp: MetricResult;
  rpeLoad: MetricResult;
  cadence: MetricResult;
  efficiencyFactor: MetricResult;
  cardiacCost: MetricResult;
  hrDecoupling: MetricResult;
  fastestRecordedLap: MetricResult;
  reconstructedDistance: MetricResult | null;
  grade: MetricResult;
  gapPace: MetricResult;
  durationEfforts: MetricResult[];
};

export type CadenceUnit = "steps" | "strides";

export type AthleteProfileEntry = {
  effectiveDate: string;
  restingHrBpm: number;
  maxHrBpm: number;
  zone1MaxBpm: number;
  zone2MaxBpm: number;
  zone3MaxBpm: number;
  zone4MaxBpm: number;
  cadenceUnit: CadenceUnit;
};

export type LoadSeed = {
  method: LoadMethod | "unassigned";
  effectiveDate: string;
  ctl: number;
  atl: number;
};

export type DayKind = "no_entry" | "known_partial" | "full";

export type DailyLoadRow = {
  localDate: string;
  load: number;
  ctl: number;
  atl: number;
  tsb: number;
  dayKind: DayKind;
};

export type DailySeries = {
  method: string;
  methodVersion: string;
  rows: DailyLoadRow[];
  seededFromZero: boolean;
};

export type RecentActivitySportSummary = {
  sport: string;
  activityCount: number;
  distanceM: number | null;
  durationSeconds: number | null;
  missingDistanceCount: number;
  missingDurationCount: number;
};

export type RecentActivitySummary = {
  startDate: string;
  endDate: string;
  activityCount: number;
  sports: RecentActivitySportSummary[];
};

export type ChartChannel =
  "pace" | "heart_rate" | "elevation" | "cadence" | "stride_length";

export type ChartGapKind = "sensor" | "timer_pause";

export type ChartGap = {
  startElapsedSeconds: number;
  endElapsedSeconds: number;
  kind: ChartGapKind;
  channels: ChartChannel[];
};

export type ActivityChartPoint = {
  elapsedSeconds: number;
  paceSecondsPerKm: number | null;
  heartRateBpm: number | null;
  elevationM: number | null;
  cadence: number | null;
  strideLengthCm?: number | null;
};

export type ActivityChartLapMarker = {
  ordinal: number;
  startElapsedSeconds: number | null;
  endElapsedSeconds: number | null;
};

export type ChartChannelSummary = {
  channel: ChartChannel;
  mean: number;
  minimum: number;
  maximum: number;
  sourceSampleCount: number;
};

export type ChartHistogramBin = {
  lowerBound: number;
  upperBound: number;
  seconds: number;
};

export type ChartHistogram = {
  channel: ChartChannel;
  unit: string;
  bins: ChartHistogramBin[];
  acceptedSeconds: number;
};

export const DEFAULT_CHART_MAX_POINTS = 2_400;

export type ActivityChartData = {
  activityId: string;
  sourceSessionId: string;
  durationSeconds: number;
  points: ActivityChartPoint[];
  gaps: ChartGap[];
  laps: ActivityChartLapMarker[];
  summaries: ChartChannelSummary[];
  histograms: ChartHistogram[];
  sourceSampleCount: number;
  displaySampleCount: number;
  downsampled: boolean;
  maxPoints: number;
  paceBasis: string;
  cadenceUnit: string | null;
  cadenceOrigin: MetricOrigin | null;
  provenance: MetricProvenance;
};

export type ActivitySegmentMetricsReport = {
  activityId: string;
  startElapsedSeconds: number;
  endElapsedSeconds: number;
  efficiencyFactor: MetricResult;
  hrDecoupling: MetricResult;
};

export type ChartTimeRange = {
  startElapsedSeconds: number;
  endElapsedSeconds: number;
};

export type ActivityChartHandle = {
  reset: () => void;
  setCursorElapsed?: (elapsedSeconds: number | undefined) => void;
  destroy: () => void;
};

export type ActivityMetricChartHandle = {
  destroy: () => void;
};

export type ActivityMetricChartFactory = (
  element: HTMLElement,
  data: ActivityChartData,
  channel: ChartChannel,
) => ActivityMetricChartHandle;

export type ActivityChartFactoryOptions = {
  channels: ChartChannel[];
  highlightedRange?: ChartTimeRange | undefined;
  onScrub: (elapsedSeconds: number | null) => void;
  onRangeSelect: (
    startElapsedSeconds: number,
    endElapsedSeconds: number,
  ) => void;
};

export type ActivityChartFactory = (
  element: HTMLElement,
  data: ActivityChartData,
  options: ActivityChartFactoryOptions,
) => ActivityChartHandle;

export type LoadMethod = "hr-reserve-trimp" | "session-rpe";

export type MetricsApi = {
  profileHistory: () => Promise<AthleteProfileEntry[]>;
  upsertProfileEntry: (entry: AthleteProfileEntry) => Promise<number>;
  deleteProfileEntry: (effectiveDate: string) => Promise<number>;
  loadSeed: (method: LoadSeed["method"]) => Promise<LoadSeed | null>;
  upsertLoadSeed: (seed: LoadSeed) => Promise<number>;
  clearLoadSeed: (method: LoadSeed["method"]) => Promise<number>;
  activityMetrics: (
    activityId: string,
  ) => Promise<ActivityMetricsReport | null>;
  activityChartData: (
    activityId: string,
    maxPoints?: number,
  ) => Promise<ActivityChartData | null>;
  activitySegmentMetrics: (
    activityId: string,
    range: ChartTimeRange,
  ) => Promise<ActivitySegmentMetricsReport | null>;
  dailySeries: (method?: LoadMethod) => Promise<DailySeries>;
  recentActivitySummary: () => Promise<RecentActivitySummary>;
};

export const tauriMetrics: MetricsApi = {
  profileHistory: () => invoke("profile_history"),
  upsertProfileEntry: (entry) => invoke("upsert_profile_entry", { entry }),
  deleteProfileEntry: (effectiveDate) =>
    invoke("delete_profile_entry", { effectiveDate }),
  loadSeed: (method) => invoke("load_seed", { method }),
  upsertLoadSeed: (seed) => invoke("upsert_load_seed", { seed }),
  clearLoadSeed: (method) => invoke("clear_load_seed", { method }),
  activityMetrics: (activityId) => invoke("activity_metrics", { activityId }),
  activityChartData: (activityId, maxPoints) =>
    invoke("activity_chart_data", { activityId, maxPoints }),
  activitySegmentMetrics: (activityId, range) =>
    invoke("activity_segment_metrics", {
      activityId,
      startElapsedSeconds: range.startElapsedSeconds,
      endElapsedSeconds: range.endElapsedSeconds,
    }),
  dailySeries: (method) => invoke("daily_series", { method }),
  recentActivitySummary: () => invoke("recent_activity_summary"),
};

export const LOAD_METHOD_LABELS: Record<LoadMethod, string> = {
  "hr-reserve-trimp": m.today_load_method_hr_reserve_trimp(),
  "session-rpe": m.today_load_method_session_rpe(),
};

export const DAY_KIND_LABELS: Record<DayKind, string> = {
  no_entry: m.today_day_kind_no_entry(),
  known_partial: m.today_day_kind_known_partial(),
  full: m.today_day_kind_full(),
};

/** Registry headings for the Rust metric identifiers. */
export const METRIC_LABELS: Record<string, () => string> = {
  average_cadence: m.activities_metric_average_cadence,
  average_pace: m.activities_metric_average_pace,
  cardiac_cost: m.activities_metric_cardiac_cost,
  duration_effort: m.activities_metric_duration_effort,
  efficiency_factor: m.activities_metric_efficiency_factor,
  fastest_recorded_lap: m.activities_metric_fastest_recorded_lap,
  gap_pace: m.activities_metric_gap_pace,
  grade: m.activities_metric_grade,
  hr_decoupling: m.activities_metric_hr_decoupling,
  hr_reserve_trimp: m.activities_metric_hr_reserve_trimp,
  reconstructed_distance: m.activities_metric_reconstructed_distance,
  session_rpe_load: m.activities_metric_session_rpe_load,
};

/** A future metric must not leak its backend heading into the UI. */
export function metricLabel(
  result: Pick<MetricResult, "label" | "metric">,
): string {
  return METRIC_LABELS[result.metric]?.() ?? m.activities_metric_unknown();
}

const ISSUE_LABELS = {
  no_reconstruction: m.activities_reason_no_reconstruction,
  grade_ineligible: m.activities_reason_grade_ineligible,
  no_altitude: m.activities_reason_no_altitude,
  gap_ineligible: m.activities_reason_gap_ineligible,
  no_grade: m.activities_reason_no_grade,
  invalid_energy: m.activities_reason_invalid_energy,
  no_distance: m.activities_reason_no_distance,
  no_time: m.activities_reason_no_time,
  invalid_speed: m.activities_reason_invalid_speed,
  no_timeline: m.activities_reason_no_timeline,
  paused: m.activities_reason_paused,
  no_overlap: m.activities_reason_no_overlap,
  invalid_heart_rate: m.activities_reason_invalid_heart_rate,
  missing_distance: m.activities_reason_missing_distance,
  no_heart_rate: m.activities_reason_no_heart_rate,
  incomplete_heart_rate: m.activities_reason_incomplete_heart_rate,
  half_missing: m.activities_reason_half_missing,
  half_coverage: m.activities_reason_half_coverage,
  half_heart_rate: m.activities_reason_half_heart_rate,
  first_efficiency: m.activities_reason_first_efficiency,
  running_only: m.activities_reason_running_only,
  no_lap: m.activities_reason_no_lap,
  records_ineligible: m.activities_reason_records_ineligible,
  no_cadence_unit: m.activities_reason_no_cadence_unit,
  no_cadence: m.activities_reason_no_cadence,
  cadence_sport: m.activities_reason_cadence_sport,
  no_profile: m.activities_reason_no_profile,
  profile_range: m.activities_reason_profile_range,
  no_rpe: m.activities_reason_no_rpe,
  no_duration: m.activities_reason_no_duration,
  pace_distance: m.activities_reason_pace_distance,
  pace_time: m.activities_reason_pace_time,
} as const;

type MetricIssue =
  | { code: keyof typeof ISSUE_LABELS }
  | { code: "short_segment"; seconds: number }
  | { code: "low_coverage"; percent: number }
  | { code: "no_window"; seconds: number }
  | { code: "residual"; session: number; lap: number };

export function metricReason(result: MetricResult): string {
  const issue = result.issue;
  if (!issue) return m.activities_reason_unknown();
  switch (issue.code) {
    case "short_segment":
      return m.activities_reason_short_segment({
        seconds: formatDecimal(issue.seconds, 0),
      });
    case "low_coverage":
      return m.activities_reason_low_coverage({
        percent: formatDecimal(issue.percent, 1),
      });
    case "no_window":
      return m.activities_reason_no_window({
        seconds: formatDecimal(issue.seconds, 0),
      });
    case "residual":
      return m.activities_reason_residual({
        session: formatDecimal(issue.session, 1, true),
        lap: formatDecimal(issue.lap, 1, true),
      });
    default:
      return ISSUE_LABELS[issue.code]?.() ?? m.activities_reason_unknown();
  }
}
