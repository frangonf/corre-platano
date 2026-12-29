import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
    reconcileWorkout: vi.fn(),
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
    const effort = screen.getByLabelText(m.planner_manual_rpe_label());
    fireEvent.change(effort, { target: { value: "7" } });
    fireEvent.click(screen.getByText(m.planner_manual_save()));
    await waitFor(() => expect(effort).toHaveValue(""));
    expect(
      vi.mocked(api.createManualActivity).mock.calls[1]?.[0],
    ).toHaveProperty("sessionRpe", 7);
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

    const renderedCalendar = screen.getByLabelText(m.month_calendar());
    fireEvent.click(
      within(renderedCalendar).getByRole("button", {
        name: /22 September 2026/,
      }),
    );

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
    expect(screen.getByLabelText(m.month_calendar())).toBe(renderedCalendar);
    expect(screen.getByLabelText(m.planner_manual_date_label())).toHaveValue(
      "2026-09-22",
    );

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
          localTime: "06:30",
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

    const trainingCalendar = screen.getByLabelText(m.month_calendar());
    const recordedEvent = within(trainingCalendar).getByRole("button", {
      name: /Recorded running.*7.50 km/,
    });
    expect(recordedEvent).toHaveAttribute("aria-pressed", "true");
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
    expect(
      within(dayAgenda!).getByText("06:30 · 40:00 · 7.50 km"),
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
    expect(screen.getByText("06:30 · 40:00 · 7.50 km")).toBeInTheDocument();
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

  it.each([
    [0, null, "0 min · Distance unavailable"],
    [null, 0, "Time unavailable · 0.00 km"],
    [null, null, null],
  ] as const)(
    "distinguishes missing deltas from zero for %s seconds and %s metres",
    async (durationDeltaSeconds, distanceDeltaM, expected) => {
      const localDate = "2026-09-16";
      const sport = "running";
      const plan: PlannerCalendar["plans"][number] = {
        id: "easy",
        localDate,
        sport,
        rowRevision: 2,
        status: "completed",
        blocks: [],
        actuals: [{ activityId: "run", localDate, sport }],
        missingDurationCount: 0,
        missingDistanceCount: 0,
        comparisonMethodVersion: "1",
        comparisonDefinition: "",
        durationDeltaSeconds,
        distanceDeltaM,
      };
      render(
        <PlannerPage
          api={plannerApi()}
          calendar={{ ...calendar, plans: [plan] }}
          activities={[]}
          progress={null}
          onChanged={vi.fn()}
          onSelectActivity={vi.fn()}
        />,
      );
      await screen.findByText(m.planner_context_heading());
      const delta = screen.queryByText(m.planner_delta_label(), {
        exact: false,
      });
      if (expected === null) expect(delta).toBeNull();
      else expect(delta).toHaveTextContent(expected);
    },
  );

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

    expect(screen.getByLabelText(m.month_calendar())).toBeInTheDocument();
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
    await screen.findByText(m.planner_context_heading());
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
    await screen.findByText(m.planner_context_heading());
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
    await screen.findByText(m.planner_context_heading());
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

it.each(["move", "skip"] as const)(
  "reviews a specific plan and can undo the %s",
  async (action) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 2, 18, 12));
    try {
      const api = plannerApi();
      const update = vi.mocked(api.updatePlan);
      const plan: PlannerCalendar["plans"][number] = {
        id: "early",
        rowRevision: 2,
        localDate: "2026-03-16",
        localTime: "12:00",
        title: "Park intervals",
        sport: "walking",
        status: "planned",
        targetRpe: 0,
        notes: "Test",
        actuals: [],
        blocks: [
          {
            id: "b",
            repeatCount: 2,
            steps: [
              {
                id: "s",
                role: "work",
                targetKind: "duration",
                targetValue: 600,
              },
            ],
          },
        ],
        comparisonMethodVersion: "1",
        comparisonDefinition: "",
        missingDurationCount: 0,
        missingDistanceCount: 0,
      };
      const destination = action === "move" ? "2026-03-19" : plan.localDate;
      const status = action === "move" ? "planned" : "skipped";
      const updated: typeof plan = {
        ...plan,
        localDate: destination,
        status,
        rowRevision: 3,
      };
      update
        .mockRejectedValueOnce(new Error("conflict"))
        .mockResolvedValueOnce({ calendarRevision: 4, plan: updated });
      const onChanged = vi.fn();
      const view = (item: typeof plan, revision: number) => (
        <PlannerPage
          initialPlanId={plan.id}
          calendar={{
            ...calendar,
            calendarRevision: revision,
            plans: [
              item,
              {
                ...plan,
                id: "latest",
                localDate: "2026-03-17",
                title: "Newer",
              },
            ],
          }}
          api={api}
          activities={[]}
          onChanged={onChanged}
          onSelectActivity={vi.fn()}
          progress={null}
        />
      );
      const { rerender } = render(view(plan, 3));
      const choice = await screen.findByRole("button", {
        name:
          action === "skip"
            ? m.week_skip()
            : m.v_move({ date: formatLocalDate(destination) }),
      });
      expect(update).not.toHaveBeenCalled();
      fireEvent.click(choice);
      expect(await screen.findByText(m.week_preview_failed())).toBeVisible();
      expect(onChanged).not.toHaveBeenCalled();
      expect(screen.queryByText(m.planner_undo_button())).toBeNull();
      fireEvent.click(choice);
      fireEvent.click(choice);
      await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
      expect(update).toHaveBeenCalledTimes(2);
      const [id, input, row, rev, key] = update.mock.calls[1]!;
      expect([id, row, rev]).toEqual(["early", 2, 3]);
      expect(input).toEqual({
        status,
        plan: {
          title: "Park intervals",
          sport: "walking",
          localDate: destination,
          localTime: "12:00",
          notes: "Test",
          targetRpe: 0,
          blocks: [
            {
              repeatCount: 2,
              steps: [
                { role: "work", targetKind: "duration", targetValue: 600 },
              ],
            },
          ],
        },
      });
      rerender(view(updated, 4));
      expect(screen.queryByText(m.week_skip())).toBeNull();
      expect(screen.getByLabelText(m.planner_form_plan_date())).toHaveValue(
        destination,
      );
      vi.mocked(api.undo).mockResolvedValue({
        calendarRevision: 5,
        undoneIdempotencyKey: key,
      });
      fireEvent.click(screen.getByText(m.planner_undo_button()));
      await screen.findByText(m.planner_undone_status());
      expect(api.undo).toHaveBeenCalledWith(
        key,
        4,
        expect.stringMatching(/^undo-/),
      );
      expect(screen.getByLabelText(m.planner_form_plan_date())).toHaveValue(
        plan.localDate,
      );
    } finally {
      vi.useRealTimers();
    }
  },
);
async function openAgenda(
  status: "planned" | "completed" = "planned",
  keyDates: string[] = [],
) {
  localStorage.clear();
  const api = plannerApi();
  vi.mocked(api.context).mockResolvedValue({
    rowRevision: 1,
    keyDates,
    availability: [],
    unavailableWeekdays: [3],
  });
  const onChanged = vi.fn();
  const original = "2026-12-28";
  const plan: PlannerCalendar["plans"][number] = {
    id: "hill",
    rowRevision: 2,
    localDate: original,
    localTime: "08:00",
    title: "Hills",
    sport: "running",
    status,
    notes: "Grass",
    targetRpe: 0,
    actuals: [],
    blocks: [
      {
        id: "b",
        repeatCount: 2,
        steps: [
          { id: "s", role: "work", targetKind: "duration", targetValue: 600 },
        ],
      },
    ],
    comparisonMethodVersion: "1",
    comparisonDefinition: "",
    missingDurationCount: 0,
    missingDistanceCount: 0,
  };
  const view = (revision: number) => (
    <PlannerPage
      api={api}
      calendar={{
        ...calendar,
        calendarRevision: revision,
        plans: [plan],
        actualActivities: [
          {
            activityId: "a",
            origin: "manual",
            localDate: "2027-01-04",
            sport: "walking",
          },
        ],
      }}
      initialDate={original}
      activities={[]}
      onChanged={onChanged}
      onSelectActivity={vi.fn()}
      progress={null}
    />
  );
  const { rerender } = render(view(3));
  const actions = within(
    await screen.findByRole("group", {
      name: m.agenda_actions({ title: "Hills" }),
    }),
  );
  return { api, onChanged, actions, stale: () => rerender(view(4)) };
}

