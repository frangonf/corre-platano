# S0 native probe evidence

Updated: 2026-09-14
Status: complete; host verification and owner-approved Motorola manual QA pass

This record separates implementation/host evidence from claims that require the physical target phone (Motorola Moto G85 5G running Android 15). A host pass does not close an Android-specific tracker item.

## Reproducible host evidence

| Check                          | Result | Evidence                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All local quality gates        | Pass   | `mise run verify`: formatting, zero-warning Oxlint, Clippy with `-D warnings`, actionlint, pedantic zizmor, TypeScript, 43 frontend tests, 28 tooling tests, 26 Rust tests, frontend build, and Rust build                                                                                                                                                              |
| Android toolchain              | Pass   | `mise run android:doctor`: Temurin 17.0.18, Android SDK manager 19.0, ADB 37.0.1, Tauri CLI 2.11.4                                                                                                                                                                                                                                                                      |
| ARM64 Android package          | Pass   | `mise run deploy:android` and `mise run deploy:android:probe` selected the recorded Motorola, built ARM64, installed, cold-launched, and verified the process. The manually accepted probe APK was 147,320,444 bytes with SHA-256 `a66e13f7fe810270b9b0602dc98144bc4fe345aa1dfbc44ad0ea5c11800dc9fd`; the credential-bearing artifact stays local and is not published. |
| x86_64 Android package         | Pass   | The current provider-selection build produced an x86_64 debug APK (78,084,071 bytes; SHA-256 `1776e0950ed5ea42d59ba7ccbd37d3dbf99c681d0003f5c490bfb751e6de12c8`) through `CORRE_PLATANO_ANDROID_HEADLESS=1 mise run test:android:avd`                                                                                                                                   |
| Pixel 9 Android 16 AVD         | Pass   | `CORRE_PLATANO_ANDROID_HEADLESS=1 mise run test:android:avd` passed the current secret-free two-provider build on `CorrePlatano_Pixel_9_API_36`: KVM acceleration, API 36/x86_64 build and install, picker import from Downloads, exact retained FIT identity, process restart, and duplicate detection                                                                 |
| Pack preparation               | Pass   | `mise run map:probe:prepare` produced 474 tiles, 4,693,097 bytes, SHA-256 `edfdf7621c2e4e772dfa94d6119d35c0014d0c985df6a547f280a50bc0f096e5`; the exact verified archive is tracked at `src-tauri/maps/lugo-s0.pmtiles` and packaged as `assets/maps/lugo-s0.pmtiles` in Android                                                                                        |
| Pack access contract           | Pass   | Unit tests cover exact short range reads, early EOF, abort checks, and file closure; the production source opens/seeks/reads only requested PMTiles ranges                                                                                                                                                                                                              |
| Offline map assets             | Pass   | The production style contains no HTTP(S) URL or icon/sprite property; Noto Sans Regular, Medium, and Italic ranges 0–511 and the SIL OFL are bundled. Vite emits the MapLibre worker explicitly, avoiding Android WebView's rejected fallback `.mjs` request                                                                                                            |
| FIT baseline                   | Pass   | Rust retained the private original, detected reimport, and rejected non-FIT, truncated, oversized, and failed-copy cases                                                                                                                                                                                                                                                |
| Provider bounds                | Pass   | Tests pin the MVP to OpenCode Go with `deepseek-v4-flash`, its fixed `/zen/go/v1` Chat Completions endpoint and `x-opencode-session`, isolated credentials, five rounds, 512 output tokens, 2,000 prompt characters, and a 90-second timeout; experimental OpenRouter routing remains isolated for post-MVP work                                                        |
| Android native initialization  | Pass   | Focused tooling tests cover idempotent generated-project configuration. The x86_64 build packages the Cargo-locked Rustls verifier JVM component and initializes both `android-native-keyring-store` and `rustls-platform-verifier` after Tauri loads the Rust library.                                                                                                 |
| Probe-key build boundary       | Pass   | An x86_64 `build:android:probe` with a harmless sentinel embedded it in the debug native library; a subsequent normal `build:android` rebuilt that library and APK without the sentinel. The live task later loaded the real key only from the ignored mode-600 file and did not print or pass it through Maestro.                                                      |
| Pixel OpenCode Go live probe   | Pass   | The then-current `.maestro/flows/opencode-go-probe.yaml` passed against the credential-bearing x86_64 debug APK: default `deepseek-v4-flash` selection, native secure-key bootstrap, live completion within the five-round bound, a bounded `read_activity_summary` result, and explicit cancellation.                                                                  |
| APK intent and backup manifest | Pass   | `aapt2 dump xmltree` confirms `SEND`, `SEND_MULTIPLE`, and `VIEW` for both FIT MIME types; `allowBackup=false`, `fullBackupContent=false`, and `dataExtractionRules` are present in the built APK; the compiled rules exclude all credential/application domains from cloud backup and device transfer                                                                  |

The Pixel 9 AVD pass is supplemental host evidence only. The owner completed and accepted the full Motorola manual pass: lifecycle and responsive layout; picker, durable-copy, warm-share, and cold-share FIT ingress; chart gestures; bundled and selected offline maps; native key persistence/deletion; and OpenCode Go stream/tool/cancel/error behavior. OpenRouter acceptance is deferred until after MVP.

## Physical target-device setup

