# S3 — Polished activity analysis

Status: accepted for CP-08.

## Activity detail contract

- The first screenful shows the recorded distance, elapsed/timer time, source-local start time when known, and a Rust-provided average pace. Average pace uses recorded distance and timer only; it is unavailable rather than guessed when either input is absent.
- Activity detail is ordered as summary, interactive chart analysis, recorded/calculated metrics, independent channel analysis, laps, source details, and owner annotations. Laps are selectable and expose non-color selected state.
- Pace and heart rate are the default chart channels. Recorded elevation, cadence, and FIT `step_length` are optional channels and are shown only when the source has values. Unsupported sports keep generic source channels and do not receive running/walking cadence normalization.
- The visible sport label comes from the normalized sport; exporter-specific sub-sport values such as `street` do not replace it.

## Chart semantics

- The horizontal axis is elapsed session time, including pauses. Rust retains the complete sample set and returns a bounded display projection (default 2,400 points, hard maximum 5,000); display downsampling never feeds calculations.
- Pace is instantaneous pace derived from recorded speed and is labeled as such. Reconstructed distance is not used to manufacture a pace curve.
- Sensor gaps and timer pauses remain explicit gaps. React/uPlot uses nulls and gap overlays; it never interpolates missing samples. Laps return elapsed-time markers and can highlight a selected range.
- Five independent uPlot area charts expose pace, heart rate, elevation, cadence, and stride length with full-source minimum/mean/maximum summaries. Recorded session `avg_step_length` is the stride mean; per-record `step_length` supplies the curve and extrema. No cadence/speed estimate fills absent stride length.
- Rust builds duration-weighted cadence and stride-length histograms from complete valid running intervals, excluding pauses, gaps, zeroes, and missing endpoints. A bounded display-only scatter shows paired cadence and stride-length chart points.
- One-finger scrubbing reports the nearest retained point. Horizontal drag selects a range for explicit analysis. Two-finger pinch zooms the elapsed axis and reset restores the full view. The chart permits one-finger vertical page scrolling while keeping WebView/page zoom disabled.

## Non-GPS FIT presentation

- Recorded session summaries expose calories, ascent/descent, heart-rate/speed/altitude extrema, cadence, average stride length, and the ambiguous raw `total_strides` field with a warning. These values remain source-attributed and separate from stream-derived calculations.
- FIT Training Effect and training load remain vendor values. Vendor HR-bin durations render as a stacked bar with an explicit warning that FIT did not supply their boundaries; they never become configured zones.
- Configured heart-rate zones render as a percentage pie. Its denominator is full elapsed activity time: accepted timer-running HR intervals populate zone slices and pauses or missing/rejected HR stay in an explicit `Unclassified` slice.
- Recorded full-distance laps render as a pace comparison with average HR when present. A final lap shorter than 90% of the longest recorded lap is omitted from the comparison and remains available in the source lap list.
- Original filename/size/hash, source-session identity, parser version, manufacturer/product, local-time assumption, and per-channel record counts are available as technical source details. All retained numerical FIT source metadata remains available in a collapsed secondary section.
- Calculated metrics with `value: null` are grouped by that structured availability state under one collapsed-by-default section. Available metric cards remain directly visible, and expanding the group reveals each unavailable reason and quality flag.
- GPS route presentation is deliberately deferred to the map slice.

## Segment analysis and state

- Segment analysis requires an explicit owner action after selecting a range. The native command validates finite, positive, in-session elapsed bounds and recalculates only efficiency factor and HR decoupling over original samples.
- Existing gates remain authoritative: at least 20 minutes, at least 95% common speed/HR coverage, and no timer pause. Failed gates return a provenance-rich unavailable result.
- Stable channel, lap, and selected-segment state is validated in route search parameters and stored in hash history. Temporary scrub position is local UI state only.
