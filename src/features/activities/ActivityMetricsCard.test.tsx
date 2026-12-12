import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { metricReason, metricLabel } from "@/lib/tauri-metrics";
import type {
  ActivityMetricsReport,
  MetricsApi,
  MetricResult,
} from "@/lib/tauri-metrics";
import { m } from "@/paraglide/messages.js";

import { ActivityMetricsCard } from "./ActivityMetricsCard";

function result(overrides: Partial<MetricResult> = {}): MetricResult {
  return {
    metric: "test_metric",
    label: "Test metric",
    unit: "AU",
    origin: "calculated",
    value: 12.5,
    provenance: {
      method: "test-method",
      methodVersion: "1",
      inputs: ["activity:test"],
    },
    coverage: { coveredSeconds: 95, totalSeconds: 100 },
    qualityFlags: [],
    unavailableReason: null,
    ...overrides,
  };
}

function source(
  key: string,
  label: string,
  value: number | number[],
  unit: string | null,
) {
  return {
    key,
    label,
    value,
    unit,
    origin: "recorded" as const,
    provenance: {
      method: "fit-source-metadata",
      methodVersion: "fitparser",
      inputs: ["session:test"],
    },
  };
}

function report(): ActivityMetricsReport {
  const value = result();
  return {
    activityId: "fit:test:0",
    activityElapsedSeconds: 200,
    profileEffectiveDate: "2026-01-01",
    zoneDistribution: [
      { zone: 1, seconds: 30 },
      { zone: 2, seconds: 70 },
    ],
    averagePace: value,
    cadenceUnit: "strides",
    sourceMetadata: [
      source("total_calories", "FIT total calories", 420, "kcal"),
      source("total_ascent", "FIT total ascent", 25, "m"),
      source("total_descent", "FIT total descent", 45, "m"),
      source("min_heart_rate", "FIT minimum heart rate", 120, "bpm"),
      source("avg_heart_rate", "FIT average heart rate", 150, "bpm"),
      source("max_heart_rate", "FIT maximum heart rate", 170, "bpm"),
      source("enhanced_avg_speed", "FIT average speed", 3, "m/s"),
      source("enhanced_max_speed", "FIT maximum speed", 4.25, "m/s"),
      source("enhanced_min_altitude", "FIT minimum altitude", 120.4, "m"),
      source("enhanced_avg_altitude", "FIT average altitude", 135.8, "m"),
      source("enhanced_max_altitude", "FIT maximum altitude", 150.8, "m"),
      source("total_strides", "FIT-reported total strides", 6_000, "strides"),
      source(
        "avg_running_cadence",
        "FIT average running cadence",
        80,
        "strides/min",
      ),
      source(
        "max_running_cadence",
        "FIT maximum running cadence",
        90,
        "strides/min",
      ),
      source("avg_step_length", "FIT average step length", 1_050, "mm"),
      source(
        "time_in_hr_zone",
        "Vendor HR zone time",
        [0, 10, 20, 30, 40, 50],
        "s",
      ),
      source(
        "total_training_effect",
        "Vendor aerobic Training Effect",
        5,
        null,
      ),
      source(
        "total_anaerobic_training_effect",
        "Vendor anaerobic Training Effect",
        1.5,
        null,
      ),
      source("training_load_peak", "Vendor training load peak", 160, null),
    ],
    trimp: { ...value, metric: "hr_reserve_trimp", label: "HR-reserve TRIMP" },
    rpeLoad: {
      ...value,
      metric: "session_rpe_load",
      label: "Session-RPE load",
      value: null,
      unavailableReason: "no session RPE recorded",
      issue: { code: "no_rpe" },
      qualityFlags: ["insufficient_coverage"],
    },
    cadence: {
      ...value,
      metric: "average_cadence",
      label: "Average cadence",
      unit: "strides/min",
      value: 83,
    },
    efficiencyFactor: value,
    cardiacCost: value,
    hrDecoupling: value,
    fastestRecordedLap: value,
    reconstructedDistance: null,
    grade: value,
    gapPace: value,
    durationEfforts: [],
  };
}

function renderCard(api: Pick<MetricsApi, "activityMetrics">) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { networkMode: "always", retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ActivityMetricsCard api={api} activityId="fit:test:0" />
    </QueryClientProvider>,
  );
}

