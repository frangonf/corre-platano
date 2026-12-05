import { useQuery } from "@tanstack/react-query";
import {
  useNavigate,
  useRouteContext,
  useSearch,
} from "@tanstack/react-router";

import { localDateOffset } from "@/lib/date";
import { TodayPage } from "@/features/today/TodayPage";
import type { LoadMethod } from "@/lib/tauri-metrics";

export function TodayScreen() {
  const { metrics, planner } = useRouteContext({ from: "/" });
  const navigate = useNavigate();
  const { method } = useSearch({ from: "/" });
  const upcoming = useQuery({
    queryKey: ["planner-calendar", localDateOffset(0), localDateOffset(7)],
    queryFn: () => planner.calendar(localDateOffset(0), localDateOffset(7)),
    networkMode: "always",
  });

  return (
    <TodayPage
      api={metrics}
      method={method}
      upcomingPlans={upcoming.data?.plans ?? []}
      onMethodChange={(next: LoadMethod) => {
        void navigate({ to: "/", search: { method: next } });
      }}
    />
  );
}
