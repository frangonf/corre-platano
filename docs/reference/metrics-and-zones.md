# Metrics, formulas, and eligibility

Rust owns metric calculations in `src-tauri/src/metrics/` and journal and calendar projections in the planner and review modules. Every `MetricResult` carries a `metric`, `unit`, `origin` (`recorded`, `calculated`, or `estimated`), `provenance` (`method`, `methodVersion`, `inputs`), optional time `coverage`, `qualityFlags`, and an `unavailableReason` when absent.

## Implemented method versions

| Metric / Pipeline      | `method` ID               | Version | Notes                                                                       |
| ---------------------- | ------------------------- | ------- | --------------------------------------------------------------------------- |
| Recorded pace          | `recorded-distance-pace`  | `1`     | Primary average pace `timer_seconds / distance_km`                          |
| HR-reserve TRIMP       | `hr-reserve-trimp`        | `1`     | Uncalibrated Banister-style variant; requires effective HR profile          |
| Session-RPE load       | `session-rpe`             | `2`     | Separate series from TRIMP                                                  |
| Daily load history     | Selected load method      | `2`     | Chronological CTL/ATL/TSB rebuilds                                          |
| Cadence normalization  | `cadence-normalization`   | `1`     | Applies profile unit to running/walking only; other sports stay source-only |
| Efficiency & drift     | `efficiency`              | `2`     | Efficiency factor, cardiac cost, HR decoupling                              |
| Reconstructed distance | `distance-reconstruction` | `2`     | Per-interval GPS haversine with speed fallback                              |
| Grade                  | `grade`                   | `1`     | Smoothed altitude over eligible reconstructed distance                      |
| Grade-adjusted pace    | `gap-minetti`             | `2`     | Minetti grade–energy-cost ratio (always `estimated`)                        |

## Timeline and interval eligibility

- Adjacent FIT samples form half-open intervals `[t_i, t_(i+1))` accepted only when `0 < dt <= 5 s`.
- Intervals bridging explicit `null` values, timer pauses, or gaps larger than `5 s` are rejected per channel (no terminal-sample bonus second and no extrapolation).
- Active running time comes from FIT `timer` events (`start`, `stop_all`, `stop`). When events are absent or unusable, one continuous interval is inferred only if session start/end, elapsed duration, and timer duration agree within `1 s` (flagged `assumed_unpaused_timeline`); otherwise active-time metrics stay unavailable.
- Coverage is duration-weighted (`covered_seconds / total_seconds`), never sample-counted. Distance coverage includes missing active time before the first sample, between samples and after the last sample. Pauses break the trace without entering that denominator. Counter resets leave gaps.
- Configured zone durations split each linear HR ramp by the fraction spent in each band. A steady value exactly at a boundary belongs to the lower band. The chart keeps missing time and pauses unclassified.

## Core formulas and gates

### HR-reserve TRIMP (`hr-reserve-trimp` v1)

Requires an effective-dated profile on or before the activity date with `HRmax > HRrest`. Integrated trapezoidally over accepted HR intervals intersected with timer-running time:

```text
r_i = (HR_i - HRrest) / (HRmax - HRrest)
f(r) = r * 0.64 * exp(1.92 * r)
TRIMP = sum(accepted_dt_seconds / 60 * (f(r_i) + f(r_(i+1))) / 2)
```

- **95% interpretation gate:** Below 95% active-time coverage, the observed subtotal is retained with `insufficient_coverage` and excluded from full-session parity comparisons.

### Session-RPE (`session-rpe` v2)

- `RPE_load = duration_minutes * CR10_RPE` (whole CR-10 values `0–10`; FIT timer minutes when available, else identified source/manual duration). Missing RPE is unknown, not `0`. Never mixed into HR-TRIMP series.

### Daily CTL / ATL / TSB (v2)

