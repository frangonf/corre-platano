import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ReviewCard } from "./WeekReview";
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));
it("shows missing distance and evidence without claiming completion", () => {
  render(
    <ReviewCard
      data={{
        start: "2026-12-07",
        end: "2026-12-08",
        activeDays: [true, false],
        unlinked: 1,
        sports: [
          {
            sport: "walking",
            metres: null,
            seconds: 600,
            sessions: 1,
            previousMetres: 4000,
            previousSessions: 1,
          },
        ],
        plans: [
          {
            id: "p",
            date: "2026-12-08",
            sport: "running",
            linked: 1,
            targetMetres: 5000,
            actualMetres: 4900,
            targetSeconds: null,
            actualSeconds: null,
          },
        ],
      }}
    />,
  );
  expect(screen.getByText(/Active on 1 of 2/)).toBeVisible();
  expect(screen.getByText(/4.90 km recorded · 5.00 km planned/)).toBeVisible();
  expect(screen.getByText(/Same days last week/)).toHaveTextContent("4.00 km");
});
