import { invoke } from "@tauri-apps/api/core";

import type { TrackingApi } from "./tracking";

export const tauriTracking: TrackingApi = {
  dashboard: (onDate) => invoke("tracking_dashboard", { onDate }),
  createGoal: (input) => invoke("create_goal", { input }),
  reviseGoal: (input) => invoke("revise_goal", { input }),
  archiveGoal: (id, expectedRowRevision) =>
    invoke("archive_goal", { id, expectedRowRevision }),
  createShoe: (input) => invoke("create_shoe", { input }),
  archiveShoe: (id, expectedRowRevision) =>
    invoke("archive_shoe", { id, expectedRowRevision }),
  setDefaultShoe: (shoeId) => invoke("set_default_shoe", { shoeId }),
  assignActivityShoe: (activityId, shoeId) =>
    invoke("assign_activity_shoe", { activityId, shoeId }),
  createSavedComparison: (input) =>
    invoke("create_saved_comparison", { input }),
  createRouteGroup: (input) => invoke("create_route_group", { input }),
  removeActivity: (activityId) => invoke("remove_activity", { activityId }),
  restoreActivity: (activityId) => invoke("restore_activity", { activityId }),
};
