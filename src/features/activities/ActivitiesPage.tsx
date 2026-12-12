import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { ArrowRightLeft, ChevronRight, Search } from "lucide-react";
import { WorkoutInbox } from "./WorkoutInbox";
import { ComparisonGrid } from "@/features/tracking/TrackingPage";
import type { TrackingApi } from "@/lib/tracking";
import { Button } from "@/components/ui/button";
import { m } from "@/paraglide/messages.js";
import { formatLocalDateWithYear } from "@/lib/date";
import type {
  ActivityLibraryApi,
  ActivityListItem,
  DuplicateCandidate,
  DuplicateResolution,
  ImportJob,
} from "@/lib/activity-library";

export type { ActivityLibraryApi } from "@/lib/activity-library";

import {
  formatDistance,
  formatDuration,
  formatSport,
  sportName,
} from "./format";
import { activityKeys, activitiesListOptions } from "./queries";

const sportFilters = ["all", "running", "walking"] as const;

export type SportFilter = (typeof sportFilters)[number];

type ActivitiesPageProps = {
  tracking?: Pick<TrackingApi, "createSavedComparison">;
  api: ActivityLibraryApi;
  onSelectActivity: (activityId: string) => void;
  sportFilter?: SportFilter;
  importJobId?: number | undefined;
  onSportFilterChange?: (sport: SportFilter) => void;
};

