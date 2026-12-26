import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { expect, vi, it } from "vitest";
import { updateActivityAnnotations } from "@/lib/tauri-library";
import { tauriMaps } from "@/lib/tauri-maps";
import { m } from "@/paraglide/messages.js";
import { NoteReview } from "./Nearby";
import { SettingsPage } from "./SettingsPage";

vi.mock("@/lib/tauri-library", () => ({ updateActivityAnnotations: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class {},
  isTauri: () => true,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: () => null,
  useSearch: () => ({ section: "data" }),
  useRouteContext: () => ({ queryClient: useQueryClient() }),
}));

const item = {
  activityId: "id",
  revision: 9,
  day: "2026-03-10",
  sport: "running",
  local: { note: "mine", rpe: 4 },
  proposed: { note: "incoming", rpe: 4 },
};

it("blocks restore during sync and clears old note reviews only after restore succeeds", async () => {
  const restoreSnapshot = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  vi.mocked(invoke).mockResolvedValueOnce({
    annotations: true,
    sent: 0,
    received: 0,
    more: false,
    reviews: [item],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsPage
        createSnapshot={vi.fn()}
        restoreSnapshot={restoreSnapshot}
        mapsApi={tauriMaps}
        pickMapPack={vi.fn()}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText(m.rd_near()));
  fireEvent.change(screen.getByLabelText(m.rd_local_ip()), {
    target: { value: "127.0.0.1" },
  });
  fireEvent.click(screen.getByLabelText(m.v_share()));
  fireEvent.click(screen.getByText(m.rd_offer()));
  const restore = screen.getByText(m.settings_workspace_restore_button());
  expect(restore).toBeDisabled();
  expect(screen.getByText(m.rd_decrypt())).toBeDisabled();
  expect(screen.getByText(m.rd_stop())).toBeEnabled();
  expect(await screen.findByText("incoming")).toBeVisible();
  expect(restore).toBeEnabled();
  fireEvent.click(restore);
  expect(
    await screen.findByText(m.settings_workspace_cancelled()),
  ).toBeVisible();
  expect(screen.getByText(m.v_accept())).toBeEnabled();
  fireEvent.click(restore);
  expect(
    await screen.findByText(m.settings_workspace_restored()),
  ).toBeVisible();
  expect(screen.queryByText("incoming")).toBeNull();
  expect(screen.queryByText(m.v_accept())).toBeNull();
});

it("requires a decision and prevents stale retries", async () => {
  const dismiss = vi.fn();
  vi.mocked(updateActivityAnnotations).mockRejectedValue(new Error("conflict"));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NoteReview
        items={[item]}
        disabled={false}
        setBusy={vi.fn()}
        dismiss={dismiss}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByText("mine")).toBeVisible();
  expect(updateActivityAnnotations).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(m.v_accept()));
  await waitFor(() => expect(screen.getByRole("alert")).toBeVisible());
  expect(updateActivityAnnotations).toHaveBeenCalledWith({
    activityId: "id",
    expectedRowRevision: 9,
    note: "incoming",
    sessionRpe: 4,
  });
  expect(screen.getByText(m.v_accept())).toBeDisabled();
  expect(dismiss).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(m.v_keep()));
  expect(dismiss).toHaveBeenCalledWith("id");
});
