import { beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}));

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: tauri.invoke,
  isTauri: tauri.isTauri,
}));

import { tauriCoachApi } from "./tauri-coach";

describe("Tauri coach API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tauri.invoke.mockResolvedValue({ configured: false });
  });

  it("checks the selected provider credential", async () => {
    await tauriCoachApi.status("opencode-go");

    expect(tauri.invoke).toHaveBeenCalledWith("coach_provider_key_status", {
      provider: "opencode-go",
    });
  });

  it("saves the selected provider credential", async () => {
    await tauriCoachApi.saveKey("opencode-go", "opencode-secret");

    expect(tauri.invoke).toHaveBeenCalledWith("set_coach_provider_key", {
      provider: "opencode-go",
      key: "opencode-secret",
    });
  });

  it("deletes the selected provider credential", async () => {
    await tauriCoachApi.deleteKey("opencode-go");

    expect(tauri.invoke).toHaveBeenCalledWith("delete_coach_provider_key", {
      provider: "opencode-go",
    });
  });

  it("starts with the selected provider", async () => {
    await tauriCoachApi.start("opencode-go", "run-1", "Coach me.", vi.fn());

    expect(tauri.invoke).toHaveBeenCalledWith(
      "start_coach_probe",
      expect.objectContaining({
        provider: "opencode-go",
        runId: "run-1",
        prompt: "Coach me.",
      }),
    );
    const arguments_ = tauri.invoke.mock.calls[0]?.[1] as
      { events: unknown } | undefined;
    expect(typeof arguments_?.events).toBe("object");
  });
});
