import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type {
  ActivityMetricsReport,
  MetricsApi,
  MetricResult,
} from "@/lib/tauri-metrics";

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
      await screen.findByRole("region", { name: "Deterministic metrics" }),
    ).toBeVisible();
    expect(screen.getByText("HR-reserve TRIMP")).toBeVisible();
    expect(screen.getAllByText("12.5 AU").length).toBeGreaterThan(0);
    expect(screen.getAllByText("test-method v1").length).toBeGreaterThan(0);
    expect(screen.getAllByText("95.0% coverage").length).toBeGreaterThan(0);
    expect(screen.getByText("Zone distribution (configured)")).toBeVisible();
    expect(
      screen.getByRole("img", { name: "Heart-rate zone pie chart" }),
    ).toBeVisible();
    expect(screen.getByText("15.0%")).toBeVisible();
    expect(screen.getByText("35.0%")).toBeVisible();
    expect(screen.getByText("Unclassified")).toBeVisible();
    expect(screen.getByText("50.0%")).toBeVisible();
    expect(screen.getByText("Total elapsed time · 3:20")).toBeVisible();
    expect(screen.getByText(/Profile effective 2026-01-01/)).toBeVisible();
  });

  it("groups unavailable metric cards in a collapsed section", async () => {
    renderCard({ activityMetrics: vi.fn().mockResolvedValue(report()) });

    const summary = await screen.findByText("Unavailable metrics (1)");
    const group = summary.closest("details");
    expect(group).not.toHaveAttribute("open");
    expect(screen.getByText("Session-RPE load")).not.toBeVisible();
    expect(screen.getByText("partial coverage")).not.toBeVisible();
    expect(screen.getByText("HR-reserve TRIMP")).toBeVisible();
  });

  it("shows all populated recorded FIT workout summaries", async () => {
    renderCard({ activityMetrics: vi.fn().mockResolvedValue(report()) });

    expect(
      await screen.findByRole("region", { name: "Recorded FIT summary" }),
    ).toBeVisible();
    expect(screen.getByText("420 kcal")).toBeVisible();
    expect(screen.getByText("+25 m / −45 m")).toBeVisible();
    expect(screen.getByText("120 / 150 / 170 bpm")).toBeVisible();
    expect(screen.getByText("3.00 / 4.25 m/s")).toBeVisible();
    expect(screen.getByText("120 / 136 / 151 m")).toBeVisible();
    expect(screen.getByText("80 / 90 strides/min")).toBeVisible();
    expect(screen.getByText("105 cm")).toBeVisible();
    expect(screen.getByText("6,000 strides")).toBeVisible();
    expect(screen.getByText(/FIT field name is retained/)).toBeVisible();
  });

  it("preserves a populated FIT summary when its paired field is missing", async () => {
    renderCard({
      activityMetrics: vi.fn().mockResolvedValue({
        ...report(),
        sourceMetadata: [source("total_descent", "FIT total descent", 45, "m")],
      }),
    });

    expect(await screen.findByText("Elevation gain / loss")).toBeVisible();
    expect(screen.getByText("Unavailable / −45 m")).toBeVisible();
  });

  it("visualizes FIT training effects and vendor heart-rate bins separately", async () => {
    renderCard({ activityMetrics: vi.fn().mockResolvedValue(report()) });

    expect(
      await screen.findByRole("region", { name: "FIT training summary" }),
    ).toBeVisible();
    expect(
      screen.getByRole("meter", { name: "Aerobic Training Effect 5.0" }),
    ).toBeVisible();
    expect(
      screen.getByRole("meter", { name: "Anaerobic Training Effect 1.5" }),
    ).toBeVisible();
    expect(screen.getByText("Training load 160")).toBeVisible();
    expect(
      screen.getByRole("img", { name: "Vendor heart-rate zone distribution" }),
    ).toBeVisible();
    expect(screen.getByText(/boundaries are unavailable/)).toBeVisible();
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
        }),
      }),
    };
    renderCard(api);

    expect((await screen.findAllByText("Unavailable")).length).toBeGreaterThan(
      0,
    );
    const reason = screen.getByText("no effective athlete profile");
    expect(reason).not.toBeVisible();
    fireEvent.click(screen.getByText(/Unavailable metrics/));
    expect(reason).toBeVisible();
    expect(screen.queryByText("0.0 AU")).not.toBeInTheDocument();
  });

  it("reports a missing activity without guessing", async () => {
    const api = {
      activityMetrics: vi.fn().mockResolvedValue(null),
    };
    renderCard(api);

    expect(
      await screen.findByText("Metrics are unavailable for this activity."),
    ).toBeVisible();
  });
});
