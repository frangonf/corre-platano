import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { TodayScreen } from "@/features/today/TodayScreen";

const todaySearchSchema = z.object({
  method: z
    .enum(["hr-reserve-trimp", "session-rpe"])
    .default("hr-reserve-trimp"),
});

export const Route = createFileRoute("/")({
  validateSearch: todaySearchSchema,
  loaderDeps: ({ search }) => ({ method: search.method }),
  loader: ({ context, deps }) =>
    Promise.all([
      context.queryClient.ensureQueryData({
        queryKey: ["daily-series", deps.method],
        queryFn: () => context.metrics.dailySeries(deps.method),
        networkMode: "always",
      }),
      context.queryClient.ensureQueryData({
        queryKey: ["recent-activity-summary"],
        queryFn: () => context.metrics.recentActivitySummary(),
        networkMode: "always",
      }),
    ]),
  component: TodayScreen,
});
