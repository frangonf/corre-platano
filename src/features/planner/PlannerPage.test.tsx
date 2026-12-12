import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@schedule-x/react", () => ({
  ScheduleXCalendar: ({
    calendarApp,
  }: {
    calendarApp: {
      callbacks: { onClickDate: (date: { toString: () => string }) => void };
      events: { id: string; title?: string }[];
    };
  }) => (
    <div>
      <button
        aria-label="Training calendar"
        onClick={() =>
          calendarApp.callbacks.onClickDate({
            toString: () => "2026-09-22",
          })
        }
      />
      <div aria-label="Calendar events">
        {calendarApp.events.map((event) => (
          <span key={event.id} data-event-id={event.id}>
            {event.title}
          </span>
        ))}
      </div>
    </div>
  ),
  useCalendarApp: (config: unknown) => config,
}));
vi.mock("@schedule-x/calendar", () => ({
  createViewMonthGrid: () => ({ name: "month-grid" }),
}));
vi.mock("@schedule-x/calendar-controls", () => ({
  createCalendarControlsPlugin: () => ({ setDate: vi.fn() }),
}));
vi.mock("@schedule-x/events-service", () => ({
  createEventsServicePlugin: () => ({ set: vi.fn() }),
}));

import type { PlannerApi, PlannerCalendar } from "@/lib/planner";
import { formatLocalDate, formatLocalDateWithYear } from "@/lib/date";
import { m } from "@/paraglide/messages.js";

import { PlannerPage } from "./PlannerPage";

const calendar: PlannerCalendar = {
  calendarRevision: 3,
  plans: [],
  templates: [],
  manualActivities: [],
  actualActivities: [],
};

function plannerApi(): PlannerApi {
  return {
    calendar: vi.fn(),
    context: vi.fn().mockResolvedValue({
      availability: [],
      keyDates: [],
      rowRevision: 0,
    }),
    updateContext: vi.fn(),
    applyBatch: vi.fn(),
    createPlan: vi.fn().mockResolvedValue({ calendarRevision: 4, plan: {} }),
    updatePlan: vi.fn(),
    deletePlan: vi.fn(),
    copyPlan: vi.fn(),
    createTemplate: vi.fn(),
    applyTemplate: vi.fn(),
    createManualActivity: vi.fn(),
    suggestActuals: vi.fn(),
    linkActual: vi.fn(),
    unlinkActual: vi.fn(),
    replaceManualWithFit: vi.fn(),
    undo: vi.fn(),
  };
}

