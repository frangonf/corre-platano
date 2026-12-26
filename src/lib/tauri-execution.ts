import { invoke } from "@tauri-apps/api/core";
import type { StepIntensityKind, WorkoutStep } from "./planner";

export type ExecutionStep = Omit<
  WorkoutStep,
  "intensityKind" | "intensityLow" | "intensityHigh"
> & {
  intensityKind?: StepIntensityKind | null;
  intensityLow?: number | null;
  intensityHigh?: number | null;
};

export type RecordedInterval = {
  source: "lap" | "device" | "samples";
  lapOrdinal: number | null;
  startSeconds: number;
  endSeconds: number;
  timerSeconds: number | null;
  distanceM: number | null;
  paceSecondsPerKm: number | null;
  heartRateBpm: number | null;
};

export type Execution = {
  planId: string;
  version: string;
  revision: string;
  saved: boolean;
  watchConflict?: boolean;
  snapshotAtLink: boolean;
  steps: ExecutionStep[];
  intervals: RecordedInterval[];
  assignments: {
    interval: number | null;
    confidence: "device" | "likely" | "uncertain" | "unmatched" | "confirmed";
  }[];
};

export function workoutExecution(activityId: string) {
  return invoke<Execution | null>("workout_execution", { activityId });
}

export function saveWorkoutExecution(
  activityId: string,
  expectedRevision: string,
  matches: (number | null)[],
) {
  return invoke<Execution>("save_workout_execution", {
    activityId,
    expectedRevision,
    matches,
  });
}
