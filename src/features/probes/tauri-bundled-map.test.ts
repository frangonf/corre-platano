import { expect, test, vi } from "vitest";

const pathApi = vi.hoisted(() => ({ resolveResource: vi.fn() }));

vi.mock("@tauri-apps/api/path", () => ({
  resolveResource: pathApi.resolveResource,
}));

import {
  BUNDLED_LUGO_ARCHIVE,
  resolveBundledLugoArchive,
} from "./tauri-bundled-map";

test("resolves the bundled Lugo archive from Tauri resources", async () => {
  pathApi.resolveResource.mockResolvedValue(
    "/data/user/0/com.frangonf.correplatano/files/maps/lugo-s0.pmtiles",
  );

  await expect(resolveBundledLugoArchive()).resolves.toBe(
    "/data/user/0/com.frangonf.correplatano/files/maps/lugo-s0.pmtiles",
  );
  expect(pathApi.resolveResource).toHaveBeenCalledWith("maps/lugo-s0.pmtiles");
  expect(BUNDLED_LUGO_ARCHIVE).toBe("maps/lugo-s0.pmtiles");
});
