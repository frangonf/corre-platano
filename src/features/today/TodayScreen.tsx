import { useQuery } from "@tanstack/react-query";
import {
  useNavigate,
  useRouteContext,
  useSearch,
} from "@tanstack/react-router";

import { activitiesListOptions } from "@/features/activities/queries";
import { localDateOffset } from "@/lib/date";
import { TodayPage } from "@/features/today/TodayPage";
import type { LoadMethod } from "@/lib/tauri-metrics";

export function TodayScreen() {
  const { metrics, planner, library, tracking } = useRouteContext({
    from: "/",
  });
  const navigate = useNavigate();
  const { method } = useSearch({ from: "/" });
  const date = localDateOffset(0);
  const dashboard = useQuery({
    queryKey: ["tracking-dashboard", date],
    queryFn: () => tracking.dashboard(date),
  });
  const libraryList = useQuery(activitiesListOptions(library));
  const upcoming = useQuery({
    queryKey: ["planner-calendar", localDateOffset(0), localDateOffset(7)],
    queryFn: () => planner.calendar(localDateOffset(0), localDateOffset(7)),
    networkMode: "always",
  });

  return (
    <TodayPage
      api={metrics}
      dashboard={dashboard.data}
      latest={libraryList.data?.[0]}
      extrasUnavailable={
        upcoming.isError || dashboard.isError || libraryList.isError
      }
      method={method}
      upcomingPlans={upcoming.data?.plans ?? []}
      onMethodChange={(next: LoadMethod) => {
        void navigate({ to: "/", search: { method: next } });
      }}
    />
  );
}
