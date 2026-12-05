import type { QueryClient } from "@tanstack/react-query";

import type { CoachRunController } from "./features/coach/run-controller";
import type { ActivityLibraryApi } from "./lib/activity-library";
import type { CoachApi } from "./lib/coach";
import type { MapsApi } from "./lib/maps";
import type {
  createPortableSnapshot,
  restorePortableSnapshot,
  watchOpenedFitImports,
} from "./lib/tauri-library";
import type { PlannerApi } from "./lib/planner";
import type { MetricsApi } from "./lib/tauri-metrics";
import type { TrackingApi } from "./lib/tracking";

export type AppRouterContext = {
  queryClient: QueryClient;
  library: ActivityLibraryApi;
  coachApi: CoachApi;
  coachRuns: CoachRunController;
  maps: MapsApi;
  metrics: MetricsApi;
  planner: PlannerApi;
  tracking: TrackingApi;
  watchOpenedFits: typeof watchOpenedFitImports;
  createSnapshot: typeof createPortableSnapshot;
  restoreSnapshot: typeof restorePortableSnapshot;
};