export function ActivitiesPage({
  api,
  tracking,
  onSelectActivity,
  sportFilter = "all",
  importJobId,
  onSportFilterChange,
}: ActivitiesPageProps) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<string[] | null>(null);
  const [name, setName] = useState("");
  const comparison = useMutation({
    mutationFn: async (api: Pick<TrackingApi, "createSavedComparison">) =>
      api.createSavedComparison({
        name: name.trim(),
        activityIds: selection ?? [],
      }),
    onSuccess: async () => {
      setSelection(null);
      setName("");
      await queryClient.invalidateQueries({ queryKey: ["tracking-dashboard"] });
    },
  });
  const [selectedJobId, setSelectedJobId] = useState<number>();
  const currentJobId = selectedJobId ?? importJobId;
  const activities = useQuery({
    ...activitiesListOptions(api),
    networkMode: "always",
  });
  const duplicates = useQuery({
    queryKey: ["semantic-duplicates"],
    queryFn: api.listDuplicateCandidates,
    networkMode: "always",
  });
  const importJob = useQuery({
    queryKey: ["import-job", currentJobId],
    queryFn: () => api.getImportJob(currentJobId as number),
    enabled: currentJobId !== undefined,
    networkMode: "always",
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "queued" || status === "running" ? 500 : false;
    },
  });
  const importMutation = useMutation({
    mutationFn: api.startImport,
    networkMode: "always",
    onSuccess: (job) => {
      if (job !== null) {
        setSelectedJobId(job.id);
      }
    },
  });
  const resolveDuplicateMutation = useMutation({
    mutationFn: ({
      candidateId,
      resolution,
    }: {
      candidateId: number;
      resolution: DuplicateResolution;
    }) => api.resolveDuplicate(candidateId, resolution),
    networkMode: "always",
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: activityKeys.all }),
        queryClient.invalidateQueries({ queryKey: ["semantic-duplicates"] }),
      ]);
    },
  });
  const cancelMutation = useMutation({
    mutationFn: (jobId: number) => api.cancelImportJob(jobId),
    networkMode: "always",
  });
  useEffect(() => {
    const status = importJob.data?.status;
    if (
      status === "completed" ||
      status === "completedWithErrors" ||
      status === "cancelled"
    ) {
      void queryClient.invalidateQueries({ queryKey: activityKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["planner-calendar"] });
      void queryClient.invalidateQueries({ queryKey: ["daily-series"] });
      void queryClient.invalidateQueries({
        queryKey: ["recent-activity-summary"],
      });
      void queryClient.invalidateQueries({ queryKey: ["tracking-dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["semantic-duplicates"] });
    }
  }, [importJob.data?.id, importJob.data?.status, queryClient]);

  if (activities.isPending) {
    return <p role="status">{m.activities_list_loading()}</p>;
  }
  if (activities.isError) {
    return (
      <section>
        <h1>{m.activities_page_title()}</h1>
        <h2>{m.activities_list_load_error()}</h2>
        <p>{m.common_error_generic()}</p>
        <details>
          <summary>{m.common_technical_details()}</summary>
          <pre>{String(activities.error)}</pre>
        </details>
        <Button onClick={() => void activities.refetch()}>
          {m.common_retry()}
        </Button>
      </section>
    );
  }

  const term = query.trim().toLocaleLowerCase();
  const visibleActivities = activities.data.filter(
    (a) =>
      (sportFilter === "all" || a.sport === sportFilter) &&
      (!term ||
        [
          a.localDate,
          formatLocalDateWithYear(a.localDate),
          sportName(a.sport),
          a.note,
          formatDistance(a.distanceM),
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(term)),
  );
  const selected = selection;
  function toggle(id: string) {
    setSelection((previous) =>
      previous?.includes(id)
        ? previous.filter((value) => value !== id)
        : [...(previous ?? []), id],
    );
  }

  return (
    <section aria-label={m.activities_page_title()} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">{m.activities_page_title()}</h1>
        <Button
          disabled={importMutation.isPending}
          onClick={() => importMutation.mutate()}
        >
          {importMutation.isPending
            ? m.activities_import_progress()
            : m.activities_import_button()}
        </Button>
      </div>
      <WorkoutInbox onJob={setSelectedJobId} />
      {importMutation.isError && <p role="alert">{m.ux_first_failed()}</p>}
      {activities.data.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="border-divider bg-surface focus-within:ring-brand flex min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-2xl border px-3 focus-within:ring-2">
            <Search
              aria-hidden="true"
              size={18}
              className="shrink-0 text-stone-400"
            />
            <input
              type="search"
              className="min-w-0 flex-1 bg-transparent focus-visible:outline-none"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={m.ux_search()}
              placeholder={m.ux_search_short()}
            />
          </label>
          {tracking && activities.data.length > 1 && (
            <Button
              variant="outline"
              aria-pressed={selected !== null}
              disabled={comparison.isPending}
              onClick={() => {
                comparison.reset();
                setSelection(selected ? null : []);
              }}
            >
              <ArrowRightLeft size={16} aria-hidden="true" />
              {selected ? m.ux_close_compare() : m.ux_compare()}
            </Button>
          )}
        </div>
      )}
      {onSportFilterChange ? (
        <div
          role="group"
          aria-label={m.activities_sport_filter_label()}
          className="flex flex-wrap gap-2"
        >
          {sportFilters.map((filter) => (
            <Button
              key={filter}
              aria-pressed={sportFilter === filter}
              variant={sportFilter === filter ? "default" : "outline"}
              onClick={() => onSportFilterChange(filter)}
            >
              {filter === "all"
                ? m.activities_sport_all()
                : formatSport(filter)}
            </Button>
          ))}
        </div>
      ) : null}
      {duplicates.isError || resolveDuplicateMutation.isError ? (
        <p role="alert">{m.ux_review_error()}</p>
      ) : null}
      <DuplicateReview
        activities={activities.data}
        onView={onSelectActivity}
        candidates={duplicates.data ?? []}
        resolving={resolveDuplicateMutation.isPending}
        onResolve={(candidateId, resolution) =>
          resolveDuplicateMutation.mutate({ candidateId, resolution })
        }
      />
      <ImportJobStatus
        job={importJob.data}
        activities={activities.data}
        onView={onSelectActivity}
        cancelling={cancelMutation.isPending}
        onCancel={(jobId) => cancelMutation.mutate(jobId)}
      />
      {selected && tracking && (
        <form
          className="panel space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (
              !comparison.isPending &&
              name.trim() &&
              selected.length >= 2 &&
              selected.every((id) => activities.data.some((a) => a.id === id))
            )
              comparison.mutate(tracking);
          }}
        >
          <h2 className="font-bold">{m.tracking_comparison_form_title()}</h2>
          <p className="text-sm text-stone-300">
            {m.tracking_comparison_form_hint()} {m.tracking_comparison_note()}
          </p>
          {selected.map((id, index) => {
            const a = activities.data.find((item) => item.id === id);
            return (
              <button
                key={id}
                type="button"
                className="block min-h-11 w-full text-left text-sm text-yellow-200"
                disabled={comparison.isPending}
                onClick={() => toggle(id)}
              >
                {index + 1}.{" "}
                {a
                  ? formatLocalDateWithYear(a.localDate) +
                    " · " +
                    formatDistance(a.distanceM)
                  : m.activities_detail_unavailable()}{" "}
                · {m.ux_remove_selection()}
              </button>
            );
          })}
          <input
            className="border-divider w-full rounded-xl border bg-stone-950 px-3"
            value={name}
            disabled={comparison.isPending}
            required
            aria-label={m.tracking_comparison_name_label()}
            placeholder={m.tracking_comparison_name_label()}
            onChange={(event) => setName(event.target.value)}
          />
          <Button
            type="submit"
            disabled={
              comparison.isPending ||
              !name.trim() ||
              selected.length < 2 ||
              !selected.every((id) => activities.data.some((a) => a.id === id))
            }
          >
            {m.tracking_comparison_save_button()}
          </Button>
          {comparison.isError && <p role="alert">{m.common_error_generic()}</p>}
        </form>
      )}
      {comparison.data && <ComparisonGrid comparisons={[comparison.data]} />}
      {visibleActivities.length === 0 && term ? (
        <div className="panel">
          <p>{m.ux_no_results()}</p>
          <Button
            className="mt-3"
            variant="outline"
            onClick={() => setQuery("")}
          >
            {m.ux_clear_search()}
          </Button>
        </div>
      ) : visibleActivities.length === 0 ? (
        <section className="rounded-3xl border border-white/10 bg-white/[0.035] p-6">
          <h2 className="text-xl font-bold">
            {activities.data.length === 0
              ? m.activities_empty_title()
              : m.activities_empty_filtered_title()}
          </h2>
          <p className="mt-2 text-stone-400">
            {activities.data.length === 0
              ? m.activities_empty_hint()
              : m.activities_empty_filtered_hint()}
          </p>
        </section>
      ) : (
        <ul>
          {visibleActivities.map((activity) => {
            const chosen = selected?.includes(activity.id) ?? false;
            return (
              <li key={activity.id} className="action-row flex-wrap">
                <div className="min-w-0 flex-[1_1_10rem]">
                  <p className="text-sm text-stone-400">
                    {formatLocalDateWithYear(activity.localDate)}
                  </p>
                  <h2 className="mt-1 font-bold capitalize">
                    {sportName(activity.sport)}
                  </h2>
                  <p className="text-lg font-semibold">
                    <span>{formatDistance(activity.distanceM)}</span> ·{" "}
                    <span>{formatDuration(activity.timerSeconds)}</span>
                  </p>
                  <p className="text-xs text-stone-300">
                    {m.activities_lap_count({ count: activity.lapCount })}
                    {activity.sessionRpe != null
                      ? " · " + m.ux_rpe({ value: activity.sessionRpe })
                      : null}
                  </p>
                  {activity.note && (
                    <p className="mt-1 line-clamp-2 text-sm text-stone-300">
                      {activity.note}
                    </p>
                  )}
                  {activity.duplicateStatus === "needs_review" && (
                    <p className="text-sm text-amber-200">
                      {m.activities_duplicate_needs_review()}
                    </p>
                  )}
                </div>
                {selected ? (
                  <Button
                    variant={chosen ? "default" : "outline"}
                    aria-pressed={chosen}
                    disabled={
                      comparison.isPending || (!chosen && selected.length >= 4)
                    }
                    onClick={() => toggle(activity.id)}
                  >
                    {chosen
                      ? m.ux_selected({
                          index: selected.indexOf(activity.id) + 1,
                        })
                      : m.ux_select()}
                  </Button>
                ) : (
                  <button
                    className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-yellow-300"
                    onClick={() => onSelectActivity(activity.id)}
                  >
                    {m.activities_view_button()}
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function DuplicateReview({
  activities,
  onView,
  candidates,
  resolving,
  onResolve,
}: {
  activities: ActivityListItem[];
  onView: (id: string) => void;
  candidates: DuplicateCandidate[];
  resolving: boolean;
  onResolve: (candidateId: number, resolution: DuplicateResolution) => void;
}) {
  const pending = candidates.filter(
    (candidate) => candidate.status === "pending",
  );
  if (pending.length === 0) {
    return null;
  }
  const byId = new Map(activities.map((a) => [a.id, a]));
  return (
    <section className="space-y-4">
      {pending.map((candidate) => {
        const existing = byId.get(candidate.existingActivityId);
        const incoming = byId.get(candidate.candidateActivityId);
        if (!existing || !incoming) return null;
        return (
          <article
            key={candidate.id}
            className="rounded-3xl border border-amber-300/30 bg-amber-300/5 p-4"
          >
            <h3 className="font-bold text-amber-200">
              {m.activities_duplicate_title()}
            </h3>
            {[existing, incoming].map((activity) => (
              <button
                key={activity.id}
                type="button"
                className="mt-3 block w-full rounded-xl border border-white/15 p-3 text-left"
                onClick={() => onView(activity.id)}
              >
                <span className="block text-xs text-stone-300">
                  {activity === existing ? m.ux_existing() : m.ux_incoming()}
                </span>
                <strong>
                  {formatSport(activity.sport)} ·{" "}
                  {formatDistance(activity.distanceM)} ·{" "}
                  {formatDuration(activity.timerSeconds)}
                </strong>
                <span className="block text-sm text-stone-300">
                  {m.activities_start_time_utc({
                    value: new Date(activity.startTimeUtc * 1000)
                      .toISOString()
                      .slice(0, 19)
                      .replace("T", " "),
                  })}
                </span>
                <span className="text-sm text-yellow-200">
                  {m.ux_inspect()}
                </span>
              </button>
            ))}
            <p className="my-3 text-sm text-stone-300">
              {m.ux_duplicate_hint()}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={resolving}
                onClick={() => onResolve(candidate.id, "sameWorkout")}
              >
                {m.activities_duplicate_same_workout()}
              </Button>
              <Button
                variant="outline"
                disabled={resolving}
                onClick={() => onResolve(candidate.id, "keepSeparate")}
              >
                {m.activities_duplicate_keep_separate()}
              </Button>
            </div>
          </article>
        );
      })}
    </section>
  );
}

function ImportJobStatus({
  job,
  activities,
  onView,
  cancelling,
  onCancel,
}: {
  job: ImportJob | null | undefined;
  activities: ActivityListItem[];
  onView: (id: string) => void;
  cancelling: boolean;
  onCancel: (jobId: number) => void;
}) {
  if (job === undefined || job === null) {
    return null;
  }
  const succeeded = job.items.filter((item) =>
    ["succeeded", "imported", "exactDuplicate"].includes(item.status),
  ).length;
  const active = job.status === "queued" || job.status === "running";
  const imported = new Set(
    job.items.flatMap((item) =>
      item.status === "imported" ? (item.activityIds ?? []) : [],
    ),
  );
  const review = active
    ? []
    : activities.filter(
        (a) => a.duplicateStatus === "clear" && imported.has(a.id),
      );
  const open = (a: ActivityListItem) => (
    <button
      type="button"
      className="action-row text-brand text-sm"
      key={a.id}
      onClick={() => onView(a.id)}
    >
      <span>
        <strong>{m.focus_review()}</strong>
        <span className="block text-stone-300">
          {formatLocalDateWithYear(a.localDate)} · {formatSport(a.sport)} ·{" "}
          {formatDuration(a.timerSeconds)}
        </span>
      </span>
      <ChevronRight className="ml-auto shrink-0" aria-hidden="true" />
    </button>
  );
  return (
    <aside
      className="mt-4 rounded-2xl border border-white/10 p-4"
      aria-live="polite"
    >
      <p className="font-semibold">
        {active
          ? m.activities_import_progress_count({
              done: job.completedFiles,
              total: job.totalFiles,
            })
          : m.activities_imported_count({
              done: succeeded,
              total: job.totalFiles,
            })}
      </p>
      {review[0] && open(review[0])}
      {review.length > 1 && (
        <details>
          <summary className="text-sm">
            {m.finish_more({ count: review.length - 1 })}
          </summary>
          {review.slice(1).map(open)}
        </details>
      )}
      {active ? (
        <Button
          className="mt-3"
          variant="outline"
          disabled={cancelling}
          onClick={() => onCancel(job.id)}
        >
          {m.activities_import_cancel()}
        </Button>
      ) : null}
      <ul className="mt-3 space-y-2">
        {job.items
          .filter((item) => item.status === "failed")
          .map((item) => (
            <li key={item.ordinal} className="text-sm text-red-300">
              <strong>{item.sourceName}</strong>:{" "}
              <span>{m.activities_import_failed()}</span>
              {item.errorMessage ? (
                <details>
                  <summary>{m.common_technical_details()}</summary>
                  <pre className="whitespace-pre-wrap">{item.errorMessage}</pre>
                </details>
              ) : null}
            </li>
          ))}
      </ul>
    </aside>
  );
}
