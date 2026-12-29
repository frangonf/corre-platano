# CorrePlatano 🍌👟

CorrePlatano is a personal running and walking journal. Import a watch recording, inspect your pace and laps, plan the week and compare what you did with what you planned. Training data lives on your device. The journal, charts, planner and installed Galicia maps work offline. English, Spanish and Galician are available in Settings.

**Feature freeze · 12 December 2026.** [Draft #79](https://github.com/frangonf/corre-platano/pull/79) at [`b0b42f4`](https://github.com/frangonf/corre-platano/commit/b0b42f40a4251987784d153594eaeb7281b57ea7) is the combined app for review. Keep the stack unmerged. [Review week](./specs/evidence/review-week-2026-12-14.md) runs 14–18 December. [S8 release acceptance](./specs/TODO.md#current-snapshot) remains open, including Android performance and signed upgrade testing.

**Before opening an existing library**, [make and check a backup](./docs/how-to/export-and-restore.md). The frozen candidate uses SQLite schema 13. The S39 interval review drafts upgrade the library to schema 14. S40 uses schema 15 for method-specific training load seeds and schema 16 for private daily check-ins. S41 uses schema 17 to remember saved Health Connect sessions. Previous load seeds stay unassigned until you re-enter them for a specific method. Older builds cannot open an upgraded library.

## Start using the app

- [Import a workout](./docs/tutorials/first-run-and-import.md) or [plan a walk](./docs/tutorials/plan-a-week.md) without a key or heart-rate profile.
- [Review possible duplicates](./docs/how-to/manage-workouts.md), [adjust the week](./docs/how-to/adjust-training-week.md) or [check how training counts](./docs/reference/training-calendar.md).
- [Connect Coach](./docs/how-to/configure-opencode-go-coach.md) with your own OpenCode Go key. Optional standalone questions use a separate llama.cpp server or OpenRouter. The app includes no model runtime.

## Quickstart

Install [mise](https://mise.jdx.dev/) and Python 3.9 or later (`python3`) first. Mise installs the pinned toolchain (supported on Debian/Ubuntu Linux and Apple Silicon macOS), and Python runs synthetic FIT generation and its tests.

```bash
mise trust
mise install
mise run install
mise run hooks:install
```

On Debian or Ubuntu Linux, install the desktop and emulator system packages once:

```bash
mise run setup:linux
```

Launch the desktop app or run the full local verification suite:

```bash
mise run dev        # Tauri desktop shell (use dev:web for browser UI only)
mise run verify     # Local format, lint, typecheck, tests, and desktop build
mise run ci:dagger  # Containerized CI checks used by the GitHub Actions project job (includes pnpm audit -r)
```

## Documentation

The [documentation index](./docs/README.md) organizes tutorials, task guides, reference and explanations. For the freeze, use [the review procedure](./docs/how-to/review-frozen-stack.md) and [the verification record](./specs/evidence/S8-integrated-personal-release.md#frozen-candidate).

## Contributing

Follow [AGENTS.md](./AGENTS.md), keep changes focused, and include verification results in your pull request. Fran González maintains the project; use the repository **Issues** tab for questions and bug reports, and GitHub Security Advisories (Private Vulnerability Reporting) for security issues.

## License

Application source is licensed under [MIT](./LICENSE). See [Offline map data](./docs/reference/map-data.md) for bundled basemap and terrain licenses.
