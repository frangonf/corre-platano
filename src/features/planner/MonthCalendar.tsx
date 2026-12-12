import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  CalendarDays,
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  Minus,
} from "lucide-react";
import { Temporal } from "temporal-polyfill";

import { formatSport } from "@/features/activities/format";
import {
  localDateOffset,
  calendarMonth,
  weekday,
  fullCalendarDate,
} from "@/lib/date";
import { formattingLocale } from "@/lib/locale";
import { overlaps } from "./calendar-week";
import { reservedDay } from "./reschedule";
import type {
  CalendarActualActivity,
  Plan,
  PlanningContext,
} from "@/lib/planner";
import { m } from "@/paraglide/messages.js";
import {
  actualSummary,
  actualTitle,
  planStatusLabel,
  planTitle,
  targetSummary,
} from "./calendar-labels";

type Kind = "logged" | "planned" | "closed";
type Item = {
  kind: Kind;
  title: string;
  detail: string;
  sport: string;
  amount: string;
};

function compactAmount(metres?: number | null, seconds?: number | null) {
  if (metres != null && metres >= 100) {
    return m.common_distance_km({
      value: (metres / 1000).toLocaleString(formattingLocale(), {
        maximumFractionDigits: 1,
      }),
    });
  }
  return seconds != null && seconds >= 60
    ? m.planner_duration_minutes({ value: Math.round(seconds / 60) })
    : "";
}
const markers = {
  logged: { Icon: CircleCheck, color: "text-teal-300" },
  planned: { Icon: CircleDashed, color: "text-yellow-300" },
  closed: { Icon: Minus, color: "text-stone-400" },
};

function Marker({ kind }: { kind: Kind }) {
  const { Icon, color } = markers[kind];
  return (
    <Icon
      className={`size-3.5 shrink-0 ${color}`}
      strokeWidth={2.6}
      aria-hidden="true"
    />
  );
}

function groupEntries(
  plans: Plan[],
  actualActivities: CalendarActualActivity[],
) {
  const byDay = new Map<string, Item[]>();
  function add(date: string, item: Item) {
    const entries = byDay.get(date);
    if (entries) entries.push(item);
    else byDay.set(date, [item]);
  }
  for (const a of actualActivities) {
    add(a.localDate, {
      kind: "logged",
      title: actualTitle(a),
      detail: actualSummary(a),
      sport: formatSport(a.sport),
      amount: compactAmount(a.distanceM, a.durationSeconds),
    });
  }
  for (const p of plans) {
    // A linked result already marks this day. Keep both records in the agenda.
    if (
      p.status === "completed" &&
      p.actuals.some((a) =>
        actualActivities.some(
          (actual) =>
            actual.activityId === a.activityId &&
            actual.localDate === p.localDate,
        ),
      )
    )
      continue;
    add(p.localDate, {
      kind: p.status === "planned" ? "planned" : "closed",
      title: planTitle(p),
      sport: formatSport(p.sport),
      amount:
        p.status === "planned"
          ? compactAmount(p.targetDistanceM, p.targetDurationSeconds)
          : planStatusLabel(p.status),
      detail: [planStatusLabel(p.status), p.localTime, targetSummary(p)]
        .filter(Boolean)
        .join(" · "),
    });
  }
  return byDay;
}

