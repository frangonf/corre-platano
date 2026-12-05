import { useRouteContext } from "@tanstack/react-router";

import { ChartProbe } from "./ChartProbe";
import { ProbeScreen } from "./ProbeScreen";

export function ChartProbeScreen() {
  const { library, metrics } = useRouteContext({ from: "/probes/chart" });
  return (
    <ProbeScreen title="Chart probe" closeLabel="Close chart probe">
      <ChartProbe api={library} metricsApi={metrics} />
    </ProbeScreen>
  );
}
