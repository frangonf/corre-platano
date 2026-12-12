import { useEffect, useRef, useState } from "react";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { m } from "@/paraglide/messages.js";
type Engine = "ollama" | "llamacpp" | "openrouter";
type KeyResult = { configured: boolean };
const field =
  "block w-full min-w-0 rounded-xl border border-white/15 bg-stone-950 px-3 py-2";
export function SingleQuestion({
  onOpenChange,
}: {
  onOpenChange?: (value: boolean) => void;
}) {
  const [engine, choose] = useState<Engine>("llamacpp");
  const [configured, setKey] = useState(false);
  const [busy, lock] = useState(false);
  const [answer, setAnswer] = useState("");
  const [status, setStatus] = useState("");
  const keyField = useRef<HTMLInputElement>(null);
  const request = useRef("");
  const [pending, setPending] = useState(false);
  const remote = engine === "openrouter";
  useEffect(
    () => () => {
      if (request.current)
        void invoke("stop_question", { requestId: request.current }).catch(
          () => undefined,
        );
    },
    [],
  );
  if (!isTauri()) return null;
  async function credential(
    action:
      | "set_coach_provider_key"
      | "delete_coach_provider_key"
      | "coach_provider_key_status",
  ) {
    const key = keyField.current?.value.trim();
    if (keyField.current) keyField.current.value = "";
    lock(true);
    setStatus("");
    try {
      const result = await invoke<KeyResult>(action, {
        provider: "openrouter",
        ...(action === "set_coach_provider_key" ? { key } : {}),
      });
      setKey(result.configured);
      setStatus(
        result.configured
          ? m.settings_coach_key_configured()
          : m.settings_coach_key_missing(),
      );
    } catch {
      setStatus(m.rd_key_error());
    } finally {
      lock(false);
    }
  }
  async function ask(form: HTMLFormElement) {
    if (busy) return;
    const values = new FormData(form);
    const question = values.get("question");
    const model = values.get("model");
    if (typeof question !== "string" || !question.trim()) return;
    setStatus(m.common_loading());
    setAnswer("");
    lock(true);
    const requestId = crypto.randomUUID();
    request.current = requestId;
    setPending(true);
    try {
      const result = await invoke<string>("ask_once", {
        requestId,
        engine,
        model: typeof model === "string" ? model : "",
        question: question.trim(),
      });
      if (request.current === requestId) {
        setAnswer(result);
        setStatus("");
      }
    } catch {
      if (request.current === requestId)
        setStatus(remote ? m.rd_remote_error() : m.rd_local_error());
    } finally {
      request.current = "";
      setPending(false);
      lock(false);
    }
  }
  function stop() {
    const requestId = request.current;
    if (!requestId) return;
    request.current = "";
    setPending(false);
    setStatus(m.coach_error_cancelled());
    void invoke("stop_question", { requestId }).catch(() =>
      setStatus(m.common_error_generic()),
    );
  }
  return (
    <details
      className="panel my-3 space-y-3"
      onToggle={(e) => {
        onOpenChange?.(e.currentTarget.open);
        if (!e.currentTarget.open) {
          stop();
          if (keyField.current) keyField.current.value = "";
        }
      }}
    >
      <summary className="text-brand font-semibold">{m.rd_single()}</summary>
      <p className="text-sm text-stone-300">{m.rd_single_scope()}</p>
      <label className="block">
        {m.rd_engine()}
        <select
          className={field}
          disabled={busy}
          value={engine}
          onChange={(e) => {
            const next = e.currentTarget.value;
            if (
              next !== "openrouter" &&
              next !== "ollama" &&
              next !== "llamacpp"
            )
              return;
            choose(next);
            setStatus("");
            setKey(false);
            setAnswer("");
            if (next === "openrouter")
              void credential("coach_provider_key_status");
          }}
        >
          <option value="llamacpp">{m.rd_llama()}</option>
          <option value="ollama">{m.rd_ollama()}</option>
          <option value="openrouter">{m.rd_router()}</option>
        </select>
      </label>
      {remote ? (
        <div className="space-y-2">
          <p className="text-sm text-amber-100">{m.rd_external()}</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void credential("set_coach_provider_key");
            }}
          >
            <label>
              {m.rd_router_key()}
              <input
                disabled={busy}
                type="password"
                autoComplete="off"
                maxLength={512}
                required
                className={field}
                ref={keyField}
              />
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button variant="outline" type="submit" disabled={busy}>
                {m.settings_coach_key_save_button()}
              </Button>
              {configured && (
                <Button
                  disabled={busy}
                  variant="outline"
                  type="button"
                  onClick={() => void credential("delete_coach_provider_key")}
                >
                  {m.settings_coach_key_remove_button()}
                </Button>
              )}
            </div>
          </form>
        </div>
      ) : (
        <p className="text-sm text-stone-300">
          {engine === "ollama" ? m.rd_ollama_help() : m.rd_llama_help()}
        </p>
      )}
      <form
        key={engine}
        onSubmit={(e) => {
          e.preventDefault();
          void ask(e.currentTarget);
        }}
      >
        <fieldset disabled={busy} className="grid min-w-0 gap-3">
          {engine === "ollama" && (
            <label>
              {m.rd_installed_model()}
              <input required maxLength={120} className={field} name="model" />
            </label>
          )}
          <label>
            {m.rd_question()}
            <textarea
              required
              name="question"
              maxLength={4000}
              rows={3}
              className={field}
            />
          </label>
          <Button type="submit" disabled={remote && !configured}>
            {remote ? m.rd_send_router() : m.rd_send_local()}
          </Button>
        </fieldset>
      </form>
      {pending && (
        <Button variant="outline" type="button" onClick={stop}>
          {m.coach_title_cancel_button()}
        </Button>
      )}
      <p role="status">{status}</p>
      {answer && (
        <div className="space-y-3">
          <p className="whitespace-pre-wrap select-text" aria-live="polite">
            {answer}
          </p>
          <Button variant="outline" onClick={() => setAnswer("")}>
            {m.rd_clear_answer()}
          </Button>
        </div>
      )}
    </details>
  );
}
