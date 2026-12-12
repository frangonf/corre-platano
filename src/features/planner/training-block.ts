import { Temporal } from "temporal-polyfill";
import type { NewPlan } from "@/lib/planner";
import { m } from "@/paraglide/messages.js";
export type Scenario = {
  sport: string;
  weeks: number;
  minutes: number;
  sessions: number;
};
export function draftBlock(
  start: string,
  label: string,
  sport: string,
  days: number[],
  minutes: number[],
  event?: { date: string; km: number },
): NewPlan[] {
  const anchor = Temporal.PlainDate.from(start);
  if (
    !label.trim() ||
    !days.length ||
    days.some((d) => !Number.isInteger(d) || d < 0 || d > 6) ||
    minutes.length === 0 ||
    minutes.length > 8 ||
    minutes.some((n) => !Number.isInteger(n) || n < 1 || n > 1440)
  )
    throw new Error();
  const plans: NewPlan[] = [];
  if (
    event &&
    (!Number.isFinite(event.km) ||
      event.km <= 0 ||
      event.km > 1000 ||
      event.date < start ||
      event.date > anchor.add({ weeks: minutes.length }).toString())
  )
    throw new Error();
  for (const [w, duration] of minutes.entries()) {
    for (const day of new Set(days)) {
      const localDate = anchor.add({ weeks: w, days: day }).toString();
      if (event && localDate >= event.date) continue;
      plans.push({
        localDate,
        sport,
        title: label.trim(),
        blocks: [
          {
            steps: [
              {
                role: "work",
                targetKind: "duration",
                targetValue: duration * 60,
              },
            ],
          },
        ],
      });
    }
  }
  if (event)
    plans.push({
      localDate: event.date,
      sport,
      title: m.rd_event_title({ name: label.trim() }),
      blocks: [
        {
          steps: [
            {
              role: "work",
              targetKind: "distance",
              targetValue: event.km * 1000,
            },
          ],
        },
      ],
    });
  if (!plans.length || plans.length > 31) throw new Error();
  return plans;
}