it.each(["template", "suggestions"])(
  "removes the previous plan's Undo when showing a %s result",
  async (action) => {
    const { api } = await openAgenda();
    fireEvent.click(screen.getByText(m.planner_create_heading()));
    const create = screen.getByText(m.planner_create_submit());
    fireEvent.click(
      within(create.closest("form")!).getByLabelText(m.agenda_occupied()),
    );
    fireEvent.click(create);
    await screen.findByText(m.planner_undo_button());

    if (action === "template") {
      vi.mocked(api.createTemplate).mockResolvedValue({
        calendarRevision: 5,
        template: {
          id: "easy",
          name: "Easy run",
          sport: "running",
          rowRevision: 1,
          blocks: [],
        },
      });
      fireEvent.click(screen.getByText(m.planner_templates_heading()));
      fireEvent.change(screen.getByLabelText(m.planner_template_name()), {
        target: { value: "Easy run" },
      });
      fireEvent.click(screen.getByText(m.planner_template_save()));
      await screen.findByText(m.planner_template_saved_status());
    } else {
      vi.mocked(api.suggestActuals).mockResolvedValue([]);
      fireEvent.click(screen.getByText(m.planner_suggest_button()));
      await screen.findByText(m.planner_suggest_empty_status());
    }

    expect(screen.queryByText(m.planner_undo_button())).toBeNull();
  },
);

