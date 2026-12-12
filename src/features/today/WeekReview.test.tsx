import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ReviewCard } from "./WeekReview";
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    search,
  }: {
    children: React.ReactNode;
    search: { day: string; planId?: string };
  }) => (
    <a href={search.day} data-plan={search.planId}>
      {children}
    </a>
  ),
}));
it("shows missing distance and evidence without claiming completion", () => {
  render(
    <ReviewCard
      data={{
        start: "2026-12-07",
        end: "2026-12-08",
        activeDays: [true, false],
        missingEffort: 0,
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
            outcome: "linked",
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

it("offers recovery only for earlier unmatched plans and opens the correct week across New Year", () => {
  const dates = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"];
  const plans = dates.map((localDate) => ({
    id: localDate,
    localDate,
    sport: "running",
    status: "planned" as const,
    rowRevision: 1,
    blocks: [],
    actuals: [],
    comparisonMethodVersion: "1",
    comparisonDefinition: "",
    missingDurationCount: 0,
    missingDistanceCount: 0,
  }));
  render(
    <ReviewCard
      calendar={{
        calendarRevision: 1,
        templates: [],
        plans,
        manualActivities: [],
        actualActivities: [
          {
            localDate: "2026-12-30",
            sport: "running",
            origin: "manual",
            activityId: "same",
          },
          {
            localDate: "2026-12-31",
            sport: "cycling",
            origin: "fit",
            activityId: "other",
          },
        ],
      }}
      data={{
        start: "2026-12-28",
        end: "2026-12-31",
        activeDays: [false, false, true, false],
        missingEffort: 1,
        unlinked: 1,
        sports: [],
        plans: plans.map((p) => ({
          id: p.id,
          date: p.localDate,
          sport: p.sport,
          linked: 0,
          outcome:
            p.id === dates[2]
              ? "possibleMatch"
              : p.id === dates[3]
                ? "dueToday"
                : "unrecorded",
          targetMetres: null,
          targetSeconds: null,
          actualMetres: null,
          actualSeconds: null,
        })),
      }}
    />,
  );
  expect(
    screen
      .getAllByText(/Review options/)
      .map((e) => e.closest("a")?.dataset.plan),
  ).toEqual(dates.slice(0, 2));
  expect(screen.getByText(/Check possible matches/)).toHaveAttribute(
    "data-plan",
    "2026-12-30",
  );
  expect(screen.getByText(/Workouts without an effort rating/)).toBeVisible();
  expect(screen.getByText("Planned for today").closest("a")).toHaveAttribute(
    "data-plan",
    "2026-12-31",
  );
  expect(
    screen.getByText(/Review this session and link/).closest("a"),
  ).toHaveAttribute("data-plan", "2026-12-30");
  expect(screen.getByText(/Review unlinked workouts/)).toHaveAttribute(
    "href",
    "2026-12-30",
  );
  expect(screen.getByText(/Plan next week/)).toHaveAttribute(
    "href",
    "2027-01-04",
  );
});
it("separates deliberate skips, manual completions and workouts assigned elsewhere", () => {
  const outcomes = [
    "skipped",
    "completedWithoutLink",
    "alreadyAssigned",
  ] as const;
  render(
    <ReviewCard
      data={{
        start: "2026-12-07",
        end: "2026-12-08",
        activeDays: [true, false],
        missingEffort: 0,
        unlinked: 0,
        sports: [],
        plans: outcomes.map((outcome) => ({
          id: outcome,
          outcome,
          date: "2026-12-07",
          sport: "running",
          linked: 0,
          targetMetres: null,
          targetSeconds: null,
          actualMetres: null,
          actualSeconds: null,
        })),
      }}
    />,
  );
  expect(
    screen.getByText("Completed 1 · Skipped 1 · To check 1"),
  ).toBeVisible();
  expect(screen.getByText(/Already linked to another plan/)).toBeVisible();
  expect(screen.queryByText(/Review options/)).toBeNull();
  expect(screen.queryByText(/Workouts without an effort/)).toBeNull();
});
