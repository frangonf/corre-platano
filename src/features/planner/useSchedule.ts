import { skipToken, useQuery } from "@tanstack/react-query";
import type { PlannerApi } from "@/lib/planner";

export function useSchedule(
  planner?: Pick<PlannerApi, "context">,
  enabled = true,
) {
  return useQuery({
    queryKey: ["planner-calendar", "context"],
    queryFn: planner ? () => planner.context() : skipToken,
    enabled: !!planner && enabled,
    networkMode: "always",
    retry: false,
  });
}
