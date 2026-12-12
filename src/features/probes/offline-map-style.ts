import { m } from "@/paraglide/messages.js";
import { layers, namedFlavor } from "@protomaps/basemaps";
import type { LayerSpecification, StyleSpecification } from "maplibre-gl";

const OFFLINE_TEXT_LAYERS = new Set([
  "address_label",
  "earth_label_islands",
  "places_country",
  "places_locality",
  "places_region",
  "places_subplace",
  "roads_labels_major",
  "roads_labels_minor",
  "water_label_lakes",
  "water_label_ocean",
  "water_waterway_label",
]);

function removeIconProperties(layer: LayerSpecification): LayerSpecification {
  if (layer.type !== "symbol") return layer;

  const withoutIcons = (properties: object | undefined) =>
    Object.fromEntries(
      Object.entries(properties ?? {}).filter(
        ([name]) => !name.startsWith("icon-"),
      ),
    );

  return {
    ...layer,
    layout: withoutIcons(layer.layout),
    paint: withoutIcons(layer.paint),
  };
}

export function mapControlLocale() {
  return {
    "Map.Title": m.map_control_title(),
    "Marker.Title": m.map_control_marker(),
    "NavigationControl.ResetBearing": m.map_control_north(),
    "NavigationControl.ZoomIn": m.map_control_zoom_in(),
    "NavigationControl.ZoomOut": m.map_control_zoom_out(),
    "ScaleControl.Meters": m.activities_unit_m(),
    "ScaleControl.Kilometers": m.map_control_kilometres(),
  };
}
export function createOfflineMapStyle(archiveKey: string): StyleSpecification {
  const offlineLayers = layers("protomaps", namedFlavor("light"), {
    lang: "es",
  })
    .filter(
      (layer) => layer.type !== "symbol" || OFFLINE_TEXT_LAYERS.has(layer.id),
    )
    .map(removeIconProperties);
  const buildings3d: LayerSpecification = {
    id: "buildings-3d",
    type: "fill-extrusion",
    source: "protomaps",
    "source-layer": "buildings",
    minzoom: 14,
    filter: ["has", "height"],
    paint: {
      "fill-extrusion-color": "#d6d3d1",
      "fill-extrusion-height": ["coalesce", ["get", "height"], 0],
      "fill-extrusion-base": ["coalesce", ["get", "min_height"], 0],
      "fill-extrusion-opacity": 0.72,
      "fill-extrusion-vertical-gradient": true,
    },
  };
  const firstSymbolIndex = offlineLayers.findIndex(
    (layer) => layer.type === "symbol",
  );
  offlineLayers.splice(
    firstSymbolIndex < 0 ? offlineLayers.length : firstSymbolIndex,
    0,
    buildings3d,
  );

  return {
    version: 8,
    glyphs: "./fonts/{fontstack}/{range}.pbf",
    sources: {
      protomaps: {
        type: "vector",
        url: `pmtiles://${archiveKey}`,
        attribution: m.map_attribution(),
      },
    },
    layers: offlineLayers,
  };
}
