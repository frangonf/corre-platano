# CorrePlatano development guide

## Toolchain

Use mise as the command entry point and version manager. Python 3.9 or later (`python3`) is also required for synthetic FIT generation and its tests. Install the pinned tools and project dependencies with:

```bash
mise install
mise run install
mise run hooks:install
```

The application is one React/Vite frontend in `src/` and one Tauri/Rust crate in `src-tauri/`. The Dagger module in `ci/` runs the containerized `project` checks (including `pnpm audit -r`, which `mise run verify` does not run), while GitHub Actions runs `actions:lint` and `actions:audit` separately in `workflow-policy` on `ubuntu-26.04`.

## Common commands

- `mise run dev` — run the Tauri desktop development shell.
- `mise run dev:web` — run the React UI in a browser.
- `mise run setup:linux` — install Linux packages for desktop builds and the Android emulator.
- `mise run android:sdk` — install the pinned Android SDK components through `sdkmanager`.
- `mise run android:doctor` — check Java, Android SDK/NDK and Tauri discovery.
- `mise run android:init` — install the ARM64 Rust target and generate Android.
- `mise run android:avd:init` — install and create the pinned Pixel 9/API 36 AVD.
- `mise run android:avd:doctor` — check that AVD and host acceleration.
- `mise run android:device` — reuse a device or start and wait for an emulator.
- `mise run dev:android` — run the Tauri Android development build on a connected device.
- `mise run dev:android:probe` — run the live Android dev loop on a connected physical phone with the local OpenCode Go probe key.
- `mise run build:android` — build a debug APK for the target ABI (`aarch64` by default).
- `mise run build:android:probe` — build a debug APK with the ignored local OpenCode Go probe key.
- `mise run distribute:android` — build a separate ARM64 debug APK without probe credentials and upload it to invited Firebase testers.
- `mise run install:android` — install the latest debug APK on one ready device.
- `mise run deploy:android` — build, install, cold-launch and verify the secret-free app on the Moto G85 5G.
- `mise run deploy:android:probe` — run that Moto G85 5G deployment with the ignored local probe key.
- `mise run clean:android` — remove generated Android build artifacts.
- `mise run clean` — remove every build artifact, dependency and cache (Gradle/Android, full Rust target, `node_modules`, `dist`, mbx store eviction via `MBX_MAX_SIZE`, default `50MiB`).
- `mise run test:android` — detect the device ABI, build, install and run the Maestro launch smoke. Its Maestro journey is Pixel AVD-scoped (see the Android E2E boundary below).
- `mise run test:android:avd` — run that smoke on the pinned x86_64 Pixel 9 AVD (the supported way to run the Maestro journey).
- `mise run test:android:avd:probe` — run the Pixel FIT smoke plus the live OpenCode Go completion/tool/cancellation flow with the ignored local probe key.
- `mise run test:android:rerun` — rerun that smoke against an explicitly selected installed app.
- `mise run test:android:avd:rerun` — rerun the smoke on the dedicated CorrePlatano AVD without inheriting another project's `ANDROID_SERIAL`.
- `mise run format` — format frontend, documentation and Rust files.
- `mise run lint` — run Oxlint, Clippy, actionlint and `zizmor --pedantic --no-ignores .github`.
- `mise run typecheck` — type-check the frontend and repository scripts.
- `mise run test:fixtures` — test the synthetic FIT generator.
- `mise run test` — run frontend, tooling, fixture and Rust tests.
- `mise run build` — build the frontend and Rust/Tauri crate.
- `mise run verify` — run local formatting, lint, typecheck, test and build gates (does not run `pnpm audit -r`).
- `mise run ci:dagger` — run the containerized Dagger CI checks used by the GitHub Actions `project` job (includes `pnpm audit -r`).

## Supply chain, hooks, and CI

- `pnpm-workspace.yaml` enforces `saveExact: true`, `minimumReleaseAge: 1440` (24 hours), `trustPolicy: no-downgrade`, `blockExoticSubdeps: true`, strict peer dependencies, and `allowBuilds` restrictions (`mise.toml` enforces `lockfile = true` and `minimum_release_age = "1d"`).
- `.github/dependabot.yml` runs weekly grouped `cargo` (`/src-tauri`, minor/patch), `npm` (`/`, minor/patch), and `github-actions` updates with a 7-day cooldown alongside GitHub's UI **Grouped security updates**. `.github/workflows/dependabot-automerge.yml` enables squash auto-merge on Dependabot PRs when every bump is patch or minor (patch only below 1.0; the rest stay manual), and an hourly job merges `main` into auto-merge PRs that fell behind, since the ruleset requires up-to-date branches. It uses a token from the `frangonf-dependency-bot` GitHub App, whose credentials are in the main-only `dependency-automation` environment, because CI runs caused by `GITHUB_TOKEN` updates wait for approval.
- `hk.pkl` runs Prettier, `oxlint --no-error-on-unmatched-pattern`, `typecheck`, `rustfmt`, `clippy`, `actions:lint` (using `.github/actionlint.yaml` until `actionlint` includes `ubuntu-26.04`), and `actions:audit` (`.github/zizmor.yml` sets `rules: {}` with no suppressions); `ci/src/index.ts` pins multi-arch OCI digests on base images.
- `.gitignore` uses default-deny (`*`, `!*/`); allowlist new tracked top-level, doc, script, or config files explicitly with `!/...`.

## Boundaries

- Rust owns FIT ingestion, SQLite, deterministic metrics, planner mutations, secure credentials and Rig provider/tool execution.
- React consumes typed Tauri commands and events. It does not query SQLite or call AI providers directly.
- Runtime BYOK credentials belong in platform secure storage. Developer probe keys stay in ignored local files and must never enter source control.
- Keep the current single-crate, single-frontend layout until measured needs justify another package.
- Keep Android end-to-end coverage small. Prefer Rust and React tests for domain behavior, and reserve Maestro for critical installed-app journeys.
- Maestro stories are written for the pinned Pixel 9 AVD only. The physical Motorola phone runs different system software (its document picker, for example), so Pixel flows must not run there. If Motorola Maestro coverage is ever needed, create a separate flow set and a separate mise task instead of reusing the Pixel pipeline.
- Never enable, disable, or toggle Android airplane mode during ADB testing. It can terminate wireless-debugging sessions and strand the physical device. Preserve device connectivity; prove offline behavior with local-request/network audits instead.
- Use visible text or stable accessibility identifiers in Maestro. Wait for observable UI state; do not use coordinates or fixed sleeps.
