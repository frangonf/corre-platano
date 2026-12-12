import { useEffect, useRef, useState, type FormEvent } from "react";
import { Temporal } from "temporal-polyfill";
import { Button } from "@/components/ui/button";
import { formatLocalDateWithYear } from "@/lib/date";
import { reservedDay } from "./reschedule";
import type {
  Plan,
  PlannerApi,
  PlannerCalendar,
  PlanningContext,
} from "@/lib/planner";
import { m } from "@/paraglide/messages.js";
import { planTitle } from "./calendar-labels";
import {
  calendarWindow,
  formString,
  occupiedDate,
  planToInput,
} from "./journal";

type Mode = "edit" | "move" | "copy" | "repeat";
type Draft = { mode: Mode; revision: number; key: string };
const field =
  "mt-1 block w-full min-w-0 rounded-xl border border-divider bg-stone-950 px-3";

export function AgendaActions({
  editRequest,
  consumeRequest,
  plan,
  calendar,
  context,
  api,
  busy,
  onBusy,
  onSaved,
}: {
  editRequest?: Pick<Draft, "revision" | "key"> | undefined;
  consumeRequest?: () => void;
  plan: Plan;
  calendar: PlannerCalendar;
  context: PlanningContext;
  api: Pick<PlannerApi, "updatePlan" | "copyPlan" | "applyBatch">;
  busy: boolean;
  onBusy: (value: boolean) => void;
  onSaved: (key: string, destination: string, message: string) => Promise<void>;
}) {
  const [localDraft, setLocalDraft] = useState<Draft>();
  // Refocusing an existing draft must keep its original calendar revision.
  const draft: Draft | undefined =
    editRequest && localDraft?.mode !== "edit"
      ? { mode: "edit", key: editRequest.key, revision: editRequest.revision }
      : localDraft;
  function setDraft(next: Draft | undefined) {
    if (editRequest) consumeRequest?.();
    setLocalDraft(next);
  }
  const [date, setDate] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const labels = {
    edit: m.agenda_edit(),
    move: m.planner_move_button(),
    copy: m.planner_copy_button(),
    repeat: m.agenda_repeat(),
  };
  const options: Mode[] =
    plan.status === "planned" && !plan.actuals.length
      ? ["edit", "move", "copy", "repeat"]
      : ["copy", "repeat"];
  const start = Temporal.PlainDate.from(plan.localDate);
  const [min, max] = calendarWindow(start.year);
  const dates = Array.from({ length: 8 }, (_, i) =>
    start.add({ weeks: i + 1 }).toString(),
  ).filter((day) => day.length === 10 && day <= max);
  const mode = draft?.mode;
  const stale =
    draft &&
    (draft.revision !== calendar.calendarRevision ||
      !options.includes(draft.mode));
  const titleField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editRequest && !busy) titleField.current?.focus();
  }, [editRequest, busy]);
  const restricted = reservedDay(date, context);
  const collision =
    (mode === "move" || mode === "copy") &&
    (occupiedDate(calendar, date) || restricted);
  function choose(next?: Mode) {
    setFailed(false);
    if (!next || next === mode) {
      setDraft(undefined);
      return;
    }
    setDraft({
      mode: next,
      revision: calendar.calendarRevision,
      key: crypto.randomUUID(),
    });
    setDate(dates[0] ?? "");
    setSelected(
      dates
        .slice(0, 4)
        .filter((d) => !occupiedDate(calendar, d) && !reservedDay(d, context)),
    );
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy || stale) return;
    const { key, revision, mode } = draft;
    const form = new FormData(event.currentTarget);
    const weeks = dates.filter((d) => selected.includes(d));
    const destination =
      mode === "edit" ? plan.localDate : mode === "repeat" ? weeks[0] : date;
    if (
      !destination ||
      destination.length !== 10 ||
      destination < min ||
      destination > max ||
      ((mode === "copy" || mode === "move") && destination === plan.localDate)
    )
      return;
    onBusy(true);
    setFailed(false);
    let message: string;
    try {
      if (mode === "repeat") {
        await api.applyBatch(
          key,
          weeks.map((day) => ({
            operation: "copyPlan",
            input: {
              sourcePlanId: plan.id,
              expectedRowRevision: plan.rowRevision,
              localDate: day,
            },
          })),
          revision,
        );
        message = m.rd_added({ count: weeks.length });
      } else if (mode === "copy") {
        await api.copyPlan(
          plan.id,
          destination,
          plan.localTime ?? undefined,
          revision,
          key,
        );
        message = m.planner_copied_status();
      } else {
        const input = planToInput(plan, destination);
        if (mode === "edit") {
          input.title = formString(form, "title");
          input.notes = formString(form, "notes");
          const time = formString(form, "time");
          if (time) input.localTime = time;
          else delete input.localTime;
        }
        await api.updatePlan(
          plan.id,
          { plan: input, status: plan.status },
          plan.rowRevision,
          revision,
          key,
        );
        message =
          mode === "move"
            ? m.planner_moved_status()
            : m.planner_plan_updated_status();
      }
      setDraft(undefined);
      await onSaved(key, destination, message);
    } catch {
      setFailed(true);
    } finally {
      onBusy(false);
    }
  }
  return (
    <div
      role="group"
      aria-label={m.agenda_actions({ title: planTitle(plan) })}
      className="mb-3"
    >
      <div className="flex flex-wrap gap-1">
        {options.map((o) => (
          <button
            type="button"
            className="aria-pressed:bg-brand min-h-11 flex-1 rounded-xl bg-white/5 px-2 text-sm font-medium aria-pressed:text-stone-950"
            key={o}
            aria-pressed={mode === o}
            disabled={busy}
            onClick={() => choose(o)}
          >
            {labels[o]}
          </button>
        ))}
      </div>
      {draft && (
        <form
          key={mode}
          className="mt-2 space-y-3 rounded-2xl bg-stone-950/60 p-3"
          onSubmit={(event) => void save(event)}
          onChange={() => {
            setFailed(false);
            setDraft({ ...draft, key: crypto.randomUUID() });
          }}
        >
          <fieldset className="grid min-w-0 gap-2" disabled={busy || !!stale}>
            {mode === "edit" ? (
              <>
                <label>
                  {m.planner_form_plan_title()}
                  <input
                    ref={titleField}
                    name="title"
                    className={field}
                    defaultValue={plan.title ?? ""}
                    maxLength={200}
                  />
                </label>
                <label>
                  {m.agenda_time()}
                  <input
                    name="time"
                    type="time"
                    className={field}
                    defaultValue={plan.localTime ?? ""}
                  />
                </label>
                <label>
                  {m.planner_edit_notes_placeholder()}
                  <textarea
                    name="notes"
                    maxLength={10000}
                    className={field + " py-2"}
                    defaultValue={plan.notes ?? ""}
                  />
                </label>
              </>
            ) : mode === "repeat" ? (
              <>
                <p className="text-stone-300">{m.agenda_repeats()}</p>
                {dates.map((day) => (
                  <label key={day} className="action-row py-1">
                    <input
                      type="checkbox"
                      className="size-4 accent-yellow-300"
                      checked={selected.includes(day)}
                      onChange={(event) =>
                        setSelected(
                          event.target.checked
                            ? [...selected, day]
                            : selected.filter((d) => d !== day),
                        )
                      }
                    />
                    <span>
                      {formatLocalDateWithYear(day)}
                      {(occupiedDate(calendar, day) ||
                        reservedDay(day, context)) && (
                        <strong className="block text-amber-300">
                          {reservedDay(day, context)
                            ? m.schedule_blocked()
                            : m.rd_collision()}
                        </strong>
                      )}
                    </span>
                  </label>
                ))}
              </>
            ) : (
              <>
                <label>
                  {m.agenda_destination()}
                  <input
                    className={field}
                    type="date"
                    min={min}
                    max={max}
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
                {collision && (
                  <label key={date} className="action-row text-amber-300">
                    <input type="checkbox" required />
                    {restricted ? m.schedule_override() : m.agenda_occupied()}
                  </label>
                )}
              </>
            )}
            <Button
              type="submit"
              disabled={
                mode === "repeat"
                  ? !selected.length
                  : (mode === "copy" || mode === "move") &&
                    date === plan.localDate
              }
            >
              {mode === "repeat"
                ? m.rd_accept_block({ count: selected.length })
                : mode === "edit"
                  ? m.planner_edit_save()
                  : labels[draft.mode] + " · " + formatLocalDateWithYear(date)}
            </Button>
          </fieldset>
          {stale && <p role="alert">{m.rd_stale()}</p>}
          {failed && <p role="alert">{m.rd_apply_error()}</p>}
          <button
            type="button"
            disabled={busy}
            className="min-h-11 w-full text-stone-300"
            onClick={() => choose()}
          >
            {m.agenda_close()}
          </button>
        </form>
      )}
    </div>
  );
}
