import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ActivityRoute, MapsApi } from "@/lib/maps";
import * as execution from "@/lib/tauri-execution";
import { tauriPlanner } from "@/lib/tauri-planner";
import type {
  ActivityChartData,
  ActivityChartFactoryOptions,
  MetricsApi,
} from "@/lib/tauri-metrics";
import { m } from "@/paraglide/messages.js";

import type { ActivityLibraryApi } from "./ActivitiesPage";
import { ActivityDetailPage } from "./ActivityDetailPage";

function renderPage(
  api: ActivityLibraryApi,
  activityId = "fit:fictional:0",
  metricsApi?: Pick<
    MetricsApi,
    "activityMetrics" | "activityChartData" | "activitySegmentMetrics"
  >,
  chartFactory?: import("@/lib/tauri-metrics").ActivityChartFactory,
  metricChartFactory: import("@/lib/tauri-metrics").ActivityMetricChartFactory = vi
    .fn()
    .mockReturnValue({ destroy: vi.fn() }),
  mapsApi?: MapsApi,
  routeMapFactory?: import("./ActivityRouteMap").ActivityRouteMapFactory,
  planner?: typeof tauriPlanner,
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { networkMode: "always", retry: false },
      mutations: { networkMode: "always", retry: false },
    },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ActivityDetailPage
        api={api}
        activityId={activityId}
        metricsApi={metricsApi}
        chartFactory={chartFactory}
        metricChartFactory={metricChartFactory}
        mapsApi={mapsApi}
        routeMapFactory={routeMapFactory}
        {...(planner && { planner })}
      />
    </QueryClientProvider>,
  );
}

function emptyApi(): ActivityLibraryApi {
  return {
    listActivities: vi.fn().mockResolvedValue([]),
    activityDetail: vi.fn(),
    startImport: vi.fn(),
    updateAnnotations: vi.fn(),
    getImportJob: vi.fn(),
    cancelImportJob: vi.fn(),
    listDuplicateCandidates: vi.fn().mockResolvedValue([]),
    resolveDuplicate: vi.fn(),
    selectActivitySource: vi.fn(),
  };
}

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
  laps: Array.from({ length: 8 }, (_, ordinal) => ({
    ordinal,
    distanceM: ordinal === 7 ? 500 : 1_000,
    timerSeconds: ordinal === 7 ? 160 : 320,
    avgSpeedMps: [3.125, 3.125, 3.125, 3.125, 3.125, 3.125, 3.125][ordinal],
    avgHeartRateBpm: [140, 145, 147, 149, 150, 152, 154][ordinal],
  })),
  sampleCount: 2_401,
  nonNullHeartRateCount: 2_390,
  nonNullSpeedCount: 2_388,
  nonNullCadenceCount: 2_388,
  nonNullAltitudeCount: 2_389,
  nonNullStepLengthCount: 2_388,
  validPositionCount: 2_300,
};

const fictionalChart: ActivityChartData = {
  activityId: fictionalActivity.id,
  sourceSessionId: "fictional:0",
  durationSeconds: 2_400,
  points: [
    {
      elapsedSeconds: 0,
      paceSecondsPerKm: 330,
      heartRateBpm: 140,
      elevationM: 100,
      cadence: 83,
    },
    {
      elapsedSeconds: 2_400,
      paceSecondsPerKm: 335,
      heartRateBpm: 150,
      elevationM: 110,
      cadence: 84,
    },
  ],
  gaps: [],
  laps: [],
  histograms: [],
  summaries: [
    {
      channel: "pace",
      mean: 332.5,
      minimum: 330,
      maximum: 335,
      sourceSampleCount: 2_388,
    },
    {
      channel: "heart_rate",
      mean: 145,
      minimum: 140,
      maximum: 150,
      sourceSampleCount: 2_390,
    },
    {
      channel: "elevation",
      mean: 105,
      minimum: 100,
      maximum: 110,
      sourceSampleCount: 2_389,
    },
    {
      channel: "cadence",
      mean: 83.5,
      minimum: 83,
      maximum: 84,
      sourceSampleCount: 2_388,
    },
  ],
  sourceSampleCount: 2_401,
  displaySampleCount: 2,
  downsampled: true,
  maxPoints: 2_400,
  paceBasis: "recorded_speed",
  cadenceUnit: "strides/min",
  cadenceOrigin: "recorded",
  provenance: {
    method: "activity-chart",
    methodVersion: "1",
    inputs: ["activity:fit:fictional:0", "session:fictional:0"],
  },
};

