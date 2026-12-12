import { reservedDay } from "./reschedule";
import type { PlanningContext } from "@/lib/planner";
import { occupiedDate } from "./journal";
import { useEffect, useRef, useState } from "react";
import { Temporal } from "temporal-polyfill";

import { Button } from "@/components/ui/button";
import { weekday, formatLocalDateWithYear } from "@/lib/date";
import type { PlannerApi, PlannerCalendar, NewPlan } from "@/lib/planner";
import { m } from "@/paraglide/messages.js";

import { draftBlock, type Scenario } from "./training-block";
type Entry = { plan: NewPlan; included: boolean };
type Draft = { key: string; revision: number; entries: Entry[] };
export function TrainingBlock({
  start,
  scenario,
  disabled = false,
  context,
  api,
  calendar,
  saved,
  ask,
}: {
  ask?: (() => void) | undefined;
  start: string;
  context?: PlanningContext;
  disabled?: boolean;
  scenario?: Scenario | undefined;
  api: Pick<PlannerApi, "applyBatch">;
  calendar: PlannerCalendar;
  saved: (key: string, count: number) => void;
}) {
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (scenario && panel.current) {
      panel.current.open = true;
      panel.current.querySelector<HTMLInputElement>("input")?.focus();
    }
  }, [scenario]);
  const [draft, setDraft] = useState<Draft>();
  const [saving, lock] = useState(false);
  const busy = saving || disabled;
  const [error, setError] = useState("");
  const anchor = Temporal.PlainDate.from(start);
  const occupied = (date: string) =>
    occupiedDate(calendar, date) || reservedDay(date, context);
  const selected =
    draft?.entries.filter((e) => e.included).map((e) => e.plan) ?? [];
  const stale = draft && draft.revision !== calendar.calendarRevision;
  const field =
    "block w-full rounded-xl border border-white/15 bg-stone-950 px-3";
  return (
    <details className="panel" ref={panel}>
      <summary className="text-brand font-bold">{m.rd_block()}</summary>
      <p className="mb-3 text-sm text-stone-300">
        {m.rd_block_help({ date: formatLocalDateWithYear(start) })}
      </p>
      <form
        onChange={() => {
          setDraft(undefined);
          setError("");
        }}
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          const form = new FormData(e.currentTarget);
          const text = (name: string) => {
            const v = form.get(name);
            return typeof v === "string" ? v : "";
          };
          const date = text("event");
          try {
            const plans = draftBlock(
              start,
              text("title"),
              text("sport"),
              form.getAll("day").map(Number),
              text("weeks")
                .trim()
                .split(/[,\s]+/)
                .map(Number),
              date || form.get("km")
                ? { date, km: Number(form.get("km")) }
                : undefined,
            );
            setDraft({
              key: "block-" + crypto.randomUUID(),
              revision: calendar.calendarRevision,
              entries: plans.map((plan) => ({
                plan,
                included: !occupied(plan.localDate),
              })),
            });
            setError("");
          } catch {
            setError(m.rd_block_invalid());
          }
        }}
      >
        <fieldset disabled={busy} className="grid min-w-0 gap-3 text-sm">
          <label>
            {m.rd_block_title()}
            <input
              name="title"
              defaultValue={scenario ? m.v_scenario() : undefined}
              className={field}
              required
              maxLength={70}
            />
          </label>
          <select
            name="sport"
            defaultValue={scenario?.sport}
            aria-label={m.rd_block_sport()}
            className={field}
          >
            <option value="running">{m.planner_sport_running()}</option>
            <option value="walking">{m.planner_sport_walking()}</option>
          </select>
          <div className="flex flex-wrap gap-1">
            {Array.from({ length: 7 }, (_, i) => (
              <label
                className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-white/10 px-2"
                key={i}
              >
                <input
                  type="checkbox"
                  name="day"
                  defaultChecked={
                    i % 2 === 0 && i / 2 < (scenario?.sessions ?? 1)
                  }
                  value={i}
                />
                {weekday(anchor.add({ days: i }))}
              </label>
            ))}
          </div>
          <label>
            {m.rd_minutes()}
            <input
              name="weeks"
              className={field}
              defaultValue={
                scenario
                  ? Array<number>(scenario.weeks)
                      .fill(scenario.minutes)
                      .join(", ")
                  : "30, 30, 30, 30"
              }
              required
            />
          </label>
          <label>
            {m.rd_event()}
            <input
              type="date"
              name="event"
              min={start}
              max={anchor.add({ weeks: 8 }).toString()}
              className={field}
            />
          </label>
          <label>
            {m.rd_event_distance()}
            <input
              name="km"
              type="number"
              step="any"
              min="0.01"
              max="1000"
              className={field}
            />
          </label>
          <Button variant="outline" type="submit">
            {m.rd_preview_block()}
          </Button>
        </fieldset>
      </form>
      {draft && (
        <div className="mt-4">
          <h3 className="font-bold">{m.rd_block_review()}</h3>
          {draft.entries.map(({ plan, included }, i) => {
            const step = plan.blocks[0]!.steps[0]!;
            return (
              <label key={plan.localDate} className="action-row text-sm">
                <input
                  type="checkbox"
                  checked={included}
                  disabled={busy}
                  onChange={() =>
                    setDraft({
                      ...draft,
                      key: "block-" + crypto.randomUUID(),
                      entries: draft.entries.map((e, j) =>
                        i === j ? { ...e, included: !included } : e,
                      ),
                    })
                  }
                />
                <span>
                  {formatLocalDateWithYear(plan.localDate)} ·{" "}
                  {step.targetKind === "duration"
                    ? m.today_plan_duration_min({
                        minutes: step.targetValue / 60,
                      })
                    : m.rd_race_km({ km: step.targetValue / 1000 })}
                  {occupied(plan.localDate) && (
                    <strong className="block text-amber-300">
                      {reservedDay(plan.localDate, context)
                        ? m.schedule_blocked()
                        : m.rd_collision()}
                    </strong>
                  )}
                </span>
              </label>
            );
          })}
          {stale && <p role="alert">{m.rd_stale()}</p>}
          <Button
            disabled={busy || !selected.length || !!stale}
            className="mt-3 w-full"
            onClick={() =>
              void (async () => {
                if (busy || stale) return;
                lock(true);
                try {
                  await api.applyBatch(
                    draft.key,
                    selected.map((input) => ({
                      operation: "createPlan",
                      input,
                    })),
                    draft.revision,
                  );
                  setDraft(undefined);
                  setError("");
                  saved(draft.key, selected.length);
                } catch {
                  setError(m.rd_apply_error());
                } finally {
                  lock(false);
                }
              })()
            }
          >
            {m.rd_accept_block({ count: selected.length })}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-amber-200">
          {error}
        </p>
      )}
      {ask && (
        <button className="action-row text-brand" onClick={ask}>
          {m.rd_ask_block()} ↗
        </button>
      )}
    </details>
  );
}