describe("activity metrics card", () => {
  it("renders values with provenance, coverage, zones and quality flags", async () => {
    const api = {
      activityMetrics: vi.fn().mockResolvedValue(report()),
    };
    renderCard(api);

    expect(
      await screen.findByRole("region", { name: m.activities_metrics_label() }),
    ).toBeVisible();
    expect(
      screen.getByText(m.activities_metric_hr_reserve_trimp(), {
        selector: "h3",
      }),
    ).toBeVisible();
    expect(screen.getAllByText("12.5 AU").length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(
        m.activities_method_version({ method: "test-method", version: "1" }),
      ).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText(m.activities_metric_coverage({ value: "95.0" }))
        .length,
    ).toBeGreaterThan(0);
    expect(screen.getByText(m.activities_zones_title())).toBeVisible();
    expect(
      screen.getByRole("img", { name: m.activities_zones_chart_label() }),
    ).toBeVisible();
    expect(screen.getByText("15.0%")).toBeVisible();
    expect(screen.getByText("35.0%")).toBeVisible();
    expect(screen.getByText(m.activities_zone_unclassified())).toBeVisible();
    expect(screen.getByText("50.0%")).toBeVisible();
    expect(
      screen.getByText(m.activities_zones_total_time({ duration: "3:20" })),
    ).toBeVisible();
  });

  it("uses structured metric explanations and local fallbacks", () => {
    expect(
      metricReason(result({ issue: { code: "low_coverage", percent: 84.23 } })),
    ).toBe(m.activities_reason_low_coverage({ percent: "84.2" }));
    expect(
      metricReason(
        result({ issue: { code: "residual", session: 1.04, lap: -2.2 } }),
      ),
    ).toBe(m.activities_reason_residual({ session: "+1.0", lap: "-2.2" }));
    expect(
      metricReason(result({ unavailableReason: "legacy diagnostic" })),
    ).toBe(m.activities_reason_unknown());
    expect(metricLabel(result())).toBe(m.activities_metric_unknown());
  });

  it("groups unavailable metric cards in a collapsed section", async () => {
    renderCard({ activityMetrics: vi.fn().mockResolvedValue(report()) });

    const summary = await screen.findByText(
      m.activities_unavailable_metrics_count({ count: 1 }),
    );
    const group = summary.closest("details");
    expect(group).not.toHaveAttribute("open");
    expect(
      screen.getByText(m.activities_metric_session_rpe_load(), {
        selector: "h3",
      }),
    ).not.toBeVisible();
    expect(
      screen.getByText(m.activities_flag_insufficient_coverage()),
    ).not.toBeVisible();
    expect(
      screen.getByText(m.activities_metric_hr_reserve_trimp(), {
        selector: "h3",
      }),
    ).toBeVisible();
  });

  it("shows Unavailable instead of a broken pace for non-positive speed", async () => {
    const value = result();
    renderCard({
      activityMetrics: vi.fn().mockResolvedValue({
        ...report(),
        gapPace: {
          ...value,
          metric: "gap_pace",
          label: "Grade-adjusted pace",
          unit: "m/s",
          value: 0,
        },
      }),
    });

    expect(
      await screen.findByRole("heading", {
        name: m.activities_metric_gap_pace(),
      }),
    ).toBeVisible();
    expect(
      screen.getAllByText(m.activities_value_unavailable()).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/Infinity|NaN/)).not.toBeInTheDocument();
  });

  it("shows all populated recorded FIT workout summaries", async () => {
    renderCard({ activityMetrics: vi.fn().mockResolvedValue(report()) });

    expect(
      await screen.findByRole("region", {
        name: m.activities_fit_summary_title(),
      }),
    ).toBeVisible();
    expect(
      screen.getByText(m.activities_value_calories({ value: "420" })),
    ).toBeVisible();
    expect(
      screen.getByText(
        `${m.activities_value_elevation_gain({ value: "25" })} / ${m.activities_value_elevation_loss({ value: "45" })}`,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(`120 / 150 / 170 ${m.activities_unit_bpm()}`),
    ).toBeVisible();
    expect(
      screen.getByText(`5:33 / 3:55 ${m.activities_unit_min_per_km()}`),
    ).toBeVisible();
    expect(
      screen.getByText(`120 / 136 / 151 ${m.activities_unit_m()}`),
    ).toBeVisible();
    expect(
      screen.getByText(`80 / 90 ${m.activities_unit_strides_per_min()}`),
    ).toBeVisible();
    expect(screen.getByText(`105 ${m.activities_unit_cm()}`)).toBeVisible();
    expect(
      screen.getByText(`6,000 ${m.activities_unit_strides()}`),
    ).toBeVisible();
  });

  it("preserves a populated FIT summary when its paired field is missing", async () => {
    renderCard({
      activityMetrics: vi.fn().mockResolvedValue({
        ...report(),
        sourceMetadata: [source("total_descent", "FIT total descent", 45, "m")],
      }),
    });

    expect(
      await screen.findByText(m.activities_fact_elevation()),
    ).toBeVisible();
    expect(
      screen.getByText(
        `${m.activities_value_unavailable()} / ${m.activities_value_elevation_loss({ value: "45" })}`,
      ),
    ).toBeVisible();
  });

  it("visualizes FIT training effects and vendor heart-rate bins separately", async () => {
    renderCard({ activityMetrics: vi.fn().mockResolvedValue(report()) });

    expect(
      await screen.findByRole("region", {
        name: m.activities_training_summary_title(),
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("meter", {
        name: `${m.activities_training_effect_aerobic()} 5.0`,
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("meter", {
        name: `${m.activities_training_effect_anaerobic()} 1.5`,
      }),
    ).toBeVisible();
    expect(
      screen.getByText(m.activities_training_load({ value: "160" })),
    ).toBeVisible();
    expect(
      screen.getByRole("img", { name: m.activities_watch_zones_title() }),
    ).toBeVisible();
    expect(screen.getByText(m.activities_watch_zones_note())).toBeVisible();
  });

  it("does not turn an unavailable result into a zero", async () => {
    const api = {
      activityMetrics: vi.fn().mockResolvedValue({
        ...report(),
        trimp: result({
          label: "HR-reserve TRIMP",
          value: null,
          coverage: null,
          unavailableReason: "no effective athlete profile",
          issue: { code: "no_profile" },
        }),
      }),
    };
    renderCard(api);

    expect(
      (await screen.findAllByText(m.activities_value_unavailable())).length,
    ).toBeGreaterThan(0);
    const reason = screen.getByText(m.activities_reason_no_profile());
    expect(reason).not.toBeVisible();
    fireEvent.click(
      screen.getByText(m.activities_unavailable_metrics_count({ count: 2 })),
    );
    expect(reason).toBeVisible();
    expect(screen.queryByText("0.0 AU")).not.toBeInTheDocument();
  });

  it("reports a missing activity without guessing", async () => {
    const api = {
      activityMetrics: vi.fn().mockResolvedValue(null),
    };
    renderCard(api);

    expect(
      await screen.findByText(m.activities_metrics_unavailable()),
    ).toBeVisible();
  });
});
