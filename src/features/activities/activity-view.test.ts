import { describe, expect, it } from "vitest";

import {
  activityDetailSearchSchema,
  chartChannelsFromSearch,
  chartChannelsToSearch,
  chartRangeFromSearch,
} from "./activity-view";

describe("activity detail view search", () => {
  it("defaults to pace and heart rate", () => {
    const search = activityDetailSearchSchema.parse({});

    expect(search.channels).toBeUndefined();
    expect(chartChannelsFromSearch(search.channels)).toEqual([
      "pace",
      "heart_rate",
    ]);
  });

  it("retains full-screen flyover state in the activity route", () => {
    expect(activityDetailSearchSchema.parse({ flyover: true }).flyover).toBe(
      true,
    );
  });

  it("rejects incomplete or backwards segment ranges", () => {
    expect(
      activityDetailSearchSchema.safeParse({ segmentStart: 10 }).success,
    ).toBe(false);
    expect(
      activityDetailSearchSchema.safeParse({
        segmentStart: 20,
        segmentEnd: 20,
      }).success,
    ).toBe(false);
  });

  it("retains stride length when selected in the chart URL", () => {
    const search = activityDetailSearchSchema.parse({
      channels: "pace,stride_length",
    });

    expect(chartChannelsFromSearch(search.channels)).toEqual([
      "pace",
      "stride_length",
    ]);
  });

  it("round-trips stable channel and segment state", () => {
    const search = activityDetailSearchSchema.parse({
      channels: "cadence,heart_rate,cadence",
      segmentStart: "120",
      segmentEnd: "1200",
    });

    expect(chartChannelsFromSearch(search.channels)).toEqual([
      "cadence",
      "heart_rate",
    ]);
    expect(chartChannelsToSearch(["cadence", "heart_rate", "cadence"])).toBe(
      "cadence,heart_rate",
    );
    expect(chartRangeFromSearch(search)).toEqual({
      startElapsedSeconds: 120,
      endElapsedSeconds: 1_200,
    });
  });
});
