# CorrePlatano product implementation tracker

Updated: 2026-10-18

This file owns current delivery status and open work. The [PRD](./CorrePlatano.md) owns product requirements; the [plan](./MVP-plan.md) preserves delivery history, CP identifiers and release acceptance; the [risk review](./MVP-review.md) records correctness concerns. Detailed contracts and executed checks live in phase decision and evidence records.

## How to maintain this tracker

- Keep one broad product slice **IN PROGRESS**. Deliver each S0–S8 phase through one PR unless that rule is explicitly revised.
- Reference applicable CP identifiers from the plan. Before merging, record decisions, verification, blockers and any accepted exceptions.
- Check an item only when its acceptance evidence exists. Owner acceptance and waived tests must be identified separately from passing tests.
- Follow [AGENTS.md](../AGENTS.md) for architecture and verification commands. Run `mise run verify` for product PRs and the Pixel-scoped Android journey for relevant native/WebView changes; physical-phone checks use their separate deployment process.
- Keep post-MVP work deferred unless the PRD is deliberately revised.

## Current snapshot

- **IN PROGRESS:** S8 — Integrated personal release (CP-16).
- S0–S7 are closed. S7 was implemented and accepted by the owner on 2026-09-19 with validation exceptions; it is not evidence that every planned test passed.
- **Next gate:** integrated export/restore, signed install/upgrade/recovery, representative performance, accessibility/privacy and the complete personal-use exercise.
- Existing snapshot/restore code and tests are implementation evidence; the integrated S8 release gate remains open.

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
- [ ] Expand irregular-timestamp and developer-field fixture coverage before making broader claims; preserve provenance and original bytes.
- [ ] Verify that private originals do not enter runtime bundles or unrelated bug reports.
- [ ] Exercise upstream unavailable-model/tool, timeout and rate-limit responses when deterministic controls are available. Existing local error tests do not prove every live-provider path.
- [ ] Meet or calibrate the activity-summary and two-hour-chart phone budgets from the [plan](./MVP-plan.md#performance-targets).

**S7 acceptance exceptions:** the owner accepted the physical-device pass on 2026-09-19. The full live-provider failure-path matrix and the Pixel live-chat journey extension through citations, proposal review/acceptance, restart and undo were waived rather than run. Keep these as unrun in the [S7 evidence](./evidence/S7-grounded-byok-coach.md#physical-device-evidence-and-owner-acceptance); they are not completed automation.

## S8 — Integrated personal release

**IN PROGRESS.** Maps to CP-16. The target is the Moto G85 5G/Android 15 with a representative owner history of approximately 40 activities of 20–60 minutes. Pixel 9/API 36 is the Maestro target. Personal HR settings require explicit owner input; missing parameters leave dependent metrics unavailable.

- [ ] Export readable activities, metrics, plans and conversations plus original FIT files.
- [ ] Back up every authoritative entity in one coherent, versioned, checksummed snapshot; exclude credentials.
- [ ] Handle map packs through a manifest and an explicit optional/separate workflow.
- [ ] Verify clean-install restore, corruption rejection, interrupted restore, migrations and preservation of the old library after failed restore. Process-interruption states are covered by tests; power-loss durability and reads already in progress during replacement remain unverified.
- [ ] Verify signed Android installation, upgrade, rollback/recovery expectations and signing-key recovery.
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

## Explicitly deferred until after the MVP

- Hardware integration and wireless sync: [research candidates and feasibility gates](./decisions/post-mvp-hardware-integration.md).
- Health Connect/HealthKit and TCX/GPX/other runtime formats.
- OpenRouter and other providers beyond the production OpenCode Go contract.
- Public app-store launch, multi-user accounts, hosted backend and sync service.
- Global map distribution, downloads/catalogs, route creation/navigation and automatic route clustering.
- Watch workout export, unrestricted nested workouts and autonomous unreviewed coach edits.
