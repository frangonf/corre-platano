import { open, SeekMode } from "@tauri-apps/plugin-fs";
import * as maplibregl from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { PMTiles, Protocol } from "pmtiles";

import type { MapHandle } from "./MapProbe";
import {
  createOfflineMapStyle,
  offlineMapRequests,
  mapControlLocale,
} from "./offline-map-style";
import { SeekableRangeSource } from "./tauri-range-source";

const ARCHIVE_KEY = "lugo-local-pack";
const protocol = new Protocol();
let protocolRegistered = false;

function registerProtocol() {
  if (!protocolRegistered) {
    maplibregl.addProtocol("pmtiles", protocol.tile);
    protocolRegistered = true;
  }
}

export function mountOfflineMap(
  element: HTMLElement,
  archivePath: string,
  onReady: () => void,
  onError: (message: string) => void,
): MapHandle {
  maplibregl.setWorkerUrl(maplibreWorkerUrl);
  registerProtocol();
  const source = new SeekableRangeSource(ARCHIVE_KEY, async () => {
    const file = await open(archivePath, { read: true });
    return {
      seek: (offset) => file.seek(offset, SeekMode.Start),
      read: (buffer) => file.read(buffer),
      close: () => file.close(),
    };
  });
  protocol.add(new PMTiles(source));

  const map = new maplibregl.Map({
    container: element,
    locale: mapControlLocale(),
    transformRequest: offlineMapRequests(ARCHIVE_KEY),
    style: createOfflineMapStyle(ARCHIVE_KEY),
    center: [-7.556, 43.012],
    zoom: 14,
    attributionControl: false,
  });
  map.addControl(new maplibregl.NavigationControl(), "top-right");
  map.addControl(
    new maplibregl.ScaleControl({ maxWidth: 100, unit: "metric" }),
    "bottom-left",
  );
  map.once("load", onReady);
  map.on("error", (event) => {
    onError(event.error.message);
  });

  return { destroy: () => map.remove() };
}
