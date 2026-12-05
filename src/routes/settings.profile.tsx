import { createFileRoute } from "@tanstack/react-router";

import { ProfileScreen } from "@/features/settings/ProfileScreen";

export const Route = createFileRoute("/settings/profile")({
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData({
        queryKey: ["profile-history"],
        queryFn: context.metrics.profileHistory,
        networkMode: "always",
      }),
      context.queryClient.ensureQueryData({
        queryKey: ["load-seed"],
        queryFn: context.metrics.loadSeed,
        networkMode: "always",
      }),
    ]),
  component: ProfileScreen,
});
