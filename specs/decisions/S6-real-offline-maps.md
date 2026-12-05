# S6 real offline maps decisions

Updated: 2026-12-04

## Product boundary

S6 promotes the S0 MapLibre/PMTiles probe into the Activity Detail experience. It provides one curated Galicia basemap, full-Galicia official CNIG/IGN terrain, recorded routes, route gaps, first/last recorded-position markers, recorded FIT lap-end markers, lap/segment highlighting, a synchronized recorded-point replay, a chart cursor, and optional recorded-pace coloring. It does not add downloads, a global pack catalog, routing, navigation, route authoring, heatmaps, or automatic route clustering.

Rust owns map-pack and terrain-pack authority, route projection, and deterministic DEM sampling. React renders typed native results and never interprets FIT semicircles, samples DEM pixels, or reads SQLite.

## Curated Galicia pack

The Android MVP bundles the curated Galicia archive and activates it on a clean install without file transfer or DocumentsUI. Android build and development tasks download and checksum the [pinned archive](../../docs/reference/map-data.md) before Tauri packages it as `maps/galicia-s6.pmtiles`. Before Tauri starts on first launch, the Android host atomically extracts and verifies the archive into private application storage. MapLibre reads that seekable private file because physical-device WebViews do not provide reliable PMTiles random access over packaged asset handles. Later launches reuse the checksum-marked extraction.

The MVP still supports one optional validated external override selected through Android DocumentsUI. An override takes precedence over the bundled archive; removing it falls back to bundled Galicia. The bundled archive itself is not removable independently of the application. Unrelated or generic PMTiles archives are rejected.

| Property            | Frozen value                                                       |
| ------------------- | ------------------------------------------------------------------ |
| Upstream archive    | `https://build.protomaps.com/20260811.pmtiles`                     |
| Preparation command | `mise run map:galicia:prepare`                                     |
| Extract bounds      | `-9.31,41.80,-6.73,43.80`                                          |
| Zoom range          | 0–14                                                               |
| PMTiles format      | v3, MVT, gzip                                                      |
| Exact bytes         | 120,246,929 (114.7 MiB)                                            |
| SHA-256             | `d46cc193ea281675821237c58b87aea8c223939d7556862cc9e9d10a2c24afb9` |
| Source version      | `20260811` (Protomaps Basemap 4.15.1)                              |
| Style version       | `protomaps-light-es/v1`                                            |
| Glyph version       | `bundled-noto/v1`                                                  |
| Sprite version      | `text-only-no-sprites/v1` (icon properties removed)                |
| Install limit       | 150 MiB                                                            |
| Attribution         | © OpenStreetMap contributors · Protomaps                           |
| Rights reference    | <https://www.openstreetmap.org/copyright>                          |

The original `20260913` daily build is no longer available upstream. Its replacement uses an earlier data date because Protomaps retains the final build for each patch version, but keeps ordinary daily builds only briefly. The extracted bounds, zoom range, tile format, style, and attribution are unchanged.

The extract contains Protomaps basemap layers derived from OpenStreetMap and Natural Earth. OpenStreetMap attribution remains visible. This workflow does not treat a public tile endpoint as a bulk-download service.

The bundled `src-tauri/maps/lugo-s0.pmtiles` remains a small S0 probe/test fixture. Android packages the production extract from `.cache/maps/galicia-s6.pmtiles` through `tauri.android.conf.json`; the generated archive is not checked into Git.

## Full-Galicia CNIG MDT25 terrain

The MVP also bundles official CNIG/IGN MDT25 elevation for the complete Galicia rectangle from day one. `mise run map:galicia:terrain:prepare` fetches the [finished archive](../../docs/reference/map-data.md). Maintainers can run `scripts/prepare-galicia-terrain.py` through `uv` with pinned Python dependencies to rebuild it. The script fetches the `Elevacion4258_25` coverage from the official CNIG WCS. The WCS rejects outputs larger than 4096 pixels per side, so one full-region request is invalid; the script uses a deterministic 3 × 3 partition instead.

