import { invoke, isTauri } from "@tauri-apps/api/core";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  formatDistance,
  formatDuration,
  formatSport,
} from "@/features/activities/format";
import { formatLocalDate } from "@/lib/date";
import { m } from "@/paraglide/messages.js";

export type Review = {
  start: string;
  end: string;
  activeDays: boolean[];
  unlinked: number;
  sports: {
    sport: string;
    sessions: number;
    metres: number | null;
    seconds: number | null;
    previousSessions: number;
    previousMetres: number | null;
  }[];
  plans: {
    id: string;
    date: string;
    sport: string;
    linked: number;
    targetMetres: number | null;
    actualMetres: number | null;
    targetSeconds: number | null;
    actualSeconds: number | null;
  }[];
};
export function WeekReview({ day }: { day: string }) {
  const result = useQuery({
    queryKey: ["planner-calendar", "review", day],
    queryFn: () => invoke<Review>("training_review", { onDate: day }),
    enabled: isTauri(),
  });
  if (result.isError)
    return (
      <button className="action-row" onClick={() => void result.refetch()}>
        {m.rd_retry_week()}
      </button>
    );
  return result.data ? <ReviewCard data={result.data} /> : null;
}
export function ReviewCard({ data }: { data: Review }) {
  if (!data.sports.length && !data.plans.length) return null;
  return (
    <section className="panel mt-5 space-y-3">
      <div className="flex flex-wrap justify-between gap-2">
        <h2 className="text-lg font-bold">{m.rd_week()}</h2>
        <span className="text-sm text-stone-300">
          {formatLocalDate(data.start)} – {formatLocalDate(data.end)}
        </span>
      </div>
      <div aria-hidden className="flex gap-1">
        {data.activeDays.map((active, i) => (
          <span
            key={i}
            className={
              active
                ? "bg-brand h-2 flex-1 rounded-full"
                : "h-2 flex-1 rounded-full bg-stone-700"
            }
          />
        ))}
      </div>
      <p className="text-sm">
        {m.rd_active({
          days: data.activeDays.filter(Boolean).length,
          total: data.activeDays.length,
        })}
      </p>
      {data.sports.map((row) => (
        <div className="border-divider border-t pt-2" key={row.sport}>
          <strong>
            {formatSport(row.sport)} · {row.sessions}
          </strong>
          <p className="font-semibold">
            {formatDistance(row.metres)} · {formatDuration(row.seconds)}
          </p>
          <p className="text-sm text-stone-300">
            {m.rd_previous({
              count: row.previousSessions,
              distance: formatDistance(row.previousMetres),
            })}
          </p>
        </div>
      ))}
      {data.plans.map((p) => (
        <Link
          className="border-divider block min-h-11 border-t pt-2"
          to="/plan"
          search={{ planId: p.id, day: p.date }}
          key={p.id}
        >
          <strong className="text-brand">
            {formatLocalDate(p.date)} · {formatSport(p.sport)} ↗
          </strong>
          <p>
            {p.linked ? m.rd_linked({ count: p.linked }) : m.rd_link_plan()}
          </p>
          {p.linked > 0 && p.targetMetres != null && (
            <p>
              {m.rd_actual_target({
                actual: formatDistance(p.actualMetres),
                target: formatDistance(p.targetMetres),
              })}
            </p>
          )}
          {p.linked > 0 && p.targetSeconds != null && (
            <p>
              {m.rd_actual_target({
                actual: formatDuration(p.actualSeconds),
                target: formatDuration(p.targetSeconds),
              })}
            </p>
          )}
        </Link>
      ))}
      {data.unlinked > 0 && (
        <Link
          className="action-row text-brand"
          to="/plan"
          search={{ day: data.end }}
        >
          {m.rd_unlinked({ count: data.unlinked })}
        </Link>
      )}
      <Link
        className="action-row text-brand"
        to="/coach"
        search={{ topic: "week", day: data.start }}
      >
        {m.ux_ask_week({ date: formatLocalDate(data.start) })} ↗
      </Link>
    </section>
  );
}
