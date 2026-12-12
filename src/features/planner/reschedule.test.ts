import { expect, it } from "vitest";
import type { Plan, PlannerCalendar } from "@/lib/planner";
import { adjustmentCandidates, reservedDay, reschedule } from "./reschedule";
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
it("protects the day before and after a dated event and skips days off without interpreting prose", () => {
  const c: PlannerCalendar = {
    calendarRevision: 1,
    plans: [plan("2026-03-17")],
    templates: [],
    actualActivities: [],
    manualActivities: [],
  };
  const context = {
    rowRevision: 1,
    availability: ["Friday evening"],
    constraints: "No Sunday",
    keyDates: ["2026-03-20 Race", "Note 2026-03-22"],
    unavailableWeekdays: [7],
  };
  expect(reschedule(c, "2026-03-18", undefined, context)?.day).toBe(
    "2026-03-23",
  );
  expect(
    reschedule(c, "2026-03-18", undefined, {
      ...context,
      unavailableWeekdays: [],
    })?.day,
  ).toBe("2026-03-22");
  expect(reservedDay("2026-03-20", context)).toBe(true);
  expect(reservedDay("2026-03-21", context)).toBe(false);
  expect(
    reservedDay("2026-03-19", { ...context, keyDates: ["2026-03-190"] }),
  ).toBe(false);
  expect(reservedDay("", context)).toBe(false);
  expect(reservedDay("2026-03", context)).toBe(false);
  expect(
    reschedule(c, "2026-03-18", undefined, {
      ...context,
      unavailableWeekdays: [1, 2, 3, 4, 5, 6, 7],
    })?.day,
  ).toBeUndefined();
  expect(
    reschedule(c, "2026-03-18", undefined, {
      ...context,
      keyDates: ["2026-03-17"],
    }),
  ).toBeUndefined();
});
it("recognizes a whole date in older notes even without saved weekday rules", () => {
  const legacy = {
    rowRevision: 3,
    availability: [],
    keyDates: ["  2026-03-19\t  Travel  "],
  };
  expect(reservedDay("2026-03-19", legacy)).toBe(true);
  expect(reservedDay("2026-03-20", legacy)).toBe(false);
  expect(reservedDay("2026-03-19")).toBe(false);
});

it("leaves earlier free days alone even when the only plan is a Sunday conflict", () => {
  const run = plan("2026-03-22");
  const calendar: PlannerCalendar = {
    calendarRevision: 2,
    templates: [],
    manualActivities: [],
    actualActivities: [],
    plans: [run],
  };
  const context = {
    rowRevision: 1,
    availability: [],
    keyDates: [],
    unavailableWeekdays: [7],
  };
  expect(reschedule(calendar, "2026-03-18", run.id, context)?.day).toBe(
    "2026-03-24",
  );
  expect(reschedule(calendar, "2026-03-15", run.id, context)).toEqual({
    plan: run,
    day: undefined,
  });
});
it("reviews nearby schedule conflicts without pulling a session earlier or altering recorded and protected days", () => {
  const days = ["17", "18", "19", "20", "21", "22", "23", "24", "25", "26"];
  const c: PlannerCalendar = {
    calendarRevision: 2,
    templates: [],
    manualActivities: [],
    plans: days.map((d) => plan("2026-03-" + d)),
    actualActivities: [
      {
        activityId: "same",
        origin: "manual",
        localDate: "2026-03-21",
        sport: "running",
      },
    ],
  };
  c.plans[2]!.status = "skipped";
  c.plans[3]!.status = "completed";
  c.plans[6]!.actuals = [
    { activityId: "linked", localDate: "2026-03-24", sport: "walking" },
  ];
  c.plans[7]!.status = "cancelled";
  const context = {
    rowRevision: 2,
    availability: [],
    keyDates: ["2026-03-22 Event"],
    unavailableWeekdays: [1, 2, 3, 4, 5, 6, 7],
  };
  expect(
    adjustmentCandidates(c, "2026-03-18", context).map((p) => p.localDate),
  ).toEqual(["2026-03-17", "2026-03-18", "2026-03-25"]);
  c.plans = [plan("2026-03-22"), plan("2026-03-20")];
  c.actualActivities = [];
  const restricted = { ...context, unavailableWeekdays: [7, 5], keyDates: [] };
  expect(
    adjustmentCandidates(c, "2026-03-18", restricted).map((p) => p.id),
  ).toEqual(["2026-03-20", "2026-03-22"]);
  expect(reschedule(c, "2026-03-18", "2026-03-22", restricted)?.day).toBe(
    "2026-03-24",
  );
  expect(
    reschedule(c, "2026-03-18", "2026-03-22", {
      ...restricted,
      unavailableWeekdays: [],
    }),
  ).toBeUndefined();
});
