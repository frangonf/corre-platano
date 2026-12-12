import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, vi, it } from "vitest";
import { updateActivityAnnotations } from "@/lib/tauri-library";
import { m } from "@/paraglide/messages.js";
import { NoteReview } from "./Nearby";
vi.mock("@/lib/tauri-library", () => ({ updateActivityAnnotations: vi.fn() }));
it("requires a decision and prevents stale retries", async () => {
  const dismiss = vi.fn();
  vi.mocked(updateActivityAnnotations).mockRejectedValue(new Error("conflict"));
  const item = {
    activityId: "id",
    revision: 9,
    day: "2026-03-10",
    sport: "running",
    local: { note: "mine", rpe: 4 },
    proposed: { note: "incoming", rpe: 4 },
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NoteReview items={[item]} disabled={false} dismiss={dismiss} />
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
