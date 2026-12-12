import { expect, it } from "vitest";
import { draftBlock } from "./training-block";
it("repeats local days across a year, ends at the event and keeps explicit targets", () => {
  const p = draftBlock("2026-12-28", "Winter", "running", [0, 2], [30, 40], {
    date: "2027-01-06",
    km: 5,
  });
  expect(p.map((d) => d.localDate)).toEqual([
    "2026-12-28",
    "2026-12-30",
    "2027-01-04",
    "2027-01-06",
  ]);
  expect(p[2]?.blocks[0]?.steps[0]?.targetValue).toBe(2400);
  expect(p[3]?.blocks[0]?.steps[0]?.targetValue).toBe(5000);
});
it("rejects empty or oversized calendar batches before writes", () => {
  expect(() => draftBlock("2026-12-28", "A", "walking", [], [20])).toThrow();
  expect(() =>
    draftBlock(
      "2026-12-28",
      "A",
      "walking",
      [0, 1, 2, 3],
      [20, 20, 20, 20, 20, 20, 20, 20],
    ),
  ).toThrow();
});
