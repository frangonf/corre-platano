import { useQuery, useMutation } from "@tanstack/react-query";
import {
  useNavigate,
  useRouteContext,
  useSearch,
} from "@tanstack/react-router";

import { activitiesListOptions } from "@/features/activities/queries";
import { useSchedule } from "@/features/planner/useSchedule";
import { localDateOffset } from "@/lib/date";
import { TodayPage } from "@/features/today/TodayPage";
import type { LoadMethod } from "@/lib/tauri-metrics";

export function TodayScreen() {
  const { metrics, planner, library, tracking } = useRouteContext({
    from: "/",
  });
  const navigate = useNavigate();
  const { method } = useSearch({ from: "/" });
  const start = useMutation({
    mutationFn: () => library.startImport(),
    onSuccess: async (job) => {
      if (!job) return;
      await navigate({
        to: "/activities",
        search: { importJob: job.id, sport: "all" },
      });
    },
  });
  const date = localDateOffset(0);
  const dashboard = useQuery({
    queryKey: ["tracking-dashboard", date],
    queryFn: () => tracking.dashboard(date),
  });
  const libraryList = useQuery(activitiesListOptions(library));
  const schedule = useSchedule(planner);
  const startDay = localDateOffset(-7);
  const endDay = localDateOffset(7);
  const upcoming = useQuery({
    queryKey: ["planner-calendar", startDay, endDay],
    queryFn: () => planner.calendar(startDay, endDay),
    networkMode: "always",
  });

  return (
    <TodayPage
      api={metrics}
      firstVisit={
        libraryList.data?.length === 0 &&
        upcoming.data?.plans.length === 0 &&
        !upcoming.data.actualActivities.length
      }
      onImport={() => start.mutate()}
      importing={start.isPending}
      importFailed={start.isError}
      dashboard={dashboard.data}
      latest={libraryList.data?.find((a) => a.duplicateStatus === "clear")}
      extrasUnavailable={
        schedule.isError ||
        upcoming.isError ||
        dashboard.isError ||
        libraryList.isError
      }
      method={method}
      calendar={upcoming.data}
      schedule={schedule.isError || schedule.isFetching ? null : schedule.data}
      upcomingPlans={
        upcoming.data?.plans.filter((p) => p.localDate >= date) ?? []
      }
      onMethodChange={(next: LoadMethod) => {
        void navigate({ to: "/", search: { method: next } });
      }}
    />
  );
}
