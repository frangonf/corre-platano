import { Temporal } from "temporal-polyfill";
import type { PlannerCalendar, PlanningContext, Plan } from "@/lib/planner";

function unrecorded(plan: Plan, calendar: PlannerCalendar) {
  return (
    plan.status === "planned" &&
    !plan.actuals.length &&
    !calendar.actualActivities.some(
      (a) => a.localDate === plan.localDate && a.sport === plan.sport,
    )
  );
}

export function reviewablePlans(calendar: PlannerCalendar, today: string) {
  const lastWeek = Temporal.PlainDate.from(today)
    .subtract({ days: 7 })
    .toString();
  return calendar.plans
    .filter(
      (p) =>
        p.localDate >= lastWeek &&
        p.localDate < today &&
        unrecorded(p, calendar),
    )
    .sort((a, b) => b.localDate.localeCompare(a.localDate));
}

// A key date must begin with a whole ISO date. Free text is never interpreted as a rule.
function protectedDay(day: string, context: PlanningContext) {
  return context.keyDates.some((line) => line.trim().split(/\s/)[0] === day);
}

export function reservedDay(day: string, context?: PlanningContext) {
  if (day.length !== 10 || !context) return false;
  return (
    protectedDay(day, context) ||
    !!context.unavailableWeekdays?.includes(
      Temporal.PlainDate.from(day).dayOfWeek,
    )
  );
}

export function adjustmentCandidates(
  calendar: PlannerCalendar,
  today: string,
  context: PlanningContext,
) {
  const end = Temporal.PlainDate.from(today).add({ days: 7 }).toString();
  const upcoming = calendar.plans
    .filter(
      (p) =>
        p.localDate >= today &&
        p.localDate <= end &&
        unrecorded(p, calendar) &&
        reservedDay(p.localDate, context),
    )
    .sort((a, b) => a.localDate.localeCompare(b.localDate));
  return [...reviewablePlans(calendar, today), ...upcoming].filter(
    (p) => !protectedDay(p.localDate, context),
  );
}

export function reschedule(
  calendar: PlannerCalendar,
  today: string,
  planId?: string,
  context?: PlanningContext,
) {
  const { plans, actualActivities } = calendar;
  const anchor = Temporal.PlainDate.from(today);
  const date = (days: number) => anchor.add({ days }).toString();
  const candidates = context
    ? adjustmentCandidates(calendar, today, context)
    : reviewablePlans(calendar, today);
  const plan =
    planId === undefined
      ? candidates[0]
      : candidates.find((p) => p.id === planId);
  if (!plan) return;
  const busy = new Set(
    [
      ...plans.filter(
        (p) => p.status === "planned" || p.status === "completed",
      ),
      ...actualActivities,
    ].map((a) => a.localDate),
  );
  const open = Array.from({ length: 7 }, (_, i) => i + 1).find(
    (n) =>
      date(n) > plan.localDate &&
      !reservedDay(date(n), context) &&
      [n - 1, n, n + 1].every(
        (d) =>
          !busy.has(date(d)) && (!context || !protectedDay(date(d), context)),
      ),
  );
  return { plan, day: open ? date(open) : undefined };
}
