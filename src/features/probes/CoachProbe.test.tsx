import { m } from "@/paraglide/messages.js";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  CoachProbe,
  type CoachProbeApi,
  type CoachProbeEvent,
} from "./CoachProbe";

function createApi(
  start: CoachProbeApi["start"] = (_provider, _runId, _prompt, onEvent) => {
    const events: CoachProbeEvent[] = [
      {
        kind: "started",
        model: "openai/gpt-4o-mini-2024-07-18",
        upstream: "OpenAI",
        maxRounds: 5,
      },
      {
        kind: "toolExecuted",
        name: "read_activity_summary",
        distanceMeters: 7_500,
        durationSeconds: 2_400,
        lapCount: 8,
      },
      { kind: "textDelta", text: "Your 7.500 km run was steady." },
      { kind: "roundCompleted", round: 2 },
      { kind: "finished", rounds: 2 },
    ];
    events.forEach(onEvent);
    return Promise.resolve();
  },
  initiallyConfigured = false,
): CoachProbeApi & { savedKey?: string; cancelledRun?: string } {
  const api: CoachProbeApi & { savedKey?: string; cancelledRun?: string } = {
    status: () => Promise.resolve({ configured: initiallyConfigured }),
    saveKey: (_provider, key) => {
      api.savedKey = key;
      return Promise.resolve({ configured: true });
    },
    deleteKey: (_provider) => Promise.resolve({ configured: false }),
    start,
    cancel: (runId) => {
      api.cancelledRun = runId;
      return Promise.resolve(true);
    },
  };
  return api;
}

