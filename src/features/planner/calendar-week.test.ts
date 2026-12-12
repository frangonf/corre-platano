import { describe, it, expect } from "vitest";
import type { Plan } from "@/lib/planner";
import { overlaps, nextKeyDate, currentPhase } from "./calendar-week";

describe("month details", () => {
  it("takes the earliest whole key date across DST, ignoring malformed dates and prose", () => {
    const lines = [
      "2026-03-31",
      "2026-03-28",
      "2026-03-29x",
      "on 2026-03-29",
      "2026-03-30 River 10K",
      "2026-02-31 invalid",
    ];
    expect(nextKeyDate(lines, "2026-03-29")).toEqual({
      date: "2026-03-30",
      days: 1,
      label: "River 10K",
    });
    expect(nextKeyDate(["2026-02-31"], "2026-02-01")).toBeUndefined();
    expect(nextKeyDate(lines, "2026-03-31")?.days).toBe(0);
    expect(nextKeyDate(lines, "2026-04-01")).toBeUndefined();
  });
  it("counts partial weeks from the athlete's own start day", () => {
    const range = [{ start: "2026-12-30", end: "2027-01-06", name: "Base" }];
    expect(currentPhase(range, "2027-01-05")?.week).toBe(1);
    expect(currentPhase(range, "2027-01-06")).toEqual({
      name: "Base",
      week: 2,
      total: 2,
    });
    expect(currentPhase(range, "2027-01-07")).toBeUndefined();
  });
  it("flags overlapping active sessions without guessing missing time or flagging adjacent sessions", () => {
    const plan: Plan = {
      localDate: "2026-12-27",
      id: "a",
      rowRevision: 1,
      sport: "running",
      status: "planned",
      localTime: "12:00",
      targetDurationSeconds: 1800,
      blocks: [],
      actuals: [],
      comparisonDefinition: "",
      comparisonMethodVersion: "v1",
      missingDurationCount: 0,
      missingDistanceCount: 0,
    };
    const second = { ...plan, id: "b", localTime: "12:29" };
    expect([...overlaps([second, plan])]).toEqual([plan.localDate]);
    expect(
      overlaps([
        plan,
        { ...second, localTime: "12:30" },
        { ...second, status: "skipped" },
        { ...second, localTime: "" },
      ]).size,
    ).toBe(0);
    expect(overlaps([plan, { ...second, localTime: "12:00" }]).size).toBe(1);
  });
});
