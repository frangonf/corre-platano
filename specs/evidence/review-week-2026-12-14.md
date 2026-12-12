# Review week · 14–18 December 2026

**Feature freeze in effect.** Use the [review procedure](../../docs/how-to/review-frozen-stack.md) and [12 December baseline](S8-integrated-personal-release.md#frozen-candidate). Keep all drafts unmerged.

Test the combined app at [`b0b42f40a4251987784d153594eaeb7281b57ea7`](https://github.com/frangonf/corre-platano/commit/b0b42f40a4251987784d153594eaeb7281b57ea7). Each PR number opens the live review. Its adjacent hash opens the exact base-to-head diff frozen for that review, including multi-commit changes.

Use a working copy of this list. Tick each of the 49 reviews and 25 tests only after checking it. Append **Blocked**, **Failed** or **Fix needed** with a reason where applicable. A green build leaves manual checks pending. Keep the owner’s private data and any credentials out of the report.

## Mon 14 Dec · Language, backup and recovery

### Acceptance tests

- [ ] T1.1 · Use a disposable library. Back up before opening schema 13. Keep private originals and the pre-upgrade backup separate.
- [ ] T1.2 · Compare English, Spanish and Galician. Check dates, missing values, error copy, plural forms and large text on a narrow phone.
- [ ] T1.3 · Try a cancelled export, a corrupt archive and a wrong passphrase. Confirm existing data remains readable. Test interruption on a disposable install.
- [ ] T1.4 · Restore a populated backup into a clean install. Compare FIT originals, notes, shoes, goals, plans, links and conversations. Confirm credentials are absent.
- [ ] T1.5 · Start a five-day planning cycle. Record one intended session and the reason for any later change.

### Review in order

- [ ] [#21](https://github.com/frangonf/corre-platano/pull/21) [`f54afbc8`](https://github.com/frangonf/corre-platano/compare/477e66d1a44718f99c9fb43740dcb984eaf7a1cf...f54afbc8952d0aa240cb8ffb9adfb97f8a180d22) · Move UI copy into a typed message registry
- [ ] [#26](https://github.com/frangonf/corre-platano/pull/26) [`44d3f7fd`](https://github.com/frangonf/corre-platano/compare/f54afbc8952d0aa240cb8ffb9adfb97f8a180d22...44d3f7fdc0dbecfad6bc23bd37a7dee6cfa6b9d2) · Add offline readable library archives with verified FIT originals
- [ ] [#27](https://github.com/frangonf/corre-platano/pull/27) [`321364d3`](https://github.com/frangonf/corre-platano/compare/44d3f7fdc0dbecfad6bc23bd37a7dee6cfa6b9d2...321364d34d07870fa3b72baa4f87d98683cc6749) · Guard SQLite replacement and verify cross-version recovery
- [ ] [#28](https://github.com/frangonf/corre-platano/pull/28) [`d6251ba8`](https://github.com/frangonf/corre-platano/compare/321364d34d07870fa3b72baa4f87d98683cc6749...d6251ba8ec54c9fe0931009da90c13d7c0091e79) · Verify and sign personal releases with an upgrade gate
- [ ] [#29](https://github.com/frangonf/corre-platano/pull/29) [`b237984f`](https://github.com/frangonf/corre-platano/compare/d6251ba8ec54c9fe0931009da90c13d7c0091e79...b237984f7c821ec792f88c2fe9c4f39ea16230f7) · Enable native save dialogs and confirm library replacement
- [ ] [#30](https://github.com/frangonf/corre-platano/pull/30) [`4d3b3214`](https://github.com/frangonf/corre-platano/compare/b237984f7c821ec792f88c2fe9c4f39ea16230f7...4d3b321460463f2b34c557643c6973c7bd8f1281) · Streamline activity summaries and verify personal release workflows

## Tue 15 Dec · Import, daily use and evidence

### Acceptance tests

- [ ] T2.1 · Import representative running and walking files and one other sport. Include pauses, missing HR or GPS and a repeat import. Check laps, time, distance and duplicate review against source records.
- [ ] T2.2 · From Today, find the next plan. Add a note and zero effort, restart and verify both. Check Android Back, screen reader labels, large text and contrast.
- [ ] T2.3 · Compare a chart, lap, segment and offline route. Check missing data stays unknown. Audit requests without changing Android connectivity.
- [ ] T2.4 · Set separate running and walking goals. Check a shoe assignment, gear mileage, saved comparison and achievement. A planned run must never add distance.
- [ ] T2.5 · Review Coach consent, remove one category and check the next request. Verify questions are editable before sending and cancellation leaves plans unchanged.

### Review in order

- [ ] [#31](https://github.com/frangonf/corre-platano/pull/31) [`e85f7e9b`](https://github.com/frangonf/corre-platano/compare/4d3b321460463f2b34c557643c6973c7bd8f1281...e85f7e9b48e2e06fa9a8e4f0a0f2e8dfb2f297ec) · Show the right session, save feedback and duplicate evidence
- [ ] [#32](https://github.com/frangonf/corre-platano/pull/32) [`cf1ed91b`](https://github.com/frangonf/corre-platano/compare/e85f7e9b48e2e06fa9a8e4f0a0f2e8dfb2f297ec...cf1ed91ba11ae24ea39f6d9ab81c68021d0acf2a) · Unify mobile spacing, navigation and touch controls
- [ ] [#33](https://github.com/frangonf/corre-platano/pull/33) [`4c961445`](https://github.com/frangonf/corre-platano/compare/cf1ed91ba11ae24ea39f6d9ab81c68021d0acf2a...4c9614457776456a7878ac4e1cd1c71d57c0105a) · Put the next session and weekly progress within reach
- [ ] [#34](https://github.com/frangonf/corre-platano/pull/34) [`3d4ce229`](https://github.com/frangonf/corre-platano/compare/4c9614457776456a7878ac4e1cd1c71d57c0105a...3d4ce229d3af8185d893e1cb995111e5d05ab60d) · Offer first FIT import without profile setup
- [ ] [#35](https://github.com/frangonf/corre-platano/pull/35) [`8eae3ec6`](https://github.com/frangonf/corre-platano/compare/3d4ce229d3af8185d893e1cb995111e5d05ab60d...8eae3ec6261abe1b3cb38574a0a9a832bbb4a791) · Search the library and compare selected workouts
- [ ] [#36](https://github.com/frangonf/corre-platano/pull/36) [`60bd5178`](https://github.com/frangonf/corre-platano/compare/8eae3ec6261abe1b3cb38574a0a9a832bbb4a791...60bd517886b45e51c47a79b4ee79ee23c34cc983) · Jump between activity sections and expand detailed charts
- [ ] [#37](https://github.com/frangonf/corre-platano/pull/37) [`a930e0dc`](https://github.com/frangonf/corre-platano/compare/60bd517886b45e51c47a79b4ee79ee23c34cc983...a930e0dc9703ee1e3539ef4b13c88ee6ebb03430) · Open the weekly agenda and preview workout intervals
- [ ] [#38](https://github.com/frangonf/corre-platano/pull/38) [`ffd379ea`](https://github.com/frangonf/corre-platano/compare/a930e0dc9703ee1e3539ef4b13c88ee6ebb03430...ffd379ea8c85671d89c87f41b920d429356ffaba) · Preview consent-aware questions from training screens
- [ ] [#39](https://github.com/frangonf/corre-platano/pull/39) [`939d44b7`](https://github.com/frangonf/corre-platano/compare/ffd379ea8c85671d89c87f41b920d429356ffaba...939d44b715c640f58da043d7d67fc17718baeb8f) · Separate privacy, maps and library recovery
- [ ] [#40](https://github.com/frangonf/corre-platano/pull/40) [`6ff60bde`](https://github.com/frangonf/corre-platano/compare/939d44b715c640f58da043d7d67fc17718baeb8f...6ff60bde1a6897035a3fb594b90f8e9127e21c12) · Respect Android system bars and reflow large text on phones
- [ ] [#41](https://github.com/frangonf/corre-platano/pull/41) [`f963cd65`](https://github.com/frangonf/corre-platano/compare/6ff60bde1a6897035a3fb594b90f8e9127e21c12...f963cd652bf8698be86f4dafb68b1f927bd0eb3f) · Review the training week and linked sessions
- [ ] [#42](https://github.com/frangonf/corre-platano/pull/42) [`aa0a1401`](https://github.com/frangonf/corre-platano/compare/f963cd652bf8698be86f4dafb68b1f927bd0eb3f...aa0a14017b33fc75f9cb016b644541d590e8e7e6) · Discover workouts and import timed GPX and TCX
- [ ] [#43](https://github.com/frangonf/corre-platano/pull/43) [`40e88449`](https://github.com/frangonf/corre-platano/compare/aa0a14017b33fc75f9cb016b644541d590e8e7e6...40e88449d3d8f1c8772d5e86cce65386acec6937) · Compare earlier workouts and inspect training patterns
- [ ] [#44](https://github.com/frangonf/corre-platano/pull/44) [`2f0d2eaf`](https://github.com/frangonf/corre-platano/compare/40e88449d3d8f1c8772d5e86cce65386acec6937...2f0d2eaf1d82aadae3f5f7b29034684819039ea8) · Discover repeat routes and compare GPS segments

## Wed 16 Dec · Planning, sharing and privacy

### Acceptance tests

- [ ] T3.1 · Preview intervals and an event block, then cancel. Confirm no mutation. Compare annual and weekly totals with the journal.
- [ ] T3.2 · Test encrypted recovery and paired sync on disposable peer libraries. Repeat an exchange, revoke consent and check for duplicated entries or leaked notes.
- [ ] T3.3 · Use Health Connect on a supported test phone. Deny, grant and revoke access. Review overlapping workouts before saving.
- [ ] T3.4 · Use OpenCode Go with approved test data. Follow citations, interrupt a request, test unavailable service behavior and confirm no automatic changes. Check optional provider isolation only when configured.
- [ ] T3.5 · Inspect the FIT workout export, guided timer, route history and scenarios. Confirm planned sessions do not affect recorded progress.

### Review in order

- [ ] [#45](https://github.com/frangonf/corre-platano/pull/45) [`457c1317`](https://github.com/frangonf/corre-platano/compare/2f0d2eaf1d82aadae3f5f7b29034684819039ea8...457c13174cc1eca48f7eb3654bf65887d249c336) · Preview training blocks and review upcoming races with Coach
- [ ] [#46](https://github.com/frangonf/corre-platano/pull/46) [`217a628f`](https://github.com/frangonf/corre-platano/compare/457c13174cc1eca48f7eb3654bf65887d249c336...217a628fc4ae12659d3f67369b452dffacedf89d) · Celebrate the training year and localize the app
- [ ] [#47](https://github.com/frangonf/corre-platano/pull/47) [`3585827c`](https://github.com/frangonf/corre-platano/compare/217a628fc4ae12659d3f67369b452dffacedf89d...3585827c5b0536217790b4a0f58b1df27398def8) · Protect portable recovery archives with a passphrase
- [ ] [#48](https://github.com/frangonf/corre-platano/pull/48) [`40095f90`](https://github.com/frangonf/corre-platano/compare/3585827c5b0536217790b4a0f58b1df27398def8...40095f90d6caf5faa814c6597670a1acfd584645) · Exchange missing workout originals between paired devices
- [ ] [#49](https://github.com/frangonf/corre-platano/pull/49) [`ce904f6f`](https://github.com/frangonf/corre-platano/compare/40095f90d6caf5faa814c6597670a1acfd584645...ce904f6f847b13b5f7942b47fee114f632fb1662) · Ask local models and OpenRouter with isolated prompts
- [ ] [#50](https://github.com/frangonf/corre-platano/pull/50) [`f3c4622a`](https://github.com/frangonf/corre-platano/compare/ce904f6f847b13b5f7942b47fee114f632fb1662...f3c4622aea8e9dc4dabd5f8641824b10901826b4) · Check backup integrity and surface daily training context
- [ ] [#51](https://github.com/frangonf/corre-platano/pull/51) [`2728f98c`](https://github.com/frangonf/corre-platano/compare/f3c4622aea8e9dc4dabd5f8641824b10901826b4...2728f98ca3660b2c4064bb1c6cde62760ec6b251) · Review Health Connect runs and walks before saving
- [ ] [#52](https://github.com/frangonf/corre-platano/pull/52) [`506f4a31`](https://github.com/frangonf/corre-platano/compare/2728f98ca3660b2c4064bb1c6cde62760ec6b251...506f4a31bd27ebd8d8fabcbc5e92b11808d5f109) · Compare weekly effort and review missed workouts
- [ ] [#53](https://github.com/frangonf/corre-platano/pull/53) [`c99fc30b`](https://github.com/frangonf/corre-platano/compare/506f4a31bd27ebd8d8fabcbc5e92b11808d5f109...c99fc30bd9a63cdb340354a6f39f60754a818e85) · Build offline GPX courses and revisit active months
- [ ] [#54](https://github.com/frangonf/corre-platano/pull/54) [`ca8b28b1`](https://github.com/frangonf/corre-platano/compare/c99fc30bd9a63cdb340354a6f39f60754a818e85...ca8b28b1a3843c21fa557a1cc18dd848dc75788b) · Review encrypted peer annotations with bilateral consent
- [ ] [#55](https://github.com/frangonf/corre-platano/pull/55) [`e97cdbd1`](https://github.com/frangonf/corre-platano/compare/ca8b28b1a3843c21fa557a1cc18dd848dc75788b...e97cdbd1aca15a24b607ff9d7a9aa7b239358f9b) · Guide structured sessions and export FIT workouts
- [ ] [#56](https://github.com/frangonf/corre-platano/pull/56) [`f32bb34d`](https://github.com/frangonf/corre-platano/compare/e97cdbd1aca15a24b607ff9d7a9aa7b239358f9b...f32bb34de8c4dff0772c3af500034bf1e2d571b1) · Explore training history and draft scenarios
- [ ] [#57](https://github.com/frangonf/corre-platano/pull/57) [`3ac52424`](https://github.com/frangonf/corre-platano/compare/f32bb34de8c4dff0772c3af500034bf1e2d571b1...3ac5242462307b0a84baba15f81d0d6ffd35e84a) · Verify backups before Pixel recovery

## Thu 17 Dec · Training integrity and calendar

### Acceptance tests

- [ ] T4.1 · Compare one week across Today, Progress, Calendar and permitted Coach evidence. Include skipped, unlinked, unrated, duplicate and other-sport sessions.
- [ ] T4.2 · Reconcile a manual or Health Connect entry with a FIT. Check notes, zero effort, shoes and plan links. Undo and retry. Conflicting edits must leave both originals unchanged.
- [ ] T4.3 · Exercise six-row months, year boundaries and DST. Edit, copy, move, repeat, undo and retry after a stale calendar revision. Confirm days off and key dates stay protected.
- [ ] T4.4 · Compare one workout planned on Sunday and recorded on Monday. Verify each week, all day labels and the event countdown on both sides of the boundary.
- [ ] T4.5 · Run the browser suite and review changes to snapshots. Check planner mutation reports for untested behavior and distinguish equivalent mutants.

### Review in order

- [ ] [#58](https://github.com/frangonf/corre-platano/pull/58) [`15813f39`](https://github.com/frangonf/corre-platano/compare/3ac5242462307b0a84baba15f81d0d6ffd35e84a...15813f3984ac9312013581d35d3017c4bff7b888) · Align journal totals and Coach baselines
- [ ] [#59](https://github.com/frangonf/corre-platano/pull/59) [`d4fb5639`](https://github.com/frangonf/corre-platano/compare/15813f3984ac9312013581d35d3017c4bff7b888...d4fb56399c191735d237838de03395e9efb23773) · Make the training month usable on phones and desktop
- [ ] [#60](https://github.com/frangonf/corre-platano/pull/60) [`2b085c09`](https://github.com/frangonf/corre-platano/compare/d4fb56399c191735d237838de03395e9efb23773...2b085c0914bea1d673f44d7c7ada12dc427790c3) · Protect journal totals and planner retries
- [ ] [#67](https://github.com/frangonf/corre-platano/pull/67) [`c2db14d0`](https://github.com/frangonf/corre-platano/compare/2b085c0914bea1d673f44d7c7ada12dc427790c3...c2db14d0d1d4f8e58fecbfa2c3d98a0f553cfe97) · Generate journal and planner cases and probe mutations
- [ ] [#68](https://github.com/frangonf/corre-platano/pull/68) [`71557e71`](https://github.com/frangonf/corre-platano/compare/c2db14d0d1d4f8e58fecbfa2c3d98a0f553cfe97...71557e710a1565b6348ecf28101712583dad542b) · Check responsive workflows and localize calendar dates
- [ ] [#69](https://github.com/frangonf/corre-platano/pull/69) [`0c43caab`](https://github.com/frangonf/corre-platano/compare/71557e710a1565b6348ecf28101712583dad542b...0c43caab348842f467e8520bd8c160e3135ad99f) · Review unrecorded sessions and plan the next week
- [ ] [#70](https://github.com/frangonf/corre-platano/pull/70) [`39cf1413`](https://github.com/frangonf/corre-platano/compare/0c43caab348842f467e8520bd8c160e3135ad99f...39cf1413281bd6a80f3ec33c85da769f6ad96b89) · Prioritize the next training action and simplify weekly review
- [ ] [#71](https://github.com/frangonf/corre-platano/pull/71) [`52237021`](https://github.com/frangonf/corre-platano/compare/39cf1413281bd6a80f3ec33c85da769f6ad96b89...5223702194e5798a1c89c98bac0b871c3dcd9aba) · Review imported workouts and link plans with undo
- [ ] [#72](https://github.com/frangonf/corre-platano/pull/72) [`b24b1d5d`](https://github.com/frangonf/corre-platano/compare/5223702194e5798a1c89c98bac0b871c3dcd9aba...b24b1d5d4f0edd0c5fca510459e97f6702a1215b) · Edit move copy and repeat sessions from the month agenda
- [ ] [#73](https://github.com/frangonf/corre-platano/pull/73) [`de0bfa39`](https://github.com/frangonf/corre-platano/compare/b24b1d5d4f0edd0c5fca510459e97f6702a1215b...de0bfa39601dbbae79f9ef4ffac99c241f0f63b9) · Adapt weekly reviews to saved days off and key dates
- [ ] [#74](https://github.com/frangonf/corre-platano/pull/74) [`9c975adc`](https://github.com/frangonf/corre-platano/compare/de0bfa39601dbbae79f9ef4ffac99c241f0f63b9...9c975adc71aa74ed25f3f84afc96ba52cc6d614a) · Reconcile imported workouts with existing log entries

## Fri 18 Dec · Performance, final review and decision

### Acceptance tests

- [ ] T5.1 · On the Moto G85, time cold launch, import, activity list, summary, chart, map replay and Coach. Record build, library size, memory, frame timing and any ANR or crash.
- [ ] T5.2 · On a disposable signed installation test upgrade, backup recovery and signing-key recovery. Confirm older builds never open the upgraded library.
- [ ] T5.3 · Check plan exceptions across Today, editor and Coach. Check current sharing permissions and cited follow-up evidence. Verify acceptance alone never counts as completion.
- [ ] T5.4 · Revisit week totals, missing records, countdowns and phase boundaries. Compare the week against the original plan. Record real usability problems.
- [ ] T5.5 · Recheck live main, all PR heads, reviews and CI. Rerun verification on the exact candidate after fixes. Decide whether to extend the freeze. Keep blocked tests open.

### Review in order

- [ ] [#75](https://github.com/frangonf/corre-platano/pull/75) [`e028e10a`](https://github.com/frangonf/corre-platano/compare/9c975adc71aa74ed25f3f84afc96ba52cc6d614a...e028e10abd4fcf9a20d2d9c03aae4b33da250885) · Defer map rendering and offload library reads
- [ ] [#76](https://github.com/frangonf/corre-platano/pull/76) [`4fd94ccd`](https://github.com/frangonf/corre-platano/compare/e028e10abd4fcf9a20d2d9c03aae4b33da250885...4fd94ccd6b4195e9358ae18a684320a967d70612) · Apply saved schedule rules to Today, edits and Coach
- [ ] [#77](https://github.com/frangonf/corre-platano/pull/77) [`677cb1e3`](https://github.com/frangonf/corre-platano/compare/4fd94ccd6b4195e9358ae18a684320a967d70612...677cb1e3ba16edcc181d7d17f7b5ebd62bc6617b) · Explain weekly plan outcomes and prioritize possible matches
- [ ] [#78](https://github.com/frangonf/corre-platano/pull/78) [`c06874df`](https://github.com/frangonf/corre-platano/compare/677cb1e3ba16edcc181d7d17f7b5ebd62bc6617b...c06874df6975dcc9820dd9755a9af774ae4385b8) · Follow accepted plan changes with consented evidence
- [ ] [#79](https://github.com/frangonf/corre-platano/pull/79) [`b0b42f40`](https://github.com/frangonf/corre-platano/compare/c06874df6975dcc9820dd9755a9af774ae4385b8...b0b42f40a4251987784d153594eaeb7281b57ea7) · Show week volume, phases and conflicts in month view

## Findings and decision

Copy the row for each finding or blocked check. Include the tested SHA and build type in every retest.

| Test or PR | Build and device | Expected | Observed | Risk or blocker | Fix and retest |
| ---------- | ---------------- | -------- | -------- | --------------- | -------------- |
|            |                  |          |          |                 |                |

**Decision pending.** Record the candidate SHA, outstanding blockers, accepted exceptions and owner decision in the [S8 verification record](S8-integrated-personal-release.md). The end of review week does not lift the freeze automatically.
