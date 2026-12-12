import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { m } from "@/paraglide/messages.js";
import { WorkoutMatch } from "./WorkoutMatch";

it("requires a specific manual match, updates totals and permits undo", async () => {
  const day = "2026-03-19";
  const activity = {
    id: "fit",
    localDate: day,
    sport: "running",
    rowRevision: 2,
    startTimeUtc: 0,
    lapCount: 1,
    duplicateStatus: "clear" as const,
  };
  let merged = false;
  const planner = {
    calendar: () =>
      Promise.resolve({
        calendarRevision: merged ? 5 : 4,
        plans: [],
        templates: [],
        actualActivities: [
          {
            activityId: "fit",
            localDate: day,
            sport: "running",
            origin: "fit" as const,
          },
        ],
        manualActivities: merged
          ? []
          : ["running", "walking"].map((sport) => ({
              id: sport,
              origin: "manual" as const,
              sport,
              localDate: day,
              durationSeconds: 2400,
              rowRevision: 1,
              sessionRpe: 0,
            })),
      }),
    linkActual: vi.fn(),
    undo: vi.fn().mockImplementation(() => {
      merged = false;
      return Promise.resolve({});
    }),
    reconcileWorkout: vi.fn().mockImplementation(() => {
      merged = true;
      return Promise.resolve(5);
    }),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkoutMatch activity={activity} planner={planner} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText(m.journal_check()));
  expect(planner.reconcileWorkout).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(m.journal_confirm()));
  await screen.findByText(m.journal_combined());
  expect(planner.reconcileWorkout).toHaveBeenCalledWith(
    {
      manualId: "running",
      manualRevision: 1,
      recordedId: "fit",
      recordedRevision: 2,
      calendarRevision: 4,
    },
    expect.any(String),
  );
  fireEvent.click(screen.getByText(m.planner_undo_button()));
  await waitFor(() =>
    expect(planner.undo).toHaveBeenCalledWith(
      planner.reconcileWorkout.mock.calls[0]?.[1],
      5,
      expect.any(String),
    ),
  );
  await screen.findByText(m.journal_check());
});
