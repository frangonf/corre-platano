import { monthLanguage } from "./month-language";
import { reschedule } from "./reschedule";
import { GuidedWorkout } from "./GuidedWorkout";
import type { Scenario } from "./training-block";
import { TrainingBlock } from "./TrainingBlock";
import { Button } from "@/components/ui/button";
import { formatDecimal, formattingLocale } from "@/lib/locale";
import {
  createViewMonthGrid,
  type CalendarEventExternal,
} from "@schedule-x/calendar";
import { createCalendarControlsPlugin } from "@schedule-x/calendar-controls";
import { createEventsServicePlugin } from "@schedule-x/events-service";
import { ScheduleXCalendar, useCalendarApp } from "@schedule-x/react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import "temporal-polyfill/global";
import "@schedule-x/theme-default/dist/index.css";

import type { ActivityListItem } from "@/lib/activity-library";
import {
  formatLocalDate,
  formatLocalDateWithYear,
  localDateOffset,
} from "@/lib/date";
import {
  formatDistance,
  formatDuration,
  sportName,
} from "@/features/activities/format";
import { m } from "@/paraglide/messages.js";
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

function paceToSeconds(value: string): number {
  const match = /^(\d+):([0-5]?\d)$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN;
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
  return (
    plan.title?.trim() ||
    m.planner_title_fallback({ sport: sportName(plan.sport) })
  );
}

