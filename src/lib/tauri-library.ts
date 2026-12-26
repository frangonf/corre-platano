import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  confirm as confirmDialog,
  open as openDialog,
  save as saveDialog,
} from "@tauri-apps/plugin-dialog";

import { m } from "@/paraglide/messages.js";

import type {
  ActivityDetail,
  ActivityLibraryApi,
  ActivityListItem,
  DuplicateCandidate,
  DuplicateResolution,
  ImportJob,
} from "./activity-library";

export type { ImportJob } from "./activity-library";

export function startFitImportPaths(paths: string[]): Promise<ImportJob> {
  return invoke<ImportJob>("start_fit_import", { paths });
}

export async function watchOpenedFitImports(
  onJob: (job: ImportJob) => void,
  onDatasetChanged: () => void = () => undefined,
): Promise<() => void> {
  if (!isTauri()) {
    return () => undefined;
  }
  const drain = async () => {
    const paths = await invoke<string[]>("take_opened_fit_urls");
    if (paths.length > 0) {
      onJob(await startFitImportPaths(paths));
    }
  };
  const [unlistenOpened, unlistenChanged] = await Promise.all([
    listen("fit-opened", () => {
      void drain();
    }),
    listen("library-dataset-changed", onDatasetChanged),
  ]);
  await drain();
  return () => {
    unlistenOpened();
    unlistenChanged();
  };
}

export async function selectAndStartFitImport(): Promise<ImportJob | null> {
  if (!isTauri()) {
    throw new Error(m.activities_import_installed());
  }
  const selected = await openDialog({
    directory: false,
    multiple: true,
    pickerMode: "document",
    filters: [
      {
        name: m.common_picker_fit_activities(),
        extensions:
          import.meta.env.TAURI_ENV_PLATFORM === "android"
            ? [
                "image/fits",
                "application/octet-stream",
                "application/gpx+xml",
                "application/vnd.garmin.tcx+xml",
                "application/xml",
                "text/xml",
              ]
            : ["fit", "gpx", "tcx"],
      },
    ],
  });
  if (selected === null) {
    return null;
  }
  const paths = Array.isArray(selected) ? selected : [selected];
  return startFitImportPaths(paths);
}

export function listActivities(): Promise<ActivityListItem[]> {
  return invoke<ActivityListItem[]>("list_activities");
}

export function activityDetail(
  activityId: string,
): Promise<ActivityDetail | null> {
  return invoke<ActivityDetail | null>("activity_detail", { activityId });
}

export function getImportJob(jobId: number): Promise<ImportJob | null> {
  return invoke<ImportJob | null>("get_import_job", { jobId });
}

export function cancelImportJob(jobId: number): Promise<ImportJob> {
  return invoke<ImportJob>("cancel_import_job", { jobId });
}

export function listDuplicateCandidates(): Promise<DuplicateCandidate[]> {
  return invoke<DuplicateCandidate[]>("list_duplicate_candidates");
}

export function resolveDuplicate(
  candidateId: number,
  resolution: DuplicateResolution,
): Promise<number> {
  return invoke<number>("resolve_duplicate", { candidateId, resolution });
}

export function selectActivitySource(input: {
  activityId: string;
  expectedRowRevision: number;
  sourceSessionId: string;
}): Promise<number> {
  return invoke<number>("select_activity_source", input);
}

export function updateActivityAnnotations(input: {
  activityId: string;
  expectedRowRevision: number;
  note?: string | undefined;
  sessionRpe?: number | undefined;
}): Promise<{ rowRevision: number; datasetRevision: number }> {
  return invoke("update_activity_annotations", input);
}

export async function exportLibrary(includeRecovery = false): Promise<boolean> {
  const destination = await saveDialog({
    defaultPath: "CorrePlatano-export.zip",
    filters: [{ name: m.common_picker_export(), extensions: ["zip"] }],
  });
  if (destination === null) return false;
  await invoke("export_library", { destination, includeRecovery });
  return true;
}

export async function createPortableSnapshot(
  passphrase?: string,
): Promise<boolean> {
  const destination = await saveDialog({
    defaultPath:
      passphrase === undefined
        ? "CorrePlatano.correplatano-backup"
        : "CorrePlatano-private.correplatano-backup",
    filters: [
      {
        name: m.common_picker_backup(),
        extensions:
          import.meta.env.TAURI_ENV_PLATFORM === "android"
            ? ["application/octet-stream"]
            : ["correplatano-backup"],
      },
    ],
  });
  if (destination === null) {
    return false;
  }
  if (passphrase === undefined)
    await invoke("create_library_snapshot", { destination });
  else await invoke("create_encrypted_snapshot", { destination, passphrase });
  return true;
}

async function pickSnapshot() {
  const source = await openDialog({
    directory: false,
    multiple: false,
    pickerMode: "document",
    filters: [
      {
        name: m.common_picker_backup(),
        extensions:
          import.meta.env.TAURI_ENV_PLATFORM === "android"
            ? ["application/zip", "application/octet-stream"]
            : ["correplatano-backup"],
      },
    ],
  });
  return Array.isArray(source) ? null : source;
}

export async function checkPortableSnapshot(passphrase?: string) {
  const source = await pickSnapshot();
  if (!source) return null;
  return invoke<number>("check_library_snapshot", {
    source,
    passphrase: passphrase ?? null,
  });
}

export async function restorePortableSnapshot(
  passphrase?: string,
): Promise<boolean> {
  const source = await pickSnapshot();
  if (!source) return false;
  const replace = await confirmDialog(m.settings_workspace_confirm_restore(), {
    title: m.settings_workspace_restore_button(),
    kind: "warning",
    okLabel: m.settings_workspace_replace(),
    cancelLabel: m.settings_workspace_keep(),
  });
  if (!replace) return false;
  if (passphrase === undefined)
    await invoke("restore_library_snapshot", { source });
  else await invoke("restore_encrypted_snapshot", { source, passphrase });
  return true;
}

export const tauriActivityLibrary: ActivityLibraryApi = {
  listActivities,
  activityDetail,
  startImport: selectAndStartFitImport,
  getImportJob,
  cancelImportJob,
  listDuplicateCandidates,
  resolveDuplicate,
  selectActivitySource,
  updateAnnotations: updateActivityAnnotations,
};
