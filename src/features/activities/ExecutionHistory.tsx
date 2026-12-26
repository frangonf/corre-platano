import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatLocalDateWithYear } from "@/lib/date";
import { m } from "@/paraglide/messages.js";
import { PairedWork, type Comparison } from "./PairedWork";
import { formatDuration } from "./format";

type Summary = {
  activityId: string;
  localDate: string;
  phoneGps?: boolean;
  matchedWork: number;
  totalWork: number;
  paceSecondsPerKm: number | null;
  firstPace: number | null;
  lastPace: number | null;
  sessionRpe: number | null;
  comparison: Comparison | null;
};

type History = {
  current: Summary;
  earlier: Summary[];
  similar: Summary[];
  spread: { count: number; low: number; high: number; median: number } | null;
} | null;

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
      {row.phoneGps && (
        <p className="text-amber-200">{m.activities_phone_estimate()}</p>
      )}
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
      {row.sessionRpe != null && (
        <p className="mt-2 text-stone-300">
          {m.ux_rpe({ value: row.sessionRpe })}
        </p>
      )}
      {row.comparison && (
        <PairedWork data={row.comparison} total={row.totalWork} />
      )}
    </li>
  );
}

export function ExecutionHistory({
  activityId,
  revision,
  reload,
}: {
  activityId: string;
  revision: string;
  reload?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const history = useQuery({
    queryKey: ["workout-execution-history", activityId, revision],
    queryFn: () =>
      invoke<History>("workout_execution_history", {
        activityId,
        expectedRevision: revision,
      }),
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
          <div>
            <p className="text-stone-300">
              {m.execution_history_unavailable()}
            </p>
            {reload && (
              <Button
                type="button"
                className="mt-2"
                variant="outline"
                onClick={reload}
              >
                {m.common_retry()}
              </Button>
            )}
          </div>
        ) : (
          <>
            <p className="text-stone-300">{m.execution_history_scope()}</p>
            {[
              history.data.current,
              ...history.data.earlier,
              ...(history.data.similar ?? []),
            ].some((row) => row.phoneGps) && (
              <p className="mt-2 text-amber-200">
                {m.activities_phone_comparison()}
              </p>
            )}
            {history.data.spread && (
              <p className="mt-3 font-semibold">
                {m.execution_spread({
                  count: history.data.spread.count,
                  low: pace(history.data.spread.low),
                  high: pace(history.data.spread.high),
                  median: pace(history.data.spread.median),
                })}
              </p>
            )}
            <p className="mt-2 text-stone-300">
              {m.execution_compare_caution()}
            </p>
            <ol className="divide-divider divide-y">
              <WorkSummary current row={history.data.current} />
              {history.data.earlier.map((row) => (
                <WorkSummary key={row.activityId} current={false} row={row} />
              ))}
            </ol>
            {history.data.earlier.length === 0 && (
              <p className="text-stone-300">{m.execution_history_empty()}</p>
            )}
            {history.data.similar?.length > 0 && (
              <section className="border-divider mt-3 border-t pt-3">
                <h4 className="font-bold">{m.execution_similar()}</h4>
                <p className="mt-1 text-stone-300">
                  {m.execution_similar_scope()}
                </p>
                <ol className="divide-divider divide-y">
                  {history.data.similar.map((row) => (
                    <WorkSummary
                      key={row.activityId}
                      current={false}
                      row={row}
                    />
                  ))}
                </ol>
              </section>
            )}
          </>
        ))}
    </details>
  );
}
