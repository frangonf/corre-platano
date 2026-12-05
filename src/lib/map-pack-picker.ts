import { open as openDialog } from "@tauri-apps/plugin-dialog";

export async function pickMapPack(): Promise<string | null> {
  return openDialog({
    multiple: false,
    directory: false,
    pickerMode: "document",
    filters: [
      {
        name: "PMTiles map pack",
        extensions:
          import.meta.env.TAURI_ENV_PLATFORM === "android"
            ? ["application/octet-stream"]
            : ["pmtiles"],
      },
    ],
  });
}
