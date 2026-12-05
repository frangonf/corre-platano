# CorrePlatano — MVP delivery history and release acceptance

Updated: 2026-10-18

This plan preserves the delivery sequence, original effort estimates, CP-01–CP-16 traceability and the personal release exercise. The [PRD](./CorrePlatano.md) owns requirements, phase decision records own technical contracts, the [review](./MVP-review.md) owns risks, and the [tracker](./TODO.md#current-snapshot) owns current status. S0–S7 are closed; S8 remains open. S7 acceptance includes explicit unrun checks.

## Delivery sequence

The durations below are provisional engineering person-days for someone comfortable with the stack, not calendar commitments. They include focused verification; exclude learning time, external approval delays and later health/format work. One person will implement largely sequentially; independent chart, planner and map work can overlap once data contracts are stable.

| Slice                                       | Deliverable                                                                                                                                                                          | Proposed effort | Exit gate                                                                                                                                              |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S0 — Contracts and risky integration probes | Adopt scope/defaults; expand FIT fixtures; prove minimal Android file access, chart touch, map-pack reads, native secure credentials and Rig stream/tool/cancel through OpenCode Go. | 2–4 days        | Risks have short findings and concrete implementation paths. Existing source inspection informs the design.                                            |
| S1 — Durable FIT library                    | Rust FIT parser, normalization, original retention, exact/semantic duplicate handling, async batch import, activity list, notes/RPE and minimal snapshot/restore.                    | 5–8 days        | Fixture values/laps match; null fields and other sports work; restart/cancel/disk-full cases preserve a consistent library.                            |
| S2 — Deterministic intelligence             | Profile/zone settings, HR reserve/TRIMP, separate RPE load, daily trends, EF/decoupling, eligibility-aware effort/distance/elevation calculations and provenance.                    | 8–13 days       | Golden analytical fixtures pass, reverse import order yields identical history, incomplete data stays explicit and no mixed load units enter a series. |
| S3 — Polished activity analysis             | Mobile activity detail, chart overlays/scrubbing/zoom/segment selection, laps and understandable metric explanations.                                                                | 7–12 days       | Owner can inspect the real run comfortably on-device; all numbers agree with the Rust results and gap/null states are usable.                          |
| S4 — Tracking and motivation                | Goals, weekly/monthly/annual progress, recorded/eligible effort achievements, saved activity/route comparisons and shoe mileage.                                                     | 4–7 days        | Running/walking goals stay separate from other sports; edits/deletes reflow totals; achievements expose their definitions.                             |
| S5 — Planner                                | Calendar, create/move/copy/templates, one-level interval steps, status, manual journal, actual linking and transparent target comparisons.                                           | 6–10 days       | Owner can plan/revise a week without AI, link split recordings and undo edits without changing imported data.                                          |
| S6 — Real offline maps                      | Pack add/remove/coverage, bundled assets, route rendering/coloring, lap/segment selection and chart-marker synchronization.                                                          | 5–9 days        | Real geographic labels/context render locally on the target phone, verified by request/network audits; gaps and outside-pack coverage are clear.       |
| S7 — Provider-neutral coach                 | Rig with OpenCode Go BYOK, canonical local chat/context, history tools, source links, usage/error handling and reviewed/undoable planner proposals.                                  | 8–14 days       | OpenCode Go answers from local evidence and produces valid reviewed plans. Neutral history survives restart and later provider expansion.              |
| S8 — Integrated personal release            | Full export/restore and migration coverage, privacy checks, performance/accessibility, signed install/upgrade, owner end-to-end exercise.                                            | 5–8 days        | All PRD pillars work together and data survives clean restore/upgrade; no unresolved correctness/data-loss blocker.                                    |

The original planning envelope was roughly **50–85 person-days**, or about **60–102 with 20% contingency**. These estimates describe initial scope sizing, not measured effort or a forecast for the remaining work. Use the tracker and acceptance evidence to plan S8; no commercial launch deadline is assumed.

## CP work-item index

These stable identifiers link the original work breakdown to its contracts. Dependencies describe delivery order, not current blockers. The linked requirements and phase contracts retain detailed behavior and acceptance rules.

| ID    | Dependencies               | Scope and contract                                                                                                                                                        |
| ----- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CP-01 | —                          | Owner/device inputs, source contract, regions and provider: [S0 targets](./decisions/S0-targets.md).                                                                      |
| CP-02 | Baseline                   | Synthetic FIT coverage and privately imported real-data limitations: [S1](./decisions/S1-fit-library.md) and [tracker](./TODO.md#evidence-gaps-and-accepted-exceptions).  |
| CP-03 | CP-01                      | Native shell, file picker/share and durable capture: [S0](./decisions/S0-targets.md), [S1](./decisions/S1-fit-library.md).                                                |
| CP-04 | CP-03, baseline            | Atomic multi-session imports, original retention, restart/cancellation, source choice and duplicates: [S1](./decisions/S1-fit-library.md).                                |
| CP-05 | CP-04                      | Effective profiles, units, zones, cadence and vendor provenance: [S2](./decisions/S2-deterministic-intelligence.md).                                                      |
| CP-06 | CP-05                      | Interval-weighted TRIMP, separate RPE and reproducible daily history: [S2](./decisions/S2-deterministic-intelligence.md).                                                 |
| CP-07 | CP-05                      | Eligible segment/effort/distance/grade/GAP calculations, independently checked on eligible and ineligible references: [S2](./decisions/S2-deterministic-intelligence.md). |
| CP-08 | CP-04–07                   | Mobile charts, laps, segments and explanations: [S3](./decisions/S3-polished-activity-analysis.md).                                                                       |
| CP-09 | CP-04, CP-07               | Goals, achievements, saved comparisons, route groups and gear: [S4](./decisions/S4-tracking-motivation.md).                                                               |
| CP-10 | CP-04                      | Calendar, journal, templates, actual links, Replace with FIT and undo: [S5](./decisions/S5-planner-journal.md).                                                           |
| CP-11 | CP-03                      | Bounded local map reads, pack lifecycle, sources/rights and complete style assets: [S6](./decisions/S6-real-offline-maps.md).                                             |
| CP-12 | CP-08, CP-11               | Offline routes, honest gaps, chart/lap synchronization and replay: [S6](./decisions/S6-real-offline-maps.md).                                                             |
| CP-13 | CP-03                      | Native provider/credentials, normalized streaming, bounded tools and cancellation: [S7](./decisions/S7-grounded-byok-coach.md).                                           |
| CP-14 | CP-06, CP-07, CP-10, CP-13 | Local history/evidence tools, consent-filtered replay and provider-neutral storage: [S7](./decisions/S7-grounded-byok-coach.md).                                          |
| CP-15 | CP-14                      | Previewed proposals, explicit acceptance, stale/retry protection and conflict-safe undo: [S7](./decisions/S7-grounded-byok-coach.md).                                     |
| CP-16 | CP-09, CP-10, CP-12, CP-15 | Complete backup/restore, migrations, privacy, signed upgrade and personal acceptance: [S8 checklist](./TODO.md#s8--integrated-personal-release).                          |

## Personal acceptance script

The owner should be able to complete this on the target Android phone:

1. Import a privately selected FIT and representative history, reimport duplicates, inspect original/source totals and available laps, add notes and configure profile/HR zones.
2. Explain a metric from its method/coverage panel; compare periods and inspect a selected steady segment. A missing or unreliable metric explains why. Planned sessions do not alter recorded load.
3. Inspect a pace/HR/elevation chart with touch, select a lap/segment and follow it on a real regional offline map. Verify local-only map requests with a request/network audit while preserving device connectivity; never toggle airplane mode during ADB testing.
4. Set running/walking goals, review progress and an eligible achievement, compare saved activities, and assign a shoe. Import another sport without contaminating those totals.
5. Plan a week with an easy session and repeated intervals, copy/move a session, log a manual activity, link actual FITs and inspect target differences. Replace a manual activity with its FIT: notes/RPE, shoe and plan links survive, and volume/load/mileage count it once. Failed replacement preserves the manual entry; retry creates no duplicate.
6. With Rig and the default OpenCode Go provider, use the owner's separate key to ask about the last run and compare two imported periods. Open the cited activities and confirm values/limitations. Request a week adjusted to availability, inspect the proposed calendar diff, accept and undo it.
7. Restart and reconstruct the conversation from local neutral history. An invalid key, timeout, cancellation or unsupported tool capability leaves data/plans intact and gives an actionable error. Verify the OpenCode Go destination and absence of automatic fallback; post-MVP provider changes must preserve the same evidence and plans.
8. Export originals and readable data; create a full backup; restore to a clean test installation. Verify plans, links, profiles, goals, gear, notes and chat survive, keys do not, and map packs can be restored separately/re-added.

Use the app during the owner's actual planning/training cycle to identify UX friction and fix it. A public beta, external retention percentage or customer interview count is not required to define personal success.

## Quality gates

The phase contracts define detailed regression cases. This release matrix is a reminder of the independent behaviors to verify, not a record of tests already run.

| Area             | Release checks                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| FIT              | Golden hashes/counts, CRC/corruption, null/unknown fields, timing/pauses, multi-session atomicity, other sports and exact/semantic duplicates.                           |
| Math/history     | Independent reference signals, 1/5-second sampling, boundary crossings, unresolved timer events, no terminal bonus, reverse imports/edits, seeds and incomplete history. |
| Derived distance | Session/lap residuals and gaps; working eligible results and explicit ineligible results without rescaling source totals.                                                |
| UI/maps          | Physical-phone gestures/Back, large text/contrast, synchronized selection, local style/labels, outside-coverage and missing-position fallback.                           |
| Planner          | Local dates, templates, actual links, replacement integrity, atomic changes, stale revisions and undo that preserves later edits or reports conflicts.                   |
| Coach            | Deterministic citations, older-history retrieval, consent revocation on replay, untrusted notes, argument validation, bounded execution and consistent terminal errors.  |
| Ownership        | Coherent snapshots, original hashes, all authoritative records, keys excluded, failed-restore preservation, migrations and signed upgrade.                               |

CI runs the formatting, lint, typecheck, tests and desktop/frontend builds in [AGENTS.md](../AGENTS.md). Android build/device checks are separate. Keep the [S7 evidence exceptions](./evidence/S7-grounded-byok-coach.md#physical-device-evidence-and-owner-acceptance) visible; this matrix does not turn waived checks into passed tests.

## Performance targets

Phone budget targets retained for S8 measurement: activity list from 1,000 workouts within 1 s at p95 after startup; summary within 500 ms; initial chart within 1 s for a two-hour activity; import a locally available one-hour FIT within 5 s at p95, with progress/cancel for larger jobs. Measure 12-hour traces, database growth, regional pack sizes and total process memory, including map/coach views. Record device, build and dataset; these are targets, not measurements already achieved. Network/model latency is measured separately from local UI response.

Benchmark before adding compression, another database or background services. Current work and release blockers belong in the tracker.
