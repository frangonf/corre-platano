import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type {
  ActivityChartData,
  ActivityChartFactory,
  ActivityChartFactoryOptions,
} from "@/lib/tauri-metrics";

import { m } from "@/paraglide/messages.js";

import { ActivityChart } from "./ActivityChart";

function chartData(): ActivityChartData {
  return {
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
    gaps: [
      {
        startElapsedSeconds: 600,
        endElapsedSeconds: 620,
        kind: "sensor",
        channels: ["pace"],
      },
    ],
    laps: [
      {
        ordinal: 0,
        startElapsedSeconds: 0,
        endElapsedSeconds: 900,
      },
    ],
    summaries: [],
    histograms: [],
    sourceSampleCount: 7_201,
    displaySampleCount: 3,
    downsampled: true,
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
}

function handle() {
  return {
    reset: vi.fn(),
    setCursorElapsed: vi.fn(),
    destroy: vi.fn(),
  };
}

function scrubReadout(values: string[]): string {
  return m.chart_scrub_summary({
    elapsed: "15:00",
    values: values.join(" · "),
  });
}

describe("activity chart", () => {
  it("explains an empty source instead of mounting a misleading chart", () => {
    const factory: ActivityChartFactory = vi.fn().mockReturnValue(handle());
    render(
      <ActivityChart
        data={{ ...chartData(), points: [], displaySampleCount: 0 }}
        chartFactory={factory}
      />,
    );

    expect(screen.getByText(m.chart_empty_message())).toBeVisible();
    expect(factory).not.toHaveBeenCalled();
  });

  it("uses an edge-to-edge chart surface with compact scale labels", () => {
    const factory: ActivityChartFactory = vi.fn().mockReturnValue(handle());
    render(<ActivityChart data={chartData()} chartFactory={factory} />);

    const chart = screen.getByRole("region", {
      name: m.chart_activity_title(),
    });
    expect(chart).toHaveClass("-mx-4", "p-3");
    expect(
      screen.getByRole("list", { name: m.chart_scales_label() }),
    ).toBeVisible();
    expect(screen.getByText(m.chart_scale_pace())).toBeVisible();
    expect(screen.getByText(m.chart_scale_heart_rate())).toBeVisible();
  });

  it("resets the uPlot data-scale view", () => {
    const chartHandle = handle();
    const factory: ActivityChartFactory = vi.fn().mockReturnValue(chartHandle);
    render(<ActivityChart data={chartData()} chartFactory={factory} />);

    fireEvent.click(
      screen.getByRole("button", { name: m.chart_reset_button() }),
    );

    expect(chartHandle.reset).toHaveBeenCalledOnce();
  });

  it("moves the chart cursor when route replay supplies recorded elapsed time", () => {
    const chartHandle = handle();
    const factory: ActivityChartFactory = vi.fn().mockReturnValue(chartHandle);
    const view = render(
      <ActivityChart
        data={chartData()}
        chartFactory={factory}
        cursorElapsedSeconds={0}
      />,
    );

    view.rerender(
      <ActivityChart
        data={chartData()}
        chartFactory={factory}
        cursorElapsedSeconds={900}
      />,
    );

    expect(chartHandle.setCursorElapsed).toHaveBeenLastCalledWith(900);
    expect(
      screen.getByText(
        scrubReadout([
          m.chart_point_pace({ value: "5:20" }),
          m.chart_point_heart_rate({ value: "150" }),
          m.chart_point_elevation({ value: "110" }),
          m.chart_point_cadence({ value: "168", unit: "steps/min" }),
        ]),
      ),
    ).toBeVisible();
  });

  it("names stride length when it is the active interactive channel", () => {
    const data = {
      ...chartData(),
      points: chartData().points.map((point) => ({
        ...point,
        strideLengthCm: 200,
      })),
    };
    render(
      <ActivityChart
        data={data}
        selectedChannels={["stride_length"]}
        chartFactory={vi.fn().mockReturnValue(handle())}
      />,
    );

    expect(
      screen.getByRole("img", {
        name: m.chart_interactive_label({
          channels: m.chart_channel_stride_length(),
        }),
      }),
    ).toBeVisible();
  });

  it("shows the default channels and allows optional channels to be selected", async () => {
    const factory: ActivityChartFactory = vi.fn().mockReturnValue(handle());
    render(<ActivityChart data={chartData()} chartFactory={factory} />);

    expect(
      await screen.findByRole("region", { name: m.chart_activity_title() }),
    ).toBeVisible();
    expect(screen.getByText(m.chart_scale_pace())).toBeVisible();
    expect(screen.getByText(m.chart_scale_heart_rate())).toBeVisible();
    const elevationToggle = screen.getByRole("button", {
      name: m.chart_channel_elevation(),
    });
    expect(elevationToggle).toBeVisible();
    expect(elevationToggle).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByRole("button", { name: m.chart_channel_cadence() }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(m.chart_gap_sensor({ count: 1 }))).toBeVisible();
    expect(
      screen.getByText(
        m.chart_samples_display({ display: "3", total: "7,201" }),
      ),
    ).toBeVisible();

    fireEvent.click(elevationToggle);

    expect(elevationToggle).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(factory).toHaveBeenCalledTimes(2));
  });

  it("keeps optional toggles usable when the default channels are absent", () => {
    const factory: ActivityChartFactory = vi.fn(() => handle());
    render(
      <ActivityChart
        data={{
          ...chartData(),
          points: chartData().points.map((point) => ({
            ...point,
            paceSecondsPerKm: null,
            heartRateBpm: null,
          })),
        }}
        chartFactory={factory}
      />,
    );

    const elevation = screen.getByRole("button", {
      name: m.chart_channel_elevation(),
    });
    expect(elevation).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(elevation);

    expect(elevation).toHaveAttribute("aria-pressed", "false");
    expect(factory).toHaveBeenLastCalledWith(
      expect.any(HTMLElement),
      expect.anything(),
      expect.objectContaining({ channels: ["cadence"] }),
    );
  });

  it("reports the nearest original point while scrubbing", async () => {
    const factory: ActivityChartFactory = vi.fn(
      (
        _element: HTMLElement,
        _data: ActivityChartData,
        options: ActivityChartFactoryOptions,
      ) => {
        options.onScrub(850);
        return handle();
      },
    );
    render(<ActivityChart data={chartData()} chartFactory={factory} />);

    expect(
      await screen.findByText(
        scrubReadout([
          m.chart_point_pace({ value: "5:20" }),
          m.chart_point_heart_rate({ value: "150" }),
          m.chart_point_elevation({ value: "110" }),
          m.chart_point_cadence({ value: "168", unit: "steps/min" }),
        ]),
      ),
    ).toBeVisible();
  });

  it("offers an explicit analysis action for a selected chart range", async () => {
    const onAnalyzeSegment = vi.fn();
    const factory: ActivityChartFactory = vi.fn(
      (
        _element: HTMLElement,
        _data: ActivityChartData,
        options: ActivityChartFactoryOptions,
      ) => {
        options.onRangeSelect(100, 1_400);
        return handle();
      },
    );
    render(
      <ActivityChart
        data={chartData()}
        chartFactory={factory}
        onAnalyzeSegment={onAnalyzeSegment}
      />,
    );

    expect(
      await screen.findByText(
        m.chart_selection_range({ start: "1:40", end: "23:20" }),
      ),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: m.chart_analyze_button() }),
    );
    expect(onAnalyzeSegment).toHaveBeenCalledWith({
      startElapsedSeconds: 100,
      endElapsedSeconds: 1_400,
    });
  });
});
