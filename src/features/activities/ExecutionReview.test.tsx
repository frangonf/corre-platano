import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Execution } from "@/lib/tauri-execution";
import { m } from "@/paraglide/messages.js";
import { WorkoutMatch } from "./WorkoutMatch";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const review: Execution = {
  planId: "plan",
  version: "1",
  revision: "first",
  saved: false,
  snapshotAtLink: true,
  steps: [
    {
      id: "fast",
      role: "work",
      targetKind: "distance",
      targetValue: 400,
      intensityKind: "pace",
      intensityLow: 240,
      intensityHigh: 270,
    },
    {
      id: "easy",
      role: "recovery",
      targetKind: "duration",
      targetValue: 60,
      intensityKind: "heartRate",
      intensityLow: 110,
      intensityHigh: 130,
    },
  ],
  intervals: [
    {
      source: "lap",
      lapOrdinal: 0,
      startSeconds: 0,
      endSeconds: 110,
      timerSeconds: 100,
      distanceM: 400,
      paceSecondsPerKm: 250,
      heartRateBpm: 142,
    },
    {
      source: "samples",
      lapOrdinal: null,
      startSeconds: 110,
      endSeconds: 172,
      timerSeconds: 62,
      distanceM: null,
      paceSecondsPerKm: null,
      heartRateBpm: null,
    },
  ],
  assignments: [
    { interval: 0, confidence: "likely" },
    { interval: 1, confidence: "uncertain" },
  ],
};

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

async function openReview() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const activity = {
    id: "run",
    rowRevision: 1,
    localDate: "2026-03-19",
    sport: "running",
    startTimeUtc: 0,
    lapCount: 2,
    duplicateStatus: "clear" as const,
  };
  // The target may be on a different day and absent from the daily query.
  const planner = {
    calendar: vi.fn().mockResolvedValue({
      calendarRevision: 3,
      plans: [],
      templates: [],
      manualActivities: [],
      actualActivities: [{ activityId: "run", linkedPlanId: "plan" }],
    }),
    linkActual: vi.fn(),
    undo: vi.fn(),
    reconcileWorkout: vi.fn(),
  };
  render(
    <QueryClientProvider client={client}>
      <WorkoutMatch activity={activity} planner={planner} />
    </QueryClientProvider>,
  );
  const summary = await screen.findByText(m.execution_review());
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(summary);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("workout_execution", {
      activityId: "run",
    }),
  );
}

function editStep(number: number, value: string) {
  fireEvent.click(screen.getByText(m.execution_change({ number })));
  fireEvent.change(screen.getByLabelText(m.execution_select({ number })), {
    target: { value },
  });
}

it("shows the planned intensity alongside lap and sample evidence without saving", async () => {
  vi.mocked(invoke).mockResolvedValue({ ...review, snapshotAtLink: false });
  await openReview();
  expect(await screen.findByText(m.execution_legacy())).toBeVisible();
  expect(
    screen.getByText(m.execution_target({ value: "400 m · 4:00–4:30/km" })),
  ).toBeVisible();
  expect(
    screen.getByText(m.execution_target({ value: "1:00 · 110–130 bpm" })),
  ).toBeVisible();
  expect(screen.getByText(/Lap 1 · 0:00–1:50/)).toBeVisible();
  expect(screen.getByText(/1:40 · 0.40 km · 4:10\/km · 142 bpm/)).toBeVisible();
  expect(
    screen.getByText(m.execution_samples(), { exact: false }),
  ).toBeVisible();
  expect(
    screen.getByText(m.chart_point_heart_rate_unavailable(), { exact: false }),
  ).toBeVisible();
  expect(screen.getByText(m.execution_likely())).toBeVisible();
  expect(screen.getByText(m.execution_uncertain())).toBeVisible();
  expect(invoke).toHaveBeenCalledOnce();
});

it("blocks duplicate or reversed matches, then saves only the corrected sequence", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce(review)
    .mockResolvedValueOnce({
      ...review,
      revision: "second",
      saved: true,
      assignments: [
        { interval: 1, confidence: "confirmed" },
        { interval: null, confidence: "unmatched" },
      ],
    });
  await openReview();
  const save = await screen.findByText(m.execution_save());
  editStep(1, "1");
  expect(save).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent(m.execution_conflict());
  editStep(2, "0");
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText(m.execution_select({ number: 2 })), {
    target: { value: "" },
  });
  expect(save).toBeEnabled();
  expect(invoke).toHaveBeenCalledOnce();
  fireEvent.click(save);
  await screen.findByText(m.execution_saved());
  expect(invoke).toHaveBeenLastCalledWith("save_workout_execution", {
    activityId: "run",
    expectedRevision: "first",
    matches: [1, null],
  });
  expect(screen.queryByText(m.execution_save())).toBeNull();
  expect(screen.getByText(m.execution_no_match())).toBeVisible();
});

it("requires a fresh review after a stale save and never retries a write automatically", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce(review)
    .mockRejectedValueOnce("stale_execution")
    .mockResolvedValueOnce(null);
  await openReview();
  fireEvent.click(await screen.findByText(m.execution_save()));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    m.execution_stale(),
  );
  expect(screen.queryByText(m.execution_save())).toBeNull();
  fireEvent.click(screen.getByText(m.execution_reload()));
  await screen.findByText(m.execution_unavailable());
  expect(vi.mocked(invoke).mock.calls.map(([name]) => name)).toEqual([
    "workout_execution",
    "save_workout_execution",
    "workout_execution",
  ]);
});

it("retries a failed read and shows heart-rate zones only as targets", async () => {
  vi.mocked(invoke)
    .mockRejectedValueOnce(new Error("load failed"))
    .mockResolvedValueOnce({
      ...review,
      steps: [
        {
          ...review.steps[0],
          intensityKind: "heartRateZone",
          intensityLow: 3,
          intensityHigh: 3,
        },
        review.steps[1],
      ],
    });
  await openReview();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    m.execution_load_error(),
  );
  fireEvent.click(screen.getByText(m.common_retry()));
  const zone = m.execution_zone({ zone: 3 });
  expect(await screen.findByText(zone, { exact: false })).toHaveTextContent(
    m.execution_target({ value: "400 m · " + zone }),
  );
  expect(invoke).toHaveBeenCalledTimes(2);
});
