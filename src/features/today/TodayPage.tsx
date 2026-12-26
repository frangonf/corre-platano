import { useState } from "react";
import { formatDecimal } from "@/lib/locale";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { type ActivityListItem } from "@/lib/activity-library";
import { achievementLabel, type TrackingDashboard } from "@/lib/tracking";
import {
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  Route,
  Trophy,
  Settings,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  formatDistance,
  formatDuration,
  formatSport,
} from "@/features/activities/format";
import {
  adjustmentCandidates,
  reservedDay,
  reviewablePlans,
} from "@/features/planner/reschedule";
import { DailyFocus } from "./DailyFocus";
import type { Plan, PlannerCalendar, PlanningContext } from "@/lib/planner";
import { DailyCheckIn } from "./DailyCheckIn";
import { WeekReview } from "./WeekReview";
import { localDateOffset, formatLocalDate } from "@/lib/date";
import {
  DAY_KIND_LABELS,
  LOAD_METHOD_LABELS,
  type DailySeries,
  type LoadMethod,
  type MetricsApi,
  type RecentActivitySummary,
} from "@/lib/tauri-metrics";
import { m } from "@/paraglide/messages.js";

type TodayPageProps = {
  dashboard?: TrackingDashboard | undefined;
  latest?: ActivityListItem | undefined;
  extrasUnavailable?: boolean;
  firstVisit?: boolean;
  onImport?: () => void;
  importing?: boolean;
  importFailed?: boolean;
  api: MetricsApi;
  method?: LoadMethod;
  schedule?: PlanningContext | null | undefined;
  calendar?: PlannerCalendar | undefined;
  upcomingPlans?: Plan[];
  onMethodChange?: (method: LoadMethod) => void;
};

