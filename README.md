# CorrePlatano 🍌👟

> Stravan't: local-first running/walking analysis, planning, offline maps and BYOK coaching.

CorrePlatano is a personal, local-first training app for running and walking workouts. The MVP ingests FIT files, computes deterministic sports metrics locally in Rust, renders interactive uPlot charts and offline Galicia PMTiles maps, tracks goals and gear, plans sessions, and connects to an OpenCode Go BYOK coach grounded in your imported history.

The application runs on **Tauri v2 + Rust, React + TypeScript + Vite, Tailwind CSS + shadcn/ui, SQLite (`rusqlite`), and `rig-core`**. Development is in **S8 (integrated personal release)**: S0–S7 are closed, public tests run against synthetic FIT fixtures in [`src-tauri/tests/fixtures/`](./src-tauri/tests/fixtures/), and real workout history stays outside the public Git snapshot.

## Roadmap preview through S15

The draft stack adds weekly reviews, timed GPX and TCX imports, optional folder discovery, training patterns, a route atlas, training blocks, annual recaps and private workout cards. Choose English, Spanish or Galician in Settings. See [encrypted backup and nearby workout sync](./docs/how-to/export-and-restore.md), [local llama.cpp and optional OpenRouter](./docs/how-to/configure-opencode-go-coach.md#ask-a-different-model) and [remaining acceptance work](./specs/TODO.md).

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

User and developer documentation lives in [`docs/`](./docs/README.md) and follows [Diátaxis](https://diataxis.fr/):

- **Tutorials:** Guided onboarding in [Developer quickstart](./docs/tutorials/getting-started.md) and [First run and FIT import](./docs/tutorials/first-run-and-import.md).
- **How-to guides:** Task recipes for [Android setup](./docs/how-to/set-up-android-and-avd.md), [device deployment](./docs/how-to/deploy-and-debug-android.md), [offline maps](./docs/how-to/prepare-and-verify-offline-maps.md), and [OpenCode Go setup](./docs/how-to/configure-opencode-go-coach.md) (see [`docs/`](./docs/README.md) for all guides).
- **Reference:** Lookup tables for [mise tasks and env vars](./docs/reference/mise-tasks-and-env.md), [map archives and licenses](./docs/reference/map-data.md), and [metric formulas](./docs/reference/metrics-and-zones.md).
- **Explanation:** Design rationale in [architecture](./docs/explanation/architecture.md), [Android testing and security](./docs/explanation/android-testing-and-security.md), and [local-first AI privacy](./docs/explanation/local-first-and-ai-privacy.md).

Engineering specs, phase contracts, acceptance records, and the active S8 checklist live in [`specs/`](./specs/TODO.md) (see also [`CorrePlatano.md`](./specs/CorrePlatano.md), [`MVP-plan.md`](./specs/MVP-plan.md), and [`MVP-review.md`](./specs/MVP-review.md)). Current brand assets are in [`public/brand/`](./public/brand/) and [`icon-manifest.json`](./icon-manifest.json).

## Contributing

Follow [AGENTS.md](./AGENTS.md), keep changes focused, and include verification results in your pull request. Fran González maintains the project; use the repository **Issues** tab for questions and bug reports, and GitHub Security Advisories (Private Vulnerability Reporting) for security issues.

## License

Application source is licensed under [MIT](./LICENSE). See [Offline map data](./docs/reference/map-data.md) for bundled basemap and terrain licenses.
