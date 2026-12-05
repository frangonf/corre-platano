import { beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke }));

import { tauriMaps } from "./tauri-maps";

describe("tauri maps", () => {
  beforeEach(() => tauri.invoke.mockReset());

  it("uses typed native commands for pack lifecycle and activity routes", async () => {
    tauri.invoke.mockResolvedValue({ pack: null });
    await tauriMaps.packStatus();
    expect(tauri.invoke).toHaveBeenLastCalledWith("map_pack_status");

    await tauriMaps.installPack("content://downloads/galicia.pmtiles");
    expect(tauri.invoke).toHaveBeenLastCalledWith("install_map_pack", {
      path: "content://downloads/galicia.pmtiles",
    });

    await tauriMaps.removePack();
    expect(tauri.invoke).toHaveBeenLastCalledWith("remove_map_pack");

    await tauriMaps.activityRoute("fit:fictional:0");
    expect(tauri.invoke).toHaveBeenLastCalledWith("activity_route", {
      activityId: "fit:fictional:0",
    });

    await tauriMaps.activityTerrainProfile("fit:fictional:0");
    expect(tauri.invoke).toHaveBeenLastCalledWith("activity_terrain_profile", {
      activityId: "fit:fictional:0",
    });
  });
});
