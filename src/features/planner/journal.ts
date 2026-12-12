import type { Plan, NewPlan, PlannerCalendar } from "@/lib/planner";
import { Temporal } from "temporal-polyfill";
import { localDateOffset } from "@/lib/date";

// Cache a few adjacent months so the first and last weeks and an eight-week
// training block can be reviewed without gaps.
export function calendarWindow(year: number) {
  const formatYear = (y: number) => String(y).padStart(4, "0");
  return [
    year <= 1 ? "0001-01-01" : formatYear(year - 1) + "-10-01",
    year >= 9999 ? "9999-12-31" : formatYear(year + 1) + "-03-31",
  ] as const;
}

export function rememberedCalendarDate(): Temporal.PlainDate {
  const saved = localStorage.getItem("planner-selected-date");
  try {
    const date = Temporal.PlainDate.from(saved || localDateOffset(0));
    return date.year > 0 && date.year <= 9999
      ? date
      : Temporal.PlainDate.from(localDateOffset(0));
  } catch {
    return Temporal.PlainDate.from(localDateOffset(0));
  }
}

export function reportedEffort(data: FormData) {
  const value = data.get("rpe");
  return value == null || value === "" ? {} : { sessionRpe: Number(value) };
}

export function planToInput(plan: Plan, localDate = plan.localDate): NewPlan {
  const input: NewPlan = {
    localDate,
    sport: plan.sport,
    blocks: plan.blocks.map((block) => ({
      ...(block.repeatCount === undefined
        ? {}
        : { repeatCount: block.repeatCount }),
      steps: block.steps.map(({ id: _id, ...step }) => step),
    })),
  };
  if (plan.localTime) input.localTime = plan.localTime;
  if (plan.title) input.title = plan.title;
  if (plan.notes) input.notes = plan.notes;
  if (plan.targetRpe !== undefined) input.targetRpe = plan.targetRpe;
  return input;
}

export function occupiedDate(calendar: PlannerCalendar, date: string) {
  return (
    calendar.plans.some(
      (p) =>
        p.localDate === date &&
        p.status !== "cancelled" &&
        p.status !== "skipped",
    ) || calendar.actualActivities.some((a) => a.localDate === date)
  );
}

export function formString(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}
