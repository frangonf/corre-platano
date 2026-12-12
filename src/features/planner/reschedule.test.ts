import { expect, it } from "vitest";
import type { Plan, PlannerCalendar } from "@/lib/planner";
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
    actualActivities: [
      { ...actual, origin: "fit", linkedPlanId: "2026-03-03" },
    ],
    plans: ["01", "02", "03", "04"].map((day) => ({
      ...plan("2026-03-" + day),
      actuals: day === "03" ? [actual] : [],
      missingDurationCount: day === "03" ? 1 : 0,
      missingDistanceCount: day === "03" ? 1 : 0,
    })),
  };
  expect(reschedule(calendar, "2026-03-04")?.plan.localDate).toBe("2026-03-02");
});

function plan(localDate: string, status: Plan["status"] = "planned"): Plan {
  return {
    id: localDate,
    localDate,
    status,
    rowRevision: 1,
    sport: "running",
    blocks: [],
    actuals: [],
    missingDurationCount: 0,
    missingDistanceCount: 0,
    comparisonMethodVersion: "1",
    comparisonDefinition: "",
  };
}

it("limits recovery to seven days and distinguishes a walk from a missed run", () => {
  const miss = plan("2026-03-01");
  const calendar: PlannerCalendar = {
    calendarRevision: 1,
    templates: [],
    manualActivities: [],
    plans: [
      miss,
      plan("2026-03-07", "skipped"),
      plan("2026-03-09", "cancelled"),
    ],
    actualActivities: [
      {
        activityId: "walk",
        origin: "manual",
        sport: "walking",
        localDate: miss.localDate,
      },
    ],
  };
  expect(reschedule(calendar, "2026-03-09")).toBeUndefined();
  expect(reschedule(calendar, "2026-03-08")).toEqual({
    plan: miss,
    day: "2026-03-09",
  });
  calendar.plans.push(plan("2026-03-10", "completed"), plan("2026-03-13"));
  expect(reschedule(calendar, "2026-03-08")?.day).toBe("2026-03-15");
});

it("never substitutes a more recent plan for a specific review link", () => {
  const earlier = plan("2026-04-02");
  const recent = plan("2026-04-03");
  const calendar: PlannerCalendar = {
    calendarRevision: 1,
    templates: [],
    manualActivities: [],
    plans: [earlier, recent],
    actualActivities: [],
  };
  expect(reschedule(calendar, "2026-04-04")?.plan).toBe(recent);
  expect(reschedule(calendar, "2026-04-04", earlier.id)?.plan).toBe(earlier);
  expect(reschedule(calendar, "2026-04-04", "removed")).toBeUndefined();
  calendar.actualActivities.push({
    origin: "fit",
    activityId: "new",
    sport: "running",
    localDate: earlier.localDate,
  });
  expect(reschedule(calendar, "2026-04-04", earlier.id)).toBeUndefined();
});
