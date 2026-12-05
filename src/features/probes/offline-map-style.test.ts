import { describe, expect, it } from "vitest";

import { createOfflineMapStyle } from "./offline-map-style";

describe("offline map style", () => {
  it("uses only the selected PMTiles archive and bundled paint rules", () => {
    const style = createOfflineMapStyle("lugo-probe-pack");
    const serialized = JSON.stringify(style);

    expect(style.sources.protomaps).toMatchObject({
      type: "vector",
      url: "pmtiles://lugo-probe-pack",
    });
    expect(style.layers.some((layer) => layer.type === "line")).toBe(true);
    expect(style.layers.some((layer) => layer.type === "fill")).toBe(true);
    expect(style.layers.some((layer) => layer.type === "symbol")).toBe(true);
    expect(
      style.layers.find((layer) => layer.id === "buildings-3d"),
    ).toMatchObject({
      type: "fill-extrusion",
      source: "protomaps",
      "source-layer": "buildings",
      minzoom: 14,
      paint: {
        "fill-extrusion-height": ["coalesce", ["get", "height"], 0],
        "fill-extrusion-base": ["coalesce", ["get", "min_height"], 0],
      },
    });
    expect(style.glyphs).toBe("./fonts/{fontstack}/{range}.pbf");
    expect(serialized).not.toContain("http://");
    expect(serialized).not.toContain("https://");
    expect(serialized).not.toContain('"icon-');
  });
});
