import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type {
  ActivityChartData,
  ActivityChartFactory,
  ActivityChartFactoryOptions,
} from "@/lib/tauri-metrics";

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

describe("activity chart", () => {
  it("explains an empty source instead of mounting a misleading chart", () => {
    const factory: ActivityChartFactory = vi.fn().mockReturnValue(handle());
    render(
      <ActivityChart
        data={{ ...chartData(), points: [], displaySampleCount: 0 }}
        chartFactory={factory}
      />,
    );

    expect(
      screen.getByText("No retained samples are available for charting."),
    ).toBeVisible();
    expect(factory).not.toHaveBeenCalled();
  });

  it("uses an edge-to-edge chart surface with compact scale labels", () => {
    const factory: ActivityChartFactory = vi.fn().mockReturnValue(handle());
    render(<ActivityChart data={chartData()} chartFactory={factory} />);

    const chart = screen.getByRole("region", { name: "Activity chart" });
    expect(chart).toHaveClass("-mx-6", "p-3");
    expect(screen.getByRole("list", { name: "Chart scales" })).toBeVisible();
    expect(screen.getByText("Pace · min/km")).toBeVisible();
    expect(screen.getByText("Heart rate · bpm")).toBeVisible();
  });

  it("resets the uPlot data-scale view", () => {
    const chartHandle = handle();
    const factory: ActivityChartFactory = vi.fn().mockReturnValue(chartHandle);
    render(<ActivityChart data={chartData()} chartFactory={factory} />);

    fireEvent.click(screen.getByRole("button", { name: "Reset chart zoom" }));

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
    expect(screen.getByText(/At 15:00/)).toBeVisible();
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
      screen.getByRole("img", { name: "Interactive Stride length chart" }),
    ).toBeVisible();
  });

  it("shows the default channels and allows optional channels to be selected", async () => {
    const factory: ActivityChartFactory = vi.fn().mockReturnValue(handle());
    render(<ActivityChart data={chartData()} chartFactory={factory} />);

    expect(
      await screen.findByRole("region", { name: "Activity chart" }),
    ).toBeVisible();
    expect(screen.getByText("Pace · min/km")).toBeVisible();
    expect(screen.getByText("Heart rate · bpm")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Show elevation" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Show cadence" })).toBeVisible();
    expect(screen.getByText(/1 sensor gap shown/)).toBeVisible();
    expect(
      screen.getByText(/Display-only view: 3 of 7,201 samples/),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Show elevation" }));

    expect(
      screen.getByRole("button", { name: "Hide elevation" }),
    ).toBeVisible();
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

    const elevation = screen.getByRole("button", { name: "Hide elevation" });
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

    expect(await screen.findByText(/At 15:00/)).toBeVisible();
    expect(screen.getByText(/5:20\/km pace/)).toBeVisible();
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
      await screen.findByText("Selected segment: 1:40–23:20"),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Analyze selected segment" }),
    );
    expect(onAnalyzeSegment).toHaveBeenCalledWith({
      startElapsedSeconds: 100,
      endElapsedSeconds: 1_400,
    });
  });
});
