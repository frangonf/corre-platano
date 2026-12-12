import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { setLocale, getLocale } from "@/paraglide/runtime.js";
import { m } from "@/paraglide/messages.js";
import type { Plan } from "@/lib/planner";
import { MonthCalendar } from "./MonthCalendar";
import { calendarWindow } from "./journal";

function Grid({ initial }: { initial: string }) {
  const [date, select] = useState(initial);
  return (
    <MonthCalendar
      plans={[]}
      actualActivities={[]}
      selectedDate={date}
      onSelectDate={select}
    />
  );
}

function selected() {
  return within(screen.getByLabelText(m.month_calendar())).getByRole("button", {
    pressed: true,
  });
}

it.each(["en", "es", "gl"] as const)(
  "shows Monday to Sunday in %s and navigates to a leap day",
  async (locale) => {
    const original = getLocale();
    try {
      await setLocale(locale, { reload: false });
      render(<Grid initial="2024-01-31" />);
      expect(
        screen.getByLabelText(m.month_calendar()).querySelector("[data-date]"),
      ).toHaveAttribute("data-date", "2024-01-01");
      fireEvent.click(screen.getByLabelText(m.v_cal_next()));
      expect(selected()).toHaveAttribute("data-date", "2024-02-29");
      fireEvent.click(screen.getByLabelText(m.v_cal_prev()));
      expect(selected()).toHaveAttribute("data-date", "2024-01-29");
    } finally {
      await setLocale(original, { reload: false });
    }
  },
);

it("keeps a single tab stop and moves focus across months and years", () => {
  render(<Grid initial="2025-12-31" />);
  for (const [key, date] of [
    ["ArrowRight", "2026-01-01"],
    ["Home", "2025-12-29"],
    ["End", "2026-01-04"],
    ["ArrowDown", "2026-01-11"],
    ["PageUp", "2025-12-11"],
  ] as const) {
    fireEvent.keyDown(selected(), { key });
    expect(selected()).toHaveFocus();
    expect(selected()).toHaveAttribute("data-date", date);
  }
  expect(
    document.querySelectorAll('button[data-date][tabindex="0"]'),
  ).toHaveLength(1);
  fireEvent.keyDown(selected(), { key: "PageDown", shiftKey: true });
  expect(selected()).toHaveAttribute("data-date", "2026-12-11");
});

it("restores keyboard focus when a new year finishes loading", () => {
  const view = (date: string, loading: boolean) => (
    <div hidden={loading}>
      <MonthCalendar
        selectedDate={date}
        loading={loading}
        onSelectDate={vi.fn()}
        plans={[]}
        actualActivities={[]}
      />
    </div>
  );
  const { rerender } = render(view("2026-12-31", false));
  fireEvent.keyDown(selected(), { key: "ArrowRight" });
  rerender(view("2027-01-01", true));
  rerender(view("2027-01-01", false));
  expect(selected()).toHaveFocus();
});

it("shows only the current month's counts and preserves every entry in a busy day's label", () => {
  const day = "2026-03-01";
  const actual = {
    origin: "fit" as const,
    localDate: day,
    sport: "running",
    activityId: "a",
    distanceM: 6600,
  };
  const plan: Plan = {
    localDate: day,
    sport: "running",
    rowRevision: 1,
    id: "1",
    status: "completed",
    actuals: [actual],
    title: "Linked",
    blocks: [],
    missingDistanceCount: 0,
    missingDurationCount: 0,
    comparisonMethodVersion: "v1",
    comparisonDefinition: "",
  };
  const select = vi.fn();
  render(
    <MonthCalendar
      selectedDate={day}
      onSelectDate={select}
      plans={[
        plan,
        {
          ...plan,
          id: "2",
          title: "Night walk",
          localTime: "23:50",
          targetDurationSeconds: 3600,
          status: "planned",
          actuals: [],
        },
        { ...plan, id: "3", title: "Old plan", status: "skipped", actuals: [] },
      ]}
      actualActivities={[
        actual,
        { ...actual, activityId: "b", localDate: "2026-02-28" },
      ]}
    />,
  );
  expect(document.querySelectorAll("button[data-date]")).toHaveLength(42);
  expect(selected()).toHaveAccessibleName(
    /Recorded running.*6.60 km.*Night walk.*23:50.*Old plan.*Skipped/,
  );
  expect(screen.getByText(m.month_logged({ total: 1 }))).toBeVisible();
  expect(screen.getByText(m.month_planned({ total: 1 }))).toBeVisible();
  expect(screen.getByText(m.month_closed({ total: 1 }))).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /28 February/ }));
  expect(select).toHaveBeenCalledWith("2026-02-28");
});

it("jumps to a different year with room for adjacent days and training blocks", () => {
  render(<Grid initial="2026-12-31" />);
  fireEvent.click(screen.getByRole("button", { name: /Choose date/i }));
  fireEvent.change(screen.getByLabelText(m.v_cal_date()), {
    target: { value: "2019-12-31" },
  });
  expect(selected()).toHaveAttribute("data-date", "2019-12-31");
  expect(calendarWindow(2019)).toEqual(["2018-10-01", "2020-03-31"]);
});