1. Connect the physical device over adb (USB or wireless) and authorize the host.
2. Record the connected device identity and Android build fingerprint. Current connected device:

   | Property          | Value                                                                        |
   | ----------------- | ---------------------------------------------------------------------------- |
   | adb transport     | wireless adb (serial recorded locally, not committed)                        |
   | Model             | motorola moto g85 5G (`moto_g85_5G`, product `malmo_gen`)                    |
   | Android           | 15 (API 35), security patch 2025-02-01                                       |
   | ABI               | `arm64-v8a`                                                                  |
   | Build fingerprint | `motorola/malmo_gen/malmo:15/V1UO35H.74-16-4/00c9c-aeaba6:user/release-keys` |

   The raw adb serial identifies the specific device, so it is kept out of version control. Read the current value with `adb devices -l` and pin it locally with `ANDROID_SERIAL` when needed.

   ```bash
   adb devices -l
   adb shell getprop ro.build.version.release
   adb shell getprop ro.build.version.sdk
   adb shell getprop ro.build.fingerprint
   ```

3. The default Lugo map is already bundled. To regenerate it or prepare an external picker fixture:

   ```bash
   mise run map:probe:prepare
   cmp .cache/maps/lugo-s0.pmtiles src-tauri/maps/lugo-s0.pmtiles
   adb push .cache/maps/lugo-s0.pmtiles /sdcard/Download/lugo-s0.pmtiles
   ```

4. Build, install, cold-launch, and verify the physical target with `mise run deploy:android` or the ignored debug-only OpenCode key with `mise run deploy:android:probe`, then place a privately selected FIT at `/sdcard/Download/` when needed. The tasks require the recorded Moto G85 5G identity and do not print its adb serial. The Maestro launch/picker/reimport journey is Pixel AVD-scoped (`mise run test:android:avd`): its picker steps target the AVD's Google DocumentsUI, which differs from the Motorola system picker. Never run the Pixel Maestro flows against the physical phone; any future Motorola E2E requires its own flow set and its own mise task.

The target-phone picker initially opened Motorola's media UI because Android associates `.fit` with astronomical `image/fits`, while an untyped `*/*` request is OEM-routable. The installed KISS fix uses Tauri's documented mobile MIME filters: `image/fits` plus `application/octet-stream` for FIT and `application/octet-stream` for PMTiles, both with document mode. The Motorola now opens DocumentsUI and enables activity FIT files. A larger vendored `ACTION_OPEN_DOCUMENT` alternative was considered but not shipped.

The first Motorola map render exposed MapLibre's unbundled worker fallback: WebView rejected `/assets/maplibre-gl-worker.mjs` because Tauri returned the HTML fallback MIME type. Importing the worker through Vite's documented `?worker&url` path fixed the blank map. After rebuilding, both the manually selected archive and the bundled Tauri resource reached **Offline map ready** with Lugo labels and attribution and no related log errors. The loader also times out after 20 seconds and ignores callbacks from stale map instances.

## Required physical-device observations

The owner reported pass/fail for each row against the recorded Android build and locally hashed APK. Sensitive device screenshots, credential-bearing artifacts, serials, and logs remain outside version control.

| Area                    | Accepted Motorola observation                                                                                                                                                                                                                 | Status |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Installed lifecycle     | The ARM64 app installed and cold-launched through `MainActivity`; Back, rotation, activity recreation, background/resume, process restart, and responsive portrait/landscape layout behaved correctly.                                        | Pass   |
| Picker ingress          | Motorola DocumentsUI enabled the privately imported FIT; repeated selection reported the retained duplicate.                                                                                                                                  | Pass   |
| Durable original        | After restart, selecting the private activity remained an exact duplicate of the authoritative hash-named original.                                                                                                                           | Pass   |
| Warm share ingress      | Sharing the private activity FIT while CorrePlatano was running produced the same hash, size, and duplicate outcome.                                                                                                                          | Pass   |
| Cold share/open ingress | Sharing/opening the private activity after removing CorrePlatano from Recents delivered the queued URL after startup and produced the same identity.                                                                                          | Pass   |
| Ingress failures        | Picker cancellation and invalid/error inputs were actionable and left the app responsive without an authoritative partial; focused Rust tests additionally cover truncation, oversize, unreadable destination, and copy cleanup.              | Pass   |
| Chart                   | The chart showed recorded samples, null gaps, and lap markers. Scrubbing, vertical page scrolling, horizontal touch zoom/selection, reset, rotation, Back, and relaunch worked without an owner-observed performance or memory problem.       | Pass   |
| Offline map             | With airplane mode enabled before launch, the bundled archive reached **Offline map ready** with Lugo labels and attribution. Pan, zoom, rotation, Back/relaunch, selected valid/invalid packs, and outside-pack coverage behaved acceptably. | Pass   |
| Secure credentials      | The probe key persisted in native secure storage across restart and a secret-free in-place deployment. Deletion remained durable after restart; no key was captured in screenshots, shell history, logs, or evidence.                         | Pass   |
| Live coach              | OpenCode Go used `deepseek-v4-flash`, streamed ordered output, executed `read_activity_summary`, stayed within the round bound, and reached Finished. OpenRouter live acceptance remains post-MVP.                                            | Pass   |
| Cancellation/background | Cancellation during normal use and background/resume reached Cancelled without a later Finished state or UI write. Closing the probe also cancelled its active request.                                                                       | Pass   |
| Provider errors/routing | A deliberately invalid OpenCode Go key and airplane-mode network failure produced visible terminal failures without retrying, selecting OpenRouter, or transferring credentials/context.                                                      | Pass   |

## S0 evidence boundary

The owner accepted every required target-phone row on 2026-09-14. Together with the clean host and Pixel checks, this closes the S0 native-integration exit gate while leaving broader FIT exporter/sport fixtures and OpenRouter live acceptance explicitly outside the supported claim.
