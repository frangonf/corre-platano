# S6 real offline maps evidence

Updated: 2026-09-16

Contract: [`../decisions/S6-real-offline-maps.md`](../decisions/S6-real-offline-maps.md)

## Pack preparation

`mise run map:galicia:prepare` completed against the pinned Protomaps build.

- Size: 120,601,195 bytes (115.0 MiB)
- SHA-256: `a9aae7c7889d8423a59038657c8699aadb24d2d4993fa9b1d352a4d62092599e`
- PMTiles: specification 3, MVT, clustered, gzip internal/tile compression
- Bounds: `[-9.31, 41.80, -6.73, 43.80]`
- Zoom: 0–14
- Addressed tiles: 19,776
- Tile entries: 16,042
- Tile contents: 15,745
- Upstream OSM replication time: `2026-09-13T04:00:00Z`
- Metadata name: `Protomaps Basemap`
- Metadata attribution: OpenStreetMap

The production Rust validator accepted the measured archive through:

```text
cargo test --manifest-path src-tauri/Cargo.toml --test integration \
  maps::prepared_galicia_pack_passes_the_production_validator -- --ignored --exact
```

## Terrain preparation

`mise run map:galicia:terrain:prepare` completed from nine pinned CNIG MDT25 WCS GeoTIFF windows.

- Source: official CNIG/IGN WCS `Elevacion4258_25`
- Source windows: 9 × 3818 × 2960 pixels, each below the WCS `MAXSIZE=4096` limit
- Source validation: exact SHA-256, requested bounds, one band, CRS presence, non-empty GeoTIFF, and dimension limit
- Processing: deterministic 256 px Web Mercator tiles with bilinear DEM resampling
- Encoding: RGBA PNG Terrarium; alpha 0 is nodata and is never a numeric elevation sample
- Size: 118,359,405 bytes (112.9 MiB)
- SHA-256: `213945fdbbe6ffe45efc0e642d554aeceaa0069d53f94bac2bff51dbcccee364`
- PMTiles: specification 3, PNG, clustered, gzip internal compression, uncompressed tile payloads
- Bounds: `[-9.31, 41.80, -6.73, 43.80]`
- Zoom: 0–12
- Addressed tiles: 1,309
- Tile entries: 1,154
- Tile contents: 1,064
- Encoded tile bytes before PMTiles deduplication: 118,565,587
- Metadata source version: `CNIG MDT25 WCS snapshot 2026-09-16`
- Metadata attribution: © Instituto Geográfico Nacional de España · CNIG MDT25 · CC BY 4.0

`pmtiles verify .cache/maps/galicia-mdt25-terrain.pmtiles` passed. The ignored production integration test also opened the actual archive through the Rust PMTiles reader, imported a private FIT, sampled every retained recorded GPS position, and confirmed complete nullable FIT/DEM comparison output:

```text
cargo test --manifest-path src-tauri/Cargo.toml \
  prepared_terrain_pack_is_exposed_with_pinned_provenance \
  --locked -- --ignored --nocapture
```

Result: passed for the privately imported route with no missing DEM pixels.

## Automated coverage

Rust tests cover:

- exact curated checksum/size and PMTiles header/metadata validation;
- bundled-default selection, optional override precedence, and fallback after removal;
- compatibility with pre-origin override manifests;
- rejection of generic or malformed archives;
- failed-replacement preservation;
- idempotent override removal and storage outside SQLite;
- selected-source route projection;
- semicircle conversion and coordinate validation;
- missing-position, timer-pause, and excessive-time-gap splits;
- bounded display positions with endpoint/source-count preservation;
- `covered`, `partial`, `outside`, and `noPack` states;
- unknown/removed activity behavior;
- terrain manifest size, checksum, source, encoding, zoom, and attribution;
- PMTiles v3 Hilbert tile addressing and directory traversal;
- RGBA PNG/Terrarium decoding and transparent nodata preservation; and
- independent nullable FIT altitude, CNIG terrain elevation, and diagnostic difference projection.

React tests cover:

- typed native pack and route commands;
- bundled/install/replace-failure/remove-to-bundled pack states and manifest presentation;
- route-only/no-GPS/partial/outside map states;
- separate route geometry across gaps and a complete low-zoom overview line;
- recorded FIT lap-end marker placement, cumulative-distance labels, and zoom visibility;
- lap/segment precedence and cursor suppression in gaps;
- stable camera ownership across updates;
- cooperative map gestures that retain one-finger page scrolling;
- recorded-pace bins and neutral missing speed;
- chart scrub and lap synchronization into the activity map;
- opt-in play/pause/resume/replay with 0.5×, 1×, and 2× presentation speeds;
- progressive route replay without crossing source gaps and runner suppression inside gaps;
- replay-to-chart original elapsed-time synchronization;
- recorded-point elevation selection with no value shown inside route gaps;
- same-segment 100 m camera lookahead, shortest-arc bearing smoothing, forward-terrain framing, and zero-duration cuts between route segments;
- full-screen controls, seeking, camera modes, Re-center, Escape/Close, scroll locking, and no map remount;
- user-gesture suspension, explicit follow resumption, and reduced-motion Overview default; and
- local 3D building extrusion before label layers.