describe("activity detail", () => {
  it("uses the recording offset and identifies estimated phone distance", async () => {
    renderPage({
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue({
        ...fictionalDetail,
        source: {
          ...fictionalDetail.source,
          parserVersion: "phone-recording/v1",
          localDateSource: { kind: "phoneOffset", offset_minutes: -210 },
        },
      }),
    });
    expect(await screen.findByText(m.activities_phone_note())).toBeVisible();
    expect(screen.getByText("04:45")).toBeVisible();
    expect(
      screen.getByRole("region", { name: m.activities_phone_source() }),
    ).toBeVisible();
    fireEvent.click(screen.getByText(m.common_technical_details()));
    expect(
      screen.getByText(m.activities_phone_offset({ value: "−03:30" })),
    ).toBeVisible();
  });

  it("shows a minimal source-backed activity detail", async () => {
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue(fictionalDetail),
    };
    renderPage(api);

    expect(
      await screen.findByRole("heading", { name: "Running" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: m.ux_notes() }));
    expect(document.getElementById("detail-notes")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: m.ux_laps() }));
    expect(document.getElementById("detail-laps")).toHaveFocus();
    expect(screen.getByText("Fictional Trail Watch")).toBeVisible();
    expect(screen.getByText(m.activities_summary_start_time())).toBeVisible();
    expect(screen.getByText("10:15")).toBeVisible();
    expect(screen.getByText(m.activities_summary_timer_time())).toBeVisible();
    expect(screen.getAllByText("40:00")).toHaveLength(2);
    expect(
      screen.getByText(m.activities_recorded_laps_count({ count: 8 })),
    ).toBeVisible();
    expect(
      screen.getByRole("img", { name: m.activities_lap_comparison_label() }),
    ).toBeVisible();
    expect(
      screen.getByText(
        m.activities_lap_pace_row({
          number: 2,
          pace: "5:20/km",
          heartRate: 145,
        }),
      ),
    ).toBeVisible();
    expect(screen.queryByText(/street/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: m.activities_source_title() }),
    ).toBeVisible();
    expect(screen.getByText("fictional-run.fit")).toBeVisible();
    expect(screen.getByText("Fictional Devices")).toBeVisible();
    fireEvent.click(screen.getByText(m.common_technical_details()));
    expect(
      screen.getByText(m.activities_local_time_fit_offset({ value: "+02:00" })),
    ).toBeVisible();
    expect(
      screen.getByText(
        m.activities_coverage_row({
          label: m.activities_channel_heart_rate(),
          count: "2,390",
          total: "2,401",
        }),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        m.activities_coverage_row({
          label: m.activities_channel_stride_length(),
          count: "2,388",
          total: "2,401",
        }),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(m.activities_value_unavailable(), { selector: "span" }),
    ).toBeVisible();
  });

  it("allows every FIT source property to wrap within the details card", async () => {
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue(fictionalDetail),
    };
    renderPage(api);

    const details = await screen.findByRole("region", {
      name: m.activities_source_title(),
    });
    const properties = details.querySelector("dl");
    expect(properties).toHaveClass("min-w-0");
    for (const property of properties?.querySelectorAll(":scope > div") ?? []) {
      expect(property).toHaveClass("min-w-0");
    }
    for (const value of properties?.querySelectorAll("dd") ?? []) {
      expect(value).toHaveClass("break-all");
    }
  });

  it("shows moving time when the FIT session provides it", async () => {
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue({
        ...fictionalDetail,
        activity: { ...fictionalActivity, movingSeconds: 1_800 },
      }),
    };
    renderPage(api);

    expect(
      await screen.findByText(m.activities_summary_moving_time()),
    ).toBeVisible();
    expect(screen.getByText("30:00")).toBeVisible();
  });

  it("does not compare a short partial lap as a full lap", async () => {
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue({
        ...fictionalDetail,
        laps: fictionalDetail.laps.map((lap) =>
          lap.ordinal === 7 ? { ...lap, avgSpeedMps: 3.5 } : lap,
        ),
      }),
    };
    renderPage(api);

    const comparison = await screen.findByRole("img", {
      name: m.activities_lap_comparison_label(),
    });
    expect(
      within(comparison).queryByText(
        new RegExp(m.activities_lap_number({ number: 8 })),
      ),
    ).not.toBeInTheDocument();
  });

  it("keeps a non-positive lap speed out of the pace formatting", async () => {
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue({
        ...fictionalDetail,
        laps: fictionalDetail.laps.map((lap) =>
          lap.ordinal === 0
            ? { ...lap, avgSpeedMps: 0, avgHeartRateBpm: null }
            : lap,
        ),
      }),
    };
    renderPage(api);

    await screen.findByRole("heading", { name: "Running" });
    expect(screen.queryByText(/Infinity|NaN/)).not.toBeInTheDocument();
    expect(
      screen.getAllByText(m.activities_value_unavailable(), {
        selector: "span",
      }).length,
    ).toBeGreaterThan(0);
  });

  it("loads the production chart projection alongside the activity detail", async () => {
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue(fictionalDetail),
    };
    const metricsApi = {
      activityMetrics: vi.fn().mockResolvedValue(null),
      activityChartData: vi.fn().mockResolvedValue(fictionalChart),
      activitySegmentMetrics: vi.fn(),
    };
    const chartFactory = vi.fn().mockReturnValue({
      reset: vi.fn(),
      destroy: vi.fn(),
    });
    renderPage(api, fictionalActivity.id, metricsApi, chartFactory);

    expect(
      await screen.findByRole("region", { name: m.chart_activity_title() }),
    ).toBeVisible();
    expect(metricsApi.activityChartData).toHaveBeenCalledWith(
      fictionalActivity.id,
      2_400,
    );
  });

  it("lists an independent summary chart for every available channel", async () => {
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue(fictionalDetail),
    };
    const metricsApi = {
      activityMetrics: vi.fn().mockResolvedValue(null),
      activityChartData: vi.fn().mockResolvedValue(fictionalChart),
      activitySegmentMetrics: vi.fn(),
    };
    const chartFactory = vi.fn().mockReturnValue({
      reset: vi.fn(),
      destroy: vi.fn(),
    });
    renderPage(api, fictionalActivity.id, metricsApi, chartFactory);

    expect(
      screen.queryByRole("heading", { name: m.chart_metrics_title() }),
    ).toBeNull();
    fireEvent.click(
      await screen.findByRole("button", { name: m.ux_all_charts() }),
    );
    expect(
      await screen.findByRole("heading", { name: m.chart_metrics_title() }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", {
        name: m.chart_channel_chart_title({ name: m.chart_channel_pace() }),
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", {
        name: m.chart_channel_chart_title({
          name: m.chart_channel_heart_rate(),
        }),
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", {
        name: m.chart_channel_chart_title({
          name: m.chart_channel_elevation(),
        }),
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", {
        name: m.chart_channel_chart_title({ name: m.chart_channel_cadence() }),
      }),
    ).toBeVisible();
  });

  it("selects a recorded lap and highlights its chart time range", async () => {
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue({
        ...fictionalDetail,
        laps: [
          {
            ...fictionalDetail.laps[0],
            startTimeUtc: 1_712_909_700,
            endTimeUtc: 1_712_910_600,
          },
        ],
      }),
    };
    const metricsApi = {
      activityMetrics: vi.fn().mockResolvedValue(null),
      activityChartData: vi.fn().mockResolvedValue({
        ...fictionalChart,
        laps: [
          {
            ordinal: 0,
            startElapsedSeconds: 0,
            endElapsedSeconds: 900,
          },
        ],
      }),
      activitySegmentMetrics: vi.fn(),
    };
    const chartFactory = vi.fn(
      (
        _element: HTMLElement,
        _data: ActivityChartData,
        _options: ActivityChartFactoryOptions,
      ) => ({
        reset: vi.fn(),
        destroy: vi.fn(),
      }),
    );
    renderPage(api, fictionalActivity.id, metricsApi, chartFactory);

    const lap = await screen.findByRole("button", {
      name: m.activities_select_lap({ number: 1 }),
    });
    fireEvent.click(lap);

    expect(lap).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => {
      const calls = chartFactory.mock.calls;
      expect(calls.at(-1)?.[2]).toMatchObject({
        highlightedRange: {
          startElapsedSeconds: 0,
          endElapsedSeconds: 900,
        },
      });
    });
  });

  it("analyzes an explicitly selected segment through the native API", async () => {
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue(fictionalDetail),
    };
    const segmentResult = {
      activityId: fictionalActivity.id,
      startElapsedSeconds: 100,
      endElapsedSeconds: 1_400,
      efficiencyFactor: {
        metric: "efficiency_factor",
        label: "Efficiency factor",
        unit: "m/beat",
        origin: "calculated" as const,
        value: 1.5,
        provenance: {
          method: "efficiency",
          methodVersion: "1",
          inputs: ["segment:1712909800-1712911100"],
        },
        coverage: { coveredSeconds: 1_300, totalSeconds: 1_300 },
        qualityFlags: [],
        unavailableReason: null,
      },
      hrDecoupling: {
        metric: "hr_decoupling",
        label: "HR decoupling",
        unit: "%",
        origin: "calculated" as const,
        value: 0,
        provenance: {
          method: "efficiency",
          methodVersion: "1",
          inputs: ["segment:1712909800-1712911100"],
        },
        coverage: { coveredSeconds: 1_300, totalSeconds: 1_300 },
        qualityFlags: [],
        unavailableReason: null,
      },
    };
    const metricsApi = {
      activityMetrics: vi.fn().mockResolvedValue(null),
      activityChartData: vi.fn().mockResolvedValue(fictionalChart),
      activitySegmentMetrics: vi.fn().mockResolvedValue(segmentResult),
    };
    const chartFactory = vi.fn(
      (
        _element: HTMLElement,
        _data: ActivityChartData,
        options: ActivityChartFactoryOptions,
      ) => {
        options.onRangeSelect(100, 1_400);
        return { reset: vi.fn(), destroy: vi.fn() };
      },
    );
    renderPage(api, fictionalActivity.id, metricsApi, chartFactory);

    await screen.findByRole("button", { name: m.chart_analyze_button() });
    expect(metricsApi.activitySegmentMetrics).not.toHaveBeenCalled();

    fireEvent.click(
      await screen.findByRole("button", { name: m.chart_analyze_button() }),
    );

    await waitFor(() => {
      expect(metricsApi.activitySegmentMetrics).toHaveBeenCalledWith(
        fictionalActivity.id,
        { startElapsedSeconds: 100, endElapsedSeconds: 1_400 },
      );
    });
    expect(
      await screen.findByRole("region", {
        name: m.activities_segment_title(),
      }),
    ).toBeVisible();
    expect(
      screen.getByText(m.activities_metric_efficiency_factor()),
    ).toBeVisible();
  });

  it("keeps chart scrubbing, laps and matched intervals synchronized with the map", async () => {
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue(fictionalDetail),
    };
    const metricsApi = {
      activityMetrics: vi.fn().mockResolvedValue(null),
      activityChartData: vi.fn().mockResolvedValue({
        ...fictionalChart,
        laps: [{ ordinal: 0, startElapsedSeconds: 0, endElapsedSeconds: 900 }],
      }),
      activitySegmentMetrics: vi.fn(),
    };
    const route: ActivityRoute = {
      activityId: fictionalActivity.id,
      sourceSessionId: "fictional:0",
      method: "selected-source recorded GPS projection",
      methodVersion: "activity-route/v1",
      segments: [
        {
          ordinal: 0,
          points: [
            {
              elapsedSeconds: 0,
              latitude: 43,
              longitude: -7.5,
              recordedSpeedMps: 3,
              lapOrdinal: 0,
            },
            {
              elapsedSeconds: 1,
              latitude: 43.001,
              longitude: -7.501,
              recordedSpeedMps: 3,
              lapOrdinal: 0,
            },
          ],
        },
      ],
      gaps: [],
      startPosition: {
        elapsedSeconds: 0,
        latitude: 43,
        longitude: -7.5,
        recordedSpeedMps: 3,
        lapOrdinal: 0,
      },
      endPosition: {
        elapsedSeconds: 1,
        latitude: 43.001,
        longitude: -7.501,
        recordedSpeedMps: 3,
        lapOrdinal: 0,
      },
      sourcePositionCount: 2,
      displayPositionCount: 2,
      downsampled: false,
      coverage: "noPack",
      packBounds: null,
    };
    const mapsApi: MapsApi = {
      packStatus: vi.fn().mockResolvedValue({ pack: null, terrainPack: null }),
      installPack: vi.fn(),
      removePack: vi.fn(),
      activityRoute: vi.fn().mockResolvedValue(route),
      activityTerrainProfile: vi.fn().mockResolvedValue(null),
    };
    const mapHandle = {
      update: vi.fn(),
      fitRoute: vi.fn(),
      playReplay: vi.fn(),
      pauseReplay: vi.fn(),
      setReplaySpeed: vi.fn(),
      seekReplayFraction: vi.fn(),
      setReplayCameraMode: vi.fn(),
      recenterReplay: vi.fn(),
      setCinematicMode: vi.fn(),
      resize: vi.fn(),
      destroy: vi.fn(),
    };
    const routeMapFactory = vi.fn().mockReturnValue(mapHandle);
    const chartFactory = vi.fn(
      (
        _element: HTMLElement,
        _data: ActivityChartData,
        options: ActivityChartFactoryOptions,
      ) => {
        options.onScrub(1);
        return { reset: vi.fn(), destroy: vi.fn() };
      },
    );

    renderPage(
      api,
      fictionalActivity.id,
      metricsApi,
      chartFactory,
      vi.fn().mockReturnValue({ destroy: vi.fn() }),
      mapsApi,
      routeMapFactory,
      {
        ...tauriPlanner,
        calendar: vi.fn().mockResolvedValue({
          calendarRevision: 1,
          plans: [],
          templates: [],
          actualActivities: [
            { activityId: fictionalActivity.id, linkedPlanId: "plan" },
          ],
        }),
      },
    );

    expect(
      await screen.findByRole("region", { name: m.map_activity_title() }),
    ).toBeVisible();
    await waitFor(() => {
      expect(mapHandle.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ scrubElapsedSeconds: 1 }),
      );
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: m.activities_select_lap({ number: 1 }),
      }),
    );
    await waitFor(() => {
      expect(mapHandle.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ selectedLapOrdinal: 0 }),
      );
    });
    expect(mapsApi.activityRoute).toHaveBeenCalledWith(fictionalActivity.id);

    const read = vi.spyOn(execution, "workoutExecution").mockResolvedValue({
      planId: "plan",
      version: "1",
      revision: "saved",
      saved: true,
      snapshotAtLink: true,
      steps: [
        { id: "a", role: "work", targetKind: "duration", targetValue: 90 },
        { id: "b", role: "recovery", targetKind: "duration", targetValue: 60 },
      ],
      intervals: [
        {
          source: "samples",
          lapOrdinal: null,
          startSeconds: 0,
          endSeconds: 110,
          timerSeconds: 90,
          distanceM: 320,
          paceSecondsPerKm: 281,
          heartRateBpm: 142,
        },
      ],
      assignments: [
        { interval: 0, confidence: "confirmed" },
        { interval: null, confidence: "unmatched" },
      ],
    });
    try {
      fireEvent.click(await screen.findByText(m.execution_review()));
      fireEvent.click(
        await screen.findByText(m.execution_highlight({ number: 1 })),
      );
      expect(
        screen.queryByText(m.execution_highlight({ number: 2 })),
      ).toBeNull();
      expect(document.getElementById("detail-charts")).toHaveFocus();
      const elapsed = { startElapsedSeconds: 0, endElapsedSeconds: 110 };
      await waitFor(() => {
        expect(chartFactory.mock.calls.at(-1)?.[2].highlightedRange).toEqual(
          elapsed,
        );
        expect(mapHandle.update).toHaveBeenLastCalledWith(
          expect.objectContaining({
            selectedRange: elapsed,
            selectedLapOrdinal: undefined,
          }),
        );
      });
      expect(metricsApi.activitySegmentMetrics).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText(m.chart_clear_button()));
      await waitFor(() => {
        expect(
          chartFactory.mock.calls.at(-1)?.[2].highlightedRange,
        ).toBeUndefined();
        expect(mapHandle.update).toHaveBeenLastCalledWith(
          expect.objectContaining({ selectedRange: undefined }),
        );
      });
    } finally {
      read.mockRestore();
    }
  });

  it("reports an unavailable activity instead of guessing", async () => {
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue(null),
    };
    renderPage(api, "fit:missing:0");

    expect(
      await screen.findByText(m.activities_detail_unavailable()),
    ).toBeVisible();
  });

  it("switches among linked sources explicitly", async () => {
    const primarySource = {
      sourceSessionId: "fictional:0",
      sha256: "fictional",
      bytes: 30_000,
      parserVersion: "fitparser-0.11.0/normalizer-1",
      localDateSource: { kind: "fallback", timezone: "Europe/Madrid" },
    };
    const alternativeSource = {
      ...primarySource,
      sourceSessionId: "alternative:0",
      sha256: "alternative",
      sourceName: "alternative.fit",
    };
    const detail = {
      ...fictionalDetail,
      laps: [],
      source: primarySource,
      availableSources: [primarySource, alternativeSource],
    };
    const selectActivitySource = vi.fn().mockResolvedValue(3);
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue(detail),
      selectActivitySource,
    };
    renderPage(api);

    fireEvent.change(
      await screen.findByLabelText(m.activities_source_select_label()),
      {
        target: { value: "alternative:0" },
      },
    );

    await waitFor(() => {
      expect(selectActivitySource).toHaveBeenCalledWith({
        activityId: fictionalActivity.id,
        expectedRowRevision: 1,
        sourceSessionId: "alternative:0",
      });
    });
  });

  it("saves notes and whole-number CR-10 RPE with optimistic revision data", async () => {
    const detail = {
      ...fictionalDetail,
      laps: [],
      activity: { ...fictionalActivity, note: "Easy start", sessionRpe: 4 },
    };
    const updateAnnotations = vi.fn().mockResolvedValue({
      rowRevision: 2,
      datasetRevision: 2,
    });
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      activityDetail: vi.fn().mockResolvedValue(detail),
      updateAnnotations,
    };
    renderPage(api);

    fireEvent.change(await screen.findByLabelText(m.activities_notes_label()), {
      target: { value: "Felt smooth" },
    });
    fireEvent.change(screen.getByLabelText(m.finish_effort()), {
      target: { value: "6" },
    });
    fireEvent.click(screen.getByRole("button", { name: m.finish_save() }));

    await waitFor(() => {
      expect(updateAnnotations).toHaveBeenCalledWith({
        activityId: fictionalActivity.id,
        expectedRowRevision: 1,
        note: "Felt smooth",
        sessionRpe: 6,
      });
    });
  });
});
