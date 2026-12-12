import { Temporal } from "temporal-polyfill";
import type { PlannerCalendar } from "@/lib/planner";

export function reviewablePlans(calendar: PlannerCalendar, today: string) {
  const lastWeek = Temporal.PlainDate.from(today)
    .subtract({ days: 7 })
    .toString();
  const { plans, actualActivities } = calendar;
  return plans
    .filter(
      (p) =>
        p.localDate >= lastWeek &&
        p.localDate < today &&
        p.status === "planned" &&
        p.actuals.length === 0 &&
        !actualActivities.some(
          (a) => a.localDate === p.localDate && a.sport === p.sport,
        ),
    )
    .sort((a, b) => b.localDate.localeCompare(a.localDate));
}

export function reschedule(
  calendar: PlannerCalendar,
  today: string,
  planId?: string,
) {
  const { plans, actualActivities } = calendar;
  const date = (days: number) =>
    Temporal.PlainDate.from(today).add({ days }).toString();
  const candidates = reviewablePlans(calendar, today);
  const missed =
    planId === undefined
      ? candidates[0]
      : candidates.find((p) => p.id === planId);
  if (!missed) return;
  const busy = new Set(
    [
      ...plans.filter(
        (p) => p.status === "planned" || p.status === "completed",
      ),
      ...actualActivities,
    ].map((a) => a.localDate),
  );
  const open = Array.from({ length: 7 }, (_, i) => i + 1).find((n) =>
    [n - 1, n, n + 1].every((d) => !busy.has(date(d))),
  );
  return { plan: missed, day: open ? date(open) : undefined };
}
