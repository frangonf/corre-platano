# Android testing and security model

This document explains how CorrePlatano manages Android tooling, why virtual and physical device testing are kept strictly separate, and what trade-offs govern probe builds and offline maps.

## Mise-managed Android SDK and untracked Gradle project

Android Studio is not required on Linux or macOS. `mise` installs Google's Android command-line tools (`android-sdk`) into its managed data directory and `scripts/run-android.ts` exports `ANDROID_HOME`/`ANDROID_SDK_ROOT` and NDK paths for every task. Running Android commands through `mise` prevents shell dotfiles from drifting onto an unpinned SDK.

The generated `src-tauri/gen/android` directory stays untracked in Git and is regenerated from Tauri configuration via `mise run android:init`. Every repository Android command reapplies the tracked project configurator (`scripts/android-manifest.ts` and tooling helpers) to keep backup hardening, `android-native-keyring-store`, and `rustls-platform-verifier` (pinned to the exact Cargo-locked version via the scoped `org.rustls` Maven repository) consistent.

Standalone Android builds default to `aarch64` (ARM64) so day-to-day physical-phone checks do not compile four Rust target graphs; multi-ABI builds wait until distribution work requires them.

## Pixel 9 AVD vs. physical Moto G85 5G

The pinned `CorrePlatano_Maestro_Pixel_9_API_36` emulator is a **virtual layout, WebView, picker, and Maestro proxy** — never acceptance evidence for the physical target device (the owner's Motorola Moto G85 5G on Android 15):

- **Different architecture & resources:** The AVD runs `x86_64`. Guest memory, host contention and emulated graphics can dominate frame timing. The [freeze measurements](../../specs/evidence/S8-integrated-personal-release.md#android-responsiveness-remains-open) demonstrate why a successful journey still needs physical performance checks. The Moto uses ARM64 hardware and different firmware.
- **Different system UI:** Maestro stories target Google's exact Pixel system UI (such as DocumentsUI "Show roots" navigation). Motorola ships a different document picker where those Pixel flows fail, so Maestro stories are strictly AVD-scoped.
- **Process isolation:** Pixel tasks resolve the dedicated AVD by name and ignore an inherited `ANDROID_SERIAL` so another project's emulator cannot silently hijack CorrePlatano's tests.

Keep most domain assertions in fast Rust and React unit/integration tests; reserve Maestro for high-value installed-app journeys.

## Why ADB tests never toggle airplane mode

Never enable, disable, or toggle Android airplane mode during ADB testing. Turning on airplane mode terminates wireless ADB debugging sessions and can strand a remote test device. Offline map and local-first guarantees are proven instead via WebView/local-request audits and explicit asset-bundling verification while keeping connectivity unchanged.

## First-launch PMTiles extraction on Android

Physical-device WebViews do not reliably support HTTP-style random byte-range reads against packaged Android APK asset handles. To keep MapLibre range-reading seekable without network requests, the Android host atomically extracts the bundled Galicia vector and terrain PMTiles archives into private app storage before Tauri starts on first launch and verifies their exact sizes and SHA-256 digests. Later launches reuse those verified copies; an optional document-picked override applies only to the vector basemap while official terrain remains immutable.

## Probe-key hygiene and extractability

Normal Android builds read BYOK credentials strictly from native secure storage. Only explicit debug `:probe` tasks compile a development OpenCode Go key from the Git-ignored `.env.android-probe` file (`CORRE_PLATANO_DEV_OPENCODE_API_KEY`).

Even though `.env.android-probe` is ignored by Git, **an embedded debug secret is extractable from the APK and native `.so` build artifacts**. Probe builds exist solely for local developer verification with a scoped, rotatable key: never distribute a probe APK, never upload one via Firebase, and clear build artifacts with `mise run clean:android` once testing ends.
