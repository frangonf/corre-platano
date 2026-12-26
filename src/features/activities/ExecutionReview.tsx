import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  type Assessment,
  type Execution,
  previewWorkoutIntervals,
  rangesOf,
  type IntervalRange,
  type ExecutionStep,
  type RecordedInterval,
  saveWorkoutExecution,
  workoutExecution,
} from "@/lib/tauri-execution";
import { formatDecimal } from "@/lib/locale";
import { m } from "@/paraglide/messages.js";
import { BoundaryEditor, type BoundaryDraft } from "./BoundaryEditor";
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
    interval.source === "edited"
      ? m.execution_edited()
      : interval.source === "device" && interval.lapOrdinal != null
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

function TargetResult({
  step,
  result,
  interval,
}: {
  step: ExecutionStep;
  result: Assessment;
  interval: RecordedInterval;
}) {
  const delta =
    result.delta == null ? null : formatDecimal(result.delta, 1, true);
  return (
    <div className="mt-2 text-stone-300">
      {delta != null && (
        <p>
          {m.execution_delta({
            value:
              step.targetKind === "duration"
                ? m.common_seconds({ value: delta })
                : m.common_metres({ value: delta }),
          })}
        </p>
      )}
      {step.intensityKind && (
        <p>
          {result.observedSeconds != null && result.inRangeSeconds != null
            ? m.execution_in_range({
                inside: formatDuration(result.inRangeSeconds),
                observed: formatDuration(result.observedSeconds),
                total: formatDuration(interval.timerSeconds),
              })
            : m.execution_range_unknown()}
        </p>
      )}
    </div>
  );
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
  const { steps, assignments } = execution;
  const [editing, setEditing] = useState<number>();
  const [draft, setDraft] = useState<BoundaryDraft>(() => ({
    intervals: execution.intervals,
    matches: assignments.map((a) => a.interval),
  }));
  const [undo, setUndo] = useState<BoundaryDraft[]>([]);
  const { intervals, matches } = draft;
  const boundaryChanged = intervals !== execution.intervals;
  const save = useMutation({
    networkMode: "always",
    mutationFn: () =>
      saveWorkoutExecution(
        activityId,
        execution.revision,
        matches,
        boundaryChanged ? rangesOf(intervals) : undefined,
      ),
    onSuccess: onSaved,
  });
  const preview = useMutation({
    networkMode: "always",
    mutationFn: ({
      ranges,
    }: {
      ranges: IntervalRange[];
      matches: (number | null)[];
    }) => previewWorkoutIntervals(activityId, execution.revision, ranges),
    onSuccess: (updated, vars) => {
      setUndo((prev) => [...prev.slice(-9), draft]);
      setDraft({ intervals: updated, matches: vars.matches });
      save.reset();
    },
  });
  const stale = [preview.error, save.error].some(
    (e) => String(e) === "stale_execution",
  );
  const busy = save.isPending || preview.isPending || stale;
  const changed =
    boundaryChanged ||
    matches.some((value, i) => value !== assignments[i]?.interval);
  const selected = matches.filter((value) => value != null);
  const conflict = selected.some(
    (index, i) => i > 0 && index <= selected[i - 1]!,
  );

  return (
    <>
      {execution.phoneGps && (
        <p className="mb-2 text-amber-200">{m.activities_phone_estimate()}</p>
      )}
      {execution.watchConflict && (
        <p className="mb-2 text-amber-200">{m.execution_watch_conflict()}</p>
      )}
      {!execution.snapshotAtLink && (
        <p className="mb-2 text-amber-200">{m.execution_legacy()}</p>
      )}
      <p className="text-stone-300">
        {execution.saved && !changed ? m.execution_saved() : m.execution_hint()}
      </p>
      <BoundaryEditor
        draft={draft}
        disabled={busy}
        onSelectInterval={onSelectInterval}
        onEdit={(change) => preview.mutate(change)}
        onUndo={
          undo.length
            ? () => {
                setDraft(undo.at(-1)!);
                setUndo(undo.slice(0, -1));
                preview.reset();
                save.reset();
              }
            : undefined
        }
      />
      {preview.isPending && <p role="status">{m.common_loading()}</p>}
      {preview.isError && !stale && (
        <div role="alert" className="mb-3 text-amber-200">
          {m.execution_boundary_error()}{" "}
          <button
            type="button"
            className="min-h-11 font-semibold"
            onClick={() => preview.reset()}
          >
            {m.execution_discard_preview()}
          </button>
        </div>
      )}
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
            match !== assignment.interval ||
            (boundaryChanged && interval?.source === "edited")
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
              {interval && !changed && execution.assessments?.[index] && (
                <TargetResult
                  step={step}
                  interval={interval}
                  result={execution.assessments[index]}
                />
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
                  disabled={busy}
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
                    disabled={busy}
                    value={match ?? ""}
                    onChange={(event) => {
                      const value = event.target.value;
                      const next = [...matches];
                      next[index] = value === "" ? null : Number(value);
                      setDraft({ ...draft, matches: next });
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
      {(save.isError || stale) && (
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
            disabled={busy || conflict || preview.isError}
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
          reload={reload}
        />
      )}
    </>
  );
}
