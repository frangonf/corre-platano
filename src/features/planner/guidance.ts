import type { WorkoutBlock, WorkoutStep } from "@/lib/planner";

export function expandWorkout(blocks: WorkoutBlock[]) {
  return blocks.flatMap((b) =>
    Array.from({ length: b.repeatCount ?? 1 }, () => b.steps).flat(),
  );
}
export type Clock = { last: number | null; elapsed: number; laps: number[] };
export const initial: Clock = { last: null, elapsed: 0, laps: [] };
export function advance(
  steps: WorkoutStep[],
  state: Clock,
  now: number,
  action: "start" | "pause" | "tick" | "lap",
): Clock {
  if (state.laps.length >= steps.length) return state;
  if (state.last == null)
    return action === "start" ? { ...state, last: now } : state;
  let elapsed = state.elapsed + Math.max(0, now - state.last) / 1000;
  const laps = [...state.laps];
  let step = steps[laps.length];
  // Preserve overshoot across delayed timer ticks. Distance steps always wait for an explicit lap.
  while (step?.targetKind === "duration" && elapsed >= step.targetValue) {
    elapsed -= step.targetValue;
    laps.push(step.targetValue);
    step = steps[laps.length];
  }
  if (
    action === "lap" &&
    step?.targetKind === "distance" &&
    laps.length === state.laps.length
  ) {
    laps.push(elapsed);
    elapsed = 0;
  }
  const done = laps.length === steps.length;
  return {
    last: action === "pause" || done ? null : now,
    elapsed: done ? 0 : elapsed,
    laps,
  };
}