describe("PlannerPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem("planner-selected-date", "2026-09-16");
  });

  it("does not invent a rating for an unrated manual session", async () => {
    const api = plannerApi();
    vi.mocked(api.createManualActivity).mockResolvedValue(
      {} as Awaited<ReturnType<PlannerApi["createManualActivity"]>>,
    );
    render(
      <PlannerPage
        api={api}
        calendar={calendar}
        activities={[]}
        progress={null}
        onChanged={vi.fn()}
        onSelectActivity={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText(m.planner_manual_heading()));
    expect(screen.getByLabelText(m.planner_manual_rpe_label())).toHaveValue("");
    fireEvent.click(screen.getByText(m.planner_manual_save()));
    await screen.findByText(m.planner_manual_saved_status());
    expect(
      vi.mocked(api.createManualActivity).mock.calls[0]?.[0],
    ).not.toHaveProperty("sessionRpe");
  });

  it("opens the selected day editor and previews intervals as they change", () => {
    render(
      <PlannerPage
        api={plannerApi()}
        calendar={calendar}
        activities={[]}
        progress={null}
        onChanged={vi.fn()}
        onSelectActivity={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByText(m.ux_add_plan({ date: formatLocalDate("2026-09-16") })),
    );
    expect(screen.getByLabelText(m.planner_form_plan_title())).toHaveFocus();
    fireEvent.click(screen.getByText(m.planner_structure_heading()));
    fireEvent.click(screen.getByLabelText(m.planner_structure_enabled()));
    const fields = within(
      screen.getByText(m.planner_structure_heading()).closest("details")!,
    );
    fireEvent.change(fields.getByLabelText(m.planner_form_repeats()), {
      target: { value: "4" },
    });
    expect(
      fields.getByText(
        m.ux_intervals({ count: "4", work: "400", recovery: "200" }),
      ),
    ).toBeVisible();
    expect(
      within(
        screen.getByText(m.planner_create_heading()).closest("details")!,
      ).getByLabelText(m.planner_form_target_minutes()),
    ).toBeDisabled();
  });
  it("keeps the chosen month or week date synchronized without remounting the calendar", () => {
    render(
      <PlannerPage
        api={plannerApi()}
        calendar={calendar}
        activities={[]}
        progress={<p>Recorded progress</p>}
        onChanged={vi.fn()}
        onSelectActivity={vi.fn()}
      />,
    );

    const renderedCalendar = screen.getByLabelText("Training calendar");
    fireEvent.click(renderedCalendar);

    expect(
      screen.getByRole("heading", {
        name: m.planner_agenda_heading({
          weekday: "Tuesday",
          date: formatLocalDateWithYear("2026-09-22"),
        }),
      }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(m.planner_form_plan_date())).toHaveValue(
      "2026-09-22",
    );
    expect(screen.getByLabelText("Training calendar")).toBe(renderedCalendar);

    fireEvent.click(
      screen.getByRole("button", { name: m.planner_view_week() }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: m.planner_day_select_label({
          date: formatLocalDate("2026-09-24"),
        }),
      }),
    );
    expect(screen.getByLabelText(m.planner_form_plan_date())).toHaveValue(
      "2026-09-24",
    );
  });

  it("shows recorded activities and opens them from month and week views", () => {
    localStorage.setItem("planner-selected-date", "2024-04-12");
    const onSelectActivity = vi.fn();
    const calendarWithActual: PlannerCalendar = {
      ...calendar,
      actualActivities: [
        {
          activityId: "fit:fictional:0",
          origin: "fit",
          localDate: "2024-04-12",
          sport: "running",
          distanceM: 7_500,
          durationSeconds: 2_400,
          sessionRpe: null,
        },
      ],
    };
    render(
      <PlannerPage
        api={plannerApi()}
        calendar={calendarWithActual}
        activities={[]}
        progress={<p>Recorded progress</p>}
        onChanged={vi.fn()}
        onSelectActivity={onSelectActivity}
      />,
    );

    const trainingCalendar = screen.getByLabelText("Training calendar");
    expect(trainingCalendar.parentElement?.parentElement).toHaveClass("h-fit");
    const recordedEvent = within(
      screen.getByLabelText("Calendar events"),
    ).getByText(
      `${m.planner_actual_title_recorded({ sport: "running" })} · 7.50 km`,
    );
    expect(recordedEvent).toBeInTheDocument();
    expect(recordedEvent).toHaveAttribute(
      "data-event-id",
      "actual-fit-fictional-0",
    );
    const dayAgenda = screen
      .getByRole("heading", {
        name: m.planner_agenda_heading({
          weekday: "Friday",
          date: formatLocalDateWithYear("2024-04-12"),
        }),
      })
      .closest("section");
    expect(dayAgenda).not.toBeNull();
    expect(
      within(dayAgenda!).getByText(m.planner_actual_view_link()),
    ).toBeInTheDocument();
    fireEvent.click(
      within(dayAgenda!).getByRole("button", {
        name: m.planner_actual_open_label({
          title: m.planner_actual_title_recorded({ sport: "running" }),
        }),
      }),
    );
    expect(onSelectActivity).toHaveBeenLastCalledWith("fit:fictional:0");

    fireEvent.click(
      screen.getByRole("button", { name: m.planner_view_week() }),
    );
    expect(screen.getByText("40:00 · 7.50 km")).toBeInTheDocument();
    expect(
      screen.queryByText(
        new RegExp(m.planner_actual_summary_rpe({ value: "null" })),
      ),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(
        screen.getByRole("list", { name: m.planner_week_list_label() }),
      ).getByRole("button", {
        name: m.planner_actual_open_label({
          title: m.planner_actual_title_recorded({ sport: "running" }),
        }),
      }),
    );
    expect(onSelectActivity).toHaveBeenCalledTimes(2);
  });

  it("creates a simple dated plan and keeps Progress available as a tab", async () => {
    const api = plannerApi();
    render(
      <PlannerPage
        api={api}
        calendar={calendar}
        activities={[]}
        progress={<p>Recorded progress</p>}
        onChanged={vi.fn()}
        onSelectActivity={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Training calendar")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: m.planner_view_month() }),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(
      screen.getByRole("button", { name: m.planner_view_week() }),
    );
    expect(
      within(
        screen.getByRole("list", { name: m.planner_week_list_label() }),
      ).getAllByRole("listitem"),
    ).toHaveLength(7);
    fireEvent.click(
      screen.getByRole("button", { name: m.planner_tab_progress() }),
    );
    expect(screen.getByText("Recorded progress")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: m.planner_tab_calendar() }),
    );

    const editor = screen
      .getByText(m.planner_create_heading())
      .closest("details");
    expect(editor).not.toBeNull();
    fireEvent.click(screen.getByText(m.planner_create_heading()));
    fireEvent.change(
      within(editor!).getByLabelText(m.planner_form_plan_date()),
      {
        target: { value: "2026-09-21" },
      },
    );
    fireEvent.change(
      within(editor!).getByLabelText(m.planner_form_plan_title()),
      {
        target: { value: "Easy run" },
      },
    );
    fireEvent.change(
      within(editor!).getByLabelText(m.planner_form_target_minutes()),
      {
        target: { value: "45" },
      },
    );
    fireEvent.click(
      within(editor!).getByRole("button", { name: m.planner_create_submit() }),
    );

    await waitFor(() => expect(api.createPlan).toHaveBeenCalledOnce());
    expect(await screen.findByText(m.planner_saved_status())).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      within(editor!).getByLabelText(m.planner_form_plan_title()),
    ).toHaveValue("");
    expect(api.createPlan).toHaveBeenCalledWith(
      expect.objectContaining({
        localDate: "2026-09-21",
        sport: "running",
        title: "Easy run",
        blocks: [
          {
            steps: [
              expect.objectContaining({
                role: "work",
                targetKind: "duration",
                targetValue: 2_700,
              }),
            ],
          },
        ],
      }),
      3,
      expect.any(String),
    );
  });

  it("converts m:ss pace inputs to seconds and keeps numeric inputs for other intensities", async () => {
    const api = plannerApi();
    render(
      <PlannerPage
        api={api}
        calendar={calendar}
        activities={[]}
        progress={<p>Recorded progress</p>}
        onChanged={vi.fn()}
        onSelectActivity={vi.fn()}
      />,
    );

    const editor = screen
      .getByText(m.planner_create_heading())
      .closest("details");
    expect(editor).not.toBeNull();
    fireEvent.click(screen.getByText(m.planner_create_heading()));
    fireEvent.change(
      within(editor!).getByLabelText(m.planner_form_plan_date()),
      {
        target: { value: "2026-09-21" },
      },
    );
    fireEvent.click(
      within(editor!).getByLabelText(m.planner_structure_enabled()),
    );

    fireEvent.change(
      within(editor!).getByLabelText(m.planner_form_intensity_label()),
      { target: { value: "pace" } },
    );
    const low = within(editor!).getByLabelText(m.planner_form_intensity_low());
    const high = within(editor!).getByLabelText(
      m.planner_form_intensity_high(),
    );
    expect(low).toHaveAttribute("type", "text");
    expect(low).toHaveValue("5:00");
    expect(high).toHaveAttribute("type", "text");
    expect(high).toHaveValue("5:30");
    fireEvent.change(low, { target: { value: "4:30" } });
    fireEvent.change(high, { target: { value: "5:00" } });

    fireEvent.click(
      within(editor!).getByRole("button", { name: m.planner_create_submit() }),
    );
    await waitFor(() => expect(api.createPlan).toHaveBeenCalledOnce());
    expect(api.createPlan).toHaveBeenCalledWith(
      expect.objectContaining({
        blocks: [
          {
            steps: [
              expect.objectContaining({
                role: "warmup",
                targetKind: "duration",
                targetValue: 600,
              }),
            ],
          },
          {
            repeatCount: 6,
            steps: [
              expect.objectContaining({
                role: "work",
                targetKind: "distance",
                targetValue: 400,
                intensityKind: "pace",
                intensityLow: 270,
                intensityHigh: 300,
              }),
              expect.objectContaining({ role: "recovery" }),
            ],
          },
          {
            steps: [
              expect.objectContaining({
                role: "cooldown",
                targetKind: "duration",
                targetValue: 600,
              }),
            ],
          },
        ],
      }),
      3,
      expect.any(String),
    );

    const structured = within(editor!).getByLabelText(
      m.planner_structure_enabled(),
    );
    expect(structured).not.toBeChecked();
    fireEvent.click(structured);
    fireEvent.change(
      within(editor!).getByLabelText(m.planner_form_intensity_label()),
      { target: { value: "heartRate" } },
    );
    expect(
      within(editor!).getByLabelText(m.planner_form_intensity_low()),
    ).toHaveAttribute("type", "number");
  });

  it("rejects an unparseable pace range instead of dropping the intensity", async () => {
    const api = plannerApi();
    render(
      <PlannerPage
        api={api}
        calendar={calendar}
        activities={[]}
        progress={<p>Recorded progress</p>}
        onChanged={vi.fn()}
        onSelectActivity={vi.fn()}
      />,
    );

    const editor = screen
      .getByText(m.planner_create_heading())
      .closest("details");
    expect(editor).not.toBeNull();
    fireEvent.click(screen.getByText(m.planner_create_heading()));
    fireEvent.change(
      within(editor!).getByLabelText(m.planner_form_plan_date()),
      { target: { value: "2026-09-21" } },
    );
    fireEvent.click(
      within(editor!).getByLabelText(m.planner_structure_enabled()),
    );
    fireEvent.change(
      within(editor!).getByLabelText(m.planner_form_intensity_label()),
      { target: { value: "pace" } },
    );
    fireEvent.change(
      within(editor!).getByLabelText(m.planner_form_intensity_low()),
      { target: { value: "5 min" } },
    );

    fireEvent.click(
      within(editor!).getByRole("button", { name: m.planner_create_submit() }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      m.planner_form_intensity_invalid(),
    );
    expect(api.createPlan).not.toHaveBeenCalled();
  });
});
