import { formattingLocale } from "@/lib/locale";
import { m } from "@/paraglide/messages.js";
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
    keyLabel: m.probe_coach_opencode_key(),
    keyPlaceholder: m.probe_coach_opencode_placeholder(),
    description: m.probe_coach_opencode_description(),
  },
  openrouter: {
    name: "OpenRouter",
    keyLabel: m.probe_coach_router_key(),
    keyPlaceholder: m.probe_coach_router_placeholder(),
    description: m.probe_coach_router_description(),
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
  const [prompt, setPrompt] = useState<string>(m.probe_coach_prompt_default());
  const [credentialBusy, setCredentialBusy] = useState(false);
  const [status, setStatus] = useState(m.probe_coach_checking());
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
            found
              ? m.probe_coach_stored({ name })
              : m.probe_coach_missing({ name }),
          );
        }
      })
      .catch((error: unknown) => {
        if (active)
          setStatus(
            m.probe_coach_storage_error({ detail: errorMessage(error) }),
          );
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
      setStatus(m.probe_coach_stored({ name: providerDetails.name }));
    } catch (error) {
      setStatus(m.probe_coach_storage_error({ detail: errorMessage(error) }));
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
      setStatus(m.probe_coach_missing({ name: providerDetails.name }));
    } catch (error) {
      setStatus(m.probe_coach_storage_error({ detail: errorMessage(error) }));
    } finally {
      setCredentialBusy(false);
    }
  }

  function handleEvent(event: CoachProbeEvent) {
    switch (event.kind) {
      case "started":
        setMaxRounds(event.maxRounds);
        setStatus(
          m.probe_coach_stream({
            model: event.model,
            upstream: event.upstream,
          }),
        );
        break;
      case "textDelta":
        setOutput((current) => current + event.text);
        break;
      case "toolExecuted":
        setToolEvidence(
          m.probe_coach_tool({
            name: event.name,
            distance: event.distanceMeters.toLocaleString(formattingLocale()),
            duration: event.durationSeconds.toLocaleString(formattingLocale()),
            laps: event.lapCount,
          }),
        );
        break;
      case "roundCompleted":
        setRound(event.round);
        break;
      case "finished":
        setRound(event.rounds);
        updateActiveRun(undefined);
        setStatus(m.probe_coach_finished());
        break;
      case "cancelled":
        updateActiveRun(undefined);
        setStatus(m.probe_coach_cancelled());
        break;
      case "failed":
        updateActiveRun(undefined);
        setStatus(m.probe_coach_failed({ detail: event.message }));
        break;
    }
  }

  function startProbe() {
    const runId = createRunId();
    setOutput("");
    setToolEvidence("");
    setRound(0);
    updateActiveRun(runId);
    setStatus(m.probe_coach_starting());
    void api
      .start(provider, runId, prompt, handleEvent)
      .catch((error: unknown) => {
        updateActiveRun(undefined);
        setStatus(m.probe_coach_failed({ detail: errorMessage(error) }));
      });
  }

  async function cancelProbe() {
    if (!activeRun) return;
    setStatus(m.probe_coach_cancelling());
    try {
      await api.cancel(activeRun);
    } catch (error) {
      setStatus(m.probe_coach_cancel_error({ detail: errorMessage(error) }));
    }
  }

  return (
    <section className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
      <p className="text-xs font-semibold tracking-[0.14em] text-emerald-200 uppercase">
        {m.probe_coach_check()}
      </p>
      <h2 className="mt-1 text-xl font-bold">{m.probe_coach_title()}</h2>
      <p className="mt-1 text-sm leading-6 text-stone-400">
        {m.probe_coach_description({ provider: providerDetails.description })}
      </p>

      <label
        className="mt-5 block text-sm font-medium"
        htmlFor="coach-provider"
      >
        {m.probe_coach_provider()}
      </label>
      <select
        id="coach-provider"
        value={provider}
        disabled={credentialBusy || Boolean(activeRun)}
        onChange={(event) => {
          setKey("");
          setConfigured(undefined);
          setStatus(m.probe_coach_checking());
          setProvider(event.target.value as CoachProvider);
        }}
        className="mt-2 h-11 w-full rounded-xl border border-white/15 bg-stone-900 px-3 text-stone-50"
      >
        <option value="opencode-go">
          {PROVIDER_DETAILS["opencode-go"].name}
        </option>
        <option value="openrouter">{PROVIDER_DETAILS.openrouter.name}</option>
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
          aria-label={m.probe_coach_save_label()}
        >
          {m.probe_coach_save()}
        </Button>
        <Button
          variant="outline"
          disabled={credentialBusy || configured !== true}
          onClick={() => void deleteKey()}
          aria-label={m.probe_coach_delete_label()}
        >
          {m.probe_coach_delete()}
        </Button>
      </div>

      <label className="mt-6 block text-sm font-medium" htmlFor="coach-prompt">
        {m.probe_coach_prompt()}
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
          aria-label={m.probe_coach_start_label()}
        >
          {m.probe_coach_start()}
        </Button>
        <Button
          variant="outline"
          disabled={!activeRun}
          onClick={() => void cancelProbe()}
          aria-label={m.probe_coach_cancel_label()}
        >
          {m.probe_coach_cancel()}
        </Button>
      </div>

      <div
        className="mt-5 rounded-2xl border border-white/10 bg-stone-900 p-4"
        aria-live="polite"
      >
        <p className="text-sm font-medium text-stone-200">{status}</p>
        <p className="mt-2 text-xs text-stone-400">
          {m.probe_coach_rounds({ round, maxRounds })}
        </p>
        {toolEvidence ? (
          <p className="mt-3 text-sm text-emerald-200">{toolEvidence}</p>
        ) : null}
        {output ? <p className="mt-3 whitespace-pre-wrap">{output}</p> : null}
      </div>
    </section>
  );
}
