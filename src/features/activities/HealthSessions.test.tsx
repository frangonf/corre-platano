import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, vi, it } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { PlannerApi } from "@/lib/planner";
import { m } from "@/paraglide/messages.js";
import { HealthSessions } from "./HealthSessions";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
it("requires review and skips a calendar start already recorded", async () => {
  const row = {
    key: "hc-hash",
    source: "sample.source",
    localDate: "2026-03-01",
    localTime: "10:00",
    durationSeconds: 600,
    sport: "walking",
  };
  vi.mocked(invoke).mockResolvedValue([
    row,
    { ...row, key: "later", localTime: "12:00" },
  ]);
  const createManualActivity = vi
    .fn()
    .mockResolvedValue({ calendarRevision: 2, activity: { id: "a" } });
  const planner = {
    calendar: () =>
      Promise.resolve({ calendarRevision: 1, actualActivities: [row] }),
    createManualActivity,
  } as unknown as PlannerApi;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <HealthSessions planner={planner} />
    </QueryClientProvider>,
  );
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(m.v_hc()));
  fireEvent.click(screen.getByText(m.v_read()));
  await screen.findByText(m.v_hc_exists());
  expect(createManualActivity).not.toHaveBeenCalled();
  const effort = screen.getByLabelText(m.activities_rpe_label());
  expect(effort).toHaveValue("");
  fireEvent.change(effort, { target: { value: "0" } });
  fireEvent.click(screen.getByText(m.v_hc_other()));
  await screen.findByText(m.v_hc_saved());
  expect(createManualActivity).toHaveBeenCalledWith(
    {
      sessionRpe: 0,
      localDate: row.localDate,
      localTime: "12:00",
      sport: "walking",
      durationSeconds: 600,
    },
    1,
    "later",
  );
});

it("respects saved identities and flags absolute overlaps even across different calendar days", async () => {
  const row = {
    source: "sample.source",
    localDate: "2026-03-01",
    localTime: "00:03",
    durationSeconds: 600,
    sport: "running",
  };
  vi.mocked(invoke).mockResolvedValue([
    { ...row, key: "old", alreadySaved: true },
    {
      ...row,
      key: "copy",
      overlap: { source: "fit", seconds: 590, sameStart: true },
    },
    {
      ...row,
      key: "review",
      overlap: { source: "tcx", seconds: 30, sameStart: false },
    },
  ]);
  const planner = {
    calendar: () =>
      Promise.resolve({ calendarRevision: 1, actualActivities: [] }),
  } as unknown as PlannerApi;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <HealthSessions planner={planner} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText(m.v_hc()));
  fireEvent.click(screen.getByText(m.v_read()));
  expect(await screen.findByText(m.v_hc_processed())).toBeVisible();
  expect(screen.getByText(m.v_hc_exists())).toBeVisible();
  expect(screen.getByText(/TCX/)).toBeVisible();
  expect(screen.getAllByText(m.v_hc_other())).toHaveLength(1);
  expect(screen.queryByText(m.v_hc_add())).toBeNull();
});
