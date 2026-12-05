import { afterEach, expect, it, vi } from "vitest";

import { localDateOffset } from "./date";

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
