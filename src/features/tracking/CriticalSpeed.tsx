import { useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { formatDuration } from "@/features/activities/format";
import { formatLocalDateWithYear } from "@/lib/date";
import { formatDecimal } from "@/lib/locale";
import {
  criticalSpeed,
  type CriticalSpeedEstimate,
  type CriticalSpeedSelection,
  type Performance,
  type Trial,
} from "@/lib/tauri-performance";
import { m } from "@/paraglide/messages.js";

function trialText(trial: Trial) {
  return [
    formatLocalDateWithYear(trial.localDate),
    formatDuration(trial.seconds),
    m.common_metres({ value: Math.round(trial.metres) }),
    ...(trial.assumedTimer ? [m.curve_assumed()] : []),
  ].join(" · ");
}

function issueText(error: unknown) {
  switch (error) {
    case "conditions":
      return m.cs_conditions();
    case "count":
      return m.cs_count();
    case "sameDay":
      return m.cs_same_day();
    case "spread":
      return m.cs_spread();
    case "holdout":
      return m.cs_later();
    case "unstable":
      return m.cs_unstable();
    default:
      return m.cs_stale();
  }
}

function Results({ fit }: { fit: CriticalSpeedEstimate }) {
  const check = fit.validation;
  return (
    <section
      className="mt-4 grid gap-2 rounded-xl bg-stone-950 p-3 tabular-nums"
      aria-label={m.cs_results()}
    >
      <h4 role="status" className="text-base font-bold">
        {m.cs_parameters({
          speed: formatDecimal(fit.csMps, 2),
          distance: formatDecimal(fit.dPrimeM, 0),
        })}
      </h4>
      <p className="break-words">
        {fit.protocol} · {fit.method}
      </p>
      <p>{m.cs_model({ df: fit.residualDf })}</p>
      <p>
        {fit.speedModelCsMps === null
          ? m.cs_alternate_missing()
          : m.cs_alternate({ speed: formatDecimal(fit.speedModelCsMps, 2) })}
      </p>
      <p className="text-stone-300">{m.cs_sensitivity()}</p>
      <ul className="divide-divider divide-y">
        {fit.diagnostics.map(
          ({ trial, residualM, withoutCsMps, withoutDPrimeM }) => (
            <li key={trial.sourceId} className="py-2">
              <Link
                to="/activities/$activityId"
                params={{ activityId: trial.activityId }}
                className="text-brand font-semibold underline"
              >
                {trialText(trial)}
              </Link>
              <p>
                {m.cs_residual({ error: formatDecimal(residualM, 1, true) })}
              </p>
              <p>
                {withoutCsMps === null || withoutDPrimeM === null
                  ? m.cs_without_missing()
                  : m.cs_without({
                      speed: formatDecimal(withoutCsMps, 2),
                      distance: formatDecimal(withoutDPrimeM, 0),
                    })}
              </p>
            </li>
          ),
        )}
      </ul>
      {check ? (
        <div className="grid gap-1">
          <h4 className="font-bold">{m.cs_check()}</h4>
          <Link
            to="/activities/$activityId"
            params={{ activityId: check.trial.activityId }}
            className="text-brand font-semibold underline"
          >
            {trialText(check.trial)}
          </Link>
          <p>
            {m.cs_prediction({
              distance: formatDecimal(check.predictedM, 1),
              error: formatDecimal(check.errorM, 1, true),
            })}
          </p>
          <p>
            {m.cs_baseline({
              distance: formatDecimal(check.lastSpeedPredictionM, 1),
              error: formatDecimal(check.lastSpeedErrorM, 1, true),
            })}
          </p>
          <p className="text-stone-300">{m.cs_single_check()}</p>
        </div>
      ) : (
        <p>{m.cs_no_check()}</p>
      )}
    </section>
  );
}

function FitForm({ report }: { report: Performance }) {
  const [input, setInput] = useState<CriticalSpeedSelection>({
    sources: [],
    holdout: null,
    protocol: "",
    maximalAndComparable: false,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [fit, setFit] = useState<CriticalSpeedEstimate | null>(null);
  function update(patch: Partial<CriticalSpeedSelection>) {
    setFit(null);
    setError("");
    setInput({ ...input, maximalAndComparable: false, ...patch });
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || !input.maximalAndComparable) return;
    setError("");
    setFit(null);
    setPending(true);
    try {
      setFit(await criticalSpeed(report.end, input));
    } catch (issue) {
      setError(issueText(issue));
    } finally {
      setPending(false);
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)}>
      <fieldset disabled={pending} className="grid min-w-0 gap-3">
        <legend className="font-semibold">{m.cs_count()}</legend>
        <div className="divide-divider max-h-72 divide-y overflow-y-auto">
          {report.trials.map((trial) => {
            const id = trial.sourceId;
            const selected = input.sources.includes(id);
            return (
              <div
                key={id}
                className="flex items-center justify-between gap-2 py-1"
              >
                <label className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={selected}
                    disabled={id === input.holdout}
                    onChange={() =>
                      update({
                        sources: selected
                          ? input.sources.filter((s) => s !== id)
                          : [...input.sources, id],
                      })
                    }
                  />
                  {trialText(trial)}
                </label>
                <Link
                  to="/activities/$activityId"
                  params={{ activityId: trial.activityId }}
                  className="text-brand font-semibold underline"
                >
                  {m.cs_source()}
                </Link>
              </div>
            );
          })}
        </div>
        <label className="grid gap-1">
          {m.cs_holdout()}
          <select
            className="min-w-0 rounded-lg bg-stone-950 p-3"
            value={input.holdout ?? ""}
            onChange={(e) => update({ holdout: e.target.value || null })}
          >
            <option value="">{m.cs_no_holdout()}</option>
            {report.trials
              .filter((trial) => !input.sources.includes(trial.sourceId))
              .map((trial) => (
                <option key={trial.sourceId} value={trial.sourceId}>
                  {trialText(trial)}
                </option>
              ))}
          </select>
        </label>
        <p className="text-stone-300">{m.cs_later()}</p>
        <label className="grid gap-1">
          {m.cs_protocol()}
          <input
            required
            autoComplete="off"
            maxLength={120}
            className="min-w-0 rounded-lg bg-stone-950 p-3"
            value={input.protocol}
            onChange={(e) => update({ protocol: e.target.value })}
          />
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            required
            checked={input.maximalAndComparable}
            onChange={(e) => update({ maximalAndComparable: e.target.checked })}
          />
          {m.cs_attest()}
        </label>
        <Button
          type="submit"
          disabled={
            pending ||
            !input.maximalAndComparable ||
            !input.protocol.trim() ||
            input.sources.length < 3 ||
            input.sources.length > 8
          }
        >
          {pending ? m.common_loading() : m.cs_fit()}
        </Button>
      </fieldset>
      {error && (
        <p role="alert" className="mt-3">
          {error}
        </p>
      )}
      {fit && <Results fit={fit} />}
    </form>
  );
}

export function CriticalSpeed({ report }: { report: Performance }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="mt-4 text-sm"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="text-brand cursor-pointer font-bold">
        {m.cs_title()}
      </summary>
      <div className="mt-2 grid gap-3">
        <p>{m.cs_scope()}</p>
        <p>{m.cs_spread()}</p>
        <p className="text-stone-300">{m.cs_limits()}</p>
        {report.trials.length < 3 ? (
          <p>{m.cs_insufficient({ count: report.trials.length })}</p>
        ) : (
          open && <FitForm report={report} />
        )}
      </div>
    </details>
  );
}
