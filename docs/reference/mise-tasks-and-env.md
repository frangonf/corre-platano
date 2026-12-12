# Mise tasks, environment variables, and probe specs

## Mise tasks

### Setup and development

| Task                     | Alias | Purpose                                                                      |
| ------------------------ | ----- | ---------------------------------------------------------------------------- |
| `mise run setup:linux`   | —     | Install Debian/Ubuntu system packages for Tauri desktop and Android emulator |
| `mise run install`       | —     | Install pnpm (`--frozen-lockfile`) and Cargo (`--locked`) dependencies       |
| `mise run hooks:install` | —     | Install `hk` git hooks using mise-managed tools                              |
| `mise run dev`           | —     | Run the Tauri desktop development shell                                      |
| `mise run dev:web`       | —     | Run the React UI in a browser (no Rust/Tauri commands)                       |

### Quality gates, builds, and CI

| Task                           | Alias      | Purpose                                                                                |
| ------------------------------ | ---------- | -------------------------------------------------------------------------------------- |
| `mise run format`              | `fmt`      | Format docs/frontend (`pnpm format`) and Rust (`cargo fmt`)                            |
| `mise run format:check`        | `fmtcheck` | Check formatting across docs, frontend, and Rust                                       |
| `mise run lint:web`            | —          | Run Oxlint on frontend and TS scripts                                                  |
| `mise run lint:rust`           | —          | Run `cargo clippy --all-targets -- -D warnings`                                        |
| `mise run actions:lint`        | —          | Run `actionlint` on `.github/workflows/*.yml`                                          |
| `mise run actions:audit`       | —          | Run strict `zizmor --pedantic --no-ignores .github` on workflows and Dependabot config |
| `mise run lint`                | —          | Run `lint:web`, `lint:rust`, `actions:lint`, and `actions:audit`                       |
| `mise run typecheck`           | `tc`       | Type-check React app and repository TypeScript scripts                                 |
| `mise run test:web`            | —          | Run Vitest frontend tests                                                              |
| `mise run test:browser`        | —          | Build the web app and run Chromium journeys and screenshots on loopback                |
| `mise run test:mutations:web`  | —          | Run focused Stryker planner mutations on demand                                        |
| `mise run test:mutations:rust` | —          | Check journal boundaries in a temporary Rust copy                                      |
| `mise run test:tooling`        | —          | Run TypeScript tooling unit tests                                                      |
| `mise run test:fixtures`       | —          | Run Python synthetic FIT generator unit tests                                          |
| `mise run test:rust`           | —          | Run Rust unit and integration tests (`--locked`)                                       |
| `mise run test`                | —          | Run `test:web`, `test:tooling`, `test:fixtures`, and `test:rust`                       |
| `mise run build:web`           | —          | Build React production bundle                                                          |
| `mise run build:rust`          | —          | Build desktop Rust/Tauri binary (`--locked`)                                           |
| `mise run build`               | —          | Run `build:web` and `build:rust`                                                       |
| `mise run verify`              | —          | Run local `format:check`, `lint`, `typecheck`, `test`, and `build`                     |
| `mise run ci:dagger`           | —          | Run containerized Dagger checks used by CI (`project` job; includes `pnpm audit -r`)   |

### Android, maps, and cleanup

