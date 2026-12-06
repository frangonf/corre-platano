import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { m } from "@/paraglide/messages.js";
import type { ActivityChartData } from "@/lib/tauri-metrics";

import { ChartProbe, type ChartFactory } from "./ChartProbe";

describe("production chart probe", () => {
  it("mounts the native chart projection and exposes its reset control", () => {
    let receivedPoints = 0;
    let resetCount = 0;
    const chartFactory: ChartFactory = (_element, data) => {
      receivedPoints = data.points.length;
      return {
        destroy: () => undefined,
        reset: () => {
          resetCount += 1;
        },
      };
    };
    const data: ActivityChartData = {
      activityId: "activity-1",
      sourceSessionId: "session-1",
      durationSeconds: 60,
      points: [
        {
          elapsedSeconds: 0,
          paceSecondsPerKm: 330,
          heartRateBpm: 140,
          elevationM: null,
          cadence: null,
        },
        {
          elapsedSeconds: 60,
          paceSecondsPerKm: 335,
          heartRateBpm: 145,
          elevationM: null,
          cadence: null,
        },
      ],
      gaps: [],
      laps: [],
      summaries: [],
      histograms: [],
      sourceSampleCount: 2,
      displaySampleCount: 2,
      downsampled: false,
      maxPoints: 2_400,
      paceBasis: "recorded_speed",
      cadenceUnit: null,
      cadenceOrigin: null,
      provenance: {
        method: "activity-chart",
        methodVersion: "1",
        inputs: ["activity:activity-1", "session:session-1"],
      },
    };

    render(<ChartProbe data={data} chartFactory={chartFactory} />);
    fireEvent.click(
      screen.getByRole("button", { name: m.chart_reset_button() }),
    );

    expect(
      screen.getByRole("heading", { name: m.chart_activity_title() }),
    ).toBeVisible();
    expect(receivedPoints).toBe(2);
    expect(resetCount).toBe(1);
  });
});