function planStatusLabel(status: Plan["status"]): string {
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

function scheduleXEventId(prefix: string, sourceId: string): string {
  return `${prefix}-${sourceId.replaceAll(/[^a-zA-Z0-9_-]/g, "-")}`;
}

function actualTitle(actual: CalendarActualActivity): string {
  const values = { sport: sportName(actual.sport) };
  return actual.origin === "fit"
    ? m.planner_actual_title_recorded(values)
    : m.planner_actual_title_manual(values);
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
    parts.push(m.planner_actual_summary_rpe({ value: actual.sessionRpe }));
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
        description: planStatusLabel(plan.status),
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
      description: planStatusLabel(plan.status),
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
      description: summary || m.planner_event_recorded_activity(),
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
  const className = `w-full rounded-xl border border-white/10 bg-white/[0.03] p-3 text-left`;
  const content = (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{actualTitle(actual)}</p>
        {actualSummary(actual) && (
          <p className="mt-1 text-xs text-stone-300">{actualSummary(actual)}</p>
        )}
      </div>
      {actual.linkedPlanId && (
        <span className="rounded-full bg-white/10 px-2 py-1 text-[0.65rem] text-stone-200">
          {m.planner_actual_badge_linked()}
        </span>
      )}
    </div>
  );
  return actual.origin === "fit" ? (
    <button
      type="button"
      className={className}
      onClick={() => onSelectActivity(actual.activityId)}
      aria-label={m.planner_actual_open_label({ title: actualTitle(actual) })}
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
      ...monthLanguage(),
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

  if (!calendarApp)
    return <p role="status">{m.planner_calendar_preparing()}</p>;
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
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 p-3">
        <button
          type="button"
          aria-label={m.planner_week_previous_label()}
          onClick={() => moveWeek(-7)}
          className="min-h-11 min-w-11 rounded-xl border border-white/15 px-1 text-sm font-semibold"
        >
          ←
        </button>
        <p className="min-w-0 flex-1 text-center text-sm font-semibold">
          {monday.toLocaleString(formattingLocale(), {
            day: "numeric",
            month: "short",
          })}
          {" – "}
          {sunday.toLocaleString(formattingLocale(), {
            day: "numeric",
            month: "short",
            year: "numeric",
          })}
        </p>
        <button
          type="button"
          aria-label={m.planner_week_next_label()}
          onClick={() => moveWeek(7)}
          className="min-h-11 min-w-11 rounded-xl border border-white/15 px-1 text-sm font-semibold"
        >
          →
        </button>
      </div>
      <ol
        aria-label={m.planner_week_list_label()}
        className="divide-y divide-white/10"
      >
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
              className={`grid grid-cols-[min(30%,3.75rem)_1fr] gap-2 p-2 ${isSelected ? "bg-yellow-300/5" : ""}`}
            >
              <button
                type="button"
                onClick={() => onSelectDate(localDate)}
                className={`min-h-11 rounded-xl px-0.5 py-2 text-center wrap-anywhere ${isSelected ? "bg-yellow-300 text-stone-950" : ""}`}
                aria-label={m.planner_day_select_label({
                  date: formatLocalDate(localDate),
                })}
                aria-current={isToday ? "date" : undefined}
              >
                <span
                  className={`block text-xs font-semibold uppercase ${isSelected ? "text-stone-700" : "text-stone-400"}`}
                >
                  {date.toLocaleString(formattingLocale(), {
                    weekday: "short",
                  })}
                </span>
                <span className="mt-1 block text-xl font-semibold">
                  {date.day}
                </span>
              </button>
              <div className="min-w-0">
                {dayPlans.length === 0 && dayActuals.length === 0 ? (
                  <p className="py-3 text-sm text-stone-400">
                    {m.planner_day_empty()}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {dayPlans.map((plan) => (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectDate(localDate);
                          requestAnimationFrame(() =>
                            document.getElementById("plan-" + plan.id)?.focus(),
                          );
                        }}
                        key={plan.id}
                        className="border-brand block min-h-11 w-full rounded-xl border-l-2 bg-stone-950/70 p-3 text-left"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold">
                              {planTitle(plan)}
                            </p>
                            <p className="mt-1 text-xs text-stone-400">
                              {plan.localTime || m.planner_any_time()}
                              {targetSummary(plan)
                                ? ` · ${targetSummary(plan)}`
                                : ""}
                            </p>
                          </div>
                          {plan.status !== "planned" && (
                            <span className="rounded-full bg-white/5 px-2 py-1 text-[0.65rem] text-stone-300 capitalize">
                              {planStatusLabel(plan.status)}
                            </span>
                          )}
                        </div>
                      </button>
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
  const [view, setView] = useState<PlannerCalendarView>(() => {
    const saved = localStorage.getItem("planner-calendar-view-v2");
    if (saved === "week" || saved === "month") return saved;
    return window.matchMedia("(max-width: 640px)").matches ? "week" : "month";
  });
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
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] rounded-2xl border border-white/10 bg-stone-900 p-1">
        {(["month", "week"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={view === option}
            onClick={() => selectView(option)}
            className="min-h-11 rounded-xl px-2 text-sm font-semibold wrap-anywhere capitalize aria-pressed:bg-yellow-300 aria-pressed:text-stone-950"
          >
            {option === "month"
              ? m.planner_view_month()
              : m.planner_view_week()}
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
        <section className="rounded-3xl border border-white/10 bg-stone-900 p-4">
          <h2 className="text-lg font-semibold">
            {m.planner_agenda_heading({
              weekday: Temporal.PlainDate.from(selectedDate).toLocaleString(
                formattingLocale(),
                { weekday: "long" },
              ),
              date: formatLocalDateWithYear(selectedDate),
            })}
          </h2>
          {agendaPlans.length === 0 && agendaActuals.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-white/10 p-3 text-sm text-stone-400">
              {m.planner_agenda_empty()}
            </p>
          ) : (
            <div className="mt-3 divide-y divide-stone-800 text-sm">
              {agendaPlans.map((plan) => (
                <button
                  type="button"
                  key={plan.id}
                  className="min-h-11 w-full p-3 text-left"
                  onClick={() =>
                    document.getElementById("plan-" + plan.id)?.focus()
                  }
                >
                  <strong>{plan.localTime || m.planner_any_time()}</strong> ·{" "}
                  {planTitle(plan)}
                </button>
              ))}
              {agendaActuals.map((actual) =>
                actual.origin === "fit" ? (
                  <button
                    key={`actual:${actual.activityId}`}
                    type="button"
                    className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 p-3 text-left transition hover:bg-white/[0.04] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-yellow-300 active:scale-[0.99]"
                    onClick={() => onSelectActivity(actual.activityId)}
                    aria-label={m.planner_actual_open_label({
                      title: actualTitle(actual),
                    })}
                  >
                    <span className="min-w-0">
                      <strong className="block">{actualTitle(actual)}</strong>
                      {actualSummary(actual) && (
                        <span className="mt-1 block text-xs text-stone-300">
                          {actualSummary(actual)}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-stone-400">
                      {m.planner_actual_view_link()}
                    </span>
                  </button>
                ) : (
                  <div key={`actual:${actual.activityId}`} className="p-3">
                    <strong>
                      {actual.localTime || m.planner_actual_manual_time()}
                    </strong>{" "}
                    · {actualTitle(actual)}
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
  onAskCoach?: (topic: "week" | "progress" | "block", day: string) => void;
  initialTab?: "calendar" | "progress" | undefined;
  initialPlanId?: string | undefined;
  api: PlannerApi;
  calendar: PlannerCalendar;
  activities: ActivityListItem[];
  progress: ReactNode | ((draft: (s: Scenario) => void) => ReactNode);
  shoes?: { id: string; name: string }[];
  onChanged: () => void | Promise<void>;
  onSelectActivity: (activityId: string) => void;
};

export function PlannerPage({
  initialTab = "calendar",
  onAskCoach,
  initialPlanId,
  api,
  calendar,
  activities,
  progress,
  shoes = [],
  onChanged,
  onSelectActivity,
}: PlannerPageProps) {
  const [scenario, propose] = useState<Scenario>();
  const [tab, setTab] = useState<"calendar" | "progress">(initialTab);
  const initialPlan = calendar.plans.find((plan) => plan.id === initialPlanId);
  const [selectedDate, setSelectedDate] = useState(
    () => initialPlan?.localDate ?? rememberedCalendarDate().toString(),
  );
  const proposal = reschedule(calendar, localDateOffset(0));
  const editor = useRef<HTMLDetailsElement>(null);
  const [structured, setStructured] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (initialPlanId)
      document.getElementById("plan-" + initialPlanId)?.focus();
  }, [initialPlanId]);
  const [status, setStatus] = useState<string>();
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [undoKey, setUndoKey] = useState<string>();

  const selectDate = (date: string) => {
    if (!date) return;
    propose(undefined);
    setSelectedDate(date);
    localStorage.setItem("planner-selected-date", date);
  };

  async function submitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    setFormError(undefined);
    setError(undefined);
    setStatus(undefined);
    const data = new FormData(form);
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
      const intensityLow =
        intensityKind === "pace"
          ? paceToSeconds(formString(data, "intensityLow"))
          : Number(data.get("intensityLow"));
      const intensityHigh =
        intensityKind === "pace"
          ? paceToSeconds(formString(data, "intensityHigh"))
          : Number(data.get("intensityHigh"));
      const workStep: WorkoutStepInput = {
        role: "work",
        targetKind: "distance",
        targetValue: workDistance,
      };
      if (intensityKind !== "") {
        if (
          !["pace", "heartRate", "heartRateZone"].includes(intensityKind) ||
          !Number.isFinite(intensityLow) ||
          !Number.isFinite(intensityHigh) ||
          intensityLow <= 0 ||
          intensityHigh < intensityLow
        ) {
          setFormError(m.planner_form_intensity_invalid());
          return;
        }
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
    const targetRpe =
      formString(data, "targetRpe") === ""
        ? Number.NaN
        : Number(data.get("targetRpe"));
    if (time) input.localTime = time;
    if (targetRpe >= 0 && targetRpe <= 10) input.targetRpe = targetRpe;
    setSaving(true);
    try {
      const key = mutationKey("create-plan");
      await api.createPlan(input, calendar.calendarRevision, key);
      setUndoKey(key);
      setStatus(m.planner_saved_status());
      form.reset();
      setStructured(false);
      await onChanged();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mt-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title">{m.planner_page_title()}</h1>
        {tab === "calendar" && (
          <Button
            onClick={() => {
              if (editor.current) {
                editor.current.open = true;
                editor.current
                  .querySelector<HTMLInputElement>("input[name=title]")
                  ?.focus();
                editor.current.scrollIntoView?.({ block: "start" });
              }
            }}
          >
            {m.ux_add_plan({ date: formatLocalDate(selectedDate) })}
          </Button>
        )}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] rounded-2xl border border-white/10 bg-stone-900 p-1">
        {(["calendar", "progress"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            aria-pressed={tab === value}
            className="min-h-11 rounded-xl px-2 text-sm font-semibold wrap-anywhere capitalize aria-pressed:bg-yellow-300 aria-pressed:text-stone-950"
          >
            {value === "calendar"
              ? m.planner_tab_calendar()
              : m.planner_tab_progress()}
          </button>
        ))}
      </div>

      {onAskCoach && (
        <button
          type="button"
          className="min-h-11 text-sm font-semibold text-yellow-300"
          onClick={() =>
            onAskCoach(tab === "calendar" ? "week" : "progress", selectedDate)
          }
        >
          {tab === "calendar"
            ? m.ux_ask_week({ date: formatLocalDate(selectedDate) })
            : m.ux_ask_goals()}
        </button>
      )}
      {tab === "progress" ? (
        typeof progress === "function" ? (
          progress((s) => {
            selectDate(localDateOffset(1));
            propose(s);
            setTab("calendar");
          })
        ) : (
          progress
        )
      ) : (
        <div className="space-y-6">
          <CalendarSurface
            plans={calendar.plans}
            actualActivities={calendar.actualActivities}
            selectedDate={selectedDate}
            onSelectDate={selectDate}
            onSelectActivity={onSelectActivity}
          />

          {proposal && (
            <details className="panel" key={proposal.plan.id}>
              <summary className="font-bold text-yellow-200">
                {m.v_replan({
                  title: planTitle(proposal.plan),
                  date: formatLocalDate(proposal.plan.localDate),
                })}
              </summary>
              <p className="my-3 text-sm">
                {proposal.day
                  ? m.v_buffer({ date: formatLocalDate(proposal.day) })
                  : m.v_full()}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  onClick={() => selectDate(proposal.plan.localDate)}
                >
                  {m.v_original()}
                </Button>
                {proposal.day && (
                  <Button
                    disabled={saving}
                    onClick={() => {
                      const { plan, day } = proposal;
                      if (!day || saving) return;
                      const key = mutationKey("recover");
                      setSaving(true);
                      setError(undefined);
                      void api
                        .updatePlan(
                          plan.id,
                          { plan: planToInput(plan, day), status: plan.status },
                          plan.rowRevision,
                          calendar.calendarRevision,
                          key,
                        )
                        .then(async () => {
                          setStatus(m.planner_moved_status());
                          setUndoKey(key);
                          selectDate(day);
                          await onChanged();
                        })
                        .catch(() => setError(m.common_error_generic()))
                        .finally(() => setSaving(false));
                    }}
                  >
                    {m.v_move({ date: formatLocalDate(proposal.day) })}
                  </Button>
                )}
              </div>
            </details>
          )}
          <TrainingBlock
            scenario={scenario}
            key={selectedDate}
            start={selectedDate}
            api={api}
            calendar={calendar}
            ask={
              onAskCoach ? () => onAskCoach("block", selectedDate) : undefined
            }
            saved={(key, count) => {
              setUndoKey(key);
              setStatus(m.rd_added({ count }));
              setError(undefined);
              void Promise.resolve(onChanged()).catch(() =>
                setError(m.common_error_generic()),
              );
            }}
          />
          <details ref={editor} className="panel">
            <summary className="cursor-pointer font-semibold text-yellow-200">
              {m.planner_create_heading()}
            </summary>
            <form
              className="mt-5 grid gap-4"
              onSubmit={(event) => {
                void submitPlan(event);
              }}
            >
              <label className="grid gap-2 text-sm">
                {m.planner_form_plan_date()}
                <input
                  aria-label={m.planner_form_plan_date()}
                  name="date"
                  type="date"
                  required
                  value={selectedDate}
                  onChange={(event) => selectDate(event.currentTarget.value)}
                  className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
                />
              </label>
              <label className="grid gap-2 text-sm">
                {m.planner_form_optional_time()}
                <input
                  name="time"
                  type="time"
                  className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
                />
              </label>
              <label className="grid gap-2 text-sm">
                {m.planner_form_sport()}
                <select
                  name="sport"
                  defaultValue="running"
                  className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
                >
                  <option value="running">{m.planner_sport_running()}</option>
                  <option value="walking">{m.planner_sport_walking()}</option>
                  <option value="cycling">{m.planner_sport_cycling()}</option>
                  <option value="other">{m.planner_sport_other()}</option>
                </select>
              </label>
              <label className="grid gap-2 text-sm">
                {m.planner_form_plan_title()}
                <input
                  aria-label={m.planner_form_plan_title()}
                  name="title"
                  placeholder={m.planner_form_title_placeholder()}
                  className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
                />
              </label>
              <label className="grid gap-2 text-sm">
                {m.planner_form_target_minutes()}
                <input
                  aria-label={m.planner_form_target_minutes()}
                  name="minutes"
                  disabled={structured}
                  required={!structured}
                  type="number"
                  min="1"
                  defaultValue="45"
                  className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
                />
              </label>
              <label className="grid gap-2 text-sm">
                {m.planner_form_target_rpe()}
                <input
                  name="targetRpe"
                  type="number"
                  min="0"
                  max="10"
                  defaultValue="3"
                  className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
                />
              </label>
              <StructuredFields enabled={structured} onChange={setStructured} />
              <button
                type="submit"
                disabled={saving}
                className="min-h-11 rounded-xl bg-yellow-300 px-4 font-semibold text-stone-950"
              >
                {saving ? m.ux_saving() : m.planner_create_submit()}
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
            plans={calendar.plans.filter((p) => p.localDate === selectedDate)}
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
          className="sticky bottom-[calc(var(--nav-height,5rem)+0.5rem)] z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-emerald-950 p-4 text-sm text-emerald-100 shadow-lg"
        >
          <span>{status}</span>
          {undoKey && (
            <button
              type="button"
              className="min-h-11 rounded-xl border border-emerald-200/30 px-4 font-semibold"
              onClick={() => {
                const undoMutationKey = mutationKey("undo");
                void api
                  .undo(undoKey, calendar.calendarRevision, undoMutationKey)
                  .then(async () => {
                    setStatus(m.planner_undone_status());
                    setUndoKey(undefined);
                    await onChanged();
                  })
                  .catch((reason: unknown) => setError(String(reason)));
              }}
            >
              {m.planner_undo_button()}
            </button>
          )}
        </div>
      )}
      {formError ? (
        <p role="alert" className="text-sm text-red-300">
          {formError}
        </p>
      ) : null}
      {error && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-red-300">
            {m.common_error_generic()}
          </p>
          <details className="text-sm text-stone-400">
            <summary className="cursor-pointer">
              {m.common_technical_details()}
            </summary>
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap">
              {error}
            </pre>
          </details>
        </div>
      )}
    </section>
  );
}

function IntervalFields({ edit = false }: { edit?: boolean }) {
  const [values, setValues] = useState(["10", "6", "400", "200", "10"]);
  const [warmup, repeats, work, recovery, cooldown] = values;
  const names = edit
    ? [
        "editWarmup",
        "editRepeats",
        "editWorkDistance",
        "editRecoveryDistance",
        "editCooldown",
      ]
    : ["warmup", "repeats", "workDistance", "recoveryDistance", "cooldown"];
  const labels = [
    m.planner_form_warmup(),
    m.planner_form_repeats(),
    m.planner_form_work_metres(),
    m.planner_form_recovery_metres(),
    m.planner_form_cooldown(),
  ];
  return (
    <>
      <div
        aria-live="polite"
        className="mt-3 flex flex-wrap gap-1 text-center text-xs font-semibold"
      >
        <span className="flex-auto rounded-l-xl bg-stone-700 p-3">
          {m.ux_warmup({ value: warmup || "—" })}
        </span>
        <span className="flex-auto bg-yellow-300 p-3 text-stone-950">
          {m.ux_intervals({
            count: repeats || "—",
            work: work || "—",
            recovery: recovery || "—",
          })}
        </span>
        <span className="flex-auto rounded-r-xl bg-stone-700 p-3">
          {m.ux_cooldown({ value: cooldown || "—" })}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-3">
        {names.map((name, i) => (
          <label className="grid min-w-0 gap-1 text-sm" key={name}>
            {labels[i]}
            <input
              className="border-divider w-full rounded-xl border bg-stone-950 px-3"
              name={name}
              type="number"
              min="1"
              required
              value={values[i]}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setValues((prev) =>
                  prev.map((v, index) => (index === i ? value : v)),
                );
              }}
            />
          </label>
        ))}
      </div>
    </>
  );
}

function StructuredFields({
  enabled,
  onChange,
}: {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const [intensityKind, setIntensityKind] = useState("");
  return (
    <details className="rounded-2xl border border-white/10 p-4">
      <summary className="cursor-pointer text-sm font-semibold">
        {m.planner_structure_heading()}
      </summary>
      <label className="mt-4 flex min-h-11 items-center gap-3 text-sm">
        <input
          name="structured"
          type="checkbox"
          checked={enabled}
          onChange={(event) => {
            onChange(event.currentTarget.checked);
            setIntensityKind("");
          }}
        />
        {m.planner_structure_enabled()}
      </label>
      {enabled && (
        <>
          <IntervalFields />
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-3">
            <label className="mt-3 grid gap-1 text-xs text-stone-300">
              {m.planner_form_intensity_label()}
              <select
                name="intensityKind"
                value={intensityKind}
                onChange={(event) =>
                  setIntensityKind(event.currentTarget.value)
                }
                className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3 text-sm"
              >
                <option value="">{m.planner_intensity_none()}</option>
                <option value="pace">{m.planner_intensity_pace()}</option>
                <option value="heartRate">
                  {m.planner_intensity_heart_rate()}
                </option>
                <option value="heartRateZone">
                  {m.planner_intensity_zone()}
                </option>
              </select>
            </label>
            {intensityKind === "" ? null : intensityKind === "pace" ? (
              <>
                <label className="mt-3 grid gap-1 text-xs text-stone-300">
                  {m.planner_form_intensity_low()}
                  <input
                    name="intensityLow"
                    type="text"
                    defaultValue="5:00"
                    className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3 text-sm"
                  />
                </label>
                <label className="mt-3 grid gap-1 text-xs text-stone-300">
                  {m.planner_form_intensity_high()}
                  <input
                    name="intensityHigh"
                    type="text"
                    defaultValue="5:30"
                    className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3 text-sm"
                  />
                </label>
              </>
            ) : (
              <>
                <NumberField
                  key={intensityKind + "low"}
                  name="intensityLow"
                  label={m.planner_form_intensity_low()}
                  value={intensityKind === "heartRateZone" ? "2" : "130"}
                />
                <NumberField
                  key={intensityKind + "high"}
                  name="intensityHigh"
                  label={m.planner_form_intensity_high()}
                  value={intensityKind === "heartRateZone" ? "3" : "150"}
                />
              </>
            )}
          </div>
        </>
      )}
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
          {m.planner_context_heading()}
        </summary>
        {planningContext ? (
          <form
            className="mt-5 grid grid-cols-1 gap-3"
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
                  setStatus(m.planner_context_saved_status());
                })
                .catch((reason: unknown) => setError(String(reason)));
            }}
          >
            <label className="grid gap-1 text-xs text-stone-300">
              {m.planner_context_availability()}
              <textarea
                name="availability"
                defaultValue={planningContext.availability.join("\n")}
                className="min-h-20 rounded-xl bg-stone-950 p-3"
              />
            </label>
            <label className="grid gap-1 text-xs text-stone-300">
              {m.planner_context_key_dates()}
              <textarea
                name="keyDates"
                defaultValue={planningContext.keyDates.join("\n")}
                className="min-h-20 rounded-xl bg-stone-950 p-3"
              />
            </label>
            <label className="grid gap-1 text-xs text-stone-300">
              {m.planner_context_preferences()}
              <textarea
                name="preferences"
                defaultValue={planningContext.preferences}
                className="min-h-20 rounded-xl bg-stone-950 p-3"
              />
            </label>
            <label className="grid gap-1 text-xs text-stone-300">
              {m.planner_context_constraints()}
              <textarea
                name="constraints"
                defaultValue={planningContext.constraints}
                className="min-h-20 rounded-xl bg-stone-950 p-3"
              />
            </label>
            <button className="min-h-11 rounded-xl border border-white/15 px-4 font-semibold wrap-anywhere">
              {m.planner_context_save()}
            </button>
          </form>
        ) : (
          <p role="status" className="mt-3 text-sm text-stone-400">
            {m.planner_context_loading()}
          </p>
        )}
      </details>

      <details className="rounded-3xl border border-white/10 bg-stone-900 p-5">
        <summary className="cursor-pointer font-semibold text-yellow-200">
          {m.planner_manual_heading()}
        </summary>
        <form
          className="mt-5 grid grid-cols-1 gap-3"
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
                setStatus(m.planner_manual_saved_status());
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
            aria-label={m.planner_manual_date_label()}
            className="min-h-11 rounded-xl bg-stone-950 px-3"
          />
          <select
            name="sport"
            defaultValue="running"
            aria-label={m.planner_manual_sport_label()}
            className="min-h-11 rounded-xl bg-stone-950 px-3"
          >
            <option value="running">{m.planner_sport_running()}</option>
            <option value="walking">{m.planner_sport_walking()}</option>
            <option value="cycling">{m.planner_sport_cycling()}</option>
            <option value="other">{m.planner_sport_other()}</option>
          </select>
          <NumberField
            name="minutes"
            label={m.planner_manual_duration_label()}
            value="30"
          />
          <label className="grid gap-1 text-xs text-stone-300">
            {m.planner_manual_distance_label()}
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
            label={m.planner_manual_rpe_label()}
            value="3"
            min="0"
            max="10"
          />
          <label className="grid gap-1 text-xs text-stone-300">
            {m.planner_manual_note_label()}
            <textarea
              name="note"
              className="min-h-20 rounded-xl bg-stone-950 p-3"
            />
          </label>
          <label className="grid gap-1 text-xs text-stone-300">
            {m.planner_manual_shoes_label()}
            <select
              name="shoeId"
              className="min-h-11 rounded-xl bg-stone-950 px-3"
            >
              <option value="">{m.planner_manual_no_shoes()}</option>
              {shoes.map((shoe) => (
                <option key={shoe.id} value={shoe.id}>
                  {shoe.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs text-stone-300">
            {m.planner_manual_link_label()}
            <select
              name="planId"
              className="min-h-11 rounded-xl bg-stone-950 px-3"
            >
              <option value="">{m.planner_manual_no_plan()}</option>
              {calendar.plans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {m.planner_manual_link_option({
                    date: formatLocalDate(plan.localDate),
                    title: planTitle(plan),
                  })}
                </option>
              ))}
            </select>
          </label>
          <button className="min-h-11 rounded-xl bg-yellow-300 px-4 font-semibold text-stone-950">
            {m.planner_manual_save()}
          </button>
        </form>
      </details>

      <details className="rounded-3xl border border-white/10 bg-stone-900 p-5">
        <summary className="cursor-pointer font-semibold text-yellow-200">
          {m.planner_templates_heading()}
        </summary>
        <form
          className="mt-5 grid grid-cols-1 gap-3"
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
                setStatus(m.planner_template_saved_status());
                await onChanged();
              })
              .catch((reason: unknown) => setError(String(reason)));
          }}
        >
          <input
            name="name"
            required
            placeholder={m.planner_template_name()}
            aria-label={m.planner_template_name()}
            className="min-h-11 rounded-xl bg-stone-950 px-3"
          />
          <input
            name="title"
            placeholder={m.planner_template_title_placeholder()}
            aria-label={m.planner_template_title_label()}
            className="min-h-11 rounded-xl bg-stone-950 px-3"
          />
          <select
            name="sport"
            defaultValue="running"
            className="min-h-11 rounded-xl bg-stone-950 px-3"
          >
            <option value="running">{m.planner_sport_running()}</option>
            <option value="walking">{m.planner_sport_walking()}</option>
            <option value="cycling">{m.planner_sport_cycling()}</option>
          </select>
          <NumberField
            name="minutes"
            label={m.planner_form_target_minutes()}
            value="45"
          />
          <NumberField
            name="rpe"
            label={m.planner_form_target_rpe()}
            value="3"
            min="0"
            max="10"
          />
          <button className="min-h-11 rounded-xl border border-white/15 px-4 font-semibold wrap-anywhere">
            {m.planner_template_save()}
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
                    setStatus(m.planner_template_used_status());
                    setUndoKey(key);
                    await onChanged();
                  })
                  .catch((reason: unknown) => setError(String(reason)));
              }}
            >
              <p className="font-semibold">{template.name}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  name="date"
                  type="date"
                  required
                  defaultValue={localDateOffset(0)}
                  className="min-h-11 min-w-0 flex-[1_1_10rem] rounded-xl bg-stone-950 px-3"
                />
                <button className="min-h-11 rounded-xl border border-white/15 px-3 font-semibold wrap-anywhere">
                  {m.planner_template_use()}
                </button>
              </div>
            </form>
          ))}
        </div>
      </details>

      {calendar.manualActivities.length > 0 && (
        <section className="rounded-3xl border border-white/10 bg-stone-900 p-5 lg:col-span-2">
          <h2 className="font-semibold">{m.planner_journal_heading()}</h2>
          <div className="mt-3 space-y-3">
            {calendar.manualActivities.map((activity) => (
              <article
                key={activity.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 p-4"
              >
                <div>
                  <p className="font-semibold capitalize">
                    {sportName(activity.sport)}
                  </p>
                  <p className="text-sm text-stone-400">
                    {formatLocalDate(activity.localDate)} ·{" "}
                    {m.planner_duration_minutes({
                      value: Math.round(activity.durationSeconds / 60),
                    })}
                    {activity.distanceM
                      ? ` · ${m.common_distance_km({ value: formatDecimal(activity.distanceM / 1_000, 2) })}`
                      : ` · ${m.planner_journal_distance_unknown()}`}
                  </p>
                </div>
                <button
                  type="button"
                  className="min-h-11 rounded-xl border border-white/15 px-3 text-sm font-semibold"
                  onClick={() => {
                    void openDialog({
                      multiple: false,
                      filters: [
                        {
                          name: m.planner_manual_replace_filter(),
                          extensions: ["fit"],
                        },
                      ],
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
                            setStatus(m.planner_manual_replaced_status());
                            setUndoKey(key);
                            await onChanged();
                          });
                      })
                      .catch((reason: unknown) => setError(String(reason)));
                  }}
                >
                  {m.planner_manual_replace_fit()}
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function EditStructure({ plan }: { plan: Plan }) {
  const [mode, setMode] = useState("keep");
  return (
    <>
      <select
        name="structureMode"
        aria-label={m.planner_structure_heading()}
        value={mode}
        onChange={(event) => setMode(event.currentTarget.value)}
        className="min-h-11 rounded-xl bg-stone-950 px-3"
      >
        <option value="keep">{m.planner_structure_keep()}</option>
        <option value="duration">{m.planner_structure_duration()}</option>
        <option value="distance">{m.planner_structure_distance()}</option>
        <option value="intervals">{m.planner_structure_intervals()}</option>
      </select>
      {mode === "duration" && (
        <NumberField
          name="editMinutes"
          label={m.planner_form_duration_min()}
          value={String(Math.round((plan.targetDurationSeconds ?? 2700) / 60))}
        />
      )}
      {mode === "distance" && (
        <label className="grid gap-1 text-sm">
          {m.planner_form_distance_km()}
          <input
            name="editDistanceKm"
            type="number"
            min="0.01"
            step="0.01"
            required
            defaultValue={((plan.targetDistanceM ?? 5000) / 1000).toFixed(2)}
            className="border-divider rounded-xl border bg-stone-950 px-3"
          />
        </label>
      )}
      {mode === "intervals" && <IntervalFields edit />}
    </>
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
        {m.planner_plans_empty()}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <h2 className="text-xl font-semibold">{m.planner_plans_heading()}</h2>
      {plans.map((plan) => (
        <article
          id={"plan-" + plan.id}
          tabIndex={-1}
          key={plan.id}
          className="rounded-3xl border border-white/10 bg-stone-900 p-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold">{planTitle(plan)}</p>
              <p className="mt-1 text-sm text-stone-400">
                {formatLocalDate(plan.localDate)} ·{" "}
                {plan.localTime || m.planner_any_time()}
                {plan.status !== "planned"
                  ? ` · ${planStatusLabel(plan.status)}`
                  : ""}
              </p>
            </div>
          </div>
          <p className="mt-3 text-sm text-stone-300">
            {plan.targetDurationSeconds
              ? m.planner_duration_minutes({
                  value: Math.round(plan.targetDurationSeconds / 60),
                })
              : ""}
            {plan.targetDurationSeconds && plan.targetDistanceM ? " · " : ""}
            {plan.targetDistanceM
              ? m.common_distance_km({
                  value: formatDecimal(plan.targetDistanceM / 1000, 2),
                })
              : ""}
          </p>
          {plan.status === "planned" && plan.blocks.length > 0 && (
            <GuidedWorkout key={plan.rowRevision} plan={plan} />
          )}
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
                          ? m.planner_suggest_empty_status()
                          : m.planner_suggest_found_status(),
                      );
                    })
                    .catch((reason: unknown) => setError(String(reason)))
                }
              >
                {m.planner_suggest_button()}
              </button>
              <form
                className="mt-4 flex flex-wrap gap-2"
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
                      setStatus(m.planner_linked_status());
                      setUndoKey(key);
                      await onChanged();
                    })
                    .catch((reason: unknown) => setError(String(reason)));
                }}
              >
                <select
                  name="activityId"
                  required
                  className="min-h-11 min-w-0 flex-[1_1_10rem] rounded-xl bg-stone-950 px-3 text-sm"
                >
                  {suggestionsByPlan[plan.id]
                    ? suggestionsByPlan[plan.id]!.map((suggestion) => (
                        <option
                          key={suggestion.activityId}
                          value={suggestion.activityId}
                        >
                          {m.planner_link_option_suggestion({
                            date: formatLocalDate(suggestion.localDate),
                            sport: sportName(suggestion.sport),
                            origin: suggestion.origin,
                          })}
                        </option>
                      ))
                    : activities.map((activity) => (
                        <option key={activity.id} value={activity.id}>
                          {m.planner_link_option_activity({
                            date: formatLocalDate(activity.localDate),
                            sport: sportName(activity.sport),
                          })}
                        </option>
                      ))}
                </select>
                <button
                  type="submit"
                  disabled={
                    activities.length === 0 &&
                    (suggestionsByPlan[plan.id]?.length ?? 0) === 0
                  }
                  className="min-h-11 rounded-xl border border-white/15 px-3 text-sm font-semibold wrap-anywhere disabled:opacity-40"
                >
                  {m.planner_link_button()}
                </button>
              </form>
            </div>
          )}
          {plan.actuals.length > 0 && (
            <div className="mt-4 space-y-2 text-sm text-emerald-200">
              <p>
                {m.planner_actuals_linked_count({
                  count: plan.actuals.length,
                })}
                {plan.missingDistanceCount > 0
                  ? ` · ${m.planner_actuals_missing_distance({ count: plan.missingDistanceCount })}`
                  : ""}
              </p>
              {(plan.durationDeltaSeconds !== undefined ||
                plan.distanceDeltaM !== undefined) && (
                <p className="text-stone-300">
                  {m.planner_delta_label()}{" "}
                  {plan.durationDeltaSeconds !== undefined
                    ? m.planner_duration_minutes({
                        value: Math.round(plan.durationDeltaSeconds / 60),
                      })
                    : m.common_time_unavailable()}{" "}
                  ·{" "}
                  {plan.distanceDeltaM !== undefined
                    ? m.common_distance_km({
                        value: formatDecimal(plan.distanceDeltaM / 1_000, 2),
                      })
                    : m.common_distance_unavailable()}
                </p>
              )}
              <details className="text-stone-400">
                <summary>{m.planner_comparison_summary()}</summary>
                <p className="mt-2">{m.planner_comparison_body()}</p>
                <details className="mt-2">
                  <summary>{m.common_technical_details()}</summary>
                  <p className="mt-2">{plan.comparisonDefinition}</p>
                  <code className="mt-1 block text-xs">
                    {plan.comparisonMethodVersion}
                  </code>
                </details>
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
                        setStatus(m.planner_unlinked_status());
                        setUndoKey(key);
                        await onChanged();
                      })
                      .catch((reason: unknown) => setError(String(reason)));
                  }}
                >
                  {m.planner_unlink_button()}
                </button>
              ))}
            </div>
          )}
          <details className="mt-4 border-t border-white/10 pt-4">
            <summary className="cursor-pointer text-sm font-semibold">
              {m.planner_actions_summary()}
            </summary>
            <form
              className="mt-3 flex flex-wrap gap-2"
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
                    setStatus(m.planner_plan_updated_status());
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
                  aria-label={m.planner_edit_title_label({
                    title: planTitle(plan),
                  })}
                  className="min-h-11 rounded-xl bg-stone-950 px-3"
                />
                <textarea
                  name="notes"
                  defaultValue={plan.notes}
                  placeholder={m.planner_edit_notes_placeholder()}
                  className="min-h-20 rounded-xl bg-stone-950 p-3"
                />
                <EditStructure plan={plan} />
                <select
                  name="status"
                  defaultValue={plan.status}
                  className="min-h-11 rounded-xl bg-stone-950 px-3"
                >
                  <option value="planned">{m.planner_status_planned()}</option>
                  <option value="completed">
                    {m.planner_status_completed()}
                  </option>
                  <option value="skipped">{m.planner_status_skipped()}</option>
                  <option value="cancelled">
                    {m.planner_status_cancelled()}
                  </option>
                </select>
                <button className="min-h-11 rounded-xl border border-white/15 px-3 font-semibold">
                  {m.planner_edit_save()}
                </button>
              </div>
            </form>
            <form
              className="mt-3 flex flex-wrap gap-2"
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
                    setStatus(m.planner_moved_status());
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
                aria-label={m.planner_move_date_label({
                  title: planTitle(plan),
                })}
                className="min-h-11 min-w-0 flex-[1_1_10rem] rounded-xl bg-stone-950 px-3"
              />
              <button className="min-h-11 rounded-xl border border-white/15 px-3 font-semibold wrap-anywhere">
                {m.planner_move_button()}
              </button>
            </form>
            <form
              className="mt-3 flex flex-wrap gap-2"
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
                    setStatus(m.planner_copied_status());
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
                aria-label={m.planner_copy_date_label({
                  title: planTitle(plan),
                })}
                className="min-h-11 min-w-0 flex-[1_1_10rem] rounded-xl bg-stone-950 px-3"
              />
              <button className="min-h-11 rounded-xl border border-white/15 px-3 font-semibold wrap-anywhere">
                {m.planner_copy_button()}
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
                      setStatus(m.planner_deleted_status());
                      setUndoKey(key);
                      await onChanged();
                    })
                    .catch((reason: unknown) => setError(String(reason)));
                }}
              >
                {m.planner_delete_button()}
              </button>
            </div>
          </details>
        </article>
      ))}
    </div>
  );
}
