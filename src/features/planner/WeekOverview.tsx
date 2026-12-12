import { Temporal } from "temporal-polyfill";
import { ChevronLeft, ChevronRight, CalendarDays, Pencil } from "lucide-react";
import { formatDistance, formatDuration } from "@/features/activities/format";
import {
  formatLocalDate,
  formatLocalDateWithYear,
  localDateOffset,
} from "@/lib/date";
import type { PlannerCalendar, PlanningContext, Plan } from "@/lib/planner";
import { m } from "@/paraglide/messages.js";
import { reservedDay } from "./reschedule";
import { currentPhase, nextKeyDate, overlaps } from "./calendar-week";
import { planTitle } from "./calendar-labels";

function amount(
  count: number,
  seconds?: number | null,
  distance?: number | null,
) {
  if (!count) return null;
  const parts = [
    seconds != null && formatDuration(seconds),
    distance != null && formatDistance(distance),
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : m.overview_unknown();
}

export function WeekOverview({
  day,
  weeks,
  plans,
  context,
  select,
  edit,
}: {
  day: string;
  weeks: PlannerCalendar["weeks"];
  plans: Plan[];
  context: PlanningContext | undefined;
  select: (day: string) => void;
  edit: (plan: Plan) => void;
}) {
  const date = Temporal.PlainDate.from(day);
  const monday = date.subtract({ days: date.dayOfWeek - 1 });
  const first = monday.toString();
  const last = monday.add({ days: 6 });
  const end = last.year > 9999 ? "9999-12-31" : last.toString();
  const totals = weeks?.[first];
  const upcoming = plans.filter(
    (p) =>
      p.localDate >= first &&
      p.localDate <= end &&
      p.status === "planned" &&
      !p.actuals.length,
  );
  const overlap = overlaps(upcoming);
  const key = nextKeyDate(context?.keyDates ?? [], localDateOffset(0));
  const phase = currentPhase(context?.phases ?? [], day);
  const target = totals?.planned ?? 0;
  const actual = totals?.recorded ?? 0;
  const step = (direction: number) => {
    const next = date.add({ weeks: direction });
    const label = direction < 0 ? m.overview_back() : m.overview_next();
    return (
      <button
        type="button"
        className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-white/10 disabled:opacity-40"
        aria-label={label}
        disabled={next.year < 1 || next.year > 9999}
        onClick={() => select(next.toString())}
      >
        {direction < 0 ? (
          <ChevronLeft aria-hidden size={18} />
        ) : (
          <ChevronRight aria-hidden size={18} />
        )}
      </button>
    );
  };
  return (
    <section
      className="bg-surface mt-3 min-w-0 rounded-3xl border border-white/10 px-3 pb-3 text-sm"
      aria-label={m.overview_calendar()}
    >
      <div className="flex items-center justify-between">
        {step(-1)}
        <h3 aria-live="polite" className="text-center font-semibold">
          {m.overview_week({ date: formatLocalDate(first) })}
        </h3>
        {step(1)}
      </div>
      {phase && (
        <p className="mb-2 text-center font-medium wrap-anywhere text-yellow-200">
          {m.phase_current(phase)}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-yellow-300/10 p-2 text-yellow-100">
          <p className="text-xs">{m.overview_targets({ count: target })}</p>
          <strong className="block tabular-nums">
            {amount(target, totals?.plannedSeconds, totals?.plannedMetres)}
          </strong>
        </div>
        <div className="rounded-2xl bg-teal-300/10 p-2 text-teal-100">
          <p className="text-xs">{m.overview_actual({ count: actual })}</p>
          <strong className="block tabular-nums">
            {amount(actual, totals?.recordedSeconds, totals?.recordedMetres)}
          </strong>
        </div>
      </div>
      {key && (
        <button
          type="button"
          className="mt-2 flex min-h-11 w-full items-center gap-2 text-left"
          onClick={() => select(key.date)}
        >
          <CalendarDays
            size={16}
            className="shrink-0 text-yellow-200"
            aria-hidden
          />
          <span className="min-w-0 flex-1 wrap-anywhere">
            {m.overview_event({ date: formatLocalDateWithYear(key.date) })}
            {key.label && <strong className="block">{key.label}</strong>}
          </span>
          <span className="max-w-[42%] text-right text-xs text-stone-300">
            {key.days === 0
              ? m.focus_today()
              : m.overview_countdown({ days: key.days })}
          </span>
        </button>
      )}
      {context && upcoming.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {upcoming.map((plan) => {
            const warning = overlap.has(plan.localDate)
              ? m.overview_overlap()
              : reservedDay(plan.localDate, context)
                ? m.schedule_blocked()
                : undefined;
            const title = planTitle(plan),
              date = formatLocalDate(plan.localDate);
            return (
              <button
                type="button"
                key={plan.id}
                className={`flex min-h-11 max-w-full items-center gap-1.5 rounded-xl border px-2 py-1 text-left text-xs ${warning ? "border-orange-300/50 text-orange-200" : "border-white/10 text-stone-200 hover:bg-white/10"}`}
                onClick={() => edit(plan)}
                aria-label={[m.overview_edit({ title, date }), warning]
                  .filter(Boolean)
                  .join(" · ")}
              >
                <Pencil aria-hidden size={13} className="shrink-0" />
                <span className="min-w-0 truncate">
                  {date} · {title}
                  {warning && <strong className="block">{warning}</strong>}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
