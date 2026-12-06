import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { MapPackManifest, MapsApi, TerrainPackManifest } from "@/lib/maps";
import { m } from "@/paraglide/messages.js";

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

    expect(
      await screen.findByText(m.settings_map_bundled_title()),
    ).toBeVisible();
    expect(
      screen.getByText(m.settings_map_bundled_description()),
    ).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: m.settings_map_install_replace_button(),
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: m.settings_map_remove_button() }),
    ).not.toBeInTheDocument();
  });

  it("presents the independent bundled CNIG terrain manifest", async () => {
    renderManager(api(bundledManifest, terrainManifest));

    expect(
      await screen.findByText(m.settings_map_terrain_title()),
    ).toBeVisible();
    expect(screen.getByText("112.9 MiB")).toBeVisible();
    expect(
      screen.getByText(m.settings_map_zoom_value({ min: 0, max: 12 })),
    ).toBeVisible();
    expect(
      screen.getByText(
        m.settings_map_terrain_format_value({
          spec: 3,
          type: "PNG",
          encoding: "terrarium",
        }),
      ),
    ).toBeVisible();
    expect(screen.getByText(/CNIG MDT25 WCS snapshot/)).toBeVisible();

    fireEvent.click(screen.getByText(m.settings_map_credits_title()));
    expect(
      screen.getByRole("link", { name: bundledManifest.attribution }),
    ).toHaveAttribute("href", bundledManifest.rightsUrl);
    expect(
      screen.getByRole("link", { name: terrainManifest.attribution }),
    ).toHaveAttribute("href", terrainManifest.rightsUrl);
  });

  it("explains how to choose a map pack when none is installed", async () => {
    renderManager(api(null));

    expect(
      await screen.findByText(m.settings_map_missing_title()),
    ).toBeVisible();
    expect(
      screen.getByText(m.settings_map_missing_description()),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: m.settings_map_install_add_button() }),
    ).toBeVisible();
  });

  it("selects and installs a pack then shows its complete manifest", async () => {
    const maps = api(null);
    const pickPack = vi
      .fn()
      .mockResolvedValue("content://downloads/galicia.pmtiles");
    renderManager(maps, pickPack);

    fireEvent.click(
      await screen.findByRole("button", {
        name: m.settings_map_install_add_button(),
      }),
    );

    await waitFor(() => {
      expect(maps.installPack).toHaveBeenCalledWith(
        "content://downloads/galicia.pmtiles",
      );
    });
    expect(await screen.findByText("Galicia offline map")).toBeVisible();
    expect(screen.getByText("114.7 MiB")).toBeVisible();
    expect(
      screen.getByText(m.settings_map_zoom_value({ min: 0, max: 14 })),
    ).toBeVisible();
    expect(
      screen.getByText(
        m.settings_map_coverage_value({
          west: "−9.31",
          south: "41.80",
          east: "−6.73",
          north: "43.80",
        }),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(m.settings_map_data_value({ version: "20260811" })),
    ).toBeVisible();
    expect(
      screen.getByText(
        m.settings_map_style_value({ version: "protomaps-light-es/v1" }),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        m.settings_map_glyphs_value({ version: "bundled-noto/v1" }),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        m.settings_map_sprites_value({ version: "text-only-no-sprites/v1" }),
      ),
    ).toBeVisible();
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
      await screen.findByRole("button", {
        name: m.settings_map_install_replace_button(),
      }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      m.common_error_generic(),
    );
    expect(screen.getByText(/checksum mismatch/)).toBeInTheDocument();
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
      await screen.findByRole("button", {
        name: m.settings_map_remove_button(),
      }),
    );
    expect(maps.removePack).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: m.settings_map_remove_confirm() }),
    );

    await waitFor(() => expect(maps.removePack).toHaveBeenCalledOnce());
    expect(
      await screen.findByText(m.settings_map_bundled_title()),
    ).toBeVisible();
  });
});
