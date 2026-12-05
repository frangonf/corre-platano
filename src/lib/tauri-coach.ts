import { Channel, invoke, isTauri } from "@tauri-apps/api/core";

export type CoachProvider = "opencode-go" | "openrouter";

export type CredentialStatus = { configured: boolean };

export type CoachProbeEvent =
  | {
      kind: "started";
      model: string;
      upstream: string;
      maxRounds: number;
    }
  | { kind: "textDelta"; text: string }
  | {
      kind: "toolExecuted";
      name: string;
      distanceMeters: number;
      durationSeconds: number;
      lapCount: number;
    }
  | { kind: "roundCompleted"; round: number }
  | { kind: "finished"; rounds: number }
  | { kind: "cancelled" }
  | { kind: "failed"; message: string };

export type CoachProbeApi = {
  status: (provider: CoachProvider) => Promise<CredentialStatus>;
  saveKey: (provider: CoachProvider, key: string) => Promise<CredentialStatus>;
  deleteKey: (provider: CoachProvider) => Promise<CredentialStatus>;
  start: (
    provider: CoachProvider,
    runId: string,
    prompt: string,
    onEvent: (event: CoachProbeEvent) => void,
  ) => Promise<void>;
  cancel: (runId: string) => Promise<boolean>;
};

function installedOnly<T>(): Promise<T> {
  return Promise.reject(
    new Error("This probe is available in the installed application."),
  );
}

export const tauriCoachApi: CoachProbeApi = {
  status: (provider) =>
    isTauri()
      ? invoke<CredentialStatus>("coach_provider_key_status", { provider })
      : Promise.resolve({ configured: false }),
  saveKey: (provider, key) =>
    isTauri()
      ? invoke<CredentialStatus>("set_coach_provider_key", { provider, key })
      : installedOnly(),
  deleteKey: (provider) =>
    isTauri()
      ? invoke<CredentialStatus>("delete_coach_provider_key", { provider })
      : installedOnly(),
  start: (provider, runId, prompt, onEvent) => {
    if (!isTauri()) return installedOnly();

    const events = new Channel<CoachProbeEvent>();
    events.onmessage = onEvent;
    return invoke<void>("start_coach_probe", {
      provider,
      runId,
      prompt,
      events,
    });
  },
  cancel: (runId) =>
    isTauri()
      ? invoke<boolean>("cancel_coach_probe", { runId })
      : installedOnly(),
};
