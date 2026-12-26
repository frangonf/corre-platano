import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActivityLibraryApi, ImportJob } from "@/lib/activity-library";
import type { MapsApi } from "@/lib/maps";
import type { PlannerApi } from "@/lib/planner";
import type { MetricsApi } from "@/lib/tauri-metrics";
import type { TrackingApi } from "@/lib/tracking";

import { m } from "@/paraglide/messages.js";
import { formatLocalDateWithYear } from "@/lib/date";

import App from "./App";

function emptyLibraryApi(): ActivityLibraryApi {
  return {
    listActivities: vi.fn().mockResolvedValue([]),
    activityDetail: vi.fn(),
    startImport: vi.fn().mockResolvedValue(null),
    getImportJob: vi.fn(),
    cancelImportJob: vi.fn(),
    listDuplicateCandidates: vi.fn().mockResolvedValue([]),
    resolveDuplicate: vi.fn(),
    selectActivitySource: vi.fn(),
    updateAnnotations: vi.fn(),
  };
}

function emptyMapsApi(): MapsApi {
  return {
    packStatus: vi.fn().mockResolvedValue({ pack: null, terrainPack: null }),
    installPack: vi.fn(),
    removePack: vi.fn(),
    activityRoute: vi.fn().mockResolvedValue(null),
    activityTerrainProfile: vi.fn().mockResolvedValue(null),
  };
}

