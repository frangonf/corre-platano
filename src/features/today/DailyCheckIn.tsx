import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  type Measurement,
  type RecoveryEntry,
  type RecoveryReview,
  type WindowName,
  deleteRecoveryEntry,
  recoveryReview,
  saveRecoveryEntry,
} from "@/lib/tauri-recovery";
import { m } from "@/paraglide/messages.js";
import { fieldStyle, metricLabels, windowLabels } from "./recovery-labels";
import { RecoveryHistory } from "./RecoveryHistory";

type MeasuredMetric = "restingHrBpm" | "rmssdMs";
const ratings = ["fatigue", "soreness", "stress", "sleepQuality"] as const;

function readEntry(data: FormData): RecoveryEntry {
  const num = (field: string) => {
    const value = data.get(field);
    return value == null || value === "" ? null : Number(value);
  };
  const measure = (field: MeasuredMetric): Measurement | null => {
    const value = num(field);
    if (value === null) return null;
    const source = data.get(field + "Source");
    return {
      value,
      protocol: {
        source: typeof source === "string" ? source.trim() : "",
        window: data.get(field + "Window") as WindowName,
        minutes: Number(data.get(field + "Minutes")),
      },
      quality: data.get(field + "Quality") as Measurement["quality"],
    };
  };
  const hours = num("hours");
  const minutes = num("minutes");
  const day = data.get("day");
  return {
    restDay: day === "rest" ? true : day === "trained" ? false : null,
    fatigue: num("fatigue"),
    soreness: num("soreness"),
    stress: num("stress"),
    sleepQuality: num("sleepQuality"),
    sleepMinutes:
      hours === null && minutes === null
        ? null
        : (hours ?? 0) * 60 + (minutes ?? 0),
    restingHrBpm: measure("restingHrBpm"),
    rmssdMs: measure("rmssdMs"),
  };
}

function MeasurementFields({
  field,
  review,
}: {
  field: MeasuredMetric;
  review: RecoveryReview;
}) {
  const current = review.entry?.[field];
  const [enabled, setEnabled] = useState(Boolean(current));
  const reference =
    current?.protocol ??
    review.series.find((s) => s.metric === field)?.reference;
  const isHrv = field === "rmssdMs";
  return (
    <div>
      <label className="flex min-h-11 items-center gap-3 font-semibold">
        <input
          type="checkbox"
          className="size-5 shrink-0"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        {isHrv ? m.checkin_add_hrv() : m.checkin_add_hr()}
      </label>
      {current && !enabled && (
        <p className="text-amber-200">{m.checkin_clear()}</p>
      )}
      {enabled && (
        <fieldset className="grid min-w-0 gap-3 rounded-xl bg-white/5 p-3">
          <legend className="sr-only">{metricLabels[field]()}</legend>
          {isHrv && <p className="text-stone-300">{m.checkin_hrv_hint()}</p>}
          <label>
            {metricLabels[field]()}
            <input
              required
              type="number"
              step="any"
              min={isHrv ? 0 : 0.01}
              max={isHrv ? 60000 : 999}
              name={field}
              defaultValue={current?.value ?? ""}
              className={fieldStyle}
            />
          </label>
          <label>
            {m.checkin_source()}
            <input
              required
              type="text"
              name={field + "Source"}
              defaultValue={reference?.source ?? ""}
              maxLength={80}
              className={fieldStyle}
            />
          </label>
          <label>
            {m.checkin_window()}
            <select
              required
              name={field + "Window"}
              className={fieldStyle}
              defaultValue={reference?.window ?? ""}
            >
              <option value="">{m.checkin_skip()}</option>
              {Object.entries(windowLabels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label()}
                </option>
              ))}
            </select>
          </label>
          <label>
            {m.checkin_minutes_window()}
            <input
              required
              type="number"
              min={1}
              max={1440}
              name={field + "Minutes"}
              className={fieldStyle}
              defaultValue={reference?.minutes ?? ""}
            />
          </label>
          <label>
            {m.checkin_quality()}
            <select
              name={field + "Quality"}
              defaultValue={current?.quality ?? "unchecked"}
              className={fieldStyle}
            >
              <option value="unchecked">{m.checkin_unchecked()}</option>
              <option value="accepted">{m.checkin_accepted()}</option>
              <option value="flagged">{m.checkin_flagged()}</option>
            </select>
          </label>
          <p className="text-stone-300">{m.checkin_source_hint()}</p>
        </fieldset>
      )}
    </div>
  );
}

