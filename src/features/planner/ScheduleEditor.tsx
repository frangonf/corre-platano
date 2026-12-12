import { useState } from "react";
import { Temporal } from "temporal-polyfill";
import { Button } from "@/components/ui/button";
import { weekday } from "@/lib/date";
import type { PlanningContext, PlanningContextInput } from "@/lib/planner";
import { m } from "@/paraglide/messages.js";
import { formString } from "./journal";

const field =
  "w-full rounded-xl border border-divider bg-stone-950 px-3 py-2 text-sm";
const monday = Temporal.PlainDate.from("2026-01-05");

export function ScheduleEditor({
  context,
  busy,
  save,
}: {
  context: PlanningContext;
  busy: boolean;
  save: (input: PlanningContextInput) => Promise<void>;
}) {
  const [dates, setDates] = useState(context.keyDates.join("\n"));
  const [day, setDay] = useState("");
  const [failed, setFailed] = useState(false);
  const lines = (value: string) =>
    value
      .split("\n")
      .map((v) => v.trim())
      .filter(Boolean);
  function withDay() {
    const values = lines(dates);
    if (
      day &&
      day.length === 10 &&
      !day.startsWith("0000") &&
      !values.some((line) => line.split(/\s/)[0] === day)
    )
      values.push(day);
    return values;
  }
  return (
    <details className="panel">
      <summary className="cursor-pointer font-semibold text-yellow-200">
        {m.planner_context_heading()}
      </summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          const data = new FormData(event.currentTarget);
          setFailed(false);
          void save({
            unavailableWeekdays: data.getAll("off").map(Number),
            availability: lines(formString(data, "availability")),
            keyDates: withDay(),
            preferences: formString(data, "preferences"),
            constraints: formString(data, "constraints"),
          }).catch(() => setFailed(true));
        }}
      >
        <fieldset className="mt-3 grid min-w-0 gap-4 text-sm" disabled={busy}>
          <legend className="mb-2 font-semibold">{m.schedule_days()}</legend>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: 7 }, (_, i) => {
              const date = monday.add({ days: i });
              return (
                <label
                  className="has-checked:text-brand grid min-h-14 cursor-pointer place-items-center rounded-xl bg-white/5 py-1 text-xs has-checked:bg-yellow-300/15"
                  key={i}
                >
                  <span aria-hidden="true">{weekday(date)}</span>
                  <input
                    name="off"
                    type="checkbox"
                    className="size-4 accent-yellow-300"
                    value={date.dayOfWeek}
                    aria-label={weekday(date, "long")}
                    defaultChecked={
                      context.unavailableWeekdays?.includes(date.dayOfWeek) ??
                      false
                    }
                  />
                </label>
              );
            })}
          </div>
          <p className="text-stone-300">{m.schedule_hint()}</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-auto">
              {m.schedule_date()}
              <input
                min="0001-01-01"
                max="9999-12-31"
                type="date"
                className={field}
                value={day}
                onChange={(event) => setDay(event.target.value)}
              />
            </label>
            <Button
              type="button"
              disabled={!day}
              variant="outline"
              onClick={() => {
                setDates(withDay().join("\n"));
                setDay("");
              }}
            >
              {m.schedule_add()}
            </Button>
          </div>
          <div>
            <label>
              {m.planner_context_key_dates()}
              <textarea
                name="keyDates"
                value={dates}
                onChange={(event) => setDates(event.target.value)}
                className={field}
              />
            </label>
            <p className="text-xs text-stone-400">{m.schedule_format()}</p>
          </div>
          <label>
            {m.planner_context_availability()}
            <textarea
              name="availability"
              defaultValue={context.availability.join("\n")}
              className={field}
            />
          </label>
          <label>
            {m.planner_context_preferences()}
            <textarea
              name="preferences"
              defaultValue={context.preferences ?? ""}
              className={field}
            />
          </label>
          <label>
            {m.planner_context_constraints()}
            <textarea
              name="constraints"
              defaultValue={context.constraints ?? ""}
              className={field}
            />
          </label>
          {failed && (
            <p role="alert" className="text-red-300">
              {m.rd_apply_error()}
            </p>
          )}
          <Button type="submit">{m.planner_context_save()}</Button>
        </fieldset>
      </form>
    </details>
  );
}
