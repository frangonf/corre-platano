import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { Link } from "@tanstack/react-router";
import {
  formatDistance,
  formatDuration,
  formatSport,
} from "@/features/activities/format";
import { formatLocalDateWithYear } from "@/lib/date";
import { m } from "@/paraglide/messages.js";
type Comparison = { id: string; date: string; pace: number; metres: number };
type Report = {
  sport: string;
  days: [string, number][];
  active: number;
  priorActive: number;
  distance: number | null;
  priorDistance: number | null;
  subject: Comparison | null;
  baseline: number | null;
  evidence: Comparison[];
  splits: { ordinal: number; metres: number; pace: number }[];
};
export function Insights({
  day,
  activity,
}: {
  day: string;
  activity?: { id: string; sport: string };
}) {
  const [choice, select] = useState("running");
  const sport = activity?.sport ?? choice;
  const [selected, pick] = useState("");
  const [open, expand] = useState(false);
  const result = useQuery({
    queryKey: ["activities", "insights", sport, day, activity?.id],
    queryFn: () =>
      invoke<Report>("training_insights", {
        sport,
        day,
        activityId: activity?.id ?? null,
      }),
    enabled: isTauri() && open,
  });
  if (!isTauri() || !["running", "walking"].includes(sport)) return null;
  const r = result.data;
  const longest = r?.splits.reduce((max, l) => Math.max(max, l.pace), 1) ?? 1;
  return (
    <details
      onToggle={(event) => expand(event.currentTarget.open)}
      className="panel my-4"
    >
      <summary className="text-brand font-semibold">{m.rd_patterns()}</summary>
      {!activity && (
        <div className="mb-3 flex flex-wrap gap-2">
          {["running", "walking"].map((s) => (
            <button
              key={s}
              onClick={() => {
                pick("");
                select(s);
              }}
              aria-pressed={s === sport}
              className="aria-pressed:bg-brand min-h-11 rounded-xl border border-white/15 px-3 text-sm font-bold aria-pressed:text-black"
            >
              {formatSport(s)}
            </button>
          ))}
        </div>
      )}
      {result.isError ? (
        <button className="action-row" onClick={() => void result.refetch()}>
          {m.common_retry()}
        </button>
      ) : !r ? (
        <p>{m.common_loading()}</p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm">
            {m.rd_recent_days({ days: r.active, before: r.priorActive })}
          </p>
          <div className="grid grid-flow-col grid-rows-7 gap-1">
            {r.days.map(([date, count]) => (
              <button
                key={date}
                type="button"
                aria-label={m.rd_date_count({ date, count })}
                aria-pressed={selected === date}
                onClick={() => pick(date)}
                className={`min-h-8 rounded-md aria-pressed:ring-2 aria-pressed:ring-white ${count > 1 ? "bg-yellow-200" : count ? "bg-amber-500" : "bg-stone-800"}`}
              />
            ))}
          </div>
          <p role="status" className="text-sm">
            {selected
              ? m.rd_date_count({
                  date: formatLocalDateWithYear(selected),
                  count: r.days.find(([d]) => d === selected)?.[1] ?? 0,
                })
              : m.rd_calendar_dates({ first: r.days[0]![0], last: day })}
          </p>
          <p>
            {m.rd_period_distance({
              now: formatDistance(r.distance),
              before: formatDistance(r.priorDistance),
            })}
          </p>
          {r.subject && (
            <Link
              className="action-row text-brand"
              to="/activities/$activityId"
              params={{ activityId: r.subject.id }}
            >
              {formatLocalDateWithYear(r.subject.date)} ·{" "}
              {m.rd_pace({ value: formatDuration(r.subject.pace) })} ↗
            </Link>
          )}
          <p className="font-bold">
            {r.baseline
              ? m.rd_median({
                  value: formatDuration(r.baseline),
                  count: r.evidence.length,
                })
              : m.rd_need_baseline()}
          </p>
          <p className="text-sm text-stone-300">{m.rd_limits()}</p>
          {!!r.evidence.length && (
            <details>
              <summary>{m.rd_evidence()}</summary>
              {r.evidence.map((e) => (
                <Link
                  className="action-row"
                  to="/activities/$activityId"
                  params={{ activityId: e.id }}
                  key={e.id}
                >
                  {formatLocalDateWithYear(e.date)} · {formatDistance(e.metres)}{" "}
                  · {m.rd_pace({ value: formatDuration(e.pace) })}
                </Link>
              ))}
            </details>
          )}
          {r.splits.length > 0 && (
            <div>
              <h3 className="font-bold">{m.rd_lap_pace()}</h3>
              {r.splits.map((l) => (
                <div key={l.ordinal} className="my-2 text-sm">
                  <span>
                    {m.rd_split({ n: l.ordinal + 1 })} ·{" "}
                    {formatDistance(l.metres)} ·{" "}
                    {m.rd_pace({ value: formatDuration(l.pace) })}
                  </span>
                  <meter
                    aria-label={m.rd_split({ n: l.ordinal + 1 })}
                    min={0}
                    max={longest}
                    value={l.pace}
                    className="block h-3 w-full"
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </details>
  );
}