| Property         | Frozen value                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| Service          | `https://servicios.idee.es/wcs-inspire/mdt`                                                               |
| Coverage         | `Elevacion4258_25`                                                                                        |
| Requested bounds | `-9.31,41.80,-6.73,43.80`                                                                                 |
| Source partition | 9 windows; longitude edges −9.31/−8.45/−7.59/−6.73 and latitude edges 41.80/42.46666667/43.13333333/43.80 |
| Returned windows | 3818 × 2960 single-band GeoTIFF each; server labels them EPSG:4326                                        |
| Reprojection     | Per-tile EPSG:3857 reprojection with bilinear DEM resampling                                              |
| Tile encoding    | 256 px RGBA PNG Terrarium; transparent alpha represents output nodata                                     |
| Zoom range       | 0–12                                                                                                      |
| PMTiles format   | v3, PNG, 1,309 addressed tiles, uncompressed tile payloads                                                |
| Exact bytes      | 118,359,490 (112.9 MiB)                                                                                   |
| SHA-256          | `170abb2cc7428673f3645698e7876e69160dd3548079dea974e1aff491b67fc6`                                        |
| Source version   | `CNIG MDT25 WCS snapshot 2026-09-16`                                                                      |
| Attribution      | Obra derivada de CNIG MDT25 (PNOA-LiDAR, WCS 2026-09-16) · CC BY 4.0 scne.es                              |
| Rights reference | <https://www.ign.es/resources/licencia/Condiciones_licenciaUso_IGN.pdf>                                   |

The nine source GeoTIFFs are pinned individually:

| Window | WCS subset west,south,east,north      | SHA-256                                                            |
| ------ | ------------------------------------- | ------------------------------------------------------------------ |
| 00     | `-9.31,41.80,-8.45,42.46666667`       | `618a429f4964d0c735793d186ea291aff762e9f764db3fc2eb15196dfd9b9ded` |
| 01     | `-8.45,41.80,-7.59,42.46666667`       | `21ddbb172f2d02c5bc87460d7f5a823b0247dccb1c3b13b922e7d1ef38cdee65` |
| 02     | `-7.59,41.80,-6.73,42.46666667`       | `4ba99f438474d118f75995e12051e694cefdd1658af79052fc5a350762047395` |
| 03     | `-9.31,42.46666667,-8.45,43.13333333` | `df19c7f190ce3c99aed12a0e7622cb5991a2f94ee79d551bbcf5bd2926450a27` |
| 04     | `-8.45,42.46666667,-7.59,43.13333333` | `423a3af1a0b06f353bc2728c4b200af61dcc35d441cd0b558f6d6429c2c7e51b` |
| 05     | `-7.59,42.46666667,-6.73,43.13333333` | `ba7c61c2a07ca183e8968af9e1aa86856a3fc0515e552d53088756461570db9f` |
| 06     | `-9.31,43.13333333,-8.45,43.80`       | `f48dc77aa1b53095fc80c9c373ee1ac13e7b1b98b822398a4866d86587e69375` |
| 07     | `-8.45,43.13333333,-7.59,43.80`       | `55fe78e5da4f43637e656d45eaf27203d7be3b0a4b014e6e2cf3c7e56002c422` |
| 08     | `-7.59,43.13333333,-6.73,43.80`       | `91f61d8e68e324ef3899ebd2c09903910500e39d123288047aade905b58b2fd8` |

A cached or newly downloaded source must match its expected checksum, bounds, band count, CRS presence, and 4096-pixel service limit. Downloads use staging files and bounded retries. The final PMTiles checksum makes changes to reprojection, PNG encoding, dependency behavior, or upstream pixels explicit rather than silently updating production terrain.

CNIG's reuse conditions require source acknowledgement and are published as compatible with CC BY 4.0. The app shows linked credits beneath the map in Activity Detail and full-screen Flyover. The distribution pack embeds the derivative credit in its provenance metadata. Mapzen/Copernicus tiles were used only for early size research and are not shipped.

Android stores the terrain archive uncompressed in the APK and atomically extracts it to `map-packs/bundled-terrain.pmtiles` before Tauri starts, using the same exact-size, SHA-256, `fsync`, staging, and atomic-rename guarantees as the basemap. The current two private extracted archives total 238,606,419 bytes (227.6 MiB). Before the vector and terrain repins, the measured ARM64 debug APK was 350,190,137 bytes (334.0 MiB), with both 120,601,195-byte vector and 118,359,405-byte terrain entries stored without ZIP compression. This is 118,805,790 bytes (113.3 MiB) larger than the earlier 231,384,347-byte ARM64 debug APK. The Pixel x86_64 install measured 351,441,718 bytes for `base.apk` and 246,720,726 bytes (235.3 MiB) for app-private data after the full smoke. The clean Motorola installation measured the exact 350,190,137-byte ARM64 APK, 243,787,563 bytes (232.5 MiB) of fresh app-private data, and 238,964,180 bytes for `map-packs/` including checksum markers and filesystem allocation.