it("leaves a key date unchecked and requires a separate override for each reserved copy", async () => {
  const { actions, api } = await openAgenda("planned", ["2027-01-11 Race"]);
  fireEvent.click(actions.getByText(m.agenda_repeat()));
  const dates = actions.getAllByRole("checkbox");
  expect(dates[1]).not.toBeChecked();
  expect(dates[2]).toBeChecked();
  expect(actions.getByText(m.schedule_blocked())).toBeVisible();
  fireEvent.click(actions.getByText(m.planner_copy_button()));
  const destination = actions.getByLabelText(m.agenda_destination());
  for (const date of ["2027-01-11", "2027-01-13"]) {
    fireEvent.change(destination, { target: { value: date } });
    const override = actions.getByLabelText(m.schedule_override());
    expect(override).not.toBeChecked();
    expect(override).toBeRequired();
    fireEvent.click(override);
  }
  expect(api.copyPlan).not.toHaveBeenCalled();
});

it("repeats only selected weeks across New Year from the original plan revision", async () => {
  const { actions, api, onChanged } = await openAgenda();
  const batch = vi.mocked(api.applyBatch);
  batch
    .mockRejectedValueOnce(new Error("lost"))
    .mockResolvedValueOnce({ plans: [], calendarRevision: 4 });
  fireEvent.click(actions.getByText(m.agenda_repeat()));
  const dates = actions.getAllByRole("checkbox");
  expect(dates).toHaveLength(8);
  expect(dates[0]).not.toBeChecked();
  fireEvent.click(dates[2]!);
  const add = actions.getByRole("button", {
    name: m.rd_accept_block({ count: 2 }),
  });
  fireEvent.click(add);
  fireEvent.click(add);
  await actions.findByText(m.rd_apply_error());
  expect(batch).toHaveBeenCalledOnce();
  fireEvent.click(add);
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  expect(batch.mock.calls[0]).toEqual(batch.mock.calls[1]);
  const [, changes, revision] = batch.mock.calls[0]!;
  expect(revision).toBe(3);
  expect(changes.map((c) => c.input.localDate)).toEqual([
    "2027-01-11",
    "2027-01-25",
  ]);
  expect(changes[0]).toEqual({
    operation: "copyPlan",
    input: {
      sourcePlanId: "hill",
      expectedRowRevision: 2,
      localDate: "2027-01-11",
    },
  });
});
it("requires confirmation for an occupied move and blocks stale edits", async () => {
  const { actions, api, stale } = await openAgenda();
  fireEvent.click(actions.getByText(m.planner_move_button()));
  const move = actions.getByText(
    m.planner_move_button() + " · " + formatLocalDateWithYear("2027-01-04"),
  );
  fireEvent.click(move);
  expect(api.updatePlan).not.toHaveBeenCalled();
  fireEvent.click(actions.getByRole("checkbox"));
  stale();
  expect(actions.getByText(m.rd_stale())).toBeVisible();
  expect(move).toBeDisabled();
  fireEvent.click(move);
  expect(api.updatePlan).not.toHaveBeenCalled();
});
it("edits a title and clears the time without flattening intervals", async () => {
  const { actions, api, onChanged } = await openAgenda();
  fireEvent.click(actions.getByText(m.agenda_edit()));
  fireEvent.change(actions.getByLabelText(m.planner_form_plan_title()), {
    target: { value: "Long hills" },
  });
  fireEvent.change(actions.getByLabelText(m.agenda_time()), {
    target: { value: "" },
  });
  fireEvent.click(actions.getByText(m.planner_edit_save()));
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  const [id, input, row, rev] = vi.mocked(api.updatePlan).mock.calls[0]!;
  expect([id, row, rev]).toEqual(["hill", 2, 3]);
  expect(input.plan).toMatchObject({
    title: "Long hills",
    notes: "Grass",
    targetRpe: 0,
    blocks: [{ repeatCount: 2 }],
  });
  expect(input.plan).not.toHaveProperty("localTime");
});
it("allows a copy from a completed workout without offering to move it", async () => {
  const { actions, api, onChanged } = await openAgenda("completed");
  expect(actions.queryByText(m.planner_move_button())).toBeNull();
  fireEvent.click(actions.getByText(m.planner_copy_button()));
  fireEvent.change(actions.getByLabelText(m.agenda_destination()), {
    target: { value: "2027-01-05" },
  });
  fireEvent.click(
    actions.getByText(
      m.planner_copy_button() + " · " + formatLocalDateWithYear("2027-01-05"),
    ),
  );
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  expect(api.copyPlan).toHaveBeenCalledWith(
    "hill",
    "2027-01-05",
    "08:00",
    3,
    expect.any(String),
  );
});
it("offers an explicit move for a future day off and preserves the workout with a new date", async () => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 2, 18, 12));
  try {
    const api = plannerApi();
    vi.mocked(api.context).mockResolvedValue({
      rowRevision: 4,
      availability: [],
      keyDates: ["2026-03-20 Race"],
      unavailableWeekdays: [4],
    });
    const session: PlannerCalendar["plans"][number] = {
      id: "future",
      title: "Sunset",
      status: "planned",
      localDate: "2026-03-19",
      localTime: "20:00",
      sport: "walking",
      rowRevision: 7,
      blocks: [
        {
          id: "b",
          steps: [
            {
              id: "s",
              role: "work",
              targetKind: "duration",
              targetValue: 1500,
            },
          ],
        },
      ],
      actuals: [],
      comparisonDefinition: "",
      comparisonMethodVersion: "1",
      missingDurationCount: 0,
      missingDistanceCount: 0,
    };
    vi.mocked(api.updatePlan).mockResolvedValue({
      calendarRevision: 4,
      plan: { ...session, localDate: "2026-03-22" },
    });
    render(
      <PlannerPage
        initialPlanId="future"
        api={api}
        calendar={{ ...calendar, plans: [session] }}
        activities={[]}
        onChanged={vi.fn()}
        onSelectActivity={vi.fn()}
        progress={null}
      />,
    );
    const move = await screen.findByRole("button", {
      name: m.v_move({ date: formatLocalDate("2026-03-22") }),
    });
    expect(api.updatePlan).not.toHaveBeenCalled();
    expect(screen.queryByText(m.week_skip())).toBeNull();
    fireEvent.click(move);
    await screen.findByText(m.planner_undo_button());
    expect(api.updatePlan).toHaveBeenCalledWith(
      "future",
      {
        status: "planned",
        plan: {
          title: "Sunset",
          sport: "walking",
          localTime: "20:00",
          localDate: "2026-03-22",
          blocks: [
            {
              steps: [
                { role: "work", targetKind: "duration", targetValue: 1500 },
              ],
            },
          ],
        },
      },
      7,
      3,
      expect.any(String),
    );
  } finally {
    vi.useRealTimers();
  }
});

