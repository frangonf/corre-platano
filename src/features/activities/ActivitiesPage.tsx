import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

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
  api: ActivityLibraryApi;
  onSelectActivity: (activityId: string) => void;
  sportFilter?: SportFilter;
  importJobId?: number | undefined;
  onSportFilterChange?: (sport: SportFilter) => void;
};

export function ActivitiesPage({
  api,
  onSelectActivity,
  sportFilter = "all",
  importJobId,
  onSportFilterChange,
}: ActivitiesPageProps) {
  const queryClient = useQueryClient();
  const [selectedJobId, setSelectedJobId] = useState<number>();
  const currentJobId = importJobId ?? selectedJobId;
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
      void queryClient.invalidateQueries({ queryKey: ["semantic-duplicates"] });
    }
  }, [importJob.data?.status, queryClient]);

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

  const visibleActivities =
    sportFilter === "all"
      ? activities.data
      : activities.data.filter((activity) => activity.sport === sportFilter);

  return (
    <section aria-label={m.activities_page_title()} className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-black">{m.activities_page_title()}</h1>
        <Button
          disabled={importMutation.isPending}
          onClick={() => importMutation.mutate()}
        >
          {importMutation.isPending
            ? m.activities_import_progress()
            : m.activities_import_button()}
        </Button>
      </div>
      {onSportFilterChange ? (
        <div
          role="group"
          aria-label={m.activities_sport_filter_label()}
          className="flex flex-wrap gap-2"
        >
          {sportFilters.map((filter) => (
            <Button
              key={filter}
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
        cancelling={cancelMutation.isPending}
        onCancel={(jobId) => cancelMutation.mutate(jobId)}
      />
      {visibleActivities.length === 0 ? (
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
        <ul className="divide-y divide-stone-800 rounded-3xl border border-white/10 bg-white/[0.035]">
          {visibleActivities.map((activity) => (
            <li key={activity.id} className="p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm text-stone-400">
                    {formatLocalDateWithYear(activity.localDate)}
                  </p>
                  <h2 className="text-lg font-bold capitalize">
                    {sportName(activity.sport)}
                  </h2>
                  <p className="mt-2">
                    <span>{formatDistance(activity.distanceM)}</span> ·{" "}
                    <span>{formatDuration(activity.timerSeconds)}</span>
                  </p>
                  <p className="mt-1 text-sm text-stone-400">
                    {m.activities_lap_count({ count: activity.lapCount })}
                  </p>
                  {activity.duplicateStatus === "needs_review" ? (
                    <p className="mt-2 text-sm text-amber-300">
                      {m.activities_duplicate_needs_review()}
                    </p>
                  ) : null}
                </div>
                <Button
                  variant="outline"
                  onClick={() => onSelectActivity(activity.id)}
                >
                  {m.activities_view_button()}
                </Button>
              </div>
            </li>
          ))}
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
  cancelling,
  onCancel,
}: {
  job: ImportJob | null | undefined;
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
