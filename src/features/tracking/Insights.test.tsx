import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Insights } from "./Insights";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));
it("loads requested sport on demand and shows incomplete evidence", async () => {
  invoke.mockResolvedValue({
    days: [["2026-01-01", 1]],
    active: 1,
    priorActive: 0,
    distance: null,
    priorDistance: 0,
    subject: null,
    baseline: null,
    evidence: [],
    weeks: [
      { start: "2026-01-01", sessions: 1, rated: 0, duration: 600, load: null },
    ],
    typicalLoad: null,
    typicalTime: null,
    timeWeeks: 2,
    loadWeeks: 0,
    intervals: [],
    terrain: [],
    terrainMedian: null,
    paceChange: null,
    splits: [],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Insights day="2026-01-01" />
    </QueryClientProvider>,
  );
  expect(invoke).not.toHaveBeenCalled();
  const summary = screen.getByText("Training patterns");
  fireEvent.click(summary);
  expect(await screen.findByText(/2 with time/)).toBeVisible();
  expect(screen.queryByText(/three earlier matches/)).toBeNull();
  expect(screen.getByText(/0 of 1 sessions rated/)).toBeVisible();
  fireEvent.click(screen.getByText("Walking"));
  expect(invoke).toHaveBeenLastCalledWith(
    "training_insights",
    expect.objectContaining({ sport: "walking" }),
  );
});