## Storage and privacy checks

- Android atomically extracts `assets/maps/galicia-s6.pmtiles` and `assets/maps/galicia-mdt25-terrain.pmtiles` to private `map-packs/bundled.pmtiles` and `map-packs/bundled-terrain.pmtiles` files before Tauri starts. The host verifies each exact size and SHA-256 while copying, records private checksum markers, and reuses the seekable files on later launches.
- Optional override archives and manifests share `map-packs/` with that non-authoritative bundled extraction, separate from `library.sqlite3` and immutable FIT originals.
- Current portable snapshots enumerate SQLite plus referenced FIT originals only; bundled and override map-pack bytes are excluded.
- The production style points to local vector and raster-dem PMTiles plus `./fonts/{fontstack}/{range}.pbf` only.
- No map or terrain download endpoint, analytics, remote style, remote glyph, or remote sprite is used at runtime.
- The extracted basemap and terrain total 238,960,600 bytes (227.9 MiB) in private app data. Exact final APK and total installed-app measurements are pending the extension's production Android build.

## Android evidence

`mise run test:android:avd` passed on the dedicated `CorrePlatano_Maestro_Pixel_9_API_36` AVD with airplane mode enabled for the journey. The installed-app smoke:

- imported a private FIT on a clean application state;
- exposed **Bundled Galicia map** without DocumentsUI or a device-side pack transfer;
- showed the exact 115.0 MiB and zoom 0–14 manifest facts and no bundled-map removal action;
- rendered the recorded route over local Galicia basemap geometry and labels;
- confirmed the UI identifies local device storage as the map source;
- enabled recorded-pace coloring and exposed its textual legend;
- scrolled from the interactive map to the activity chart using cooperative touch gestures;
- relaunched successfully and retained the imported activity; and
- completed the existing planner/tracking smoke checks.

The Android APK is 231,384,347 bytes (220.7 MiB) and contains the exact 120,601,195-byte archive at `assets/maps/galicia-s6.pmtiles`. Gradle stores `.pmtiles` without APK recompression. The smoke task transferred only the FIT fixture and used bundled glyphs throughout the airplane-mode journey. The task restored airplane mode on exit.

A physical Motorola Moto G85 5G upgrade exposed a device-specific failure in the initial direct-asset implementation: the native manifest and route coverage were correct, but MapLibre reported `Wrong magic number for PMTiles archive` because Tauri/WebView asset range reads returned incorrect bytes. The corrected build extracts and verifies the packaged archive before Tauri starts. On the Motorola, the resulting private file measured exactly 120,601,195 bytes with SHA-256 `a9aae7c7889d8423a59038657c8699aadb24d2d4993fa9b1d352a4d62092599e`; the native status resolved its bundled archive path under private app data. Without selecting a map in Settings, the retained GPS activity then showed `Offline map ready`, local labeled basemap geometry, the route, endpoint markers, and attribution with no alerts.

On 2026-09-16, the owner confirmed that the bundled-map build was tested successfully on the Motorola Moto G85 5G in airplane mode and accepted the physical-device behavior. This owner-run check closes the remaining manual gate; no Pixel-scoped Maestro flow was run against the Motorola. The Pixel AVD journey remains supplemental automated evidence.

A follow-up Motorola deployment verified the zoom behavior after the owner reported that pair-level route geometry disappeared at distant zooms. The corrected map retained a complete lime route overview after four zoom-out steps while keeping start/end markers visible. At close zoom, the same recorded FIT activity exposed intermediate lap-end markers; DOM inspection confirmed that these markers stay hidden below zoom 14 and become visible at zoom 14 and above.

## Replay and terrain Android evidence

A clean ARM64 debug build completed with both PMTiles entries stored without ZIP compression. Cleaning first was necessary because an incremental cross-ABI output retained orphaned ZIP bytes and overstated the artifact size.

