import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Performance } from "@/lib/tauri-performance";
import { m } from "@/paraglide/messages.js";
import { RunningPerformance } from "./RunningPerformance";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    params,
    search,
    children,
  }: {
    params: { activityId: string };
    search: { segmentStart: number; segmentEnd: number };
    children: React.ReactNode;
  }) => (
    <a
      href={
        "/activities/" +
        params.activityId +
        "?start=" +
        search.segmentStart +
        "&end=" +
        search.segmentEnd
      }
    >
      {children}
    </a>
  ),
}));

it("opens only on demand and links elapsed window bounds to the source recording", async () => {
  const report: Performance = {
    method: "recorded-running-windows/v1",
    start: "2024-04-02",
    end: "2024-06-30",
    available: 72,
    checked: 64,
    contributing: 1,
    trials: [],
    points: [
      {
        seconds: 60,
        runs: 1,
        efforts: [
          {
            activityId: "run",
            localDate: "2024-06-20",
            startSeconds: 3,
            endSeconds: 63,
            metres: 234,
            paceSecondsPerKm: 256.41,
            assumedTimer: true,
          },
        ],
      },
      { seconds: 600, runs: 0, efforts: [] },
    ],
  };
  invoke.mockResolvedValueOnce(report);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RunningPerformance day="2024-07-01" />
    </QueryClientProvider>,
  );
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(m.curve_title()));
  const link = await screen.findByRole("link");
  // A device can be a day ahead of the library while travelling.
  expect(invoke).toHaveBeenCalledWith("running_performance");
  expect(link).toHaveAttribute("href", "/activities/run?start=3&end=63");
  expect(link).toHaveTextContent(m.curve_assumed());
  expect(link).toHaveTextContent("234 m");
  expect(screen.getByText(m.curve_missing())).toBeVisible();
  expect(
    screen.getByText(m.curve_coverage({ checked: 64, total: 72, eligible: 1 })),
  ).toBeVisible();
});
