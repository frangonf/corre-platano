import { Temporal } from "temporal-polyfill";
import type { PlanningContext, PlannerCalendar } from "@/lib/planner";
import {
  adjustmentCandidates,
  reservedDay,
  reviewablePlans,
} from "@/features/planner/reschedule";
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
  missingEffort: number;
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
    outcome:
      | "linked"
      | "skipped"
      | "completedWithoutLink"
      | "possibleMatch"
      | "alreadyAssigned"
      | "dueToday"
      | "unrecorded";
    targetMetres: number | null;
    actualMetres: number | null;
    targetSeconds: number | null;
    actualSeconds: number | null;
  }[];
};
type ReviewCalendar = {
  schedule?: PlanningContext | null | undefined;
  calendar?: PlannerCalendar | undefined;
};
export function WeekReview({
  day,
  calendar,
  schedule,
}: { day: string } & ReviewCalendar) {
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
  const data = result.data;
  if (!data || (!data.sports.length && !data.plans.length)) return null;
  const card = (
    <ReviewCard data={data} calendar={calendar} schedule={schedule} />
  );
  return calendar ? (
    <details className="border-divider mt-4 border-t pt-2">
      <summary className="text-brand font-semibold">
        {m.focus_week()}
        <span className="mt-1 block text-sm font-normal text-stone-300">
          {m.rd_active({
            days: data.activeDays.filter(Boolean).length,
            total: data.activeDays.length,
          })}
        </span>
      </summary>
      {card}
    </details>
  ) : (
    card
  );
}
export function ReviewCard({
  data,
  calendar,
  schedule,
}: { data: Review } & ReviewCalendar) {
  if (!data.sports.length && !data.plans.length) return null;
  const nextMonday = Temporal.PlainDate.from(data.start)
    .add({ days: 7 })
    .toString();
  const review =
    calendar && schedule !== null
      ? schedule
        ? adjustmentCandidates(calendar, data.end, schedule).filter(
            (p) => p.localDate < data.end,
          )
        : reviewablePlans(calendar, data.end)
      : [];
  const completed = data.plans.filter(
    (p) => p.outcome === "linked" || p.outcome === "completedWithoutLink",
  ).length;
  const skipped = data.plans.filter((p) => p.outcome === "skipped").length;
  const check = data.plans.filter(
    (p) =>
      p.outcome === "possibleMatch" ||
      p.outcome === "alreadyAssigned" ||
      p.outcome === "unrecorded",
  );
  const possible = check.find((p) => p.outcome === "possibleMatch");
  const unlinked = calendar?.actualActivities
    .filter(
      (a) =>
        !a.linkedPlanId &&
        a.localDate >= data.start &&
        a.localDate <= data.end &&
        (a.sport === "running" || a.sport === "walking"),
    )
    .map((a) => a.localDate)
    .sort()
    .at(-1);
  return (
    <section aria-label={m.rd_week()} className="panel mt-5 space-y-3">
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
      {data.plans.length > 0 && (
        <div className="border-divider border-t pt-3">
          <h3 className="text-sm font-bold">
            {m.week_plan_count({
              linked: data.plans.filter((p) => p.linked > 0).length,
              total: data.plans.length,
            })}
          </h3>
          <p className="mt-1 text-sm text-stone-300">
            {m.week_outcomes({ done: completed, skipped, check: check.length })}
          </p>
          {possible && (
            <Link
              className="action-row text-brand text-sm"
              to="/plan"
              search={{ planId: possible.id, day: possible.date }}
            >
              {m.week_match_first()}
            </Link>
          )}
          {data.plans.map((p) => {
            const plan = calendar?.plans.find((item) => item.id === p.id);
            const pending =
              p.outcome === "unrecorded" &&
              review.some(
                (item) => item.id === p.id && item.localDate === p.date,
              );
            const reserved = reservedDay(p.date, schedule ?? undefined);
            const detail = {
              linked: () => m.rd_linked({ count: p.linked }),
              skipped: m.week_skipped_label,
              completedWithoutLink: m.week_manual_complete,
              possibleMatch: m.rd_link_plan,
              alreadyAssigned: m.week_assigned,
              dueToday: reserved ? m.schedule_blocked : m.week_planned_today,
              unrecorded: pending
                ? m.week_review_plan
                : reserved
                  ? m.schedule_blocked
                  : m.week_no_record,
            }[p.outcome]();
            return (
              <Link
                className="border-divider mt-2 block min-h-11 border-t py-2 text-sm"
                to="/plan"
                search={{ planId: p.id, day: p.date }}
                key={p.id}
              >
                <strong className="block wrap-anywhere">
                  {formatLocalDate(p.date)} ·{" "}
                  {plan?.title || formatSport(p.sport)} ↗
                </strong>
                <span
                  className={
                    pending ? "text-brand font-semibold" : "text-stone-300"
                  }
                >
                  {detail}
                </span>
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
            );
          })}
        </div>
      )}
      {data.missingEffort > 0 && (
        <p className="text-sm text-stone-300">
          {m.week_missing_effort({ count: data.missingEffort })}
        </p>
      )}
      {data.unlinked > 0 && (
        <Link
          className="action-row text-brand"
          to="/plan"
          search={{ day: unlinked ?? data.end }}
        >
          {m.rd_unlinked({ count: data.unlinked })}
        </Link>
      )}
      <Link
        className="bg-brand flex min-h-12 items-center justify-center rounded-xl p-3 text-center font-bold text-stone-950 hover:bg-yellow-200"
        to="/plan"
        search={{ day: nextMonday }}
      >
        {m.week_next({ date: formatLocalDate(nextMonday) })}
      </Link>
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
