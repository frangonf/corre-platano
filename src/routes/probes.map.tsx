import { createFileRoute } from "@tanstack/react-router";

import { MapProbe } from "@/features/probes/MapProbe";
import { ProbeScreen } from "@/features/probes/ProbeScreen";

export const Route = createFileRoute("/probes/map")({
  component: () => (
    <ProbeScreen title="Map probe" closeLabel="Close map probe">
      <MapProbe />
    </ProbeScreen>
  ),
});
