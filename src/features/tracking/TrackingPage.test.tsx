import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ActivityListItem } from "@/lib/activity-library";
import { formatLocalDateWithYear } from "@/lib/date";
import type { TrackingApi, TrackingDashboard } from "@/lib/tracking";
import { m } from "@/paraglide/messages.js";

import { achievementLabel } from "@/lib/tracking";
import { TrackingPage } from "./TrackingPage";

const activity: ActivityListItem = {
  id: "activity-1",
  rowRevision: 1,
  startTimeUtc: 1_712_909_700,
  localDate: "2024-04-12",
  sport: "running",
  distanceM: 7_500,
  timerSeconds: 2_400,
  elapsedSeconds: 2_400,
  lapCount: 8,
  duplicateStatus: "clear",
};

const dashboard: TrackingDashboard = {
  goalProgress: [
    {
      goal: {
        id: "goal-1",
        rowRevision: 1,
        sport: "running",
        cadence: "weekly",
        measure: "distance",
        target: 20_000,
        effectiveDate: "2024-04-01",
      },
      sport: "running",
      methodVersion: "calendar-goal/v1",
      definition: "Sum of recorded selected-source distance_m for running.",
      periodStart: "2024-04-08",
      periodEnd: "2024-04-14",
      value: 7_500,
      target: 20_000,
      measuredActivityCount: 1,
      missingActivityCount: 0,
      history: [
        {
          periodStart: "2024-04-08",
          periodEnd: "2024-04-14",
          value: 7_500,
          target: 20_000,
          measuredActivityCount: 1,
          missingActivityCount: 0,
        },
      ],
    },
  ],
  achievements: [
    {
      key: "source-lap:running:1000",
      kind: "sourceLap",
      target: 1000,
      label: "Fastest recorded 1 km lap",
      activityId: activity.id,
      localDate: activity.localDate,
      sport: "running",
      value: 320,
      unit: "s/km",
      origin: "recorded",
      methodVersion: "source-lap-achievement/v1",
      definition:
        "Fastest recorded FIT lap within 5% of 1 km; no rolling estimate.",
    },
  ],
  shoes: [
    {
      shoe: {
        id: "shoe-1",
        name: "Daily banana",
        archived: false,
        rowRevision: 1,
        reminderDistanceM: 500_000,
      },
      distanceM: 7_500,
      methodVersion: "shoe-usage/v1",
      definition: "Starts at 0 km; recorded assigned distance only.",
      activityCount: 1,
      isDefault: true,
      reminderReached: false,
    },
  ],
  hasPhoneDistance: true,
  savedComparisons: [
    {
      id: "comparison-1",
      name: "Park sessions",
      phoneGpsIds: [activity.id],
      activities: [activity],
      deltas: [
        {
          activityId: "activity-1",
          distanceM: 7_500,
          timerSeconds: 2_400,
          paceSecondsPerKm: 320,
          distanceDeltaM: 0,
          timerDeltaSeconds: 0,
          paceDeltaSecondsPerKm: 0,
        },
      ],
    },
  ],
  routeGroups: [{ id: "route-1", name: "River loop", activities: [activity] }],
  removedActivities: [],
  activityShoeIds: { "activity-1": "shoe-1" },
};

const goalDescription = () =>
  m.tracking_goal_description({
    sport: "running",
    repeats: "weekly",
    measure: "distance",
  });

function api(): TrackingApi {
  return {
    dashboard: vi.fn().mockResolvedValue(dashboard),
    createGoal: vi.fn(),
    reviseGoal: vi.fn(),
    archiveGoal: vi.fn(),
    createShoe: vi.fn(),
    archiveShoe: vi.fn(),
    setDefaultShoe: vi.fn(),
    assignActivityShoe: vi.fn(),
    createSavedComparison: vi.fn(),
    createRouteGroup: vi.fn(),
    removeActivity: vi.fn(),
    restoreActivity: vi.fn(),
  };
}

