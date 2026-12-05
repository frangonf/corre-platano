import { createFileRoute } from "@tanstack/react-router";

import { TrackingScreen } from "@/features/tracking/TrackingScreen";

export const Route = createFileRoute("/tracking")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData({
      queryKey: ["activities"],
      queryFn: context.library.listActivities,
      networkMode: "always",
    }),
  component: TrackingScreen,
});
