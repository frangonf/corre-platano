import { expect, it } from "vitest";
import type { PlannerCalendar } from "@/lib/planner";
import { reschedule } from "./reschedule";
it("preserves adjacent days across a year boundary and checks for possible matches", () => {
  const p = {
    localDate: "2026-12-30",
    status: "planned",
    actuals: [],
    sport: "running",
  };
  const calendar = {
    plans: [p, { ...p, localDate: "2027-01-02" }],
    actualActivities: [],
  } as unknown as PlannerCalendar;
  expect(reschedule(calendar, "2026-12-31")?.day).toBe("2027-01-04");
  calendar.actualActivities.push({
    localDate: p.localDate,
    sport: p.sport,
    origin: "fit",
    activityId: "same-day",
  });
  expect(reschedule(calendar, "2026-12-31")).toBeUndefined();
});
it("withholds a move if the next week is booked", () => {
  const plans = [1, 4, 7, 10].map((day) => ({
    localDate: "2026-01-" + String(day).padStart(2, "0"),
    status: "planned",
    actuals: [],
  }));
  const calendar = {
    plans,
    actualActivities: [],
  } as unknown as PlannerCalendar;
  expect(reschedule(calendar, "2026-01-02")).toEqual({
    plan: plans[0],
    day: undefined,
  });
});

it("ignores today and linked plans when choosing the most recent missed session", () => {
  const actual = {
    activityId: "finished",
    localDate: "2026-02-28",
    sport: "running",
  };
  const calendar: PlannerCalendar = {
    calendarRevision: 1,
    templates: [],
    manualActivities: [],
    actualActivities: [{ ...actual, origin: "fit", linkedPlanId: "03" }],
    plans: ["01", "02", "03", "04"].map((day) => ({
      id: day,
      rowRevision: 1,
      status: "planned" as const,
      localDate: "2026-03-" + day,
      sport: "running",
      blocks: [],
      actuals: day === "03" ? [actual] : [],
      missingDurationCount: day === "03" ? 1 : 0,
      missingDistanceCount: day === "03" ? 1 : 0,
      comparisonMethodVersion: "1",
      comparisonDefinition: "",
    })),
  };
  expect(reschedule(calendar, "2026-03-04")?.plan.localDate).toBe("2026-03-02");
});
