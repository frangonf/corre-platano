# S4 — Tracking and motivation evidence

## Automated coverage

- Rust integration tests cover separate recurring goal scopes, recorded distance counting, missing-value completeness, effective-dated revisions, archival, default-shoe assignment, explicit reassignment, shoe archival, logical removal/restoration, exact reimport while removed, stable comparison/route membership, and recalculation of goal and shoe totals.
- Rust unit/integration coverage distinguishes source-lap, fixed-duration, and eligible rolling-distance achievements and verifies stable source/origin/method definitions.
- React tests cover owner-unit goal and shoe inputs, prospective goal revision, optional import defaults without starting mileage, two-to-four-activity comparisons, manual route groups, shoe reassignment, activity removal/restoration, empty/error/loading states, and provenance-rich dashboard presentation.
- Typed Tauri-boundary tests pin every tracking command and camel-case payload.

## Historical activity observations

- The privately imported activity contributed its recorded distance to the running goal and assigned shoe. Walking and other sport scopes remained untouched.
- Shoes have no initial-distance column or UI input. The import trigger assigns only the current non-null default when an active activity row is first inserted.
- Goal, achievement, comparison, and shoe values come from the currently selected source session. No display cache or duplicated mileage counter is authoritative.
- Removing the activity immediately excludes it from activity/metric reads, goal progress, shoe usage, and achievements while preserving the original and a restorable activity record. Exact reimport remains a duplicate no-op and does not restore it.
- Comparison summaries and distance/timer/pace deltas are calculated in Rust against the first ordered member. Missing source values stay unavailable.

## Verification

- `mise run verify` passed: formatting, Oxlint, Clippy, actionlint/zizmor, TypeScript, 25 web test files (115 tests), tooling (35 tests), Rust unit/integration tests (38 + 68), and web/Rust builds.
- `mise run test:android:avd` passed the complete build/install Pixel 9/API 36 journey on the dedicated `CorrePlatano_Maestro_Pixel_9_API_36` AVD (`emulator-5556`) while another project occupied `emulator-5554`. The flow centers interactive targets above fixed navigation, opened **Progress**, verified the no-goal state, a recorded lap achievement, the zero-shoe state, and the collapsed tracking manager.
- `mise run deploy:android` built, installed, cold-launched, and verified the secret-free ARM64 app on the Moto G85 5G.

## Device observations

- The Progress overview renders cleanly in portrait on the Moto G85 with goals, restrained achievement cards, comparisons, route groups, shoes, and management below the primary content.
- The existing physical library supplied multiple runs and another sport for layout inspection. Expanded management kept each activity’s shoe selector and reversible removal action readable without introducing a planner/calendar surface.
- The achievement showed its recorded origin, recorded-FIT-lap definition, and `source-lap-achievement/v1` method directly on the card.
