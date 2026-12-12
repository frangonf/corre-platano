# Review the frozen app and its stacked PRs

Use this procedure for the [14–18 December review](../../specs/evidence/review-week-2026-12-14.md). The aim is to find blockers in the integrated app while each change still has a small, reviewable diff. Keep feature work, unrelated refactors and routine dependency changes outside this candidate. Leave all PRs in draft and unmerged.

## 1. Confirm the build

Save a private working copy of the checklist. The review documents live above the frozen app in the PR stack. Keep them available while you test.

From the repository root, compare the code you intend to run with the pinned commit.

```sh
candidate=b0b42f40a4251987784d153594eaeb7281b57ea7
git status --short --branch
git rev-parse HEAD
git diff --name-only "$candidate" HEAD
```

For reproducible evidence, use a clean checkout at the exact candidate. If your working branch differs, keep it intact and prepare a separate checkout in a new directory.

```sh
git worktree add --detach ../corre-platano-review-b0b42f4 "$candidate"
cd ../corre-platano-review-b0b42f4
git rev-parse HEAD
```

Follow the [developer setup](../tutorials/getting-started.md) in that checkout. A separate checkout can still open the same installed library. **Use a disposable test profile or installation.** [Back up and check the existing library](export-and-restore.md) before any upgrade. Keep a copy that the previous build can open.

## 2. Establish the baseline

Run the local checks below. [Browser setup and mutation runs](test-training-regressions.md) are separate from the default suite.

```sh
mise run verify
mise run test:browser
```

Record the SHA, OS, build type, fixture, outcome and any skips. Compare with the [existing evidence](../../specs/evidence/S8-integrated-personal-release.md#frozen-candidate). GitHub also runs the Dagger project check with the dependency audit. A clean merge simulation alone cannot establish that the resulting build works.

## 3. Review the diffs from the bottom up

1. Start at #21. Follow the checklist in order, even when PR numbers skip. Use the fixed comparison beside each PR to inspect only the changes relative to its parent at freeze time.
2. Check the live PR's base and head. If either moved, record both SHAs and inspect the new diff before carrying over a review. For example, inspect the top app PR with `mise exec -- gh pr view 79 --json baseRefName,baseRefOid,headRefOid,isDraft,reviewDecision` and `mise exec -- gh pr checks 79`.
3. Check behavior, failure handling and regression tests together. Look for lost originals, changes to recorded totals, stale writes, unexpected sharing and missing translations. Exercise the day's scenarios on the integrated candidate.
4. Record blocked checks separately from failed ones. Link sanitized evidence to the affected PR and test ID. Keep raw logs, health records, routes, screenshots of private data and keys out of GitHub.

## 4. Separate emulator and phone evidence

- On the [disposable Pixel 9/API 36 emulator](set-up-android-and-avd.md), run `mise run test:android:avd:archives`. This clears test app data. Verify the imported workout returns after recovery.
- On the Moto G85, use the [signed upgrade procedure](sign-android.md) and [measure the installed app](deploy-and-debug-android.md#measure-responsiveness). Never run Pixel Maestro flows on the phone. Keep ADB connectivity unchanged.
- Complete the [personal acceptance script](../../specs/MVP-plan.md#personal-acceptance-script) over a training cycle. Record unavailable signing, device, model or second-peer checks as blocked. Only use personal data with the owner's permission.

## 5. Handle failures and decide whether to extend the freeze

Stop promotion for data loss, incorrect training totals, permission leaks, failed recovery, reproducible crashes or unusable core flows. Capture the smallest reproducible case. For a confirmed blocker, add a focused regression test and isolate the fix. Preserve the original SHA and identify any replacement candidate explicitly. Recheck affected downstream diffs and rerun the relevant journeys and full gates on that exact revision.

At the end of the week, compare the findings with the [S8 acceptance criteria](../../specs/TODO.md#s8--integrated-personal-release). Record unresolved risks and any explicit owner exceptions. Keep the freeze in place pending the owner's decision. Completing the review does not authorize merging or distribution.
