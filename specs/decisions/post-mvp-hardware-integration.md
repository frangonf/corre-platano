# Post-MVP hardware integration research

Updated: 2026-10-18

Status: S10 adds the owner-selected workout folder. Direct device support remains unverified. This records desired outcomes and candidate approaches, not a validated implementation contract or supported device list. The existing [FIT ingestion contract](./S1-fit-library.md) remains authoritative.

**12 December 2026 update.** Since S18, users can [review Health Connect exercise sessions](../../docs/how-to/manage-workouts.md) on Android 14 and later. This foreground import creates journal entries. Route extraction, continuous synchronization, HealthKit and direct hardware pairing remain research topics.

## Goal and boundary

Reduce manual workout transfer while retaining local ownership of original FIT files. Reuse the durable import queue, source/session identity and duplicate review; avoid a separate parser or database for synchronized data. Hardware sync remains outside the personal MVP.

## Candidate approaches

| Candidate                  | Potential role                                                           | Evidence required before a design is accepted                                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gadgetbridge file bridge   | Import completed FIT exports from a user-selected folder.                | Verify exact device/app versions, FIT export support and folder access on the target phone; test persistent URI permissions, partial writes, revocation and resume scans. |
| Gadgetbridge event trigger | Trigger discovery after a supported sync/export event.                   | Verify the actual upstream action, payload, sender trust and Android delivery restrictions. Keep launch/resume/manual scanning available if events are absent.            |
| Zepp OS watch exporter     | A sideloaded exporter for a compatible watch, if the runtime permits it. | Prove access to complete workout files, supported transfer APIs, permissions, pairing/security requirements and reliable phone delivery on the exact firmware/runtime.    |

Upstream entry points: [Gadgetbridge](https://gadgetbridge.org/) and [Zepp OS developer documentation](https://docs.zepp.com/). Record versioned source references and on-device findings before specifying menu paths, broadcast actions, filesystem paths, UUIDs, packet sizes or authentication behavior. This repository currently provides no evidence that a watch mini-app can read raw FIT files or expose the proposed custom BLE service.

## Data integrity and privacy requirements

- Accept completed files through bounded reads; retain an immutable private copy before committing activity records. Interrupted discovery/transfer must remain recoverable.
- Use authoritative committed file/session identity for duplicate handling. A staged file's existence alone does not prove import completion.
- Preserve per-file atomicity and multi-session ownership. Repeated discovery and sync retries must not duplicate workouts or replace annotations/plan links.
- Leave the export folder and upstream archive unchanged. Handle permission loss and missing/replaced files visibly.
- Record ingestion provenance separately from source-device measurements; decide any schema changes only after a prototype establishes the required data.
- Document credentials, permissions, encryption and network destinations actually required by each approach. Verify local behavior with request/network audits while preserving ADB connectivity; do not promise credential-free or unencrypted operation without evidence.

## S10 transfer decisions

Use Android's [system document tree picker](https://developer.android.com/training/data-storage/shared/documents-files) with read permission limited to the chosen folder. Check completed files on Activities entry or resume and leave originals untouched. A hashed object key ending in `.fit` remains an internal storage convention. The readable export restores the matching GPX, TCX or FIT extension.

[Health Connect routes](https://developer.android.com/health-and-fitness/health-connect/features/exercise-routes) require availability and permission checks and may need a separate route consent flow. A route alone cannot reproduce a watch export, laps or timer events. A future adapter must retain source identity, use incremental reads and handle deleted records, unavailable signals and revoked consent. Test field coverage against the same physical workout first. No Health Connect permissions or automatic background reads are enabled in S10.

## Feasibility gates

1. Obtain one real completed FIT through the proposed path and verify its hash, decoding and source metadata.
2. Demonstrate duplicate, partial-write, interrupted-transfer, permission-revocation and restart behavior against the existing import queue.
3. Verify target-phone lifecycle behavior and record exact device, firmware, companion app and API versions.
4. Review privacy, sender/file trust, permission scope and licensing before selecting the architecture.
5. Write a small implementation contract and acceptance journey for the proven path. Keep UI onboarding and background behavior out of the product until those prerequisites are known.

Richer Health Connect imports and HealthKit remain separate candidates. Their suitability depends on the fields and granularity actually exported by each tested vendor/version; no vendor capability or motive is assumed here.
