import { open as openDialog } from "@tauri-apps/plugin-dialog";

import { m } from "@/paraglide/messages.js";

export async function pickMapPack(): Promise<string | null> {
  return openDialog({
    multiple: false,
    directory: false,
    pickerMode: "document",
    filters: [
      {
        name: m.common_picker_map_pack(),
        extensions:
          import.meta.env.TAURI_ENV_PLATFORM === "android"
            ? ["application/octet-stream"]
            : ["pmtiles"],
      },
    ],
  });
}
