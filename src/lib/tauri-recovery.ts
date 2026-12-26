import { invoke } from "@tauri-apps/api/core";

export type WindowName =
  "morningLying" | "morningSeated" | "morningStanding" | "overnight";

export type Protocol = {
  source: string;
  window: WindowName;
  minutes: number;
};

export type Measurement = {
  value: number;
  protocol: Protocol;
  quality: "unchecked" | "accepted" | "flagged";
};

export type RecoveryEntry = {
  restDay: boolean | null;
  fatigue: number | null;
  soreness: number | null;
  stress: number | null;
  sleepQuality: number | null;
  sleepMinutes: number | null;
  restingHrBpm: Measurement | null;
  rmssdMs: Measurement | null;
};

export type RecoverySeries = {
  metric: Exclude<keyof RecoveryEntry, "restDay">;
  reference: Protocol | null;
  points: ({ value: number; excluded: "protocol" | "quality" | null } | null)[];
  count: number;
  baseline: { minimum: number; median: number; maximum: number } | null;
};

export type RecoveryReview = {
  today: string;
  localDate: string;
  revision: string | null;
  entry: RecoveryEntry | null;
  days: {
    localDate: string;
    recorded: boolean;
    restDay: boolean | null;
  }[];
  series: RecoverySeries[];
};

export function recoveryReview(localDate: string | null) {
  return invoke<RecoveryReview>("recovery_review", { localDate });
}

export function saveRecoveryEntry(day: RecoveryReview, entry: RecoveryEntry) {
  return invoke<RecoveryReview>("save_recovery_entry", {
    localDate: day.localDate,
    expectedRevision: day.revision,
    entry,
  });
}

export function deleteRecoveryEntry(day: RecoveryReview) {
  return invoke<RecoveryReview>("delete_recovery_entry", {
    localDate: day.localDate,
    expectedRevision: day.revision,
  });
}
