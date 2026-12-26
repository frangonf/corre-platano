import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  type Execution,
  type ExecutionStep,
  type RecordedInterval,
  saveWorkoutExecution,
  workoutExecution,
} from "@/lib/tauri-execution";
import { m } from "@/paraglide/messages.js";
import { ExecutionHistory } from "./ExecutionHistory";
import { formatDistance, formatDuration } from "./format";

function target(step: ExecutionStep) {
  const goal =
    step.targetKind === "duration"
      ? formatDuration(step.targetValue)
      : m.common_metres({ value: step.targetValue });
  const { intensityKind: kind, intensityLow: low, intensityHigh: high } = step;
  if (!kind || low == null || high == null) return goal;
  const intensity =
    kind === "pace"
      ? m.common_pace_compact({
          value: formatDuration(low) + "–" + formatDuration(high),
        })
      : kind === "heartRate"
        ? m.chart_point_heart_rate({ value: [low, high].join("–") })
        : m.execution_zone({ zone: low });
  return goal + " · " + intensity;
}

function source(interval: RecordedInterval) {
  const label =
    interval.source === "device" && interval.lapOrdinal != null
      ? m.execution_device_lap({ number: interval.lapOrdinal + 1 })
      : interval.source === "lap" && interval.lapOrdinal != null
        ? m.activities_lap_number({ number: interval.lapOrdinal + 1 })
        : m.execution_samples();
  return (
    label +
    " · " +
    formatDuration(interval.startSeconds) +
    "–" +
    formatDuration(interval.endSeconds)
  );
}

function recorded(interval: RecordedInterval) {
  return [
    formatDuration(interval.timerSeconds),
    formatDistance(interval.distanceM),
    interval.paceSecondsPerKm == null
      ? m.chart_point_pace_unavailable()
      : m.common_pace_compact({
          value: formatDuration(interval.paceSecondsPerKm),
        }),
    interval.heartRateBpm == null
      ? m.chart_point_heart_rate_unavailable()
      : m.chart_point_heart_rate({ value: Math.round(interval.heartRateBpm) }),
  ].join(" · ");
}

export type IntervalSelection = {
  onSelectInterval?: ((interval: RecordedInterval) => void) | undefined;
};

export function ExecutionReview({
  activityId,
  planId,
  onSelectInterval,
}: IntervalSelection & {
  activityId: string;
  planId: string;
}) {
  const [requested, setRequested] = useState(false);
  const client = useQueryClient();
  const queryKey = ["workout-execution", activityId, planId];
  const review = useQuery({
    queryKey,
    queryFn: () => workoutExecution(activityId),
    enabled: requested,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: "always",
  });
  const reload = () => void review.refetch();

  return (
    <details
      className="text-sm"
      onToggle={(event) => {
        if (event.currentTarget.open) setRequested(true);
      }}
    >
      <summary className="text-brand cursor-pointer py-3 font-semibold">
        {m.execution_review()}
      </summary>
      {requested &&
        (review.isFetching || review.isPending ? (
          <p role="status">{m.common_loading()}</p>
        ) : review.isError ? (
          <div role="alert">
            <p className="mb-2 text-amber-200">{m.execution_load_error()}</p>
            <Button variant="outline" onClick={reload}>
              {m.common_retry()}
            </Button>
          </div>
        ) : !review.data || review.data.planId !== planId ? (
          <p className="text-stone-300">{m.execution_unavailable()}</p>
        ) : (
          <IntervalEditor
            key={review.data.revision}
            activityId={activityId}
            execution={review.data}
            onSelectInterval={onSelectInterval}
            reload={reload}
            onSaved={(saved) => {
              client.setQueryData(queryKey, saved);
              void client.invalidateQueries({
                queryKey: ["workout-execution-history"],
              });
            }}
          />
        ))}
    </details>
  );
}

