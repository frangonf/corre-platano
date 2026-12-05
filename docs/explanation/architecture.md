# Architecture and ownership

This document explains the structural choices behind CorrePlatano and why boundaries are drawn where they are.

## Single-app, Rust-authoritative layout

CorrePlatano runs as **one Tauri v2 application, one React/Vite frontend (`src/`), and one Rust crate (`src-tauri/`)**.

- **Rust owns domain authority:** FIT decoding and original byte retention, SQLite (`rusqlite`) persistence, deterministic sports metrics, planner mutations, native credential storage, map/terrain authority, and AI provider execution (`rig-core`) all live in Rust.
- **React owns presentation:** The frontend calls typed Tauri commands and subscribes to ordered Tauri channel events. It does not query SQLite, compute competing metrics, store API keys, or call AI providers directly.
- **Shared services across UI and coach:** UI actions and coach tools invoke the same Rust application services rather than creating a second TypeScript agent loop, Node sidecar, hosted backend, or vector store.

Keeping one crate and one frontend avoids premature package splitting until measured needs justify it. Likewise, indexed sample rows and rebuildable metric caches come before custom binary compression or secondary databases.

## Provider-neutral local coach core

External AI inference is optional and replaceable:

- Canonical conversations, messages, tool-call snapshots, evidence links, and reviewed planner proposals are stored locally in SQLite in provider-neutral form.
- Requests reconstruct context locally from SQLite and pass it to `rig-core` inside `src-tauri/src/coach/`.
- The MVP pins one production provider (**OpenCode Go** with `deepseek-v4-flash`) while keeping provider wire types internal so future providers can be added without migrating athlete history.

## Public repository vs. private workout data

CorrePlatano is developed as a personal training tool whose original development Git history contained real workout files. Because real activity tracks and identifiers are personal data, public branches start from a reviewed snapshot and all automated tests run against synthetic FIT generators in `src-tauri/tests/fixtures/`.

Real FIT exports may be imported into a local install for private checks, but they never belong in public commits, runtime bundles, or test fixtures.

## Deterministic numbers over opaque estimates

Sports trackers often diverge on distance, pause handling, cadence, and training load. CorrePlatano treats raw FIT totals and computed models as distinct facts:

- **Source metadata stays separate:** Vendor Training Effect, vendor load, and vendor zone bins without boundaries are retained with source attribution rather than relabeled as configured zones or converted into TRIMP.
- **Nothing is invented to fill gaps:** Missing heart-rate intervals, unresolved timer pauses, or missing athlete profile entries leave dependent metrics unavailable with an explicit reason instead of extrapolating or silently assuming physiological defaults.
- **Versioned methods:** Every calculated metric records its method name, method version, input references, time coverage, and quality flags so UI labels and coach citations agree on exact numbers.
