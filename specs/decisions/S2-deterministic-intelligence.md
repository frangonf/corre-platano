# S2 deterministic intelligence decisions

Updated: 2026-09-15
Status: accepted S2 contracts

This record fixes the implementation choices for the S2 metric engine. The PRD owns the metric formulas and defaults; this record binds them to concrete engineering decisions.

## Architecture

- All deterministic calculation lives in a pure Rust `metrics/` domain module with no Tauri types. Thin `commands/` handlers expose results; React renders `MetricResult` values and never computes competing numbers.
- Per-activity metrics are pure functions computed on read. Daily CTL/ATL/TSB series are persisted and rebuildable.
- A metric is never a bare number. Every result carries name, unit, origin (`recorded` / `calculated` / `estimated`), method and method version, input references (activity, source session, profile entry), time coverage, quality flags, and — when absent — an explicit unavailable reason.

## Profile

- The athlete profile is effective-dated and stored in SQLite: resting HR, max HR (validated `HRmax > HRrest`), five zone boundaries (four upper bpm limits for zones 1–4), and the cadence normalization unit. A value effective on a date is the latest entry dated on or before it.
- Zone boundaries, vendor zone bins, Training Effect and vendor load values stay attributed source metadata; they are never relabeled as configured zones or converted to local TRIMP. The activity report exposes a small allowlist of numeric FIT session fields with their source key, original unit and parser provenance; unknown fields remain retained raw data rather than being guessed into the allowlist.
- Running FIT cadence is stored as raw strides/min and walking cadence as raw steps/min. The configured profile unit normalizes only those two sports (running steps = raw × 2, walking strides = raw ÷ 2); other sports remain source-only.
- The optional CTL seed is a dated (CTL, ATL) pair. Without a seed the series starts from an explicitly labeled zero-history estimate.

## Timeline and coverage

- Adjacent original samples form half-open `[t_i, t_(i+1))` intervals accepted only when `0 < dt <= 5 s`. Pairs bridging an explicit null are rejected per channel: an HR interval needs both HR values, a speed interval needs both speed values.
- Timer running time comes from `timer` events (`start` / `stop_all` / `stop`) intersected with sample intervals. Without usable events, one continuous interval is inferred only when session start/end, elapsed and timer totals agree within a documented 1 s tolerance, flagged `assumed_unpaused`. Otherwise active-time metrics are unavailable; source summaries and elapsed-time views remain.
- Coverage is time-weighted (`accepted channel seconds / resolved active seconds`), never sample-counted.

## Session load

- `hr-reserve-trimp v1` uses the PRD variant `f(r) = r·0.64·e^(1.92·r)` with `r = (HR − HRrest)/(HRmax − HRrest)`, trapezoidal over accepted HR intervals intersected with running time. Coefficients are an uncalibrated named variant.
- Interpretation gate: at least 95% eligible active-time coverage. Below the gate the observed subtotal is kept and flagged insufficient for full-session comparison; selected-method history shows visibly partial totals.
- `session-rpe v1` load is FIT timer minutes (otherwise the explicitly identified source duration) × CR-10 RPE. It forms its own daily series, never substitutes for or adds to TRIMP, and missing RPE is unknown, not zero.

## Daily series

- `L_d` sums eligible loads on journal day `d` (activity local date) for one selected method. `CTL` uses the discrete `1/42` recurrence, `ATL` `1/7`; `TSB_d = CTL_(d−1) − ATL_(d−1)`.
- Every day from the series start decays the recorded-load model. A day with no entry decays without asserting rest; a day with a known session that lacks the selected method is flagged partial.
- Persisted rows record the dataset revision, profile entry versions and method version they were computed against. Any mismatch (or a write) triggers a deterministic rebuild of the whole series from the earliest activity date — a superset of "from the earliest affected day" that stays idempotent under reverse imports, edits, deletions and profile changes.

## Segments and efficiency

- No automatic segment suggestion in S2. The owner selects segments (whole session by default; finer selection ships with the S3 UI). Fixed eligibility gates apply: at least 20 minutes, at least 95% common speed+HR coverage in the segment, no timer pauses.
- Efficiency factor is duration-weighted mean speed (m/min) over duration-weighted mean HR (bpm) on identical accepted intervals. Cardiac cost integrates HR over time and divides by the identified distance. Decoupling compares equal elapsed-time halves: `100·(EF_first − EF_second)/EF_first`.

## Distance-derived metrics

- Versioned reconstruction integrates per accepted interval from GPS haversine, falling back to speed only where position is invalid, preserving gap masks. Residuals are measured against session and lap totals; the source total is never forced by rescaling.
- Decision (Option A): reconstructed distance may power labeled approximate views (route profile, `≈` distance) always, but powers best-efforts, pace curves, grade and GAP only when the worst relative residual against session and lap totals is at most 2% (a named, tunable constant).
- Grade uses smoothed altitude over reconstructed distance; GAP uses the Minetti-style grade–energy-cost ratio, versioned as its own method and always labeled estimated.

## Frontend

- A bottom navigation bar (Today · Activities · Settings) is added now; Plan and Coach slots arrive with their phases. Settings owns the profile editor and workspace tools (snapshot/restore, probes).
- Today is minimal in S2: current method, 7-day load sparkline and CTL/ATL/TSB with completeness labels. Polished Today and charts are S3.
- Activity detail gains a metrics card with provenance: values, units, coverage, quality flags and unavailable reasons are shown rather than hidden.