function emptyMetricsApi(): MetricsApi {
  return {
    profileHistory: vi.fn().mockResolvedValue([]),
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

function emptyPlannerApi(): PlannerApi {
  return {
    calendar: vi.fn().mockResolvedValue({
      calendarRevision: 0,
      plans: [],
      templates: [],
      manualActivities: [],
      actualActivities: [],
    }),
    context: vi.fn().mockResolvedValue({
      availability: [],
      keyDates: [],
      rowRevision: 0,
    }),
    updateContext: vi.fn(),
    applyBatch: vi.fn(),
    createPlan: vi.fn(),
    updatePlan: vi.fn(),
    deletePlan: vi.fn(),
    copyPlan: vi.fn(),
    createTemplate: vi.fn(),
    applyTemplate: vi.fn(),
    createManualActivity: vi.fn(),
    suggestActuals: vi.fn(),
    linkActual: vi.fn(),
    unlinkActual: vi.fn(),
    reconcileWorkout: vi.fn(),
    replaceManualWithFit: vi.fn(),
    undo: vi.fn(),
  };
}

function emptyTrackingApi(): TrackingApi {
  return {
    dashboard: vi.fn().mockResolvedValue({
      goalProgress: [],
      shoes: [],
      removedActivities: [],
      savedComparisons: [],
      routeGroups: [],
      achievements: [],
      activityShoeIds: {},
    }),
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

const noOpenedFits = () => Promise.resolve(() => undefined);

const fictionalActivity = {
  id: "fit:fictional:0",
  rowRevision: 1,
  startTimeUtc: 1_712_909_700,
  localDate: "2024-04-12",
  sport: "running",
  subSport: "street",
  distanceM: 7_500,
  timerSeconds: 2_400,
  elapsedSeconds: 2_400,
  lapCount: 8,
  duplicateStatus: "clear" as const,
};

const fictionalDetail = {
  activity: fictionalActivity,
  source: {
    sourceSessionId: "fictional:0",
    sha256: "fictional",
    bytes: 30_000,
    sourceName: "fictional-run.fit",
    manufacturer: "Fictional Devices",
    productName: "Fictional Trail Watch",
    parserVersion: "fitparser-0.11.0/normalizer-1",
    localDateSource: { kind: "fitOffset", offsetMinutes: 120 },
  },
  availableSources: [],
  laps: [],
  sampleCount: 2_401,
  nonNullHeartRateCount: 2_390,
  nonNullSpeedCount: 2_388,
  nonNullCadenceCount: 2_388,
  nonNullAltitudeCount: 2_389,
  nonNullStepLengthCount: 2_388,
  validPositionCount: 2_300,
};

const emptySeries = {
  method: "hr-reserve-trimp",
  methodVersion: "1",
  rows: [],
  seededFromZero: true,
};

function renderApp(
  library: ActivityLibraryApi = emptyLibraryApi(),
  metrics: MetricsApi = emptyMetricsApi(),
  tracking: TrackingApi = emptyTrackingApi(),
  maps: MapsApi = emptyMapsApi(),
) {
  return render(
    <App
      libraryApi={library}
      mapsApi={maps}
      metricsApi={metrics}
      plannerApi={emptyPlannerApi()}
      trackingApi={tracking}
      watchOpenedFits={noOpenedFits}
    />,
  );
}

describe("application shell", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
  });

  it("hides the bottom navigation while the software keyboard is visible", async () => {
    const originalViewport = Object.getOwnPropertyDescriptor(
      window,
      "visualViewport",
    );
    const viewport = Object.assign(new EventTarget(), {
      height: window.innerHeight,
      offsetTop: 0,
    });
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: viewport,
    });

    try {
      renderApp();
      expect(
        await screen.findByRole("navigation", {
          name: m.layout_nav_region_label(),
        }),
      ).toBeVisible();

      act(() => {
        viewport.height = window.innerHeight - 300;
        viewport.dispatchEvent(new Event("resize"));
      });

      await waitFor(() =>
        expect(
          screen.queryByRole("navigation", {
            name: m.layout_nav_region_label(),
          }),
        ).toBeNull(),
      );
    } finally {
      if (originalViewport) {
        Object.defineProperty(window, "visualViewport", originalViewport);
      } else {
        Reflect.deleteProperty(window, "visualViewport");
      }
    }
  });

  it("shows Today with the bottom navigation bar", async () => {
    renderApp();

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: m.today_page_title(),
      }),
    ).toBeVisible();
    const nav = screen.getByRole("navigation", {
      name: m.layout_nav_region_label(),
    });
    expect(nav).toBeVisible();
    await waitFor(() => {
      expect(
        screen.getByRole("link", { name: m.layout_nav_today() }),
      ).toHaveAttribute("aria-current", "page");
    });
    expect(
      screen.getByRole("link", { name: m.layout_nav_activities() }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: m.layout_nav_plan() }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: m.layout_nav_settings() }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: m.activities_import_button() }),
    ).not.toBeInTheDocument();
  });

  it("lets a new athlete cancel and then import directly from Today", async () => {
    const api = emptyLibraryApi();
    renderApp(api);
    const start = await screen.findByRole("button", {
      name: m.ux_first_import(),
    });
    fireEvent.click(start);
    await waitFor(() => expect(start).toBeEnabled());
    expect(api.startImport).toHaveBeenCalledOnce();
    const job: ImportJob = {
      id: 71,
      status: "completed",
      totalFiles: 1,
      completedFiles: 1,
      items: [{ ordinal: 0, sourceName: "run.fit", status: "imported" }],
    };
    vi.mocked(api.startImport).mockResolvedValue(job);
    vi.mocked(api.getImportJob).mockResolvedValue(job);
    fireEvent.click(start);
    await waitFor(() => expect(api.getImportJob).toHaveBeenCalledWith(71));
    expect(
      await screen.findByText(
        m.activities_imported_count({ done: 1, total: 1 }),
      ),
    ).toBeVisible();
  });

  it("opens the activity library through the bottom navigation", async () => {
    renderApp();

    fireEvent.click(
      await screen.findByRole("link", { name: m.layout_nav_activities() }),
    );

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: m.activities_page_title(),
      }),
    ).toBeVisible();
    expect(await screen.findByText(m.activities_empty_title())).toBeVisible();
  });

  it("opens the planner and its Progress tab through the bottom navigation", async () => {
    renderApp();

    fireEvent.click(
      await screen.findByRole("link", { name: m.layout_nav_plan() }),
    );

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: m.planner_page_title(),
      }),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: m.planner_tab_progress() }),
    );
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: m.tracking_page_title(),
      }),
    ).toBeVisible();
    expect(screen.getByText(m.tracking_goals_empty())).toBeVisible();
  });

  it("keeps the activity sport filter as shareable URL state", async () => {
    const api: ActivityLibraryApi = {
      ...emptyLibraryApi(),
      listActivities: vi.fn().mockResolvedValue([fictionalActivity]),
    };
    renderApp(api);

    fireEvent.click(
      await screen.findByRole("link", { name: m.layout_nav_activities() }),
    );
    expect(
      await screen.findByText(formatLocalDateWithYear("2024-04-12")),
    ).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: "Walking" }));

    await waitFor(() => {
      expect(window.location.hash).toBe("#/activities?sport=walking");
    });
    expect(
      await screen.findByText(m.activities_empty_filtered_title()),
    ).toBeVisible();
    expect(
      screen.queryByText(formatLocalDateWithYear("2024-04-12")),
    ).not.toBeInTheDocument();
  });

  it("opens an activity detail as a typed deep link and returns to the library", async () => {
    const library: ActivityLibraryApi = {
      ...emptyLibraryApi(),
      listActivities: vi.fn().mockResolvedValue([fictionalActivity]),
      activityDetail: vi.fn().mockResolvedValue(fictionalDetail),
    };
    renderApp(library);

    fireEvent.click(
      await screen.findByRole("link", { name: m.layout_nav_activities() }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: m.activities_view_button() }),
    );

    expect(
      await screen.findByRole("heading", { name: "Running" }),
    ).toBeVisible();
    expect(window.location.hash).toBe("#/activities/fit%3Afictional%3A0");
    expect(
      screen.getByRole("link", { name: m.activities_back_link() }),
    ).toBeVisible();

    fireEvent.click(
      screen.getByRole("link", { name: m.activities_back_link() }),
    );

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: m.activities_page_title(),
      }),
    ).toBeVisible();
  });

  it("keeps the Today load method as shareable URL state", async () => {
    const metrics: MetricsApi = {
      ...emptyMetricsApi(),
      dailySeries: vi.fn().mockResolvedValue({
        ...emptySeries,
        rows: [
          {
            localDate: "2024-04-12",
            load: 89.5,
            ctl: 2.1,
            atl: 12.8,
            tsb: -10.7,
            dayKind: "full" as const,
          },
        ],
      }),
    };
    renderApp(emptyLibraryApi(), metrics);

    fireEvent.click(await screen.findByText(m.focus_stats()));
    fireEvent.click(
      await screen.findByRole("button", {
        name: m.today_load_method_session_rpe(),
      }),
    );

    await waitFor(() => {
      expect(window.location.hash).toBe("#/?method=session-rpe");
    });
    expect(metrics.dailySeries).toHaveBeenCalledWith("session-rpe");
  });

  it("opens settings with workspace tools and the profile entry point", async () => {
    renderApp();

    fireEvent.click(
      await screen.findByRole("link", { name: m.layout_nav_settings() }),
    );

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: m.settings_page_title(),
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", {
        name: new RegExp(m.settings_athlete_profile_link()),
      }),
    ).toBeVisible();
    expect(screen.queryByText(m.settings_workspace_backup_button())).toBeNull();
    fireEvent.click(screen.getByText(m.ux_data()));
    expect(
      await screen.findByRole("button", {
        name: m.settings_workspace_backup_button(),
      }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", {
        name: m.settings_workspace_export_button(),
      }),
    ).toBeEnabled();
    const restoreWarning = screen.getByText(m.settings_workspace_description());
    expect(restoreWarning).toBeVisible();
    expect(restoreWarning).toHaveTextContent(/replaces your current library/i);
    expect(restoreWarning).toHaveTextContent(
      /coach sharing settings stay the same/i,
    );
    expect(
      screen.getByRole("button", {
        name: m.settings_workspace_restore_button(),
      }),
    ).toBeEnabled();
    fireEvent.click(
      screen.getByText(m.settings_profile_back_link(), { exact: false }),
    );
    expect(
      await screen.findByRole("link", { name: m.settings_probe_chart_link() }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: m.settings_probe_map_link() }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: m.settings_probe_coach_link() }),
    ).toBeVisible();
  });

  it("edits an effective-dated profile and optional CTL seed", async () => {
    const metrics = emptyMetricsApi();
    renderApp(emptyLibraryApi(), metrics);

    fireEvent.click(
      await screen.findByRole("link", { name: m.layout_nav_settings() }),
    );
    fireEvent.click(
      await screen.findByRole("link", {
        name: new RegExp(m.settings_athlete_profile_link()),
      }),
    );
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: m.settings_profile_title(),
      }),
    ).toBeVisible();

    const profileForm = screen.getByRole("form", {
      name: m.settings_profile_form_label(),
    });
    fireEvent.change(
      within(profileForm).getByLabelText(
        m.settings_profile_field_effective_date(),
      ),
      {
        target: { value: "2026-01-01" },
      },
    );
    fireEvent.change(
      within(profileForm).getByLabelText(m.settings_profile_field_resting_hr()),
      {
        target: { value: "50" },
      },
    );
    fireEvent.change(
      within(profileForm).getByLabelText(m.settings_profile_field_max_hr()),
      {
        target: { value: "190" },
      },
    );
    const zoneFields: Array<[() => string, string]> = [
      [m.settings_profile_field_zone1, "100"],
      [m.settings_profile_field_zone2, "120"],
      [m.settings_profile_field_zone3, "140"],
      [m.settings_profile_field_zone4, "160"],
    ];
    for (const [label, value] of zoneFields) {
      fireEvent.change(within(profileForm).getByLabelText(label()), {
        target: { value },
      });
    }
    fireEvent.click(
      within(profileForm).getByRole("button", {
        name: m.settings_profile_save_button(),
      }),
    );

    await waitFor(() => {
      expect(metrics.upsertProfileEntry).toHaveBeenCalled();
    });
    expect(vi.mocked(metrics.upsertProfileEntry).mock.calls.at(0)?.[0]).toEqual(
      {
        effectiveDate: "2026-01-01",
        restingHrBpm: 50,
        maxHrBpm: 190,
        zone1MaxBpm: 100,
        zone2MaxBpm: 120,
        zone3MaxBpm: 140,
        zone4MaxBpm: 160,
        cadenceUnit: "strides",
      },
    );

    const seedForm = screen.getByRole("form", {
      name: m.settings_profile_seed_form_label(),
    });
    fireEvent.change(
      within(seedForm).getByLabelText(
        m.settings_profile_field_effective_date(),
      ),
      {
        target: { value: "2026-01-01" },
      },
    );
    fireEvent.change(
      within(seedForm).getByLabelText(m.settings_profile_seed_ctl_label()),
      {
        target: { value: "40" },
      },
    );
    fireEvent.change(
      within(seedForm).getByLabelText(m.settings_profile_seed_atl_label()),
      {
        target: { value: "15" },
      },
    );
    fireEvent.click(
      within(seedForm).getByRole("button", {
        name: m.settings_profile_seed_save_button(),
      }),
    );

    await waitFor(() => {
      expect(metrics.upsertLoadSeed).toHaveBeenCalled();
    });
    expect(vi.mocked(metrics.upsertLoadSeed).mock.calls.at(0)?.[0]).toEqual({
      effectiveDate: "2026-01-01",
      method: "hr-reserve-trimp",
      ctl: 40,
      atl: 15,
    });
  });

  it("reports a completed portable snapshot", async () => {
    render(
      <App
        libraryApi={emptyLibraryApi()}
        metricsApi={emptyMetricsApi()}
        watchOpenedFits={noOpenedFits}
        createSnapshot={() => Promise.resolve(true)}
      />,
    );

    fireEvent.click(
      await screen.findByRole("link", { name: m.layout_nav_settings() }),
    );
    fireEvent.click(await screen.findByText(m.ux_data()));
    fireEvent.click(
      await screen.findByRole("button", {
        name: m.settings_workspace_backup_button(),
      }),
    );

    expect(
      await screen.findByText(m.settings_workspace_backup_created()),
    ).toBeVisible();
  });

  it("keeps the backup passphrase until an encrypted backup succeeds", async () => {
    const createSnapshot = vi
      .fn<(passphrase?: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error("disk full"))
      .mockResolvedValueOnce(true);
    render(
      <App
        libraryApi={emptyLibraryApi()}
        metricsApi={emptyMetricsApi()}
        watchOpenedFits={noOpenedFits}
        createSnapshot={createSnapshot}
      />,
    );
    fireEvent.click(
      await screen.findByRole("link", { name: m.layout_nav_settings() }),
    );
    fireEvent.click(await screen.findByText(m.ux_data()));
    fireEvent.click(await screen.findByText(m.rd_encrypt()));
    const secret = screen.getByLabelText(m.rd_secret());
    const repeated = screen.getByLabelText(m.rd_repeat());
    const passphrase = "a long enough passphrase";
    fireEvent.change(secret, { target: { value: passphrase } });
    fireEvent.change(repeated, { target: { value: passphrase } });

    for (const [status, value] of [
      [m.settings_workspace_cancelled(), passphrase],
      [m.rd_secret_failure(), passphrase],
      [m.settings_workspace_backup_created(), ""],
    ] as const) {
      fireEvent.click(screen.getByText(m.rd_encrypt_now()));
      expect(await screen.findByText(status)).toBeVisible();
      await waitFor(() => expect(secret).toHaveValue(value));
      expect(repeated).toHaveValue(value);
    }
    expect(createSnapshot.mock.calls).toEqual([
      [passphrase],
      [passphrase],
      [passphrase],
    ]);
  });

  it("opens a probe as its own screen and maps back navigation to closing it", async () => {
    renderApp();

    fireEvent.click(
      await screen.findByRole("link", { name: m.layout_nav_settings() }),
    );
    fireEvent.click(
      await screen.findByRole("link", { name: m.settings_probe_coach_link() }),
    );

    expect(
      await screen.findByRole("link", { name: m.probe_coach_close() }),
    ).toBeVisible();

    window.history.back();

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: m.settings_page_title(),
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: m.settings_probe_chart_link() }),
    ).toBeVisible();
  });

  it("opens the import status for a FIT delivered through the Android share sheet", async () => {
    const sharedJob: ImportJob = {
      id: 4,
      status: "queued",
      totalFiles: 1,
      completedFiles: 0,
      items: [],
    };
    const library = emptyLibraryApi();
    vi.mocked(library.getImportJob).mockResolvedValue(sharedJob);
    let receiveSharedJob: ((job: ImportJob) => void) | undefined;
    render(
      <App
        libraryApi={library}
        metricsApi={emptyMetricsApi()}
        watchOpenedFits={(onJob) => {
          receiveSharedJob = onJob;
          return Promise.resolve(() => undefined);
        }}
      />,
    );
    await waitFor(() => expect(receiveSharedJob).toBeDefined());

    act(() => {
      receiveSharedJob?.(sharedJob);
    });

    expect(screen.getByText(m.layout_import_started())).toBeVisible();
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: m.activities_page_title(),
      }),
    ).toBeVisible();
    expect(
      await screen.findByText(
        m.activities_import_progress_count({ done: 0, total: 1 }),
      ),
    ).toBeVisible();
    expect(window.location.hash).toContain("importJob=4");
  });
});
