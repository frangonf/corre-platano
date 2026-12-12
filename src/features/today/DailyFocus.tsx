import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Temporal } from "temporal-polyfill";
import { weekday, localDateOffset, formatLocalDate } from "@/lib/date";
import { formatSport, formatDuration } from "@/features/activities/format";
import type { PlannerCalendar } from "@/lib/planner";
import { m } from "@/paraglide/messages.js";

export function DailyFocus({ calendar }: { calendar: PlannerCalendar }) {
  const today = localDateOffset(0);
  const [day, select] = useState(today);
  const days = Array.from({ length: 7 }, (_, i) => localDateOffset(i - 3));
  const { plans, actualActivities } = calendar;
  const active = plans.filter((p) => p.status === "planned");
  const sessions = actualActivities.filter((a) => a.localDate === day);
  const planned = active.filter((p) => p.localDate === day);
  // This week has its own review below. Retain the previous weekend across Monday.
  const current = Temporal.PlainDate.from(today);
  const monday = current.subtract({ days: current.dayOfWeek - 1 }).toString();
  const recent =
    day === today
      ? active
          .filter(
            (p) =>
              p.localDate < monday &&
              p.localDate >= days[0]! &&
              !p.actuals.length,
          )
          .sort((a, b) => b.localDate.localeCompare(a.localDate))[0]
      : undefined;
  return (
    <section className="panel mt-4">
      <h2 className="font-bold">{m.v_week()}</h2>
      <div className="mt-3 grid grid-cols-7 gap-0.5">
        {days.map((d) => {
          const date = Temporal.PlainDate.from(d);
          const done = actualActivities.filter((a) => a.localDate === d).length;
          const due = active.filter((p) => p.localDate === d).length;
          return (
            <button
              key={d}
              type="button"
              aria-pressed={day === d}
              aria-current={d === today ? "date" : undefined}
              aria-label={m.v_day({ day: formatLocalDate(d), done, due })}
              className="min-w-0 rounded-xl py-2 text-sm transition-colors aria-pressed:bg-yellow-300 aria-pressed:text-black motion-reduce:transition-none"
              onClick={() => select(d)}
            >
              <span className="block truncate text-xs">{weekday(date)}</span>
              <strong>{date.day}</strong>
              <span
                className="mt-1 flex h-2 justify-center gap-0.5"
                aria-hidden="true"
              >
                {done > 0 && (
                  <span className="size-2 rounded-full bg-teal-500" />
                )}
                {due > 0 && (
                  <span className="size-2 rounded-full border border-current" />
                )}
              </span>
            </button>
          );
        })}
      </div>
      <div aria-live="polite" className="mt-2 text-sm">
        {planned.map((p) => (
          <Link
            className="action-row"
            key={p.id}
            to="/plan"
            search={{ planId: p.id, day: p.localDate }}
          >
            {sessions.some((a) => a.sport === p.sport && !a.linkedPlanId) &&
            !p.actuals.length
              ? m.v_link()
              : m.today_upcoming_title()}{" "}
            · {p.title || formatSport(p.sport)}
          </Link>
        ))}
        {sessions.map((a) => {
          const label = (
            <span>
              {formatSport(a.sport)} · {formatDuration(a.durationSeconds)}
              {a.origin === "fit" && a.sessionRpe == null && (
                <strong className="block text-yellow-300">
                  {m.v_effort()}
                </strong>
              )}
            </span>
          );
          return a.origin === "fit" ? (
            <Link
              className="action-row"
              key={a.activityId}
              to="/activities/$activityId"
              params={{ activityId: a.activityId }}
            >
              {label}
            </Link>
          ) : (
            <Link
              className="action-row"
              key={a.activityId}
              to="/plan"
              search={{ day: a.localDate }}
            >
              {label}
            </Link>
          );
        })}
        {!sessions.length && !planned.length && (
          <p className="py-2 text-stone-300">
            {m.v_open({ day: formatLocalDate(day) })}
          </p>
        )}
        {recent && (
          <Link
            className="action-row"
            to="/plan"
            search={{ planId: recent.id, day: recent.localDate }}
          >
            {m.v_review({ day: formatLocalDate(recent.localDate) })} ·{" "}
            {recent.title || formatSport(recent.sport)}
          </Link>
        )}
      </div>
    </section>
  );
}