describe("tracking page", () => {
  it("formats achievement standards without reading the server label", () => {
    expect(achievementLabel({ kind: "sourceLap", target: 400 })).toBe(
      m.tracking_achievement_lap({ distance: "400 m" }),
    );
    expect(
      achievementLabel({ kind: "rollingDistance", target: 1609.344 }),
    ).toBe(
      m.tracking_achievement_rolling({ distance: m.tracking_distance_mile() }),
    );
    expect(achievementLabel({ kind: "durationEffort", target: 300 })).toBe(
      m.tracking_achievement_duration({ duration: "5 min" }),
    );
  });

  it("creates a metric goal from owner-friendly kilometre input", async () => {
    const tracking = api();
    tracking.createGoal = vi
      .fn()
      .mockResolvedValue(dashboard.goalProgress[0]!.goal);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <TrackingPage
          api={tracking}
          activities={[activity]}
          onDate="2024-04-12"
        />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByText(m.tracking_manager_summary()));
    fireEvent.change(screen.getByLabelText(m.tracking_goal_target_label()), {
      target: { value: "20" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: m.tracking_goal_add_button() }),
    );

    await waitFor(() => {
      expect(tracking.createGoal).toHaveBeenCalledWith(
        {
          sport: "running",
          cadence: "weekly",
          measure: "distance",
          target: 20_000,
          effectiveDate: "2024-04-12",
        },
        expect.anything(),
      );
    });
  });

  it("distinguishes annual goals by year in the current range and history", async () => {
    const tracking = api();
    const data = structuredClone(dashboard);
    const progress = data.goalProgress[0]!;
    progress.goal.cadence = "annual";
    progress.periodStart = "2025-01-01";
    progress.periodEnd = "2025-12-31";
    progress.history = [2024, 2025].map((year) => ({
      ...progress.history[0]!,
      periodStart: `${year}-01-01`,
      periodEnd: `${year}-12-31`,
    }));
    vi.mocked(tracking.dashboard).mockResolvedValue(data);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TrackingPage api={tracking} activities={[]} onDate="2025-04-12" />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText(
        m.tracking_goal_period_range({
          start: "1 Jan 2025",
          end: "31 Dec 2025",
        }),
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByText(m.tracking_goal_history_summary()));
    expect(screen.getByText("1 Jan 2024")).toBeVisible();
    expect(screen.getByText("1 Jan 2025")).toBeVisible();
  });

  it("revises a goal prospectively without rewriting its history", async () => {
    const tracking = api();
    tracking.reviseGoal = vi.fn().mockResolvedValue({
      ...dashboard.goalProgress[0]!.goal,
      target: 25_000,
      rowRevision: 2,
      effectiveDate: "2024-04-12",
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <TrackingPage
          api={tracking}
          activities={[activity]}
          onDate="2024-04-12"
        />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByText(m.tracking_manager_summary()));
    fireEvent.change(
      screen.getByLabelText(
        m.tracking_goal_revised_target_label({
          description: goalDescription(),
        }),
      ),
      { target: { value: "25" } },
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: m.tracking_goal_revise_label({
          description: goalDescription(),
        }),
      }),
    );

    await waitFor(() => {
      expect(tracking.reviseGoal).toHaveBeenCalledWith(
        {
          id: "goal-1",
          expectedRowRevision: 1,
          effectiveDate: "2024-04-12",
          target: 25_000,
        },
        expect.anything(),
      );
    });
  });

  it("creates shoes without starting mileage and can choose the import default", async () => {
    const tracking = api();
    tracking.dashboard = vi.fn().mockResolvedValue({
      ...dashboard,
      shoes: [{ ...dashboard.shoes[0]!, isDefault: false }],
    });
    tracking.createShoe = vi.fn().mockResolvedValue(dashboard.shoes[0]!.shoe);
    tracking.setDefaultShoe = vi.fn().mockResolvedValue(2);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <TrackingPage
          api={tracking}
          activities={[activity]}
          onDate="2024-04-12"
        />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByText(m.tracking_manager_summary()));
    fireEvent.change(screen.getByLabelText(m.tracking_shoe_name_label()), {
      target: { value: "Tempo peel" },
    });
    fireEvent.change(screen.getByLabelText(m.tracking_shoe_reminder_label()), {
      target: { value: "600" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: m.tracking_shoe_add_button() }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: m.tracking_shoe_set_default_button({ name: "Daily banana" }),
      }),
    );

    await waitFor(() => {
      expect(tracking.createShoe).toHaveBeenCalledWith(
        {
          name: "Tempo peel",
          reminderDistanceM: 600_000,
        },
        expect.anything(),
      );
      expect(tracking.setDefaultShoe).toHaveBeenCalledWith("shoe-1");
    });
  });

  it("compares activities on the same calendar day in different years", async () => {
    const second = { ...activity, id: "activity-2", localDate: "2025-04-12" };
    const tracking = api();
    tracking.createSavedComparison = vi.fn().mockResolvedValue({
      id: "comparison-2",
      name: "Two park runs",
      activities: [activity, second],
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <TrackingPage
          api={tracking}
          activities={[activity, second]}
          onDate="2024-04-12"
        />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByText(m.tracking_manager_summary()));
    fireEvent.change(
      screen.getByLabelText(m.tracking_comparison_name_label()),
      {
        target: { value: "Two park runs" },
      },
    );
    fireEvent.click(
      screen.getByLabelText(
        m.tracking_activity_select_label({
          sport: "running",
          date: formatLocalDateWithYear("2024-04-12"),
          purpose: m.tracking_purpose_comparison(),
        }),
      ),
    );
    fireEvent.click(
      screen.getByLabelText(
        m.tracking_activity_select_label({
          sport: "running",
          date: formatLocalDateWithYear("2025-04-12"),
          purpose: m.tracking_purpose_comparison(),
        }),
      ),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: m.tracking_comparison_save_button(),
      }),
    );

    await waitFor(() => {
      expect(tracking.createSavedComparison).toHaveBeenCalledWith(
        {
          name: "Two park runs",
          activityIds: ["activity-1", "activity-2"],
        },
        expect.anything(),
      );
    });
  });

  it("saves an owner-named manual route group without geographic matching", async () => {
    const tracking = api();
    tracking.createRouteGroup = vi.fn().mockResolvedValue({
      id: "route-2",
      name: "Canal loop",
      activities: [activity],
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <TrackingPage
          api={tracking}
          activities={[activity]}
          onDate="2024-04-12"
        />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByText(m.tracking_manager_summary()));
    fireEvent.change(
      screen.getByLabelText(m.tracking_route_group_name_label()),
      {
        target: { value: "Canal loop" },
      },
    );
    fireEvent.click(
      screen.getByLabelText(
        m.tracking_activity_select_label({
          sport: "running",
          date: formatLocalDateWithYear("2024-04-12"),
          purpose: m.tracking_purpose_route_group(),
        }),
      ),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: m.tracking_route_group_save_button(),
      }),
    );

    await waitFor(() => {
      expect(tracking.createRouteGroup).toHaveBeenCalledWith(
        { name: "Canal loop", activityIds: ["activity-1"] },
        expect.anything(),
      );
    });
  });

  it("reassigns an existing activity shoe explicitly", async () => {
    const tracking = api();
    tracking.assignActivityShoe = vi.fn().mockResolvedValue(2);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <TrackingPage
          api={tracking}
          activities={[activity]}
          onDate="2024-04-12"
        />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByText(m.tracking_manager_summary()));
    fireEvent.change(
      screen.getByLabelText(
        m.tracking_shoe_assign_label({
          sport: "running",
          date: formatLocalDateWithYear("2024-04-12"),
        }),
      ),
      { target: { value: "" } },
    );

    await waitFor(() => {
      expect(tracking.assignActivityShoe).toHaveBeenCalledWith(
        "activity-1",
        undefined,
      );
    });
  });

  it("removes an activity through an explicit tracking action", async () => {
    const tracking = api();
    tracking.removeActivity = vi.fn().mockResolvedValue(2);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <TrackingPage
          api={tracking}
          activities={[activity]}
          onDate="2024-04-12"
        />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByText(m.tracking_manager_summary()));
    fireEvent.click(
      screen.getByRole("button", {
        name: m.tracking_activity_remove_label({
          sport: "running",
          date: formatLocalDateWithYear("2024-04-12"),
        }),
      }),
    );

    await waitFor(() => {
      expect(tracking.removeActivity).toHaveBeenCalledWith(
        "activity-1",
        expect.anything(),
      );
    });
  });

  it("offers explicit restoration for removed activities", async () => {
    const tracking = api();
    tracking.dashboard = vi.fn().mockResolvedValue({
      ...dashboard,
      removedActivities: [activity],
    });
    tracking.restoreActivity = vi.fn().mockResolvedValue(2);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <TrackingPage api={tracking} activities={[]} onDate="2024-04-12" />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByText(m.tracking_manager_summary()));
    fireEvent.click(
      screen.getByRole("button", {
        name: m.tracking_activity_restore_label({
          sport: "running",
          date: formatLocalDateWithYear("2024-04-12"),
        }),
      }),
    );

    await waitFor(() => {
      expect(tracking.restoreActivity).toHaveBeenCalledWith(
        "activity-1",
        expect.anything(),
      );
    });
  });

  it("presents goals, provenance-rich achievements, comparisons, routes and shoe kilometres", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <TrackingPage api={api()} activities={[activity]} onDate="2024-04-12" />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("38%")).toBeVisible();
    expect(
      screen.getByText(
        m.tracking_goal_progress_value({
          value: "7.50 km",
          target: "20.00 km",
        }),
      ),
    ).toBeVisible();
    expect(screen.getByText(m.tracking_import_coverage_note())).toBeVisible();
    expect(
      screen.getByText(
        m.tracking_goal_coverage_complete({
          sport: "running",
          measure: "distance",
        }),
      ),
    ).toBeVisible();
    expect(screen.getByText("Fastest recorded 1 km lap")).toBeVisible();
    expect(screen.getByText("Park sessions")).toBeVisible();
    expect(screen.getByText(m.tracking_phone_totals())).toBeVisible();
    expect(screen.getByText(m.activities_phone_comparison())).toBeVisible();
    expect(screen.getByText(m.activities_phone_estimate())).toBeVisible();
    expect(
      screen.getByText(m.tracking_comparison_role_reference()),
    ).toBeVisible();
    expect(screen.getByText("River loop")).toBeVisible();
    expect(screen.getAllByText("Daily banana")[0]).toBeVisible();
    expect(
      screen.getByText(
        m.tracking_shoe_usage_summary({ distance: "7.50 km", count: 1 }),
      ),
    ).toBeVisible();
    expect(screen.getByText(m.tracking_shoe_default_tag())).toBeVisible();
    for (const summary of screen.getAllByText(m.common_technical_details())) {
      fireEvent.click(summary);
    }
    expect(screen.getByText("source-lap-achievement/v1")).toBeVisible();
    expect(screen.getByText("calendar-goal/v1")).toBeVisible();
    expect(screen.getByText("shoe-usage/v1")).toBeVisible();
  });
});
