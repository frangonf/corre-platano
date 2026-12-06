import { createFileRoute, Navigate } from "@tanstack/react-router";

import { MapProbe } from "@/features/probes/MapProbe";
import { ProbeScreen } from "@/features/probes/ProbeScreen";

export const Route = createFileRoute("/probes/map")({
  component: () =>
    import.meta.env.DEV ? (
      <ProbeScreen title="Map probe" closeLabel="Close map probe">
        <MapProbe />
      </ProbeScreen>
    ) : (
      <Navigate to="/" />
    ),
});
