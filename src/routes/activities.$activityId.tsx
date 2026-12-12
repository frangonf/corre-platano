import { createFileRoute } from "@tanstack/react-router";

import { ActivityDetailScreen } from "@/features/activities/ActivityDetailScreen";
import { activityDetailSearchSchema } from "@/features/activities/activity-view";
import { activityDetailOptions } from "@/features/activities/queries";
import { m } from "@/paraglide/messages.js";
import { DEFAULT_CHART_MAX_POINTS } from "@/lib/tauri-metrics";

export const Route = createFileRoute("/activities/$activityId")({
  validateSearch: activityDetailSearchSchema,
  loader: ({ context, params }) =>
    Promise.all([
      context.queryClient.ensureQueryData(
        activityDetailOptions(context.library, params.activityId),
      ),
      context.queryClient.ensureQueryData({
        queryKey: ["activity-chart", params.activityId],
        queryFn: () =>
          context.metrics.activityChartData(
            params.activityId,
            DEFAULT_CHART_MAX_POINTS,
          ),
        networkMode: "always",
      }),
      context.queryClient.ensureQueryData({
        queryKey: ["activity-metrics", params.activityId],
        queryFn: () => context.metrics.activityMetrics(params.activityId),
        networkMode: "always",
      }),
      context.queryClient.ensureQueryData({
        queryKey: ["activity-route", params.activityId],
        queryFn: () => context.maps.activityRoute(params.activityId),
        networkMode: "always",
      }),
      context.queryClient.ensureQueryData({
        queryKey: ["map-pack"],
        queryFn: () => context.maps.packStatus(),
        networkMode: "always",
      }),
    ]),
  pendingComponent: () => <p role="status">{m.activities_detail_loading()}</p>,
  errorComponent: ({ error }) => (
    <section role="alert">
      <h1>{m.activities_detail_load_error()}</h1>
      <details>
        <summary>{m.common_technical_details()}</summary>
        <pre className="break-words whitespace-pre-wrap">{String(error)}</pre>
      </details>
    </section>
  ),
  component: ActivityDetailScreen,
});
