import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { formatLocalDateWithYear } from "@/lib/date";
import { formatDistance, formatSport } from "@/features/activities/format";
import type { Scenario } from "@/features/planner/training-block";
import { m } from "@/paraglide/messages.js";

function formatTime(seconds: number) {
  const minutes = Math.round(seconds / 60);
  return seconds > 0 && minutes === 0
    ? m.v_under_minute()
    : m.rd_year_hours({
        hours: Math.floor(minutes / 60),
        minutes: minutes % 60,
      });
}
type Season = {
  year: number;
  count: number;
  manual: number;
  days: number;
  seconds: number;
  metres: number;
  missingTime: number;
  missingDistance: number;
  longest: [string, string, number] | null;
};
type Period = {
  start: string;
  end: string;
  seconds: number;
  count: number;
  gaps: number;
};
type History = { seasons: Season[]; recent: Period; best: Period | null };
function PeriodSummary({ period }: { period: Period }) {
  return (
    <p className="text-sm">
      {formatLocalDateWithYear(period.start)} –{" "}
      {formatLocalDateWithYear(period.end)} ·{" "}
      {m.v_sessions({ n: period.count })} ·{" "}
      {period.gaps
        ? m.v_missing_clock({ n: period.gaps })
        : formatTime(period.seconds)}
    </p>
  );
}
export function Seasons({
  day,
  draft,
}: {
  day: string;
  draft: ((scenario: Scenario) => void) | undefined;
}) {
  const [open, expand] = useState(false);
  const [sport, pick] = useState("running");
  const [weeks, span] = useState(4);
  const [minutes, duration] = useState(30);
  const [sessions, frequency] = useState(3);
  const { data, error, refetch } = useQuery({
    queryKey: ["activities", "history", day, sport, weeks],
    queryFn: () => invoke<History>("training_history", { sport, day, weeks }),
    enabled: open && isTauri(),
    networkMode: "always",
  });
  if (!isTauri()) return null;
  const target = minutes * sessions * weeks * 60;
  const maxDays =
    data?.seasons.reduce((max, item) => Math.max(max, item.days), 1) ?? 1;
  const field = "block w-full rounded-xl bg-stone-950 px-3";
  return (
    <details
      onToggle={(e) => expand(e.currentTarget.open)}
      className="panel my-4"
    >
      <summary className="text-brand font-bold">{m.v_history()}</summary>
      <div className="my-3 flex flex-wrap gap-2">
        {["running", "walking"].map((s) => (
          <Button
            key={s}
            onClick={() => pick(s)}
            variant={sport === s ? "default" : "outline"}
            aria-pressed={sport === s}
          >
            {formatSport(s)}
          </Button>
        ))}
      </div>
      <p className="mb-4 text-sm text-stone-300">{m.v_scope()}</p>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className="min-w-0">
          <h3 className="mb-2 font-bold">{m.v_years()}</h3>
          {error ? (
            <Button onClick={() => void refetch()}>{m.common_retry()}</Button>
          ) : !data ? (
            <p role="status">{m.common_loading()}</p>
          ) : !data.seasons.length ? (
            <p>{m.v_empty()}</p>
          ) : (
            <div className="max-h-[34rem] space-y-3 overflow-auto">
              {data.seasons.map((s) => (
                <article
                  key={s.year}
                  className="space-y-2 rounded-2xl bg-stone-950 p-4"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="text-2xl font-black text-yellow-300">
                      {s.year}
                    </h4>
                    <strong>{m.v_days({ n: s.days })}</strong>
                  </div>
                  <div
                    aria-hidden="true"
                    className="h-2 overflow-hidden rounded-full bg-stone-800"
                  >
                    <div
                      className="h-full rounded-full bg-teal-300"
                      style={{
                        width: (100 * s.days) / maxDays + "%",
                      }}
                    />
                  </div>
                  <p>
                    {m.v_sessions({ n: s.count })} ·{" "}
                    {m.v_manual({ n: s.manual })}
                  </p>
                  <p>
                    {s.missingTime
                      ? m.v_missing_clock({ n: s.missingTime })
                      : formatTime(s.seconds)}{" "}
                    ·{" "}
                    {s.missingDistance
                      ? m.v_missing_dist({ n: s.missingDistance })
                      : formatDistance(s.metres)}
                  </p>
                  {s.longest && (
                    <Link
                      className="action-row text-sm text-yellow-300"
                      to="/activities/$activityId"
                      params={{ activityId: s.longest[0] }}
                    >
                      {m.v_long({
                        day: formatLocalDateWithYear(s.longest[1]),
                        km: formatDistance(s.longest[2]),
                      })}
                    </Link>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
        <section className="min-w-0 space-y-3 rounded-2xl bg-teal-950 p-4">
          <h3 className="text-xl font-black">{m.v_scenario()}</h3>
          <label className="block text-sm">
            {m.v_weeks()}
            <select
              className={field}
              value={weeks}
              onChange={(e) => span(Number(e.target.value))}
            >
              {[4, 8, 12, 16, 24].map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            {m.v_frequency()}
            <select
              className={field}
              value={sessions}
              onChange={(e) => frequency(Number(e.target.value))}
            >
              {[1, 2, 3].map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            {m.v_session_time({ n: minutes })}
            <input
              type="range"
              min={5}
              max={180}
              step={5}
              value={minutes}
              onChange={(e) => duration(Number(e.target.value))}
              className="block w-full"
            />
          </label>
          <p className="text-lg font-bold">
            {m.v_total({
              week: formatTime(minutes * sessions * 60),
              total: formatTime(target),
            })}
          </p>
          {data && (
            <>
              <h4 className="font-bold">{m.v_recent()}</h4>
              <PeriodSummary period={data.recent} />
              {data.best && (
                <>
                  <h4 className="font-bold">{m.v_peak()}</h4>
                  <PeriodSummary period={data.best} />
                </>
              )}
              <p role="status" className="rounded-xl bg-black/30 p-3 text-sm">
                {!data.recent.count || data.recent.gaps
                  ? m.v_incomplete()
                  : target > data.recent.seconds
                    ? m.v_more_time({
                        delta: formatTime(target - data.recent.seconds),
                      })
                    : m.v_less_time({
                        delta: formatTime(data.recent.seconds - target),
                      })}
              </p>
            </>
          )}
          <p className="text-sm">{m.v_assumptions()}</p>
          {draft && weeks <= 8 && (
            <Button
              onClick={() => draft({ sport, minutes, weeks, sessions })}
              className="w-full"
            >
              {m.v_draft()}
            </Button>
          )}
        </section>
      </div>
    </details>
  );
}