export function TodayPage({
  api,
  dashboard,
  latest,
  extrasUnavailable,
  firstVisit,
  onImport,
  importing,
  importFailed,
  method = "hr-reserve-trimp",
  calendar,
  schedule,
  upcomingPlans = [],
  onMethodChange,
}: TodayPageProps) {
  const [showStats, setShowStats] = useState(method === "session-rpe");
  const series = useQuery({
    queryKey: ["daily-series", method],
    queryFn: () => api.dailySeries(method),
    networkMode: "always",
  });
  const recentActivities = useQuery({
    queryKey: ["recent-activity-summary"],
    queryFn: () => api.recentActivitySummary(),
    networkMode: "always",
  });

  if (series.isPending || recentActivities.isPending) {
    return (
      <section className="flex flex-1 flex-col justify-center py-16">
        <p role="status">{m.today_page_loading()}</p>
      </section>
    );
  }
  if (series.isError) {
    return (
      <section className="flex flex-1 flex-col justify-center py-16">
        <h1 className="text-3xl font-black">{m.today_page_title()}</h1>
        <h2 className="mt-2 text-lg font-semibold">{m.today_load_error()}</h2>
        <p className="mt-2 text-stone-400">{m.common_error_generic()}</p>
        <details className="mt-2 text-sm text-stone-400">
          <summary>{m.common_technical_details()}</summary>
          <pre>{String(series.error)}</pre>
        </details>
        <Button
          className="mt-4 w-fit"
          variant="outline"
          onClick={() => void series.refetch()}
        >
          {m.common_retry()}
        </Button>
      </section>
    );
  }

  if (
    firstVisit &&
    onImport &&
    series.data.rows.length === 0 &&
    recentActivities.data?.activityCount === 0
  ) {
    return (
      <section className="workspace-page max-w-xl">
        <h1 className="page-title">{m.today_page_title()}</h1>
        <div className="session-hero bg-brand mt-4 rounded-3xl p-6 text-stone-950">
          <img
            src="/brand/correplatano-mascot.webp"
            alt=""
            className="mb-3 size-28 max-w-full object-contain"
          />
          <h2 className="max-w-sm text-3xl font-black tracking-tight">
            {m.ux_welcome()}
          </h2>
          <p className="mt-2 text-sm leading-6">{m.ux_first_description()}</p>
          <Button
            className="mt-5 w-full bg-stone-950 text-white hover:bg-stone-800"
            disabled={importing}
            onClick={onImport}
          >
            {importing ? m.activities_import_progress() : m.ux_first_import()}
          </Button>
        </div>
        {importFailed && (
          <p role="alert" className="mt-3 text-red-200">
            {m.ux_first_failed()}
          </p>
        )}
        <p className="mt-5 text-sm text-stone-300">{m.ux_first_privacy()}</p>
        <Link to="/plan" className="action-row mt-2">
          <CalendarDays aria-hidden="true" />
          {m.ux_plan_next()}
          <ChevronRight className="ml-auto" aria-hidden="true" />
        </Link>
        <Link to="/settings/profile" className="action-row">
          <Settings aria-hidden="true" />
          {m.ux_optional_profile()}
          <ChevronRight className="ml-auto" aria-hidden="true" />
        </Link>
        <Link
          to="/settings"
          search={{ section: "data" }}
          className="action-row"
        >
          {m.settings_workspace_restore_button()}
          <ChevronRight className="ml-auto" aria-hidden="true" />
        </Link>
        <DailyCheckIn />
      </section>
    );
  }

  const today = localDateOffset(0);
  const due = upcomingPlans
    .filter((p) => p.status === "planned" && !p.actuals.length)
    .sort(
      (a, b) =>
        a.localDate.localeCompare(b.localDate) ||
        (a.localTime || "24:00").localeCompare(b.localTime || "24:00"),
    );
  const next = due[0];
  const recorded = calendar?.actualActivities.filter(
    (a) => a.localDate === today && a.origin !== "manual",
  );
  const possible = recorded?.find(
    (a) =>
      !a.linkedPlanId &&
      due.some((p) => p.localDate === today && p.sport === a.sport),
  );
  const review =
    possible ??
    (next?.localDate !== today
      ? recorded?.find((a) => a.sessionRpe == null)
      : undefined);
  const outstanding =
    calendar &&
    schedule !== null &&
    (schedule
      ? adjustmentCandidates(calendar, today, schedule)
      : reviewablePlans(calendar, today))[0];
  const goal = dashboard?.goalProgress.find((g) => g.goal.cadence === "weekly");
  const formatGoal =
    goal?.goal.measure === "distance" ? formatDistance : formatDuration;
  const period = recentActivities.data;
  const best = period
    ? dashboard?.achievements
        .filter(
          (a) =>
            a.localDate >= period.startDate && a.localDate <= period.endDate,
        )
        .sort((a, b) => b.localDate.localeCompare(a.localDate))[0]
    : undefined;
  const data = series.data;
  const current = data.rows.at(-1);
  const week = data.rows.slice(-7);
  const hasLoad =
    !data.seededFromZero ||
    data.rows.some((row) => row.dayKind === "full" || row.load > 0);
  const hasPartialHistory = data.rows.some(
    (row) => row.dayKind === "known_partial",
  );

  return (
    <section className="workspace-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title">{m.today_page_title()}</h1>
        <Link
          className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-yellow-300"
          to="/plan"
          search={{ tab: "progress" }}
        >
          {m.planner_tab_progress()}
          <ArrowUpRight aria-hidden="true" size={16} />
        </Link>
      </div>
      {extrasUnavailable && (
        <p role="status" className="mt-2 text-sm text-amber-200">
          {m.ux_today_partial()}
        </p>
      )}
      {review ? (
        <Link
          className="session-hero bg-brand mt-3 rounded-3xl p-5 text-stone-950 sm:p-7"
          to="/activities/$activityId"
          params={{ activityId: review.activityId }}
        >
          <div className="eyebrow flex items-center gap-2">
            <Route size={16} aria-hidden="true" />
            {possible ? m.focus_match() : m.focus_logged()}
          </div>
          <h2 className="mt-3 text-3xl font-black tracking-tight">
            {formatSport(review.sport)} ·{" "}
            {formatDuration(review.durationSeconds)}
          </h2>
          {review.distanceM != null && (
            <p className="mt-1 font-medium">
              {formatDistance(review.distanceM)}
            </p>
          )}
          <span className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-2xl bg-stone-950 px-4 py-2 text-sm font-bold text-white">
            {possible ? m.focus_review() : m.v_effort()}{" "}
            <ArrowUpRight size={16} aria-hidden="true" />
          </span>
        </Link>
      ) : next ? (
        <Link
          to="/plan"
          search={{ planId: next.id, day: next.localDate }}
          className="session-hero bg-brand @container relative isolate mt-3 overflow-hidden rounded-3xl p-5 text-stone-950 sm:p-7"
        >
          <div className="relative z-10 max-w-[72%] @max-[15rem]:max-w-full">
            <div className="eyebrow flex flex-wrap items-center gap-1">
              <CalendarDays size={16} aria-hidden="true" />
              <span>
                {next.localDate === today
                  ? m.focus_today()
                  : m.today_upcoming_title()}
              </span>
            </div>
            <p className="mt-1 text-sm">
              {formatLocalDate(next.localDate)} ·{" "}
              {next.localTime || m.today_plan_any_time()}
            </p>
            <h2 className="mt-3 text-3xl leading-tight font-black tracking-tight">
              {next.title || formatSport(next.sport)}
            </h2>
            <p className="mt-1 font-medium">
              {[
                next.title ? formatSport(next.sport) : null,
                next.targetDurationSeconds
                  ? m.today_plan_duration_min({
                      minutes: Math.round(next.targetDurationSeconds / 60),
                    })
                  : null,
                next.targetDistanceM
                  ? formatDistance(next.targetDistanceM)
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <span className="mt-4 inline-flex min-h-11 max-w-full items-center gap-2 rounded-2xl bg-stone-950 px-4 py-2 text-sm font-bold wrap-anywhere text-white">
              {reservedDay(next.localDate, schedule ?? undefined)
                ? m.schedule_blocked()
                : m.ux_view_session()}
              <ArrowUpRight size={16} aria-hidden="true" />
            </span>
          </div>
          <img
            className="absolute right-0 bottom-5 w-[32%] max-w-48 -rotate-6 @max-[15rem]:hidden"
            alt=""
            src="/brand/correplatano-mascot.webp"
          />
        </Link>
      ) : calendar && !outstanding ? (
        <Link
          to="/plan"
          search={{ day: today }}
          className="session-hero panel mt-3"
        >
          <p className="text-sm text-stone-300">
            {reservedDay(today, schedule ?? undefined)
              ? m.schedule_blocked()
              : m.focus_open()}
          </p>
          <span className="text-brand mt-1 flex min-h-11 items-center gap-2 font-semibold">
            {m.ux_plan_next()} <ArrowUpRight size={16} aria-hidden="true" />
          </span>
        </Link>
      ) : null}
      {calendar && (
        <DailyFocus schedule={schedule} calendar={calendar} key={today} />
      )}
      {outstanding && (
        <Link
          to="/plan"
          search={{ planId: outstanding.id, day: outstanding.localDate }}
          className={
            review || next
              ? "action-row text-sm"
              : "panel action-row mt-3 text-sm"
          }
        >
          <CalendarDays
            aria-hidden="true"
            className="text-brand shrink-0"
            size={18}
          />
          <span>
            <strong className="block">
              {outstanding.localDate >= today ? (
                m.schedule_conflict({
                  title: outstanding.title || formatSport(outstanding.sport),
                  date: formatLocalDate(outstanding.localDate),
                })
              ) : (
                <>
                  {m.v_review({ day: formatLocalDate(outstanding.localDate) })}{" "}
                  · {outstanding.title || formatSport(outstanding.sport)}
                </>
              )}
            </strong>
            <span className="text-stone-300">
              {outstanding.localDate >= today
                ? m.ux_view_session()
                : m.week_review_plan()}
            </span>
          </span>
          <ChevronRight className="ml-auto shrink-0" aria-hidden="true" />
        </Link>
      )}
      {goal && (
        <Link className="panel mt-5" to="/plan" search={{ tab: "progress" }}>
          <p className="eyebrow text-stone-300">
            {m.tracking_goal_summary_label({
              sport: formatSport(goal.sport),
              repeats: goal.goal.cadence,
            })}
          </p>
          <p className="mt-2 text-xl font-bold">
            {m.tracking_goal_progress_value({
              value: formatGoal(goal.value),
              target: formatGoal(goal.target),
            })}
          </p>
          <progress
            className="mt-3 block h-2 w-full overflow-hidden rounded-full accent-yellow-300"
            aria-label={m.ux_week_progress()}
            max={goal.target}
            value={Math.min(goal.value, goal.target)}
          />
          {goal.missingActivityCount > 0 && (
            <p className="mt-2 text-xs text-amber-200">
              {m.tracking_goal_coverage_partial({
                count: goal.missingActivityCount,
                sport: formatSport(goal.sport),
                measure:
                  goal.goal.measure === "distance"
                    ? m.common_measure_distance()
                    : m.common_measure_duration(),
              })}
            </p>
          )}
        </Link>
      )}
      <DailyCheckIn />
      <WeekReview schedule={schedule} day={today} calendar={calendar} />
      <details
        className="border-divider mt-4 border-t py-2"
        open={showStats || recentActivities.isError}
        onToggle={(event) => setShowStats(event.currentTarget.open)}
      >
        <summary className="text-brand font-semibold">
          {m.focus_stats()}
        </summary>
        {latest && (
          <>
            <h2 className="mt-6 text-lg font-bold">{m.ux_latest()}</h2>
            <Link
              className="action-row"
              to="/activities/$activityId"
              params={{ activityId: latest.id }}
            >
              <Route aria-hidden="true" className="text-brand shrink-0" />
              <span>
                <strong>
                  {formatSport(latest.sport)} ·{" "}
                  {formatDistance(latest.distanceM)}
                </strong>
                <span className="block text-sm text-stone-300">
                  {formatLocalDate(latest.localDate)} ·{" "}
                  {formatDuration(latest.timerSeconds)}
                </span>
              </span>
              <ChevronRight aria-hidden="true" className="ml-auto shrink-0" />
            </Link>
            <Link
              to="/coach"
              search={{ activity: latest.id }}
              className="action-row text-sm font-semibold text-yellow-300"
            >
              {m.ux_ask_activity()}
              <ArrowUpRight aria-hidden="true" size={16} />
            </Link>
          </>
        )}

        {best && (
          <Link
            to="/activities/$activityId"
            params={{ activityId: best.activityId }}
            className="action-row"
          >
            <Trophy className="text-brand shrink-0" aria-hidden="true" />
            <span>
              {achievementLabel(best)}
              <span className="block text-sm text-stone-300">
                {formatSport(best.sport)} · {formatLocalDate(best.localDate)}
              </span>
            </span>
            <ChevronRight className="ml-auto shrink-0" aria-hidden="true" />
          </Link>
        )}

        {recentActivities.isError ? (
          <div className="mt-8 max-w-xl rounded-3xl border border-red-300/20 bg-red-300/[0.04] p-6">
            <h2 className="text-lg font-bold">{m.today_recent_error()}</h2>
            <p className="mt-2 text-sm text-stone-400">
              {m.common_error_generic()}
            </p>
            <details className="mt-2 text-xs text-stone-400">
              <summary>{m.common_technical_details()}</summary>
              <pre>{String(recentActivities.error)}</pre>
            </details>
            <Button
              className="mt-4"
              variant="outline"
              onClick={() => void recentActivities.refetch()}
            >
              {m.common_retry()}
            </Button>
          </div>
        ) : (
          <RecentActivityStats summary={recentActivities.data} />
        )}

        {data.rows.length === 0 ? (
          <div className="mt-8 max-w-xl rounded-3xl border border-white/10 bg-white/[0.035] p-6">
            <h2 className="text-lg font-bold">{m.today_empty_title()}</h2>
            <p className="mt-2 text-sm leading-6 text-stone-400">
              {latest ? m.ux_missing_load() : m.today_empty_hint()}
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Button asChild>
                <Link to="/settings/profile">
                  {m.today_empty_profile_link()}
                </Link>
              </Button>
              <Button variant="outline" asChild>
                <Link to="/activities">{m.today_empty_activities_link()}</Link>
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div
              role="group"
              aria-label={m.today_load_method_group_label()}
              className="mt-8 flex max-w-full flex-wrap gap-2"
            >
              {(Object.keys(LOAD_METHOD_LABELS) as LoadMethod[]).map(
                (option) => (
                  <Button
                    key={option}
                    variant={method === option ? "default" : "outline"}
                    onClick={() => onMethodChange?.(option)}
                  >
                    {LOAD_METHOD_LABELS[option]}
                  </Button>
                ),
              )}
            </div>

            {!hasLoad ? (
              <p className="panel mt-4 text-sm">
                {method === "hr-reserve-trimp"
                  ? m.training_no_hr()
                  : m.training_no_rpe()}
              </p>
            ) : (
              <>
                <div className="mt-6 grid gap-3 sm:grid-cols-3">
                  <TrendCard
                    label={m.today_trend_ctl()}
                    value={current?.ctl}
                    unit={m.today_unit_au()}
                  />
                  <TrendCard
                    label={m.today_trend_atl()}
                    value={current?.atl}
                    unit={m.today_unit_au()}
                  />
                  <TrendCard
                    label={m.today_trend_tsb()}
                    value={current?.tsb}
                    unit={m.today_unit_au()}
                  />
                </div>

                <div className="mt-6 rounded-3xl border border-white/10 bg-white/[0.035] p-6">
                  <h2 className="text-sm font-semibold text-stone-300">
                    {m.today_training_load_title()}
                  </h2>
                  <Sparkline series={week} />
                  <ul className="mt-3 flex flex-wrap gap-2 text-xs text-stone-400">
                    <li>{m.today_days_tracked({ count: data.rows.length })}</li>
                    {current ? (
                      <>
                        <li>·</li>
                        <li>
                          {m.today_day_kind_current({
                            kind: DAY_KIND_LABELS[current.dayKind],
                          })}
                        </li>
                      </>
                    ) : null}
                    {hasPartialHistory ? (
                      <>
                        <li>·</li>
                        <li>{m.today_partial_history()}</li>
                      </>
                    ) : null}
                  </ul>
                  <details className="mt-4 text-xs text-stone-400">
                    <summary>{m.common_technical_details()}</summary>
                    <p className="mt-2">{m.today_load_definition()}</p>
                  </details>
                </div>
              </>
            )}
            {method === "hr-reserve-trimp" ? (
              <Link
                to="/settings/profile"
                className="mt-4 inline-flex w-fit items-center gap-2 text-sm text-yellow-300 hover:underline"
              >
                <Settings className="size-4" aria-hidden="true" />
                {m.today_profile_link()}
              </Link>
            ) : null}
          </>
        )}
      </details>
    </section>
  );
}

function RecentActivityStats({ summary }: { summary: RecentActivitySummary }) {
  return (
    <section className="mt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold">{m.today_recent_title()}</h2>
        <p className="text-sm text-stone-400">
          {m.today_recent_activity_count({ count: summary.activityCount })}
        </p>
      </div>
      <p className="mt-1 text-xs text-stone-400">
        {m.today_recent_period({
          start: formatLocalDate(summary.startDate),
          end: formatLocalDate(summary.endDate),
        })}
      </p>

      {summary.sports.length === 0 ? (
        <p className="mt-4 text-sm text-stone-400">{m.today_recent_empty()}</p>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {summary.sports.map((sport) => (
            <article key={sport.sport} className="panel">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="font-bold">{formatSport(sport.sport)}</h3>
                <span className="text-xs text-stone-400">
                  {m.today_recent_activity_count({
                    count: sport.activityCount,
                  })}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-xs text-stone-400">
                    {m.today_sport_distance()}
                  </dt>
                  <dd className="mt-1 font-semibold">
                    {formatDistance(sport.distanceM)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-stone-400">
                    {m.today_sport_duration()}
                  </dt>
                  <dd className="mt-1 font-semibold">
                    {formatDuration(sport.durationSeconds)}
                  </dd>
                </div>
              </dl>
              {sport.missingDistanceCount > 0 ||
              sport.missingDurationCount > 0 ? (
                <p className="mt-3 text-xs text-amber-200/80">
                  {[
                    sport.missingDistanceCount > 0
                      ? m.today_sport_missing_distance({
                          count: sport.missingDistanceCount,
                        })
                      : null,
                    sport.missingDurationCount > 0
                      ? m.today_sport_missing_duration({
                          count: sport.missingDurationCount,
                        })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function TrendCard({
  label,
  value,
  unit,
}: {
  label: string;
  value: number | undefined;
  unit: string;
}) {
  return (
    <article className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
      <h2 className="text-xs font-semibold text-stone-400">{label}</h2>
      <p className="mt-3 text-3xl font-black">
        {value === undefined ? "—" : formatDecimal(value, 1)}
        <span className="ml-2 text-sm font-medium text-stone-400">{unit}</span>
      </p>
    </article>
  );
}

function Sparkline({ series }: { series: DailySeries["rows"] }) {
  if (series.length < 2) {
    return (
      <p className="mt-4 text-sm text-stone-400">
        {m.today_trend_unavailable()}
      </p>
    );
  }
  const width = 560;
  const height = 96;
  const loads = series.map((row) => row.load);
  const max = Math.max(...loads, 1);
  const points = series
    .map((row, index) => {
      const x = (index / (series.length - 1)) * width;
      const y = height - (row.load / max) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="mt-4 h-24 w-full"
      role="img"
      aria-label={m.today_daily_load_chart_label({ count: series.length })}
      preserveAspectRatio="none"
    >
      <polyline
        points={points}
        fill="none"
        stroke="rgb(250 204 21)"
        strokeWidth="3"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}
