# CorrePlatano documentation

**Reviewing the frozen build?** [Run the review](how-to/review-frozen-stack.md) with the [14–18 December checklist](../specs/evidence/review-week-2026-12-14.md). [Check the evidence](../specs/evidence/S8-integrated-personal-release.md#frozen-candidate) before deciding what still needs testing.

## Tutorials

Start here to learn the app by doing one task at a time.

- [Set up a development copy and import a synthetic run](tutorials/getting-started.md)
- [Import and inspect your first workout](tutorials/first-run-and-import.md)
- [Plan a walk and compare it with your journal](tutorials/plan-a-week.md)

## How-to guides

### Training and data

- [Import from a folder, GPX, TCX or Health Connect and resolve duplicates](how-to/manage-workouts.md)
- [Record a run or walk with an Android phone](how-to/record-on-android.md)
- [Inspect recorded running efforts](how-to/running-performances.md)
- [Adjust a training week, protect dates and edit phases](how-to/adjust-training-week.md)
- [Keep a private daily check-in and review comparable observations](how-to/daily-check-in.md)
- [Configure OpenCode Go, review evidence or ask another model](how-to/configure-opencode-go-coach.md)
- [Export, check a backup, restore or sync with another device](how-to/export-and-restore.md)
- [Prepare and verify offline maps](how-to/prepare-and-verify-offline-maps.md)

### Development and testing

- [Review a frozen stack](how-to/review-frozen-stack.md)
- [Test training regressions, mutations and browser snapshots](how-to/test-training-regressions.md)
- [Set up the Android SDK and disposable Pixel emulator](how-to/set-up-android-and-avd.md)
- [Deploy, debug and profile Android](how-to/deploy-and-debug-android.md)
- [Test the Android Coach probe](how-to/test-the-coach-probe.md)
- [Sign and recover an Android release](how-to/sign-android.md)
- [Distribute to invited Firebase testers](how-to/distribute-to-firebase-testers.md)

## Reference

Look up exact behavior, limits and commands.

- [Calendar dates, journal totals and review outcomes](reference/training-calendar.md)
- [Metric formulas, versions and eligibility](reference/metrics-and-zones.md)
- [Offline map data and attribution](reference/map-data.md)
- [Mise tasks, environment variables and probe specifications](reference/mise-tasks-and-env.md)
- [Paraglide messages, locales and UI vocabulary](reference/ui-copy-registry.md)

## Explanation

- [Why a plan, a recording and a journal entry can disagree](explanation/training-evidence.md)
- [Why Rust owns training data and calculations](explanation/architecture.md)
- [What stays local and what you can share](explanation/local-first-and-ai-privacy.md)
- [Why Pixel tests and physical phone checks answer different questions](explanation/android-testing-and-security.md)

## Engineering records

The [implementation tracker](../specs/TODO.md#current-snapshot) owns delivery status. The [PRD](../specs/CorrePlatano.md), [MVP plan](../specs/MVP-plan.md) and [risk review](../specs/MVP-review.md) preserve the original requirements and acceptance criteria. Consult [decisions](../specs/decisions/), [test records](../specs/evidence/) and the [development guide](../AGENTS.md) for technical work.

This index follows [Diátaxis](https://diataxis.fr/). Choose a tutorial to learn, a how-to guide to complete a task, reference to look up a fact or explanation to understand a decision.
