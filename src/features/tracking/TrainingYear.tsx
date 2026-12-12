import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { Link } from "@tanstack/react-router";
import { formatDistance, formatSport } from "@/features/activities/format";
import { formatLocalDateWithYear } from "@/lib/date";
import { formattingLocale } from "@/lib/locale";
import { m } from "@/paraglide/messages.js";
import { Button } from "@/components/ui/button";
type YearReport = {
  months: number[];
  sessions: number;
  days: number;
  metres: number | null;
  seconds: number | null;
  milestone: number | null;
  highlights: [string, string, number][];
};
export function TrainingYear() {
  const [now] = useState(() => new Date().getFullYear());
  const [year, setYear] = useState(now);
  const [sport, select] = useState("running");
  const [open, expand] = useState(false);
  const { data: r, isError } = useQuery({
    queryKey: ["activities", "year", year, sport],
    queryFn: () => invoke<YearReport>("training_year", { year, sport }),
    enabled: isTauri() && open,
  });
  if (!isTauri()) return null;
  return (
    <details
      onToggle={(e) => expand(e.currentTarget.open)}
      className="panel my-4"
    >
      <summary className="text-brand font-semibold">{m.rd_year()}</summary>
      <div className="my-3 flex items-center justify-between">
        <Button
          variant="outline"
          aria-label={m.rd_previous_year()}
          disabled={year <= 1900}
          onClick={() => setYear(year - 1)}
        >
          ←
        </Button>
        <h2 className="text-3xl font-black">{year}</h2>
        <Button
          variant="outline"
          aria-label={m.rd_next_year()}
          disabled={year >= now}
          onClick={() => setYear(year + 1)}
        >
          →
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        {["running", "walking"].map((s) => (
          <Button
            variant={s === sport ? "default" : "outline"}
            aria-pressed={s === sport}
            key={s}
            onClick={() => select(s)}
          >
            {formatSport(s)}
          </Button>
        ))}
      </div>
      {!r ? (
        <p role="status">
          {isError ? m.common_error_generic() : m.common_loading()}
        </p>
      ) : r.sessions === 0 ? (
        <p className="mt-4">{m.rd_year_empty()}</p>
      ) : (
        <>
          <div className="my-4 flex items-center gap-2 rounded-2xl bg-yellow-300 p-3 text-stone-950">
            <img
              className="w-20 motion-safe:animate-[bounce_1s_ease-in-out_2]"
              alt=""
              src="/brand/correplatano-mascot.webp"
            />
            <div>
              <h3 className="text-xl font-black">
                {m.rd_milestone({ count: r.milestone ?? 1 })}
              </h3>
              <p>{m.rd_annual_stats({ sessions: r.sessions, days: r.days })}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-4 text-2xl font-bold">
            {r.metres !== null && <span>{formatDistance(r.metres)}</span>}
            {r.seconds !== null && (
              <span>
                {m.rd_year_hours({
                  hours: Math.floor(r.seconds / 3600),
                  minutes: Math.floor((r.seconds % 3600) / 60),
                })}
              </span>
            )}
          </div>
          {(r.metres === null || r.seconds === null) && (
            <p className="text-sm text-stone-300">{m.rd_annual_gaps()}</p>
          )}
          <ol className="my-5 flex items-end gap-0.5 text-center text-xs">
            {r.months.map((n, i) => {
              const month = new Date(year, i, 1);
              return (
                <li
                  key={i}
                  className="min-w-0 flex-1"
                  aria-label={m.rd_month_count({
                    month: month.toLocaleString(formattingLocale(), {
                      month: "long",
                    }),
                    count: n,
                  })}
                >
                  {n}
                  <div
                    className="my-1 rounded-t bg-yellow-300"
                    style={{ height: (96 * n) / Math.max(...r.months, 1) }}
                  />
                  {month.toLocaleString(formattingLocale(), {
                    month: "narrow",
                  })}
                </li>
              );
            })}
          </ol>
          {r.highlights.length > 0 && (
            <>
              <h3 className="font-bold">{m.rd_longest()}</h3>
              {r.highlights.map(([activityId, date, d]) => (
                <Link
                  className="action-row"
                  key={activityId}
                  to="/activities/$activityId"
                  params={{ activityId }}
                >
                  {formatLocalDateWithYear(date)}
                  <strong className="text-brand">{formatDistance(d)} ↗</strong>
                </Link>
              ))}
            </>
          )}
        </>
      )}
    </details>
  );
}
