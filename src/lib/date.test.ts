import { afterEach, expect, it, vi } from "vitest";

import {
  formatLocalDate,
  formatLocalDateWithYear,
  localDateOffset,
} from "./date";

afterEach(() => vi.useRealTimers());

it("offsets local calendar days across month and year boundaries", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 1, 0, 30));

  expect(localDateOffset(0)).toBe("2026-01-01");
  expect(localDateOffset(-1)).toBe("2025-12-31");
  expect(localDateOffset(31)).toBe("2026-02-01");

  vi.setSystemTime(new Date(2026, 2, 28, 23, 30));
  expect(localDateOffset(1)).toBe("2026-03-29");
  expect(localDateOffset(2)).toBe("2026-03-30");
});

it("formats ISO calendar dates for people and passes other input through", () => {
  expect(formatLocalDate("2026-01-05")).toBe("5 Jan");
  expect(formatLocalDateWithYear("2026-01-05")).toBe("5 Jan 2026");
  expect(formatLocalDate("unscheduled")).toBe("unscheduled");
});
