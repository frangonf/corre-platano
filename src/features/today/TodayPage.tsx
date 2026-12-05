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
import {
  DAY_KIND_LABELS,
  LOAD_METHOD_LABELS,
  type DailySeries,
  type LoadMethod,
  type MetricsApi,
  type RecentActivitySummary,
} from "@/lib/tauri-metrics";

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
        <p role="status">Loading today…</p>
      </section>
    );
  }
  if (series.isError) {
    return (
      <section className="flex flex-1 flex-col justify-center py-16">
        <h1 className="text-3xl font-black">Today</h1>
        <h2 className="mt-2 text-lg font-semibold">
          Could not load your trends
        </h2>
        <p className="mt-2 text-stone-400">{String(series.error)}</p>
        <Button
          className="mt-4 w-fit"
          variant="outline"
          onClick={() => void series.refetch()}
        >
          Try again
        </Button>
      </section>
    );
  }

  const data = series.data;
  const current = data.rows.at(-1);
  const week = data.rows.slice(-7);
  const hasPartialHistory = data.rows.some(
    (row) => row.dayKind === "known_partial",
  );

  return (
    <section className="flex flex-1 flex-col justify-center py-16 sm:py-24">
      <p className="mb-4 text-sm font-semibold tracking-[0.18em] text-yellow-300 uppercase">
        Stravan&apos;t
      </p>
      <h1 className="text-5xl leading-none font-black tracking-[-0.055em] sm:text-6xl">
        Today
      </h1>

      {upcomingPlans.length > 0 && (
        <div className="mt-8 max-w-xl rounded-3xl border border-yellow-300/20 bg-yellow-300/[0.06] p-6">
          <h2 className="text-lg font-bold">Coming up</h2>
          <div className="mt-3 space-y-3">
            {upcomingPlans.map((plan) => (
              <Link
                key={plan.id}
                to="/plan"
                className="block rounded-2xl border border-white/10 bg-stone-950/60 p-4"
              >
                <span className="font-semibold">
                  {plan.title || `${plan.sport} workout`}
                </span>
                <span className="mt-1 block text-sm text-stone-400">
                  {plan.localDate} · {plan.localTime || "Any time"}
                  {plan.targetDurationSeconds
                    ? ` · ${Math.round(plan.targetDurationSeconds / 60)} min`
                    : ""}
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}

      {recentActivities.isError ? (
        <div className="mt-8 max-w-xl rounded-3xl border border-red-300/20 bg-red-300/[0.04] p-6">
          <h2 className="text-lg font-bold">
            Recent activity stats unavailable
          </h2>
          <p className="mt-2 text-sm text-stone-400">
            {String(recentActivities.error)}
          </p>
          <Button
            className="mt-4"
            variant="outline"
            onClick={() => void recentActivities.refetch()}
          >
            Try again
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
          <h2 className="text-lg font-bold">No load history yet</h2>
          <p className="mt-2 text-sm leading-6 text-stone-400">
            Import FIT activities and set your athlete profile to start the
            deterministic fitness trends.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button asChild>
              <Link to="/settings/profile">Set up your profile</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/activities">Open activities</Link>
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div
            role="group"
            aria-label="Load method"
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
            <TrendCard label="CTL · Fitness" value={current?.ctl} unit="AU" />
            <TrendCard label="ATL · Fatigue" value={current?.atl} unit="AU" />
            <TrendCard label="TSB · Form" value={current?.tsb} unit="AU" />
          </div>

          <div className="mt-6 rounded-3xl border border-white/10 bg-white/[0.035] p-6">
            <h2 className="text-sm font-semibold tracking-wide text-stone-300 uppercase">
              Training load · Last 7 days
            </h2>
            <Sparkline series={week} />
            <p className="mt-4 text-xs text-stone-500">
              Discrete 1/N recurrence (CTL 42 d, ATL 7 d). Empty days decay the
              recorded-load model without asserting rest.
            </p>
            <ul className="mt-3 flex flex-wrap gap-2 text-xs text-stone-400">
              <li>
                {data.seededFromZero ? "Zero-history seed" : "Owner seed"}
              </li>
              <li>·</li>
              <li>
                {data.rows.length} day{data.rows.length === 1 ? "" : "s"}{" "}
                tracked
              </li>
              {current ? (
                <>
                  <li>·</li>
                  <li>Today: {DAY_KIND_LABELS[current.dayKind]}</li>
                </>
              ) : null}
              {hasPartialHistory ? (
                <>
                  <li>·</li>
                  <li>Partial history</li>
                </>
              ) : null}
            </ul>
          </div>

          {method === "hr-reserve-trimp" ? (
            <Link
              to="/settings/profile"
              className="mt-4 inline-flex w-fit items-center gap-2 text-sm text-yellow-300 hover:underline"
            >
              <Settings className="size-4" aria-hidden="true" />
              Athlete profile and CTL seed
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
        <h2 className="text-lg font-bold">Last 7 days</h2>
        <p className="text-sm text-stone-400">
          {summary.activityCount} activit
          {summary.activityCount === 1 ? "y" : "ies"}
        </p>
      </div>
      <p className="mt-1 text-xs text-stone-500">
        {summary.startDate}–{summary.endDate}, including today
      </p>

      {summary.sports.length === 0 ? (
        <p className="mt-4 text-sm text-stone-400">
          No recorded activities in this period.
        </p>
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
                  {sport.activityCount} activit
                  {sport.activityCount === 1 ? "y" : "ies"}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-xs text-stone-500">Distance</dt>
                  <dd className="mt-1 font-semibold">
                    {formatDistance(sport.distanceM)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-stone-500">Duration</dt>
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
                      ? `${sport.missingDistanceCount} missing distance`
                      : null,
                    sport.missingDurationCount > 0
                      ? `${sport.missingDurationCount} missing duration`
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
      <h2 className="text-xs font-semibold tracking-wide text-stone-400 uppercase">
        {label}
      </h2>
      <p className="mt-3 text-3xl font-black">
        {value === undefined ? "—" : value.toFixed(1)}
        <span className="ml-2 text-sm font-medium text-stone-400">{unit}</span>
      </p>
    </article>
  );
}

function Sparkline({ series }: { series: DailySeries["rows"] }) {
  if (series.length < 2) {
    return (
      <p className="mt-4 text-sm text-stone-400">
        Not enough days for a trend yet.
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
      aria-label={`Daily load over the last ${series.length} days`}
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
