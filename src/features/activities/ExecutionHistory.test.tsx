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
