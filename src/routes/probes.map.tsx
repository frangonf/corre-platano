import { m } from "@/paraglide/messages.js";
import { createFileRoute, Navigate } from "@tanstack/react-router";

import { MapProbe } from "@/features/probes/MapProbe";
import { ProbeScreen } from "@/features/probes/ProbeScreen";

export const Route = createFileRoute("/probes/map")({
  // Development and probe builds (VITE_ENABLE_PROBES=1) only. The literal
  // `import.meta.env` check folds at build time so shipped builds drop these.
  component: () =>
    import.meta.env.DEV || import.meta.env.VITE_ENABLE_PROBES === "1" ? (
      <ProbeScreen
        title={m.settings_probe_map_link()}
        closeLabel={m.probe_map_close()}
      >
        <MapProbe />
      </ProbeScreen>
    ) : (
      <Navigate to="/" />
    ),
});