- Clean ARM64 APK: 350,190,137 bytes (334.0 MiB)
- APK SHA-256 for this measured build: `e5d501353009fdc660dbe921e0c840027b6057df2c488fbe3a2fcda8ec5cb03c`
- Vector APK entry: 120,601,195 bytes, ZIP method `Stored`
- Terrain APK entry: 118,359,405 bytes, ZIP method `Stored`
- Growth from the earlier 231,384,347-byte ARM64 debug APK: 118,805,790 bytes (113.3 MiB)
- Expected exact private extraction total: 238,960,600 bytes (227.9 MiB)
- Pixel x86_64 installed `base.apk`: 351,441,718 bytes (335.2 MiB)
- Pixel app-private data after the full smoke: 246,720,726 bytes (235.3 MiB)
- Pixel `map-packs/` allocated size: 238,964,824 bytes; both archive hashes matched exactly

`mise run test:android:avd` passed on the dedicated `emulator-5556` Pixel AVD in airplane mode in 323.33 seconds. Its clean-state journey imported a private activity, loaded the offline activity map, completed the existing route/chart/planner checks, and survived relaunch. A separate visible-text Maestro check then passed Play → Pause, selected 2×, observed **Offline 3D terrain ready**, and found **FIT altitude**, **CNIG terrain**, and **Diagnostic only** values. The captured screen showed local labels, hillshade/terrain relief, the faint complete route, progressively replayed yellow geometry, the recorded runner position, all three elevation values, independent-source wording, method version, and CNIG attribution.

The replay/terrain extension then passed physical validation on the Motorola Moto G85 5G:

- A clean install cold-launched in 1,610 ms according to Android `am start -W` (`WaitTime` 1,625 ms). The two archives were extracted before Tauri startup.
- The private vector and terrain files measured exactly 120,601,195 and 118,359,405 bytes. Their on-device SHA-256 values matched `a9aae7c7889d8423a59038657c8699aadb24d2d4993fa9b1d352a4d62092599e` and `213945fdbbe6ffe45efc0e642d554aeceaa0069d53f94bac2bff51dbcccee364`.
- Fresh app-private data measured 243,787,563 bytes (232.5 MiB); `map-packs/` occupied 238,964,180 bytes including checksum markers and filesystem allocation. The installed clean ARM64 `base.apk` measured 350,190,137 bytes.
- A force-stop cold relaunch completed in 619 ms (`WaitTime` 623 ms). Both archive inodes, sizes, and modification minute remained unchanged, proving extraction reuse.
- Rust returned both pinned production manifests from the physical installation. The Activity Detail reported **Offline map ready** and **Offline 3D terrain ready**.
- The physical render showed local Galicia labels, hillshade relief, a pitched route, complete faint geometry, progressive yellow replay geometry, a recorded runner marker, CNIG attribution, and independent FIT/CNIG/difference values.
- Replay passed 0.5× selection, Play, Pause, stable paused elevation, Resume, live switch to 2×, and completion back to Replay. The complete presentation also passed with Android airplane mode set to `1`.
- Camera controls changed the physical map scale from 500 m to 300 m, reset the pitched bearing from 18° to north, and restored the 18° fitted route view.
- A physical WebView network audit during an airplane-mode reload reached both ready states and observed only `tauri.localhost`, `ipc.localhost`, bundled font, and inline data URLs—no remote basemap, terrain, glyph, sprite, style, or telemetry request.
- The 3D replay is deliberately capped at 30 render updates per second. Motorola `gfxinfo` over the measured replay reported 524 rendered frames, 34 ms median, 65 ms p90, two missed vsync events, zero slow bitmap uploads, and no crash or unavailable frame. This was accepted as the bounded presentation target for the current WebView/terrain stack.

The Motorola flow was driven as a direct device check rather than by the Pixel-only Maestro story, preserving the Android E2E boundary.

## Cinematic flyover evidence

The S6.1 implementation adds a full-screen player over the same MapLibre instance, an opt-in close follow camera, overview/follow/Re-center controls, progress seeking, live recorded telemetry, stronger hillshade and route halo, and offline 3D buildings from the existing Protomaps archive. Pure tests cover same-segment lookahead, gap suppression, shortest-arc bearing smoothing, forward-terrain camera framing, and camera cuts between source segments. Component and route tests cover no autoplay, no map remount, cinematic mode lifecycle, routed Android Back/Close/Escape behavior that retains Activity Detail, seeking, camera controls, reduced-motion Overview default, and nullable FIT/CNIG telemetry.

A rebuilt Pixel 9/API 36 airplane-mode smoke passed the full installed-app journey, including opening Flyover, Play → Pause, Resume state, Close, and subsequent cooperative page scrolling. A separate Pixel run completed the full 30-second presentation and returned to **Replay route replay**. The initial captured frames showed the earlier close 68°/zoom-15.3 terrain camera, local labels, DEM relief, and existing offline building extrusion. Owner feedback then moved Follow to a higher, wider 50°/zoom-14.4 view; renewed Android visual acceptance is pending with the Motorola check. Pixel evidence remains supplemental.

