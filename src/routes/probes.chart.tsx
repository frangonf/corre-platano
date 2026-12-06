import { createFileRoute, Navigate } from "@tanstack/react-router";

import { ChartProbeScreen } from "@/features/probes/ChartProbeScreen";

export const Route = createFileRoute("/probes/chart")({
  component: () =>
    import.meta.env.DEV ? <ChartProbeScreen /> : <Navigate to="/" />,
});
