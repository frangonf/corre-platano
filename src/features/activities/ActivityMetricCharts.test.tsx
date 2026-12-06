import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ActivityChartData } from "@/lib/tauri-metrics";

import { m } from "@/paraglide/messages.js";

import { ActivityMetricCharts } from "./ActivityMetricCharts";

const chartData: ActivityChartData = {
  activityId: "fit:test:0",
  sourceSessionId: "session:test",
  durationSeconds: 1_800,
  points: [
    {
      elapsedSeconds: 0,
      paceSecondsPerKm: 330,
      heartRateBpm: 140,
      elevationM: 100,
      cadence: 166,
    },
    {
      elapsedSeconds: 900,
      paceSecondsPerKm: 320,
      heartRateBpm: 150,
      elevationM: 110,
      cadence: 168,
    },
    {
      elapsedSeconds: 1_800,
      paceSecondsPerKm: 340,
      heartRateBpm: 155,
      elevationM: 105,
      cadence: 164,
    },
  ],
  gaps: [],
  laps: [],
  histograms: [
    {
      channel: "cadence",
      unit: "strides/min",
      acceptedSeconds: 90,
      bins: [
        { lowerBound: 80, upperBound: 82, seconds: 30 },
        { lowerBound: 82, upperBound: 84, seconds: 60 },
      ],
    },
    {
      channel: "stride_length",
      unit: "cm",
      acceptedSeconds: 80,
      bins: [
        { lowerBound: 90, upperBound: 110, seconds: 20 },
        { lowerBound: 110, upperBound: 130, seconds: 60 },
      ],
    },
  ],
  summaries: [
    {
      channel: "pace",
      mean: 330,
      minimum: 320,
      maximum: 340,
      sourceSampleCount: 3,
    },
    {
      channel: "heart_rate",
      mean: 148.33,
      minimum: 140,
      maximum: 155,
      sourceSampleCount: 3,
    },
    {
      channel: "elevation",
      mean: 105,
      minimum: 100,
      maximum: 110,
      sourceSampleCount: 3,
    },
    {
      channel: "cadence",
      mean: 166,
      minimum: 164,
      maximum: 168,
      sourceSampleCount: 3,
    },
  ],
  sourceSampleCount: 3,
  displaySampleCount: 3,
  downsampled: false,
  maxPoints: 2_400,
  paceBasis: "recorded_speed",
  cadenceUnit: "steps/min",
  cadenceOrigin: "calculated",
  provenance: {
    method: "activity-chart",
    methodVersion: "1",
    inputs: ["activity:fit:test:0", "session:session:test"],
  },
};

describe("activity metric charts", () => {
  it("summarizes pace with mean and fastest recorded values", () => {
    render(
      <ActivityMetricCharts
        data={chartData}
        chartFactory={vi.fn().mockReturnValue({ destroy: vi.fn() })}
      />,
    );

    expect(screen.getByText(m.chart_summary_mean_pace())).toBeVisible();
    expect(screen.getByText("5:30 /km")).toBeVisible();
    expect(screen.getByText(m.chart_summary_fastest_pace())).toBeVisible();
    expect(screen.getByText("5:20 /km")).toBeVisible();
  });

  it("shows stride length in centimetres when retained values are available", () => {
    const data = {
      ...chartData,
      points: chartData.points.map((point, index) => ({
        ...point,
        strideLengthCm: [100, 110, 148][index] ?? null,
      })),
      summaries: [
        ...chartData.summaries,
        {
          channel: "stride_length" as const,
          mean: 110,
          minimum: 100,
          maximum: 148,
          sourceSampleCount: 3,
        },
      ],
    };
    render(
      <ActivityMetricCharts
        data={data}
        chartFactory={vi.fn().mockReturnValue({ destroy: vi.fn() })}
      />,
    );

    expect(
      screen.getByRole("heading", {
        name: m.chart_channel_chart_title({
          name: m.chart_channel_stride_length(),
        }),
      }),
    ).toBeVisible();
    expect(screen.getByText("110 cm")).toBeVisible();
    expect(screen.getByText("148 cm")).toBeVisible();
    expect(
      screen.getByRole("img", {
        name: m.chart_area_chart_label({
          name: m.chart_channel_stride_length(),
        }),
      }),
    ).toBeVisible();
  });

  it("shows minimum, mean and maximum values for recorded scalar channels", () => {
    render(
      <ActivityMetricCharts
        data={chartData}
        chartFactory={vi.fn().mockReturnValue({ destroy: vi.fn() })}
      />,
    );

    const heartRateCard = screen
      .getByRole("heading", {
        name: m.chart_channel_chart_title({
          name: m.chart_channel_heart_rate(),
        }),
      })
      .closest("article");
    expect(heartRateCard).not.toBeNull();
    expect(
      within(heartRateCard as HTMLElement).getByText(m.chart_summary_min()),
    ).toBeVisible();
    expect(
      within(heartRateCard as HTMLElement).getByText("140 bpm"),
    ).toBeVisible();
  });

  it("shows cadence and stride length together when paired samples are available", () => {
    const paired = {
      ...chartData,
      points: chartData.points.map((point, index) => ({
        ...point,
        strideLengthCm: [100, 110, 120][index] ?? null,
      })),
    };
    render(
      <ActivityMetricCharts
        data={paired}
        chartFactory={vi.fn().mockReturnValue({ destroy: vi.fn() })}
      />,
    );

    expect(
      screen.getByRole("img", {
        name: m.chart_scatter_label(),
      }),
    ).toBeVisible();
  });

  it("shows full-source cadence and stride-length histograms", () => {
    render(
      <ActivityMetricCharts
        data={chartData}
        chartFactory={vi.fn().mockReturnValue({ destroy: vi.fn() })}
      />,
    );

    expect(
      screen.getByRole("region", { name: m.chart_distributions_title() }),
    ).toBeVisible();
    expect(
      screen.getByRole("img", {
        name: m.chart_histogram_title({ name: m.chart_channel_cadence() }),
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("img", {
        name: m.chart_histogram_title({
          name: m.chart_channel_stride_length(),
        }),
      }),
    ).toBeVisible();
    expect(
      screen.getByText(m.chart_histogram_total_time({ duration: "1:30" })),
    ).toBeVisible();
    expect(
      screen.getByText(m.chart_histogram_total_time({ duration: "1:20" })),
    ).toBeVisible();
  });

  it("mounts one independent area chart for each retained channel", () => {
    const chartFactory = vi.fn().mockReturnValue({ destroy: vi.fn() });
    render(
      <ActivityMetricCharts data={chartData} chartFactory={chartFactory} />,
    );

    expect(chartFactory).toHaveBeenCalledTimes(4);
    expect(
      screen.getByRole("img", {
        name: m.chart_area_chart_label({ name: m.chart_channel_pace() }),
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("img", {
        name: m.chart_area_chart_label({ name: m.chart_channel_heart_rate() }),
      }),
    ).toBeVisible();
  });
});
