import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  CONSENT_CATEGORY_LABELS,
  type CoachApi,
  type ConsentCategory,
  tauriCoach,
} from "@/lib/coach";

import { coachConfigQuery, coachKeys } from "@/features/coach/queries";

const TOGGLEABLE: ConsentCategory[] = [
  "activityFacts",
  "deterministicMetrics",
  "goalsAndSchedule",
  "planningContext",
  "notes",
];

export function CoachSettings({ api = tauriCoach }: { api?: CoachApi }) {
  const queryClient = useQueryClient();
  const configQuery = useQuery(coachConfigQuery(api));
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string>();

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: coachKeys.all });

  async function saveKey() {
    setBusy(true);
    try {
      await api.saveKey(key);
      setKey("");
      setStatus("OpenCode Go key stored in platform secure storage.");
      await invalidate();
    } catch (error) {
      setStatus(`Saving the key failed: ${String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function testKey() {
    setBusy(true);
    setStatus("Testing the stored key with a minimal request…");
    try {
      const result = await api.testKey();
      setStatus(result.message);
    } catch (error) {
      setStatus(`Testing the key failed: ${String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function removeKey() {
    setBusy(true);
    try {
      await api.deleteKey();
      setStatus("Key removed. Local conversations remain readable.");
      await invalidate();
    } catch (error) {
      setStatus(`Removing the key failed: ${String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function toggleCategory(category: ConsentCategory) {
    const config = configQuery.data;
    if (!config) return;
    const next = config.enabledCategories.includes(category)
      ? config.enabledCategories.filter((value) => value !== category)
      : [...config.enabledCategories, category];
    if (next.length === 0) {
      setStatus("At least one data category must remain enabled.");
      return;
    }
    setBusy(true);
    try {
      await api.updateConsent(next, config.consentRevision);
      setStatus("Shared data categories updated.");
      await invalidate();
    } catch (error) {
      setStatus(`Updating categories failed: ${String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  const config = configQuery.data;
  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
      <p className="text-sm leading-6 text-stone-400">
        The coach uses OpenCode Go with <code>deepseek-v4-flash</code>. Your key
        is stored in platform secure storage, never in the database, WebView
        storage, logs, or backups.
      </p>

      <label className="mt-4 block text-sm font-medium" htmlFor="coach-key">
        OpenCode Go API key
      </label>
      <input
        id="coach-key"
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={key}
        onChange={(event) => setKey(event.target.value)}
        className="mt-2 h-11 w-full rounded-xl border border-white/15 bg-stone-900 px-3 text-stone-50"
        placeholder="OpenCode key"
      />
      <div className="mt-3 flex flex-wrap gap-3">
        <Button disabled={busy || !key.trim()} onClick={() => void saveKey()}>
          Save key
        </Button>
        <Button
          variant="outline"
          disabled={busy || config?.keyConfigured !== true}
          onClick={() => void testKey()}
        >
          Test key
        </Button>
        <Button
          variant="outline"
          disabled={busy || config?.keyConfigured !== true}
          onClick={() => void removeKey()}
        >
          Remove
        </Button>
      </div>

      <h3 className="mt-6 text-sm font-semibold tracking-wide text-stone-400 uppercase">
        Shared data categories
      </h3>
      <ul className="mt-2 space-y-2">
        {TOGGLEABLE.map((category) => {
          const enabled = config?.enabledCategories.includes(category) ?? false;
          const details = CONSENT_CATEGORY_LABELS[category];
          return (
            <li key={category}>
              <label className="flex items-start gap-3 rounded-xl border border-white/10 bg-stone-900/60 p-3">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={enabled}
                  disabled={busy}
                  onChange={() => void toggleCategory(category)}
                  aria-label={details.label}
                />
                <span>
                  <span className="block text-sm font-medium">
                    {details.label}
                  </span>
                  <span className="mt-0.5 block text-xs leading-5 text-stone-400">
                    {details.description}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-stone-500">
        Route geometry is not automatically included. Your prompts and any notes
        you choose to share are sent to OpenCode Go. Revoking a category also
        excludes dependent historical messages and tool results from future
        requests.
      </p>

      <p className="mt-3 text-xs text-stone-500">
        After the privacy upgrade, older assistant messages remain visible but
        are omitted from new provider context. Your own messages may still be
        shared in future requests. Older plans with unknown origins stay in your
        calendar and are not shared with the coach.
      </p>

      <p role="status" className="mt-3 text-sm break-words text-stone-400">
        {status ??
          (config?.keyConfigured
            ? "A key is configured."
            : "No key configured yet.")}
      </p>
    </div>
  );
}