A fresh secret-free ARM64 build was then installed on the Motorola Moto G85 5G with connectivity left unchanged. A physical 1080 × 2400 capture showed the revised 50°/zoom-14.4 Follow framing clearly above the runner, with the recorded route, forward terrain, labels, river, roads, and buildings visible and no terrain intersection. An ADB hardware-Back event closed Flyover, removed `?flyover=true`, retained the same activity detail and MapLibre instance, and left CorrePlatano as the resumed activity. The generated Android host now offers Back to a cancelable SPA event first and falls through to Android only when no frontend state claims it.

On 2026-09-17 the owner completed the final cinematic acceptance on the Motorola with connectivity left unchanged: gap cuts, gesture override (pan/pinch suspends Follow, Re-center resumes, Overview never resumes), and replay performance were accepted. The local-only request surface is unchanged from the S6 replay/terrain audit (cinematic mode adds no network endpoints), so no new audit was needed. The already accepted S6 archive, extraction, numerical terrain, privacy, and recorded-replay evidence is unchanged.

Also on 2026-09-17, the replay runner dot was replaced by the owner-accepted Platanito mascot (44 px, bottom-anchored, upright, gesture-transparent) and a replay pass was completed on the Motorola with the new marker; chart-cursor and endpoint/lap markers remain neutral dots/pills.

## Connectivity policy for future Android checks

The airplane-mode statements above record completed historical evidence. They are not instructions to repeat that setup. Future ADB-driven checks must never toggle airplane mode because doing so can terminate wireless debugging; local-only behavior is validated with request/network auditing while device connectivity remains unchanged.

## Quality gates

Final S6 command results on 2026-09-16:

- `mise run verify`: passed — 160 React tests, 38 tooling tests, 48 Rust unit tests, and 85 Rust integration tests passed; 2 prepared-pack tests were ignored by the default suite; lint, Clippy, actionlint, and pedantic zizmor had zero findings; production builds completed.
- Prepared vector and terrain production-pack validators: passed explicitly against `.cache/maps/galicia-s6.pmtiles` and `.cache/maps/galicia-mdt25-terrain.pmtiles`.
- `mise run test:android:avd`: passed on the dedicated Pixel 9/API 36 AVD in airplane mode, followed by the focused replay/terrain visible-text flow.
- Motorola clean-install, dual extraction, relaunch reuse, local-request audit, terrain/replay, camera, and storage/performance checks: passed on the explicit physical serial without running the Pixel Maestro story.

## S6 exit gate

S6 and its recorded replay/full-Galicia CNIG MDT25 extension are complete. The full current quality suite, reproducible pack validators, clean ARM64 artifact measurement, Pixel airplane-mode smoke, and physical Motorola extraction/relaunch/airplane-mode terrain and replay checks all passed. S6.1 cinematic flyover implementation and Pixel validation pass, and the revised camera, hardware Back, gap cuts, gesture override, and replay performance are owner-accepted on the Motorola. S7 is unblocked.

## Replacement Galicia vector pin

After the original daily build expired, `mise run map:galicia:prepare` reproduced the [replacement pin](../decisions/S6-real-offline-maps.md#curated-galicia-pack) byte-for-byte against an independent extraction. The local-file fallback rejected a wrong archive of the expected size without replacing the existing cache. The archive passed `pmtiles verify` and contains all eight source layers used by the offline style. The production vector-pack and terrain tests passed against the prepared archives, including elevation sampling along the synthetic FIT route. `mise run verify` passed, including the regression test for preserving an already-installed override from the previous pin.

The debug APK built and installed on the dedicated Pixel 9/API 36 AVD, and both packaged archives matched their pinned checksums. A cold launch replaced a stand-in for the previously extracted vector archive and its old marker, without changing the terrain archive or losing the imported synthetic activity. This simulates an old extraction, not an APK-to-APK update.

Initial Maestro runs imported the synthetic FIT but timed out collecting the WebView hierarchy after opening Flyover. A separate direct WebView check confirmed **Offline map ready**, **Offline 3D terrain ready**, and no external origins in the page's resource timing entries. On the same APK, a focused test passed with Android's native accessibility hierarchy and reproduced the timeout with Maestro's DevTools hierarchy.

The full clean-state smoke then passed on the installed APK in 177 seconds with native accessibility and a scroll to **Replay camera** before tapping **Color route by recorded pace**. It kept every existing assertion, including FIT import and reimport, Flyover and replay, pace colors, and relaunch persistence. No app changes or connectivity changes were needed.
