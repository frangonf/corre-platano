import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TrainingYear } from "./TrainingYear";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));
it("opens the recap on demand and asks for a full previous year", async () => {
  invoke.mockResolvedValue({
    sessions: 5,
    days: 4,
    months: [2, 0, 3, ...Array<number>(9).fill(0)],
    metres: 25000,
    seconds: null,
    milestone: 5,
    highlights: [],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TrainingYear />
    </QueryClientProvider>,
  );
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Your year in motion"));
  expect(await screen.findByText("25.00 km")).toBeVisible();
  fireEvent.click(screen.getByLabelText("Next active month"));
  expect(screen.getByText("March · 3")).toBeVisible();
  fireEvent.click(screen.getByLabelText("Previous year"));
  expect(invoke).toHaveBeenLastCalledWith("training_year", {
    sport: "running",
    year: new Date().getFullYear() - 1,
  });
});
