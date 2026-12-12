# Test training regressions

Use synthetic data for every check. The default tests run deterministic generated examples alongside the hand-written planner and training cases.

## Fast checks

```sh
mise exec -- pnpm exec vitest run src/features/planner
mise exec -- cargo test --manifest-path src-tauri/Cargo.toml --locked --lib insights::tests
mise exec -- cargo test --manifest-path src-tauri/Cargo.toml --locked --test integration mixed_journal
```

The journal fixture combines a 40-minute FIT run, a pending second recording and a 30-minute walk. Removing the accepted run leaves 30 minutes. Restoring it returns the total to 70. Zero effort on the walk must stay distinguishable from missing effort on the run.

The generated cases use fixed seeds. When a generator shrinks a failure, add its smallest example as a regression test before changing the implementation.

## Mutation checks on demand

```sh
mise run test:mutations:web
# One-time installation for the optional Rust check
mise exec -- cargo install cargo-mutants --version 27.1.0 --locked
mise run test:mutations:rust
```

Stryker runs the focused planner tests against workout timing, rescheduling and block generation. Its sandbox only needs the frontend files and Vite aliases. The normal typecheck handles the project references separately. Read the console summary or `reports/mutation/planner.json`.

The Rust check targets the inclusive date, positive duration, active week and median eligibility boundaries. It builds a disposable copy under `.cache/mutants` using Git's file selection, so ignored Android output stays out. New files must pass the repository allowlist. Check `src-tauri/mutants.out/missed.txt` and the per-case logs. Allow time for a cold Rust build.

For each survivor, look for a valid input where the result differs. Assert that result in the smallest relevant test. Record equivalent mutations separately. Timeouts and build failures need investigation before drawing conclusions about test quality. The mutation runs stay outside ordinary pull request checks.
