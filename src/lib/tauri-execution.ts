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
  source: "lap" | "device" | "samples" | "edited";
  lapOrdinal: number | null;
  startSeconds: number;
  endSeconds: number;
  timerSeconds: number | null;
  distanceM: number | null;
  paceSecondsPerKm: number | null;
  heartRateBpm: number | null;
};

export type IntervalRange = [number, number];
export type Assessment = {
  delta: number | null;
  observedSeconds: number | null;
  inRangeSeconds: number | null;
};

export type Execution = {
  planId: string;
  version: string;
  revision: string;
  saved: boolean;
  phoneGps?: boolean;
  watchConflict?: boolean;
  assessments?: (Assessment | null)[];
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

export function previewWorkoutIntervals(
  activityId: string,
  expectedRevision: string,
  ranges: IntervalRange[],
) {
  return invoke<RecordedInterval[]>("preview_workout_intervals", {
    activityId,
    expectedRevision,
    ranges,
  });
}

export function saveWorkoutExecution(
  activityId: string,
  expectedRevision: string,
  matches: (number | null)[],
  ranges?: IntervalRange[],
) {
  return invoke<Execution>("save_workout_execution", {
    activityId,
    expectedRevision,
    matches,
    ...(ranges && { ranges }),
  });
}

export function rangesOf(intervals: RecordedInterval[]): IntervalRange[] {
  return intervals.map(({ startSeconds, endSeconds }) => [
    startSeconds,
    endSeconds,
  ]);
}