| Task                                   | Purpose                                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------- |
| `mise run bench:library`               | Measure local debug Rust import and query timings on a synthetic library                      |
| `mise run bench:fixtures`              | Generate the same synthetic FIT workload in a new directory under `.cache`                    |
| `mise run bench:android:memory`        | Read app memory on the device selected with `ANDROID_SERIAL`                                  |
| `mise run profile:android`             | Read [aggregate counters](#android-profile-output) for the running app on the selected device |
| `mise run android:sdk`                 | Accept licenses and install pinned SDK/NDK packages (idempotent)                              |
| `mise run android:init`                | Install `aarch64-linux-android` Rust target and generate `src-tauri/gen/android`              |
| `mise run android:avd:init`            | Install emulator + API 36 x86_64 image + Rust target and create the Pixel 9 AVD               |
| `mise run android:doctor`              | Print Java, `sdkmanager`, `adb`, and Tauri CLI versions                                       |
| `mise run android:avd:doctor`          | Check AVD presence and `/dev/kvm` host acceleration                                           |
| `mise run android:device`              | Reuse a ready Android device/emulator or boot the target AVD                                  |
| `mise run dev:android`                 | Live Tauri Android dev loop (honors `TAURI_DEV_HOST`)                                         |
| `mise run dev:android:probe`           | Live Android dev loop on LAN IP with local `.env.android-probe` key                           |
| `mise run build:android`               | Build debug APK (`aarch64` default, or `CORRE_PLATANO_ANDROID_TARGET`)                        |
| `mise run build:android:probe`         | Build debug APK embedding key from `.env.android-probe`                                       |
| `mise run release:android:rehearse`    | Verify a temporary signed ARM64 release and discard the signing material                      |
| `mise run release:android`             | [Sign and verify a local release](../how-to/sign-android.md)                                  |
| `mise run install:android`             | Install latest debug APK on the selected ready device                                         |
| `mise run deploy:android`              | Build, install, cold-launch, and verify secret-free app on Moto G85 5G                        |
| `mise run deploy:android:probe`        | Same Moto G85 5G flow with the local `.env.android-probe` key                                 |
| `mise run distribute:android`          | Build secret-free ARM64 split APK and upload to Firebase App Distribution                     |
| `mise run test:android`                | Detect device ABI, build, install, and run Pixel Maestro smoke (Pixel AVD-scoped)             |
| `mise run test:android:avd`            | Run `.maestro/flows/smoke.yaml` on the pinned Pixel 9 AVD                                     |
| `mise run test:android:avd:archives`   | Run Pixel smoke plus export and clean restore with synthetic data                             |
| `mise run test:android:avd:probe`      | Run Pixel smoke plus `.maestro/flows/opencode-go-probe.yaml`                                  |
| `mise run test:android:rerun`          | Rerun `.maestro/flows/smoke.yaml` against an already-installed app                            |
| `mise run test:android:avd:rerun`      | Rerun `.maestro/flows/smoke.yaml` on the dedicated Pixel 9 AVD                                |
| `mise run map:probe:prepare`           | Copy and verify `src-tauri/maps/lugo-s0.pmtiles` into `.cache/maps/`                          |
| `mise run map:galicia:prepare`         | Fetch (or import local) and verify `galicia-s6.pmtiles`                                       |
| `mise run map:galicia:terrain:prepare` | Fetch (or import local) and verify `galicia-mdt25-terrain.pmtiles`                            |
| `mise run clean:android`               | Clean `aarch64`/`x86_64` Rust targets and Gradle build outputs                                |
| `mise run clean:rust`                  | Clean all Rust build artifacts in `src-tauri/target`                                          |
| `mise run clean:web`                   | Remove `node_modules` and `dist`                                                              |
| `mise run clean:mbx`                   | Evict `mbx` store objects down to `MBX_MAX_SIZE`                                              |
| `mise run clean`                       | Run `clean:android`, `clean:rust`, `clean:web`, and `clean:mbx`                               |

## Android profile output

`mise run profile:android` requires `ANDROID_SERIAL` and a running `com.frangonf.correplatano` process. The task reads Android memory and graphics statistics. It does not launch the app, change connectivity or reset counters.

| JSON field                      | Meaning                                                      |
| ------------------------------- | ------------------------------------------------------------ |
| `totalPssKiB`, `totalRssKiB`    | Proportional and resident set size in KiB                    |
| `renderedFrames`, `jankyFrames` | Total rendered frames and frames Android classified as janky |
| `p95FrameMs`                    | Android's 95th percentile frame time in milliseconds         |
| `missedVsync`                   | Missed vertical synchronization events                       |

A missing counter is `null`. If neither memory nor rendered frame totals are available, the task reports an error. See [measure responsiveness](../how-to/deploy-and-debug-android.md#measure-responsiveness).

## Environment variables and ignored local files

| Variable                                                                                             | Default / behavior                                                   | Used by                                                                                      |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `CORRE_PLATANO_ANDROID_AVD`                                                                          | `CorrePlatano_Maestro_Pixel_9_API_36`                                | `android:avd:*`, `android:device`, `test:android:avd*`                                       |
| `CORRE_PLATANO_ANDROID_TARGET`                                                                       | `aarch64` (`test:android:avd*` pins `x86_64`)                        | `build:android*`, `test:android*`                                                            |
| `CORRE_PLATANO_ANDROID_HEADLESS`                                                                     | Unset (`1` in `test:android:avd*`; set `0` for GUI)                  | `android:device`, `test:android:avd*`                                                        |
| `CORRE_PLATANO_ANDROID_BOOT_TIMEOUT_SECONDS`                                                         | `240`                                                                | `scripts/android-device.ts`                                                                  |
| `CORRE_PLATANO_ANDROID_PROBE_ENV_FILE`                                                               | `.env.android-probe` (contains `OPENCODE_API_KEY`)                   | `dev:android:probe`, `build:android:probe`, `deploy:android:probe`, `test:android:avd:probe` |
| `CORRE_PLATANO_DEV_OPENCODE_API_KEY`                                                                 | Populated at build time from probe env file (debug only)             | `src-tauri/src/commands/credentials.rs`                                                      |
| `CORRE_PLATANO_FIREBASE_ACCOUNT`                                                                     | Required (CLI/env or `.env.firebase`)                                | `distribute:android`                                                                         |
| `CORRE_PLATANO_FIREBASE_TESTERS`                                                                     | Comma-separated emails (or use groups)                               | `distribute:android`                                                                         |
| `CORRE_PLATANO_FIREBASE_GROUPS`                                                                      | Comma-separated Firebase tester group aliases                        | `distribute:android`                                                                         |
| `TAURI_DEV_HOST`                                                                                     | Auto-resolved LAN IPv4 via `scripts/android-dev-host.ts` in `:probe` | `dev:android`, Vite (`1420` / HMR `1421`)                                                    |
| `GALICIA_PMTILES_PATH`                                                                               | Downloads pinned release into `.cache/maps/` when unset              | `map:galicia:prepare`                                                                        |
| `GALICIA_TERRAIN_PMTILES_PATH`                                                                       | Downloads pinned release into `.cache/maps/` when unset              | `map:galicia:terrain:prepare`                                                                |
| `LUGO_PMTILES_PATH`                                                                                  | `.cache/maps/lugo-s0.pmtiles`                                        | `map:probe:prepare`                                                                          |
| `CORRE_PLATANO_RELEASE_KEYSTORE`, `CORRE_PLATANO_RELEASE_ALIAS`, `CORRE_PLATANO_RELEASE_CERT_SHA256` | Owner signing identity and expected fingerprint                      | [Signing guide](../how-to/sign-android.md)                                                   |
| `CORRE_PLATANO_RELEASE_FIRST`, `CORRE_PLATANO_RELEASE_PREVIOUS`                                      | First release flag or previous signed APK path                       | `release:android`                                                                            |
| `ANDROID_SERIAL`                                                                                     | Explicit target device serial (ignored by `test:android:avd*`)       | `android:device`, `install:android`, `test:android`                                          |
| `ANDROID_AVD_HOME`                                                                                   | Falls back to `$XDG_CONFIG_HOME/.android/avd` or `~/.android/avd`    | `android:avd:*`, `scripts/run-android.ts`                                                    |
| `ANDROID_HOME` / `ANDROID_SDK_ROOT`                                                                  | Overridden inside `mise` tasks by `mise` `android-sdk`               | `scripts/run-android.ts`, `android-device.ts`, `android-distribute.ts`                       |
| `NDK_HOME`                                                                                           | Auto-selects latest installed NDK under `ANDROID_HOME`               | `scripts/run-android.ts`                                                                     |
| `XDG_CONFIG_HOME`                                                                                    | Used as fallback parent for `.android/avd`                           | `scripts/android-avd-home.ts`                                                                |
| `ADB_BINARY`                                                                                         | `adb`                                                                | `scripts/android-device.ts`, `android-install.ts`, `android-deploy.ts`                       |
| `MBX_MAX_SIZE`                                                                                       | `50MiB`                                                              | `clean:mbx`                                                                                  |

Ignored local config files:

- `.env.android-probe`: mode `600`, defines `OPENCODE_API_KEY` for `:probe` builds.
- `.env.firebase`: optional env file auto-loaded by `distribute:android`.
- `firebase/google-services.json`: Spark project App Distribution metadata (`com.frangonf.correplatano`).

## Pinned Android and probe specifications

- **SDK packages (`mise.toml`):** `platform-tools`, `platforms;android-36`, `platforms;android-37.0`, `build-tools;36.0.0`, `ndk;28.2.13676358`.
- **Pixel 9 AVD:** name `CorrePlatano_Maestro_Pixel_9_API_36`, profile `pixel_9` (guest resources depend on the AVD configuration), image `system-images;android-36;google_apis_playstore;x86_64`.
- **Physical acceptance target:** Motorola Moto G85 5G (`moto_g85_5G`, product `malmo_gen`, `arm64-v8a`), Android 15 (API 35).
- **Production OpenCode Go coach:** endpoint `https://opencode.ai/zen/go/v1`, model `deepseek-v4-flash`, request header `x-opencode-session` = local conversation ID; limits: `8,000` prompt chars, `32` rounds, `2,000` tool calls, `32,768` output tokens, `20 s` connect / `900 s` request timeout.
- **S0 coach probe:** `deepseek-v4-flash` on OpenCode Go (`/zen/go/v1/chat/completions`), `x-opencode-session` = request run ID, limits: `2,000` UI prompt chars (`8,000` in Rust), `5` rounds, `512` output tokens, `10 s` connect / `900 s` request timeout, fixed stub tool `read_activity_summary` (`5,000 m / 1,800 s / five laps`).
- **Standalone questions** use the separate llama.cpp server at `127.0.0.1:8080` or OpenRouter with its own `openrouter-api-key` and OpenAI upstream. See [provider setup](../how-to/configure-opencode-go-coach.md#ask-a-different-model).
