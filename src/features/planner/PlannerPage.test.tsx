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
      const choice = screen.getByRole("button", {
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
function openAgenda(status: "planned" | "completed" = "planned") {
  localStorage.clear();
  const api = plannerApi();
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
    screen.getByRole("group", { name: m.agenda_actions({ title: "Hills" }) }),
  );
  return { api, onChanged, actions, stale: () => rerender(view(4)) };
}

it("repeats only selected weeks across New Year, preserving steps and a zero target", async () => {
  const { actions, api, onChanged } = openAgenda();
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
  expect(changes[0]?.input).toEqual({
    title: "Hills",
    notes: "Grass",
    sport: "running",
    localDate: "2027-01-11",
    localTime: "08:00",
    targetRpe: 0,
    blocks: [
      {
        repeatCount: 2,
        steps: [{ role: "work", targetKind: "duration", targetValue: 600 }],
      },
    ],
  });
});
it("requires confirmation for an occupied move and blocks stale edits", () => {
  const { actions, api, stale } = openAgenda();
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
  const { actions, api, onChanged } = openAgenda();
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
  const { actions, api, onChanged } = openAgenda("completed");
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
