import type { CalendarActualActivity, Plan } from "@/lib/planner";
import {
  formatDistance,
  formatDuration,
  sportName,
} from "@/features/activities/format";
import { formatDecimal } from "@/lib/locale";
import { m } from "@/paraglide/messages.js";

export function planTitle(plan: Plan): string {
  return (
    plan.title?.trim() ||
    m.planner_title_fallback({ sport: sportName(plan.sport) })
  );
}

export function planStatusLabel(status: Plan["status"]): string {
  switch (status) {
    case "completed":
      return m.planner_status_completed();
    case "skipped":
      return m.planner_status_skipped();
    case "cancelled":
      return m.planner_status_cancelled();
    default:
      return m.planner_status_planned();
  }
}

export function actualTitle(actual: CalendarActualActivity): string {
  const values = { sport: sportName(actual.sport) };
  return actual.origin !== "manual"
    ? m.planner_actual_title_recorded(values)
    : m.planner_actual_title_manual(values);
}

export function actualSummary(actual: CalendarActualActivity): string {
  const parts: string[] = [];
  // The agenda already leads a manual entry with its time.
  if (actual.origin !== "manual" && actual.localTime) {
    parts.push(actual.localTime);
  }
  if (actual.durationSeconds != null) {
    parts.push(formatDuration(actual.durationSeconds));
  }
  if (actual.distanceM != null) {
    parts.push(formatDistance(actual.distanceM));
  }
  if (actual.sessionRpe != null) {
    parts.push(m.planner_actual_summary_rpe({ value: actual.sessionRpe }));
  }
  return parts.join(" · ");
}

export function targetSummary(plan: Plan): string {
  const parts: string[] = [];
  if (plan.targetDurationSeconds) {
    parts.push(
      m.planner_duration_minutes({
        value: Math.round(plan.targetDurationSeconds / 60),
      }),
    );
  }
  if (plan.targetDistanceM) {
    parts.push(
      m.common_distance_km({
        value: formatDecimal(plan.targetDistanceM / 1_000, 2),
      }),
    );
  }
  return parts.join(" · ");
}
