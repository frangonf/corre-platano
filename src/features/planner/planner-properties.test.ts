import { m } from "@/paraglide/messages.js";
import * as fc from "fast-check";
import { it, expect } from "vitest";
import { advance, initial } from "./guidance";
import { draftBlock } from "./training-block";

const options = { seed: 20260918, numRuns: 100 };

it("keeps local dates, sport and duration across month and year boundaries", async () => {
  await fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 365 * 10 }),
      fc.constantFrom("running", "walking"),
      fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 10 }),
      fc.array(fc.integer({ min: 1, max: 1440 }), {
        minLength: 1,
        maxLength: 8,
      }),
      (offset, sport, days, minutes) => {
        // UTC day arithmetic is independent of the planner's Temporal implementation.
        const date = (delta: number) =>
          new Date(Date.UTC(2024, 0, 1 + offset + delta))
            .toISOString()
            .slice(0, 10);
        const expected = minutes.flatMap((m, w) =>
          [...new Set(days)].map((day) => [date(7 * w + day), sport, m * 60]),
        );
        const build = () =>
          draftBlock(date(0), "Session", sport, days, minutes);
        if (expected.length > 31) {
          expect(build).toThrow();
          return;
        }
        expect(
          build().map((p) => [
            p.localDate,
            p.sport,
            p.blocks[0]?.steps[0]?.targetValue,
          ]),
        ).toEqual(expected);
      },
    ),
    options,
  );
});

it("advances timed intervals identically for delayed and frequent ticks", async () => {
  await fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 1, max: 90 }), {
        minLength: 1,
        maxLength: 12,
      }),
      fc.array(fc.integer({ min: 0, max: 60 }), {
        minLength: 1,
        maxLength: 12,
      }),
      (durations, gaps) => {
        const steps = durations.map((targetValue, i) => ({
          id: String(i),
          role: "work" as const,
          targetKind: "duration" as const,
          targetValue,
        }));
        let now = 0;
        const start = advance(steps, initial, now, "start");
        let clock = start;
        for (const gap of gaps) {
          now += 1000 * gap;
          clock = advance(steps, clock, now, "tick");
        }
        expect(clock).toEqual(advance(steps, start, now, "tick"));
        expect(clock.laps).toEqual(durations.slice(0, clock.laps.length));
        expect(clock.laps.reduce((sum, lap) => sum + lap, clock.elapsed)).toBe(
          Math.min(
            now / 1000,
            durations.reduce((sum, duration) => sum + duration, 0),
          ),
        );
      },
    ),
    options,
  );
});

it("validates day, time and event bounds before offering even a single session", () => {
  const block = (
    day = 0,
    minutes = [1],
    date = "2026-03-08",
    km = 1000,
    title = " Event ",
  ) => draftBlock("2026-03-01", title, "walking", [day], minutes, { date, km });

  expect(block(6, [1440])).toMatchObject([
    {
      localDate: "2026-03-07",
      title: "Event",
      blocks: [
        {
          steps: [{ role: "work", targetKind: "duration", targetValue: 86400 }],
        },
      ],
    },
    {
      localDate: "2026-03-08",
      title: m.rd_event_title({ name: "Event" }),
      sport: "walking",
      blocks: [
        {
          steps: [
            { role: "work", targetKind: "distance", targetValue: 1000000 },
          ],
        },
      ],
    },
  ]);
  expect(block(0, [1], "2026-03-01")).toHaveLength(1);
  expect(() =>
    draftBlock("2026-03-01", "Event", "walking", [], [1], {
      date: "2026-03-01",
      km: 5,
    }),
  ).toThrow();
  expect(() =>
    draftBlock("2026-03-01", "Run", "running", [0, 7], [30]),
  ).toThrow();
  expect(() => block(0, [30, 0])).toThrow();
  for (const day of [-1, 0.5, 7]) expect(() => block(day)).toThrow();
  for (const minutes of [[], [0], [1.5], [1441], Array<number>(9).fill(10)]) {
    expect(() => block(0, minutes, "2026-03-01")).toThrow();
  }
  for (const date of ["2026-02-28", "2026-03-09"])
    expect(() => block(0, [1], date)).toThrow();
  for (const km of [0, -1, NaN, 1001])
    expect(() => block(0, [1], "2026-03-01", km)).toThrow();
  expect(() => block(0, [1], "2026-03-01", 5, "   ")).toThrow();
});
