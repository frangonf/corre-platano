import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AnchorHTMLAttributes } from "react";

import type { AthleteProfileEntry, MetricsApi } from "@/lib/tauri-metrics";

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

import { ProfilePage } from "./ProfilePage";

function renderPage(metrics: MetricsApi) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { networkMode: "always", retry: false },
      mutations: { networkMode: "always", retry: false },
    },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ProfilePage api={metrics} />
    </QueryClientProvider>,
  );
}

function emptyMetrics(profile: AthleteProfileEntry | null = null): MetricsApi {
  return {
    profileHistory: vi.fn().mockResolvedValue(profile ? [profile] : []),
    upsertProfileEntry: vi.fn().mockResolvedValue(1),
    deleteProfileEntry: vi.fn().mockResolvedValue(2),
    loadSeed: vi.fn().mockResolvedValue(null),
    upsertLoadSeed: vi.fn().mockResolvedValue(3),
    clearLoadSeed: vi.fn().mockResolvedValue(4),
    activityMetrics: vi.fn().mockResolvedValue(null),
    activityChartData: vi.fn().mockResolvedValue(null),
    activitySegmentMetrics: vi.fn().mockResolvedValue(null),
    dailySeries: vi.fn().mockResolvedValue({
      method: "hr-reserve-trimp",
      methodVersion: "1",
      rows: [],
      seededFromZero: true,
    }),
    recentActivitySummary: vi.fn().mockResolvedValue({
      startDate: "2026-09-10",
      endDate: "2026-09-16",
      activityCount: 0,
      sports: [],
    }),
  };
}

describe("athlete profile page", () => {
  it("shows effective history and the zero-history seed explanation", async () => {
    const profile: AthleteProfileEntry = {
      effectiveDate: "2026-01-01",
      restingHrBpm: 50,
      maxHrBpm: 190,
      zone1MaxBpm: 100,
      zone2MaxBpm: 120,
      zone3MaxBpm: 140,
      zone4MaxBpm: 160,
      cadenceUnit: "strides",
    };
    const metrics = emptyMetrics(profile);
    renderPage(metrics);

    expect(await screen.findByText("Effective from 2026-01-01")).toBeVisible();
    expect(
      screen.getByText(/Zones ≤ 100 \/ 120 \/ 140 \/ 160 bpm/),
    ).toBeVisible();
    expect(
      screen.getByText(
        /Without a seed the series starts from a clearly labeled/,
      ),
    ).toBeVisible();
  });

  it("submits a dated profile entry with the selected cadence unit", async () => {
    const metrics = emptyMetrics();
    renderPage(metrics);
    const form = screen.getByRole("form", {
      name: "Add or update a profile entry",
    });
    const values: Array<[string, string]> = [
      ["Effective date", "2026-01-01"],
      ["Resting HR (bpm)", "50"],
      ["Max HR (bpm)", "190"],
      ["Zone 1 up to (bpm)", "100"],
      ["Zone 2 up to (bpm)", "120"],
      ["Zone 3 up to (bpm)", "140"],
      ["Zone 4 up to (bpm)", "160"],
    ];
    for (const [label, value] of values) {
      fireEvent.change(within(form).getByLabelText(label), {
        target: { value },
      });
    }
    fireEvent.change(within(form).getByLabelText("Cadence unit"), {
      target: { value: "steps" },
    });
    fireEvent.click(
      within(form).getByRole("button", { name: "Save profile entry" }),
    );

    await waitFor(() => {
      expect(metrics.upsertProfileEntry).toHaveBeenCalled();
      expect(
        vi.mocked(metrics.upsertProfileEntry).mock.calls.at(0)?.[0],
      ).toEqual({
        effectiveDate: "2026-01-01",
        restingHrBpm: 50,
        maxHrBpm: 190,
        zone1MaxBpm: 100,
        zone2MaxBpm: 120,
        zone3MaxBpm: 140,
        zone4MaxBpm: 160,
        cadenceUnit: "steps",
      });
    });
  });
});
