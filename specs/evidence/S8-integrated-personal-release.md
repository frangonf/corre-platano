# S8 personal release verification

CP-16 remains open. Use the [review checklist](review-week-2026-12-14.md) to record new results. The [tracker](../TODO.md#current-snapshot) owns release status.

## Frozen candidate

On 12 December 2026 the owner requested a feature freeze for review. The application baseline is [#79](https://github.com/frangonf/corre-platano/pull/79) at [`b0b42f40a4251987784d153594eaeb7281b57ea7`](https://github.com/frangonf/corre-platano/commit/b0b42f40a4251987784d153594eaeb7281b57ea7). The documentation branch sits above it. All counts below refer to the application stack at freeze time.

| Check                  | Result and scope                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stack integrity        | 49 drafts, 85 commits, 251 changed files. Every draft head included its base. No open review threads or submitted human reviews were recorded. Five separate dependency PRs were outside the stack.                                                                                                                                                                                       |
| GitHub                 | 110 applicable checks passed. Two Dependabot jobs on #21 were skipped. The [final project job](https://github.com/frangonf/corre-platano/actions/runs/49009013556/job/150743365288) reported no known vulnerabilities in the recursive pnpm audit.                                                                                                                                        |
| Integration simulation | #21 was two commits behind [main at 2ed25f9](https://github.com/frangonf/corre-platano/commit/2ed25f94f0d761469f577f27e5781d10a752a1ef). Each cumulative head combined cleanly with that main in a local merge-tree simulation. At the tip only workflow files, `.gitignore` and `AGENTS.md` differed. The combined workflows passed actionlint and offline zizmor. No branch was merged. |
| Local verification     | `mise run verify` passed. The 617 tests comprised 285 frontend, 59 tooling, 2 fixture and 271 Rust tests. Both builds passed. Five opt-in Rust tests were outside this total. Both cached Galicia pack validators passed separately.                                                                                                                                                      |
| Browser                | All 15 production Chromium journeys passed using synthetic native responses. They covered the 320 px weekly panel, phase and event display, editing and saving, and deferred route loading.                                                                                                                                                                                               |
| Android debug          | A temporary x86_64 Pixel 9/API 36 emulator used 4 GiB RAM and a 12 GiB data partition. The first run timed out in Maestro under host memory pressure. After restarting the emulator, the installed APK passed import, map replay, relaunch, calendar, Progress, readable export, plain backup validation and clean restore. The restored run showed 6.00 km and 40 minutes.               |
| Storage                | Schema 13 adds named training phases. Tests exercised upgrades from versions 11 and 12 and rejection of invalid or overlapping phases. Older builds cannot open a schema 13 library. Preserve a pre-upgrade backup.                                                                                                                                                                       |

### Android responsiveness remains open

Android reported 1,497 ms for one cold activity launch after restore. The measurement ended before confirming interactive readiness. Aggregate graphics counters cover the whole running process at each sample. They cannot isolate the cost of a single view.

| Debug emulator sample                  | Janky frames | p95 frame time |     App PSS |
| -------------------------------------- | -----------: | -------------: | ----------: |
| Through replay                         |   107 of 108 |       4,950 ms | 189,796 KiB |
| After relaunch and calendar navigation |   230 of 233 |         350 ms | 173,480 KiB |

The checked Android event log for the successful retry showed no app crash or ANR events. Frame delays remain a concern. Repeat the [phone measurements](../../docs/how-to/deploy-and-debug-android.md#measure-responsiveness) on a signed candidate. Gradle also reported deprecated features during the debug build. Check these before upgrading to Gradle 9.

## Earlier S8 evidence

The following records cover work leading up to the freeze. A disposable signing rehearsal or an earlier browser run cannot establish acceptance of the frozen build.

### Data ownership and recovery

- The [export guide](../../docs/how-to/export-and-restore.md) describes the readable ZIP and the separate restore archive. Both contain private data in clear text. Use synthetic data for shared evidence.
- Rust tests check ZIP payload hashes, FIT byte identity, recorded values, calculated metrics and separation from restore. Restore tests use a fresh workspace, linked plans and training history, profile, gear, goals, notes, coach history and a destination map. They also cover invalid archives, migration history, live SQLite readers and recovery at rename boundaries.
- The snapshot preserves the destination's coach sharing choices. Provider keys remain in platform storage. Re-enter a key separately on a clean device. Never attach backups, routes, prompts, device identifiers or keys to the PR.
- An irregular FIT test verifies timestamps, a custom field's developer index and value, ordinary speed and HR, stored sample count and retained original bytes. This establishes synthetic coverage only. Keep the missing real exporter and workout cases in the tracker.

### Android and privacy

- On the signing branch, `mise run release:android:rehearse` built the ARM64 split APK at version code 1000. The package check found both required map assets, the expected privacy flags and no forbidden private filenames. Temporary signing, signature verification and alignment passed. This does not inspect arbitrary embedded file contents.
- The two opt-in `maps::prepared` integration tests passed against the cached Galicia vector and terrain packs. They contain 120,246,929 and 118,359,490 bytes respectively. To repeat, prepare both packs and run `mise exec -- cargo test --manifest-path src-tauri/Cargo.toml --locked --test integration maps::prepared -- --ignored`.
- Both map views restrict MapLibre requests to the registered archives and bundled glyphs. Tests check local tiles, glyphs, remote URLs and unregistered archives. The production renderer now loads only for a route with positions. Verify actual requests on the signed device with a local network audit and leave connectivity unchanged.
- The browser check served the production Vite build on loopback and intercepted requests in Chromium. It visited Today, Activities, Plan, Coach, Settings and Profile at 320 CSS pixels and 16, 24 and 32 pixel root font sizes. Before the fix, navigation links were off-screen at 150% and 200%. After the fix all 18 combinations fit the viewport, all five links measured at least 44 × 44 CSS pixels, and no external requests were observed. Browser views use the web fallback without a native library.
- The local provider matrix feeds Rig HTTP errors into normalization and persists terminal results. It checks unavailable model, rate limiting, timeout and unsupported request, late completion, restart, calendar equality and dataset revision. Other tests cover unknown tools, cancellation and all twelve UI failure codes. No live key, provider-generated failures or live acceptance journey were used.

### Local checks and Pixel installation

`mise run verify` passed with 214 frontend, 57 tooling, 2 generator and 238 Rust tests. Four opt-in Rust tests were also exercised explicitly, covering the prepared packs, fixture export and benchmark. The Vite build emitted the map renderer separately and no longer reported the large activity chunk warning.

The existing Pixel AVD lacked installation space. A separate Pixel 9/API 36 AVD with a 10 GiB data partition installed the debug APK successfully. The first cold launch on the busy host timed out and Android flagged an unresponsive app. The smoke and recovery flows now wait for the Activities link and skip Maestro's automatic permission grants. A subsequent launch after clearing app data reached an empty library. Keep cold-start reliability open for the target device.

Maestro imported the synthetic 6 km run through the system picker and reached its map. The driver disconnected at the full-screen flyover during that run. The separate archive flow passed using the same installed library and a direct connection to the isolated Pixel. Both files were saved through Android's document picker. Independent checks verified all 29 readable payloads and both backup payloads against the manifest sizes and SHA-256 digests, including an exact match to the original FIT. The exported pace was 400 seconds/km. After clearing app data and confirming an empty library, the test selected the backup, confirmed replacement and saw the 6 km run with its 40-minute duration again. Document-provider failures, power loss and a signed owner upgrade remain unverified.

## Reproduce the workload

Run `mise run bench:library` on a development host. It opens a temporary library and uses 40 synthetic workouts lasting 20–60 minutes, plus two-hour and twelve-hour traces. The large list includes another 958 summary-only sessions in one FIT. Each timed group uses 20 observations and nearest-rank p95. The one-hour imports use distinct inputs. The chart requests allow up to 2,400 points. These Rust debug measurements exclude file picking, WebView rendering, IPC, map tile drawing and provider latency. Host load varies during builds.

### Linux x86_64 debug run

| Operation                   |       p95 |
| --------------------------- | --------: |
| Import one hour             | 541.58 ms |
| List 1,000 sessions         |  24.33 ms |
| One-hour detail and metrics | 357.18 ms |
| Two-hour chart              | 105.38 ms |
| Twelve-hour chart           | 514.87 ms |
| Two-hour route projection   |  47.90 ms |
| List 20 local conversations |   6.54 ms |

The SQLite file grew by 119,132,160 bytes over the first 40 imports and reached 171,917,312 bytes at 1,000 sessions. The single two-hour and twelve-hour imports took 801 ms and 6.46 s respectively. The initial one-hour summary p95 was 584.80 ms. HR and speed overlap now advances through both sorted channels in a single pass, with a regression test against pairwise intersections. The two runs had different concurrent build loads. Neither establishes phone performance.

## Remaining checks on a release candidate

1. Follow [signing and recovery](../../docs/how-to/sign-android.md) with the recovered owner identity on a dedicated test installation. Verify the previous APK, upgrade and clean recovery. Exercise interrupted document writes and restore on disposable data before handling the owner's library.
2. Run `mise run bench:fixtures` to create the same 43 FIT files under a new ignored directory. Copy them to the selected test device and import with the system picker. Time distinct one-hour files 20–39 individually. Import the remaining traces and history. Record time to usable list, summary, chart, map and local coach history over 20 warm trials. Keep provider latency separate. Record app storage growth separately from maps. Compare with the [phone targets](../MVP-plan.md#performance-targets).
3. Select only the intended device via `ANDROID_SERIAL`. With each view open, run `mise run bench:android:memory` and record total PSS, build, OS and workload. Keep raw dumps private. Use TalkBack, large text, high contrast, touch and Android Back through the full journey. Check focus order, clipping, chart alternatives and return from pickers. Use Maestro only on the dedicated Pixel AVD.
4. With an owner key and consent, verify citations, constrained proposal review, acceptance, restart and undo. Record any reproducible upstream failures, retry behavior and unchanged plans. Keep the [S7 exceptions](./S7-grounded-byok-coach.md) visible until exercised.
5. Complete a real planning and training cycle on the Moto G85. Record each step's outcome, any data-loss or correctness issues and their retests. Preserve the only copy of each original and keep release acceptance open until blockers are resolved.
