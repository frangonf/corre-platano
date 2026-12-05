# S1 durable FIT library decisions

Updated: 2026-09-15
Status: accepted S1 contracts

This record fixes the ownership and recovery choices used by the S1 implementation. The PRD and MVP plan remain authoritative for scope.

## Time and source facts

- FIT-provided local time or UTC offset wins when it is present and valid.
- Otherwise the workspace timezone is `Europe/Madrid`; the chosen fallback is stored with each source session rather than implied later.
- Original UTC timestamps, source summaries, source speed, raw cadence, nulls, and normalized raw field JSON remain available for reprocessing.
- Public tests use synthetic cases, including the shared FIT fixture at `src-tauri/tests/fixtures/synthetic-activity.fit`. Real files can be imported privately. Walking, pause, indoor, long-activity, and second-exporter real-device claims require additional evidence.

## Identity and transactions

- Exact original identity is lowercase SHA-256. Retained files use `<sha256>.fit`.
- A source session is identified by original SHA-256 plus its stable zero-based session ordinal.
- Every source session in one FIT is committed in one SQLite transaction and shares one retained original. There is no container activity that could double-count the file.
- Activity IDs remain stable when the owner changes among linked source sessions.
- Dataset and row revisions protect cache invalidation and optimistic note, RPE, and source-choice writes.
- `fitparser` is isolated behind the import adapter and versioned with the normalizer/profile version. CRC and structural validation happen before authoritative rows are committed.

## Duplicate behavior

- Exact SHA-256 reimports are no-ops and return the already linked active activities.
- Similar start time, sport, duration, and distance create a new activity marked for review. No measurements are automatically merged or blended.
- The simple review offers **Keep both separate** or **Same workout**. Linking the same workout preserves the original primary activity ID and retains both complete sources.
- Exactly one complete source is selected at a time. The owner may switch sources explicitly; samples, laps, and summaries are never combined across sources.
- Unresolved duplicate candidates are excluded from future aggregate totals. S1 itself does not introduce aggregate metrics.

## Imports and annotations

- One persistent bounded worker processes batch imports. Inputs are staged in application storage, each file gets an independent result, and cancellation is checked before commit.
- A process interruption returns running items to the queue and startup restarts queued jobs. Partial staging files are removed.
- S0 originals already present in application storage are discovered and queued once for adoption into SQLite.
- Notes are bounded local annotations. Session RPE is optional and accepts only whole CR-10 values from 0 through 10. Neither changes imported measurements.
- React treats SQLite/Rust as authoritative. TanStack Query v5 uses typed local IPC with `networkMode: "always"` and targeted invalidation; its cache is disposable.
- Receiving a FIT from the Android share sheet starts the same durable import job and routes to **Activities**, where saved activities and import results belong; it does not leave the owner on an unrelated prior screen.

## Navigation and screens

- The frontend uses TanStack Router v1 with a file-based generated route tree, chosen for typed links/params, validated search schemas, and first-class TanStack Query integration ahead of the S3–S7 screens.
- Hash history keeps deep links working inside the Tauri WebView. Screens: `/` home, `/activities` list, `/activities/$activityId` detail, and `/probes/{chart,map,coach}`.
- Route modules are thin wiring that export only `Route`; screens live in `src/features/`. This mirrors the thin-Tauri-command boundary and keeps route files lint-clean.
- Shareable UI state lives in the URL: the activity detail is a typed param deep link, and the list exposes a zod-validated `?sport=` filter. No screen-local state duplicates URL state.
- Routes preload on intent, loaders warm the TanStack Query cache through `ensureQueryData`, and each route declares pending/error components; automatic code splitting keeps probes and detail screens out of the initial WebView bundle.
- Android hardware back returns from a detail deep link to the library list, verified in the Pixel AVD journey.

## Portable replacement snapshot

- `.correplatano-backup` is a versioned ZIP containing a checksummed manifest, a SQLite online-backup image, and every retained original referenced by that database image.
- Creation is refused while FIT jobs are active. The archive excludes credentials, map packs, caches, staging data, temporary files, and other non-authoritative runtime state.
- Restore stages and validates format/schema versions, entry paths, sizes, SHA-256 checksums, migration checksums, SQLite integrity, foreign keys, dataset revision, and the complete original inventory before touching the live workspace.
- A valid restore replaces the entire S1 database and originals directory. It does not merge workspaces. A failed validation or swap preserves the previous workspace.
- Runtime BYOK credentials stay in platform secure storage and are never part of the snapshot.
