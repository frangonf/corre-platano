import { invoke } from "@tauri-apps/api/core";

import type { MapsApi } from "./maps";

export const tauriMaps: MapsApi = {
  packStatus: () => invoke("map_pack_status"),
  installPack: (path) => invoke("install_map_pack", { path }),
  removePack: () => invoke("remove_map_pack"),
  activityRoute: (activityId) => invoke("activity_route", { activityId }),
  activityTerrainProfile: (activityId) =>
    invoke("activity_terrain_profile", { activityId }),
};
