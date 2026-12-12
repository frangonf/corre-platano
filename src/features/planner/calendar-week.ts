import { Temporal } from "temporal-polyfill";
import type { Plan, TrainingPhase } from "@/lib/planner";

export function nextKeyDate(lines: string[], today: string) {
  const anchor = Temporal.PlainDate.from(today);
  for (const line of lines.map((s) => s.trim()).sort()) {
    const date = line.split(/\s/)[0]!;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) continue;
    try {
      const days = anchor.until(Temporal.PlainDate.from(date)).days;
      return { date, days, label: line.slice(10).trim() };
    } catch {
      continue;
    }
  }
}

export function currentPhase(phases: TrainingPhase[], day: string) {
  const phase = phases.find((p) => p.start <= day && p.end >= day);
  if (!phase) return;
  const start = Temporal.PlainDate.from(phase.start);
  const number = (to: string) =>
    1 + Math.floor(start.until(Temporal.PlainDate.from(to)).days / 7);
  return { name: phase.name, week: number(day), total: number(phase.end) };
}

// Only flag a known start inside another planned interval or identical starts.
// Unknown times and adjacent sessions do not imply a collision.
export function overlaps(plans: Plan[]) {
  const result = new Set<string>();
  const byDay = new Map<string, { start: number; end: number }[]>();
  for (const p of plans) {
    if (
      p.status !== "planned" ||
      p.actuals.length ||
      !p.localTime ||
      result.has(p.localDate)
    )
      continue;
    const time = Temporal.PlainTime.from(p.localTime);
    const start = time.hour * 3600 + time.minute * 60 + time.second;
    const end = start + (p.targetDurationSeconds ?? 0);
    const intervals = byDay.get(p.localDate) ?? [];
    if (
      intervals.some(
        (i) =>
          i.start === start ||
          (i.start < start ? start < i.end : i.start < end),
      )
    )
      result.add(p.localDate);
    intervals.push({ start, end });
    byDay.set(p.localDate, intervals);
  }
  return result;
}
