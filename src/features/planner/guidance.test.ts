import { it, expect } from "vitest";
import { advance, expandWorkout, initial } from "./guidance";
import type { WorkoutStep } from "@/lib/planner";
const work: WorkoutStep = {
  id: "a",
  role: "work",
  targetKind: "duration",
  targetValue: 10,
};
const rest: WorkoutStep = {
  id: "b",
  role: "recovery",
  targetKind: "distance",
  targetValue: 100,
};
const steps = expandWorkout([
  { id: "ab", steps: [work, rest], repeatCount: 2 },
]);
it("carries overshoot but never advances distance on a timer or counts pauses", () => {
  expect(steps).toHaveLength(4);
  const started = advance(steps, initial, 100, "start");
  const pause = advance(steps, started, 13100, "pause");
  expect(pause).toEqual({ elapsed: 3, last: null, laps: [10] });
  const resume = advance(steps, pause, 100000, "start");
  expect(advance(steps, resume, 110000, "lap").laps).toEqual([10, 13]);
});
it("handles delayed timer ticks and ignores stale clicks after completion", () => {
  const sequence = [work, work];
  const started = advance(sequence, initial, 0, "start");
  const done = advance(sequence, started, 21450, "tick");
  expect(done).toEqual({ elapsed: 0, last: null, laps: [10, 10] });
  expect(advance(sequence, done, 22200, "lap")).toBe(done);
  expect(advance(sequence, done, 22200, "start")).toBe(done);
});

it("finishes exactly on target and ignores a late tick while paused", () => {
  const started = advance([work], initial, 0, "start");
  const paused = advance([work], started, 5000, "pause");
  expect(advance([work], paused, 6000, "tick")).toEqual(paused);
  expect(advance([work], started, 10000, "tick").laps).toEqual([10]);
  expect(advance([work], started, 10000, "lap")).toEqual({
    elapsed: 0,
    last: null,
    laps: [10],
  });
});

it("does not apply the same tap to a newly reached distance step", () => {
  const pair = expandWorkout([{ id: "once", steps: [work, rest] }]);
  expect(pair).toEqual([work, rest]);
  const start = advance(pair, initial, 100, "start");
  const early = advance(pair, start, 1100, "lap");
  expect(early.laps).toEqual([]);
  const distance = advance(pair, early, 10100, "lap");
  expect(distance).toEqual({ elapsed: 0, last: 10100, laps: [10] });
  expect(advance(pair, distance, 20100, "tick").laps).toEqual([10]);
  expect(advance(pair, distance, 20100, "lap")).toEqual({
    elapsed: 0,
    last: null,
    laps: [10, 10],
  });
});
