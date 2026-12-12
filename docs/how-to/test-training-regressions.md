# Test training regressions

Use synthetic data for every check. The default tests run deterministic generated examples alongside the hand-written planner and training cases.

## Fast checks

```sh
mise exec -- pnpm exec vitest run src/features/planner src/features/today
mise exec -- cargo test --manifest-path src-tauri/Cargo.toml --locked --lib insights::tests
mise exec -- cargo test --manifest-path src-tauri/Cargo.toml --locked --test integration mixed_journal
```

The journal fixture combines a 40-minute FIT run, a pending second recording and a 30-minute walk. Removing the accepted run leaves 30 minutes. Restoring it returns the total to 70. Zero effort on the walk must stay distinguishable from missing effort on the run.

The generated cases use fixed seeds. When a generator shrinks a failure, add its smallest example as a regression test before changing the implementation.

## Calendar, journal and coach changes

Run the following checks after changing how sessions count, how plans move or how accepted coach changes are tracked.

```sh
mise exec -- cargo test --manifest-path src-tauri/Cargo.toml --locked --test integration -- planner:: storage::
mise exec -- cargo test --manifest-path src-tauri/Cargo.toml --locked --test coach_plan_lineage
mise exec -- cargo test --manifest-path src-tauri/Cargo.toml --locked --lib -- review::tests planner::weeks::
```

Compare the [calendar rules](../reference/training-calendar.md) against the results. Include a target and a linked activity on different dates, a protected day and a stale undo. For integrated acceptance, follow the [review procedure](review-frozen-stack.md).

## Mutation checks on demand

```sh
mise run test:mutations:web
# One-time installation for the optional Rust check
mise exec -- cargo install cargo-mutants --version 27.1.0 --locked
mise run test:mutations:rust
```

Stryker runs the focused planner tests against workout timing, rescheduling and block generation. Its sandbox only needs the frontend files and Vite aliases. The normal typecheck handles the project references separately. Read the console summary or `reports/mutation/planner.json`.

Select test files through `ignorePatterns` in `stryker.config.json`. With the pinned Stryker and Vitest runner, setting `testFiles` activates mutations after imports. This can report false survivors for values created when a module loads, such as the initial workout timer.

The Rust check targets the inclusive date, positive duration, active week and median eligibility boundaries. It builds a disposable copy under `.cache/mutants` using Git's file selection, so ignored Android output stays out. New files must pass the repository allowlist. Check `src-tauri/mutants.out/missed.txt` and the per-case logs. Allow time for a cold Rust build.

For each survivor, look for a valid input where the result differs. Assert that result in the smallest relevant test. Record equivalent mutations separately. Timeouts and build failures need investigation before drawing conclusions about test quality. The mutation runs stay outside ordinary pull request checks.

## Browser checks

On Linux with the Chromium system libraries installed, run the following after installing the locked project dependencies.

```sh
mise exec -- pnpm exec playwright install --only-shell chromium
mise run test:browser
```

GitHub runs this check alongside the project checks. The browser opens the production build on loopback with a fixed date, a test-only Inter font and synthetic Tauri responses. Unexpected commands, external requests, JavaScript errors and horizontal page overflow fail the tests. The calendar also checks touch height and keyboard focus across New Year.

Review the actual and difference images in `reports/browser`. On GitHub, failed screenshot checks save the same images in the `browser-diffs` artifact for three days.

For an intentional design change, rebuild and update the affected references only. For example, to accept a reviewed change to the Galician month, run the following and inspect the resulting PNG before committing it.

```sh
mise exec -- pnpm exec playwright test --grep "calendar in gl" --update-snapshots=changed
```

Keep fixtures synthetic. Actual Android rendering, native document pickers, device accessibility and signed upgrades still require installed-app checks.
