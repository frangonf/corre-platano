import { createFileRoute } from "@tanstack/react-router";

import { ChartProbeScreen } from "@/features/probes/ChartProbeScreen";

export const Route = createFileRoute("/probes/chart")({
  component: ChartProbeScreen,
});