function IntervalEditor({
  activityId,
  execution,
  reload,
  onSaved,
  onSelectInterval,
}: IntervalSelection & {
  activityId: string;
  execution: Execution;
  reload: () => void;
  onSaved: (saved: Execution) => void;
}) {
  const { intervals, steps, assignments } = execution;
  const [editing, setEditing] = useState<number>();
  const [matches, setMatches] = useState(() =>
    assignments.map((a) => a.interval),
  );
  const save = useMutation({
    networkMode: "always",
    mutationFn: () =>
      saveWorkoutExecution(activityId, execution.revision, matches),
    onSuccess: onSaved,
  });
  const stale = save.isError && String(save.error) === "stale_execution";
  const changed = matches.some(
    (value, i) => value !== assignments[i]?.interval,
  );
  const selected = matches.filter((value) => value != null);
  const conflict = selected.some(
    (index, i) => i > 0 && index <= selected[i - 1]!,
  );

  return (
    <>
      {execution.watchConflict && (
        <p className="mb-2 text-amber-200">{m.execution_watch_conflict()}</p>
      )}
      {!execution.snapshotAtLink && (
        <p className="mb-2 text-amber-200">{m.execution_legacy()}</p>
      )}
      <p className="text-stone-300">
        {execution.saved && !changed ? m.execution_saved() : m.execution_hint()}
      </p>
      <ol className="divide-divider divide-y">
        {steps.map((step, index) => {
          const number = index + 1;
          const role = {
            warmup: m.v_warm,
            work: m.v_work,
            recovery: m.v_recover,
            cooldown: m.v_cool,
          }[step.role]();
          const assignment = assignments[index]!;
          const match = matches[index];
          const interval = match == null ? undefined : intervals[match];
          const confidence =
            match !== assignment.interval
              ? m.execution_changed()
              : {
                  device: m.execution_device,
                  likely: m.execution_likely,
                  uncertain: m.execution_uncertain,
                  unmatched: execution.saved
                    ? m.execution_confirmed
                    : m.execution_unmatched,
                  confirmed: m.execution_confirmed,
                }[assignment.confidence]();
          return (
            <li key={index} className="min-w-0 pt-3 pb-2">
              <h3 className="flex items-baseline gap-2 font-bold">
                <span className="text-brand">
                  {String(number).padStart(2, "0")}
                </span>
                {role}
              </h3>
              <p className="mt-1 text-stone-300">
                {m.execution_target({ value: target(step) })}
              </p>
              {interval ? (
                <button
                  type="button"
                  disabled={!onSelectInterval || stale}
                  className="mt-2 block min-h-11 w-full rounded-xl bg-white/5 px-3 py-2 text-left enabled:hover:bg-white/10"
                  onClick={() => onSelectInterval?.(interval)}
                >
                  <span className="block text-xs text-stone-300">
                    {source(interval)}
                  </span>
                  <span className="mt-1 block font-semibold">
                    {recorded(interval)}
                  </span>
                  {onSelectInterval && (
                    <span className="text-brand mt-1 block text-xs font-semibold">
                      {m.execution_highlight({ number })}
                    </span>
                  )}
                </button>
              ) : (
                <p className="mt-2 font-semibold">{m.execution_no_match()}</p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-x-2">
                <span
                  className={
                    assignment.confidence === "uncertain" &&
                    match === assignment.interval
                      ? "text-amber-200"
                      : "text-stone-400"
                  }
                >
                  {confidence}
                </span>
                <button
                  type="button"
                  className="text-brand min-h-11 font-semibold"
                  aria-expanded={editing === index}
                  disabled={save.isPending || stale}
                  onClick={() =>
                    setEditing(editing === index ? undefined : index)
                  }
                >
                  {m.execution_change({ number })}
                </button>
              </div>
              {editing === index && (
                <label className="grid gap-1 pb-2 text-stone-300">
                  {m.execution_select({ number })}
                  <select
                    className="min-h-11 w-full min-w-0 rounded-xl bg-stone-950 px-2 text-stone-100"
                    disabled={save.isPending || stale}
                    value={match ?? ""}
                    onChange={(event) => {
                      const value = event.target.value;
                      const next = [...matches];
                      next[index] = value === "" ? null : Number(value);
                      setMatches(next);
                      save.reset();
                    }}
                  >
                    <option value="">{m.execution_no_match()}</option>
                    {intervals.map((option, i) => (
                      <option key={i} value={i}>
                        {source(option)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </li>
          );
        })}
      </ol>
      {conflict && (
        <p role="alert" className="mb-3 text-amber-200">
          {m.execution_conflict()}
        </p>
      )}
      {save.isError && (
        <p role="alert" className="mb-3 text-amber-200">
          {stale ? m.execution_stale() : m.execution_save_error()}
        </p>
      )}
      {stale ? (
        <Button onClick={reload}>{m.execution_reload()}</Button>
      ) : (
        (!execution.saved || changed) && (
          <Button
            className="w-full"
            disabled={save.isPending || conflict}
            onClick={() => save.mutate()}
          >
            {save.isPending ? m.ux_saving() : m.execution_save()}
          </Button>
        )
      )}
      {execution.saved && !changed && steps.some((s) => s.role === "work") && (
        <ExecutionHistory
          activityId={activityId}
          revision={execution.revision}
        />
      )}
    </>
  );
}
