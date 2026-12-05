import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, Footprints, Route, Target, Trophy } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";

import type { ActivityListItem } from "@/lib/activity-library";
import type {
  Achievement,
  GoalProgress,
  SavedComparison,
  TrackingApi,
} from "@/lib/tracking";

export type TrackingPageProps = {
  api: TrackingApi;
  activities: ActivityListItem[];
  onDate: string;
};

export function TrackingPage({ api, activities, onDate }: TrackingPageProps) {
  const dashboard = useQuery({
    queryKey: ["tracking-dashboard", onDate],
    queryFn: () => api.dashboard(onDate),
    networkMode: "always",
  });

  if (dashboard.isPending) {
    return (
      <p role="status" className="py-16">
        Loading progress…
      </p>
    );
  }
  if (dashboard.isError) {
    return (
      <section className="py-16">
        <h1 className="text-3xl font-black">Progress</h1>
        <p className="mt-3 text-stone-400">
          Could not load tracking: {String(dashboard.error)}
        </p>
      </section>
    );
  }

  const data = dashboard.data;
  return (
    <section className="py-12 sm:py-16">
      <p className="text-sm font-semibold tracking-[0.18em] text-yellow-300 uppercase">
        Your season
      </p>
      <h1 className="mt-2 text-5xl leading-none font-black tracking-[-0.055em] sm:text-6xl">
        Progress
      </h1>
      <p className="mt-4 max-w-2xl text-stone-400">
        Recorded training only. Running and walking stay separate, and every
        result keeps its definition.
      </p>

      <TrackingSection
        icon={Target}
        title="Goals"
        subtitle="Calendar progress from imported activities"
      >
        {data.goalProgress.length === 0 ? (
          <EmptyState>
            No goals yet. Add one below to start tracking a calendar period.
          </EmptyState>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {data.goalProgress.map((goal) => (
              <GoalCard key={goal.goal.id} progress={goal} />
            ))}
          </div>
        )}
      </TrackingSection>

      <TrackingSection
        icon={Trophy}
        title="Achievements"
        subtitle="Personal bests, not streak pressure"
      >
        {data.achievements.length === 0 ? (
          <EmptyState>
            No eligible achievements yet. Missing or ineligible distance never
            becomes a record.
          </EmptyState>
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

      <TrackingSection
        icon={Award}
        title="Saved comparisons"
        subtitle="Selected activities with stable source IDs"
      >
        <ComparisonGrid comparisons={data.savedComparisons} />
      </TrackingSection>

      <TrackingSection
        icon={Route}
        title="Manual route groups"
        subtitle="Owner-named groups; no automatic GPS matching"
      >
        <CollectionGrid
          collections={data.routeGroups}
          empty="No manual route groups yet."
        />
      </TrackingSection>

      <TrackingSection
        icon={Footprints}
        title="Shoes"
        subtitle="Recorded kilometres assigned to each shoe"
      >
        {data.shoes.length === 0 ? (
          <EmptyState>
            No shoes yet. Add one below and optionally make it the default for
            new imports.
          </EmptyState>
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
                  {usage.isDefault ? <Tag>Default for new imports</Tag> : null}
                </div>
                <p className="mt-5 text-3xl font-black">
                  {formatDistance(usage.distanceM)}
                </p>
                <p className="mt-1 text-sm text-stone-400">
                  {formatDistance(usage.distanceM)} · {usage.activityCount}{" "}
                  {usage.activityCount === 1 ? "activity" : "activities"}
                </p>
                <p className="mt-3 text-xs leading-5 text-stone-500">
                  {usage.definition} · {usage.methodVersion}
                </p>
                {usage.reminderReached ? (
                  <p className="mt-4 rounded-2xl bg-yellow-300/10 px-4 py-3 text-sm text-yellow-200">
                    Your usage reminder has been reached. Mileage describes use,
                    not remaining shoe life.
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
          aria-label={`${percentage}% goal progress`}
        >
          <strong>{percentage}%</strong>
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-wide text-yellow-300 uppercase">
            {progress.sport} · {progress.goal.cadence}
          </p>
          <h3 className="mt-1 text-xl font-bold">
            {unitValue(progress.value)} of {unitValue(progress.target)}
          </h3>
          <p className="mt-1 text-xs text-stone-500">
            {progress.periodStart} – {progress.periodEnd}
          </p>
        </div>
      </div>
      <p className="mt-4 text-sm text-stone-300">
        {progress.missingActivityCount === 0
          ? `All imported ${progress.sport} activities in this period have recorded ${progress.goal.measure}. Imports may not represent complete training history.`
          : `Partial imported data — ${progress.missingActivityCount} ${progress.sport} ${progress.missingActivityCount === 1 ? "activity lacks" : "activities lack"} recorded ${progress.goal.measure}. Imports may not represent complete training history.`}
      </p>
      <p className="mt-3 text-xs leading-5 text-stone-500">
        {progress.definition} · {progress.methodVersion}
      </p>
      <details className="mt-4 border-t border-white/10 pt-3">
        <summary className="cursor-pointer text-sm font-semibold text-stone-300">
          Period history
        </summary>
        <ul className="mt-3 space-y-2 text-xs text-stone-400">
          {progress.history.map((period) => (
            <li key={period.periodStart} className="flex justify-between gap-4">
              <span>{period.periodStart}</span>
              <span>
                {unitValue(period.value)} / {unitValue(period.target)}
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
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-wide text-yellow-300 uppercase">
            🍌 Nice work · {achievement.sport}
          </p>
          <h3 className="mt-2 text-xl font-bold">{achievement.label}</h3>
        </div>
        <Tag>{achievement.origin}</Tag>
      </div>
      <p className="mt-3 text-3xl font-black">
        {formatAchievement(achievement)}
      </p>
      <p className="mt-3 text-sm leading-6 text-stone-400">
        {achievement.definition}
      </p>
      <p className="mt-3 text-xs break-all text-stone-500">
        {achievement.methodVersion}
      </p>
    </article>
  );
}

function ComparisonGrid({ comparisons }: { comparisons: SavedComparison[] }) {
  if (comparisons.length === 0) {
    return <EmptyState>No saved activity comparisons yet.</EmptyState>;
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
            Compared with the first selected activity
          </p>
          <ul className="mt-4 divide-y divide-white/10 text-sm">
            {comparison.activities.map((activity, index) => {
              const metrics = comparison.deltas.find(
                (delta) => delta.activityId === activity.id,
              );
              return (
                <li key={activity.id} className="py-3">
                  <div className="flex justify-between gap-4">
                    <span className="capitalize">
                      {activity.sport} · {activity.localDate}
                    </span>
                    <span className="text-stone-300">
                      {index === 0 ? "Reference activity" : "Compared"}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-stone-400">
                    Distance{" "}
                    {metrics?.distanceM == null
                      ? "unavailable"
                      : formatDistance(metrics.distanceM)}{" "}
                    · Time{" "}
                    {metrics?.timerSeconds == null
                      ? "unavailable"
                      : formatDuration(metrics.timerSeconds)}{" "}
                    · Pace{" "}
                    {metrics?.paceSecondsPerKm == null
                      ? "unavailable"
                      : formatPace(metrics.paceSecondsPerKm)}
                  </p>
                  {index > 0 && metrics ? (
                    <p className="mt-1 text-xs text-stone-500">
                      Δ distance {formatSignedDistance(metrics.distanceDeltaM)}{" "}
                      · time {formatSignedDuration(metrics.timerDeltaSeconds)} ·
                      pace {formatSignedPace(metrics.paceDeltaSecondsPerKm)}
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
            {collection.activities.length}{" "}
            {collection.activities.length === 1 ? "activity" : "activities"}
          </p>
          <ul className="mt-4 divide-y divide-white/10 text-sm">
            {collection.activities.map((activity) => (
              <li key={activity.id} className="flex justify-between gap-4 py-3">
                <span className="capitalize">
                  {activity.sport} · {activity.localDate}
                </span>
                <span className="text-stone-300">
                  {activity.distanceM == null
                    ? "Distance unavailable"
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
        Manage tracking
      </summary>
      <form
        onSubmit={submitGoal}
        className="mt-6 grid gap-4 rounded-2xl border border-white/10 p-4 sm:grid-cols-2"
      >
        <h2 className="text-lg font-bold sm:col-span-2">Add a goal</h2>
        <Field label="Goal sport">
          <select
            value={sport}
            onChange={(event) => setSport(event.target.value)}
            className={inputClass}
          >
            {sportOptions.map((option) => (
              <option key={option} value={option} className="capitalize">
                {option.charAt(0).toUpperCase() + option.slice(1)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Goal cadence">
          <select
            value={cadence}
            onChange={(event) =>
              setCadence(event.target.value as typeof cadence)
            }
            className={inputClass}
          >
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
            <option value="annual">Annual</option>
          </select>
        </Field>
        <Field label="Goal measure">
          <select
            value={measure}
            onChange={(event) =>
              setMeasure(event.target.value as typeof measure)
            }
            className={inputClass}
          >
            <option value="distance">Distance (km)</option>
            <option value="duration">Duration (minutes)</option>
          </select>
        </Field>
        <Field label="Goal target">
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
          {createGoal.isPending ? "Adding…" : "Add goal"}
        </Button>
        {createGoal.isError ? (
          <p role="alert" className="text-sm text-red-300 sm:col-span-2">
            {String(createGoal.error)}
          </p>
        ) : null}
      </form>

      {data.goalProgress.length > 0 ? (
        <div className="mt-4 rounded-2xl border border-white/10 p-4">
          <h2 className="text-lg font-bold">Goal lifecycle</h2>
          <p className="mt-1 text-xs text-stone-500">
            A revision starts on its effective date; earlier period targets
            remain unchanged.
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
        <h2 className="text-lg font-bold">Save an activity comparison</h2>
        <p className="mt-1 text-xs text-stone-500">
          Choose two to four activities. Missing values stay explicit.
        </p>
        <Field label="Comparison name">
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
          purpose="comparison"
          onToggle={toggleComparison}
        />
        <Button
          type="submit"
          disabled={
            createComparison.isPending || comparisonActivities.length < 2
          }
          className="mt-4"
        >
          Save comparison
        </Button>
      </form>

      <form
        onSubmit={submitRouteGroup}
        className="mt-4 rounded-2xl border border-white/10 p-4"
      >
        <h2 className="text-lg font-bold">Create a manual route group</h2>
        <p className="mt-1 text-xs text-stone-500">
          Choose any activities yourself. GPS geometry is not used for matching.
        </p>
        <Field label="Route group name">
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
          purpose="route group"
          onToggle={toggleRoute}
        />
        <Button
          type="submit"
          disabled={createRouteGroup.isPending || routeActivities.length === 0}
          className="mt-4"
        >
          Save route group
        </Button>
      </form>

      <form
        onSubmit={submitShoe}
        className="mt-4 grid gap-4 rounded-2xl border border-white/10 p-4 sm:grid-cols-2"
      >
        <div className="sm:col-span-2">
          <h2 className="text-lg font-bold">Add a shoe</h2>
          <p className="mt-1 text-xs text-stone-500">
            Usage starts at 0 km and only assigned recorded activity distance is
            added.
          </p>
        </div>
        <Field label="Shoe name">
          <input
            value={shoeName}
            onChange={(event) => setShoeName(event.target.value)}
            required
            className={inputClass}
          />
        </Field>
        <Field label="Brand (optional)">
          <input
            value={shoeBrand}
            onChange={(event) => setShoeBrand(event.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label="Model (optional)">
          <input
            value={shoeModel}
            onChange={(event) => setShoeModel(event.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label="Usage reminder (km)">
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
          {createShoe.isPending ? "Adding…" : "Add shoe"}
        </Button>
      </form>

      {data.shoes.length > 0 ? (
        <div className="mt-4 rounded-2xl border border-white/10 p-4">
          <h2 className="text-lg font-bold">Shoe profile</h2>
          <ul className="mt-3 space-y-3">
            {data.shoes.map((usage) => (
              <li
                key={usage.shoe.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/[0.03] p-3"
              >
                <div>
                  <strong>{usage.shoe.name}</strong>
                  <p className="text-xs text-stone-500">
                    {usage.isDefault
                      ? "Current import default"
                      : "Not the import default"}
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
                        ? `Clear ${usage.shoe.name} as default`
                        : `Use ${usage.shoe.name} by default`}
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
                      Archive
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
          <h2 className="text-lg font-bold">Activity shoes</h2>
          <p className="mt-1 text-xs text-stone-500">
            Assignments can be changed without modifying imported FIT data.
          </p>
          <ul className="mt-3 space-y-3">
            {activities.map((activity) => (
              <li
                key={activity.id}
                className="grid gap-2 rounded-xl bg-white/[0.03] p-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end"
              >
                <span className="self-center text-sm capitalize">
                  {activity.sport} · {activity.localDate} ·{" "}
                  {activity.distanceM == null
                    ? "distance unavailable"
                    : formatDistance(activity.distanceM)}
                </span>
                <label className="text-xs text-stone-400">
                  <span className="sr-only">
                    Shoe for {activity.sport} on {activity.localDate}
                  </span>
                  <select
                    aria-label={`Shoe for ${activity.sport} on ${activity.localDate}`}
                    value={data.activityShoeIds[activity.id] ?? ""}
                    onChange={(event) =>
                      assignShoe.mutate({
                        activityId: activity.id,
                        shoeId: event.target.value || undefined,
                      })
                    }
                    className={inputClass}
                  >
                    <option value="">No shoe</option>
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
                  aria-label={`Remove ${activity.sport} on ${activity.localDate}`}
                  onClick={() => removeActivity.mutate(activity.id)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {data.removedActivities.length > 0 ? (
        <div className="mt-4 rounded-2xl border border-white/10 p-4">
          <h2 className="text-lg font-bold">Removed activities</h2>
          <p className="mt-1 text-xs text-stone-500">
            Removed workouts do not count toward goals, records or shoes. Their
            original FIT remains local.
          </p>
          <ul className="mt-3 space-y-2">
            {data.removedActivities.map((activity) => (
              <li
                key={activity.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/[0.03] p-3"
              >
                <span className="text-sm capitalize">
                  {activity.sport} · {activity.localDate}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  aria-label={`Restore ${activity.sport} on ${activity.localDate}`}
                  onClick={() => restoreActivity.mutate(activity.id)}
                >
                  Restore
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
  const description = `${progress.sport} ${progress.goal.cadence} ${progress.goal.measure}`;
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
        <label className="mt-1 block text-xs text-stone-500">
          Revision date
          <input
            type="date"
            min={earliestDate}
            value={revisionDate}
            onChange={(event) => setRevisionDate(event.target.value)}
            className="ml-2 rounded-lg border border-white/15 bg-stone-950 px-2 py-1"
          />
        </label>
      </div>
      <Field label={`Revised target for ${description}`}>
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
        aria-label={`Revise ${description} goal`}
      >
        Revise
      </Button>
      <Button
        type="button"
        variant="outline"
        className="border-red-300/30 text-red-200"
        onClick={onArchive}
        aria-label={`Archive ${description} goal`}
      >
        Archive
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
      <legend className="sr-only">Activities for {purpose}</legend>
      {activities.map((activity) => (
        <label
          key={activity.id}
          className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 p-3 text-sm"
        >
          <input
            type="checkbox"
            checked={selected.includes(activity.id)}
            onChange={() => onToggle(activity.id)}
            aria-label={`Select ${activity.sport} on ${activity.localDate} for ${purpose}`}
          />
          <span className="min-w-0 capitalize">
            {activity.sport} · {activity.localDate} ·{" "}
            {activity.distanceM == null
              ? "distance unavailable"
              : formatDistance(activity.distanceM)}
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
  subtitle: string;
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
          <p className="text-sm text-stone-500">{subtitle}</p>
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

function nextDate(date: string): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

function formatDistance(metres: number): string {
  return `${(metres / 1_000).toFixed(2)} km`;
}

function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.round((seconds % 3_600) / 60);
  return hours > 0 ? `${hours} h ${minutes} min` : `${minutes} min`;
}

function formatPace(seconds: number): string {
  const rounded = Math.round(seconds);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")} /km`;
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function formatSignedDistance(value: number | null): string {
  return value == null
    ? "unavailable"
    : `${signed(Number((value / 1_000).toFixed(2)))} km`;
}

function formatSignedDuration(value: number | null): string {
  return value == null ? "unavailable" : `${signed(Math.round(value))} s`;
}

function formatSignedPace(value: number | null): string {
  return value == null ? "unavailable" : `${signed(Math.round(value))} s/km`;
}

function formatAchievement(achievement: Achievement): string {
  return achievement.unit === "s/km"
    ? formatPace(achievement.value)
    : formatDuration(achievement.value);
}
