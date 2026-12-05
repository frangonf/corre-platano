# CorrePlatano — MVP correctness risks and release checks

Updated: 2026-10-18

This review preserves the risks that shaped the FIT-first personal MVP. It is not a list of unresolved defects or a second product specification. The [PRD](./CorrePlatano.md) owns requirements, the [plan](./MVP-plan.md) owns release acceptance, and the [tracker](./TODO.md#current-snapshot) owns current status. Phase contracts and evidence establish what was implemented and checked.

## Risk register

Risk identifiers are retained for traceability. Each guard links to its technical owner; release confidence depends on evidence, not the presence of this table.

| ID  | Priority | Risk and required guard                                                                                                                                                                            | Contract/evidence owner                                                                                                               |
| --- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| F01 | High     | Reconstructed distance can look exact despite gaps/residuals. Preserve source totals/laps, gap masks and per-lap residuals; gate records/grade/GAP without globally scaling the stream.            | [S2](./decisions/S2-deterministic-intelligence.md), [evidence](./evidence/S2-deterministic-intelligence.md).                          |
| F02 | High     | Sample counts and unknown pause timing bias HR/load. Use half-open, duration-weighted intervals and resolved timer coverage; unresolved timing leaves affected metrics unavailable.                | [S2](./decisions/S2-deterministic-intelligence.md).                                                                                   |
| F03 | High     | Stale load history or mixed units mislead. Rebuild after historical changes, keep TRIMP/RPE/vendor scales separate, and label seeds, partial days and unknown rest.                                | [S2](./decisions/S2-deterministic-intelligence.md), [evidence](./evidence/S2-deterministic-intelligence.md).                          |
| F04 | High     | Provider-owned history creates lock-in. Keep canonical records/tools local, reconstruct permitted context, isolate credentials and disable silent fallback.                                        | [S7](./decisions/S7-grounded-byok-coach.md).                                                                                          |
| F05 | High     | Retries, stale proposals or undo corrupt planning. Require preview/acceptance, atomic revision-checked apply, idempotency and version-checked inverse undo.                                        | [S5](./decisions/S5-planner-journal.md), [S7](./decisions/S7-grounded-byok-coach.md).                                                 |
| F06 | High     | A tile archive alone does not make an offline map. Bundle complete style dependencies, validate bounded native reads, and expose coverage/storage/attribution.                                     | [S6](./decisions/S6-real-offline-maps.md), [evidence](./evidence/S6-real-offline-maps.md).                                            |
| F07 | High     | Historical context or redirects bypass privacy. Apply current consent to fresh/replayed/derived context, omit unclassified lineage, and keep keys out of chat/backups/logs and other destinations. | [S7](./decisions/S7-grounded-byok-coach.md#consent-and-outbound-data-policy).                                                         |
| F08 | Medium   | Vendor cadence, zones, load or Training Effect get mislabeled. Preserve source provenance, verify units per sport, and keep vendor estimates separate from local models.                           | [S1](./decisions/S1-fit-library.md), [S2](./decisions/S2-deterministic-intelligence.md).                                              |
| F09 | Medium   | Desktop charts conceal mobile gesture/accessibility defects. Verify phone scrubbing, zoom, scrolling, selection, units, nulls and non-color feedback.                                              | [S3](./decisions/S3-polished-activity-analysis.md), [S8](./TODO.md#s8--integrated-personal-release).                                  |
| F10 | High     | A database-only backup omits authoritative data. Preserve originals, links, profiles, plans, gear and conversations; exclude keys and verify clean/failed restore.                                 | [PRD ownership](./CorrePlatano.md#9-architecture-and-ownership), [S8](./TODO.md#s8--integrated-personal-release).                     |
| F11 | Medium   | Other FIT sports receive running rules or contaminate totals. Preserve classification and gate sport-specific units, metrics and progress.                                                         | [S1](./decisions/S1-fit-library.md), [S2](./decisions/S2-deterministic-intelligence.md), [S4](./decisions/S4-tracking-motivation.md). |
| F12 | Medium   | Broad scope grows into unnecessary infrastructure. Keep one app/store/runtime and bounded map/provider interfaces; generalize after measured owner friction.                                       | [PRD architecture](./CorrePlatano.md#9-architecture-and-ownership).                                                                   |
| F13 | High     | Multi-session input loses or duplicates sessions. Use session identity and explicit record/lap ownership, shared-original retention and one transaction per file; reject ambiguous ownership.      | [S1](./decisions/S1-fit-library.md).                                                                                                  |
| F14 | Medium   | Manual entries plus later FITs double-count or lose edits. Explicit Replace with FIT preserves identity/notes/links, replaces measurements and recomputes atomically.                              | [S5](./decisions/S5-planner-journal.md).                                                                                              |

## Source observations that shaped the design

A privately inspected real export helped shape these safeguards. Historical observations are not independent validation across exporters; public tests and remaining gaps are described in the [S2 evidence](./evidence/S2-deterministic-intelligence.md) and [tracker](./TODO.md#evidence-gaps-and-accepted-exceptions).

- Speed and GPS integrations can disagree with source distance. Preserve methods, gaps and residuals; neither diagnostic proves ground truth.
- Sample counts are not durations. Avoid terminal-sample bonuses or extrapolated missing load.
- Distance/timer pace can differ from inverse exported average speed; vendor zone boundaries may be absent. Preserve source fields and do not reinterpret vendor bins as configured zones.
- Interpret cadence by source and sport, and withhold recovery calculations when post-stop HR is unavailable.

Deterministic calculation does not establish physiological validity. TRIMP, RPE load, CTL/ATL and drift are labeled models rather than diagnosis or proprietary Training Effect replacements. Supporting references: [session-RPE](https://pubmed.ncbi.nlm.nih.gov/11708692/), [CTL](https://help.trainingpeaks.com/hc/en-us/articles/204071884-Fitness-CTL), [Training Effect](https://www.firstbeat.com/en/science-and-physiology/epoc-and-training-effect/), [ACWR analysis](https://pubmed.ncbi.nlm.nih.gov/33332011/).

## Release confidence and remaining checks

S0–S7 have acceptance records in the [milestone index](./TODO.md#completed-milestones). S7 closed on owner acceptance; the full live-provider failure matrix and Pixel live-chat journey extension remain explicitly unrun in its [evidence](./evidence/S7-grounded-byok-coach.md#physical-device-evidence-and-owner-acceptance). Its regression contract remains in force.

S8 still requires the [personal acceptance exercise](./MVP-plan.md#personal-acceptance-script), signed install/upgrade/recovery, readable exports, integrated restore/migrations, phone performance and accessibility/privacy. Additional real FIT coverage remains limited to cases actually collected. Future ADB checks preserve device connectivity and use request/network audits per [AGENTS.md](../AGENTS.md#boundaries).

Current raster assets are in [public/brand](../public/brand/) and [icon-manifest.json](../icon-manifest.json); the exploratory catalog is retired. Platform masks/splash/readability require device checks. The [FIT Dashboard reference](https://github.com/arpanghosh8453/fit-dashboard) is inspiration; its [AGPL license](https://github.com/arpanghosh8453/fit-dashboard/blob/main/LICENSE) requires deliberate review before copying implementation into this MIT project.