describe("coach probe", () => {
  it("defaults provider selection to OpenCode Go", async () => {
    render(<CoachProbe api={createApi()} />);

    expect(
      await screen.findByRole("combobox", { name: m.probe_coach_provider() }),
    ).toHaveValue("opencode-go");
  });

  it("shows the default provider model and credential controls", async () => {
    render(<CoachProbe api={createApi()} />);

    expect(
      await screen.findByText(m.probe_coach_missing({ name: "OpenCode Go" })),
    ).toBeVisible();
    expect(screen.getByLabelText(m.probe_coach_opencode_key())).toHaveValue("");
    expect(screen.getByText(/deepseek-v4-flash/)).toBeVisible();
  });

  it("checks secure storage for the default provider", async () => {
    const api = createApi();
    const status = vi.spyOn(api, "status");

    render(<CoachProbe api={api} />);

    await waitFor(() => expect(status).toHaveBeenCalledWith("opencode-go"));
  });

  it("reloads credential status when the provider changes", async () => {
    const api = createApi();
    const status = vi.fn<CoachProbeApi["status"]>(() =>
      Promise.resolve({ configured: false }),
    );
    api.status = status;
    render(<CoachProbe api={api} />);
    await waitFor(() => expect(status).toHaveBeenCalledWith("opencode-go"));

    fireEvent.change(
      screen.getByRole("combobox", { name: m.probe_coach_provider() }),
      {
        target: { value: "openrouter" },
      },
    );

    await waitFor(() => expect(status).toHaveBeenCalledWith("openrouter"));
  });

  it("saves a key for the selected provider", async () => {
    const api = createApi();
    const saveKey = vi.fn(() => Promise.resolve({ configured: true }));
    api.saveKey = saveKey;
    render(<CoachProbe api={api} />);
    await screen.findByText(m.probe_coach_missing({ name: "OpenCode Go" }));

    fireEvent.change(screen.getByLabelText(m.probe_coach_opencode_key()), {
      target: { value: "opencode-secret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: m.probe_coach_save_label() }),
    );

    await waitFor(() =>
      expect(saveKey).toHaveBeenCalledWith("opencode-go", "opencode-secret"),
    );
  });

  it("deletes the key for the selected provider", async () => {
    const api = createApi(undefined, true);
    const deleteKey = vi.fn(() => Promise.resolve({ configured: false }));
    api.deleteKey = deleteKey;
    render(<CoachProbe api={api} />);
    await screen.findByText(m.probe_coach_stored({ name: "OpenCode Go" }));

    fireEvent.click(
      screen.getByRole("button", { name: m.probe_coach_delete_label() }),
    );

    await waitFor(() => expect(deleteKey).toHaveBeenCalledWith("opencode-go"));
  });

  it("starts the probe with the selected provider", async () => {
    const start = vi.fn(() => Promise.resolve());
    const api = createApi(start, true);
    render(<CoachProbe api={api} createRunId={() => "run-provider"} />);
    await screen.findByText(m.probe_coach_stored({ name: "OpenCode Go" }));

    fireEvent.click(
      screen.getByRole("button", { name: m.probe_coach_start_label() }),
    );

    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(
        "opencode-go",
        "run-provider",
        m.probe_coach_prompt_default(),
        expect.any(Function),
      ),
    );
  });

  it("locks provider selection while a probe is active", async () => {
    const api = createApi(() => new Promise(() => undefined), true);
    render(<CoachProbe api={api} createRunId={() => "run-active"} />);
    await screen.findByText(m.probe_coach_stored({ name: "OpenCode Go" }));

    fireEvent.click(
      screen.getByRole("button", { name: m.probe_coach_start_label() }),
    );

    expect(
      screen.getByRole("combobox", { name: m.probe_coach_provider() }),
    ).toBeDisabled();
  });

  it("keeps the key out of the UI and displays native stream/tool evidence", async () => {
    const api = createApi();
    render(<CoachProbe api={api} createRunId={() => "run-1"} />);
    await screen.findByText(m.probe_coach_missing({ name: "OpenCode Go" }));

    const keyInput = screen.getByLabelText(m.probe_coach_opencode_key());
    fireEvent.change(keyInput, { target: { value: "opencode-secret" } });
    fireEvent.click(
      screen.getByRole("button", { name: m.probe_coach_save_label() }),
    );

    expect(
      await screen.findByText(m.probe_coach_stored({ name: "OpenCode Go" })),
    ).toBeVisible();
    expect(api.savedKey).toBe("opencode-secret");
    expect(keyInput).toHaveValue("");
    expect(screen.queryByText("opencode-secret")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: m.probe_coach_start_label() }),
    );

    expect(
      await screen.findByText("Your 7.500 km run was steady."),
    ).toBeVisible();
    expect(
      screen.getByText(
        m.probe_coach_tool({
          name: "read_activity_summary",
          distance: "7,500",
          duration: "2,400",
          laps: 8,
        }),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(m.probe_coach_rounds({ round: 2, maxRounds: 5 })),
    ).toBeVisible();
  });

  it("sends cancellation for the active native run", async () => {
    const api = createApi(async (_provider, _runId, _prompt, onEvent) => {
      onEvent({
        kind: "started",
        model: "openai/gpt-4o-mini-2024-07-18",
        upstream: "OpenAI",
        maxRounds: 5,
      });
      await new Promise(() => undefined);
    }, true);
    render(<CoachProbe api={api} createRunId={() => "run-cancel"} />);
    await screen.findByText(m.probe_coach_stored({ name: "OpenCode Go" }));

    fireEvent.click(
      screen.getByRole("button", { name: m.probe_coach_start_label() }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: m.probe_coach_cancel_label() }),
    );

    await waitFor(() => expect(api.cancelledRun).toBe("run-cancel"));
  });

  it("cancels native work when the probe UI is closed", async () => {
    const api = createApi(async (_provider, _runId, _prompt, onEvent) => {
      onEvent({
        kind: "started",
        model: "openai/gpt-4o-mini-2024-07-18",
        upstream: "OpenAI",
        maxRounds: 5,
      });
      await new Promise(() => undefined);
    }, true);
    const view = render(
      <CoachProbe api={api} createRunId={() => "run-unmount"} />,
    );
    await screen.findByText(m.probe_coach_stored({ name: "OpenCode Go" }));
    fireEvent.click(
      screen.getByRole("button", { name: m.probe_coach_start_label() }),
    );

    view.unmount();

    await waitFor(() => expect(api.cancelledRun).toBe("run-unmount"));
  });
});
