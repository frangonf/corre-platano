import { describe, expect, it } from "vitest";

import {
  areaFillBaseline,
  boundedChartXRange,
  elapsedAxisSplits,
  formatElapsedAxis,
  pinchZoomRange,
} from "./uplot-activity-chart";

describe("uPlot activity chart touch zoom", () => {
  it("fills an inverted pace scale toward the visual bottom", () => {
    expect(areaFillBaseline(-1, 220, 1_500)).toBe(1_500);
    expect(areaFillBaseline(1, 120, 180)).toBe(120);
  });

  it("labels five elapsed-time ticks with the exact viewport endpoints", () => {
    expect(elapsedAxisSplits(0, 2_400)).toEqual([0, 600, 1_200, 1_800, 2_400]);
    expect(formatElapsedAxis(0)).toBe("0:00");
    expect(formatElapsedAxis(2_400)).toBe("40:00");
    expect(formatElapsedAxis(3_661)).toBe("1:01");
  });

  it("preserves an explicit x-scale range while bounding it to the session", () => {
    expect(boundedChartXRange(2_400, 402.2739, 1_891.7739)).toEqual([
      402.2739, 1_891.7739,
    ]);
    expect(boundedChartXRange(2_400, -100, 2_500)).toEqual([0, 2_400]);
  });

  it("zooms around the moving pinch center without leaving the session", () => {
    expect(
      pinchZoomRange({
        startDistance: 100,
        currentDistance: 200,
        startRange: [0, 1_000],
        anchorValue: 250,
        anchorRatio: 0.25,
        durationSeconds: 1_000,
      }),
    ).toEqual({ min: 125, max: 625 });

    expect(
      pinchZoomRange({
        startDistance: 100,
        currentDistance: 200,
        startRange: [0, 1_000],
        anchorValue: 250,
        anchorRatio: 0.5,
        durationSeconds: 1_000,
      }),
    ).toEqual({ min: 0, max: 500 });
  });

  it("keeps a usable window inside the recorded session", () => {
    expect(
      pinchZoomRange({
        startDistance: 1_000,
        currentDistance: 100_000,
        startRange: [500, 1_000],
        anchorValue: 995,
        anchorRatio: 0.5,
        durationSeconds: 1_000,
      }),
    ).toEqual({ min: 985, max: 1_000 });
  });

  it("ignores unusable gestures", () => {
    expect(
      pinchZoomRange({
        startDistance: 0,
        currentDistance: 100,
        startRange: [0, 1_000],
        anchorValue: 500,
        anchorRatio: 0.5,
        durationSeconds: 1_000,
      }),
    ).toBeUndefined();
  });
});
