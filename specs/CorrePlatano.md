---
created: 2026-09-12
modified: 2026-10-18
id: correplatano
aliases:
  - CorrePlatano
  - CorrePlatano PRD
tags:
  - running
  - walking
  - sports-science
  - tauri
  - rust
  - local-first
  - fit
  - byok
---

# CorrePlatano — personal MVP product requirements

Status: **owner-confirmed product scope**. This is the source of truth for MVP scope. [MVP-plan.md](./MVP-plan.md) defines delivery and acceptance; [MVP-review.md](./MVP-review.md) records correctness risks and release checks. Current delivery status belongs in the [implementation tracker](./TODO.md#current-snapshot); requirements below describe the completed MVP, including work still open in S8.

## 1. Product and owner

CorrePlatano is a personal, sovereign running/walking training app: import FIT files, understand deterministic sports analysis, explore polished charts and maps, track progress, plan training, and talk to an AI coach that can retrieve the imported history. The owner is the initial user. Success means meeting these personal needs; market discovery, monetization and a multi-user pilot are not MVP gates.

**All of these pillars belong in the completed MVP:**

1. FIT ingestion from Zepp and other FIT-producing devices/exporters.
2. Deterministic sports intelligence computed locally in Rust.
3. A polished Tauri mobile experience with useful interactive charts.
4. Motivation/tracking: goals, progress, comparisons, achievements and shoe usage.
5. A practical forward planner connected to completed training.
6. Real maps, chart synchronization and usable offline regional basemaps.
7. A bring-your-own-key (BYOK) coach with controlled access to imported data and the planner through OpenCode Go, with provider-neutral local history/tools.
8. Ownership: no ads, required CorrePlatano account, hosted application backend or provider-dependent athlete store; original files and user-created data remain exportable/restorable.

Deliver these pillars in slices, with focused implementations and explicit acceptance evidence for each.

Running and walking drive the UI, analysis and planning. Other or unknown sports in valid FIT files are welcome: retain source classification, expose available generic fields and keep their totals separate. Reject corrupt/unsupported content with a useful reason, never an activity solely because its sport is not Running/Walking. Running-specific pace, cadence, records and load interpretations need explicit applicability rules.

## 2. Scope and operating boundary

| Area         | MVP requirement                                                                                                                | Post-MVP or outside this release                                                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Formats      | **FIT only.** Parse Zepp and other exporters with graceful missing-field behavior.                                             | TCX, GPX and other-format ingestion.                                                                                                                                                        |
| Sources      | Local picker, batch FIT import, Android share/open handling.                                                                   | Health Connect, Apple HealthKit, wearable/cloud sync, direct watch pairing and custom USB/MTP ingestion.                                                                                    |
| Platforms    | Tauri v2; Android is the first mobile acceptance target. One desktop environment remains useful for development.               | Additional desktop distribution/support and iOS release scheduling. Health ingestion does not enter this release.                                                                           |
| Intelligence | Offline metrics, load trends, comparisons and quality explanations below.                                                      | Unsupported medical predictions or invented vendor-equivalent models. Further advanced models can follow the implemented core.                                                              |
| Maps         | MapLibre activity maps, one usable regional offline-map workflow and complete style assets.                                    | Turn-by-turn navigation, a routing engine, terrain classification and global map distribution infrastructure.                                                                               |
| Coach        | Rig in Rust; OpenCode Go BYOK with streaming, local-history tools, reviewed plan proposals and provider-neutral local history. | OpenRouter and other providers plus OAuth integrations. No CorrePlatano inference proxy, vendor-hosted athlete memory, autonomous unreviewed calendar edits or required on-phone inference. |
| Planner      | Week/month calendar, move/copy/templates, simple structured intervals, planned/actual links and goal review.                   | Watch workout export and unrestricted exercise-programming databases.                                                                                                                       |

### Local-first and external AI

Originals, activities, metrics, goals, plans, notes and chat history are authoritative on-device. Import, analysis, tracking, planning, prepared maps and export/restore must work without network or API keys. External inference deliberately sends approved context to the selected provider and may incur charges; it does not run on the phone.

The MVP supports the fixed OpenCode Go configuration. The owner controls the key and consent categories; notes start off and exact route coordinates are excluded. Aggregates and notes still contain personal information. Apply current consent to fresh retrieval and replayed messages/tool results, retain dependency lineage, and omit historical items whose allowed categories cannot be established. Keep the excluded local history readable.

No ads, third-party tracking, remote fonts or hidden uploads. External requests need a visible purpose and map attribution stays visible. Post-MVP providers/endpoints must pass the same contract, expose the destination and context transfer, and never silently receive another provider's key or fallback traffic. See the [S7 consent and context contract](./decisions/S7-grounded-byok-coach.md#consent-and-outbound-data-policy).

## 3. FIT coverage and ingestion

Public tests use synthetic cases, including `src-tauri/tests/fixtures/synthetic-activity.fit`. Real exports may be imported privately for optional validation, but their data and identifiers do not belong in the public repository. Historical observations and coverage limitations are recorded in the [S2 evidence](./evidence/S2-deterministic-intelligence.md) and [tracker](./TODO.md#evidence-gaps-and-accepted-exceptions).

Requirements:

- Preserve immutable FIT bytes, hash, source/device metadata and parser version. Cache/staging is never the sole durable copy.
- Decode sessions, laps, records and timer events; preserve missing/invalid fields and original sport/sub-sport. Unknown fields are tolerated; a developer-field declaration without measurements must not enable a metric.
- A multi-session FIT creates one activity per source session, identified by original hash plus stable session index/ordinal, with explicit lap/record ownership. Share the original file without creating an extra aggregate activity that double-counts it. Import all sessions in one file transaction or fail that file with an actionable reason; retries never retain a partial subset. Session-level semantic duplicate review still applies across different FITs. Ambiguous session boundaries fail explicitly rather than keeping only the first session. Retain the original while any linked activity needs it.
- Use `session.start_time`, not export creation time. Preserve UTC, available local offset and stable journal day. If offset is missing, expose the configured library-timezone assumption for correction.
- Distinguish elapsed, timer and moving time. Do not invent moving time or equate sample counts with elapsed seconds.
- Preserve recorded speed. Primary average pace is `timer_seconds / distance_km`; preserve source average speed separately because it can disagree with distance/time.
- Exact duplicate bytes are a no-op. Different FIT hashes can still represent one workout: suggest duplicates from session identity/time, sport and overlapping data, then let the owner link/replace or keep separate. Date/sport alone is insufficient.
- Retain alternative FIT originals when linked to one activity and select one normalized source. Reprocessing/source changes preserve notes, goals and plan links; no silent stream blending.
- Import off the UI thread with progress, cancellation, one bounded worker initially, per-file results and atomic commits. Test content-URI grants, process death, disk-full, truncated/corrupt files and documented input limits.
- Keep general FIT decoding separate from small documented exporter quirks. Verify advertised device/exporter coverage with fixtures rather than claiming all FIT producers are identical.

## 4. Deterministic sports intelligence

The local Rust intelligence engine is **core MVP**. UI and coach consume its outputs rather than computing competing numbers. Every metric carries name, unit, origin/source, method/version, input/profile versions, coverage, quality flags and unavailable reasons.

| Capability            | Core behavior                                                                                                                    | Contract                                                                                                                                  |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Activity summaries    | Distance/time/pace, source HR/elevation/calories, laps and available running form fields.                                        | Preserve recorded totals; distinguish calculated alternatives and incomplete final laps.                                                  |
| HR zones              | Configurable bpm boundaries, time/percent distribution and trends.                                                               | Explicit boundary inclusion and valid-time denominator; unknown duration is separate. Vendor bins without boundaries are source metadata. |
| HR reserve/TRIMP      | An explicitly named HR-reserve TRIMP estimate using actual valid intervals and user profile.                                     | Validate `HRmax > HRrest`; do not infer physiological HRmax from one run's maximum. Version coefficients and gap/pause policy.            |
| Session-RPE           | Optional duration × subjective CR-10 RPE for imported/manual sessions.                                                           | Separate units and daily series from HR-TRIMP/vendor load; missing RPE is unknown, not zero.                                              |
| Load history          | Daily CTL/ATL/TSB-style trends for one selected method, with chronological rebuilds.                                             | One scale per series; rest-day decay, initialization and partial-history labels. These are load models, not injury/illness detectors.     |
| Efficiency/drift      | Speed/HR efficiency, cardiac cost and decoupling for a selected steady segment.                                                  | Time weighting, common coverage, exact units and eligibility; unadjusted speed/HR is not GAP-based efficiency.                            |
| Progress/best efforts | Best recorded laps, duration-based speed/pace curves and a limited distance-best-effort set when eligible.                       | Sport/source distinctions, elapsed-time record semantics and distance/gap/outlier rules. Estimated records are not verified race results. |
| Elevation             | Elevation profile and source ascent/descent; grade/GAP and climb estimates where the derived distance/elevation contract passes. | No assumption of barometric origin; version smoothing/derivation and disclose uncertainty.                                                |
| Vendor intelligence   | Zepp/vendor Training Effect, load and cadence/step length when populated.                                                        | Source attribution, unit verification, no conversion to equivalent TRIMP or synthesized missing effect scores.                            |

### Metric method contract

The [S2 decision record](./decisions/S2-deterministic-intelligence.md) owns the versioned calculation and eligibility rules; the formulas below make the product interpretation explicit. These are engineering models, not scientific diagnostic cutoffs. Record changes as a metric-version change.

Use adjacent original samples over half-open `[t_i, t_(i+1))` intervals, intersected with timer-running periods. Default: valid endpoints and `0 < dt <= 5 s`, no bridging explicit null samples, timer pauses or larger gaps. Use linear interpolation within accepted intervals for HR-zone boundary crossings. Integrate the chosen TRIMP weighting function with trapezoidal endpoint values. No terminal-sample bonus second, and no extrapolation to fill missing coverage.

Validate timer events against session bounds and reported timer duration. The active-time denominator is the resolved running-interval duration. If events are absent/unusable, infer one continuous interval only when valid session start/end, elapsed duration and timer duration agree within a documented one-second rounding tolerance; flag this as an assumed unpaused timeline. If pauses cannot be located, durations disagree beyond tolerance or timer duration is missing, keep source summaries and elapsed-time charts but mark metrics requiring active-time coverage unavailable. Do not distribute an unknown pause, scale elapsed time into timer time or silently treat GPS/sensor gaps as pauses. Preserve the reported timer total separately even when it disagrees with resolved events.

```text
r_i = (HR_i - HRrest) / (HRmax - HRrest)
f(r) = r * a * exp(b * r)
TRIMP = sum(accepted_dt_seconds / 60 * (f(r_i) + f(r_(i+1))) / 2)
```

The named model uses coefficients `a=0.64`, `b=1.92`. Name it as that uncalibrated model variant, not a universally validated physiological measurement. Profile-incompatible HR values require correction/explicit handling before session-load interpretation; never silently clamp away the problem. Require effective-dated resting/max HR. Interpretation gate: at least 95% eligible active-time coverage; below that, keep the observed subtotal but mark the session estimate insufficient for full-session comparison. Selected HR-TRIMP history remains visibly partial whenever known sessions are ineligible.

For session-RPE use a clearly named session duration: FIT timer minutes when available, otherwise the explicitly identified source/manual duration. RPE load never substitutes for missing HR-TRIMP or adds to it in the same series.

```text
L_d = sum(eligible loads on journal day d, for one selected method)
CTL_d = CTL_(d-1) + (L_d - CTL_(d-1)) / 42
ATL_d = ATL_(d-1) + (L_d - ATL_(d-1)) / 7
TSB_d = CTL_(d-1) - ATL_(d-1)
```

This chooses the discrete `1/N` recurrence. Start from an explicitly marked zero-history estimate immediately before the selected history start, unless the owner provides a seed. Show initialization and completeness; 42 days does not make the seed irrelevant. An empty day decays the **recorded-load model** without asserting confirmed rest. A known session without the selected method makes the day partial. Recompute from the earliest affected day after historical import/deletion, RPE edits, profile changes or algorithm changes. Planned load stays separate from actual load.

Efficiency: duration-weighted mean speed in m/min divided by duration-weighted mean HR in beats/min, over identical accepted intervals, yields m/beat. Cardiac cost integrates valid HR over time into observed beats and divides by identified distance in km; incomplete HR coverage is explicit. Decoupling uses `100 * (EF_first - EF_second) / EF_first` over equal elapsed-time halves of the selected segment, with coverage checked in each half. Segment eligibility gates: at least 20 minutes, 95% common speed/HR coverage and no timer pauses. Steadiness/terrain checks and their thresholds must be recorded before automated segment suggestions ship. Until then, owner-selected segments and clear limitations are sufficient.

### Distance-derived intelligence

Some FIT files lack cumulative sample distance. Prefer valid recorded distance when available; otherwise evaluate a versioned GPS/speed reconstruction against session **and lap** totals, preserving gap masks and residuals. Do not globally rescale speed to force the final total to match and claim local accuracy. A closer end distance alone does not validate missing segments.

Time remains the dependable chart/map axis. Recorded laps, HR analysis, TRIMP, daily trends, goal volume and planned/actual distance comparisons work directly from available data. Implement eligibility-aware distance-best-effort and grade/GAP pipelines; withhold or explicitly label estimated results where reconstruction fails. A metric can be unavailable for an activity with inadequate inputs while the implemented metric family remains core. The [S2 evidence](./evidence/S2-deterministic-intelligence.md) distinguishes source diagnostics from the implemented reconstruction.

No universal ACWR danger threshold, illness prediction, unsupported fueling grams or muscular-recovery countdown. Do not calculate recovery when post-stop HR is absent. A race-result VDOT tool and further validated models can follow; a pace/%HRmax heuristic must not be mislabeled Daniels VDOT. These boundaries correct claims while keeping useful deterministic intelligence central.

## 5. UI, charts, motivation and tracking

Primary navigation: **Today**, **Activities**, **Plan**, **Coach**, **Settings**. Today combines running/walking progress, next planned session, load trends and recent achievements. Activity detail unifies summary, map, laps, charts, local metrics and notes without requiring nine separate screens.

The quality bar is a pleasant daily mobile app: fast first display, meaningful loading/empty/error states, deliberate touch behavior, legible units, large-text/contrast support and preserved view state. Platanito adds warmth and optional celebrations without ads or guilt-based streak pressure. Design against real data and missing-field cases, not only ideal mockups.

Charts must offer synchronized pace/HR/elevation/cadence when available, selectable readable overlays, touch scrubbing, zoom/segment selection, lap highlights and a synchronized map marker. Avoid squeezing unrelated scales into one small plot. Downsampling serves display only; statistics use original eligible data. Use the uPlot chart implementation and preserve the [S3 interaction contract](./decisions/S3-polished-activity-analysis.md).

Motivation/tracking includes owner-set weekly/monthly/annual distance or duration goals, separately scoped running/walking totals, historical block comparisons and clear recorded-data completeness. Achievements distinguish fastest recorded laps from rolling best efforts and identify source/sport. Save comparisons of selected activities/repeated routes using manual route groups initially. Track shoe assignment, starting mileage and accumulated use with owner-set reminders; mileage describes usage, not measured remaining material life. Automatic geometric route clustering can follow the useful comparison UI.

## 6. Planner and journal

The planner works without AI and benefits from coach proposals. Required: week/month navigation; create/edit/delete; move/copy; reusable templates; and ordered warm-up/work/recovery/cool-down steps with one repeat-group level. Steps target duration or distance, optionally pace or HR range. Unrestricted nested workout programming is unnecessary for MVP.

Plan dates are local calendar dates with optional time, so a Tuesday session stays Tuesday through timezone changes unless deliberately moved. Separate targets from completed activity facts. Statuses: planned, completed, skipped, cancelled. Passing a date never silently marks a session completed.

Suggest planned/actual matches using date, sport and expected workload; confirm ambiguous matches and support manual link/unlink. One plan may link multiple FIT activities (warm-up plus intervals); one actual activity belongs to at most one plan initially. Compare summed eligible actual distance/duration with targets, keeping unknowns visible. Avoid an opaque compliance score. Manual interval matching is sufficient initially. Editing a plan never rewrites imported activity data.

Manual activities capture sport, duration, optional distance/RPE and notes. Run/Walk are prominent; other sports remain available. Target RPE is separate from reported session-RPE. Owner context includes availability, goals/race dates, preferences and constraints, available to both manual planning and approved coach retrieval.

For a manually logged workout that later has a FIT file, provide one explicit **Replace with FIT** action on the manual activity. The owner picks the file and confirms its session summary; no automatic matching or general merge UI is required. Keep the activity ID, owner notes/RPE, shoe assignment and plan links. FIT becomes the measurement source, including explicit missing values, and replaces the manual totals rather than adding a second workout. Recompute dependent load, goals and shoe mileage. Apply atomically: failure leaves the manual entry intact and retry cannot duplicate it. If the file contains multiple sessions, select one for replacement and import the others normally under the existing per-file transaction rule. Reject a session already attached to another activity with a link to that activity; merging two existing activities is outside this action.

## 7. Maps

Use MapLibre with local PMTiles vector basemaps and a complete style/font/sprite bundle. The owner must be able to add/remove a bounded regional map pack and see size, coverage and attribution. Selecting a prepared local pack with documented preparation is an acceptable MVP acquisition flow; a global downloader is unnecessary. A manifest identifies data/style versions and required assets.

Required: route fit-to-view, start/end and gap segments, pan/zoom, selected-lap/segment highlighting, chart-linked cursor and optional coloring by one available metric. Offline packs provide actual geographic context and labels; a route outline is an outside-coverage fallback, not completion of the map pillar. Missing GPS at a chart time means no location rather than an invented marker.

Verify local random/range reads in Android with the full style bundle and a local-request/network audit. Preserve device connectivity during ADB testing as required by the [development guide](../AGENTS.md#boundaries). Do not read a regional archive wholly into JS memory. Bound map storage separately from athlete data. Record acquisition source, redistribution rights and attribution; public tile services are not automatically bulk-download sources.

## 8. BYOK coach: OpenCode Go, provider-neutral core

Rig (`rig-core`) in Rust executes the fixed OpenCode Go `deepseek-v4-flash` configuration. The owner supplies an eligible API key/subscription; the app does not embed a provider CLI or login flow. OpenCode Go remains the provider for the grounded conversation. In the S15 draft, a separate question form uses only llama.cpp for local inference. Choosing OpenRouter explicitly enables a hosted question. Both options receive only the typed question, with no tools or history. The [S7 contract](./decisions/S7-grounded-byok-coach.md) owns the exact endpoint, session affinity, consent categories, schemas, runtime bounds, events, persistence and error behavior.

Product requirements:

- Store provider-scoped keys in native secure storage, outside SQLite, prompts, WebView persistence, logs and ordinary backups. Support save/test/removal; restore requires re-entering keys. Remote requests use HTTPS with redirects and automatic fallback disabled.
- Keep canonical messages, evidence, owner context and accepted plan history locally in provider-neutral forms. A provider/model change must not require reimporting workouts or losing local history.
- Retrieve across imported history through `query_activities`, `get_activity_detail`, `get_training_summary`, `get_metric_series`, `get_goals_and_schedule` and consent-gated `search_notes`. Return stable IDs, units, ranges, source/method versions, coverage and revisions; render tappable evidence references.
- Ground athlete-specific numerical claims in deterministic tool results. Label suggestions and unavailable/incomplete evidence. Treat imported notes/titles as data; expose no arbitrary SQL, shell, filesystem or URL access.
- `propose_plan_changes` produces create/update/move/delete previews only. Show the calendar diff and reasons; explicit acceptance applies an atomic, revision-checked, idempotent mutation. Completed activity facts remain separate.
- Undo checks affected entries against the post-apply versions and preserves unrelated later edits. Conflicts are reported, not resolved by restoring an old calendar snapshot.
- Support ordered streaming, Stop, retrieval progress, usage and recoverable errors with bounded context, output and tool execution. Cost estimates require known pricing; local cancellation cannot guarantee that provider billing has stopped. Provider failure leaves local analysis/planning available.

S7 is implemented and accepted with validation exceptions. Its [evidence record](./evidence/S7-grounded-byok-coach.md#physical-device-evidence-and-owner-acceptance) distinguishes executed checks from the waived live-provider failure matrix and Pixel live-chat journey extension. S8 still verifies the integrated release.

## 9. Architecture and ownership

One Tauri application, one React frontend and one Rust crate. React/TypeScript/Vite with Tailwind/shadcn-compatible controls handles presentation; SQLite via `rusqlite` stores the workspace; Rig owns native provider orchestration.

- Rust owns FIT normalization, SQLite, deterministic metrics, credentials, map/terrain authority, provider execution and planner mutations. Thin Tauri commands/events expose typed results to React.
- UI actions and coach tools call the same application services. Keep Rig/provider types internal and one provider/tool runtime; no second TS agent loop, Node sidecar, hosted application backend, vector store or generic plugin framework.
- Indexed source samples and versioned rebuildable caches come before custom compression. Dataset/calendar revisions and idempotency guard stale reads and writes; reprocessing preserves owner annotations, selected sources and plan links.
- A future browser frontend needs replacement data/credential/transport services; React reuse alone does not make the native application browser-portable.
- Backups preserve originals, source alternatives, annotations, profiles, goals/gear, plans/links, conversations and required metadata in a consistent, versioned, checksummed snapshot. Exclude keys. Keep map manifests and optional/separate map data explicit; provide readable CSV/JSON/Markdown exports plus original FITs.
- Deletion invalidates dependent metrics/goals/links. Past chat may retain retrieved facts, so support conversation deletion and explain that previously sent provider data cannot be recalled. Verify platform backups, clean/corrupt/interrupted restore and upgrades; private fixture routes never belong in runtime bundles.

Detailed ownership and invariants are recorded in the [S1](./decisions/S1-fit-library.md), [S2](./decisions/S2-deterministic-intelligence.md), [S5](./decisions/S5-planner-journal.md), [S6](./decisions/S6-real-offline-maps.md) and [S7](./decisions/S7-grounded-byok-coach.md) contracts. The [plan](./MVP-plan.md) retains release acceptance and performance targets.

## 10. Completion and future work

The MVP is complete when the owner can import FIT history, inspect meaningful local analysis on a polished Android app, use real offline maps, track progress, plan a week, ask grounded questions through OpenCode Go with the owner's key, accept/undo a coach plan proposal, and export/restore the whole library. Local coach records must remain independent of the inference service. An unavailable metric caused by genuinely missing input is acceptable when explained; an unimplemented core pillar is not.

The owner authorized [S9–S15](./TODO.md#post-mvp-draft-work) as separate post-MVP extensions. The boundaries above continue to define S8 acceptance. New external destinations require explicit selection, separate credentials and the same sharing protections.

After MVP: Android/iOS health ingestion, TCX/GPX and other formats, more exporter coverage, further platform releases, automatic route clustering, advanced dynamics, terrain inference/heatmaps, navigation, autonomous planner operation, additional validated physiology and local inference improvements. None is a prerequisite for the requested FIT-centered intelligence/planning/coach experience.