## Pack authority and storage

`MapPackService` identifies the bundled resource with the same frozen checksum, size, coverage, version, rights, and attribution contract used during preparation. Optional external overrides are streamed into application-controlled staging while Rust calculates SHA-256 and enforces the size limit. Before override activation it validates the exact curated checksum and byte length, PMTiles magic/specification, MVT type, bounds, zoom range, metadata compression, expected basemap identity, vector-layer metadata, and OpenStreetMap attribution.

The new bundle replaces the old extracted bundled map on launch. An already-installed, exact-size override with the previous `20260913` validated manifest remains active until removed or replaced; new override imports must match the current pin.

A failed override validation removes staging and preserves the current active source. Successful override activation writes:

- `map-packs/active.pmtiles`
- `map-packs/manifest.json`

These override files live beside, not inside, the athlete SQLite database. They are not authoritative athlete data and are deliberately excluded from current portable snapshots. Optional override export remains S8 work. Override removal is explicit and idempotent, and reveals the bundled source again.

The WebView receives either the bundled resource path or validated override path and uses Tauri seek/read access through PMTiles range reads. It separately receives the immutable bundled terrain path and uses the same seekable PMTiles protocol. Neither regional archive is loaded wholly into JavaScript memory. The style uses only local PMTiles archives and bundled glyph URLs; there are no runtime HTTP basemap, terrain, sprite, glyph, style, or telemetry dependencies.

Rust exposes terrain as a separate manifest with its checksum, byte length, bounds, zoom range, PNG/Terrarium encoding, source snapshot, rights URL, attribution, and private archive path. A basemap override does not replace or alter the authoritative CNIG terrain.

## Route projection

`activity_route` reads only the activity's selected active source session and returns `activity-route/v1`. It converts FIT semicircles in Rust and exposes bounded display geometry plus source/display counts.

A route segment is broken rather than joined when:

- either coordinate is absent;
- latitude or longitude is invalid;
- a resolved timer pause lies between positions; or
- adjacent source timestamps differ by more than five seconds.

No coordinate is interpolated or inferred. Unknown speed stays null. First/end markers mean the first and last **recorded GPS positions**, not guaranteed session boundaries. Removed activities and unknown IDs return no route. Display projection is bounded to 12,000 positions and keeps source counts and endpoint meaning explicit.

Pack coverage is point-based:

- `covered`: every displayed route position is inside the pack bounds;
- `partial`: some positions are inside and some outside;
- `outside`: none are inside;
- `noPack`: no active pack exists.

Recorded geometry remains visible on a route-only background for `outside` and `noPack`; this fallback is not described as an offline basemap.

## Interaction and coloring

Activity Detail owns transient chart scrub time. The map receives that time together with URL-backed selected lap and segment range. Map source/layer updates do not recreate the map or fit/reset the camera. A cursor uses the nearest retained recorded route position only when it is within two seconds and not inside a declared gap; otherwise there is no marker.

The selected segment takes precedence over a selected lap for map highlighting. Fit-to-view happens once after map load and thereafter only through the explicit **Fit route to view** action.

A complete per-segment overview line remains underneath the per-pair pace geometry with source simplification disabled, so zooming out never removes the recorded route. At zoom 14 and above, intermediate recorded FIT lap ends appear at the final retained GPS point belonging to each lap. Labels use cumulative recorded lap distance when complete and fall back to the lap number when distance is unavailable; no marker position is interpolated, and the final lap does not duplicate the end marker.

The optional pace mode uses recorded FIT speed only. A pair with either speed missing is neutral gray. Stable textual bins are:

- green: ≤ 4:30/km;
- lime: 4:31–5:30/km;
- yellow: 5:31–6:30/km;
- orange: > 6:30/km;
- gray: pace unavailable.

The legend is numeric/textual so color is never the only meaning.

## Recorded-point replay

Replay is opt-in and never autoplays. A 30-second presentation timeline maps linearly onto the activity's original elapsed-time range, with 0.5×, 1×, and 2× controls. Play, Pause, Resume, and Replay retain their state without remounting the map. The chart cursor receives the original elapsed time, not the compressed presentation time.

