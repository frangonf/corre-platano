import { useState } from "react";
import { Button } from "@/components/ui/button";
import { rangesOf, type RecordedInterval } from "@/lib/tauri-execution";
import { m } from "@/paraglide/messages.js";
import type { IntervalSelection } from "./ExecutionReview";
import { formatDuration } from "./format";

export type BoundaryDraft = {
  intervals: RecordedInterval[];
  matches: (number | null)[];
};

type Action = "split" | "move" | "merge";
// Preserve unaffected assignments. A split keeps the first half assigned.
// Merging removes the second interval and explicitly clears its assignment.
function change(
  draft: BoundaryDraft,
  index: number,
  action: Action,
  at: number,
) {
  const ranges = rangesOf(draft.intervals);
  const [start, end] = ranges[index]!;
  if (action === "split") {
    ranges.splice(index, 1, [start, at], [at, end]);
  } else {
    const nextEnd = ranges[index + 1]![1];
    if (action === "merge") ranges.splice(index, 2, [start, nextEnd]);
    else ranges.splice(index, 2, [start, at], [at, nextEnd]);
  }
  const matches = draft.matches.map((i) => {
    if (i == null || i <= index || action === "move") return i;
    if (action === "split") return i + 1;
    return i === index + 1 ? null : i - 1;
  });
  return { ranges, matches };
}

export function BoundaryEditor({
  draft,
  disabled,
  onEdit,
  onUndo,
  onSelectInterval,
}: IntervalSelection & {
  draft: BoundaryDraft;
  disabled: boolean;
  onEdit: (edit: ReturnType<typeof change>) => void;
  onUndo: (() => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const [mode, setMode] = useState<Action>("split");
  const [value, setValue] = useState<string>();
  const { intervals } = draft;
  const index = Math.min(selected, intervals.length - 1);
  const current = intervals[index]!;
  const next = intervals[index + 1];
  const adjacent = next && current.endSeconds === next.startSeconds;
  const action = adjacent ? mode : "split";
  const start = current.startSeconds;
  const end = action === "split" ? current.endSeconds : next!.endSeconds;
  const at =
    value ??
    String(
      action === "move" ? current.endSeconds : Math.floor((start + end) / 2),
    );
  const valid =
    Number.isInteger(Number(at)) &&
    Number(at) > start &&
    Number(at) < end &&
    (action !== "move" || Number(at) !== current.endSeconds);
  return (
    <details
      className="border-divider my-2 border-y"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="text-brand cursor-pointer py-3 font-semibold">
        {m.execution_boundaries()}
      </summary>
      {open && (
        <fieldset
          className="grid min-w-0 gap-3 pb-3 text-stone-300"
          disabled={disabled}
        >
          <p>{m.execution_boundary_hint()}</p>
          <label className="grid gap-1">
            {m.execution_segment()}
            <select
              className="min-h-11 w-full min-w-0 rounded-xl bg-stone-950 px-2 text-stone-100"
              value={index}
              onChange={(e) => {
                setSelected(Number(e.target.value));
                setValue(undefined);
              }}
            >
              {intervals.map((interval, i) => (
                <option key={i} value={i}>
                  {i + 1} · {formatDuration(interval.startSeconds)}–
                  {formatDuration(interval.endSeconds)}
                </option>
              ))}
            </select>
          </label>
          {onSelectInterval && (
            <button
              type="button"
              className="text-brand min-h-11 font-semibold"
              onClick={() => onSelectInterval(current)}
            >
              {m.execution_locate()}
            </button>
          )}
          <label className="grid gap-1">
            {m.execution_action()}
            <select
              className="min-h-11 w-full min-w-0 rounded-xl bg-stone-950 px-2 text-stone-100"
              value={action}
              onChange={(e) => {
                setMode(e.target.value as Action);
                setValue(undefined);
              }}
            >
              <option value="split">{m.execution_split()}</option>
              <option value="move" disabled={!adjacent}>
                {m.execution_move()}
              </option>
              <option value="merge" disabled={!adjacent}>
                {m.execution_merge()}
              </option>
            </select>
          </label>
          {action !== "merge" && (
            <>
              <label className="grid gap-1">
                {m.execution_boundary_time()}
                <input
                  type="number"
                  step={1}
                  min={start + 1}
                  max={end - 1}
                  value={at}
                  className="min-h-11 min-w-0 rounded-xl bg-stone-950 px-3 text-stone-100"
                  onChange={(e) => setValue(e.target.value)}
                />
              </label>
              {end - start > 1 && (
                <div>
                  <input
                    type="range"
                    className="accent-brand w-full"
                    aria-label={m.execution_adjust_boundary()}
                    min={start + 1}
                    max={end - 1}
                    step={1}
                    value={at}
                    onChange={(e) => setValue(e.target.value)}
                  />
                  <div className="flex justify-between tabular-nums">
                    <span>{formatDuration(start)}</span>
                    <strong className="text-brand">
                      {formatDuration(Number(at))}
                    </strong>
                    <span>{formatDuration(end)}</span>
                  </div>
                </div>
              )}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={action !== "merge" && !valid}
              onClick={() => {
                onEdit(change(draft, index, action, Number(at)));
                setValue(undefined);
              }}
            >
              {m.execution_preview()}
            </Button>
            {onUndo && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setValue(undefined);
                  onUndo();
                }}
              >
                {m.execution_undo_boundary()}
              </Button>
            )}
          </div>
        </fieldset>
      )}
    </details>
  );
}
