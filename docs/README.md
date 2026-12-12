# CorrePlatano documentation

This documentation follows [Diátaxis](https://diataxis.fr/) and is organized by what you need right now:

| Quadrant          | Purpose                                                             | Documents                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tutorials**     | Guided, repeatable lessons to go from zero to a working result.     | [Developer quickstart](./tutorials/getting-started.md) · [First run and FIT import](./tutorials/first-run-and-import.md)                                                                                                                                                                                                                                                                                                                           |
| **How-to guides** | Step-by-step directions to solve a specific task or problem.        | [Set up Android SDK & Pixel AVD](./how-to/set-up-android-and-avd.md) · [Deploy & debug on Android](./how-to/deploy-and-debug-android.md) · [Distribute to Firebase testers](./how-to/distribute-to-firebase-testers.md) · [Prepare & verify offline maps](./how-to/prepare-and-verify-offline-maps.md) · [Test the Android coach probe](./how-to/test-the-coach-probe.md) · [Configure OpenCode Go coach](./how-to/configure-opencode-go-coach.md) |
| **Reference**     | Accurate lookup tables, commands, formulas, and pinned asset specs. | [Offline map data](./reference/map-data.md) · [Mise tasks, env vars & probe specs](./reference/mise-tasks-and-env.md) · [Metrics, formulas & eligibility](./reference/metrics-and-zones.md) · [UI copy & message registry](./reference/ui-copy-registry.md)                                                                                                                                                                                        |
| **Explanation**   | Design rationale, boundaries, trade-offs, and mental models.        | [Architecture & ownership](./explanation/architecture.md) · [Android testing & security model](./explanation/android-testing-and-security.md) · [Local-first storage & AI privacy](./explanation/local-first-and-ai-privacy.md)                                                                                                                                                                                                                    |

## Engineering specs and delivery records

Point-in-time product planning, phase architectural contracts, and QA verification logs live outside Diátaxis in [`specs/`](../specs/):

- **Product scope:** [CorrePlatano PRD](../specs/CorrePlatano.md)
- **Delivery history & acceptance:** [MVP plan](../specs/MVP-plan.md)
- **Correctness risks:** [MVP review](../specs/MVP-review.md)
- **Current status:** [Implementation tracker](../specs/TODO.md)
- **Phase contracts & evidence:** [`specs/decisions/`](../specs/decisions/) and [`specs/evidence/`](../specs/evidence/)
- **Agent development rules:** [AGENTS.md](../AGENTS.md)
