# S5 planner and journal contracts

Status: accepted for S5 implementation  
Product requirement: CP-10

**12 December 2026 update.** For the December 2026 candidate, see the [calendar reference](../../docs/reference/training-calendar.md) for protected dates and phases through schema 13. S33 adds [reconciliation after import](../../docs/how-to/manage-workouts.md#combine-an-existing-recording-with-a-log-entry). It keeps the imported identity and can transfer compatible annotations and plan links. Later edits can block undo. The S5 replacement procedure below applies to a new file.

## Purpose

CorrePlatano provides a useful local planner without requiring an AI provider. The later coach may propose the same validated mutations, but it does not receive a separate write path. Rust and SQLite remain authoritative for plans, journal entries, links, derived targets, comparisons, revisions, and undo.

## Navigation and calendar

- The primary navigation item is **Plan**, replacing **Progress**.
- Plan opens on **Calendar** and retains **Progress** as its second tab.
- Calendar weeks begin on Monday. The initial view is month; the last month/week view and selected date are remembered locally.
- Month is a compact grid with a selected-day agenda. Week is a mobile-first seven-day list with explicit previous/next controls, including open days rather than an hourly grid. The selected date is shared with the plan editor, journal and template form. Arrow keys move by day or week, Home and End select week boundaries, and Page Up and Page Down move by month. Hold Shift to move by year.
- React uses local calendar dates and a seven-column grid. Drag-and-drop is disabled. Moving a plan is an explicit accessible date action routed through Rust.
- The calendar query projects every active, non-removed import cleared of pending duplicates and every active unreplaced manual activity in range as an actual event on its authoritative local date. This projection never creates a plan or link; linking remains explicit. Recorded, manual, and planned events have distinct presentation, unavailable duration or distance remains absent rather than becoming zero, and recorded cards in the weekly list and selected-day agenda open the existing activity detail route.
- Plan dates are stable local `YYYY-MM-DD` values. Time is optional. Untimed plans appear as **Any time** and use date-only calendar events. Timed events are projected in the library timezone without changing the stored local date or time.
- Today may show upcoming planned sessions, but passing a date never changes plan status.

## Canonical workout model

A plan owns one workout definition containing an ordered list of blocks:

- A normal block contains exactly one step.
- A repeat block contains one or more ordered steps and a repeat count from 2 through 50.
- Repeats are one level only; nested groups and recurring plan series are not supported.
- A plan contains at most 30 authored steps.
- Each step has a role (`warmup`, `work`, `recovery`, or `cooldown`), exactly one positive duration-seconds or distance-metres target, and at most one optional bounded pace, heart-rate, or heart-rate-zone target.
- Rust derives total target duration and distance from the ordered steps and repeats. There are no independently editable headline totals.
- The simple editor creates one work step. “Add workout structure” edits the same model rather than creating an alternative representation.

Plans have `planned`, `completed`, `skipped`, or `cancelled` status. The first actual link marks a plan completed. Dates do not imply completion or skipping.

## Revisions, idempotency, and batches

- Every mutable plan, template, manual activity, and planning context exposes a row revision.
- Calendar mutations compare both the caller's calendar revision and relevant row revision.
- Retrying an idempotency key with the exact request returns the stored response. Reusing it for different input fails.
- A weekly batch has a caller-owned batch ID, one expected calendar revision, and up to 31 validated date-specific changes. It commits once or not at all and increments the calendar revision once.
- The future coach must use the same atomic batch contract. S5 does not implement recurring-series semantics.

## Templates and copies

- Templates store name, title, sport, notes, target RPE, and workout blocks.
- Templates exclude date, time, status, and actual links.
- Applying a template creates an independent snapshot; later template edits cannot rewrite the plan.
- Copying requires a different date, creates a fresh plan identity, resets status to planned, and omits actual links.

## Actual links and comparison

- One plan may link multiple actual activities. One actual activity may link at most one plan.
- Linking is always explicit and completes the plan. Unlinking the last actual returns it to planned; no suggestion auto-links.
- Suggestions consider unlinked activities of the same sport on the same date first, then within one day, ordered by target closeness where comparable facts exist.
- Initial comparison sums whole-activity duration and distance. It does not infer step-to-lap correspondence.
- Missing actual duration or distance remains missing. A missing fact does not become zero; counts and deltas expose incompleteness.

## Manual journal activities

A basic manual activity stores sport, local date, positive duration, optional local time, distance, session RPE, note, shoe, and plan link.

- It may contribute to plan comparison and the separate session-RPE load series.
- [Calendar goals v2](./training-baseline.md) include logged distance and time with missing measurements flagged. Achievements and shoe mileage remain import-only. A manual entry marks the heart-rate series incomplete without contributing a measured heart-rate load.
- It is presented as `origin: manual` so consumers cannot mistake it for recorded data.

## Replace with FIT

**Replace with FIT** is one atomic, idempotent, session-aware mutation:

- The chosen FIT session adopts the manual activity's stable activity ID.
- Journal note, session RPE, shoe assignment, and plan link survive.
- The immutable FIT original and all decoded source sessions are retained.
- Other sessions in the same file become normal imported activities.
- A source session already attached to another activity cannot be reused.
- The manual row remains as reversible history but is hidden while replaced.
- Undo removes the replacement activity identities, restores the manual row, and preserves the immutable original/source data for a later explicit replacement.

## Undo and conflict behavior

Planner idempotency records form a bounded persistent mutation history contract. Supported inverses are validated against expected row revisions. Create, batch create, edit/move/status, delete, link, unlink, manual logging, and Replace with FIT have conflict-safe inverse changes. A conflicting later edit prevents the inverse rather than overwriting newer work. UI offers immediate undo after supported mutations.

Undo never alters FIT source facts or deletes retained originals.

## Planning context and pressure boundaries

Availability entries, key dates, preferences, and constraints are stored locally with revision checks. They are useful without AI and form structured context for a later coach.

S5 has no planner notifications, streaks, guilt language, recurring-series engine, or automatic status/link decisions.

## Presentation boundary

The grid receives projected events only. It shows counts for the displayed month, excluding adjacent dates. A completed plan with a linked same-day result has one marker per logged activity. Both records remain in the agenda. React calls typed Tauri commands and refreshes native results after mutations.
