import assert from "node:assert/strict";
import test from "node:test";
import { counters } from "./android-profile.ts";
await test("Android profiling exposes only aggregate values and leaves missing data unknown", () => {
  assert.deepEqual(
    counters(
      "private path\nTOTAL PSS:  6541 TOTAL RSS: 14573",
      "Total frames rendered: 35\nJanky frames: 0 (0%)\n95th percentile: 42ms",
    ),
    {
      totalPssKiB: 6541,
      totalRssKiB: 14573,
      renderedFrames: 35,
      jankyFrames: 0,
      p95FrameMs: 42,
      missedVsync: null,
    },
  );
  assert.ok(
    Object.values(counters("not running", "")).every((value) => value === null),
  );
});
