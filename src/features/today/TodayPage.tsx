import { formatDecimal } from "@/lib/locale";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Settings } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  formatDistance,
  formatDuration,
  formatSport,
} from "@/features/activities/format";
import type { Plan } from "@/lib/planner";
import { formatLocalDate } from "@/lib/date";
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
  api: MetricsApi;
  method?: LoadMethod;
  upcomingPlans?: Plan[];
  onMethodChange?: (method: LoadMethod) => void;
};

export function TodayPage({
  api,
  method = "hr-reserve-trimp",
  upcomingPlans = [],
  onMethodChange,
}: TodayPageProps) {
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

  const planned = upcomingPlans.filter((plan) => plan.status === "planned");
  const data = series.data;
  const current = data.rows.at(-1);
  const week = data.rows.slice(-7);
  const hasPartialHistory = data.rows.some(
    (row) => row.dayKind === "known_partial",
  );

  return (
    <section className="flex flex-1 flex-col justify-center py-16 sm:py-24">
      <h1 className="text-5xl leading-none font-black sm:text-6xl">
        {m.today_page_title()}
      </h1>

      {planned.length > 0 && (
        <div className="mt-8 max-w-xl rounded-3xl border border-yellow-300/20 bg-yellow-300/[0.06] p-6">
          <h2 className="text-lg font-bold">{m.today_upcoming_title()}</h2>
          <div className="mt-3 space-y-3">
            {planned.map((plan) => (
              <Link
                key={plan.id}
                to="/plan"
                search={{ planId: plan.id }}
                className="block rounded-2xl border border-white/10 bg-stone-950/60 p-4"
              >
                <span className="font-semibold">
                  {plan.title || m.common_activity()}
                </span>
                <span className="mt-1 block text-sm text-stone-400">
                  {formatLocalDate(plan.localDate)} ·{" "}
                  {plan.localTime || m.today_plan_any_time()}
                  {plan.targetDurationSeconds
                    ? ` · ${m.today_plan_duration_min({
                        minutes: Math.round(plan.targetDurationSeconds / 60),
                      })}`
                    : ""}
                </span>
              </Link>
            ))}
          </div>
        </div>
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
          <img
            src="/brand/correplatano-mascot.webp"
            alt=""
            className="mb-4 size-28 object-contain"
          />
          <h2 className="text-lg font-bold">{m.today_empty_title()}</h2>
          <p className="mt-2 text-sm leading-6 text-stone-400">
            {m.today_empty_hint()}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button asChild>
              <Link to="/settings/profile">{m.today_empty_profile_link()}</Link>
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
            className="mt-8 flex w-fit gap-2"
          >
            {(Object.keys(LOAD_METHOD_LABELS) as LoadMethod[]).map((option) => (
              <Button
                key={option}
                variant={method === option ? "default" : "outline"}
                onClick={() => onMethodChange?.(option)}
              >
                {LOAD_METHOD_LABELS[option]}
              </Button>
            ))}
          </div>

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
    </section>
  );
}

function RecentActivityStats({ summary }: { summary: RecentActivitySummary }) {
  return (
    <section className="mt-8 max-w-3xl rounded-3xl border border-white/10 bg-white/[0.035] p-6">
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
            <article
              key={sport.sport}
              className="rounded-2xl border border-white/10 bg-stone-950/50 p-4"
            >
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
