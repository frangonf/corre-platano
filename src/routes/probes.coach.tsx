import { m } from "@/paraglide/messages.js";
import { createFileRoute, Navigate } from "@tanstack/react-router";

import { CoachProbe } from "@/features/probes/CoachProbe";
import { ProbeScreen } from "@/features/probes/ProbeScreen";

export const Route = createFileRoute("/probes/coach")({
  // Development and probe builds (VITE_ENABLE_PROBES=1) only. The literal
  // `import.meta.env` check folds at build time so shipped builds drop these.
  component: () =>
    import.meta.env.DEV || import.meta.env.VITE_ENABLE_PROBES === "1" ? (
      <ProbeScreen
        title={m.settings_probe_coach_link()}
        closeLabel={m.probe_coach_close()}
      >
        <CoachProbe />
      </ProbeScreen>
    ) : (
      <Navigate to="/" />
    ),
});
