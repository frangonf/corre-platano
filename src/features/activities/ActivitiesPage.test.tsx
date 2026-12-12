import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { m } from "@/paraglide/messages.js";

import { ActivitiesPage, type ActivityLibraryApi } from "./ActivitiesPage";

function renderPage(
  api: ActivityLibraryApi,
  props: Partial<Parameters<typeof ActivitiesPage>[0]> = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { networkMode: "always", retry: false },
      mutations: { networkMode: "always", retry: false },
    },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ActivitiesPage api={api} onSelectActivity={vi.fn()} {...props} />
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

describe("activity library list", () => {
  it("shows an actionable empty state", async () => {
    renderPage(emptyApi());

    expect(await screen.findByText(m.activities_empty_title())).toBeVisible();
    expect(screen.getByText(m.activities_empty_hint())).toBeVisible();
    expect(
      screen.getByRole("button", { name: m.activities_import_button() }),
    ).toBeEnabled();
  });

  it("requests the selected activity detail screen", async () => {
    const onSelectActivity = vi.fn();
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      listActivities: vi.fn().mockResolvedValue([fictionalActivity]),
    };
    renderPage(api, { onSelectActivity });

    expect(await screen.findByText("7.50 km")).toBeVisible();
    expect(screen.getByText("40:00")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: m.activities_view_button() }),
    );

    expect(onSelectActivity).toHaveBeenCalledWith("fit:fictional:0");
  });

  it("filters the list by sport through the caller-provided filter state", async () => {
    const onSportFilterChange = vi.fn();
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      listActivities: vi
        .fn()
        .mockResolvedValue([
          fictionalActivity,
          { ...fictionalActivity, id: "fit:walk:0", sport: "walking" },
        ]),
    };
    renderPage(api, { onSportFilterChange, sportFilter: "walking" });

    expect(await screen.findByText("walking")).toBeVisible();
    expect(screen.queryByText("running")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Running" }));

    expect(onSportFilterChange).toHaveBeenCalledWith("running");
  });

  it("finds a note locally and keeps comparison order across searches", async () => {
    const api = emptyApi();
    vi.mocked(api.listActivities).mockResolvedValue([
      fictionalActivity,
      { ...fictionalActivity, id: "two", note: "River path" },
    ]);
    const createSavedComparison = vi
      .fn()
      .mockResolvedValue({ name: "Test", activities: [], deltas: [] });
    renderPage(api, { tracking: { createSavedComparison } });
    fireEvent.click(await screen.findByText(m.ux_compare()));
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "RIVER" } });
    fireEvent.click(screen.getByText(m.ux_select()));
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.click(screen.getByText(m.ux_select()));
    fireEvent.change(
      screen.getByLabelText(m.tracking_comparison_name_label()),
      { target: { value: "Test" } },
    );
    fireEvent.click(screen.getByText(m.tracking_comparison_save_button()));
    await waitFor(() =>
      expect(createSavedComparison).toHaveBeenCalledWith({
        name: "Test",
        activityIds: ["two", fictionalActivity.id],
      }),
    );
    expect(await screen.findByText("Test")).toBeVisible();
  });

  it("reports per-file import failures without losing successful files", async () => {
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      startImport: vi.fn().mockResolvedValue({
        id: 9,
        status: "queued",
        totalFiles: 2,
        completedFiles: 0,
        items: [],
      }),
      getImportJob: vi.fn().mockResolvedValue({
        id: 9,
        status: "completedWithErrors",
        totalFiles: 2,
        completedFiles: 2,
        items: [
          { ordinal: 0, sourceName: "run.fit", status: "succeeded" },
          {
            ordinal: 1,
            sourceName: "broken.fit",
            status: "failed",
            errorMessage: "FIT checksum validation failed",
          },
        ],
      }),
    };
    renderPage(api);

    fireEvent.click(
      await screen.findByRole("button", { name: m.activities_import_button() }),
    );

    expect(
      await screen.findByText(
        m.activities_imported_count({ done: 1, total: 2 }),
      ),
    ).toBeVisible();
    expect(screen.getByText("broken.fit")).toBeVisible();
    expect(screen.getByText(m.activities_import_failed())).toBeVisible();
    expect(
      screen.getByText("FIT checksum validation failed"),
    ).not.toBeVisible();
    fireEvent.click(screen.getByText(m.common_technical_details()));
    expect(screen.getByText("FIT checksum validation failed")).toBeVisible();
  });

  it("keeps semantic duplicate resolution explicit", async () => {
    const resolveDuplicate = vi.fn().mockResolvedValue(3);
    const api: ActivityLibraryApi = {
      ...emptyApi(),
      listActivities: vi.fn().mockResolvedValue([
        fictionalActivity,
        {
          ...fictionalActivity,
          id: "fit:alternative:0",
          duplicateStatus: "needs_review",
        },
      ]),
      listDuplicateCandidates: vi.fn().mockResolvedValue([
        {
          id: 12,
          existingActivityId: fictionalActivity.id,
          candidateActivityId: "fit:alternative:0",
          status: "pending",
          evidence: { startDeltaSeconds: 0, distanceDeltaM: 0 },
        },
      ]),
      resolveDuplicate,
    };
    renderPage(api);

    expect(
      await screen.findByText(m.activities_duplicate_title()),
    ).toBeVisible();
    expect(screen.getByText(m.ux_existing())).toBeVisible();
    expect(screen.getByText(m.ux_incoming())).toBeVisible();
    expect(screen.getAllByText(m.ux_inspect())).toHaveLength(2);
    fireEvent.click(
      screen.getByRole("button", {
        name: m.activities_duplicate_keep_separate(),
      }),
    );

    await waitFor(() => {
      expect(resolveDuplicate).toHaveBeenCalledWith(12, "keepSeparate");
    });
  });
});
it("opens only newly imported clear workouts, even when a newer run is listed first", async () => {
  const onSelectActivity = vi.fn();
  renderPage(
    {
      ...emptyApi(),
      listActivities: vi
        .fn()
        .mockResolvedValue([
          fictionalActivity,
          { ...fictionalActivity, id: "older" },
          { ...fictionalActivity, id: "hold", duplicateStatus: "needs_review" },
        ]),
      getImportJob: vi.fn().mockResolvedValue({
        id: 9,
        status: "completed",
        totalFiles: 2,
        completedFiles: 2,
        items: [
          {
            ordinal: 0,
            sourceName: "again.fit",
            status: "exactDuplicate",
            activityIds: [fictionalActivity.id],
          },
          {
            ordinal: 1,
            sourceName: "older.fit",
            status: "imported",
            activityIds: ["older", "hold"],
          },
        ],
      }),
    },
    { importJobId: 9, onSelectActivity },
  );
  fireEvent.click(await screen.findByText(m.focus_review()));
  expect(onSelectActivity).toHaveBeenCalledWith("older");
});
