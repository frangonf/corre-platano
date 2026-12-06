# Prepare and verify offline maps

Use this guide to verify the bundled Lugo and Galicia PMTiles packs, supply local archives without downloading, generate candidate Galicia archives, or test a custom override pack in the app.

## 1. Prepare the Lugo probe archive and verify the Map probe

Verify and copy the tracked Lugo S0 archive (`src-tauri/maps/lugo-s0.pmtiles`) to the local cache:

```bash
mise run map:probe:prepare
cmp .cache/maps/lugo-s0.pmtiles src-tauri/maps/lugo-s0.pmtiles
```

In the installed app (**Settings → Developer probes → Map probe**):

1. Confirm the bundled archive reaches **Offline map ready** without opening DocumentsUI.
2. Verify visible Lugo labels and attribution (`© OpenStreetMap contributors · Protomaps`).
3. Keep device connectivity unchanged (never toggle airplane mode during ADB testing), then pan, zoom, rotate, background/resume, and confirm via WebView/local-request audits that zero network asset requests occur.
4. Select **Review another pack** only if testing external DocumentsUI range-read selection.
5. Select **Unload** to test teardown; closing and reopening the probe reloads the bundled pack.

## 2. Supply local Galicia archives instead of downloading

Android build and dev tasks automatically fetch and verify the pinned Galicia vector and terrain packs into `.cache/maps/`. To supply local inputs instead:

```bash
GALICIA_PMTILES_PATH=/path/to/galicia-s6.pmtiles mise run map:galicia:prepare
GALICIA_TERRAIN_PMTILES_PATH=/path/to/galicia-mdt25-terrain.pmtiles mise run map:galicia:terrain:prepare
```

Both tasks validate exact byte sizes and SHA-256 checksums before moving files into `.cache/maps/`.

## 3. Generate candidate Galicia archives (maintainers)

Extract candidate basemap and terrain archives into `.cache/map-candidates/` and verify provenance and checksums before updating pins:

```bash
mkdir -p .cache/map-candidates
mise exec -- pmtiles extract https://build.protomaps.com/20260811.pmtiles \
  .cache/map-candidates/galicia-s6.pmtiles --bbox=-9.31,41.80,-6.73,43.80 --maxzoom=14
mise exec -- uv run scripts/prepare-galicia-terrain.py \
  --output .cache/map-candidates/galicia-mdt25-terrain.pmtiles
```

When publishing a new pinned map release directly in this repository, create a non-latest `maps-galicia-v<N>` GitHub release so map releases do not hijack app release tracking, then update the pinned URL, byte lengths, and SHA-256 checksums across `scripts/prepare-galicia-map.ts`, `src-tauri/src/maps.rs`, `scripts/android-manifest.ts`, and `docs/reference/map-data.md`:

```bash
gh release create maps-galicia-v<N> \
  .cache/map-candidates/galicia-s6.pmtiles \
  .cache/map-candidates/galicia-mdt25-terrain.pmtiles \
  --target main \
  --title "Galicia offline maps v<N>" \
  --latest=false \
  --notes-file <release-notes.md>
```

## 4. Install or remove a regional basemap override in the app

1. Open **Settings → Offline maps**.
2. Select **Replace Galicia map pack** (or **Add Galicia map pack**) and choose a validated `.pmtiles` archive via the system file picker.
3. To revert to the bundled Galicia pack, select **Remove offline map** → **Confirm remove offline map**. Official bundled terrain stays separate and immutable.
