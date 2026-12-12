# Developer quickstart

This tutorial takes you from a clean checkout to running CorrePlatano locally, importing a synthetic FIT activity, and passing the local verification suite. For the review candidate, [confirm the frozen checkout](../how-to/review-frozen-stack.md#1-confirm-the-build) first. Use a disposable test library. Opening an older library can upgrade it to schema 13.

## Prerequisites

Install these two tools before starting:

- [mise](https://mise.jdx.dev/) (manages Node, pnpm, Rust, `uv`, Java, Android tools, `dagger`, `maestro`, `hk`, `shellcheck`, `actionlint`, `zizmor`, and `go-pmtiles`).
- Python 3.9 or later (`python3`) for synthetic FIT fixture generation and tests.

On Apple Silicon macOS and Debian/Ubuntu Linux, the pinned toolchain installs directly. On Intel macOS, some pinned tools are unavailable.

## 1. Trust and install the pinned toolchain

From the repository root, install the pinned tools, JavaScript/Rust dependencies, and git hooks:

```bash
mise trust
mise install
mise run install
mise run hooks:install
```

If you are on Debian or Ubuntu Linux, also install the system libraries required by the Tauri desktop shell:

```bash
mise run setup:linux
```

## 2. Launch the application

Start the Tauri desktop development shell:

```bash
mise run dev
```

You should see the CorrePlatano window open with five bottom-navigation destinations: **Today**, **Activities**, **Plan**, **Coach**, and **Settings**.

_(If you only need fast React layout feedback in a browser without Rust commands, run `mise run dev:web` instead.)_

## 3. Import the synthetic test workout

1. Open the **Activities** tab.
2. Select **Import FIT**.
3. Pick `src-tauri/tests/fixtures/synthetic-activity.fit` from the repository tree.
4. Once the import finishes, select **View activity** on the new entry to inspect its summary, laps, metrics card, and chart.

## 4. Verify your environment

Stop the dev shell (`Ctrl+C`) and run the complete local check suite:

```bash
mise run verify
```

This runs formatting checks, Oxlint, Clippy, actionlint, zizmor, TypeScript type-checking, frontend/tooling/fixture/Rust test suites, and the web and desktop builds. The [browser suite](../how-to/test-training-regressions.md#browser-checks) runs separately. The containerized `mise run ci:dagger` project check also runs `pnpm audit -r`.

## Next steps

- Set up mobile testing with [Set up Android SDK & Pixel AVD](../how-to/set-up-android-and-avd.md).
- Look up every available task in [Mise tasks, env vars & probe specs](../reference/mise-tasks-and-env.md).
- Read [Architecture & ownership](../explanation/architecture.md) to understand why Rust owns persistence, metrics, and AI calls.
