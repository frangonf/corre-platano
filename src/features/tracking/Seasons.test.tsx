import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { m } from "@/paraglide/messages.js";
import { Seasons } from "./Seasons";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));
it("shows missing data and hands an explicit scenario to the editor", async () => {
  invoke.mockResolvedValue({
    seasons: [],
    recent: {
      count: 2,
      start: "2026-02-01",
      end: "2026-02-28",
      gaps: 1,
      seconds: 3600,
    },
    best: null,
  });
  const draft = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Seasons day="2026-02-28" draft={draft} />
    </QueryClientProvider>,
  );
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(m.v_history()));
  await screen.findByText(m.v_incomplete());
  fireEvent.change(screen.getByRole("slider"), { target: { value: "45" } });
  expect(draft).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(m.v_draft()));
  expect(draft).toHaveBeenCalledWith({
    sport: "running",
    sessions: 3,
    minutes: 45,
    weeks: 4,
  });
  fireEvent.change(screen.getByLabelText(m.v_weeks()), {
    target: { value: "24" },
  });
  expect(screen.queryByText(m.v_draft())).toBeNull();
});
