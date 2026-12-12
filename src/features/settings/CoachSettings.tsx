import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  CONSENT_CATEGORY_LABELS,
  type CoachApi,
  type ConsentCategory,
  tauriCoach,
} from "@/lib/coach";
import { m } from "@/paraglide/messages.js";

import { coachConfigQuery, coachKeys } from "@/features/coach/queries";

const TOGGLEABLE: ConsentCategory[] = [
  "activityFacts",
  "deterministicMetrics",
  "goalsAndSchedule",
  "planningContext",
  "notes",
];

/** Registry messages for the Rust key-test codes. */
const COACH_KEY_TEST_MESSAGES: Record<string, () => string> = {
  invalidCredential: m.settings_coach_key_test_invalid_credential,
  modelUnavailable: m.settings_coach_key_test_model_unavailable,
  offline: m.settings_coach_key_test_offline,
  ok: m.settings_coach_key_test_ok,
  providerProtocol: m.settings_coach_key_test_provider_protocol,
  rateLimited: m.settings_coach_key_test_rate_limited,
  timeout: m.settings_coach_key_test_timeout,
};

export function CoachSettings({ api = tauriCoach }: { api?: CoachApi }) {
  const queryClient = useQueryClient();
  const configQuery = useQuery(coachConfigQuery(api));
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string>();
  const [errorDetail, setErrorDetail] = useState<string>();

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: coachKeys.all });

  async function saveKey() {
    setBusy(true);
    try {
      await api.saveKey(key);
      setKey("");
      setStatus(m.settings_coach_key_saved());
      setErrorDetail(undefined);
      await invalidate();
    } catch (error) {
      setStatus(m.common_error_generic());
      setErrorDetail(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function testKey() {
    setBusy(true);
    setStatus(m.settings_coach_key_testing());
    try {
      const result = await api.testKey();
      const mapped = COACH_KEY_TEST_MESSAGES[result.code]?.();
      setStatus(mapped ?? m.common_error_generic());
      // The provider-protocol message carries the HTTP status for diagnostics.
      setErrorDetail(
        mapped === undefined || result.code === "providerProtocol"
          ? result.message
          : undefined,
      );
    } catch (error) {
      setStatus(m.common_error_generic());
      setErrorDetail(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function removeKey() {
    setBusy(true);
    try {
      await api.deleteKey();
      setStatus(m.settings_coach_key_removed());
      setErrorDetail(undefined);
      await invalidate();
    } catch (error) {
      setStatus(m.common_error_generic());
      setErrorDetail(String(error));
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
      setStatus(m.settings_coach_category_error());
      setErrorDetail(undefined);
      return;
    }
    setBusy(true);
    try {
      await api.updateConsent(next, config.consentRevision);
      setStatus(m.settings_coach_categories_updated());
      setErrorDetail(undefined);
      await invalidate();
    } catch (error) {
      setStatus(m.common_error_generic());
      setErrorDetail(String(error));
    } finally {
      setBusy(false);
    }
  }

  const config = configQuery.data;
  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
      <p className="text-sm leading-6 text-stone-400">
        {m.settings_coach_model_note()}
      </p>

      <label className="mt-4 block text-sm font-medium" htmlFor="coach-key">
        {m.settings_coach_key_label()}
      </label>
      <input
        id="coach-key"
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={key}
        onChange={(event) => setKey(event.target.value)}
        className="mt-2 h-11 w-full rounded-xl border border-white/15 bg-stone-900 px-3 text-stone-50"
        placeholder={m.settings_coach_key_placeholder()}
      />
      <div className="mt-3 flex flex-wrap gap-3">
        <Button disabled={busy || !key.trim()} onClick={() => void saveKey()}>
          {m.settings_coach_key_save_button()}
        </Button>
        <Button
          variant="outline"
          disabled={busy || config?.keyConfigured !== true}
          onClick={() => void testKey()}
        >
          {m.settings_coach_key_test_button()}
        </Button>
        <Button
          variant="outline"
          disabled={busy || config?.keyConfigured !== true}
          onClick={() => void removeKey()}
        >
          {m.settings_coach_key_remove_button()}
        </Button>
      </div>

      <h3 className="mt-6 text-sm font-semibold text-stone-400">
        {m.settings_coach_categories_heading()}
      </h3>
      <ul className="mt-2 divide-y divide-stone-800">
        {TOGGLEABLE.map((category) => {
          const enabled = config?.enabledCategories.includes(category) ?? false;
          const details = CONSENT_CATEGORY_LABELS[category];
          return (
            <li key={category}>
              <label className="flex items-start gap-3 p-3">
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
      <p className="mt-3 text-xs text-stone-400">
        {m.settings_coach_sharing_note()}
      </p>

      <p role="status" className="mt-3 text-sm break-words text-stone-400">
        {status ??
          (config?.keyConfigured
            ? m.settings_coach_key_configured()
            : m.settings_coach_key_missing())}
      </p>
      {errorDetail ? (
        <details className="mt-2 text-xs text-stone-400">
          <summary>{m.common_technical_details()}</summary>
          <pre className="whitespace-pre-wrap">{errorDetail}</pre>
        </details>
      ) : null}
    </div>
  );
}
