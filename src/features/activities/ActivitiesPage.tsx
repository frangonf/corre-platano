import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import type {
  ActivityLibraryApi,
  DuplicateCandidate,
  DuplicateResolution,
  ImportJob,
} from "@/lib/activity-library";

export type { ActivityLibraryApi } from "@/lib/activity-library";

import { formatDistance, formatDuration, formatSport } from "./format";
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
    }
  }, [importJob.data?.status, queryClient]);

  if (activities.isPending) {
    return <p role="status">Loading activities…</p>;
  }
  if (activities.isError) {
    return (
      <section>
        <h1>Activities</h1>
        <h2>Could not load activities</h2>
        <p>{String(activities.error)}</p>
        <Button onClick={() => void activities.refetch()}>Try again</Button>
      </section>
    );
  }

  const visibleActivities =
    sportFilter === "all"
      ? activities.data
      : activities.data.filter((activity) => activity.sport === sportFilter);

  return (
    <section aria-label="Activities" className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-black">Activities</h1>
        <Button
          disabled={importMutation.isPending}
          onClick={() => importMutation.mutate()}
        >
          {importMutation.isPending ? "Importing FIT…" : "Import FIT"}
        </Button>
      </div>
      {onSportFilterChange ? (
        <div
          role="group"
          aria-label="Filter activities by sport"
          className="flex flex-wrap gap-2"
        >
          {sportFilters.map((filter) => (
            <Button
              key={filter}
              variant={sportFilter === filter ? "default" : "outline"}
              onClick={() => onSportFilterChange(filter)}
            >
              {filter === "all" ? "All" : formatSport(filter)}
            </Button>
          ))}
        </div>
      ) : null}
      <DuplicateReview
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
              ? "No activities yet"
              : "No activities for this sport"}
          </h2>
          <p className="mt-2 text-stone-400">
            {activities.data.length === 0
              ? "Import your first FIT file to build your local library."
              : "Switch the sport filter or import another FIT file."}
          </p>
        </section>
      ) : (
        <ul className="space-y-3">
          {visibleActivities.map((activity) => (
            <li
              key={activity.id}
              className="rounded-3xl border border-white/10 bg-white/[0.035] p-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm text-stone-400">{activity.localDate}</p>
                  <h2 className="text-lg font-bold capitalize">
                    {activity.sport}
                  </h2>
                  <p className="mt-2">
                    <span>{formatDistance(activity.distanceM)}</span> ·{" "}
                    <span>{formatDuration(activity.timerSeconds)}</span>
                  </p>
                  <p className="mt-1 text-sm text-stone-400">
                    {activity.lapCount} laps
                  </p>
                  {activity.duplicateStatus === "needs_review" ? (
                    <p className="mt-2 text-sm text-amber-300">
                      Needs duplicate review
                    </p>
                  ) : null}
                </div>
                <Button
                  variant="outline"
                  onClick={() => onSelectActivity(activity.id)}
                >
                  View activity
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
  candidates,
  resolving,
  onResolve,
}: {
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
  return (
    <section className="rounded-2xl border border-amber-300/30 bg-amber-300/5 p-4">
      <h3 className="font-bold text-amber-200">Possible duplicate activity</h3>
      <p className="mt-1 text-sm text-stone-300">
        Both imports are kept separate until you decide. Nothing is merged
        automatically.
      </p>
      {pending.map((candidate) => (
        <div key={candidate.id} className="mt-3 flex flex-wrap gap-2">
          <Button
            disabled={resolving}
            onClick={() => onResolve(candidate.id, "sameWorkout")}
          >
            Same workout
          </Button>
          <Button
            variant="outline"
            disabled={resolving}
            onClick={() => onResolve(candidate.id, "keepSeparate")}
          >
            Keep both separate
          </Button>
        </div>
      ))}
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
          ? `Importing ${job.completedFiles} of ${job.totalFiles} files`
          : `Imported ${succeeded} of ${job.totalFiles} files`}
      </p>
      {active ? (
        <Button
          className="mt-3"
          variant="outline"
          disabled={cancelling}
          onClick={() => onCancel(job.id)}
        >
          Cancel import
        </Button>
      ) : null}
      <ul className="mt-3 space-y-2">
        {job.items
          .filter((item) => item.status === "failed")
          .map((item) => (
            <li key={item.ordinal} className="text-sm text-rose-300">
              <strong>{item.sourceName}</strong>:{" "}
              <span>{item.errorMessage ?? "Import failed"}</span>
            </li>
          ))}
      </ul>
    </aside>
  );
}
