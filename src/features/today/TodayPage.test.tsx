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
      search,
      activeOptions: _activeOptions,
      children,
      ...props
    }: {
      to: string;
      search?: { planId?: string };
      activeOptions?: unknown;
    } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
      <a href={to} data-plan={search?.planId} {...props}>
        {children}
      </a>
    ),
  };
});

import { DailyFocus } from "./DailyFocus";
import { localDateOffset, formatLocalDate } from "@/lib/date";

it("keeps the selected day separate from the upcoming session", () => {
  const day = localDateOffset(-1);
  render(
    <DailyFocus
      calendar={{
        calendarRevision: 1,
        templates: [],
        plans: [],
        manualActivities: [],
        actualActivities: [
          {
            activityId: "run",
            sport: "running",
            localDate: day,
            origin: "fit",
          },
        ],
      }}
    />,
  );
  expect(screen.queryByText(m.v_effort())).toBeNull();
  fireEvent.click(
    screen.getByRole("button", {
      name: m.v_day({ day: formatLocalDate(day), done: 1, due: 0 }),
    }),
  );
  expect(
    screen.getByText(m.v_effort()).closest("a")?.getAttribute("href"),
  ).toBe("/activities/$activityId");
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

    fireEvent.click(await screen.findByText(m.focus_stats()));
    expect(await screen.findByText(m.today_empty_title())).toBeVisible();
    expect(
      screen.getByRole("link", { name: m.today_empty_profile_link() }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: m.today_empty_activities_link() }),
    ).toBeVisible();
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

    fireEvent.click(await screen.findByText(m.focus_stats()));
    expect(await screen.findByText(m.today_recent_title())).toBeVisible();
    expect(
      screen.getByText(m.today_recent_activity_count({ count: 3 })),
    ).toBeVisible();
    expect(screen.getByText("Running")).toBeVisible();
    expect(screen.getByText("10.00 km")).toBeVisible();
    expect(
      screen.getAllByText(m.today_sport_missing_distance({ count: 1 })),
    ).toHaveLength(2);
    expect(screen.getByText("Walking")).toBeVisible();
    expect(screen.getByText(m.common_distance_unavailable())).toBeVisible();
  });

  it("shows upcoming planned sessions without changing their status", async () => {
    const plan: Plan = {
      id: "plan-1",
      localDate: localDateOffset(1),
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
    };
    renderPage(api(emptySeries), vi.fn(), [
      plan,
      { ...plan, id: "cancel", title: "Cancelled run", status: "cancelled" },
      { ...plan, id: "done", title: "Finished run", status: "completed" },
    ]);

    expect(await screen.findByText(m.today_upcoming_title())).toBeVisible();
    expect(screen.queryByText("Cancelled run")).toBeNull();
    expect(screen.queryByText("Finished run")).toBeNull();
    expect(screen.getByRole("link", { name: /Easy run/ })).toHaveAttribute(
      "data-plan",
      "plan-1",
    );
    expect(screen.getByRole("link", { name: /Easy run/ })).toHaveAttribute(
      "href",
      "/plan",
    );
  });

  it("offers effort instead of showing an unsupported zero trend", async () => {
    const change = renderPage(
      api({
        ...emptySeries,
        rows: [
          {
            localDate: "2026-01-01",
            load: 0,
            ctl: 0,
            atl: 0,
            tsb: 0,
            dayKind: "known_partial",
          },
        ],
      }),
    );
    fireEvent.click(await screen.findByText(m.focus_stats()));
    expect(await screen.findByText(m.training_no_hr())).toBeVisible();
    expect(screen.queryByText(m.today_trend_ctl())).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: m.today_load_method_session_rpe() }),
    );
    expect(change).toHaveBeenCalledWith("session-rpe");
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

    fireEvent.click(await screen.findByText(m.focus_stats()));
    expect(await screen.findByText(m.today_trend_ctl())).toBeVisible();
    expect(
      screen.getByText(
        m.today_day_kind_current({
          kind: m.today_day_kind_known_partial(),
        }),
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("img", {
        name: m.today_daily_load_chart_label({ count: 7 }),
      }),
    ).toBeVisible();

    fireEvent.click(
      screen.getByRole("button", { name: m.today_load_method_session_rpe() }),
    );
    expect(onMethodChange).toHaveBeenCalledWith("session-rpe");
  });
});
it("puts a possible match first without claiming completion or confusing zero effort with missing", async () => {
  const localDate = localDateOffset(0);
  const plan: Plan = {
    id: "due",
    localDate,
    sport: "running",
    status: "planned",
    rowRevision: 1,
    blocks: [],
    actuals: [],
    comparisonDefinition: "",
    comparisonMethodVersion: "1",
    missingDurationCount: 0,
    missingDistanceCount: 0,
  };
  const activity = {
    localDate,
    activityId: "finished",
    sport: "running",
    origin: "fit" as const,
    sessionRpe: 0,
    durationSeconds: 960,
  };
  const client = new QueryClient();
  const metrics = api(emptySeries);
  const view = (plans: Plan[]) => (
    <QueryClientProvider client={client}>
      <TodayPage
        api={metrics}
        upcomingPlans={plans}
        calendar={{
          plans,
          calendarRevision: 1,
          templates: [],
          manualActivities: [],
          actualActivities: [activity],
        }}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(view([plan]));
  expect(
    (await screen.findByText(m.focus_match())).closest("a"),
  ).toHaveAttribute("href", "/activities/$activityId");
  expect(screen.queryByText(m.focus_today())).toBeNull();
  expect(
    screen.getByText(m.focus_stats()).closest("details"),
  ).not.toHaveAttribute("open");
  rerender(view([{ ...plan, actuals: [activity] }]));
  expect(screen.getByText(m.focus_open())).toBeVisible();
  expect(screen.queryByText(m.v_effort())).toBeNull();
});
it("routes a saved day off to the affected plan and keeps key dates out of catch-up", async () => {
  const day = localDateOffset(1);
  const plan: Plan = {
    id: "off",
    localDate: day,
    sport: "running",
    status: "planned",
    title: "Hill run",
    rowRevision: 1,
    blocks: [],
    actuals: [],
    missingDurationCount: 0,
    missingDistanceCount: 0,
    comparisonMethodVersion: "v1",
    comparisonDefinition: "Whole",
  };
  const previous = {
    ...plan,
    id: "race",
    title: "Race",
    localDate: localDateOffset(-1),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TodayPage
        api={api(emptySeries)}
        onMethodChange={vi.fn()}
        upcomingPlans={[plan]}
        calendar={{
          calendarRevision: 1,
          templates: [],
          plans: [previous, plan],
          manualActivities: [],
          actualActivities: [],
        }}
        schedule={{
          rowRevision: 2,
          availability: [],
          unavailableWeekdays: [1, 2, 3, 4, 5, 6, 7],
          keyDates: [previous.localDate + " race"],
        }}
      />
    </QueryClientProvider>,
  );
  expect(
    (
      await screen.findByText(
        m.schedule_conflict({ title: "Hill run", date: formatLocalDate(day) }),
      )
    ).closest("a"),
  ).toHaveAttribute("data-plan", "off");
  expect(screen.queryByText(m.week_review_plan())).toBeNull();
});
