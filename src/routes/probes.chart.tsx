import { createFileRoute, Navigate } from "@tanstack/react-router";

import { ChartProbeScreen } from "@/features/probes/ChartProbeScreen";

export const Route = createFileRoute("/probes/chart")({
  // Development and probe builds (VITE_ENABLE_PROBES=1) only. The literal
  // `import.meta.env` check folds at build time so shipped builds drop these.
  component: () =>
    import.meta.env.DEV || import.meta.env.VITE_ENABLE_PROBES === "1" ? (
      <ChartProbeScreen />
    ) : (
      <Navigate to="/" />
    ),
});
