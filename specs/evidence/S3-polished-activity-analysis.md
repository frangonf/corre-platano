# S3 — Polished activity analysis evidence

## Automated checks

- `mise run verify` — passed: formatting, Oxlint, Clippy, actionlint/zizmor, TypeScript, 23 web test files (104 tests), tooling (33 tests), Rust unit/integration tests (35 + 59), and web/Rust builds.
- Pixel 9/API 36: the final `mise run test:android:avd` passed the historical journey, including import, chart channels, source summary, laps, Back, restart, and exact reimport.
- The first updated Pixel run exposed that `touch-action: none` on the chart could trap Maestro's vertical gesture. The overlay now uses `pan-y`: page scrolling succeeds while horizontal chart interaction and two-finger data-scale zoom remain local.
- Moto G85 5G: `mise run deploy:android` passed for the final secret-free ARM64 build. Physical inspection covered normalized sport, source cards, vendor fields, cadence/stride analysis, and lap/source details.

## Activity analysis observations

- Chart projection retains source samples and bounds only the requested display projection. Projection contract `activity-chart` is version 3.
- Average pace uses recorded distance and timer, with method/version provenance. Recorded stride values supply the chart and summary without estimating missing values.
- Duration histograms use accepted original intervals; pauses, sensor gaps, missing endpoints, and zero values do not receive bins.
- Configured HR-zone tests cover unclassified time. The historical phone inspection had no effective athlete HR profile and showed the configuration requirement.
- Chart tests cover endpoint/peak-preserving downsampling, null sensor boundaries, timer-pause gaps, unsupported-sport cadence, recorded stride length, full-source summaries/histograms, empty projections, scrubbing, optional-channel fallback, exact elapsed ticks, pinch range bounds, and lap/range lifecycle behavior.

## Scope boundary

All populated, meaningful non-GPS FIT data retained by the current importer is presented in the primary summaries, charts, distributions, lap comparison, or secondary technical/source-details sections. GPS route rendering and lap coordinate markers remain deferred to S6.
