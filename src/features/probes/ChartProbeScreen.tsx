import { m } from "@/paraglide/messages.js";
import { useRouteContext } from "@tanstack/react-router";

import { ChartProbe } from "./ChartProbe";
import { ProbeScreen } from "./ProbeScreen";

export function ChartProbeScreen() {
  const { library, metrics } = useRouteContext({ from: "/probes/chart" });
  return (
    <ProbeScreen
      title={m.settings_probe_chart_link()}
      closeLabel={m.probe_chart_close()}
    >
      <ChartProbe api={library} metricsApi={metrics} />
    </ProbeScreen>
  );
}
