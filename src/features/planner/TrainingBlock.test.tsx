import { expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { PlannerApi, PlannerCalendar } from "@/lib/planner";
import { m } from "@/paraglide/messages.js";
import { TrainingBlock } from "./TrainingBlock";
import { draftBlock } from "./training-block";
it("repeats local days across a year, ends at the event and keeps explicit targets", () => {
  const p = draftBlock("2026-12-28", "Winter", "running", [0, 2], [30, 40], {
    date: "2027-01-06",
    km: 5,
  });
  expect(p.map((d) => d.localDate)).toEqual([
    "2026-12-28",
    "2026-12-30",
    "2027-01-04",
    "2027-01-06",
  ]);
  expect(p[2]?.blocks[0]?.steps[0]?.targetValue).toBe(2400);
  expect(p[3]?.blocks[0]?.steps[0]?.targetValue).toBe(5000);
});
it("rejects empty or oversized calendar batches before writes", () => {
  expect(() => draftBlock("2026-12-28", "A", "walking", [], [20])).toThrow();
  expect(() =>
    draftBlock(
      "2026-12-28",
      "A",
      "walking",
      [0, 1, 2, 3],
      [20, 20, 20, 20, 20, 20, 20, 20],
    ),
  ).toThrow();
});

it("allows 31 entries including race day and preserves walking throughout", () => {
  // Seven full weeks plus two walks before the event in week eight.
  const block = draftBlock(
    "2026-01-01",
    "Walk",
    "walking",
    [0, 1, 2, 3],
    Array.from({ length: 8 }, () => 20),
    { date: "2026-02-21", km: 5 },
  );
  expect(block).toHaveLength(31);
  expect(block.every((plan) => plan.sport === "walking")).toBe(true);
});

function preview() {
  const applyBatch = vi.fn<PlannerApi["applyBatch"]>();
  const saved = vi.fn();
  const calendar: PlannerCalendar = {
    calendarRevision: 7,
    templates: [],
    plans: [],
    manualActivities: [],
    actualActivities: [
      {
        activityId: "a",
        sport: "walking",
        origin: "fit",
        localDate: "2026-03-02",
      },
    ],
  };
  const block = (revision: number) => (
    <TrainingBlock
      api={{ applyBatch }}
      calendar={{ ...calendar, calendarRevision: revision }}
      saved={saved}
      start="2026-03-02"
      scenario={{ sport: "walking", weeks: 1, minutes: 30, sessions: 2 }}
    />
  );
  const { rerender } = render(block(7));
  fireEvent.click(screen.getByText(m.rd_preview_block()));
  const accept = screen.getByRole("button", {
    name: m.rd_accept_block({ count: 1 }),
  });
  return {
    applyBatch,
    saved,
    accept,
    changeCalendar: () => rerender(block(8)),
  };
}

it("blocks a stale review when another edit changes the calendar", () => {
  const { accept, changeCalendar, applyBatch } = preview();
  expect(accept).toBeEnabled();
  changeCalendar();
  expect(screen.getByText(m.rd_stale())).toBeVisible();
  expect(accept).toBeDisabled();
  fireEvent.click(accept);
  expect(applyBatch).not.toHaveBeenCalled();
});

it("skips occupied dates and retries the same batch once after a lost response", async () => {
  const { applyBatch, saved, accept } = preview();
  applyBatch
    .mockRejectedValueOnce(new Error("lost response"))
    .mockResolvedValueOnce({ calendarRevision: 8, plans: [] });
  fireEvent.click(accept);
  expect(accept).toBeDisabled();
  fireEvent.click(accept);
  await screen.findByText(m.rd_apply_error());
  expect(applyBatch).toHaveBeenCalledTimes(1);
  expect(saved).not.toHaveBeenCalled();
  const [key, changes, revision] = applyBatch.mock.calls[0]!;
  expect(key).toMatch(/^block-/);
  expect(revision).toBe(7);
  expect(changes).toMatchObject([
    {
      operation: "createPlan",
      input: { localDate: "2026-03-04", sport: "walking" },
    },
  ]);
  fireEvent.click(accept);
  await waitFor(() => expect(saved).toHaveBeenCalledWith(key, 1));
  expect(applyBatch.mock.calls[1]).toEqual(applyBatch.mock.calls[0]);
  expect(saved).toHaveBeenCalledTimes(1);
  expect(accept).not.toBeInTheDocument();
});
