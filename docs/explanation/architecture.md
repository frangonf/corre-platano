# Architecture and ownership

This document explains the structural choices behind CorrePlatano and why boundaries are drawn where they are.

## Single-app, Rust-authoritative layout

CorrePlatano runs as **one Tauri v2 application, one React/Vite frontend (`src/`), and one Rust crate (`src-tauri/`)**.

- **Rust owns domain authority:** FIT, timed GPX and TCX decoding and original byte retention, SQLite (`rusqlite`) persistence, deterministic sports metrics, planner mutations, native credential storage, map/terrain authority, and AI provider execution (`rig-core`) all live in Rust.
- **React owns presentation:** The frontend calls typed Tauri commands and subscribes to ordered Tauri channel events. It does not query SQLite, compute competing metrics, store API keys, or call AI providers directly.
- **Shared services across UI and coach:** UI actions and coach tools invoke the same Rust application services rather than creating a second TypeScript agent loop, Node sidecar, hosted backend, or vector store.

Keeping one crate and one frontend avoids premature package splitting until measured needs justify it. Likewise, indexed sample rows and rebuildable metric caches come before custom binary compression or secondary databases.

## Provider-neutral local coach core

External AI inference is optional and replaceable:

- Canonical conversations, messages, tool-call snapshots, evidence links, and reviewed planner proposals are stored locally in SQLite in provider-neutral form.
- Requests reconstruct context locally from SQLite and pass it to `rig-core` inside `src-tauri/src/coach/`.
- The grounded Coach uses **OpenCode Go** with `deepseek-v4-flash`. The [standalone question form](../how-to/configure-opencode-go-coach.md#ask-a-different-model) can use a separate llama.cpp server or OpenRouter. It has no history, evidence tools or planner access. Embedded inference stays deferred.

## Calendar and UI responsiveness

Rust projects active workouts and planned targets into separate Monday-based weekly totals. A link can cross the week boundary. React renders the result, calculates calendar labels and flags possible scheduling conflicts. Revision checks in Rust protect writes against stale state. See [why the two totals can differ](training-evidence.md).

Startup checks saved originals against a single index. Expensive library reads run on blocking workers. Activity navigation defers route loading until the map approaches the viewport or the athlete requests it. No displayed route positions means no terrain profile request. These choices reduce specific work. [Android timing evidence](../../specs/evidence/S8-integrated-personal-release.md#android-responsiveness-remains-open) still calls for physical testing.

## Public repository vs. private workout data

CorrePlatano is developed as a personal training tool whose original development Git history contained real workout files. Because real activity tracks and identifiers are personal data, public branches start from a reviewed snapshot and all automated tests run against synthetic FIT generators in `src-tauri/tests/fixtures/`.

Real FIT exports may be imported into a local install for private checks, but they never belong in public commits, runtime bundles, or test fixtures.

## Deterministic numbers over opaque estimates

Sports trackers often diverge on distance, pause handling, cadence, and training load. CorrePlatano treats raw FIT totals and computed models as distinct facts:

- **Source metadata stays separate:** Vendor Training Effect, vendor load, and vendor zone bins without boundaries are retained with source attribution rather than relabeled as configured zones or converted into TRIMP.
- **Nothing is invented to fill gaps:** Missing heart-rate intervals, unresolved timer pauses, or missing athlete profile entries leave dependent metrics unavailable with an explicit reason instead of extrapolating or silently assuming physiological defaults.
- **Versioned methods:** Every calculated metric records its method name, method version, input references, time coverage, and quality flags so UI labels and coach citations agree on exact numbers.
