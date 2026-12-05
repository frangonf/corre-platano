import { beforeEach, expect, test, vi } from "vitest";

const maplibreMocks = vi.hoisted(() => ({
  addProtocol: vi.fn(),
  addControl: vi.fn(),
  on: vi.fn(),
  once: vi.fn(),
  remove: vi.fn(),
  setWorkerUrl: vi.fn(),
}));

vi.mock("maplibre-gl", () => ({
  addProtocol: maplibreMocks.addProtocol,
  Map: vi.fn(function MockMap() {
    return {
      addControl: maplibreMocks.addControl,
      on: maplibreMocks.on,
      once: maplibreMocks.once,
      remove: maplibreMocks.remove,
    };
  }),
  NavigationControl: vi.fn(function MockNavigationControl() {}),
  ScaleControl: vi.fn(function MockScaleControl() {}),
  setWorkerUrl: maplibreMocks.setWorkerUrl,
}));

vi.mock("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url", () => ({
  default: "/assets/maplibre-worker-test.js",
}));

vi.mock("pmtiles", () => ({
  PMTiles: vi.fn(function MockPmtiles() {}),
  Protocol: vi.fn(function MockProtocol() {
    return { add: vi.fn(), tile: vi.fn() };
  }),
}));

import * as maplibregl from "maplibre-gl";

import { mountOfflineMap } from "./maplibre-probe";

beforeEach(() => {
  vi.clearAllMocks();
});

test("configures the Vite-emitted worker before constructing the map", () => {
  mountOfflineMap(
    document.createElement("div"),
    "/local/lugo-s0.pmtiles",
    vi.fn(),
    vi.fn(),
  );

  expect(maplibreMocks.setWorkerUrl).toHaveBeenCalledWith(
    "/assets/maplibre-worker-test.js",
  );
  const workerOrder = maplibreMocks.setWorkerUrl.mock.invocationCallOrder[0];
  const mapOrder = vi.mocked(maplibregl.Map).mock.invocationCallOrder[0];
  if (workerOrder === undefined || mapOrder === undefined) {
    throw new Error("Expected both worker configuration and map construction.");
  }
  expect(workerOrder).toBeLessThan(mapOrder);
});
