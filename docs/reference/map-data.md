# Offline map data

## Bundled Galicia production packs

The [Galicia v1 map release](https://github.com/frangonf/corre-platano-maps/releases/tag/galicia-v1) supplies both PMTiles archives for the bounding box `9.31° W–6.73° W, 41.80° N–43.80° N` (`-9.31,41.80,-6.73,43.80`).

| Archive                         | Role                                | Zooms |       Bytes | SHA-256                                                            |
| ------------------------------- | ----------------------------------- | ----- | ----------: | ------------------------------------------------------------------ |
| `galicia-s6.pmtiles`            | Vector basemap (`mvt`, gzip)        | 0–14  | 120,246,929 | `d46cc193ea281675821237c58b87aea8c223939d7556862cc9e9d10a2c24afb9` |
| `galicia-mdt25-terrain.pmtiles` | Elevation terrain (`terrarium` PNG) | 0–12  | 118,359,490 | `170abb2cc7428673f3645698e7876e69160dd3548079dea974e1aff491b67fc6` |

## Bundled Lugo S0 probe pack

Tracked in-repo at `src-tauri/maps/lugo-s0.pmtiles` for the S0 offline map probe and packaged at `assets/maps/lugo-s0.pmtiles` on Android.

| Property        | Value                                                              |
| --------------- | ------------------------------------------------------------------ |
| Bounding box    | Longitude `-7.65` to `-7.45`, latitude `42.95` to `43.08`          |
| Zooms           | `0–15` (474 addressed vector tiles)                                |
| Bytes           | `4,693,097` (4.48 MiB)                                             |
| SHA-256         | `edfdf7621c2e4e772dfa94d6119d35c0014d0c985df6a547f280a50bc0f096e5` |
| Upstream source | Protomaps daily build `2026-09-13` (no longer retained upstream)   |

## Bundled style and glyph assets

- **Style:** `protomaps-light-es/v1`, `text-only-no-sprites/v1` (icon properties stripped, no HTTP/sprite dependency)
- **Glyphs:** `bundled-noto/v1` — Noto Sans Regular, Medium, and Italic ranges `0–511` (`public/fonts/`), licensed under the [SIL Open Font License 1.1](../../public/fonts/OFL.txt)

## Licenses and attributions

**Basemap.** © OpenStreetMap contributors. `galicia-s6.pmtiles` extracts zooms 0–14 from the [Protomaps 4.15.1 build of 2026-08-11](https://build.protomaps.com/20260811.pmtiles). Protomaps distributes these tiles as a Produced Work under the [Open Database License](https://www.openstreetmap.org/copyright). The tiles also include Natural Earth and other data listed in the [Protomaps data notices](https://github.com/protomaps/basemaps/blob/main/LICENSE_DATA.md). The bundled Lugo probe is also a Protomaps extract, sourced from the 2026-09-13 build.

**Terrain.** Obra derivada de CNIG MDT25 (PNOA-LiDAR, WCS 2026-09-16) · CC BY 4.0 scne.es. The [IGN/CNIG download service](https://servicios.idee.es/wcs-inspire/mdt?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCapabilities) supplied nine GeoTIFF windows from coverage `Elevacion4258_25`, reprojected and bilinearly resampled to Web Mercator and encoded as Terrarium PNG tiles at zooms 0–12. The archive embeds derivative credit, source, and processing metadata. [IGN reuse terms](https://www.ign.es/resources/licencia/Condiciones_licenciaUso_IGN.pdf) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
