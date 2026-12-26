import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { m } from "@/paraglide/messages.js";
import { PhoneRecorder } from "./PhoneRecorder";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const active = {
  state: "running",
  id: "draft",
  sport: "running",
  elapsedMs: 100000,
  activeMs: 90000,
  laps: 0,
  gps: true,
  accuracyM: 7,
  speedMps: 4,
};
const idle = { state: "idle" };

function mount() {
  const saved = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PhoneRecorder onSaved={saved} />
    </QueryClientProvider>,
  );
  return saved;
}
beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

it("requests location only after Start and saves a finished session exactly once", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce(idle)
    .mockResolvedValueOnce(active)
    .mockResolvedValueOnce({ ...active, state: "paused", gps: false })
    .mockResolvedValueOnce({ ...active, state: "ready", gps: false })
    .mockResolvedValueOnce({ ...idle, activityId: "saved" })
    .mockResolvedValue(idle);
  const saved = mount();
  fireEvent.click(screen.getByText(m.phone_title()));
  await screen.findByText(m.phone_run());
  expect(invoke).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenCalledWith("phone_recording", {
    request: { action: "status" },
  });
  fireEvent.click(screen.getByText(m.phone_run()));
  expect(await screen.findByText(m.phone_running())).toBeVisible();
  expect(screen.getByText("1:30")).toBeVisible();
  expect(screen.getByText(m.phone_live_pace({ pace: "4:10" }))).toBeVisible();
  fireEvent.click(screen.getByText(m.phone_pause()));
  await screen.findByText(m.phone_paused());
  expect(screen.queryByText(m.phone_lap())).toBeNull();
  fireEvent.click(screen.getByText(m.phone_finish()));
  await screen.findByText(m.phone_ready());
  fireEvent.click(screen.getByText(m.phone_save()));
  await waitFor(() => expect(saved).toHaveBeenCalledWith("saved"));
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(
        ([, a]) =>
          (a as { request: { action: string } }).request.action === "save",
      ),
  ).toHaveLength(1);
});

it("offers explicit interrupted recovery and requires confirmation to discard", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce({ ...active, state: "interrupted", gps: false })
    .mockResolvedValue(idle);
  mount();
  await screen.findByText(m.phone_interrupted());
  expect(screen.getByText(m.phone_resume())).toBeEnabled();
  expect(screen.queryByText(m.phone_save())).toBeNull();
  fireEvent.click(screen.getByText(m.phone_discard()));
  fireEvent.click(screen.getByText(m.phone_keep()));
  expect(invoke).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText(m.phone_discard()));
  fireEvent.click(screen.getByText(m.phone_confirm()));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("phone_recording", {
      request: { action: "discard", id: "draft" },
    }),
  );
});

it("shows GPS loss without substituting a cached pace and never retries a failed command", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce({ ...active, gps: false })
    .mockRejectedValueOnce("internal diagnostic")
    .mockResolvedValue({ ...active, gps: false });
  mount();
  await screen.findByText(m.phone_searching());
  expect(screen.queryByText(m.phone_live_pace({ pace: "4:10" }))).toBeNull();
  fireEvent.click(screen.getByText(m.phone_lap()));
  expect(await screen.findByRole("alert")).toHaveTextContent(m.phone_error());
  expect(screen.queryByText("internal diagnostic")).toBeNull();
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(
        ([, a]) =>
          (a as { request: { action: string } }).request.action === "lap",
      ),
  ).toHaveLength(1);
});
