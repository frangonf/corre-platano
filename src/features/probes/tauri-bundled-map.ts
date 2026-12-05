import { resolveResource } from "@tauri-apps/api/path";

export const BUNDLED_LUGO_ARCHIVE = "maps/lugo-s0.pmtiles";

export function resolveBundledLugoArchive(): Promise<string> {
  return resolveResource(BUNDLED_LUGO_ARCHIVE);
}