it("allows retry when the schedule cannot load and preserves the previous free-text fields", async () => {
  const api = plannerApi();
  const context = {
    rowRevision: 2,
    availability: ["Evenings"],
    preferences: "Hills",
    constraints: "No trails",
    keyDates: ["2026-03-23 Event"],
  };
  vi.mocked(api.context)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(context);
  vi.mocked(api.updateContext).mockImplementation((input) =>
    Promise.resolve({ ...input, rowRevision: 3 }),
  );
  render(
    <PlannerPage
      api={api}
      calendar={calendar}
      activities={[]}
      onChanged={vi.fn()}
      onSelectActivity={vi.fn()}
      progress={null}
    />,
  );
  expect(await screen.findByText(m.schedule_problem())).toBeVisible();
  expect(screen.queryByText(m.rd_block())).toBeNull();
  fireEvent.click(screen.getByText(m.common_retry()));
  fireEvent.click(await screen.findByText(m.planner_context_heading()));
  expect(screen.getByText(m.rd_block())).toBeVisible();
  fireEvent.click(screen.getByRole("checkbox", { name: "Monday" }));
  fireEvent.change(screen.getByLabelText(m.schedule_date()), {
    target: { value: "2026-03-23" },
  });
  fireEvent.click(screen.getByText(m.schedule_add()));
  fireEvent.change(screen.getByLabelText(m.schedule_date()), {
    target: { value: "2026-04-04" },
  });
  fireEvent.click(screen.getByText(m.planner_context_save()));
  await screen.findByText(m.planner_context_saved_status());
  expect(api.updateContext).toHaveBeenCalledWith(
    {
      availability: ["Evenings"],
      preferences: "Hills",
      constraints: "No trails",
      unavailableWeekdays: [1],
      keyDates: ["2026-03-23 Event", "2026-04-04"],
    },
    2,
  );
});
it("warns before saving a second workout of the same sport and day", async () => {
  const api = plannerApi();
  vi.mocked(api.createManualActivity).mockResolvedValue(
    {} as Awaited<ReturnType<PlannerApi["createManualActivity"]>>,
  );
  const day = "2026-03-19";
  render(
    <PlannerPage
      api={api}
      calendar={{
        ...calendar,
        actualActivities: [
          {
            activityId: "fit",
            localDate: day,
            sport: "running",
            origin: "fit",
          },
        ],
      }}
      initialDate={day}
      activities={[]}
      onChanged={vi.fn()}
      onSelectActivity={vi.fn()}
      progress={null}
    />,
  );
  fireEvent.click(screen.getByText(m.planner_manual_heading()));
  fireEvent.click(screen.getByText(m.planner_manual_save()));
  expect(api.createManualActivity).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText(m.journal_separate()));
  fireEvent.click(screen.getByText(m.planner_manual_save()));
  await screen.findByText(m.planner_manual_saved_status());
  expect(api.createManualActivity).toHaveBeenCalledOnce();
});
it("confirms exceptions for the selected date only", async () => {
  const api = plannerApi();
  vi.mocked(api.context).mockResolvedValue({
    availability: [],
    keyDates: ["2026-09-16 race", "2026-09-17"],
    rowRevision: 2,
  });
  render(
    <PlannerPage
      initialDate="2026-09-16"
      api={api}
      calendar={calendar}
      activities={[]}
      progress={null}
      onChanged={vi.fn()}
      onSelectActivity={vi.fn()}
    />,
  );
  const summary = screen.getByText(m.planner_create_heading());
  fireEvent.click(summary);
  const form = within(summary.closest("details")!);
  const consent = await form.findByLabelText(m.schedule_override());
  fireEvent.click(form.getByText(m.planner_create_submit()));
  expect(api.createPlan).not.toHaveBeenCalled();
  fireEvent.click(consent);
  fireEvent.change(form.getByLabelText(m.planner_form_plan_date()), {
    target: { value: "2026-09-17" },
  });
  expect(form.getByLabelText(m.schedule_override())).not.toBeChecked();
  fireEvent.click(form.getByLabelText(m.schedule_override()));
  fireEvent.click(form.getByText(m.planner_create_submit()));
  await waitFor(() => expect(api.createPlan).toHaveBeenCalledOnce());
});
