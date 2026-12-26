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

export type CriticalSpeedSelection = {
  protocol: string;
  maximalAndComparable: boolean;
  sources: string[];
  holdout: string | null;
};

export type CriticalSpeedEstimate = {
  method: string;
  protocol: string;
  csMps: number;
  dPrimeM: number;
  speedModelCsMps: number | null;
  residualDf: number;
  diagnostics: {
    trial: Trial;
    residualM: number;
    withoutCsMps: number | null;
    withoutDPrimeM: number | null;
  }[];
  validation: {
    trial: Trial;
    predictedM: number;
    errorM: number;
    lastSpeedPredictionM: number;
    lastSpeedErrorM: number;
  } | null;
};

export function criticalSpeed(day: string, input: CriticalSpeedSelection) {
  return invoke<CriticalSpeedEstimate>("critical_speed", { day, input });
}
