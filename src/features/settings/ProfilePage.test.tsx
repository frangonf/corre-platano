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

import { formatLocalDate } from "@/lib/date";
import type { AthleteProfileEntry, MetricsApi } from "@/lib/tauri-metrics";
import { m } from "@/paraglide/messages.js";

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
  it("shows the effective profile history", async () => {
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

    expect(
      await screen.findByText(
        m.settings_profile_entry_effective_from({
          date: formatLocalDate("2026-01-01"),
        }),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        m.settings_profile_entry_heart_rates({ resting: 50, max: 190 }),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        m.settings_profile_entry_zones({
          zone1: 100,
          zone2: 120,
          zone3: 140,
          zone4: 160,
          cadence: m.settings_profile_unit_strides(),
        }),
      ),
    ).toBeVisible();
  });

  it("submits a dated profile entry with the selected cadence unit", async () => {
    const metrics = emptyMetrics();
    renderPage(metrics);
    const form = screen.getByRole("form", {
      name: m.settings_profile_form_label(),
    });
    const values: Array<[string, string]> = [
      [m.settings_profile_field_effective_date(), "2026-01-01"],
      [m.settings_profile_field_resting_hr(), "50"],
      [m.settings_profile_field_max_hr(), "190"],
      [m.settings_profile_field_zone1(), "100"],
      [m.settings_profile_field_zone2(), "120"],
      [m.settings_profile_field_zone3(), "140"],
      [m.settings_profile_field_zone4(), "160"],
    ];
    for (const [label, value] of values) {
      fireEvent.change(within(form).getByLabelText(label), {
        target: { value },
      });
    }
    fireEvent.change(
      within(form).getByLabelText(m.settings_profile_field_cadence_unit()),
      {
        target: { value: "steps" },
      },
    );
    fireEvent.click(
      within(form).getByRole("button", {
        name: m.settings_profile_save_button(),
      }),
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

it("keeps old values unassigned and clears only the selected load method", async () => {
  const api = emptyMetrics();
  api.loadSeed = vi.fn(
    (method: "unassigned" | "session-rpe" | "hr-reserve-trimp") =>
      Promise.resolve(
        method === "hr-reserve-trimp"
          ? null
          : { method, effectiveDate: "2026-01-01", ctl: 40, atl: 15 },
      ),
  );
  renderPage(api);
  const legacy = await screen.findByText(
    m.settings_profile_seed_clear_legacy(),
  );
  expect(legacy).toBeVisible();
  expect(screen.queryByText(m.settings_profile_seed_clear_button())).toBeNull();
  fireEvent.change(screen.getByLabelText(m.today_load_method_group_label()), {
    target: { value: "session-rpe" },
  });
  fireEvent.click(
    await screen.findByText(m.settings_profile_seed_clear_button()),
  );
  await waitFor(() =>
    expect(api.clearLoadSeed).toHaveBeenCalledWith("session-rpe"),
  );
  expect(api.upsertLoadSeed).not.toHaveBeenCalled();
});
