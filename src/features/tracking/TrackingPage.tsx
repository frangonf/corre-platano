import { RunningPerformance } from "./RunningPerformance";
import { Seasons } from "./Seasons";
import type { Scenario } from "@/features/planner/training-block";
import { TrainingYear } from "./TrainingYear";
import { RouteAtlas } from "./RouteAtlas";
import { Insights } from "./Insights";
import { achievementLabel } from "@/lib/tracking";
import { formatDecimal, formattingLocale } from "@/lib/locale";
import { formatSport, sportName } from "@/features/activities/format";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, Footprints, Route, Target, Trophy } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";

import type { ActivityListItem } from "@/lib/activity-library";
import { formatLocalDateWithYear } from "@/lib/date";
import type {
  Achievement,
  GoalProgress,
  SavedComparison,
  TrackingApi,
} from "@/lib/tracking";
import { m } from "@/paraglide/messages.js";

export type TrackingPageProps = {
  api: TrackingApi;
  activities: ActivityListItem[];
  onDate: string;
  draft?: (s: Scenario) => void;
};

export function TrackingPage({
  api,
  activities,
  onDate,
  draft,
}: TrackingPageProps) {
  const dashboard = useQuery({
    queryKey: ["tracking-dashboard", onDate],
    queryFn: () => api.dashboard(onDate),
    networkMode: "always",
  });

  if (dashboard.isPending) {
    return (
      <p role="status" className="py-16">
        {m.tracking_dashboard_loading()}
      </p>
    );
  }
  if (dashboard.isError) {
    return (
      <section className="py-16">
        <h1 className="text-3xl font-black">{m.tracking_page_title()}</h1>
        <h2 className="mt-2 text-lg font-semibold">
          {m.tracking_dashboard_load_error()}
        </h2>
        <p className="mt-2 text-stone-400">{m.common_error_generic()}</p>
        <details className="mt-2 text-sm text-stone-400">
          <summary>{m.common_technical_details()}</summary>
          <pre>{String(dashboard.error)}</pre>
        </details>
      </section>
    );
  }

  const data = dashboard.data;
  return (
    <section className="py-12 sm:py-16">
      <h1 className="text-5xl leading-none font-black tracking-[-0.055em] sm:text-6xl">
        {m.tracking_page_title()}
      </h1>
      <p className="mt-4 max-w-2xl text-stone-400">
        {m.tracking_import_coverage_note()}
      </p>

      {data.hasPhoneDistance && (
        <p className="mt-2 text-sm text-amber-200">
          {m.tracking_phone_totals()}
        </p>
      )}
      <TrackingSection icon={Target} title={m.tracking_goals_title()}>
        {data.goalProgress.length === 0 ? (
          <EmptyState>{m.tracking_goals_empty()}</EmptyState>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {data.goalProgress.map((goal) => (
              <GoalCard key={goal.goal.id} progress={goal} />
            ))}
          </div>
        )}
      </TrackingSection>

      <RunningPerformance day={onDate} />
      <Seasons day={onDate} draft={draft} />
      <div className="grid items-start gap-x-4 lg:grid-cols-2">
        <Insights day={onDate} />
        <RouteAtlas />
      </div>
      <TrainingYear />
      <TrackingSection icon={Trophy} title={m.tracking_achievements_title()}>
        {data.achievements.length === 0 ? (
          <EmptyState>{m.tracking_achievements_empty()}</EmptyState>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {data.achievements.map((achievement) => (
              <AchievementCard
                key={achievement.key}
                achievement={achievement}
              />
            ))}
          </div>
        )}
      </TrackingSection>

      <TrackingSection icon={Award} title={m.tracking_comparisons_title()}>
        <ComparisonGrid comparisons={data.savedComparisons} />
      </TrackingSection>

      <TrackingSection icon={Route} title={m.tracking_route_groups_title()}>
        <CollectionGrid
          collections={data.routeGroups}
          empty={m.tracking_route_groups_empty()}
        />
      </TrackingSection>

      <TrackingSection
        icon={Footprints}
        title={m.tracking_shoes_title()}
        subtitle={m.tracking_shoes_subtitle()}
      >
        {data.shoes.length === 0 ? (
          <EmptyState>{m.tracking_shoes_empty()}</EmptyState>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {data.shoes.map((usage) => (
              <article
                key={usage.shoe.id}
                className="rounded-3xl border border-white/10 bg-white/[0.035] p-5"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-xl font-bold">{usage.shoe.name}</h3>
                    {usage.shoe.brand || usage.shoe.model ? (
                      <p className="mt-1 text-sm text-stone-400">
                        {[usage.shoe.brand, usage.shoe.model]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    ) : null}
                  </div>
                  {usage.isDefault ? (
                    <Tag>{m.tracking_shoe_default_tag()}</Tag>
                  ) : null}
                </div>
                <p className="mt-5 text-3xl font-black">
                  {formatDistance(usage.distanceM)}
                </p>
                <p className="mt-1 text-sm text-stone-400">
                  {m.tracking_shoe_usage_summary({
                    distance: formatDistance(usage.distanceM),
                    count: usage.activityCount,
                  })}
                </p>
                <TechnicalDetails
                  definition={usage.definition}
                  version={usage.methodVersion}
                />
                {usage.reminderReached ? (
                  <p className="mt-4 rounded-2xl bg-yellow-300/10 px-4 py-3 text-sm text-yellow-200">
                    {m.tracking_shoe_reminder_reached({
                      distance: formatDistance(
                        usage.shoe.reminderDistanceM ?? usage.distanceM,
                      ),
                    })}
                  </p>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </TrackingSection>

      <TrackingManager
        api={api}
        activities={activities}
        data={data}
        onDate={onDate}
      />
    </section>
  );
}

function GoalCard({ progress }: { progress: GoalProgress }) {
  const percentage = Math.min(
    999,
    Math.round((progress.value / progress.target) * 100),
  );
  const unitValue =
    progress.goal.measure === "distance" ? formatDistance : formatDuration;
  return (
    <article className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
      <div className="flex items-center gap-4">
        <div
          className="grid size-20 shrink-0 place-items-center rounded-full"
          style={{
            background: `radial-gradient(circle, rgb(28 25 23) 58%, transparent 60%), conic-gradient(rgb(253 224 71) ${Math.min(percentage, 100)}%, rgb(68 64 60) 0)`,
          }}
          aria-label={m.tracking_goal_progress_ring_label({ percentage })}
        >
          <strong>{percentage}%</strong>
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-wide text-yellow-300 uppercase">
            {m.tracking_goal_summary_label({
              sport: sportName(progress.sport),
              repeats: progress.goal.cadence,
            })}
          </p>
          <h3 className="mt-1 text-xl font-bold">
            {m.tracking_goal_progress_value({
              value: unitValue(progress.value),
              target: unitValue(progress.target),
            })}
          </h3>
          <p className="mt-1 text-xs text-stone-400">
            {m.tracking_goal_period_range({
              start: formatLocalDateWithYear(progress.periodStart),
              end: formatLocalDateWithYear(progress.periodEnd),
            })}
          </p>
        </div>
      </div>
      <p className="mt-4 text-sm text-stone-300">
        {progress.missingActivityCount === 0
          ? m.tracking_goal_coverage_complete({
              sport: sportName(progress.sport),
              measure:
                progress.goal.measure === "distance"
                  ? m.common_measure_distance()
                  : m.common_measure_duration(),
            })
          : m.tracking_goal_coverage_partial({
              count: progress.missingActivityCount,
              sport: sportName(progress.sport),
              measure:
                progress.goal.measure === "distance"
                  ? m.common_measure_distance()
                  : m.common_measure_duration(),
            })}
      </p>
      <TechnicalDetails
        definition={
          progress.methodVersion === "calendar-goal/v2"
            ? m.training_goal_method()
            : progress.definition
        }
        version={progress.methodVersion}
      />
      <details className="mt-4 border-t border-white/10 pt-3">
        <summary className="cursor-pointer text-sm font-semibold text-stone-300">
          {m.tracking_goal_history_summary()}
        </summary>
        <ul className="mt-3 space-y-2 text-xs text-stone-400">
          {progress.history.map((period) => (
            <li key={period.periodStart} className="flex justify-between gap-4">
              <span>{formatLocalDateWithYear(period.periodStart)}</span>
              <span>
                {m.tracking_goal_history_row({
                  value: unitValue(period.value),
                  target: unitValue(period.target),
                })}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </article>
  );
}

function AchievementCard({ achievement }: { achievement: Achievement }) {
  return (
    <article className="rounded-3xl border border-yellow-300/20 bg-yellow-300/[0.04] p-5">
      <p className="text-xs font-semibold tracking-wide text-yellow-300 uppercase">
        {m.tracking_achievement_kicker({ sport: sportName(achievement.sport) })}
      </p>
      <h3 className="mt-2 text-xl font-bold">
        {achievementLabel(achievement)}
      </h3>
      <p className="mt-3 text-3xl font-black">
        {formatAchievement(achievement)}
      </p>
      <TechnicalDetails
        definition={achievement.definition}
        version={achievement.methodVersion}
      />
    </article>
  );
}

export function ComparisonGrid({
  comparisons,
}: {
  comparisons: SavedComparison[];
}) {
  if (comparisons.length === 0) {
    return <EmptyState>{m.tracking_comparisons_empty()}</EmptyState>;
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {comparisons.map((comparison) => (
        <article
          key={comparison.id}
          className="rounded-3xl border border-white/10 bg-white/[0.035] p-5"
        >
          <h3 className="text-xl font-bold">{comparison.name}</h3>
          <p className="mt-1 text-sm text-stone-400">
            {m.tracking_comparison_note()}
          </p>
          {comparison.phoneGpsIds?.length ? (
            <p className="mt-2 text-sm text-amber-200">
              {m.activities_phone_comparison()}
            </p>
          ) : null}
          <ul className="mt-4 divide-y divide-white/10 text-sm">
            {comparison.activities.map((activity, index) => {
              const metrics = comparison.deltas.find(
                (delta) => delta.activityId === activity.id,
              );
              return (
                <li key={activity.id} className="py-3">
                  <div className="flex justify-between gap-4">
                    <span className="capitalize">
                      {m.tracking_activity_summary({
                        sport: sportName(activity.sport),
                        date: formatLocalDateWithYear(activity.localDate),
                      })}
                    </span>
                    <span className="text-stone-300">
                      {index === 0
                        ? m.tracking_comparison_role_reference()
                        : m.tracking_comparison_role_compared()}
                    </span>
                  </div>
                  {comparison.phoneGpsIds?.includes(activity.id) && (
                    <p className="mt-2 text-xs text-amber-200">
                      {m.activities_phone_estimate()}
                    </p>
                  )}
                  <p className="mt-2 text-xs text-stone-400">
                    {[
                      metrics?.distanceM == null
                        ? m.common_distance_unavailable()
                        : m.tracking_comparison_distance_value({
                            value: formatDistance(metrics.distanceM),
                          }),
                      metrics?.timerSeconds == null
                        ? m.common_time_unavailable()
                        : m.tracking_comparison_time_value({
                            value: formatDuration(metrics.timerSeconds),
                          }),
                      metrics?.paceSecondsPerKm == null
                        ? m.tracking_comparison_pace_unavailable()
                        : m.tracking_comparison_pace_value({
                            value: formatPace(metrics.paceSecondsPerKm),
                          }),
                    ].join(" · ")}
                  </p>
                  {index > 0 && metrics ? (
                    <p className="mt-1 text-xs text-stone-400">
                      {m.tracking_comparison_delta_row({
                        distance: formatSignedDistance(metrics.distanceDeltaM),
                        time: formatSignedDuration(metrics.timerDeltaSeconds),
                        pace: formatSignedPace(metrics.paceDeltaSecondsPerKm),
                      })}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </article>
      ))}
    </div>
  );
}

function CollectionGrid({
  collections,
  empty,
}: {
  collections: Array<{
    id: string;
    name: string;
    activities: ActivityListItem[];
  }>;
  empty: string;
}) {
  if (collections.length === 0) return <EmptyState>{empty}</EmptyState>;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {collections.map((collection) => (
        <article
          key={collection.id}
          className="rounded-3xl border border-white/10 bg-white/[0.035] p-5"
        >
          <h3 className="text-xl font-bold">{collection.name}</h3>
          <p className="mt-1 text-sm text-stone-400">
            {m.tracking_collection_activity_count({
              count: collection.activities.length,
            })}
          </p>
          <ul className="mt-4 divide-y divide-white/10 text-sm">
            {collection.activities.map((activity) => (
              <li key={activity.id} className="flex justify-between gap-4 py-3">
                <span className="capitalize">
                  {m.tracking_activity_summary({
                    sport: sportName(activity.sport),
                    date: formatLocalDateWithYear(activity.localDate),
                  })}
                </span>
                <span className="text-stone-300">
                  {activity.distanceM == null
                    ? m.common_distance_unavailable()
                    : formatDistance(activity.distanceM)}
                </span>
              </li>
            ))}
          </ul>
        </article>
      ))}
    </div>
  );
}

function TrackingManager({
  api,
  onDate,
  data,
  activities,
}: TrackingPageProps & {
  data: Awaited<ReturnType<TrackingApi["dashboard"]>>;
}) {
  const queryClient = useQueryClient();
  const [sport, setSport] = useState("running");
  const [cadence, setCadence] = useState<"weekly" | "monthly" | "annual">(
    "weekly",
  );
  const [measure, setMeasure] = useState<"distance" | "duration">("distance");
  const [target, setTarget] = useState("");
  const [shoeName, setShoeName] = useState("");
  const [shoeBrand, setShoeBrand] = useState("");
  const [shoeModel, setShoeModel] = useState("");
  const [shoeReminder, setShoeReminder] = useState("");
  const [comparisonName, setComparisonName] = useState("");
  const [comparisonActivities, setComparisonActivities] = useState<string[]>(
    [],
  );
  const [routeName, setRouteName] = useState("");
  const [routeActivities, setRouteActivities] = useState<string[]>([]);
  const sportOptions = [
    ...new Set([
      "running",
      "walking",
      ...activities.map((activity) => activity.sport),
    ]),
  ];
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["tracking-dashboard"] });
  const createGoal = useMutation({
    mutationFn: api.createGoal,
    onSuccess: () => {
      setTarget("");
      void refresh();
    },
  });
  const reviseGoal = useMutation({
    mutationFn: api.reviseGoal,
    onSuccess: refresh,
  });
  const archiveGoal = useMutation({
    mutationFn: ({ id, revision }: { id: string; revision: number }) =>
      api.archiveGoal(id, revision),
    onSuccess: refresh,
  });
  const createShoe = useMutation({
    mutationFn: api.createShoe,
    onSuccess: () => {
      setShoeName("");
      setShoeBrand("");
      setShoeModel("");
      setShoeReminder("");
      void refresh();
    },
  });
  const createComparison = useMutation({
    mutationFn: api.createSavedComparison,
    onSuccess: () => {
      setComparisonName("");
      setComparisonActivities([]);
      void refresh();
    },
  });
  const createRouteGroup = useMutation({
    mutationFn: api.createRouteGroup,
    onSuccess: () => {
      setRouteName("");
      setRouteActivities([]);
      void refresh();
    },
  });
  const setDefault = useMutation({
    mutationFn: (shoeId?: string) => api.setDefaultShoe(shoeId),
    onSuccess: refresh,
  });
  const assignShoe = useMutation({
    mutationFn: ({
      activityId,
      shoeId,
    }: {
      activityId: string;
      shoeId: string | undefined;
    }) => api.assignActivityShoe(activityId, shoeId),
    onSuccess: refresh,
  });
  const removeActivity = useMutation({
    mutationFn: api.removeActivity,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["activities"] });
      void refresh();
    },
  });
  const restoreActivity = useMutation({
    mutationFn: api.restoreActivity,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["activities"] });
      void refresh();
    },
  });
  const archiveShoe = useMutation({
    mutationFn: ({ id, revision }: { id: string; revision: number }) =>
      api.archiveShoe(id, revision),
    onSuccess: refresh,
  });
  const submitGoal = (event: FormEvent) => {
    event.preventDefault();
    const numericTarget = Number(target);
    if (!Number.isFinite(numericTarget) || numericTarget <= 0) return;
    createGoal.mutate({
      sport,
      cadence,
      measure,
      target: numericTarget * (measure === "distance" ? 1_000 : 60),
      effectiveDate: onDate,
    });
  };

  const submitComparison = (event: FormEvent) => {
    event.preventDefault();
    if (
      comparisonName.trim() === "" ||
      comparisonActivities.length < 2 ||
      comparisonActivities.length > 4
    )
      return;
    createComparison.mutate({
      name: comparisonName.trim(),
      activityIds: comparisonActivities,
    });
  };
  const toggleComparison = (activityId: string) => {
    setComparisonActivities((current) =>
      current.includes(activityId)
        ? current.filter((id) => id !== activityId)
        : current.length < 4
          ? [...current, activityId]
          : current,
    );
  };
  const submitRouteGroup = (event: FormEvent) => {
    event.preventDefault();
    if (routeName.trim() === "" || routeActivities.length === 0) return;
    createRouteGroup.mutate({
      name: routeName.trim(),
      activityIds: routeActivities,
    });
  };
  const toggleRoute = (activityId: string) => {
    setRouteActivities((current) =>
      current.includes(activityId)
        ? current.filter((id) => id !== activityId)
        : [...current, activityId],
    );
  };
  const submitShoe = (event: FormEvent) => {
    event.preventDefault();
    const reminderKm =
      shoeReminder.trim() === "" ? undefined : Number(shoeReminder);
    if (
      shoeName.trim() === "" ||
      (reminderKm !== undefined &&
        (!Number.isFinite(reminderKm) || reminderKm <= 0))
    )
      return;
    createShoe.mutate({
      name: shoeName.trim(),
      ...(shoeBrand.trim() ? { brand: shoeBrand.trim() } : {}),
      ...(shoeModel.trim() ? { model: shoeModel.trim() } : {}),
      ...(reminderKm === undefined
        ? {}
        : { reminderDistanceM: reminderKm * 1_000 }),
    });
  };

  return (
    <details className="mt-12 rounded-3xl border border-yellow-300/20 bg-yellow-300/[0.03] p-5">
      <summary className="cursor-pointer text-lg font-bold">
        {m.tracking_manager_summary()}
      </summary>
      <form
        onSubmit={submitGoal}
        className="mt-6 grid gap-4 rounded-2xl border border-white/10 p-4 sm:grid-cols-2"
      >
        <h2 className="text-lg font-bold sm:col-span-2">
          {m.tracking_goal_form_title()}
        </h2>
        <Field label={m.tracking_goal_sport_label()}>
          <select
            value={sport}
            onChange={(event) => setSport(event.target.value)}
            className={inputClass}
          >
            {sportOptions.map((option) => (
              <option key={option} value={option} className="capitalize">
                {formatSport(option)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={m.tracking_goal_repeats_label()}>
          <select
            value={cadence}
            onChange={(event) =>
              setCadence(event.target.value as typeof cadence)
            }
            className={inputClass}
          >
            <option value="weekly">{m.tracking_repeats_option_weekly()}</option>
            <option value="monthly">
              {m.tracking_repeats_option_monthly()}
            </option>
            <option value="annual">{m.tracking_repeats_option_annual()}</option>
          </select>
        </Field>
        <Field label={m.tracking_goal_measure_label()}>
          <select
            value={measure}
            onChange={(event) =>
              setMeasure(event.target.value as typeof measure)
            }
            className={inputClass}
          >
            <option value="distance">
              {m.tracking_measure_option_distance()}
            </option>
            <option value="duration">
              {m.tracking_measure_option_duration()}
            </option>
          </select>
        </Field>
        <Field label={m.tracking_goal_target_label()}>
          <input
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            type="number"
            min="0.01"
            step="0.01"
            inputMode="decimal"
            required
            className={inputClass}
          />
        </Field>
        <Button
          type="submit"
          disabled={createGoal.isPending}
          className="w-fit sm:col-span-2"
        >
          {createGoal.isPending
            ? m.tracking_add_pending()
            : m.tracking_goal_add_button()}
        </Button>
        {createGoal.isError ? (
          <div role="alert" className="text-sm text-red-300 sm:col-span-2">
            <p>{m.common_error_generic()}</p>
            <details>
              <summary>{m.common_technical_details()}</summary>
              <pre className="whitespace-pre-wrap">
                {String(createGoal.error)}
              </pre>
            </details>
          </div>
        ) : null}
      </form>

      {data.goalProgress.length > 0 ? (
        <div className="mt-4 rounded-2xl border border-white/10 p-4">
          <h2 className="text-lg font-bold">
            {m.tracking_goal_lifecycle_title()}
          </h2>
          <p className="mt-1 text-xs text-stone-400">
            {m.tracking_goal_lifecycle_hint()}
          </p>
          <div className="mt-3 space-y-3">
            {data.goalProgress.map((progress) => (
              <GoalManagementRow
                key={progress.goal.id}
                progress={progress}
                effectiveDate={onDate}
                onRevise={(targetValue, revisionDate) =>
                  reviseGoal.mutate({
                    id: progress.goal.id,
                    expectedRowRevision: progress.goal.rowRevision,
                    effectiveDate: revisionDate,
                    target:
                      targetValue *
                      (progress.goal.measure === "distance" ? 1_000 : 60),
                  })
                }
                onArchive={() =>
                  archiveGoal.mutate({
                    id: progress.goal.id,
                    revision: progress.goal.rowRevision,
                  })
                }
              />
            ))}
          </div>
        </div>
      ) : null}

      <form
        onSubmit={submitComparison}
        className="mt-4 rounded-2xl border border-white/10 p-4"
      >
        <h2 className="text-lg font-bold">
          {m.tracking_comparison_form_title()}
        </h2>
        <p className="mt-1 text-xs text-stone-400">
          {m.tracking_comparison_form_hint()}
        </p>
        <Field label={m.tracking_comparison_name_label()}>
          <input
            value={comparisonName}
            onChange={(event) => setComparisonName(event.target.value)}
            required
            className={inputClass}
          />
        </Field>
        <ActivityChoices
          activities={activities}
          selected={comparisonActivities}
          purpose={m.tracking_purpose_comparison()}
          onToggle={toggleComparison}
        />
        <Button
          type="submit"
          disabled={
            createComparison.isPending || comparisonActivities.length < 2
          }
          className="mt-4"
        >
          {m.tracking_comparison_save_button()}
        </Button>
      </form>

      <form
        onSubmit={submitRouteGroup}
        className="mt-4 rounded-2xl border border-white/10 p-4"
      >
        <h2 className="text-lg font-bold">
          {m.tracking_route_group_form_title()}
        </h2>
        <p className="mt-1 text-xs text-stone-400">
          {m.tracking_route_group_form_hint()}
        </p>
        <Field label={m.tracking_route_group_name_label()}>
          <input
            value={routeName}
            onChange={(event) => setRouteName(event.target.value)}
            required
            className={inputClass}
          />
        </Field>
        <ActivityChoices
          activities={activities}
          selected={routeActivities}
          purpose={m.tracking_purpose_route_group()}
          onToggle={toggleRoute}
        />
        <Button
          type="submit"
          disabled={createRouteGroup.isPending || routeActivities.length === 0}
          className="mt-4"
        >
          {m.tracking_route_group_save_button()}
        </Button>
      </form>

      <form
        onSubmit={submitShoe}
        className="mt-4 grid gap-4 rounded-2xl border border-white/10 p-4 sm:grid-cols-2"
      >
        <div className="sm:col-span-2">
          <h2 className="text-lg font-bold">{m.tracking_shoe_form_title()}</h2>
          <p className="mt-1 text-xs text-stone-400">
            {m.tracking_shoe_form_hint()}
          </p>
        </div>
        <Field label={m.tracking_shoe_name_label()}>
          <input
            value={shoeName}
            onChange={(event) => setShoeName(event.target.value)}
            required
            className={inputClass}
          />
        </Field>
        <Field label={m.tracking_shoe_brand_label()}>
          <input
            value={shoeBrand}
            onChange={(event) => setShoeBrand(event.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label={m.tracking_shoe_model_label()}>
          <input
            value={shoeModel}
            onChange={(event) => setShoeModel(event.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label={m.tracking_shoe_reminder_label()}>
          <input
            value={shoeReminder}
            onChange={(event) => setShoeReminder(event.target.value)}
            type="number"
            min="0.01"
            step="0.01"
            inputMode="decimal"
            className={inputClass}
          />
        </Field>
        <Button
          type="submit"
          disabled={createShoe.isPending}
          className="w-fit sm:col-span-2"
        >
          {createShoe.isPending
            ? m.tracking_add_pending()
            : m.tracking_shoe_add_button()}
        </Button>
      </form>

      {data.shoes.length > 0 ? (
        <div className="mt-4 rounded-2xl border border-white/10 p-4">
          <h2 className="text-lg font-bold">
            {m.tracking_shoe_profile_title()}
          </h2>
          <ul className="mt-3 space-y-3">
            {data.shoes.map((usage) => (
              <li
                key={usage.shoe.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/[0.03] p-3"
              >
                <div>
                  <strong>{usage.shoe.name}</strong>
                  <p className="text-xs text-stone-400">
                    {usage.isDefault
                      ? m.tracking_shoe_default_current()
                      : m.tracking_shoe_not_default()}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {!usage.shoe.archived ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setDefault.mutate(
                          usage.isDefault ? undefined : usage.shoe.id,
                        )
                      }
                    >
                      {usage.isDefault
                        ? m.tracking_shoe_clear_default_button({
                            name: usage.shoe.name,
                          })
                        : m.tracking_shoe_set_default_button({
                            name: usage.shoe.name,
                          })}
                    </Button>
                  ) : null}
                  {!usage.shoe.archived ? (
                    <Button
                      type="button"
                      onClick={() =>
                        archiveShoe.mutate({
                          id: usage.shoe.id,
                          revision: usage.shoe.rowRevision,
                        })
                      }
                    >
                      {m.tracking_shoe_archive_button()}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {activities.length > 0 ? (
        <div className="mt-4 rounded-2xl border border-white/10 p-4">
          <h2 className="text-lg font-bold">
            {m.tracking_activity_shoes_title()}
          </h2>
          <p className="mt-1 text-xs text-stone-400">
            {m.tracking_activity_shoes_hint()}
          </p>
          <ul className="mt-3 space-y-3">
            {activities.map((activity) => (
              <li
                key={activity.id}
                className="grid gap-2 rounded-xl bg-white/[0.03] p-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end"
              >
                <span className="self-center text-sm capitalize">
                  {m.tracking_activity_summary_distance({
                    sport: sportName(activity.sport),
                    date: formatLocalDateWithYear(activity.localDate),
                    distance:
                      activity.distanceM == null
                        ? m.common_distance_unavailable()
                        : formatDistance(activity.distanceM),
                  })}
                </span>
                <label className="text-xs text-stone-400">
                  <span className="sr-only">
                    {m.tracking_shoe_assign_label({
                      sport: sportName(activity.sport),
                      date: formatLocalDateWithYear(activity.localDate),
                    })}
                  </span>
                  <select
                    aria-label={m.tracking_shoe_assign_label({
                      sport: sportName(activity.sport),
                      date: formatLocalDateWithYear(activity.localDate),
                    })}
                    value={data.activityShoeIds[activity.id] ?? ""}
                    onChange={(event) =>
                      assignShoe.mutate({
                        activityId: activity.id,
                        shoeId: event.target.value || undefined,
                      })
                    }
                    className={inputClass}
                  >
                    <option value="">{m.tracking_shoe_none_option()}</option>
                    {data.shoes
                      .filter((usage) => !usage.shoe.archived)
                      .map((usage) => (
                        <option key={usage.shoe.id} value={usage.shoe.id}>
                          {usage.shoe.name}
                        </option>
                      ))}
                  </select>
                </label>
                <Button
                  type="button"
                  variant="outline"
                  className="border-red-300/30 text-red-200"
                  aria-label={m.tracking_activity_remove_label({
                    sport: sportName(activity.sport),
                    date: formatLocalDateWithYear(activity.localDate),
                  })}
                  onClick={() => removeActivity.mutate(activity.id)}
                >
                  {m.tracking_activity_remove_button()}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {data.removedActivities.length > 0 ? (
        <div className="mt-4 rounded-2xl border border-white/10 p-4">
          <h2 className="text-lg font-bold">
            {m.tracking_removed_activities_title()}
          </h2>
          <p className="mt-1 text-xs text-stone-400">
            {m.tracking_removed_activities_note()}
          </p>
          <ul className="mt-3 space-y-2">
            {data.removedActivities.map((activity) => (
              <li
                key={activity.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/[0.03] p-3"
              >
                <span className="text-sm capitalize">
                  {m.tracking_activity_summary({
                    sport: sportName(activity.sport),
                    date: formatLocalDateWithYear(activity.localDate),
                  })}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  aria-label={m.tracking_activity_restore_label({
                    sport: sportName(activity.sport),
                    date: formatLocalDateWithYear(activity.localDate),
                  })}
                  onClick={() => restoreActivity.mutate(activity.id)}
                >
                  {m.tracking_activity_restore_button()}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </details>
  );
}

function GoalManagementRow({
  progress,
  effectiveDate,
  onRevise,
  onArchive,
}: {
  progress: GoalProgress;
  effectiveDate: string;
  onRevise: (target: number, effectiveDate: string) => void;
  onArchive: () => void;
}) {
  const [target, setTarget] = useState("");
  const earliestDate = nextDate(progress.goal.effectiveDate);
  const [revisionDate, setRevisionDate] = useState(
    effectiveDate > earliestDate ? effectiveDate : earliestDate,
  );
  const description = m.tracking_goal_description({
    sport: sportName(progress.sport),
    repeats: progress.goal.cadence,
    measure:
      progress.goal.measure === "distance"
        ? m.common_measure_distance()
        : m.common_measure_duration(),
  });
  return (
    <form
      className="grid gap-3 rounded-xl bg-white/[0.03] p-3 sm:grid-cols-[1fr_10rem_auto_auto] sm:items-end"
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = Number(target);
        if (Number.isFinite(parsed) && parsed > 0)
          onRevise(parsed, revisionDate);
      }}
    >
      <div className="self-center">
        <p className="text-sm font-semibold capitalize">{description}</p>
        <label className="mt-1 block text-xs text-stone-400">
          {m.tracking_goal_revision_date_label()}
          <input
            type="date"
            min={earliestDate}
            value={revisionDate}
            onChange={(event) => setRevisionDate(event.target.value)}
            className="ml-2 rounded-lg border border-white/15 bg-stone-950 px-2 py-1"
          />
        </label>
      </div>
      <Field label={m.tracking_goal_revised_target_label({ description })}>
        <input
          value={target}
          onChange={(event) => setTarget(event.target.value)}
          type="number"
          min="0.01"
          step="0.01"
          inputMode="decimal"
          className={inputClass}
        />
      </Field>
      <Button
        type="submit"
        variant="outline"
        aria-label={m.tracking_goal_revise_label({ description })}
      >
        {m.tracking_goal_revise_button()}
      </Button>
      <Button
        type="button"
        variant="outline"
        className="border-red-300/30 text-red-200"
        onClick={onArchive}
        aria-label={m.tracking_goal_archive_label({ description })}
      >
        {m.tracking_goal_archive_button()}
      </Button>
    </form>
  );
}

function ActivityChoices({
  activities,
  selected,
  purpose,
  onToggle,
}: {
  activities: ActivityListItem[];
  selected: string[];
  purpose: string;
  onToggle: (activityId: string) => void;
}) {
  return (
    <fieldset className="mt-4 grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2">
      <legend className="sr-only">
        {m.tracking_activity_chooser_legend({ purpose })}
      </legend>
      {activities.map((activity) => (
        <label
          key={activity.id}
          className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 p-3 text-sm"
        >
          <input
            type="checkbox"
            checked={selected.includes(activity.id)}
            onChange={() => onToggle(activity.id)}
            aria-label={m.tracking_activity_select_label({
              sport: sportName(activity.sport),
              date: formatLocalDateWithYear(activity.localDate),
              purpose,
            })}
          />
          <span className="min-w-0 capitalize">
            {m.tracking_activity_summary_distance({
              sport: sportName(activity.sport),
              date: formatLocalDateWithYear(activity.localDate),
              distance:
                activity.distanceM == null
                  ? m.common_distance_unavailable()
                  : formatDistance(activity.distanceM),
            })}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const inputClass =
  "mt-2 h-11 w-full rounded-xl border border-white/15 bg-stone-950 px-3 text-sm text-stone-100";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="text-sm font-semibold text-stone-300">
      {label}
      {children}
    </label>
  );
}

function TrackingSection({
  icon: Icon,
  title,
  subtitle,
  children,
}: {
  icon: typeof Target;
  title: string;
  subtitle?: string | undefined;
  children: ReactNode;
}) {
  return (
    <section className="mt-12" aria-label={title}>
      <div className="mb-5 flex items-center gap-3">
        <span className="grid size-10 place-items-center rounded-2xl bg-white/5 text-yellow-300">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-2xl font-black">{title}</h2>
          {subtitle ? (
            <p className="text-sm text-stone-400">{subtitle}</p>
          ) : null}
        </div>
      </div>
      {children}
    </section>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-3xl border border-dashed border-white/15 p-6 text-sm leading-6 text-stone-400">
      {children}
    </p>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full border border-white/10 px-3 py-1 text-xs font-semibold text-stone-300">
      {children}
    </span>
  );
}

function TechnicalDetails({
  definition,
  version,
}: {
  definition: string;
  version: string;
}) {
  return (
    <details className="mt-3 text-xs text-stone-400">
      <summary className="cursor-pointer">
        {m.common_technical_details()}
      </summary>
      <p className="mt-2">{definition}</p>
      <p className="mt-1 break-all">{version}</p>
    </details>
  );
}

function nextDate(date: string): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

function formatDistance(metres: number): string {
  return m.common_distance_km({ value: formatDecimal(metres / 1000, 2) });
}

function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.round((seconds % 3_600) / 60);
  return hours > 0
    ? m.common_hours_minutes({ hours, minutes })
    : m.common_minutes({ value: minutes });
}

function formatPace(seconds: number): string {
  const rounded = Math.round(seconds);
  return m.common_pace({
    value: `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`,
  });
}

function signed(value: number): string {
  return value.toLocaleString(formattingLocale(), {
    useGrouping: false,
    signDisplay: "exceptZero",
  });
}

function formatSignedDistance(value: number | null): string {
  return value == null
    ? m.tracking_comparison_value_unavailable()
    : m.common_distance_km({
        value: signed(Number((value / 1_000).toFixed(2))),
      });
}

function formatSignedDuration(value: number | null): string {
  return value == null
    ? m.tracking_comparison_value_unavailable()
    : m.common_seconds({ value: signed(Math.round(value)) });
}

function formatSignedPace(value: number | null): string {
  return value == null
    ? m.tracking_comparison_value_unavailable()
    : m.common_seconds_per_km({ value: signed(Math.round(value)) });
}

function formatAchievement(achievement: Achievement): string {
  return achievement.unit === "s/km"
    ? formatPace(achievement.value)
    : formatDuration(achievement.value);
}