function EntryFields({ review }: { review: RecoveryReview }) {
  const e = review.entry;
  const duration = e?.sleepMinutes;
  return (
    <>
      <label>
        {m.checkin_day()}
        <select
          name="day"
          className={fieldStyle}
          defaultValue={
            e?.restDay == null ? "" : e.restDay ? "rest" : "trained"
          }
        >
          <option value="">{m.checkin_skip()}</option>
          <option value="rest">{m.checkin_rest()}</option>
          <option value="trained">{m.checkin_trained()}</option>
        </select>
      </label>
      <p className="text-stone-300">{m.checkin_scale()}</p>
      <div className="grid grid-cols-2 gap-3">
        {ratings.map((field) => (
          <label key={field} className="flex min-w-0 flex-col justify-end">
            {metricLabels[field]()}
            <select
              name={field}
              className={fieldStyle}
              defaultValue={e?.[field] ?? ""}
            >
              <option value="">{m.checkin_skip()}</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <fieldset className="grid min-w-0 grid-cols-2 gap-3">
        <legend className="pb-2 font-semibold">{m.checkin_sleep()}</legend>
        <label>
          {m.checkin_hours()}
          <input
            type="number"
            min={0}
            max={24}
            className={fieldStyle}
            name="hours"
            defaultValue={duration == null ? "" : Math.floor(duration / 60)}
          />
        </label>
        <label>
          {m.checkin_minutes()}
          <input
            type="number"
            min={0}
            max={59}
            className={fieldStyle}
            name="minutes"
            defaultValue={duration == null ? "" : duration % 60}
          />
        </label>
      </fieldset>
      <MeasurementFields review={review} field="restingHrBpm" />
      <MeasurementFields review={review} field="rmssdMs" />
    </>
  );
}

// Keep private inputs in the open form only, outside shared queries, mutation
// caches, search params and local storage. Closing the disclosure unmounts it.
function CheckInPanel() {
  const [formKey, setFormKey] = useState(0);
  const [review, setReview] = useState<RecoveryReview>();
  const [busy, setBusy] = useState(true);
  const [issue, setIssue] = useState<string>();
  const [status, setStatus] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    let active = true;
    void recoveryReview(null)
      .then(
        (value) => {
          if (active) setReview(value);
        },
        () => {
          if (active) setIssue("error");
        },
      )
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function run(request: () => Promise<RecoveryReview>, success?: string) {
    if (busy) return;
    setStatus(undefined);
    setIssue(undefined);
    setBusy(true);
    try {
      const result = await request();
      setReview(result);
      setFormKey((key) => key + 1);
      setStatus(success);
      setDirty(false);
      setDeleting(false);
    } catch (error) {
      setIssue(String(error));
    } finally {
      setBusy(false);
    }
  }

  function go(date: string | null) {
    void run(() => recoveryReview(date));
  }
  if (!review)
    return busy ? (
      <p role="status">{m.common_loading()}</p>
    ) : (
      <div role="alert">
        <p>{m.checkin_error()}</p>
        <Button variant="outline" onClick={() => go(null)}>
          {m.common_retry()}
        </Button>
      </div>
    );

  const stale = issue === "stale_checkin";
  return (
    <div className="space-y-3 pb-2 text-sm">
      <p className="text-stone-300">{m.checkin_privacy()}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1">
          {m.checkin_date()}
          <input
            type="date"
            disabled={busy || dirty}
            min="0001-01-29"
            max={review.today}
            className={fieldStyle}
            value={review.localDate}
            onChange={(event) => {
              const field = event.currentTarget;
              if (field.validity.valid && field.value) go(field.value);
            }}
          />
        </label>
        {review.localDate !== review.today && (
          <Button
            variant="outline"
            disabled={busy || dirty}
            onClick={() => go(null)}
          >
            {m.today_page_title()}
          </Button>
        )}
      </div>
      <form
        key={formKey}
        autoComplete="off"
        onChange={() => {
          setDirty(true);
          setDeleting(false);
          setStatus(undefined);
          if (!stale) setIssue(undefined);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const entry = readEntry(new FormData(event.currentTarget));
          void run(() => saveRecoveryEntry(review, entry), m.checkin_saved());
        }}
      >
        <fieldset className="grid min-w-0 gap-3" disabled={busy || stale}>
          <EntryFields review={review} />
          <Button type="submit" disabled={!dirty}>
            {m.checkin_save()}
          </Button>
        </fieldset>
      </form>
      {busy && <p role="status">{m.common_loading()}</p>}
      {status && !busy && (
        <p role="status" className="font-semibold">
          {status}
        </p>
      )}
      {issue && (
        <p role="alert" className="text-amber-200">
          {stale
            ? m.checkin_stale()
            : issue === "invalid_checkin"
              ? m.checkin_invalid()
              : m.checkin_error()}
        </p>
      )}
      {(dirty || stale) && (
        <Button
          type="button"
          disabled={busy}
          variant="outline"
          onClick={() => go(review.localDate)}
        >
          {m.checkin_discard()}
        </Button>
      )}
      {review.entry &&
        !stale &&
        !dirty &&
        (deleting ? (
          <div className="space-y-2">
            <p>{m.checkin_delete_hint()}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setDeleting(false)}
              >
                {m.checkin_cancel()}
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(
                    () => deleteRecoveryEntry(review),
                    m.checkin_deleted(),
                  )
                }
              >
                {m.checkin_confirm()}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => setDeleting(true)}
          >
            {m.checkin_delete()}
          </Button>
        ))}
      {!dirty && !busy && !stale && (
        <RecoveryHistory key={review.localDate} review={review} onSelect={go} />
      )}
    </div>
  );
}

export function DailyCheckIn() {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="panel mt-4"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="text-brand cursor-pointer py-3 font-semibold">
        {m.checkin_title()}
      </summary>
      {open && <CheckInPanel />}
    </details>
  );
}
