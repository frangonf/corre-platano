# S4 — Tracking and motivation

Status: accepted for CP-09 implementation.

## Goals and history

- Goals are effective-dated recurring calendar goals. Each goal has one sport, one weekly/monthly/annual cadence, and either a recorded-distance or FIT timer-duration target.
- Running and walking are always separate scopes. Other normalized sports can have their own goals and never contribute to running or walking.
- Distance goals sum recorded selected-source `distance_m`; duration goals sum recorded selected-source `timer_seconds`. Missing values remain missing and are counted in the period completeness label rather than estimated or converted to zero.
- A goal revision starts after its prior version and leaves prior period targets reproducible. Archiving ends the active goal. The UI states that imported activities may not represent complete training history.

## Achievements and celebration

- Running and walking achievements remain separate. The catalogue distinguishes recorded FIT laps, calculated fixed-duration efforts, and eligible calculated rolling-distance efforts.
- Every result exposes the source activity, origin, definition, and method version. Ineligible or missing distance cannot become an achievement.
- Celebration is deliberately restrained: achievement cards use a small “Nice work” treatment. There are no transient bulk-import celebrations, streaks, guilt language, penalties, or notification pressure.

## Comparisons and route groups

- Saved comparisons retain two to four ordered stable activity IDs. Rust returns recorded distance, timer time, recorded-input pace, and deltas against the first selected activity; missing pairs produce unavailable deltas.
- Manual route groups are owner-named many-to-many activity collections. S4 performs no GPS matching or clustering.
- Removed activities remain members by stable ID but disappear from current comparison/group results until restored.

## Shoes

- Every shoe starts at exactly 0 km. There is no starting-mileage field.
- A non-archived shoe may optionally be the default for newly inserted activities. Changing the default never backfills or reassigns existing activities, and exact reimport never creates another assignment.
- Usage is only the sum of recorded selected-source distances for active, explicitly assigned activities. Missing distance contributes neither distance nor a fabricated zero-distance measured activity.
- Existing activity assignments may be changed or cleared. Archiving retains past assignments and usage, clears that shoe as the default, and prevents new assignments.
- Owner-set distance reminders are in-app context only and describe usage, not remaining shoe life.

## Removal and recalculation

- Removal is a reversible logical exclusion. Immutable FIT originals and source rows remain local; restoration returns the same activity identity.
- Removed activities are excluded from activity lists/details, daily metrics, goals, shoe totals, and achievements. Saved collections keep stable membership and repopulate on restoration.
- Exact reimport does not implicitly restore a removed activity.
- Tracking writes use the shared mutation gate, SQLite transactions, dataset-revision increments, and row revisions where mutable entities require optimistic conflict detection. Derived totals are queried from current selected-source state rather than stored as duplicate counters.
