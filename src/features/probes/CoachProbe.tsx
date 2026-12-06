import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  tauriCoachApi,
  type CoachProbeApi,
  type CoachProbeEvent,
  type CoachProvider,
} from "@/lib/tauri-coach";

export type { CoachProbeApi, CoachProbeEvent } from "@/lib/tauri-coach";

type CoachProbeProps = {
  api?: CoachProbeApi;
  createRunId?: () => string;
};

const PROVIDER_DETAILS: Record<
  CoachProvider,
  {
    name: string;
    keyLabel: string;
    keyPlaceholder: string;
    description: string;
  }
> = {
  "opencode-go": {
    name: "OpenCode Go",
    keyLabel: "OpenCode API key",
    keyPlaceholder: "OpenCode key",
    description:
      "Pinned to deepseek-v4-flash through OpenCode Go. Automatic provider fallback is disabled.",
  },
  openrouter: {
    name: "OpenRouter",
    keyLabel: "OpenRouter API key",
    keyPlaceholder: "sk-or-v1-…",
    description:
      "Pinned to openai/gpt-4o-mini-2024-07-18 on OpenAI. OpenRouter fallback is disabled.",
  },
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function CoachProbe({
  api = tauriCoachApi,
  createRunId = () => crypto.randomUUID(),
}: CoachProbeProps) {
  const [provider, setProvider] = useState<CoachProvider>("opencode-go");
  const [configured, setConfigured] = useState<boolean>();
  const [key, setKey] = useState("");
  const [prompt, setPrompt] = useState(
    "Use the local activity summary tool, then give me one concise observation.",
  );
  const [credentialBusy, setCredentialBusy] = useState(false);
  const [status, setStatus] = useState("Checking secure storage…");
  const [activeRun, setActiveRun] = useState<string>();
  const activeRunRef = useRef<string | undefined>(undefined);
  const [output, setOutput] = useState("");
  const [toolEvidence, setToolEvidence] = useState("");
  const [round, setRound] = useState(0);
  const [maxRounds, setMaxRounds] = useState(5);
  const providerDetails = PROVIDER_DETAILS[provider];

  useEffect(() => {
    let active = true;
    const name = PROVIDER_DETAILS[provider].name;
    void api
      .status(provider)
      .then(({ configured: found }) => {
        if (active) {
          setConfigured(found);
          setStatus(
            found ? `${name} key stored securely` : `No ${name} key stored`,
          );
        }
      })
      .catch((error: unknown) => {
        if (active) setStatus(`Secure storage failed: ${errorMessage(error)}`);
      });
    return () => {
      active = false;
      if (activeRunRef.current) void api.cancel(activeRunRef.current);
    };
  }, [api, provider]);

  function updateActiveRun(runId: string | undefined) {
    activeRunRef.current = runId;
    setActiveRun(runId);
  }

  async function saveKey() {
    setCredentialBusy(true);
    try {
      const next = await api.saveKey(provider, key);
      setKey("");
      setConfigured(next.configured);
      setStatus(`${providerDetails.name} key stored securely`);
    } catch (error) {
      setStatus(`Secure storage failed: ${errorMessage(error)}`);
    } finally {
      setCredentialBusy(false);
    }
  }

  async function deleteKey() {
    setCredentialBusy(true);
    try {
      await api.deleteKey(provider);
      setConfigured(false);
      setKey("");
      setStatus(`No ${providerDetails.name} key stored`);
    } catch (error) {
      setStatus(`Secure storage failed: ${errorMessage(error)}`);
    } finally {
      setCredentialBusy(false);
    }
  }

  function handleEvent(event: CoachProbeEvent) {
    switch (event.kind) {
      case "started":
        setMaxRounds(event.maxRounds);
        setStatus(`Streaming via ${event.model} on ${event.upstream}`);
        break;
      case "textDelta":
        setOutput((current) => current + event.text);
        break;
      case "toolExecuted":
        setToolEvidence(
          `${event.name} executed · ${event.distanceMeters.toLocaleString("en-US")} m · ${event.durationSeconds.toLocaleString("en-US")} s · ${event.lapCount} laps`,
        );
        break;
      case "roundCompleted":
        setRound(event.round);
        break;
      case "finished":
        setRound(event.rounds);
        updateActiveRun(undefined);
        setStatus("Coach probe finished");
        break;
      case "cancelled":
        updateActiveRun(undefined);
        setStatus("Coach probe cancelled");
        break;
      case "failed":
        updateActiveRun(undefined);
        setStatus(`Coach probe failed: ${event.message}`);
        break;
    }
  }

  function startProbe() {
    const runId = createRunId();
    setOutput("");
    setToolEvidence("");
    setRound(0);
    updateActiveRun(runId);
    setStatus("Starting native coach probe…");
    void api
      .start(provider, runId, prompt, handleEvent)
      .catch((error: unknown) => {
        updateActiveRun(undefined);
        setStatus(`Coach probe failed: ${errorMessage(error)}`);
      });
  }

  async function cancelProbe() {
    if (!activeRun) return;
    setStatus("Cancelling coach probe…");
    try {
      await api.cancel(activeRun);
    } catch (error) {
      setStatus(`Cancellation failed: ${errorMessage(error)}`);
    }
  }

  return (
    <section className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
      <p className="text-xs font-semibold tracking-[0.14em] text-emerald-200 uppercase">
        S0 native provider check
      </p>
      <h2 className="mt-1 text-xl font-bold">Rig provider probe</h2>
      <p className="mt-1 text-sm leading-6 text-stone-400">
        {providerDetails.description} Output is capped at 512 tokens and five
        model rounds.
      </p>

      <label
        className="mt-5 block text-sm font-medium"
        htmlFor="coach-provider"
      >
        Coach provider
      </label>
      <select
        id="coach-provider"
        value={provider}
        disabled={credentialBusy || Boolean(activeRun)}
        onChange={(event) => {
          setKey("");
          setConfigured(undefined);
          setStatus("Checking secure storage…");
          setProvider(event.target.value as CoachProvider);
        }}
        className="mt-2 h-11 w-full rounded-xl border border-white/15 bg-stone-900 px-3 text-stone-50"
      >
        <option value="opencode-go">OpenCode Go</option>
        <option value="openrouter">OpenRouter</option>
      </select>

      <label
        className="mt-5 block text-sm font-medium"
        htmlFor="coach-provider-key"
      >
        {providerDetails.keyLabel}
      </label>
      <input
        id="coach-provider-key"
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={key}
        onChange={(event) => setKey(event.target.value)}
        className="mt-2 h-11 w-full rounded-xl border border-white/15 bg-stone-900 px-3 text-stone-50"
        placeholder={providerDetails.keyPlaceholder}
      />
      <div className="mt-3 flex flex-wrap gap-3">
        <Button
          disabled={credentialBusy || key.trim().length === 0}
          onClick={() => void saveKey()}
          aria-label="Save key securely"
        >
          Save securely
        </Button>
        <Button
          variant="outline"
          disabled={credentialBusy || configured !== true}
          onClick={() => void deleteKey()}
          aria-label="Delete stored key"
        >
          Delete key
        </Button>
      </div>

      <label className="mt-6 block text-sm font-medium" htmlFor="coach-prompt">
        Probe prompt
      </label>
      <textarea
        id="coach-prompt"
        value={prompt}
        maxLength={2_000}
        onChange={(event) => setPrompt(event.target.value)}
        className="mt-2 min-h-24 w-full rounded-xl border border-white/15 bg-stone-900 p-3 text-stone-50"
      />
      <div className="mt-3 flex flex-wrap gap-3">
        <Button
          disabled={configured !== true || Boolean(activeRun) || !prompt.trim()}
          onClick={startProbe}
          aria-label="Start coach probe"
        >
          Start probe
        </Button>
        <Button
          variant="outline"
          disabled={!activeRun}
          onClick={() => void cancelProbe()}
          aria-label="Cancel coach probe"
        >
          Cancel
        </Button>
      </div>

      <div
        className="mt-5 rounded-2xl border border-white/10 bg-stone-900 p-4"
        aria-live="polite"
      >
        <p className="text-sm font-medium text-stone-200">{status}</p>
        <p className="mt-2 text-xs text-stone-400">
          {round} of {maxRounds} model rounds
        </p>
        {toolEvidence ? (
          <p className="mt-3 text-sm text-emerald-200">{toolEvidence}</p>
        ) : null}
        {output ? <p className="mt-3 whitespace-pre-wrap">{output}</p> : null}
      </div>
    </section>
  );
}
