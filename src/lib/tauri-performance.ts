import { invoke } from "@tauri-apps/api/core";

export type ObservedEffort = {
  activityId: string;
  localDate: string;
  startSeconds: number;
  endSeconds: number;
  metres: number;
  paceSecondsPerKm: number;
  assumedTimer: boolean;
};

export type Trial = {
  activityId: string;
  sourceId: string;
  localDate: string;
  metres: number;
  seconds: number;
  assumedTimer: boolean;
};

export type Performance = {
  method: string;
  start: string;
  end: string;
  available: number;
  checked: number;
  contributing: number;
  points: { seconds: number; runs: number; efforts: ObservedEffort[] }[];
  trials: Trial[];
};

export function runningPerformance() {
  return invoke<Performance>("running_performance");
}
