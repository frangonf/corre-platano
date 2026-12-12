import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AtlasView, type Track } from "./RouteAtlas";
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));
it("shows only comparable passes and a selectable section", () => {
  const make = (id: string, matches: string[], step: number): Track => ({
    id,
    date: "2026-03-04",
    sport: "running",
    length: 1500,
    matches,
    points: Array.from({ length: 101 }, (_, i) => [
      -8,
      43 + i / 10000,
      i * step,
      10 + i,
    ]),
  });
  render(
    <AtlasView
      data={{
        examined: 4,
        tracks: [make("a", ["b"], 2), make("b", ["a"], 3), make("c", [], 4)],
      }}
    />,
  );
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "a" } });
  expect(screen.getByText(/0:40/)).toBeVisible();
  expect(screen.getByText(/1:00/)).toBeVisible();
  expect(screen.queryByText(/1:20/)).toBeNull();
  fireEvent.change(screen.getAllByRole("slider")[0]!, {
    target: { value: 40 },
  });
  expect(screen.getByText(/40%.*60%/)).toBeVisible();
  expect(screen.getByText(/50–70 m/)).toBeVisible();
  fireEvent.click(screen.getByText("Full track"));
  fireEvent.click(screen.getByText("Out and back"));
  expect(screen.getByText("3.00 km")).toBeVisible();
});
