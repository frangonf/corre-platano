import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { useState } from "react";

import { CoachRunController } from "@/features/coach/run-controller";
import type { ActivityLibraryApi } from "@/lib/activity-library";
import { tauriCoach, type CoachApi } from "@/lib/coach";
import type { MapsApi } from "@/lib/maps";
import type { PlannerApi } from "@/lib/planner";
import {
  createPortableSnapshot,
  restorePortableSnapshot,
  tauriActivityLibrary,
  watchOpenedFitImports,
} from "@/lib/tauri-library";
import { tauriMaps } from "@/lib/tauri-maps";
import { tauriMetrics, type MetricsApi } from "@/lib/tauri-metrics";
import { tauriPlanner } from "@/lib/tauri-planner";
import { tauriTracking } from "@/lib/tauri-tracking";
import type { TrackingApi } from "@/lib/tracking";
import { createAppRouter } from "@/router";

type AppProps = {
  libraryApi?: ActivityLibraryApi;
  coachApi?: CoachApi;
  mapsApi?: MapsApi;
  metricsApi?: MetricsApi;
  plannerApi?: PlannerApi;
  trackingApi?: TrackingApi;
  watchOpenedFits?: typeof watchOpenedFitImports;
  createSnapshot?: typeof createPortableSnapshot;
  restoreSnapshot?: typeof restorePortableSnapshot;
};

export default function App({
  libraryApi = tauriActivityLibrary,
  coachApi = tauriCoach,
  mapsApi = tauriMaps,
  metricsApi = tauriMetrics,
  plannerApi = tauriPlanner,
  trackingApi = tauriTracking,
  watchOpenedFits = watchOpenedFitImports,
  createSnapshot = createPortableSnapshot,
  restoreSnapshot = restorePortableSnapshot,
}: AppProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { networkMode: "always", retry: false },
          mutations: { networkMode: "always", retry: false },
        },
      }),
  );
  const [coachRuns] = useState(() => new CoachRunController(coachApi));
  const [router] = useState(() =>
    createAppRouter({
      queryClient,
      library: libraryApi,
      coachApi,
      coachRuns,
      maps: mapsApi,
      metrics: metricsApi,
      planner: plannerApi,
      tracking: trackingApi,
      watchOpenedFits,
      createSnapshot,
      restoreSnapshot,
    }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
