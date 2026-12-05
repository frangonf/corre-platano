# S5 planner and journal evidence

Date: 2026-09-16  
Contract: [`../decisions/S5-planner-journal.md`](../decisions/S5-planner-journal.md)

## Delivered boundaries

- Migration `0007_s5_planner.sql` adds calendar revision state, workout definitions/items, plans, templates, manual activities, exclusive actual links, bounded idempotency/inverse history, and revisioned planning context.
- `src-tauri/src/planner.rs` owns validation, derived targets, calendar reads, optimistic concurrency, templates/copies, actual suggestions and links, manual journal entries, whole-activity comparison, atomic weekly batches, and inverse mutations.
- `FitImportService::replace_manual_with_fit` atomically retains and decodes FIT, preserves stable activity identity and journal associations, and supports conflict-safe reversal without deleting immutable originals.
- Manual activities enter only the versioned session-RPE daily aggregation. They remain excluded from recorded-distance goals, achievements, and shoe mileage.
- Typed Tauri commands and `src/lib/tauri-planner.ts` keep SQLite and authoritative mutations outside React.
- `/plan` uses a Schedule-X month grid by default and a mobile-first Monday-to-Sunday weekly list. Active FIT and manual activities are projected automatically on their authoritative local dates with distinct presentation; recorded cards in the weekly list and selected-day agenda open activity detail, while plans retain explicit move/copy/edit/delete, linking, and undo actions.
- Today projects upcoming plans without changing status.

## Automated evidence

`mise run verify` passed after the final changes:

- Prettier and `cargo fmt` checks.
- Oxlint with zero warnings.
- Clippy with warnings denied.
- actionlint and pedantic zizmor with no findings.
- TypeScript type checking.
- 120 frontend tests across 27 files.
- 35 repository tooling tests.
- 38 Rust unit tests and 83 Rust integration tests.
- Frontend production build and Rust/Tauri build.

Focused planner integration coverage includes:

- Stable local dates and idempotent replay.
- Ordered normal/repeat steps and Rust-derived totals.
- Row/calendar revision conflicts and undo after edits.
- Atomic all-or-nothing weekly batch creation and replay.
- Template snapshot independence and copy identity/status reset.
- Planning-context revision checks.
- Range-bounded FIT/manual calendar projection, logical-removal exclusion, missing-distance preservation, manual activity linkage, session-RPE load scope, and undo.
- Same-sport/date actual suggestions without auto-linking.
- Link/unlink completion semantics and unknown-aware deltas.
- Delete/restore behavior.
- Atomic Replace with FIT, preserved note/RPE/stable ID/plan comparison, undo, and later importability of retained source data.

## Android evidence

- `mise run test:android:avd` built and installed the x86_64 application on the dedicated `CorrePlatano_Maestro_Pixel_9_API_36` AVD and passed the complete Pixel journey after the final planner presentation changes.
- The journey imported a privately sourced FIT and verified a recorded running entry in the default Month view, then switched to the seven-day Week list and back, scrolled to **Create planned session**, and opened the existing Progress UI.
- On-device inspection confirmed that the Schedule-X month wrapper ends with the calendar grid rather than leaving fixed-height empty space. The selected-day agenda follows immediately and presents recorded FIT work as a bordered **View activity →** action without rendering absent RPE as `null`.
- The on-device Schedule-X view rendered in dark mode with Monday-first week dates, readable controls, no overlap with fixed bottom navigation, and stable September 2026 local dates.
- `mise run deploy:android` built the ARM64 APK, installed it, cold-launched it, and verified the secret-free app on the Moto G85 5G.

Schedule-X's internal view selector text was visible in the Android WebView but was not exposed as a reliable Maestro text node. The critical installed-app journey therefore asserts the owner-visible planner shell and verifies native page scrolling around the calendar rather than using an unstable internal selector.
