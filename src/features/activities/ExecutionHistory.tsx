import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatLocalDateWithYear } from "@/lib/date";
import { m } from "@/paraglide/messages.js";
import { formatDuration } from "./format";

type Summary = {
  activityId: string;
  localDate: string;
  matchedWork: number;
  totalWork: number;
  paceSecondsPerKm: number | null;
  firstPace: number | null;
  lastPace: number | null;
};

type History = { current: Summary; earlier: Summary[] } | null;

function pace(seconds: number | null) {
  return seconds == null
    ? m.chart_point_pace_unavailable()
    : m.common_pace_compact({ value: formatDuration(seconds) });
}

function WorkSummary({ row, current }: { row: Summary; current: boolean }) {
  const date = formatLocalDateWithYear(row.localDate);
  return (
    <li className="min-w-0 pb-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        {current ? (
          <strong className="py-3">
            {m.execution_history_current({ date })}
          </strong>
        ) : (
          <Link
            className="text-brand inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
            to="/activities/$activityId"
            params={{ activityId: row.activityId }}
          >
            {date}
          </Link>
        )}
        <span className="text-stone-300">
          {m.execution_history_matches({
            count: row.matchedWork,
            total: row.totalWork,
          })}
        </span>
      </div>
      <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-2 tabular-nums">
        <div>
          <dt className="text-xs text-stone-400">
            {m.chart_summary_mean_pace()}
          </dt>
          <dd className="font-bold">{pace(row.paceSecondsPerKm)}</dd>
        </div>
        <div>
          <dt className="text-xs text-stone-400">
            {m.execution_history_first()}
          </dt>
          <dd>{pace(row.firstPace)}</dd>
        </div>
        <div>
          <dt className="text-xs text-stone-400">
            {m.execution_history_last()}
          </dt>
          <dd>{pace(row.lastPace)}</dd>
        </div>
      </dl>
    </li>
  );
}

export function ExecutionHistory({
  activityId,
  revision,
}: {
  activityId: string;
  revision: string;
}) {
  const [open, setOpen] = useState(false);
  const history = useQuery({
    queryKey: ["workout-execution-history", activityId, revision],
    queryFn: () => invoke<History>("workout_execution_history", { activityId }),
    enabled: open,
    networkMode: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  return (
    <details
      className="border-divider mt-3 border-t text-sm wrap-anywhere"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="text-brand cursor-pointer py-3 font-semibold">
        {m.execution_history()}
      </summary>
      {open &&
        (history.isPending || history.isFetching ? (
          <p role="status">{m.common_loading()}</p>
        ) : history.isError ? (
          <div role="alert">
            <p className="mb-2 text-amber-200">{m.execution_history_error()}</p>
            <Button
              type="button"
              variant="outline"
              onClick={() => void history.refetch()}
            >
              {m.common_retry()}
            </Button>
          </div>
        ) : !history.data ? (
          <p className="text-stone-300">{m.execution_history_unavailable()}</p>
        ) : (
          <>
            <p className="text-stone-300">{m.execution_history_scope()}</p>
            <ol className="divide-divider divide-y">
              <WorkSummary current row={history.data.current} />
              {history.data.earlier.map((row) => (
                <WorkSummary key={row.activityId} current={false} row={row} />
              ))}
            </ol>
            {history.data.earlier.length === 0 && (
              <p className="text-stone-300">{m.execution_history_empty()}</p>
            )}
          </>
        ))}
    </details>
  );
}
