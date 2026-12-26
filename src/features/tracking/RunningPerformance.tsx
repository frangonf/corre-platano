import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { isTauri } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { formatDuration } from "@/features/activities/format";
import { formatLocalDateWithYear } from "@/lib/date";
import {
  type ObservedEffort,
  type Performance,
  runningPerformance,
} from "@/lib/tauri-performance";
import { m } from "@/paraglide/messages.js";

import { CriticalSpeed } from "./CriticalSpeed";

function Evidence({ effort }: { effort: ObservedEffort }) {
  return (
    <Link
      to="/activities/$activityId"
      params={{ activityId: effort.activityId }}
      search={{
        segmentStart: effort.startSeconds,
        segmentEnd: effort.endSeconds,
      }}
      className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-1 text-sm tabular-nums"
    >
      <span className="text-brand font-semibold underline">
        {formatLocalDateWithYear(effort.localDate)}
      </span>
      <span>
        {m.common_metres({ value: Math.round(effort.metres) })} ·{" "}
        {m.common_pace_compact({
          value: formatDuration(effort.paceSecondsPerKm),
        })}
      </span>
      <span className="w-full text-xs text-stone-300">
        {formatDuration(effort.startSeconds)}–
        {formatDuration(effort.endSeconds)}
        {effort.assumedTimer && " · " + m.curve_assumed()}
      </span>
    </Link>
  );
}

function Curve({ report }: { report: Performance }) {
  const fastest = Math.min(
    ...report.points.flatMap((p) => p.efforts.map((e) => e.paceSecondsPerKm)),
  );
  return (
    <>
      <p className="mt-2 text-sm text-stone-300">
        {formatLocalDateWithYear(report.start)} –{" "}
        {formatLocalDateWithYear(report.end)} · {report.method}
      </p>
      <p className="mt-2 text-sm">
        {m.curve_coverage({
          checked: report.checked,
          total: report.available,
          eligible: report.contributing,
        })}
      </p>
      <p className="my-3 text-sm text-stone-300">{m.curve_scope()}</p>
      {!report.contributing ? (
        <p>{m.curve_empty()}</p>
      ) : (
        <>
          <p className="mb-2 text-sm text-stone-300">{m.curve_explain()}</p>
          <div className="grid gap-3 md:grid-cols-2">
            {report.points.map((point) => {
              const best = point.efforts[0];
              return (
                <article
                  key={point.seconds}
                  className="min-w-0 rounded-2xl bg-stone-950 p-3"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-bold">
                      {m.common_minutes({ value: point.seconds / 60 })}
                    </h3>
                    <span className="text-xs text-stone-300">
                      {m.curve_runs({ count: point.runs })}
                    </span>
                  </div>
                  {best ? (
                    <>
                      <div
                        aria-hidden="true"
                        className="my-2 h-1.5 overflow-hidden rounded-full bg-white/10"
                      >
                        <div
                          className="bg-brand h-full rounded-full"
                          style={{
                            width:
                              (100 * fastest) / best.paceSecondsPerKm + "%",
                          }}
                        />
                      </div>
                      <div className="divide-divider divide-y">
                        {point.efforts.map((effort) => (
                          <Evidence key={effort.activityId} effort={effort} />
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="mt-3 text-sm text-stone-400">
                      {m.curve_missing()}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
      <CriticalSpeed report={report} />
    </>
  );
}

export function RunningPerformance({ day }: { day: string }) {
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["activities", "running-performance", day],
    queryFn: () => runningPerformance(),
    enabled: open && isTauri(),
    networkMode: "always",
    refetchOnWindowFocus: false,
  });
  if (!isTauri()) return null;
  return (
    <details
      className="panel my-4"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="text-brand cursor-pointer font-bold">
        {m.curve_title()}
      </summary>
      {open &&
        (query.isError ? (
          <Button variant="outline" onClick={() => void query.refetch()}>
            {m.common_retry()}
          </Button>
        ) : query.isPending || query.isFetching ? (
          <p role="status">{m.common_loading()}</p>
        ) : (
          <Curve report={query.data} />
        ))}
    </details>
  );
}
