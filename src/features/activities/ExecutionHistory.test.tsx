import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { formatLocalDateWithYear } from "@/lib/date";
import { m } from "@/paraglide/messages.js";
import { ExecutionHistory } from "./ExecutionHistory";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
    to,
  }: {
    children: React.ReactNode;
    params: { activityId: string };
    to: string;
  }) => <a href={to.replace("$activityId", params.activityId)}>{children}</a>,
}));

const current = {
  activityId: "run",
  localDate: "2026-03-19",
  matchedWork: 3,
  totalWork: 3,
  paceSecondsPerKm: 250,
  firstPace: 241,
  lastPace: 255,
};

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

function openHistory() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = (revision: string) => (
    <QueryClientProvider client={client}>
      <ExecutionHistory activityId="run" revision={revision} />
    </QueryClientProvider>
  );
  const { rerender } = render(view("first"));
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(m.execution_history()));
  return () => rerender(view("second"));
}

it("shows only reported work paces and links earlier sessions in recording order", async () => {
  vi.mocked(invoke).mockResolvedValue({
    current,
    earlier: [
      {
        ...current,
        activityId: "partial",
        phoneGps: true,
        localDate: "2026-03-12",
        matchedWork: 2,
        paceSecondsPerKm: null,
        firstPace: null,
        lastPace: 256,
      },
      { ...current, activityId: "oldest", localDate: "2026-03-05" },
    ],
  });
  openHistory();
  const links = await screen.findAllByRole("link");
  expect(invoke).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenCalledWith("workout_execution_history", {
    activityId: "run",
    expectedRevision: "first",
  });
  expect(links[0]).toHaveTextContent(formatLocalDateWithYear("2026-03-12"));
  expect(links[0]).toHaveAttribute("href", "/activities/partial");
  expect(links[1]).toHaveAttribute("href", "/activities/oldest");
  const [now, earlier] = screen.getAllByRole("listitem");
  expect(now).toHaveTextContent(
    m.execution_history_current({
      date: formatLocalDateWithYear(current.localDate),
    }),
  );
  expect(now).toHaveTextContent("4:10/km");
  expect(now).toHaveTextContent("4:01/km");
  expect(now).toHaveTextContent("4:15/km");
  expect(earlier).toHaveTextContent(
    m.execution_history_matches({ count: 2, total: 3 }),
  );
  expect(
    within(earlier!).getAllByText(m.chart_point_pace_unavailable()),
  ).toHaveLength(2);
  expect(earlier).toHaveTextContent("4:16/km");
  expect(earlier).toHaveTextContent(m.activities_phone_estimate());
  expect(now).not.toHaveTextContent(m.activities_phone_estimate());
  expect(screen.getByText(m.activities_phone_comparison())).toBeVisible();
  expect(earlier).not.toHaveTextContent("4:10/km");
});

it("distinguishes an unavailable review from an empty history and rereads on a new revision", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ current, earlier: [] });
  const revise = openHistory();
  expect(
    await screen.findByText(m.execution_history_unavailable()),
  ).toBeVisible();
  revise();
  expect(await screen.findByText(m.execution_history_empty())).toBeVisible();
  expect(screen.getByText("4:10/km")).toBeVisible();
  expect(screen.queryByRole("link")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("retries a failed history read without exposing the command error", async () => {
  vi.mocked(invoke)
    .mockRejectedValueOnce(new Error("private diagnostic"))
    .mockResolvedValueOnce({ current, earlier: [] });
  openHistory();
  const error = await screen.findByRole("alert");
  expect(error).toHaveTextContent(m.execution_history_error());
  expect(error).not.toHaveTextContent("private diagnostic");
  fireEvent.click(screen.getByText(m.common_retry()));
  expect(await screen.findByText(m.execution_history_empty())).toBeVisible();
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("shows only the paired repetitions, keeps zero effort and separates different recovery plans", async () => {
  const now = { pace: 258, seconds: 206.4, metres: 800, hr: 155 };
  const past = { pace: 263, seconds: 210.4, metres: 800, hr: null };
  const comparison = {
    pairs: [
      { number: 2, current: now, earlier: past },
      { number: 3, current: now, earlier: past },
    ],
    currentPace: 258,
    earlierPace: 263,
    paceDelta: -5,
    activeRecovery: {
      count: 1,
      currentMean: 90,
      earlierMean: 60,
      meanDelta: 30,
    },
    elapsedRecovery: {
      count: 1,
      currentMean: 95,
      earlierMean: 60,
      meanDelta: 35,
    },
    currentHr: 2,
    earlierHr: 0,
    differentSources: true,
  };
  vi.mocked(invoke).mockResolvedValue({
    current: { ...current, sessionRpe: 0 },
    earlier: [
      {
        ...current,
        activityId: "older",
        localDate: "2026-03-11",
        matchedWork: 2,
        paceSecondsPerKm: null,
        comparison,
      },
    ],
    similar: [
      {
        ...current,
        activityId: "variant",
        localDate: "2026-02-20",
        comparison: { ...comparison, pairs: [] },
      },
    ],
    spread: null,
  });
  openHistory();
  expect(await screen.findByText(m.ux_rpe({ value: 0 }))).toBeVisible();
  expect(
    screen.getByText(m.execution_pairs({ count: 2, total: 3 })),
  ).toBeVisible();
  expect(screen.getByText(m.execution_sources_differ())).toBeVisible();
  expect(screen.getByText(m.execution_similar())).toBeVisible();
  expect(screen.getByText(m.execution_pairs_empty())).toBeVisible();
  expect(screen.getByText(/4:18\/km/)).toHaveTextContent("4:23/km");
  expect(screen.getByText(/1:30/)).toHaveTextContent("+30.0 s");
  expect(screen.getByText(/1:35/)).toHaveTextContent("+35.0 s");
  expect(
    screen.getByText(
      m.execution_hr_count({ current: 2, earlier: 0, total: 2 }),
    ),
  ).toBeVisible();
  fireEvent.click(screen.getByText(m.execution_pair_rows()));
  const table = await screen.findByRole("table");
  expect(
    within(table)
      .getAllByRole("rowheader")
      .map((r) => r.textContent),
  ).toEqual(["2", "3"]);
  expect(
    within(table).getAllByText(m.chart_point_heart_rate_unavailable()),
  ).toHaveLength(2);
});