The complete recorded route remains faintly visible while completed per-segment geometry is progressively revealed. The runner marker moves only to a recorded point at or before the current original elapsed time. It is removed inside declared route gaps, and replay never creates geometry between source segments. The embedded map starts as a stable fitted overview; manual pan, zoom, pitch, and bearing remain user-owned.

### Cinematic flyover

**Flyover** expands the existing map without remounting it and remains opt-in with no autoplay. The full-screen player keeps the progress scrubber, elapsed time, recorded pace, independent FIT altitude and CNIG terrain values, playback speeds, and Play/Pause/Resume/Replay controls visible. Entering and leaving cinematic mode disables and restores MapLibre cooperative-gesture restrictions, resizes the same map, locks page scrolling, and supports an explicit Close action and Escape. Flyover-open state is part of the Activity Detail search route: opening pushes one history entry, so Android Back, Close, and Escape remove the full-screen layer while retaining the same activity. The Android host dispatches a cancelable `corre-platano:android-back` event before falling through to normal Android Back; Activity Detail claims it only while routed Flyover state is open. This avoids both immediate Activity exit and Wry's document-level `WebView.goBack()`, which is not suitable for TanStack's same-document hash history.

The player offers **Overview**, **Follow**, and **Re-center**. Follow uses only the current recorded segment: it selects the recorded point at or before replay time, looks 100 m ahead within that same segment, computes that bearing, smooths it over the shortest angular arc, and presents a more overhead 50° pitch at zoom 14.4, keeping the camera above and farther from the runner while terrain remains visible ahead. Camera updates are bounded to 10 Hz while route rendering remains bounded to 30 Hz. Reduced-motion preference defaults the camera to Overview and MapLibre camera transitions remain non-essential. Static endpoint and lap markers are hidden in cinematic mode so they do not obscure the runner.

A user pan, zoom, rotate, pitch, or touch suspends automatic following. **Re-center** explicitly resumes it; **Overview** returns to the complete route and never resumes follow implicitly. No camera frame or heading is calculated inside a declared route gap. The camera holds there, then cuts with zero transition duration to the next recorded segment rather than flying over invented geometry. Camera behavior is presentation-only and never changes route points, timestamps, terrain samples, or numerical metrics.

The existing local Protomaps `buildings` layer supplies optional 3D extrusion from recorded `height` and `min_height` attributes at zoom 14 and above. Cinematic presentation also uses stronger local hillshade and a dark route halo. Terrain stays at honest 1× exaggeration; neither style change affects Rust-owned CNIG samples.

## Offline 3D and elevation semantics

When the terrain manifest is available, MapLibre registers a local `raster-dem` PMTiles source with `encoding: terrarium`, adds local hillshade, enables `setTerrain` at 1× exaggeration, and starts with a pitched/bearing view. The recorded route and replay are draped by MapLibre over that terrain. This is actual DEM-backed offline terrain, not a flat perspective effect.

MapLibre terrain queries are visual only. Numerical comparisons use `cnig-mdt25-terrarium-z12/v1` in Rust: each retained recorded GPS point is mapped to its zoom-12 XYZ tile and nearest encoded pixel, the PMTiles v3 Hilbert directory is read directly, PNG RGBA is decoded, transparent nodata remains null, and Terrarium elevation is decoded as `R × 256 + G + B / 256 − 32768`. Tiles are cached for the profile calculation. No GPS position, altitude, or terrain value is interpolated.

The UI labels the values independently:

- **FIT altitude** is the value recorded by the watch at that GPS sample;
- **CNIG terrain** is the MDT25 DEM pixel selected by the documented method;
- **FIT − terrain** is a diagnostic difference only.

A missing value remains unavailable and makes the difference unavailable. CNIG elevation never corrects, averages, replaces, or backfills FIT altitude. The comparison follows the replay/chart recorded-point cursor and disappears in route gaps.

## Acceptance boundary

Rust and React behavior, desktop builds, and the Pixel AVD Maestro journey are required before handoff. The Motorola Moto G85 5G remains the physical acceptance target; Pixel evidence is supplemental and is never relabeled as physical-device acceptance. The completed extension gate includes a clean ARM64 artifact/storage measurement plus Motorola checks for first extraction, relaunch reuse, terrain rendering, replay, camera interaction, local-only requests, and bounded performance. Do not toggle airplane mode during ADB testing: preserve wireless-debugging connectivity and establish offline behavior through the WebView/local-request audit instead. Earlier airplane-mode results remain historical evidence only.
