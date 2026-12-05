import {
  createViewMonthGrid,
  type CalendarEventExternal,
} from "@schedule-x/calendar";
import { createCalendarControlsPlugin } from "@schedule-x/calendar-controls";
import { createEventsServicePlugin } from "@schedule-x/events-service";
import { ScheduleXCalendar, useCalendarApp } from "@schedule-x/react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import "temporal-polyfill/global";
import "@schedule-x/theme-default/dist/index.css";

import type { ActivityListItem } from "@/lib/activity-library";
import { localDateOffset } from "@/lib/date";
import { formatDistance, formatDuration } from "@/features/activities/format";
import type {
  CalendarActualActivity,
  NewPlan,
  Plan,
  PlanActualSuggestion,
  PlannerApi,
  StepIntensityKind,
  PlannerCalendar,
  WorkoutBlockInput,
  WorkoutStepInput,
} from "@/lib/planner";

function mutationKey(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

function formString(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}

function planToInput(plan: Plan, localDate = plan.localDate): NewPlan {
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

function planTitle(plan: Plan): string {
  return plan.title?.trim() || `${plan.sport} workout`;
}

function scheduleXEventId(prefix: string, sourceId: string): string {
  return `${prefix}-${sourceId.replaceAll(/[^a-zA-Z0-9_-]/g, "-")}`;
}

function actualTitle(actual: CalendarActualActivity): string {
  return `${actual.origin === "fit" ? "Recorded" : "Manual"} ${actual.sport}`;
}

function actualSummary(actual: CalendarActualActivity): string {
  const parts: string[] = [];
  if (actual.durationSeconds != null) {
    parts.push(formatDuration(actual.durationSeconds));
  }
  if (actual.distanceM != null) {
    parts.push(formatDistance(actual.distanceM));
  }
  if (actual.sessionRpe != null) {
    parts.push(`RPE ${actual.sessionRpe}`);
  }
  return parts.join(" · ");
}

function calendarEvents(
  plans: Plan[],
  actualActivities: CalendarActualActivity[],
): CalendarEventExternal[] {
  const planItems = plans.map((plan) => {
    if (plan.localTime) {
      const start = Temporal.ZonedDateTime.from(
        `${plan.localDate}T${plan.localTime}:00[Europe/Madrid]`,
      );
      return {
        id: plan.id,
        title: planTitle(plan),
        start,
        end: start.add({
          seconds: Math.round(plan.targetDurationSeconds ?? 3_600),
        }),
        description: plan.status,
        calendarId: "planned",
        _options: { disableDND: true, disableResize: true },
      };
    }
    const date = Temporal.PlainDate.from(plan.localDate);
    return {
      id: plan.id,
      title: planTitle(plan),
      start: date,
      end: date,
      description: plan.status,
      calendarId: "planned",
      _options: { disableDND: true, disableResize: true },
    };
  });
  const actualItems = actualActivities.map((actual) => {
    const date = Temporal.PlainDate.from(actual.localDate);
    const summary = actualSummary(actual);
    return {
      id: scheduleXEventId("actual", actual.activityId),
      title: `${actualTitle(actual)}${actual.distanceM == null ? "" : ` · ${formatDistance(actual.distanceM)}`}`,
      start: date,
      end: date,
      description: summary || "Recorded activity",
      calendarId: actual.origin === "fit" ? "recorded" : "manual",
      _options: { disableDND: true, disableResize: true },
    } satisfies CalendarEventExternal;
  });
  return [...planItems, ...actualItems];
}

function rememberedCalendarDate(): Temporal.PlainDate {
  const saved = localStorage.getItem("planner-selected-date");
  try {
    return Temporal.PlainDate.from(saved || localDateOffset(0));
  } catch {
    return Temporal.PlainDate.from(localDateOffset(0));
  }
}

type PlannerCalendarView = "month" | "week";

function ActualActivityCard({
  actual,
  onSelectActivity,
}: {
  actual: CalendarActualActivity;
  onSelectActivity: (activityId: string) => void;
}) {
  const className = `w-full rounded-xl border p-3 text-left ${actual.origin === "fit" ? "border-lime-300/20 bg-lime-300/10" : "border-blue-300/20 bg-blue-300/10"}`;
  const content = (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{actualTitle(actual)}</p>
        {actualSummary(actual) && (
          <p className="mt-1 text-xs text-stone-300">{actualSummary(actual)}</p>
        )}
      </div>
      <span className="rounded-full bg-white/10 px-2 py-1 text-[0.65rem] text-stone-200">
        {actual.linkedPlanId ? "Linked" : "Actual"}
      </span>
    </div>
  );
  return actual.origin === "fit" ? (
    <button
      type="button"
      className={className}
      onClick={() => onSelectActivity(actual.activityId)}
      aria-label={`Open ${actualTitle(actual)} activity`}
    >
      {content}
    </button>
  ) : (
    <article className={className}>{content}</article>
  );
}

function targetSummary(plan: Plan): string {
  const parts: string[] = [];
  if (plan.targetDurationSeconds) {
    parts.push(`${Math.round(plan.targetDurationSeconds / 60)} min`);
  }
  if (plan.targetDistanceM) {
    parts.push(`${(plan.targetDistanceM / 1_000).toFixed(2)} km`);
  }
  return parts.join(" · ");
}

function MonthCalendar({
  plans,
  actualActivities,
  selectedDate,
  onSelectDate,
}: {
  plans: Plan[];
  actualActivities: CalendarActualActivity[];
  selectedDate: string;
  onSelectDate: (date: string) => void;
}) {
  const [calendarControls] = useState(() => createCalendarControlsPlugin());
  const [eventsService] = useState(() => createEventsServicePlugin());
  const calendarApp = useCalendarApp(
    {
      views: [createViewMonthGrid()],
      defaultView: "month-grid",
      selectedDate: Temporal.PlainDate.from(selectedDate),
      firstDayOfWeek: 1,
      timezone: "Europe/Madrid",
      isResponsive: false,
      isDark: true,
      monthGridOptions: { nEventsPerDay: 3 },
      calendars: {
        planned: {
          colorName: "planned",
          darkColors: {
            main: "#fde047",
            container: "#713f12",
            onContainer: "#fef9c3",
          },
        },
        recorded: {
          colorName: "recorded",
          darkColors: {
            main: "#86efac",
            container: "#14532d",
            onContainer: "#dcfce7",
          },
        },
        manual: {
          colorName: "manual",
          darkColors: {
            main: "#93c5fd",
            container: "#1e3a8a",
            onContainer: "#dbeafe",
          },
        },
      },
      events: calendarEvents(plans, actualActivities),
      callbacks: {
        onSelectedDateUpdate: (date) => onSelectDate(date.toString()),
        onClickDate: (date) => onSelectDate(date.toString()),
        onEventClick: (event) => {
          const plan = plans.find((candidate) => candidate.id === event.id);
          if (plan) onSelectDate(plan.localDate);
        },
      },
    },
    [eventsService, calendarControls],
  );

  useEffect(() => {
    eventsService.set(calendarEvents(plans, actualActivities));
  }, [actualActivities, eventsService, plans]);

  useEffect(() => {
    calendarControls.setDate(Temporal.PlainDate.from(selectedDate));
  }, [calendarControls, selectedDate]);

  if (!calendarApp) return <p role="status">Preparing calendar…</p>;
  return (
    <div className="sx-react-calendar-wrapper h-fit overflow-hidden rounded-3xl bg-stone-900 text-stone-950">
      <ScheduleXCalendar calendarApp={calendarApp} />
    </div>
  );
}

function WeekList({
  plans,
  actualActivities,
  selectedDate,
  onSelectDate,
  onSelectActivity,
}: {
  plans: Plan[];
  actualActivities: CalendarActualActivity[];
  selectedDate: string;
  onSelectDate: (date: string) => void;
  onSelectActivity: (activityId: string) => void;
}) {
  const anchor = Temporal.PlainDate.from(selectedDate);
  const monday = anchor.subtract({ days: anchor.dayOfWeek - 1 });
  const dates = Array.from({ length: 7 }, (_, index) =>
    monday.add({ days: index }),
  );
  const sunday = monday.add({ days: 6 });
  const moveWeek = (days: number) =>
    onSelectDate(anchor.add({ days }).toString());

  return (
    <div className="overflow-hidden rounded-3xl border border-white/10 bg-stone-900">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 p-3">
        <button
          type="button"
          aria-label="Previous week"
          onClick={() => moveWeek(-7)}
          className="min-h-11 rounded-xl border border-white/15 px-4 text-sm font-semibold"
        >
          ←
        </button>
        <p className="text-center text-sm font-semibold">
          {monday.toLocaleString("en-GB", { day: "numeric", month: "short" })}
          {" – "}
          {sunday.toLocaleString("en-GB", {
            day: "numeric",
            month: "short",
            year: "numeric",
          })}
        </p>
        <button
          type="button"
          aria-label="Next week"
          onClick={() => moveWeek(7)}
          className="min-h-11 rounded-xl border border-white/15 px-4 text-sm font-semibold"
        >
          →
        </button>
      </div>
      <ol aria-label="Weekly plan" className="divide-y divide-white/10">
        {dates.map((date) => {
          const localDate = date.toString();
          const dayPlans = plans.filter((plan) => plan.localDate === localDate);
          const dayActuals = actualActivities.filter(
            (actual) => actual.localDate === localDate,
          );
          const isSelected = localDate === selectedDate;
          const isToday = localDate === localDateOffset(0);
          return (
            <li
              key={localDate}
              className={`grid grid-cols-[4.5rem_1fr] gap-3 p-4 ${isSelected ? "bg-yellow-300/5" : ""}`}
            >
              <button
                type="button"
                onClick={() => onSelectDate(localDate)}
                className={`min-h-11 rounded-xl p-2 text-left ${isSelected ? "bg-yellow-300 text-stone-950" : ""}`}
                aria-label={`Select ${localDate}`}
                aria-current={isToday ? "date" : undefined}
              >
                <span
                  className={`block text-xs font-semibold uppercase ${isSelected ? "text-stone-700" : "text-stone-400"}`}
                >
                  {date.toLocaleString("en-GB", { weekday: "short" })}
                </span>
                <span className="mt-1 block text-xl font-semibold">
                  {date.day}
                </span>
              </button>
              <div className="min-w-0">
                {dayPlans.length === 0 && dayActuals.length === 0 ? (
                  <p className="py-3 text-sm text-stone-500">Open day</p>
                ) : (
                  <div className="space-y-2">
                    {dayPlans.map((plan) => (
                      <article
                        key={plan.id}
                        className="rounded-xl bg-stone-950/70 p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold">
                              {planTitle(plan)}
                            </p>
                            <p className="mt-1 text-xs text-stone-400">
                              {plan.localTime || "Any time"}
                              {targetSummary(plan)
                                ? ` · ${targetSummary(plan)}`
                                : ""}
                            </p>
                          </div>
                          <span className="rounded-full bg-white/5 px-2 py-1 text-[0.65rem] text-stone-300 capitalize">
                            {plan.status}
                          </span>
                        </div>
                      </article>
                    ))}
                    {dayActuals.map((actual) => (
                      <ActualActivityCard
                        key={`actual:${actual.activityId}`}
                        actual={actual}
                        onSelectActivity={onSelectActivity}
                      />
                    ))}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function CalendarSurface({
  plans,
  actualActivities,
  selectedDate,
  onSelectDate,
  onSelectActivity,
}: {
  plans: Plan[];
  actualActivities: CalendarActualActivity[];
  selectedDate: string;
  onSelectDate: (date: string) => void;
  onSelectActivity: (activityId: string) => void;
}) {
  const [view, setView] = useState<PlannerCalendarView>(() =>
    localStorage.getItem("planner-calendar-view-v2") === "week"
      ? "week"
      : "month",
  );
  const selectView = (nextView: PlannerCalendarView) => {
    setView(nextView);
    localStorage.setItem("planner-calendar-view-v2", nextView);
  };
  const agendaPlans = plans.filter((plan) => plan.localDate === selectedDate);
  const agendaActuals = actualActivities.filter(
    (actual) => actual.localDate === selectedDate,
  );

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 rounded-2xl border border-white/10 bg-stone-900 p-1">
        {(["month", "week"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={view === option}
            onClick={() => selectView(option)}
            className="min-h-11 rounded-xl px-4 text-sm font-semibold capitalize aria-pressed:bg-yellow-300 aria-pressed:text-stone-950"
          >
            {option === "month" ? "Month" : "Week"}
          </button>
        ))}
      </div>
      {view === "month" ? (
        <MonthCalendar
          plans={plans}
          actualActivities={actualActivities}
          selectedDate={selectedDate}
          onSelectDate={onSelectDate}
        />
      ) : (
        <WeekList
          plans={plans}
          actualActivities={actualActivities}
          selectedDate={selectedDate}
          onSelectDate={onSelectDate}
          onSelectActivity={onSelectActivity}
        />
      )}
      {view === "month" && (
        <section className="rounded-3xl border border-yellow-300/25 bg-gradient-to-br from-stone-900 to-yellow-950/30 p-4 shadow-lg shadow-black/20">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-semibold tracking-wide text-yellow-200 uppercase">
              Day agenda · {selectedDate}
            </p>
            <span className="rounded-full bg-yellow-300/10 px-2.5 py-1 text-[0.65rem] font-semibold text-yellow-100 uppercase">
              Selected day
            </span>
          </div>
          {agendaPlans.length === 0 && agendaActuals.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-white/10 p-3 text-sm text-stone-400">
              No planned sessions or recorded activities.
            </p>
          ) : (
            <div className="mt-3 space-y-2 text-sm">
              {agendaPlans.map((plan) => (
                <div
                  key={plan.id}
                  className="rounded-xl border border-white/10 bg-stone-950/60 p-3"
                >
                  <strong>{plan.localTime || "Any time"}</strong> ·{" "}
                  {planTitle(plan)}
                </div>
              ))}
              {agendaActuals.map((actual) =>
                actual.origin === "fit" ? (
                  <button
                    key={`actual:${actual.activityId}`}
                    type="button"
                    className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-lime-300/30 bg-lime-300/10 p-3 text-left shadow-sm transition hover:border-lime-200/50 hover:bg-lime-300/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lime-300 active:scale-[0.99]"
                    onClick={() => onSelectActivity(actual.activityId)}
                    aria-label={`Open ${actualTitle(actual)} activity`}
                  >
                    <span className="min-w-0">
                      <strong className="block text-lime-100">
                        {actualTitle(actual)}
                      </strong>
                      {actualSummary(actual) && (
                        <span className="mt-1 block text-xs text-stone-300">
                          {actualSummary(actual)}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-lime-200">
                      View activity →
                    </span>
                  </button>
                ) : (
                  <div
                    key={`actual:${actual.activityId}`}
                    className="rounded-xl border border-blue-300/20 bg-blue-300/10 p-3"
                  >
                    <strong>{actual.localTime || "Manual"}</strong> ·{" "}
                    {actualTitle(actual)}
                    {actualSummary(actual) ? ` · ${actualSummary(actual)}` : ""}
                  </div>
                ),
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

type PlannerPageProps = {
  api: PlannerApi;
  calendar: PlannerCalendar;
  activities: ActivityListItem[];
  progress: ReactNode;
  shoes?: { id: string; name: string }[];
  onChanged: () => void | Promise<void>;
  onSelectActivity: (activityId: string) => void;
};

export function PlannerPage({
  api,
  calendar,
  activities,
  progress,
  shoes = [],
  onChanged,
  onSelectActivity,
}: PlannerPageProps) {
  const [tab, setTab] = useState<"calendar" | "progress">("calendar");
  const [selectedDate, setSelectedDate] = useState(() =>
    rememberedCalendarDate().toString(),
  );
  const [status, setStatus] = useState<string>();
  const [error, setError] = useState<string>();
  const [undoKey, setUndoKey] = useState<string>();

  const selectDate = (date: string) => {
    setSelectedDate(date);
    localStorage.setItem("planner-selected-date", date);
  };

  async function submitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const minutes = Number(data.get("minutes"));
    const structured = data.get("structured") === "on";
    let blocks: WorkoutBlockInput[];
    if (structured) {
      const warmup = Number(data.get("warmup"));
      const repeats = Number(data.get("repeats"));
      const workDistance = Number(data.get("workDistance"));
      const recoveryDistance = Number(data.get("recoveryDistance"));
      const cooldown = Number(data.get("cooldown"));
      const intensityKind = formString(data, "intensityKind");
      const intensityLow = Number(data.get("intensityLow"));
      const intensityHigh = Number(data.get("intensityHigh"));
      const workStep: WorkoutStepInput = {
        role: "work",
        targetKind: "distance",
        targetValue: workDistance,
      };
      if (
        ["pace", "heartRate", "heartRateZone"].includes(intensityKind) &&
        intensityLow > 0 &&
        intensityHigh >= intensityLow
      ) {
        workStep.intensityKind = intensityKind as StepIntensityKind;
        workStep.intensityLow = intensityLow;
        workStep.intensityHigh = intensityHigh;
      }
      blocks = [
        {
          steps: [
            {
              role: "warmup",
              targetKind: "duration",
              targetValue: warmup * 60,
            },
          ],
        },
        {
          repeatCount: repeats,
          steps: [
            workStep,
            {
              role: "recovery",
              targetKind: "distance",
              targetValue: recoveryDistance,
            },
          ],
        },
        {
          steps: [
            {
              role: "cooldown",
              targetKind: "duration",
              targetValue: cooldown * 60,
            },
          ],
        },
      ];
    } else {
      blocks = [
        {
          steps: [
            { role: "work", targetKind: "duration", targetValue: minutes * 60 },
          ],
        },
      ];
    }
    const input: NewPlan = {
      localDate: formString(data, "date"),
      sport: formString(data, "sport"),
      title: formString(data, "title"),
      blocks,
    };
    const time = formString(data, "time");
    const targetRpe = Number(data.get("targetRpe"));
    if (time) input.localTime = time;
    if (targetRpe >= 0 && targetRpe <= 10) input.targetRpe = targetRpe;
    setError(undefined);
    try {
      const key = mutationKey("create-plan");
      await api.createPlan(input, calendar.calendarRevision, key);
      setUndoKey(key);
      setStatus("Planned session saved.");
      event.currentTarget.reset();
      await onChanged();
    } catch (reason) {
      setError(String(reason));
    }
  }

  return (
    <section className="mt-8 space-y-6">
      <div>
        <p className="text-sm font-semibold tracking-[0.18em] text-yellow-300 uppercase">
          Planner and journal
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Plan</h1>
        <p className="mt-2 max-w-2xl text-sm text-stone-400">
          Local dates stay fixed. Planned targets never rewrite completed
          activity facts.
        </p>
      </div>

      <div className="grid grid-cols-2 rounded-2xl border border-white/10 bg-stone-900 p-1">
        {(["calendar", "progress"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            aria-pressed={tab === value}
            className="min-h-11 rounded-xl px-4 text-sm font-semibold capitalize aria-pressed:bg-yellow-300 aria-pressed:text-stone-950"
          >
            {value === "calendar" ? "Calendar" : "Progress"}
          </button>
        ))}
      </div>

      {tab === "progress" ? (
        progress
      ) : (
        <div className="space-y-6">
          <CalendarSurface
            plans={calendar.plans}
            actualActivities={calendar.actualActivities}
            selectedDate={selectedDate}
            onSelectDate={selectDate}
            onSelectActivity={onSelectActivity}
          />

          <details className="rounded-3xl border border-white/10 bg-stone-900 p-5">
            <summary className="cursor-pointer font-semibold text-yellow-200">
              Create planned session
            </summary>
            <form
              className="mt-5 grid gap-4"
              onSubmit={(event) => {
                void submitPlan(event);
              }}
            >
              <label className="grid gap-2 text-sm">
                Plan date
                <input
                  aria-label="Plan date"
                  name="date"
                  type="date"
                  required
                  value={selectedDate}
                  onChange={(event) => selectDate(event.currentTarget.value)}
                  className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
                />
              </label>
              <label className="grid gap-2 text-sm">
                Optional time
                <input
                  name="time"
                  type="time"
                  className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
                />
              </label>
              <label className="grid gap-2 text-sm">
                Sport
                <select
                  name="sport"
                  defaultValue="running"
                  className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
                >
                  <option value="running">Running</option>
                  <option value="walking">Walking</option>
                  <option value="cycling">Cycling</option>
                  <option value="other">Other</option>
                </select>
              </label>
              <label className="grid gap-2 text-sm">
                Plan title
                <input
                  aria-label="Plan title"
                  name="title"
                  placeholder="Easy run"
                  className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
                />
              </label>
              <label className="grid gap-2 text-sm">
                Target minutes
                <input
                  aria-label="Target minutes"
                  name="minutes"
                  type="number"
                  min="1"
                  defaultValue="45"
                  className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
                />
              </label>
              <label className="grid gap-2 text-sm">
                Target RPE
                <input
                  name="targetRpe"
                  type="number"
                  min="0"
                  max="10"
                  defaultValue="3"
                  className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
                />
              </label>
              <StructuredFields />
              <button
                type="submit"
                className="min-h-11 rounded-xl bg-yellow-300 px-4 font-semibold text-stone-950"
              >
                Save planned session
              </button>
            </form>
          </details>

          <JournalAndTemplates
            api={api}
            calendar={calendar}
            shoes={shoes}
            onChanged={onChanged}
            setStatus={setStatus}
            setError={setError}
            setUndoKey={setUndoKey}
          />

          <PlanCards
            plans={calendar.plans}
            activities={activities}
            api={api}
            calendarRevision={calendar.calendarRevision}
            onChanged={onChanged}
            setStatus={setStatus}
            setError={setError}
            setUndoKey={setUndoKey}
          />
        </div>
      )}

      {status && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl bg-lime-300/10 p-4 text-sm text-lime-200"
        >
          <span>{status}</span>
          {undoKey && (
            <button
              type="button"
              className="min-h-11 rounded-xl border border-lime-200/30 px-4 font-semibold"
              onClick={() => {
                const undoMutationKey = mutationKey("undo");
                void api
                  .undo(undoKey, calendar.calendarRevision, undoMutationKey)
                  .then(async () => {
                    setStatus("Change undone.");
                    setUndoKey(undefined);
                    await onChanged();
                  })
                  .catch((reason: unknown) => setError(String(reason)));
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}

function StructuredFields() {
  return (
    <details className="rounded-2xl border border-white/10 p-4">
      <summary className="cursor-pointer text-sm font-semibold">
        Add workout structure
      </summary>
      <label className="mt-4 flex min-h-11 items-center gap-3 text-sm">
        <input name="structured" type="checkbox" />
        Use warm-up, repeated work/recovery, and cooldown
      </label>
      <div className="grid grid-cols-2 gap-3">
        <NumberField name="warmup" label="Warm-up min" value="10" />
        <NumberField name="repeats" label="Repeats" value="6" />
        <NumberField name="workDistance" label="Work metres" value="400" />
        <NumberField
          name="recoveryDistance"
          label="Recovery metres"
          value="200"
        />
        <NumberField name="cooldown" label="Cooldown min" value="10" />
        <label className="mt-3 grid gap-1 text-xs text-stone-300">
          Optional work intensity
          <select
            name="intensityKind"
            className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3 text-sm"
          >
            <option value="">No intensity target</option>
            <option value="pace">Pace (seconds/km)</option>
            <option value="heartRate">Heart rate (bpm)</option>
            <option value="heartRateZone">Heart-rate zone number</option>
          </select>
        </label>
        <NumberField name="intensityLow" label="Intensity low" value="300" />
        <NumberField name="intensityHigh" label="Intensity high" value="330" />
      </div>
    </details>
  );
}

function NumberField({
  name,
  label,
  value,
  min = "1",
  max,
}: {
  name: string;
  label: string;
  value: string;
  min?: string;
  max?: string;
}) {
  return (
    <label className="mt-3 grid gap-1 text-xs text-stone-300">
      {label}
      <input
        name={name}
        type="number"
        min={min}
        max={max}
        defaultValue={value}
        className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3 text-sm"
      />
    </label>
  );
}

function JournalAndTemplates({
  api,
  calendar,
  shoes,
  onChanged,
  setStatus,
  setError,
  setUndoKey,
}: {
  api: PlannerApi;
  calendar: PlannerCalendar;
  shoes: { id: string; name: string }[];
  onChanged: () => void | Promise<void>;
  setStatus: (value: string) => void;
  setError: (value: string | undefined) => void;
  setUndoKey: (value: string | undefined) => void;
}) {
  const [planningContext, setPlanningContext] =
    useState<Awaited<ReturnType<PlannerApi["context"]>>>();
  useEffect(() => {
    void api
      .context()
      .then(setPlanningContext)
      .catch((reason: unknown) => setError(String(reason)));
  }, [api, setError]);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <details className="rounded-3xl border border-white/10 bg-stone-900 p-5 lg:col-span-2">
        <summary className="cursor-pointer font-semibold text-yellow-200">
          Planning context
        </summary>
        {planningContext ? (
          <form
            className="mt-5 grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const lines = (name: string) =>
                formString(data, name)
                  .split("\n")
                  .map((value) => value.trim())
                  .filter(Boolean);
              void api
                .updateContext(
                  {
                    availability: lines("availability"),
                    keyDates: lines("keyDates"),
                    preferences: formString(data, "preferences"),
                    constraints: formString(data, "constraints"),
                  },
                  planningContext.rowRevision,
                )
                .then((saved) => {
                  setPlanningContext(saved);
                  setStatus("Planning context saved locally.");
                })
                .catch((reason: unknown) => setError(String(reason)));
            }}
          >
            <label className="grid gap-1 text-xs text-stone-300">
              Availability, one entry per line
              <textarea
                name="availability"
                defaultValue={planningContext.availability.join("\n")}
                className="min-h-20 rounded-xl bg-stone-950 p-3"
              />
            </label>
            <label className="grid gap-1 text-xs text-stone-300">
              Key dates, one entry per line
              <textarea
                name="keyDates"
                defaultValue={planningContext.keyDates.join("\n")}
                className="min-h-20 rounded-xl bg-stone-950 p-3"
              />
            </label>
            <label className="grid gap-1 text-xs text-stone-300">
              Preferences
              <textarea
                name="preferences"
                defaultValue={planningContext.preferences}
                className="min-h-20 rounded-xl bg-stone-950 p-3"
              />
            </label>
            <label className="grid gap-1 text-xs text-stone-300">
              Constraints
              <textarea
                name="constraints"
                defaultValue={planningContext.constraints}
                className="min-h-20 rounded-xl bg-stone-950 p-3"
              />
            </label>
            <button className="min-h-11 rounded-xl border border-white/15 px-4 font-semibold">
              Save planning context
            </button>
          </form>
        ) : (
          <p role="status" className="mt-3 text-sm text-stone-400">
            Loading planning context…
          </p>
        )}
      </details>

      <details className="rounded-3xl border border-white/10 bg-stone-900 p-5">
        <summary className="cursor-pointer font-semibold text-yellow-200">
          Log manual activity
        </summary>
        <form
          className="mt-5 grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const planId = formString(data, "planId");
            const plan = calendar.plans.find(
              (candidate) => candidate.id === planId,
            );
            const distanceKm = Number(data.get("distanceKm"));
            const shoeId = formString(data, "shoeId");
            const input = {
              localDate: formString(data, "date"),
              sport: formString(data, "sport"),
              durationSeconds: Number(data.get("minutes")) * 60,
              ...(distanceKm > 0 ? { distanceM: distanceKm * 1_000 } : {}),
              sessionRpe: Number(data.get("rpe")),
              note: formString(data, "note"),
              ...(shoeId ? { shoeId } : {}),
              ...(plan
                ? { planId: plan.id, expectedPlanRevision: plan.rowRevision }
                : {}),
            };
            const key = mutationKey("manual-activity");
            void api
              .createManualActivity(input, calendar.calendarRevision, key)
              .then(async () => {
                setStatus("Manual activity saved.");
                setUndoKey(key);
                await onChanged();
              })
              .catch((reason: unknown) => setError(String(reason)));
          }}
        >
          <input
            name="date"
            type="date"
            required
            defaultValue={localDateOffset(0)}
            aria-label="Manual activity date"
            className="min-h-11 rounded-xl bg-stone-950 px-3"
          />
          <select
            name="sport"
            defaultValue="running"
            aria-label="Manual activity sport"
            className="min-h-11 rounded-xl bg-stone-950 px-3"
          >
            <option value="running">Running</option>
            <option value="walking">Walking</option>
            <option value="cycling">Cycling</option>
            <option value="other">Other</option>
          </select>
          <NumberField name="minutes" label="Duration minutes" value="30" />
          <label className="grid gap-1 text-xs text-stone-300">
            Distance km (optional)
            <input
              name="distanceKm"
              type="number"
              min="0"
              step="0.01"
              className="min-h-11 rounded-xl bg-stone-950 px-3"
            />
          </label>
          <NumberField
            name="rpe"
            label="Session RPE (0–10)"
            value="3"
            min="0"
            max="10"
          />
          <label className="grid gap-1 text-xs text-stone-300">
            Journal note
            <textarea
              name="note"
              className="min-h-20 rounded-xl bg-stone-950 p-3"
            />
          </label>
          <label className="grid gap-1 text-xs text-stone-300">
            Shoes
            <select
              name="shoeId"
              className="min-h-11 rounded-xl bg-stone-950 px-3"
            >
              <option value="">No shoes assigned</option>
              {shoes.map((shoe) => (
                <option key={shoe.id} value={shoe.id}>
                  {shoe.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs text-stone-300">
            Link to plan
            <select
              name="planId"
              className="min-h-11 rounded-xl bg-stone-950 px-3"
            >
              <option value="">No plan</option>
              {calendar.plans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.localDate} · {planTitle(plan)}
                </option>
              ))}
            </select>
          </label>
          <button className="min-h-11 rounded-xl bg-yellow-300 px-4 font-semibold text-stone-950">
            Save manual activity
          </button>
        </form>
      </details>

      <details className="rounded-3xl border border-white/10 bg-stone-900 p-5">
        <summary className="cursor-pointer font-semibold text-yellow-200">
          Workout templates
        </summary>
        <form
          className="mt-5 grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const key = mutationKey("create-template");
            void api
              .createTemplate(
                {
                  name: formString(data, "name"),
                  sport: formString(data, "sport"),
                  title: formString(data, "title"),
                  targetRpe: Number(data.get("rpe")),
                  blocks: [
                    {
                      steps: [
                        {
                          role: "work",
                          targetKind: "duration",
                          targetValue: Number(data.get("minutes")) * 60,
                        },
                      ],
                    },
                  ],
                },
                calendar.calendarRevision,
                key,
              )
              .then(async () => {
                setStatus("Template saved.");
                await onChanged();
              })
              .catch((reason: unknown) => setError(String(reason)));
          }}
        >
          <input
            name="name"
            required
            placeholder="Template name"
            aria-label="Template name"
            className="min-h-11 rounded-xl bg-stone-950 px-3"
          />
          <input
            name="title"
            placeholder="Session title"
            aria-label="Template session title"
            className="min-h-11 rounded-xl bg-stone-950 px-3"
          />
          <select
            name="sport"
            defaultValue="running"
            className="min-h-11 rounded-xl bg-stone-950 px-3"
          >
            <option value="running">Running</option>
            <option value="walking">Walking</option>
            <option value="cycling">Cycling</option>
          </select>
          <NumberField name="minutes" label="Target minutes" value="45" />
          <NumberField
            name="rpe"
            label="Target RPE"
            value="3"
            min="0"
            max="10"
          />
          <button className="min-h-11 rounded-xl border border-white/15 px-4 font-semibold">
            Save template
          </button>
        </form>
        <div className="mt-5 space-y-3">
          {calendar.templates.map((template) => (
            <form
              key={template.id}
              className="rounded-2xl border border-white/10 p-3"
              onSubmit={(event) => {
                event.preventDefault();
                const date = formString(
                  new FormData(event.currentTarget),
                  "date",
                );
                const key = mutationKey("apply-template");
                void api
                  .applyTemplate(
                    template.id,
                    date,
                    undefined,
                    template.rowRevision,
                    calendar.calendarRevision,
                    key,
                  )
                  .then(async () => {
                    setStatus("Template added to calendar.");
                    setUndoKey(key);
                    await onChanged();
                  })
                  .catch((reason: unknown) => setError(String(reason)));
              }}
            >
              <p className="font-semibold">{template.name}</p>
              <div className="mt-2 flex gap-2">
                <input
                  name="date"
                  type="date"
                  required
                  defaultValue={localDateOffset(0)}
                  className="min-h-11 min-w-0 flex-1 rounded-xl bg-stone-950 px-3"
                />
                <button className="rounded-xl border border-white/15 px-3 font-semibold">
                  Use
                </button>
              </div>
            </form>
          ))}
        </div>
      </details>

      {calendar.manualActivities.length > 0 && (
        <section className="rounded-3xl border border-white/10 bg-stone-900 p-5 lg:col-span-2">
          <h2 className="font-semibold">Manual journal entries</h2>
          <div className="mt-3 space-y-3">
            {calendar.manualActivities.map((activity) => (
              <article
                key={activity.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 p-4"
              >
                <div>
                  <p className="font-semibold capitalize">{activity.sport}</p>
                  <p className="text-sm text-stone-400">
                    {activity.localDate} ·{" "}
                    {Math.round(activity.durationSeconds / 60)} min
                    {activity.distanceM
                      ? ` · ${(activity.distanceM / 1_000).toFixed(2)} km`
                      : " · distance unknown"}
                  </p>
                </div>
                <button
                  type="button"
                  className="min-h-11 rounded-xl border border-white/15 px-3 text-sm font-semibold"
                  onClick={() => {
                    void openDialog({
                      multiple: false,
                      filters: [{ name: "FIT activity", extensions: ["fit"] }],
                    })
                      .then((path) => {
                        if (typeof path !== "string") return;
                        const sourceName =
                          path.split(/[\\/]/).at(-1) ?? "activity.fit";
                        const key = mutationKey("replace-manual-fit");
                        return api
                          .replaceManualWithFit(
                            activity.id,
                            activity.rowRevision,
                            sourceName,
                            path,
                            0,
                            calendar.calendarRevision,
                            key,
                          )
                          .then(async () => {
                            setStatus(
                              "Manual activity replaced with recorded FIT data.",
                            );
                            setUndoKey(key);
                            await onChanged();
                          });
                      })
                      .catch((reason: unknown) => setError(String(reason)));
                  }}
                >
                  Replace with FIT
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function PlanCards({
  plans,
  activities,
  api,
  calendarRevision,
  onChanged,
  setStatus,
  setError,
  setUndoKey,
}: {
  plans: Plan[];
  activities: ActivityListItem[];
  api: PlannerApi;
  calendarRevision: number;
  onChanged: () => void | Promise<void>;
  setStatus: (value: string) => void;
  setError: (value: string | undefined) => void;
  setUndoKey: (value: string | undefined) => void;
}) {
  const [suggestionsByPlan, setSuggestionsByPlan] = useState<
    Record<string, PlanActualSuggestion[]>
  >({});
  if (plans.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-white/15 p-5 text-sm text-stone-400">
        No planned sessions in this range.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <h2 className="text-xl font-semibold">Scheduled sessions</h2>
      {plans.map((plan) => (
        <article
          key={plan.id}
          className="rounded-3xl border border-white/10 bg-stone-900 p-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold">{planTitle(plan)}</p>
              <p className="mt-1 text-sm text-stone-400">
                {plan.localDate} · {plan.localTime || "Any time"} ·{" "}
                {plan.status}
              </p>
            </div>
            <span className="rounded-full bg-white/5 px-3 py-1 text-xs capitalize">
              {plan.sport}
            </span>
          </div>
          <p className="mt-3 text-sm text-stone-300">
            {plan.targetDurationSeconds
              ? `${Math.round(plan.targetDurationSeconds / 60)} min`
              : ""}
            {plan.targetDurationSeconds && plan.targetDistanceM ? " · " : ""}
            {plan.targetDistanceM
              ? `${(plan.targetDistanceM / 1000).toFixed(2)} km`
              : ""}
          </p>
          {plan.actuals.length === 0 && (
            <div className="mt-4 space-y-2">
              <button
                type="button"
                className="min-h-11 rounded-xl border border-white/15 px-3 text-sm font-semibold"
                onClick={() =>
                  void api
                    .suggestActuals(plan.id)
                    .then((suggestions) => {
                      setSuggestionsByPlan((current) => ({
                        ...current,
                        [plan.id]: suggestions,
                      }));
                      setStatus(
                        suggestions.length === 0
                          ? "No unlinked same-sport activities found within one day."
                          : "Closest actual activities shown below. Nothing was linked automatically.",
                      );
                    })
                    .catch((reason: unknown) => setError(String(reason)))
                }
              >
                Suggest actuals
              </button>
              <form
                className="mt-4 flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const activityId = formString(
                    new FormData(event.currentTarget),
                    "activityId",
                  );
                  setError(undefined);
                  const key = mutationKey("link-actual");
                  void api
                    .linkActual(
                      plan.id,
                      activityId,
                      plan.rowRevision,
                      calendarRevision,
                      key,
                    )
                    .then(async () => {
                      setStatus("Actual activity linked; plan completed.");
                      setUndoKey(key);
                      await onChanged();
                    })
                    .catch((reason: unknown) => setError(String(reason)));
                }}
              >
                <select
                  name="activityId"
                  required
                  className="min-h-11 min-w-0 flex-1 rounded-xl bg-stone-950 px-3 text-sm"
                >
                  {suggestionsByPlan[plan.id]
                    ? suggestionsByPlan[plan.id]!.map((suggestion) => (
                        <option
                          key={suggestion.activityId}
                          value={suggestion.activityId}
                        >
                          {suggestion.localDate} · {suggestion.sport} ·{" "}
                          {suggestion.origin}
                        </option>
                      ))
                    : activities.map((activity) => (
                        <option key={activity.id} value={activity.id}>
                          {activity.localDate} · {activity.sport}
                        </option>
                      ))}
                </select>
                <button
                  type="submit"
                  disabled={
                    activities.length === 0 &&
                    (suggestionsByPlan[plan.id]?.length ?? 0) === 0
                  }
                  className="rounded-xl border border-white/15 px-3 text-sm font-semibold disabled:opacity-40"
                >
                  Link actual
                </button>
              </form>
            </div>
          )}
          {plan.actuals.length > 0 && (
            <div className="mt-4 space-y-2 text-sm text-lime-200">
              <p>
                {plan.actuals.length} actual{" "}
                {plan.actuals.length === 1 ? "activity" : "activities"} linked
                {plan.missingDistanceCount > 0
                  ? ` · ${plan.missingDistanceCount} missing distance`
                  : ""}
              </p>
              {(plan.durationDeltaSeconds !== undefined ||
                plan.distanceDeltaM !== undefined) && (
                <p className="text-stone-300">
                  Actual minus target:{" "}
                  {plan.durationDeltaSeconds !== undefined
                    ? `${Math.round(plan.durationDeltaSeconds / 60)} min`
                    : "duration unavailable"}{" "}
                  ·{" "}
                  {plan.distanceDeltaM !== undefined
                    ? `${(plan.distanceDeltaM / 1_000).toFixed(2)} km`
                    : "distance unavailable"}
                </p>
              )}
              <details className="text-stone-400">
                <summary>How comparison works</summary>
                <p className="mt-2">{plan.comparisonDefinition}</p>
                <code className="mt-1 block text-xs">
                  {plan.comparisonMethodVersion}
                </code>
              </details>
              {plan.actuals.map((actual) => (
                <button
                  key={actual.activityId}
                  type="button"
                  className="min-h-11 rounded-xl border border-white/15 px-3 text-stone-200"
                  onClick={() => {
                    const key = mutationKey("unlink-actual");
                    void api
                      .unlinkActual(
                        plan.id,
                        actual.activityId,
                        plan.rowRevision,
                        calendarRevision,
                        key,
                      )
                      .then(async () => {
                        setStatus("Actual activity unlinked.");
                        setUndoKey(key);
                        await onChanged();
                      })
                      .catch((reason: unknown) => setError(String(reason)));
                  }}
                >
                  Unlink {actual.localDate} actual
                </button>
              ))}
            </div>
          )}
          <details className="mt-4 border-t border-white/10 pt-4">
            <summary className="cursor-pointer text-sm font-semibold">
              Plan actions
            </summary>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                const nextStatus = formString(data, "status") as Plan["status"];
                const nextPlan = planToInput(plan);
                nextPlan.title = formString(data, "title");
                nextPlan.notes = formString(data, "notes");
                const structureMode = formString(data, "structureMode");
                if (structureMode === "duration") {
                  nextPlan.blocks = [
                    {
                      steps: [
                        {
                          role: "work",
                          targetKind: "duration",
                          targetValue: Number(data.get("editMinutes")) * 60,
                        },
                      ],
                    },
                  ];
                } else if (structureMode === "distance") {
                  nextPlan.blocks = [
                    {
                      steps: [
                        {
                          role: "work",
                          targetKind: "distance",
                          targetValue:
                            Number(data.get("editDistanceKm")) * 1_000,
                        },
                      ],
                    },
                  ];
                } else if (structureMode === "intervals") {
                  nextPlan.blocks = [
                    {
                      steps: [
                        {
                          role: "warmup",
                          targetKind: "duration",
                          targetValue: Number(data.get("editWarmup")) * 60,
                        },
                      ],
                    },
                    {
                      repeatCount: Number(data.get("editRepeats")),
                      steps: [
                        {
                          role: "work",
                          targetKind: "distance",
                          targetValue: Number(data.get("editWorkDistance")),
                        },
                        {
                          role: "recovery",
                          targetKind: "distance",
                          targetValue: Number(data.get("editRecoveryDistance")),
                        },
                      ],
                    },
                    {
                      steps: [
                        {
                          role: "cooldown",
                          targetKind: "duration",
                          targetValue: Number(data.get("editCooldown")) * 60,
                        },
                      ],
                    },
                  ];
                }
                const key = mutationKey("edit-plan");
                void api
                  .updatePlan(
                    plan.id,
                    { plan: nextPlan, status: nextStatus },
                    plan.rowRevision,
                    calendarRevision,
                    key,
                  )
                  .then(async () => {
                    setStatus("Plan updated.");
                    setUndoKey(key);
                    await onChanged();
                  })
                  .catch((reason: unknown) => setError(String(reason)));
              }}
            >
              <div className="grid min-w-0 flex-1 gap-2">
                <input
                  name="title"
                  defaultValue={plan.title}
                  aria-label={`Edit ${planTitle(plan)} title`}
                  className="min-h-11 rounded-xl bg-stone-950 px-3"
                />
                <textarea
                  name="notes"
                  defaultValue={plan.notes}
                  placeholder="Notes"
                  className="min-h-20 rounded-xl bg-stone-950 p-3"
                />
                <select
                  name="structureMode"
                  defaultValue="keep"
                  className="min-h-11 rounded-xl bg-stone-950 px-3"
                >
                  <option value="keep">Keep workout structure</option>
                  <option value="duration">Replace with duration target</option>
                  <option value="distance">Replace with distance target</option>
                  <option value="intervals">
                    Replace with interval structure
                  </option>
                </select>
                <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/10 p-3">
                  <NumberField
                    name="editMinutes"
                    label="Duration min"
                    value={String(
                      Math.round((plan.targetDurationSeconds ?? 2_700) / 60),
                    )}
                  />
                  <label className="mt-3 grid gap-1 text-xs text-stone-300">
                    Distance km
                    <input
                      name="editDistanceKm"
                      type="number"
                      min="0.01"
                      step="0.01"
                      defaultValue={(
                        (plan.targetDistanceM ?? 5_000) / 1_000
                      ).toFixed(2)}
                      className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3 text-sm"
                    />
                  </label>
                  <NumberField
                    name="editWarmup"
                    label="Warm-up min"
                    value="10"
                  />
                  <NumberField name="editRepeats" label="Repeats" value="6" />
                  <NumberField
                    name="editWorkDistance"
                    label="Work metres"
                    value="400"
                  />
                  <NumberField
                    name="editRecoveryDistance"
                    label="Recovery metres"
                    value="200"
                  />
                  <NumberField
                    name="editCooldown"
                    label="Cooldown min"
                    value="10"
                  />
                </div>
                <select
                  name="status"
                  defaultValue={plan.status}
                  className="min-h-11 rounded-xl bg-stone-950 px-3"
                >
                  <option value="planned">Planned</option>
                  <option value="completed">Completed</option>
                  <option value="skipped">Skipped</option>
                  <option value="cancelled">Cancelled</option>
                </select>
                <button className="min-h-11 rounded-xl border border-white/15 px-3 font-semibold">
                  Save edits
                </button>
              </div>
            </form>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const date = formString(
                  new FormData(event.currentTarget),
                  "moveDate",
                );
                const key = mutationKey("move-plan");
                void api
                  .updatePlan(
                    plan.id,
                    { plan: planToInput(plan, date), status: plan.status },
                    plan.rowRevision,
                    calendarRevision,
                    key,
                  )
                  .then(async () => {
                    setStatus("Planned session moved.");
                    setUndoKey(key);
                    await onChanged();
                  })
                  .catch((reason: unknown) => setError(String(reason)));
              }}
            >
              <input
                name="moveDate"
                type="date"
                required
                defaultValue={plan.localDate}
                aria-label={`Move ${planTitle(plan)} to date`}
                className="min-h-11 min-w-0 flex-1 rounded-xl bg-stone-950 px-3"
              />
              <button className="rounded-xl border border-white/15 px-3 font-semibold">
                Move
              </button>
            </form>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const copyDate = formString(
                  new FormData(event.currentTarget),
                  "copyDate",
                );
                const key = mutationKey("copy-plan");
                void api
                  .copyPlan(
                    plan.id,
                    copyDate,
                    plan.localTime,
                    calendarRevision,
                    key,
                  )
                  .then(async () => {
                    setStatus("Plan copied to the new date.");
                    setUndoKey(key);
                    await onChanged();
                  })
                  .catch((reason: unknown) => setError(String(reason)));
              }}
            >
              <input
                name="copyDate"
                type="date"
                required
                aria-label={`Copy ${planTitle(plan)} to date`}
                className="min-h-11 min-w-0 flex-1 rounded-xl bg-stone-950 px-3"
              />
              <button className="rounded-xl border border-white/15 px-3 font-semibold">
                Copy
              </button>
            </form>
            <div className="mt-3">
              <button
                type="button"
                className="min-h-11 w-full rounded-xl border border-red-300/30 px-3 text-sm font-semibold text-red-200"
                onClick={() => {
                  const key = mutationKey("delete-plan");
                  void api
                    .deletePlan(
                      plan.id,
                      plan.rowRevision,
                      calendarRevision,
                      key,
                    )
                    .then(async () => {
                      setStatus("Plan deleted.");
                      setUndoKey(key);
                      await onChanged();
                    })
                    .catch((reason: unknown) => setError(String(reason)));
                }}
              >
                Delete
              </button>
            </div>
          </details>
        </article>
      ))}
    </div>
  );
}
