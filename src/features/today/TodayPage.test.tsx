import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";

import { m } from "@/paraglide/messages.js";
import type { Plan } from "@/lib/planner";
import type {
  DailySeries,
  MetricsApi,
  RecentActivitySummary,
} from "@/lib/tauri-metrics";

vi.mock("@tanstack/react-router", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-router")>(
    "@tanstack/react-router",
  );
  return {
    ...actual,
    Link: ({
      to,
      activeOptions: _activeOptions,
      children,
      ...props
    }: {
      to: string;
      activeOptions?: unknown;
    } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
      <a href={to} {...props}>
        {children}
      </a>
    ),
  };
});

import { TodayPage } from "./TodayPage";

function api(
  series: DailySeries,
  recentActivitySummary: RecentActivitySummary = {
    startDate: "2026-01-01",
    endDate: "2026-01-07",
    activityCount: 0,
    sports: [],
  },
): MetricsApi {
  const metrics = {
    profileHistory: vi.fn().mockResolvedValue([]),
    upsertProfileEntry: vi.fn().mockResolvedValue(1),
    deleteProfileEntry: vi.fn().mockResolvedValue(2),
    loadSeed: vi.fn().mockResolvedValue(null),
    upsertLoadSeed: vi.fn().mockResolvedValue(3),
    clearLoadSeed: vi.fn().mockResolvedValue(4),
    activityMetrics: vi.fn().mockResolvedValue(null),
    activityChartData: vi.fn().mockResolvedValue(null),
    activitySegmentMetrics: vi.fn().mockResolvedValue(null),
    dailySeries: vi.fn().mockResolvedValue(series),
    recentActivitySummary: vi.fn().mockResolvedValue(recentActivitySummary),
  };
  return metrics;
}

function renderPage(
  metrics: MetricsApi,
  onMethodChange = vi.fn(),
  upcomingPlans: Plan[] = [],
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { networkMode: "always", retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <TodayPage
        api={metrics}
        onMethodChange={onMethodChange}
        upcomingPlans={upcomingPlans}
      />
    </QueryClientProvider>,
  );
  return onMethodChange;
}

const emptySeries: DailySeries = {
  method: "hr-reserve-trimp",
  methodVersion: "1",
  rows: [],
  seededFromZero: true,
};

describe("today page", () => {
  it("explains zero history and links to setup", async () => {
    renderPage(api(emptySeries));

    expect(await screen.findByText("No load history yet")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Set up your profile" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Open activities" })).toBeVisible();
  });

  it("shows recorded activity stats for the seven days including today by sport", async () => {
    renderPage(
      api(emptySeries, {
        startDate: "2026-01-01",
        endDate: "2026-01-07",
        activityCount: 3,
        sports: [
          {
            sport: "running",
            activityCount: 2,
            distanceM: 10_000,
            durationSeconds: 5_400,
            missingDistanceCount: 1,
            missingDurationCount: 0,
          },
          {
            sport: "walking",
            activityCount: 1,
            distanceM: null,
            durationSeconds: 1_800,
            missingDistanceCount: 1,
            missingDurationCount: 0,
          },
        ],
      }),
    );

    expect(await screen.findByText("Last 7 days")).toBeVisible();
    expect(screen.getByText("3 activities")).toBeVisible();
    expect(screen.getByText("Running")).toBeVisible();
    expect(screen.getByText("10.00 km")).toBeVisible();
    expect(screen.getAllByText("1 missing distance")).toHaveLength(2);
    expect(screen.getByText("Walking")).toBeVisible();
    expect(screen.getByText(m.common_distance_unavailable())).toBeVisible();
  });

  it("shows upcoming planned sessions without changing their status", async () => {
    renderPage(api(emptySeries), vi.fn(), [
      {
        id: "plan-1",
        localDate: "2026-09-21",
        sport: "running",
        title: "Easy run",
        status: "planned",
        rowRevision: 1,
        targetDurationSeconds: 2_700,
        blocks: [],
        actuals: [],
        missingDurationCount: 0,
        missingDistanceCount: 0,
        comparisonMethodVersion: "plan-whole-activity/v1",
        comparisonDefinition: "Whole activity comparison",
      },
    ]);

    expect(await screen.findByText("Coming up")).toBeVisible();
    expect(screen.getByRole("link", { name: /Easy run/ })).toHaveAttribute(
      "href",
      "/plan",
    );
  });

  it("renders the selected method, seven-day trend and completeness label", async () => {
    const onMethodChange = vi.fn();
    const rows: DailySeries["rows"] = Array.from({ length: 7 }, (_, index) => ({
      localDate: `2026-01-0${index + 1}`,
      load: index * 10,
      ctl: index + 0.5,
      atl: index + 1.5,
      tsb: -index,
      dayKind: index === 6 ? "known_partial" : "no_entry",
    }));
    renderPage(
      api({
        ...emptySeries,
        rows,
        seededFromZero: false,
      }),
      onMethodChange,
    );

    expect(await screen.findByText("CTL · Fitness")).toBeVisible();
    expect(screen.getByText("Owner seed")).toBeVisible();
    expect(
      screen.getByText(
        (_, element) => element?.textContent === "Today: Partial",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("img", { name: "Daily load over the last 7 days" }),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Session RPE" }));
    expect(onMethodChange).toHaveBeenCalledWith("session-rpe");
  });
});
