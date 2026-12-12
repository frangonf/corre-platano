import { describe, expect, it } from "vitest";

import { createOfflineMapStyle, offlineMapRequests } from "./offline-map-style";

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

it("limits resource requests to registered packs and bundled glyphs", () => {
  const request = offlineMapRequests("galicia-a1", "terrain-b2");
  for (const url of [
    "pmtiles://galicia-a1",
    "pmtiles://galicia-a1/13/4/2",
    "pmtiles://terrain-b2/9/1/5.png",
  ]) {
    expect(request(url)).toEqual({ url });
  }
  const glyphs = "./fonts/Noto%20Sans/0-255.pbf";
  expect(request(glyphs).url).toBe(new URL(glyphs, window.location.href).href);
  for (const url of [
    "https://example.org/fonts/test.pbf",
    "//example.org/fonts/test.pbf",
    "pmtiles://https://example.org",
    "pmtiles://galicia-a10",
    "pmtiles://unknown/1/2/3",
    "./fonts/../secret.pbf",
    "data:text/plain,unexpected",
  ]) {
    expect(() => request(url)).toThrow();
  }
});
