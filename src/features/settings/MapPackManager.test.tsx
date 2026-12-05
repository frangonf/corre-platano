import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { MapPackManifest, MapsApi, TerrainPackManifest } from "@/lib/maps";

import { MapPackManager } from "./MapPackManager";

const manifest: MapPackManifest = {
  schemaVersion: 1,
  origin: "override",
  id: "galicia-protomaps-20260811-z14",
  name: "Galicia offline map",
  bytes: 120_246_929,
  sha256: "a9aa",
  bounds: [-9.31, 41.8, -6.73, 43.8],
  minimumZoom: 0,
  maximumZoom: 14,
  pmtilesSpecVersion: 3,
  tileType: "mvt",
  sourceUrl: "https://build.protomaps.com/20260811.pmtiles",
  sourceVersion: "20260811",
  styleVersion: "protomaps-light-es/v1",
  glyphsVersion: "bundled-noto/v1",
  spritesVersion: "text-only-no-sprites/v1",
  attribution: "© OpenStreetMap contributors · Protomaps",
  rightsUrl: "https://www.openstreetmap.org/copyright",
  installedAtUtc: 1_789_500_000,
  archivePath: "/app/map-packs/active.pmtiles",
};

const bundledManifest: MapPackManifest = {
  ...manifest,
  origin: "bundled",
  archivePath: "/resources/maps/galicia-s6.pmtiles",
};

const terrainManifest: TerrainPackManifest = {
  schemaVersion: 1,
  id: "galicia-cnig-mdt25-20260916-z12",
  name: "Galicia CNIG MDT25 terrain",
  bytes: 118_359_490,
  sha256: "170abb2c",
  bounds: [-9.31, 41.8, -6.73, 43.8],
  minimumZoom: 0,
  maximumZoom: 12,
  pmtilesSpecVersion: 3,
  tileType: "png",
  encoding: "terrarium",
  sourceUrl: "https://servicios.idee.es/wcs-inspire/mdt",
  sourceVersion: "CNIG MDT25 WCS snapshot 2026-09-16",
  attribution:
    "Obra derivada de CNIG MDT25 (PNOA-LiDAR, WCS 2026-09-16) · CC BY 4.0 scne.es",
  rightsUrl:
    "https://www.ign.es/resources/licencia/Condiciones_licenciaUso_IGN.pdf",
  archivePath: "/app/map-packs/bundled-terrain.pmtiles",
};

function api(
  status: MapPackManifest | null,
  terrain: TerrainPackManifest | null = null,
): MapsApi {
  return {
    packStatus: vi
      .fn()
      .mockResolvedValue({ pack: status, terrainPack: terrain }),
    installPack: vi.fn().mockResolvedValue(manifest),
    removePack: vi.fn().mockResolvedValue(true),
    activityRoute: vi.fn(),
    activityTerrainProfile: vi.fn(),
  };
}

function renderManager(maps: MapsApi, pickPack = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MapPackManager api={maps} pickPack={pickPack} />
    </QueryClientProvider>,
  );
}

describe("map pack manager", () => {
  it("presents bundled Galicia as the clean-install default without a removal action", async () => {
    renderManager(api(bundledManifest));

    expect(await screen.findByText("Bundled Galicia map")).toBeVisible();
    expect(screen.getByText(/included with this app/i)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Replace Galicia map pack" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Remove offline map" }),
    ).not.toBeInTheDocument();
  });

  it("presents the independent bundled CNIG terrain manifest", async () => {
    renderManager(api(bundledManifest, terrainManifest));

    expect(await screen.findByText("Bundled Galicia 3D terrain")).toBeVisible();
    expect(screen.getByText("112.9 MiB")).toBeVisible();
    expect(screen.getByText("Zoom 0–12")).toBeVisible();
    expect(screen.getByText(/PNG · terrarium/)).toBeVisible();
    expect(screen.getByText(/CNIG MDT25 WCS snapshot/)).toBeVisible();

    fireEvent.click(screen.getByText("Map credits"));
    expect(
      screen.getByRole("link", { name: bundledManifest.attribution }),
    ).toHaveAttribute("href", bundledManifest.rightsUrl);
    expect(
      screen.getByRole("link", { name: terrainManifest.attribution }),
    ).toHaveAttribute("href", terrainManifest.rightsUrl);
  });

  it("explains the curated local-transfer workflow when no pack is installed", async () => {
    renderManager(api(null));

    expect(await screen.findByText("No offline map installed")).toBeVisible();
    expect(
      screen.getByText(/prepare the pinned Galicia pack on a workstation/i),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Add Galicia map pack" }),
    ).toBeVisible();
  });

  it("selects and installs a validated pack then shows its complete manifest", async () => {
    const maps = api(null);
    const pickPack = vi
      .fn()
      .mockResolvedValue("content://downloads/galicia.pmtiles");
    renderManager(maps, pickPack);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add Galicia map pack" }),
    );

    await waitFor(() => {
      expect(maps.installPack).toHaveBeenCalledWith(
        "content://downloads/galicia.pmtiles",
      );
    });
    expect(await screen.findByText("Galicia offline map")).toBeVisible();
    expect(screen.getByText("114.7 MiB")).toBeVisible();
    expect(screen.getByText("Zoom 0–14")).toBeVisible();
    expect(screen.getByText(/−9.31, 41.80 to −6.73, 43.80/)).toBeVisible();
    expect(screen.getByText("Data 20260811")).toBeVisible();
    expect(screen.getByText("Style protomaps-light-es/v1")).toBeVisible();
    expect(screen.getByText("Glyphs bundled-noto/v1")).toBeVisible();
    expect(screen.getByText("Sprites text-only-no-sprites/v1")).toBeVisible();
  });

  it("keeps the existing pack visible after a failed replacement", async () => {
    const maps = api(manifest);
    maps.installPack = vi
      .fn()
      .mockRejectedValue(new Error("checksum mismatch"));
    const pickPack = vi
      .fn()
      .mockResolvedValue("content://downloads/wrong.pmtiles");
    renderManager(maps, pickPack);

    fireEvent.click(
      await screen.findByRole("button", { name: "Replace Galicia map pack" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "checksum mismatch",
    );
    expect(screen.getByText("Galicia offline map")).toBeVisible();
  });

  it("requires confirmation then returns to the bundled map after removing an override", async () => {
    const maps = api(manifest);
    maps.packStatus = vi
      .fn()
      .mockResolvedValueOnce({ pack: manifest, terrainPack: null })
      .mockResolvedValue({ pack: bundledManifest, terrainPack: null });
    renderManager(maps);

    fireEvent.click(
      await screen.findByRole("button", { name: "Remove offline map" }),
    );
    expect(maps.removePack).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm remove offline map" }),
    );

    await waitFor(() => expect(maps.removePack).toHaveBeenCalledOnce());
    expect(await screen.findByText("Bundled Galicia map")).toBeVisible();
  });
});