export function MonthCalendar({
  loading = false,
  context,
  plans,
  actualActivities,
  selectedDate,
  onSelectDate,
}: {
  loading?: boolean;
  context?: PlanningContext | undefined;
  plans: Plan[];
  actualActivities: CalendarActualActivity[];
  selectedDate: string;
  onSelectDate: (date: string) => void;
}) {
  const anchor = Temporal.PlainDate.from(selectedDate);
  const first = anchor.with({ day: 1 });
  const monday = first.subtract({ days: first.dayOfWeek - 1 });
  const count = 7 * Math.ceil((first.dayOfWeek - 1 + first.daysInMonth) / 7);
  const days = Array.from({ length: count }, (_, days) => monday.add({ days }));
  const last =
    days.at(-1)!.year > 9999 ? "9999-12-31" : days.at(-1)!.toString();
  const start = monday.toString();
  const inRange = (entry: { localDate: string }) =>
    entry.localDate >= start && entry.localDate <= last;
  const entries = groupEntries(
    plans.filter(inRange),
    actualActivities.filter(inRange),
  );
  const conflicts = overlaps(plans.filter(inRange));
  const reserved = new Set(
    days.map((d) => d.toString()).filter((day) => reservedDay(day, context)),
  );
  const monthItems = days
    .filter((d) => d.month === anchor.month)
    .flatMap((d) => entries.get(d.toString()) ?? []);
  const monthHeading = m.date_month_year({
    month: calendarMonth(anchor.month),
    year: String(anchor.year),
  });
  const today = localDateOffset(0);
  const [jump, setJump] = useState(false);
  const selected = useRef<HTMLButtonElement>(null);
  const keyboardMove = useRef(false);
  useLayoutEffect(() => {
    // A year change can hide the grid while the next journal window loads.
    if (keyboardMove.current && !loading) {
      selected.current?.focus();
      keyboardMove.current = false;
    }
  }, [selectedDate, loading]);

  function navigate(
    event: KeyboardEvent<HTMLButtonElement>,
    date: Temporal.PlainDate,
  ) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const offsets: Record<string, Temporal.DurationLike> = {
      ArrowLeft: { days: -1 },
      ArrowRight: { days: 1 },
      ArrowUp: { days: -7 },
      ArrowDown: { days: 7 },
      Home: { days: 1 - date.dayOfWeek },
      End: { days: 7 - date.dayOfWeek },
      PageUp: { months: event.shiftKey ? -12 : -1 },
      PageDown: { months: event.shiftKey ? 12 : 1 },
    };
    const delta = offsets[event.key];
    if (!delta) return;
    event.preventDefault();
    const next = date.add(delta);
    if (next.year < 1 || next.year > 9999 || next.toString() === selectedDate)
      return;
    keyboardMove.current = true;
    onSelectDate(next.toString());
  }

  return (
    <section
      className="bg-surface min-w-0 rounded-3xl border border-white/10 px-1 pb-3 sm:px-3"
      aria-label={m.month_calendar()}
    >
      <div className="flex items-center justify-between gap-1 px-1 py-1.5">
        <button
          type="button"
          className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-white/10"
          aria-label={m.v_cal_prev()}
          disabled={anchor.year === 1 && anchor.month === 1}
          onClick={() =>
            onSelectDate(anchor.subtract({ months: 1 }).toString())
          }
        >
          <ChevronLeft className="size-5" />
        </button>
        <button
          type="button"
          className="flex min-h-11 items-center gap-2 rounded-xl px-1 text-center text-sm font-bold hover:bg-white/5 min-[360px]:text-base sm:text-lg"
          aria-expanded={jump}
          aria-label={m.v_cal_pick() + " · " + monthHeading}
          onClick={() => setJump(!jump)}
        >
          <span aria-live="polite" className="first-letter:uppercase">
            {monthHeading}
          </span>
          <CalendarDays
            aria-hidden="true"
            className="text-brand size-4 shrink-0"
          />
        </button>
        <button
          type="button"
          className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-white/10"
          aria-label={m.v_cal_next()}
          disabled={anchor.year === 9999 && anchor.month === 12}
          onClick={() => onSelectDate(anchor.add({ months: 1 }).toString())}
        >
          <ChevronRight className="size-5" />
        </button>
      </div>
      {jump && (
        <label className="mb-2 flex flex-wrap items-center justify-center gap-2 text-sm">
          {m.v_cal_date()}
          <input
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            className="rounded-xl bg-stone-950 px-3"
            value={selectedDate}
            onChange={(event) => {
              if (
                event.currentTarget.validity.valid &&
                event.currentTarget.value
              )
                onSelectDate(event.currentTarget.value);
            }}
          />
        </label>
      )}
      <div
        aria-hidden="true"
        className="mb-1 grid grid-cols-7 text-center text-[0.67rem] font-semibold text-stone-400 uppercase"
      >
        {days.slice(0, 7).map((d) => (
          <span key={d.dayOfWeek}>{weekday(d).replace(/\.$/, "")}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0.5 sm:gap-1">
        {days.map((date) => {
          const key = date.toString();
          const isSelected = key === selectedDate;
          const items = entries.get(key) ?? [];
          const label = [
            fullCalendarDate(date),
            ...(conflicts.has(key) ? [m.overview_overlap()] : []),
            ...(reserved.has(key) ? [m.schedule_blocked()] : []),
            ...items.map((item) =>
              [item.title, item.detail].filter(Boolean).join(" · "),
            ),
          ].join(" · ");
          return (
            <button
              type="button"
              key={key}
              ref={isSelected ? selected : undefined}
              data-date={key}
              aria-label={label}
              aria-pressed={isSelected}
              aria-current={key === today ? "date" : undefined}
              tabIndex={isSelected ? 0 : -1}
              disabled={date.year < 1 || date.year > 9999}
              onClick={() => onSelectDate(key)}
              onKeyDown={(e) => navigate(e, date)}
              className={`${conflicts.has(key) ? "outline-2 -outline-offset-2 outline-orange-300" : ""} flex min-h-12 min-w-0 flex-col items-center justify-start gap-1 rounded-xl py-1 text-sm hover:bg-white/10 focus-visible:z-10 focus-visible:outline-white motion-safe:transition-colors sm:min-h-[4.25rem] sm:px-1 ${isSelected ? "ring-brand bg-yellow-300/10 ring-2 ring-inset" : date.month !== anchor.month ? "text-stone-400" : items.length ? "bg-white/[0.065]" : date.dayOfWeek > 5 ? "bg-white/[0.03] text-stone-300" : "text-stone-200"}`}
            >
              <span
                className={`flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full font-semibold ${key === today ? "bg-brand px-1 text-stone-950" : ""}`}
              >
                {date.day}
                {reserved.has(key) && (
                  <CalendarOff aria-hidden="true" className="size-3 shrink-0" />
                )}
              </span>
              <span
                aria-hidden="true"
                className="flex w-full min-w-0 justify-center gap-0.5 sm:flex-col"
              >
                {items.slice(0, 2).map((item, i) => (
                  <span
                    key={i}
                    className={`flex min-w-0 items-center justify-center gap-0.5 ${markers[item.kind].color} ${items.length > 2 && i === 1 ? "hidden sm:flex" : ""}`}
                  >
                    <Marker kind={item.kind} />
                    <span className="hidden truncate text-[0.7rem] font-semibold sm:block">
                      {item.amount || item.sport}
                    </span>
                  </span>
                ))}
                {items.length > 2 && (
                  <span className="text-[0.65rem] font-bold text-stone-200 sm:hidden">
                    +{items.length - 1}
                  </span>
                )}
              </span>
              {items.length === 1 && items[0]!.amount && (
                <span
                  aria-hidden="true"
                  className="hidden w-full truncate text-[0.6875rem] leading-3 text-stone-300 sm:block"
                >
                  {items[0]!.sport}
                </span>
              )}
              {items.length > 2 && (
                <span aria-hidden="true" className="hidden text-xs sm:block">
                  +{items.length - 2}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-white/10 px-1 pt-3 text-xs text-stone-200">
        {(["logged", "planned", "closed"] as const).map((kind) => {
          const total = monthItems.filter((item) => item.kind === kind).length;
          if (!total && kind === "closed") return null;
          return (
            <span key={kind} className="flex items-center gap-1">
              <Marker kind={kind} />
              {kind === "logged"
                ? m.month_logged({ total })
                : kind === "planned"
                  ? m.month_planned({ total })
                  : m.month_closed({ total })}
            </span>
          );
        })}
        {reserved.size > 0 && (
          <span className="flex items-center gap-1">
            <CalendarOff aria-hidden="true" className="size-3.5" />
            {m.schedule_blocked()}
          </span>
        )}
      </div>
    </section>
  );
}
