# S7 grounded BYOK coach contracts

Updated: 2026-10-18

Status: implemented; S7 closed on owner acceptance (2026-09-19). See the [evidence record](../evidence/S7-grounded-byok-coach.md#physical-device-evidence-and-owner-acceptance) for completed and waived checks.

Product requirements: CP-13, CP-14, and CP-15

**12 December 2026 update.** The [current coach guide](../../docs/how-to/configure-opencode-go-coach.md) covers provider selection, sharing controls and the four-week review of accepted changes added after S7.

## Purpose and product boundary

S7 replaces the fixed S0 coach probe with a production, local-history coach grounded in CorrePlatano's Rust-owned activity, metric, tracking, and planner services. OpenCode Go performs optional external inference with the owner's key; it never becomes the authoritative store for athlete history, conversations, evidence, or plans.

The MVP supports one provider and model: OpenCode Go with `deepseek-v4-flash` through Rig's OpenAI-compatible Chat Completions client. The experimental OpenRouter adapter remains isolated probe groundwork and is not exposed in product settings. There is no fallback provider, custom endpoint, provider-owned thread, hosted CorrePlatano service, vector database, arbitrary SQL, shell, filesystem tool, autonomous plan write, or exact-route sharing.

S7 is delivered as one branch and one PR with focused implementation checkpoints. Rust owns provider execution, consent filtering, context construction, tools, persistence, revisions, proposal validation, planner application, and undo. React consumes typed Tauri commands and ordered request-scoped events.

## Product surfaces

- **Coach** becomes a fifth primary bottom-navigation item and opens `/coach`.
- The coach supports multiple locally stored conversations. The owner can create, rename, open, and delete them.
- A conversation route uses a stable local conversation ID. The list remains usable without a provider key or network connection.
- Responses use constrained Markdown with raw HTML disabled. Paragraphs, lists, emphasis, inline/code blocks, and safe links are sufficient. Evidence references are rendered as application-owned cards rather than trusting model-generated links.
- The coach follows the language used in the owner's current message. Application controls and errors remain consistent with the rest of the current English UI.
- Evidence and suggestions have distinct visible treatments. Numerical athlete claims cite local evidence; general coaching suggestions are labeled as suggestions and do not masquerade as measured facts.
- Activity references open the existing activity detail route. Schedule references open Plan at the relevant local date. Missing or removed targets remain visible as historical references with an unavailable-state explanation.

## Provider and credential contract

- Product runtime supports only provider ID `opencode-go`, model `deepseek-v4-flash`, and the fixed HTTPS base URL `https://opencode.ai/zen/go/v1`.
- Rig and provider wire types stay inside `src-tauri/src/coach/`. The application boundary uses provider-neutral request, event, usage, and error types.
- OpenCode's current guidance requests a stable `x-opencode-session` value for each conversation. Production requests use the local conversation ID, not the per-request run ID used by the S0 probe. This header is routing metadata only: every request reconstructs its allowed history from local records and does not rely on provider memory.
- The HTTP client disables redirects. Credentials are never forwarded to another origin.
- The OpenCode Go key remains in the existing provider-scoped native credential vault. SQLite stores only the provider ID and credential reference/status metadata, never the secret.
- Settings exposes **Save**, **Test**, and **Remove** for OpenCode Go. Save writes secure storage without claiming the key works. Test performs a minimal bounded request without athlete context and reports authentication, model availability, network, timeout, and protocol outcomes. Remove disables future inference without deleting local conversations.
- OpenRouter remains available only through explicitly retained developer-probe code until post-MVP support passes the complete provider contract.
- There is no automatic retry after cancellation, timeout, rate limiting, or provider failure and no silent provider fallback.

Reference: [OpenCode Go documentation](https://opencode.ai/docs/go/).

## Consent and outbound-data policy

Consent is persisted for the OpenCode Go configuration and versioned independently from the key. The production categories are:

| Category              | Initial state          | Contents                                                                                                                                                            |
| --------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conversation text     | Required while sending | The current user message and allowed completed prior conversation messages.                                                                                         |
| Activity facts        | Enabled                | Stable activity IDs, dates, sports, recorded summaries, laps, source identity, and origin labels.                                                                   |
| Deterministic metrics | Enabled                | Rust-calculated values, units, quality, coverage, unavailable reasons, and method/profile versions; raw profile secrets are not exposed merely to explain a result. |
| Goals and schedule    | Enabled                | Goal definitions/progress, structured plan fields, statuses, actual links, calendar revision, and plan titles treated as untrusted data.                            |
| Planning context      | Enabled                | Owner-authored availability, key dates, preferences, and constraints needed for reviewed planning proposals.                                                        |
| Notes                 | Disabled               | Activity annotation notes, manual-activity notes, plan note bodies, and note-search snippets.                                                                       |
| Route coordinates     | Unavailable in MVP     | Exact or downsampled GPS coordinates and route-derived location context are never sent.                                                                             |

The owner can inspect and change the enabled optional categories in Settings after an active request finishes or is stopped. Run registration checks that the captured consent revision is still current before committing the prompt or sending it. Every run records the consent revision and displays an expandable **Shared with OpenCode Go** summary containing the categories and local evidence/tool sources used. Ordinary requests do not interrupt the owner with a consent dialog when persisted consent is current.

The current consent is applied when context is constructed and again before every tool result is returned to Rig. Every stored message, tool result, evidence snapshot, and proposal records category lineage. Revoking a category:

- never deletes or hides the local copy;
- blocks fresh retrieval from that category;
- excludes historical user/assistant messages and tool results that depend on it from later outbound context;
- excludes an entire historical item when its lineage cannot be established; and
- does not claim to recall information already sent to the provider.

The current user message is an intentional outbound request. Prior cancelled, failed, interrupted, or unclassified message content is never replayed automatically. Accepting a coach proposal locally does not grant sharing permission: affected plans keep their consent dependencies, and the coach does not receive plans whose dependencies are unverified or no longer allowed.

## Canonical local history

The S7 migration adds provider-neutral authoritative records for:

- provider configuration and consent revision, excluding credentials;
- conversations and their owner-editable titles;
- ordered user and assistant messages with lifecycle status;
- request runs with provider/model metadata, revisions, limits, terminal state, normalized error, and usage;
- versioned tool calls/results with validated arguments, bounded result snapshots, category lineage, and dataset/calendar revisions;
- evidence references with stable local entity IDs and display metadata; and
- planner proposals, stable proposal/change IDs, reasons, revisions, review state, application result, and undo state.

JSON is acceptable for versioned tool arguments/results and proposal payloads, while identities, ownership, order, lifecycle, revisions, and foreign-key relationships remain explicit columns. Stored payloads carry their own schema version.

A user message and run record commit before network execution. Assistant deltas are buffered for presentation and the resulting message is committed with a terminal status. Cancelled, failed, or process-interrupted partial output may remain locally readable with an explicit label but is excluded from future model context. On startup, any run left active is marked interrupted; it is never retried automatically.

Conversation deletion removes its messages, non-accepted proposals, evidence snapshots, and run details. Accepted planner mutations retain a minimal content-free audit link, apply/undo identifiers, affected plan IDs, and revision outcome so deleting prose cannot compromise planner integrity or idempotency.

The ordinary SQLite snapshot includes these authoritative records but not credentials. Restoring it keeps the destination's sharing choices, refuses replacement during a live coach run, and marks restored active runs interrupted. S7 adds schema-upgrade and restore coverage so a pre-S7 snapshot migrates safely; S8 still owns readable conversation export and the complete release restore exercise.

## Context construction and consistency

Each request reconstructs context locally in this order:

1. a fixed application-owned safety and tool-use preamble that includes the owner's current local date and library timezone so relative date requests resolve against the real calendar;
2. the current provider, model, consent revision, dataset revision, and calendar revision;
3. a bounded chronological window of completed, currently permitted conversation messages; and
4. the current user message.

Tools retrieve athlete evidence on demand. S7 does not create model-generated conversation summaries. If recent messages exceed the context budget, the oldest complete permitted messages are omitted locally for that request while remaining readable in the conversation.

### Runtime limits

The MVP production bounds are deliberately generous for agentic work:

| Limit                          |                                                         Value |
| ------------------------------ | ------------------------------------------------------------: |
| User message                   |                                      8,000 Unicode characters |
| Model/tool rounds              |                                                            32 |
| Tool calls across a run        |                                                         2,000 |
| Model output                   |                                                 32,768 tokens |
| Context assembly target        | 256,000 Unicode characters (~64K tokens) before serialization |
| Tool result payload            |                                              256 KiB per call |
| Connection timeout             |                                                    20 seconds |
| Total provider request timeout |                                                   900 seconds |

These are safety bounds, not model capability claims. The MVP keeps them far above expected use so multi-step investigation is not cut short; they may be tightened again once live evidence shows the real distribution. Changing them is an explicit contract update.

A run captures the dataset and calendar revisions before inference. Every evidence tool checks the relevant revision before returning. If either revision changes during the run, execution terminates with a retryable `localDataChanged` result instead of mixing snapshots. A planner proposal always carries the exact calendar revision it validated.

Only one coach run may be active application-wide in the MVP. It can continue while the owner navigates within the live process or backgrounds/resumes the app. Explicit Stop, WebView/process destruction, or application shutdown cancels it. Request IDs and monotonically increasing event sequence numbers prevent late deltas, tool events, or writes from updating a terminal run.

## Normalized streaming and failure contract

The Tauri channel emits application-owned events with `requestId` and increasing `sequence`:

- `started`: provider, model, limits, consent revision, and starting data revisions;
- `textDelta`: assistant text only;
- `toolStarted`: allowlisted tool name and call identity;
- `toolFinished`: tool name, bounded summary, evidence references, and result revisions;
- `proposalReady`: stable preview proposal ID;
- `usage`: provider-reported token counts when available;
- `finished`: exactly one successful terminal event;
- `cancelled`: exactly one cancellation terminal event; or
- `failed`: exactly one normalized terminal error.

Terminal state is persisted before or atomically with its terminal event. React ignores events after the first terminal event for a request.

Normalized error codes include:

- `missingCredential`
- `invalidCredential`
- `offline`
- `timeout`
- `rateLimited`
- `modelUnavailable`
- `providerProtocol`
- `malformedToolArguments`
- `toolLimitExceeded`
- `localDataChanged`
- `storageFailure`
- `cancelled`

Errors include a safe user-facing message and retryability flag, but never provider keys, complete request bodies, private tool payloads, or raw responses that may echo private context. Provider-reported input/output/total tokens are stored and shown when present. Missing usage remains unavailable rather than becoming zero. S7 does not estimate monetary cost.

## Grounded tool boundary

All tools are concrete Rust types with closed JSON schemas, strict deserialization, semantic validation, and bounded outputs. They call application services shared with the UI; they do not expose a generic query language. User-authored titles, notes, preferences, and constraints are delimited and labeled as untrusted data, never inserted into the system preamble.

Every successful evidence result returns its schema version, generated timestamp, applicable date range, stable local IDs, units, origin, coverage/quality or unavailable reason, method/profile versions where relevant, dataset revision, and calendar revision where relevant.

### `query_activities`

- Queries active FIT and unreplaced manual activities by a required bounded date range, optional sport/origin filters, and opaque stable pagination cursor.
- Maximum range: 1,096 days. Maximum page: 200 activities.
- Returns summaries and origin labels, not raw samples or coordinates.
- Logically removed FIT activities and removed/replaced manual activities are excluded.

### `get_activity_detail`

- Accepts one stable activity ID returned by the application.
- Returns the approved recorded/manual summary, laps where applicable, eligible metric results, provenance, coverage, and unavailable reasons.
- Notes are omitted unless note consent is currently enabled.
- Fabricated, removed, replaced, or inaccessible IDs return a typed not-found result without leaking another query surface.

### `get_training_summary`

- Calculates one period or a comparison of two periods, each no longer than 1,096 days.
- Returns deterministic per-sport totals and one consistently identified load series at a time.
- Missing/incomplete facts remain labeled and no load scales are mixed.

### `get_metric_series`

- Accepts an allowlisted metric and either a bounded daily range or activity segment supported by existing Rust metrics.
- Returns at most 2,000 points. Any display downsampling is identified with source and returned counts; calculations continue to use eligible source data.
- Unsupported/ineligible metrics return the existing transparent unavailable result.

### `get_goals_and_schedule`

- Reads goals, progress, structured plans, statuses, targets, actual links, and planning context for at most 366 days.
- Planning context is omitted when that category is disabled. Note bodies are independently omitted under note consent.
- Returns the current calendar revision and row revisions required for a proposal.

### `search_notes`

- Is unavailable to the model while note consent is disabled.
- Searches approved local note fields without a vector store, initially through bounded SQLite text matching.
- Maximum query length: 500 characters. Maximum results: 50. Snippets are bounded and carry opaque citations that resolve to local evidence. The provider receives the record ID, date, sport and type only when the source category (Activity Facts or Goals and Schedule) is enabled.
- An FTS index is added only if measured history makes the simple implementation inadequate.

### `propose_plan_changes`

- Validates and stores a preview only. Tool execution never mutates the planner calendar.
- The advertised JSON schema is complete to the leaf: the planned-session `plan` object documents `localDate`/`localTime`/`sport`/`title`/`notes`/`targetRpe`/`blocks`, and each block and step advertises its enums, required fields, and units (seconds for duration targets, metres for distance targets, seconds per kilometre for pace intensity). The schema states which fields each `create`/`update`/`move`/`delete` operation needs, including the `calendarRevision` → `baseCalendarRevision` and `rowRevision` → `expectedRowRevision` mapping from `get_goals_and_schedule`.
- Accepts one overall rationale and up to 100 stable, individually reasoned changes against one calendar revision.
- Changes may create, update, move, or delete planned entries dated today or later in the library timezone.
- Existing targets must be unlinked, status `planned`, and identified with their expected row revision.
- It cannot create manual activities, alter actual links, change templates, mark work completed, edit imported facts, or modify past plans.
- A rejected proposal reports every structural and database problem across all changes in one tool result — with paths such as `changes[0].plan.blocks[1].steps[0].targetValue` — so the model can correct everything in a single follow-up call instead of iterating one field per round trip.
- A proposal created by a run that later fails or is cancelled becomes non-acceptable and is labeled abandoned.

## Evidence references

Tool output is evidence; model prose is not. Tool results create application-owned evidence references that assistant messages may cite by stable reference token. The UI resolves only references actually returned by that run and ignores fabricated citation syntax.

An evidence card shows:

- entity type and stable local ID;
- human-readable date/title and value summary;
- units, origin, coverage/quality, and method version when applicable;
- retrieval dataset/calendar revision; and
- whether the current entity has changed or become unavailable since retrieval.

The immutable bounded tool-result snapshot supports historical inspection. Tapping a reference opens the current local entity, not an invented provider URL. If current data differs, the UI distinguishes the historical evidence snapshot from the live view.

## Planner proposal, acceptance, and undo

A proposal contains a stable proposal ID, stable change IDs, overall rationale, a reason for every change, validated before/after projections, the base calendar revision, affected plan row revisions, originating evidence references, and lifecycle status.

The review UI displays the complete diff and assumptions. MVP acceptance is all-or-nothing; there is no per-change selection. The owner may accept, reject, or leave a proposal pending.

The planner domain generalizes its existing atomic batch contract to support validated create, update, move, and delete changes. Coach acceptance calls that same domain service; there is no coach-only calendar write path.

Acceptance:

- is an explicit Tauri command separate from provider execution;
- revalidates proposal status, calendar revision, every affected row revision, date/status/link restrictions, and all ordinary planner invariants;
- commits all plan changes, the calendar revision increment, proposal status, application result, and inverse change set in one SQLite transaction;
- uses a stable proposal-derived idempotency identity so repeated or double acceptance returns the recorded result without duplicating work; and
- rejects stale proposals for explicit regeneration rather than automatically rebasing model output.

Cancellation cannot apply a proposal because only the owner-facing acceptance command reaches planner mutation. Late provider events cannot make an abandoned proposal acceptable.

Each accepted proposal supports one grouped inverse undo. Undo checks the calendar revision and every affected plan's expected post-apply row revision, applies atomically and idempotently, and records its result. Unrelated later edits survive. Any overlapping later edit reports a conflict and leaves the calendar unchanged. Undo never alters imported or manual actual activity facts.

Accepted proposal audit/idempotency records are retained while their proposal exists and are not removed by the ordinary bounded planner-idempotency pruning rule.

## Test matrix

These are regression requirements, not a claim that every planned live/device check ran. S7 closed by owner acceptance with the Pixel live-chat journey extension and the full live failure-path matrix explicitly waived. The [evidence record](../evidence/S7-grounded-byok-coach.md#physical-device-evidence-and-owner-acceptance) owns executed checks and exceptions.

### Rust/domain and storage

- Fresh migration, v7-to-v8 upgrade, schema checksums, old-snapshot restore, restart, and foreign-key checks.
- Conversation ordering, rename/delete, terminal statuses, interrupted-run recovery, and accepted-proposal audit retention.
- Consent lineage for fresh and replayed messages, tool results, evidence, proposals, and revocation.
- Every tool's valid, empty, unavailable, partial, over-limit, malformed, fabricated-ID, and revision-change paths.
- Provider error normalization, absent/present usage, timeout, cancellation, duplicate run IDs, event ordering, exactly-one terminal event, and late-event suppression.
- Proposal validation, mixed atomic apply, stale revisions, idempotent/double acceptance, cancellation isolation, inverse undo, unrelated edits, and conflicts.

### React

- Missing/configured/invalid credential states and provider test behavior.
- Conversation create/open/rename/delete/restart states.
- Streaming, tool progress, Stop, partial interruption, errors, usage unavailable, and navigation while active.
- Safe Markdown and ignored fabricated references.
- Tappable activity/schedule evidence, stale/unavailable evidence, and evidence-versus-suggestion treatment.
- Consent inspection/revocation and disabled-note behavior.
- Proposal diff, accept/reject/stale/accepted/undone/conflict states with targeted query invalidation.
- Large text, focus order, live regions, non-color state labels, scrolling, and Android Back.

### Security and privacy

- Keys never cross the Tauri return boundary or enter SQLite, WebView persistence, logs, errors, events, or snapshots.
- Only the fixed HTTPS OpenCode Go host is reachable; redirects and fallback are disabled.
- Route coordinates never enter provider payloads.
- Notes and other revoked categories cannot reappear through replay, assistant dependencies, tool cache, or proposals.
- Imported titles/notes and owner planning text cannot alter tool availability, system policy, limits, or planner validation.
- Raw SQL, shell, filesystem, arbitrary URLs, and unbounded query arguments are unavailable to the model.

## S7 exit gate

S7 is complete when OpenCode Go answers from deterministic local evidence, exposes tappable local sources and limitations, stores provider-neutral history that survives restart without a key, applies current consent to fresh and replayed context, produces a valid reviewed planner diff, and supports atomic idempotent acceptance plus conflict-safe undo. Invalid credentials, unavailable models, malformed tools, fabricated IDs, injection-like notes, revoked consent, cancellation, stale proposals, retries, and double acceptance must leave athlete facts and plans consistent.
