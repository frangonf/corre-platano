import { createFileRoute, Navigate } from "@tanstack/react-router";

import { CoachProbe } from "@/features/probes/CoachProbe";
import { ProbeScreen } from "@/features/probes/ProbeScreen";

export const Route = createFileRoute("/probes/coach")({
  component: () =>
    import.meta.env.DEV ? (
      <ProbeScreen title="Coach probe" closeLabel="Close coach probe">
        <CoachProbe />
      </ProbeScreen>
    ) : (
      <Navigate to="/" />
    ),
});
