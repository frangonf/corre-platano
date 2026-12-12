# CorrePlatano product implementation tracker

Updated: 2026-12-12

This file owns current delivery status and open work. The [PRD](./CorrePlatano.md) owns product requirements; the [plan](./MVP-plan.md) preserves delivery history, CP identifiers and release acceptance; the [risk review](./MVP-review.md) records correctness concerns. Detailed contracts and executed checks live in phase decision and evidence records.

## Current snapshot

**Feature freeze in effect from 12 December 2026.** The app under review is [#79 at `b0b42f4`](https://github.com/frangonf/corre-platano/commit/b0b42f40a4251987784d153594eaeb7281b57ea7). The 49 application drafts remain unmerged. Defer feature development and discretionary refactoring. Keep any necessary fixes isolated, with reproduction steps, regression coverage and an explicit retest decision.

- [Review procedure](../docs/how-to/review-frozen-stack.md) and [14–18 December checklist](evidence/review-week-2026-12-14.md) cover the complete app stack from #21 through #79 in dependency order.
- [Freeze evidence](evidence/S8-integrated-personal-release.md#frozen-candidate) records automated checks, the Pixel retry and severe emulator frame delays. Physical performance, signed upgrade and recovery, accessibility, privacy and a real training cycle remain open.
- **S8 remains in progress.** S0–S7 were closed with documented exceptions. S9–S38 describe draft work beyond the original MVP. S19 embedded inference stays deferred. OpenCode Go remains the grounded Coach.
- **Back up before opening an existing library.** The candidate uses SQLite schema 13. Keep the previous backup for [recovery](../docs/how-to/export-and-restore.md).

The review ends with a recorded decision. Merging and distribution require separate owner direction.

## How to maintain this tracker

- Keep one broad product slice **IN PROGRESS**. S8 uses an owner-requested stack of reviewable PRs for export, recovery, signing and validation. It remains one acceptance gate.
- Reference applicable CP identifiers from the plan. Before merging, record decisions, verification, blockers and any accepted exceptions.
- Check an item only when its acceptance evidence exists. Owner acceptance and waived tests must be identified separately from passing tests.
- Follow [AGENTS.md](../AGENTS.md) for architecture and verification commands. Run `mise run verify` for product PRs and the Pixel-scoped Android journey for relevant native/WebView changes; physical-phone checks use their separate deployment process.
- The owner authorized S9–S15 as a parallel draft stack. Keep S8 acceptance separate and verify each later slice independently.

## S33–S38 draft stack

These drafts build on #73. S8 remains the release gate. Keep a backup before trying the stack. S38 upgrades the library to SQLite schema 13. Older builds cannot open an upgraded library.

- S33 (#74) lets the athlete reconcile an imported FIT session with an existing same-day manual or Health Connect entry for the same sport. The athlete chooses the pair. Conflicting edits stop the operation. Undo is available until further edits.
- S34 (#75) checks original files with one index scan, moves library reads off the UI thread and defers route loading. The synthetic host benchmark with 1,000 sessions and 43 originals measured 121 ms p95 for the previous lookups and 12 ms for the indexed scan over 20 samples. This measures one startup step. Run `mise run bench:library` to repeat it. For app memory and frame counters, set `ANDROID_SERIAL` to a running test device and run `mise run profile:android` after the journey.
- S35 (#76) uses the saved days off and key dates in Today, calendar changes and Coach acceptance. A direct exception requires confirmation. Written preferences never become rules automatically.
- S36 (#77) distinguishes reported skips, manual completions, linked workouts, possible matches, workouts assigned elsewhere, plans due today and sessions without a recording. Missing effort stays separate from a reported zero.
- S37 (#78) adds a four-week Coach prompt. The athlete reviews and sends it. The goals and schedule tool summarizes up to 12 recent eligible plans with directly accepted changes. Current sharing permissions control the evidence, including linked workout counts. The summary contains no chat text or proposal rationale.
- S38 (#79) adds a selected-week panel in the month view, direct session editing, overlapping start warnings, the next key date and named training phases. Phase weeks start on the athlete's chosen date. Calendar weeks start on Monday. Planned volume covers active and completed targets. Recorded volume counts the journal once on the recording date, even if a linked plan was in another week. Incomplete time or distance totals remain unknown.

Before release, check a signed upgrade and restore on the Moto G85. Measure cold launch, large import, navigation, map replay, memory and Android responsiveness with a representative library. Compare watch, manual and Health Connect records and review live Coach answers with permission. On-device inference stays deferred.

## S29–S32 draft stack

These four changes build on the testing stack through #69. They remain open for review. S8 is still the release gate.

- S29 puts one next action on Today. A possible match opens a review. A recorded effort of zero counts as an answer.
- S30 opens a newly imported activity from its import result. Compare same-day plans for that sport, confirm or undo a link and save optional effort and notes. Exact repeats and records awaiting duplicate review get no shortcut.
- S31 adds edit, move, copy and repeat to the month agenda. Choose up to eight weekly copies and undo them together. Copies retain the source workout steps, targets and Coach sharing restrictions.
- S32 marks recurring days off and key dates on the month grid. Set weekdays in the planning preferences. Choose a date or begin a key-date line with a whole `YYYY-MM-DD` token. Other text stays available for review. Repeat and training block previews leave reserved days unchecked. A direct move or copy onto a reserved day needs confirmation.

The weekly review checks the last seven days for unrecorded plans and today through the next seven days for day-off conflicts. It leaves key dates and possible activity matches alone. Move suggestions look up to seven days ahead, only move later and leave a clear day either side of other sessions and key dates. The athlete decides whether to move a workout. No provider or permission change is needed for local scheduling.

S32 introduced schema 12 for recurring days off. S38 builds on it with schema 13.

## Month calendar

Plan opens in Month view unless a week preference was saved. Choose a day to see its agenda and start a workout plan. The month heading opens a date field. The selected year loads with surrounding months so older history and upcoming training blocks do not appear empty outside a fixed window. Today and review links include the session date. The [planner contract](./decisions/S5-planner-journal.md) covers keyboard navigation, counts and links.

## Training data review

The [training baseline review](./decisions/training-baseline.md) documents journal eligibility, missing data and the bounded Coach summary. Keep exercise read permission limited to sessions.

## S16–S28 draft stack

S16–S28 are part of the frozen stack. S19 remains deferred pending a separate decision on Android inference.

- S16 adds a rehearsal of backup validation in an isolated workspace. Signed upgrades, physical performance, TalkBack and real training-cycle acceptance still require the owner and device.
- S17 adds seven days of context to Today with session links, effort prompts and unlinked plan review. No automatic plan mutations.

- S18 adds explicit [Health Connect](https://developer.android.com/health-and-fitness/health-connect/get-started) review on Android 14+. Read the latest 100 exercise records within 28 days and show supported runs and walks. Compare the source package, start, elapsed time and same-day calendar entries before saving a manual summary. FIT remains the detailed source. To validate Zepp, record a known run and walk, verify origin, offset, duplicates and revocation, then repeat after synchronizing the watch. Store declaration, actual Zepp write support and device data remain unverified.

- S20–S22 add 13-week sport-specific baselines, a buffered rescheduling proposal with undo, lap pacing and possible interval recognition, and ascent-matched evidence. RPE load describes recorded training. Fitness, fatigue and race readiness cannot be inferred from it alone. Compare decisions with a real training cycle before accepting these heuristics.

- S23–S24 add local route suggestions by length, adjustable segments, sampled elevation when available, and forward, reversed or out-and-back [GPX tracks](https://www.topografix.com/GPX/1/1/) from existing paths. Exports contain real coordinates and omit timestamps. Review the course before use. The yearly recap adds an interactive timeline of active months.

- S25 adds bilateral opt-in and per-workout conflict review to the encrypted nearby protocol. Version 2 requires both peers to update. Full workspace recovery uses an encrypted backup. General merging of plans, manual entries and deletions is outside this exchange.

- S26 adds foreground step guidance, optional local tones, manual distance laps and [FIT workout](https://developer.garmin.com/fit/file-types/workout) export. Hidden views pause the clock. Leaving the plan ends the rehearsal. Verify device-specific step limits, tones and watch import on the target hardware. GPS capture, background service and watch control remain separate work.

- S27–S28 add desktop keyboard navigation, side-by-side analysis, all-year totals with evidence links and rolling 4–24 week comparisons. Four- and eight-week scenarios prefill the editable training block starting tomorrow. Keep activity history local. There is no new provider access.
- On a Mac, check the iOS simulator build, protected credential store, document import/export, safe areas, keyboard and foreground timer. Folder watching stays hidden on iOS until a persistent scoped picker exists. Linux and the Android emulator cannot establish iOS or watch support.

### S16–S28 validation on 2026-12-12

The product stack through #56 passed `mise run verify` with 240 frontend, 58 tooling, two fixture and 260 Rust tests. Both prepared Galicia pack tests and the optional synthetic 1,000-session benchmark also passed. Host contention makes those timings unsuitable as release thresholds.

- Chromium with synthetic Tauri responses exercised Today, history, scenario handoff, foreground timer controls and desktop navigation in English, Spanish and Galician at 320 and 1440 pixels. No external requests were observed. A Spanish month-grid failure led to regional calendar locale tags and direct Schedule-X tests.
- A disposable x86_64 Pixel 9/API 36 ran the debug APK. After an Android System UI timeout, a temporary retry handled the system dialog and extended state waits. The FIT import, offline flyover, restart, planner and progress checks passed. The archive journey now centers actions above the fixed navigation, checks a plain backup in place, clears the synthetic library and restores the 6 km run.
- A temporary test-only Android writer inserted a 22 min 30 s walk into Health Connect. After granting exercise read access, CorrePlatano displayed the source and duration, saved one manual entry and suppressed a second save on refresh. Zepp and physical-device behavior remain open.
- Nearby review was exercised over loopback. FIT workouts were decoded with the Rust parser. Physical pairing, watch compatibility, signing, iOS and owner training history still require independent acceptance. S19 was skipped.

## Completed milestones

These summaries replace completed implementation checklists. Linked records retain the contracts, device findings, corrections and verification available for each phase.

| Slice      | Delivered                                                                                                                                        | Decision and acceptance records                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Foundation | FIT-first scope, Tauri/React scaffold, pinned mise/pnpm/Cargo workflow, Dagger CI and Android tooling.                                           | [S1 FIT contract](./decisions/S1-fit-library.md).                                                                                                                |
| S0         | Native file ingress, durable capture, chart touch, local map reads, secure storage and bounded provider stream/tool/cancel probes.               | [Targets](./decisions/S0-targets.md), [evidence](./evidence/S0-native-probes.md).                                                                                |
| S1         | Durable FIT library, atomic multi-session imports, duplicate review, notes/RPE, typed routed UI and initial snapshot/restore.                    | [Decisions](./decisions/S1-fit-library.md), dated acceptance below.                                                                                              |
| S2         | Versioned Rust metrics, effective profiles, provenance, eligibility rules and rebuildable daily history.                                         | [Decisions](./decisions/S2-deterministic-intelligence.md), [evidence](./evidence/S2-deterministic-intelligence.md).                                              |
| S3         | Activity analysis, independent metric charts, non-GPS detail, touch scrubbing, laps and selected segments.                                       | [Decisions](./decisions/S3-polished-activity-analysis.md), [evidence](./evidence/S3-polished-activity-analysis.md). Phone performance budgets remain open below. |
| S4         | Effective-dated goals, achievements, comparisons, route groups, shoes and reversible activity removal.                                           | [Decisions](./decisions/S4-tracking-motivation.md), [evidence](./evidence/S4-tracking-motivation.md).                                                            |
| S5         | Calendar, manual journal, templates, planned/actual links, Replace with FIT, atomic batches and conflict-safe undo.                              | [Decisions](./decisions/S5-planner-journal.md), [evidence](./evidence/S5-planner-journal.md).                                                                    |
| S6         | Bundled Galicia basemap/CNIG terrain, validated override, honest route projection, chart-linked recorded replay and cinematic controls.          | [Decisions](./decisions/S6-real-offline-maps.md), [evidence](./evidence/S6-real-offline-maps.md), including owner close-out.                                     |
| S7         | OpenCode Go coach, consent-filtered local history, bounded evidence tools, streaming and reviewed planner proposals with atomic acceptance/undo. | [Contract](./decisions/S7-grounded-byok-coach.md), [evidence](./evidence/S7-grounded-byok-coach.md). Accepted with the exceptions below.                         |

### S1 acceptance

`mise run verify` and `mise run test:android:avd` passed on 2026-09-14 and again on 2026-09-15 after routed navigation. The Pixel journey covered import, summary/source/laps, Android Back, restart and exact reimport. `mise run deploy:android` built, installed and cold-launched the secret-free app on the Moto G85 5G/Android 15 on 2026-09-15. Maestro remains Pixel AVD-scoped.

## Evidence gaps and accepted exceptions

Historical checks included an owner-private Zepp export and synthetic edge cases. Public tests use synthetic fixtures, including `src-tauri/tests/fixtures/synthetic-activity.fit`. Real files are optional private imports, not public fixtures. Missing real cases limit support claims, not unrelated implementation.

- [ ] Collect a real walking FIT and a FIT with actual mid-session pauses.
- [ ] Collect indoor/no-GPS, no-HR, long-activity and other/unknown-sport real cases.
- [ ] Obtain a second-exporter FIT before advertising support for that exporter.
- [x] Add an irregular-timestamp FIT with a developer record field. Verify the developer index and value, standard channels, sample count and original bytes. Coverage is synthetic.
- [ ] Verify that private originals do not enter runtime bundles or unrelated bug reports.
- [ ] Exercise upstream unavailable-model/tool, timeout and rate-limit responses when deterministic controls are available. Existing local error tests do not prove every live-provider path.
- [ ] Meet or calibrate the activity-summary and two-hour-chart phone budgets from the [plan](./MVP-plan.md#performance-targets).

**S7 acceptance exceptions:** the owner accepted the physical-device pass on 2026-09-19. The full live-provider failure-path matrix and the Pixel live-chat journey extension through citations, proposal review/acceptance, restart and undo were waived rather than run. Keep these as unrun in the [S7 evidence](./evidence/S7-grounded-byok-coach.md#physical-device-evidence-and-owner-acceptance); they are not completed automation.

## S8 — Integrated personal release

**IN PROGRESS.** Maps to CP-16. The target is the Moto G85 5G/Android 15 with a representative owner history of approximately 40 activities of 20–60 minutes. Pixel 9/API 36 is the Maestro target. Personal HR settings require explicit owner input; missing parameters leave dependent metrics unavailable.

The mobile UX work in the [draft stack starting at #31](https://github.com/frangonf/corre-platano/pull/31) supports this gate. Recheck first import, the next planned session, duplicate review, comparison, activity navigation, week editing, coach consent and recovery during the owner exercise.

- [x] Export readable activities, metrics, plans and conversations plus original FIT files. See [export and restore](../docs/how-to/export-and-restore.md).
- [x] Back up the authoritative SQLite library and original FITs in one versioned, checksummed snapshot. Platform credentials stay outside the archive.
- [x] Include map inventory in the manifest and document reinstallation of separate packs.
- [x] Exercise clean workspace restore, invalid archives, interrupted replacement and recovery, existing readers, migration and preservation after failure in Rust.
- [x] Save both archives through the Pixel document picker, verify their contents and recover a synthetic workout after clearing app data.
- [ ] Verify Android document-provider failures and power interruption with a disposable test library.
- [x] Build an ARM64 release, inspect the packaged manifest and assets, sign with a disposable key and verify the APK. See [signing and recovery](../docs/how-to/sign-android.md).
- [ ] Verify signed Android installation, upgrade, rollback/recovery expectations and signing-key recovery.
- [x] Generate a synthetic device workload and measure Rust import and query performance on the development host.
- [ ] Measure representative import, list, summary, chart, database growth, map and coach memory/latency on the target phone.
- [ ] Complete accessibility, privacy/logging, large-text, contrast, Android Back and offline checks. Preserve connectivity during ADB testing and use local-request/network audits.
- [ ] Run the [personal acceptance script](./MVP-plan.md#personal-acceptance-script) during a real planning/training cycle.
- [ ] Resolve every correctness/data-loss blocker found by that exercise.

**Exit gate:** import → analyze → track → map → plan → coach → accept/undo → export/restore works as one signed personal Android release.

## Cross-cutting release checks

Audit these throughout development and at the release gate:

- [ ] Rust owns deterministic metrics and authoritative planner mutations; React consumes typed commands/events.
- [ ] Schema changes have migrations and upgrade/restore coverage; originals and user-created data remain authoritative and caches rebuildable.
- [ ] Dataset/calendar revisions and idempotency protect stale/retried mutations.
- [ ] Unknown, missing, ineligible, estimated and source-recorded values remain distinguishable; other/unknown sports import permissively without contaminating running/walking totals.
- [ ] Keys, private routes and athlete payloads do not enter bundles/logs/backups unexpectedly; no remote fonts, telemetry or hidden uploads.
- [ ] Android E2E stays small and journey-focused; domain coverage remains in Rust/React tests.
- [ ] Performance changes follow measurements before adding compression, another database, hosted services or generic frameworks.

## Post-MVP draft work

S9–S15 are included in the draft stack. The signed release and owner acceptance gates remain open.

| Slice | Scope                                                                     |
| ----- | ------------------------------------------------------------------------- |
| S9    | Weekly reviews, post-workout context and links to plan and Coach          |
| S10   | Import discovery, GPX/TCX and hardware feasibility                        |
| S11   | Baselines, comparisons, consistency and intervals                         |
| S12   | Offline route atlas, repeat discovery and segment comparison              |
| S13   | Training blocks, race dates, reviewable adaptations and coaching memory   |
| S14   | Recaps, milestones, stories, sharing and languages                        |
| S15   | Encrypted recovery, workout sync, local llama.cpp and optional OpenRouter |

### Draft validation still needed

- S9–S12 need real exporter samples, Android folder permission and revocation tests, and field checks of comparable workouts and repeated routes. The S18 Health Connect session reader still needs physical validation. Direct watch pairing remains research.
- S13–S14 need a real race plan review, owner review of saved planning preferences, and speaker review of Spanish and Galician. The Pixel test verified the annual recap and a distance-only PNG. The Galician draft used offline translation assistance.
- S15 keeps OpenCode Go for grounded coaching. Standalone questions use llama.cpp locally or OpenRouter by explicit choice. The Pixel test verified encrypted recovery and the desktop test exercised a real llama.cpp server. Independent review of recovery and sync, two-device tests and checks with the owner's chosen models remain open. [Recovery and sync](../docs/how-to/export-and-restore.md) and [model setup](../docs/how-to/configure-opencode-go-coach.md#ask-a-different-model) describe the supported scope.

## Outside the original MVP

Some of these capabilities now have limited drafts, including timed track import, Health Connect exercise review, nearby exchange and FIT workout export. The list preserves the original scope boundary. See the draft sections above for implemented limits.

- Hardware integration and wireless sync: [research candidates and feasibility gates](./decisions/post-mvp-hardware-integration.md).
- Health Connect/HealthKit and TCX/GPX/other runtime formats.
- OpenRouter and other providers beyond the production OpenCode Go contract.
- Public app-store launch, multi-user accounts, hosted backend and sync service.
- Global map distribution, downloads/catalogs, route creation/navigation and automatic route clustering.
- Watch workout export, unrestricted nested workouts and autonomous unreviewed coach edits.
