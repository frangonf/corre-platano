import { beforeEach, describe, expect, it, vi } from "vitest";

import { m } from "@/paraglide/messages.js";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
  openDialog: vi.fn(),
  confirmDialog: vi.fn(),
  saveDialog: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: tauri.invoke,
  isTauri: tauri.isTauri,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: tauri.openDialog,
  confirm: tauri.confirmDialog,
  save: tauri.saveDialog,
}));

import {
  checkPortableSnapshot,
  createPortableSnapshot,
  exportLibrary,
  listActivities,
  restorePortableSnapshot,
  selectAndStartFitImport,
  updateActivityAnnotations,
} from "./tauri-library";
import { tauriMetrics } from "./tauri-metrics";

describe("typed Tauri library boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("TAURI_ENV_PLATFORM", "android");
    tauri.openDialog.mockResolvedValue([
      "content://provider/first.fit",
      "content://provider/second.fit",
    ]);
    tauri.invoke.mockResolvedValue({
      id: 7,
      status: "queued",
      totalFiles: 2,
      completedFiles: 0,
      items: [],
    });
  });

  it("starts one native batch for FIT, GPX and TCX files", async () => {
    await expect(selectAndStartFitImport()).resolves.toMatchObject({ id: 7 });

    expect(tauri.openDialog).toHaveBeenCalledWith({
      directory: false,
      multiple: true,
      pickerMode: "document",
      filters: [
        {
          name: m.common_picker_fit_activities(),
          extensions: [
            "image/fits",
            "application/octet-stream",
            "application/gpx+xml",
            "application/vnd.garmin.tcx+xml",
            "application/xml",
            "text/xml",
          ],
        },
      ],
    });
    expect(tauri.invoke).toHaveBeenCalledWith("start_fit_import", {
      paths: ["content://provider/first.fit", "content://provider/second.fit"],
    });
  });

  it("uses typed local IPC for activity reads and optimistic annotation writes", async () => {
    tauri.invoke
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce({ rowRevision: 2, datasetRevision: 3 });

    await listActivities();
    await updateActivityAnnotations({
      activityId: "activity-1",
      expectedRowRevision: 1,
      note: "Steady",
      sessionRpe: 5,
    });

    expect(tauri.invoke).toHaveBeenNthCalledWith(1, "list_activities");
    expect(tauri.invoke).toHaveBeenNthCalledWith(
      2,
      "update_activity_annotations",
      {
        activityId: "activity-1",
        expectedRowRevision: 1,
        note: "Steady",
        sessionRpe: 5,
      },
    );
  });

  it("uses typed native calls for chart data and selected-segment analysis", async () => {
    await tauriMetrics.activityChartData("activity-1", 2_400);
    await tauriMetrics.activitySegmentMetrics("activity-1", {
      startElapsedSeconds: 100,
      endElapsedSeconds: 1_400,
    });

    expect(tauri.invoke).toHaveBeenNthCalledWith(1, "activity_chart_data", {
      activityId: "activity-1",
      maxPoints: 2_400,
    });
    expect(tauri.invoke).toHaveBeenNthCalledWith(
      2,
      "activity_segment_metrics",
      {
        activityId: "activity-1",
        startElapsedSeconds: 100,
        endElapsedSeconds: 1_400,
      },
    );
  });

  it("never falls back to plaintext and requires restore confirmation for encrypted archives", async () => {
    tauri.saveDialog.mockResolvedValueOnce("private");
    tauri.openDialog.mockResolvedValue("private");
    tauri.confirmDialog
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const passphrase = "for testing only";
    await createPortableSnapshot(passphrase);
    expect(await restorePortableSnapshot(passphrase)).toBe(false);
    expect(await restorePortableSnapshot(passphrase)).toBe(true);
    expect(tauri.invoke.mock.calls).toEqual([
      ["create_encrypted_snapshot", { destination: "private", passphrase }],
      ["restore_encrypted_snapshot", { source: "private", passphrase }],
    ]);
  });
  it("checks an archive without asking to replace or restoring", async () => {
    tauri.openDialog.mockResolvedValueOnce("archive");
    tauri.invoke.mockResolvedValueOnce(7);
    expect(await checkPortableSnapshot()).toBe(7);
    expect(tauri.invoke.mock.calls).toEqual([
      ["check_library_snapshot", { source: "archive", passphrase: null }],
    ]);
    expect(tauri.confirmDialog).not.toHaveBeenCalled();
  });
  it("only exports after a destination is chosen", async () => {
    tauri.saveDialog
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("content://provider/export.zip");
    expect(await exportLibrary()).toBe(false);
    expect(tauri.invoke).not.toHaveBeenCalled();
    expect(await exportLibrary()).toBe(true);
    expect(tauri.invoke).toHaveBeenCalledWith("export_library", {
      destination: "content://provider/export.zip",
      includeRecovery: false,
    });
    tauri.saveDialog.mockResolvedValueOnce("content://provider/health.zip");
    await exportLibrary(true);
    expect(tauri.invoke).toHaveBeenLastCalledWith("export_library", {
      destination: "content://provider/health.zip",
      includeRecovery: true,
    });
  });
  it("keeps the existing library when replacement is declined", async () => {
    tauri.openDialog.mockResolvedValueOnce(
      "content://provider/restore.correplatano-backup",
    );
    tauri.confirmDialog.mockResolvedValueOnce(false);
    expect(await restorePortableSnapshot()).toBe(false);
    expect(tauri.confirmDialog).toHaveBeenCalledWith(
      m.settings_workspace_confirm_restore(),
      expect.objectContaining({ kind: "warning" }),
    );
    expect(tauri.invoke).not.toHaveBeenCalled();
  });

  it("chooses portable snapshot destinations through the native document picker", async () => {
    tauri.saveDialog.mockResolvedValueOnce(
      "content://provider/library.correplatano-backup",
    );
    tauri.openDialog.mockResolvedValueOnce(
      "content://provider/restore.correplatano-backup",
    );
    tauri.invoke.mockResolvedValue(undefined);

    tauri.confirmDialog.mockResolvedValueOnce(true);
    await createPortableSnapshot();
    expect(tauri.saveDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: [
          {
            name: m.common_picker_backup(),
            extensions: ["application/octet-stream"],
          },
        ],
      }),
    );
    await restorePortableSnapshot();

    expect(tauri.invoke).toHaveBeenNthCalledWith(1, "create_library_snapshot", {
      destination: "content://provider/library.correplatano-backup",
    });
    expect(tauri.invoke).toHaveBeenNthCalledWith(
      2,
      "restore_library_snapshot",
      {
        source: "content://provider/restore.correplatano-backup",
      },
    );
  });
});
