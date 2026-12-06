# S2 deterministic intelligence evidence

Updated: 2026-09-15

S2 was implemented in the pre-snapshot `feat/s2-deterministic-intelligence` phase with the pure Rust
`metrics/` domain, the rebuildable SQLite daily-series cache, typed Tauri
commands, and the Today/activity/profile views.

## Contract and golden checks

Historical integration checks used a privately imported Zepp activity and an
independent synthetic eligible reference. Public test coverage is intended to use
synthetic cases; these historical results do not establish broader real-exporter coverage. The
checks covered:

- HR-reserve TRIMP, time-weighted coverage, configured zone distribution, and
  unavailable TRIMP without a profile.
- Recorded source distance remains authoritative. A reconstruction exceeding the
  configured 2% residual gate was labeled estimated and did not unlock records,
  grade or GAP.
- Eligible constant-signal references cover efficiency factor, cardiac cost,
  decoupling, grade, Minetti GAP, fixed-duration efforts and recorded-lap
  selection.
- FIT vendor zone time, Training Effect and other allowlisted numeric session
  fields remain source metadata with parser provenance; they are not converted
  into local zones or load.
- Running raw cadence normalizes to steps when the effective profile requests
  steps; walking and unsupported-sport rules were covered by unit tests.
- Timer intervals are half-open, clamped to the session, merged when
  overlapping, and intersected with channel intervals. Nulls, oversized gaps,
  paused distance, and the explicitly flagged unpaused fallback retain honest
  coverage.
- Daily CTL/ATL/TSB recurrence covers zero-history and owner seeds, no-entry
  versus known-partial days, below-gate retained loads, reverse import order,
  annotation edits and effective-dated profile invalidation. Persisted rows use
  a cache identity containing both the daily recurrence and selected load
  calculator versions.

## Commands run

- `cargo fmt --manifest-path src-tauri/Cargo.toml --all`
- `cargo test --manifest-path src-tauri/Cargo.toml --locked` — 23 Rust
  unit tests and 58 integration tests passed.
- `pnpm lint` and `pnpm typecheck` — zero lint diagnostics and a clean
  TypeScript project build.
- `pnpm vitest run` — 19 files and 68 web tests passed, including Today,
  profile, activity metrics and shell tests.
- `pnpm test:tooling` — 33 repository tooling tests passed.
- `pnpm exec vite build`
- `mise run build:android`
- `mise run test:android:avd` — Pixel 9/API 36 AVD smoke passed, including
  bottom-navigation Activities access, private activity import, detail/back navigation,
  restart and exact duplicate reimport.
- `mise run deploy:android` — secret-free ARM64 debug APK installed and
  cold-launched on the physical Moto G85 5G / Android 15.

The Android journey remains Pixel-AVD-scoped. The Motorola device receives the
separate build/install/cold-launch check required by the repository policy.