The daily series uses the selected load method. Its composite version is `daily-2;load-1` for HR-based load and `daily-2;load-2;journal-2` for session RPE. Pending duplicates are excluded. Manual entries can contribute reported effort but leave the HR-based day incomplete.

Computed per selected load method over local journal days `d`:

```text
L_d = sum(eligible loads on journal day d)
CTL_d = CTL_(d-1) + (L_d - CTL_(d-1)) / 42
ATL_d = ATL_(d-1) + (L_d - ATL_(d-1)) / 7
TSB_d = CTL_(d-1) - ATL_(d-1)
```

- Empty days decay the recorded-load model without asserting confirmed rest.
- Each seed applies to just one method. Pre-upgrade seeds remain available for review without affecting either method. Without an owner-provided `(CTL, ATL)` seed, the series starts from zero immediately before the first activity and carries `seeded_from_zero`.

### Weekly journal and baseline

The [calendar](training-calendar.md) uses local Monday-based weeks. The rolling baseline compares the latest seven days with twelve preceding seven-day windows for the same sport. Each median requires at least three active weeks with complete data for that measure. Missing distance, duration and effort are evaluated separately.

Weekly effort sums journal minutes multiplied by each session's reported effort. Imported sessions use timer time. Manual entries use logged time, including pauses for Health Connect. A missing rating or duration makes that week's effort incomplete. Daily load has separate timeline rules. See the [training baseline contract](../../specs/decisions/training-baseline.md).

### Efficiency, cardiac cost, and decoupling (`efficiency` v2)

Efficiency factor and decoupling require **≥ 20 minutes**, **≥ 95% common speed + HR coverage**, and **no timer pauses**:

- **Efficiency factor (EF):** duration-weighted mean speed (`m/min`) ÷ duration-weighted mean HR (`bpm`) over identical accepted intervals (`m/beat`).
- **Cardiac cost:** integrated HR over time ÷ identified distance (`beats/km`). The whole-session value requires HR throughout the active timeline.
- **HR decoupling:** `100 * (EF_first - EF_second) / EF_first` across equal elapsed-time halves of the segment.

### Distance reconstruction, grade, and GAP

- `DISTANCE_ELIGIBLE_RESIDUAL = 0.02` (2%): reconstructed distance powers approximate route/summary views (`≈` distance) when needed, and powers best-efforts, pace curves, grade, and GAP only when worst relative residual against session and lap totals is `<= 2%`.

GAP v2 estimates a flat pace for running. It sums equivalent distances `distance × C(slope) / C(0)` using the [Minetti running cost model](https://doi.org/10.1152/japplphysiol.01177.2001), then divides active time by that sum. Slope uses recorded rise over distance in consecutive sections of at least 25 m. A shorter remainder joins the section before it. This smoothing length is an engineering choice. Pauses separate sections, and a stretch under 25 m between pauses counts as flat. GAP needs at least one full section. Missing active distance, missing elevation on moving edges or a section beyond ±45% slope withholds GAP. It cannot account for technical terrain or personal running economy.

Best efforts test windows with either end at a sample boundary. Edges are clipped proportionally. No window crosses a pause or sample gap.

## Quality flags (`MetricQualityFlag`)

| Flag                        | Meaning                                                                          |
| --------------------------- | -------------------------------------------------------------------------------- |
| `insufficient_coverage`     | Observed subtotal kept below the 95% active-time gate                            |
| `assumed_unpaused_timeline` | No usable timer events; single continuous interval inferred within 1 s tolerance |
| `reconstructed_inputs`      | Calculation uses reconstructed rather than directly recorded inputs              |
| `partial_history`           | A known session in the day/series lacks the selected load method                 |
| `seeded_from_zero`          | Daily load series started from a zero-history estimate rather than an owner seed |
| `source_metadata`           | Attributed vendor value preserved without relabeling or unit conversion          |
| `profile_incompatible`      | Recorded HR values fall outside the effective resting/max HR range               |
