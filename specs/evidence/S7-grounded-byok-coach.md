# S7 grounded BYOK coach evidence

Date: 2026-09-19

Contract: [`../decisions/S7-grounded-byok-coach.md`](../decisions/S7-grounded-byok-coach.md)

## Delivered boundaries

- `src-tauri/migrations/0008_s7_coach.sql` adds provider configuration/consent, conversations, messages, runs, bounded tool calls, evidence references, proposals, and proposal changes. It also protects accepted coach proposals from the ordinary planner-idempotency pruning rule.
- `src-tauri/src/coach/contract.rs` owns the provider-neutral event, error, usage, evidence, consent, limit, and tool-name contracts.
- `src-tauri/src/coach/records.rs` implements provider-neutral persistence behind `LibraryStorage`, including interruption recovery, conversation deletion with accepted-proposal audit retention, and startup interruption marking.
- `src-tauri/src/coach/context.rs` reconstructs bounded history from completed messages and applies current consent category lineage; revoked categories are excluded from outbound context while remaining locally readable.
- `src-tauri/src/coach/provider.rs` is the only Rig/provider surface on the product path: fixed OpenCode Go endpoint (`https://opencode.ai/zen/go/v1`), `deepseek-v4-flash`, stable `x-opencode-session` per conversation, redirects disabled, normalized HTTP/stream errors, provider-reported usage, and partial-text-preserving failures. The application-owned preamble also carries the owner's current local date and library timezone so relative requests (today, this week, last N days) resolve against the real calendar instead of a guessed year. Prompt-level provider failures (completion, round limit, unknown tool, cancelled, memory) keep their normalized classification rather than collapsing into one protocol error.
- `src-tauri/src/coach/tools.rs` implements the seven allowlisted tools with closed schemas, strict argument validation, bounded pages/ranges, dataset/calendar revision checks, consent gating for notes and planning, and application-owned evidence references.
- `src-tauri/src/commands/coach.rs` exposes production commands: config/consent, credentials (save/test/remove), conversations, conversation detail, ordered request streaming with cancellation, and proposal accept/reject/undo.
- `src-tauri/src/planner.rs` now supports update/move/delete batch changes and implements `apply_coach_proposal` (atomic preview acceptance with a grouped inverse) and `undo_coach_proposal` (version-checked, conflict-safe, idempotent).
- The frontend adds `src/features/coach/` (grounded chat, evidence cards, constrained Markdown, proposal review), a fifth **Coach** navigation item, a `/coach` route, `src/lib/coach.ts`, and the Settings provider/consent panel.
- Coach runs are owned above the route so they survive navigation. Text deltas are buffered to animation frames; optimistic messages, an in-composer send/stop control, partial-output preservation, near-bottom scroll following, a jump-to-latest control, keyboard-aware auto-growing composition, and non-token-by-token accessibility announcements improve the streaming experience.
- The chat uses the full content width. Conversation history plus new/rename/delete actions live in an off-canvas hamburger panel. The fixed composer stays above navigation while the keyboard is closed. On Android the generated `MainActivity` requests `SOFT_INPUT_ADJUST_NOTHING` and shrinks the WebView by the IME inset, so the layout viewport equals the visible area: the page is never panned, the composer sits on the keyboard, the message log keeps its own scroll position, and the bottom navigation is hidden while typing.
- Completed responses retain expandable tool receipts, evidence cards, and valid inline evidence links. `Work performed` and `Data read` both start collapsed and render above the assistant text, so the streamed response is always the last thing in a message. While a run streams, the card header keeps only the `AI COACH` label and a shimmering status line with a pulsing dot sits at the stream cursor — after the last text block, or alone before the first token. It cycles through `Thinking…`, `Reasoning…` and `Composing…` with the blur text swap adapted from the transitions.dev thinking-states recipe, and an active tool replaces the labels with its name. Auto-follow scrolls the whole log including the composer-clearing padding, so the status line stays visible above the fixed composer while the keyboard is open. Proposal cards anchor to the run that created them: each card renders directly after its assistant response, before any later user message, with orphaned proposals (a failed run with no stored reply) kept at the end of the log. An optimistic user bubble is hidden as soon as the newest persisted user message matches the prompt, so a completed reply never echoes the prompt below its plan card. Conversations gain first-message titles, while the bottom navigation indicates a response still running in the background.

## Contract details fixed during implementation

- `Finished.message_id` is optional so a failed or interrupted run without stored assistant text is still truthfully represented.
- Proposal acceptance is a dedicated planner-owned method (`apply_coach_proposal`) that reuses the same normalization/apply/inverse helpers as `apply_planner_batch`; the batch contract itself also gained update/move/delete variants.
- Abandoned proposals are marked when a run fails or is cancelled; model output can never apply a proposal because only the owner-facing command mutates the planner.
- MVP owner feedback was that the original bounds were too strict for an agentic assistant, so the production contract now allows 32 model/tool rounds, 2,000 tool calls, 32,768 output tokens, a 256,000-character (~64K token) context assembly target, 256 KiB tool result payloads, a 20-second connect timeout, and a 900-second per-request provider timeout. Tool ranges were widened to match: 1,096-day activity/metric queries, 366-day schedule windows, 200-activity pages, 2,000 metric points, 50 note results, and proposals of up to 100 changes. The S0 probe keeps its smaller fixed 5-round/512-token budget. Automatic provider retries remain disabled.

## Automated evidence

`mise run verify` passed after the implementation and the review corrections:

- Prettier and `cargo fmt` checks.
- Oxlint with zero warnings.
- Clippy with warnings denied.
- actionlint and pedantic zizmor.
- TypeScript type checking.
- 196 frontend tests across 36 files.
- 86 Rust unit tests, including coach contract/context/records/tools/controller coverage.
- 105 Rust integration tests discovered: 103 passed and 2 map-pack-dependent tests were intentionally ignored.
- 41 repository script tests, including the Android manifest hardening.

Focused coverage includes:

- Consent defaults (notes off) and revision-checked updates.
- Tool bounds, malformed arguments, fabricated IDs, consent refusals, dataset-revision conflicts, and evidence persistence.
- Revoked-category exclusion from replayed context with local readability preserved.
- Proposal preview isolation, atomic acceptance, double acceptance, stale revisions, overlapping edits, grouped undo, and status re-validation.
- Snapshot round trip preserving coach history at schema 8.
- Streaming event ordering, animation-frame delta buffering, duplicate/late event suppression, cancellation, route-safe active runs, optimistic composition, missing-key guidance, terminal failures, persisted tool receipts, evidence links, conversation rename, and proposal review/accept/reject/undo in React.

## Review corrections (2026-09-18)

Owner review of the delivered coach screen found two user-visible defects; both are fixed and verified:

- **Relative dates were answered from a guessed year.** Tool schemas require bounded `startDate`/`endDate` ranges, but the model context never carried the current date, so prompts such as "Am I a fast runner?" queried Jan–Jun 2025 and reported zero activities. The application-owned preamble now includes today's local date and the library timezone (`coach_preamble`), and `run_request` passes both. Live OpenCode Go runs against a privately imported activity queried the relevant window and answered with grounded evidence.
- **Android panned the whole WebView when the keyboard opened.** The generated manifest declared no soft input mode, so Android panned the window: the composer rode the panned view and the page content slid under the status bar. The hardened manifest now sets `adjustResize`, `addAndroidKeyboardHandling` sets `SOFT_INPUT_ADJUST_NOTHING` on API 30+ and shrinks the WebView by the live IME inset, and the web hook classifies the keyboard from the covered viewport for resize, pan, and pure visual-viewport shrink.
- **The default Coach screen was an empty placeholder.** Without a selected conversation the page showed "Select a conversation or start a new one." with no composer. The page now renders the fresh-conversation state instead: suggested prompts plus the composer. The conversation is created lazily on the first send, then selected and streamed, so opening the tab never leaves empty conversations behind.
- **The plan tool advertised an opaque `plan` object, so the model fixed schema errors one property per round trip.** `propose_plan_changes` declared `"plan": {"type": "object"}` and the change item required only `operation` and `reason`, so the model had to discover `localDate`/`sport`/`blocks`/`steps`/`role`/`targetKind`/`targetValue`/intensity fields, their casing, units, and per-operation requirements by failing and retrying. Validation also stopped at the first problem, teaching one correction per call. The schema is now complete to the leaf (fields, enums, units, per-operation requirements, and the `calendarRevision`/`rowRevision` mapping from `get_goals_and_schedule`), and structural plus database validation collects every problem across all changes into one bounded tool result with `changes[i]…` paths. A live OpenCode Go run composed a complete create proposal on its first `propose_plan_changes` call after one calendar read (3 rounds, 790 output tokens, proposal stored). Verified by `schema_advertises_the_full_plan_shape` and `validation_collects_every_problem_for_one_change`.
- Prompt-level provider failures now keep their classification (completion error, round limit, unknown tool, cancellation, memory) instead of collapsing into one protocol message, and failed tool receipts keep the real tool name.
- The S7 Settings page adds the coach panel above the offline map section, so the durable Android smoke now scrolls to the map card before asserting it. The complete Maestro journey (import, activity map, flyover, plan, tracking) passes on the pinned Pixel 9 API 36 AVD.

Manual on-device coverage from the review:

- Android 16 Pixel 9 AVD, probe build: created a conversation, focused the composer (keyboard open), and measured `window.innerHeight` 924 → 588, `visualViewport.offsetTop` 0, `scrollY` 0; the composer sits on the keyboard and the bottom navigation is hidden while typing.
- Android 16 Pixel 9 AVD, probe build: sent "How was my training this week?" and observed the cursor-position indicator cycle `Thinking…` → `Reasoning…` → `Composing…` with the pulsing dot before the first token, show `Work performed · N of up to 2000 tool calls` during tool phases, and render below the streamed text once tokens arrived, always fully visible above the fixed composer.
- Android 16 Pixel 9 AVD, probe build: sent "Summarize my last two weeks of training." and received a grounded reply parked above the keyboard, with provider-reported usage `6532 in · 1151 out tokens`.

Live limit validation on 2026-09-18:

- A production-stream run against OpenCode Go with the relaxed contract completed in **9 rounds** with **11,640 output tokens** and provider-reported usage `805,290 in · 11,640 out`; the previous 5-round and 1,024-output-token bounds would have terminated this request. OpenCode Go accepted `max_tokens = 32,768`, so the 32K output and 32-round budgets are usable in practice.

## Physical-device evidence and owner acceptance

On 2026-09-19 the owner ran the physical-device pass on the Moto G85 5G and assessed the S7 evidence as good enough. The items below were listed as outstanding before the exit gate; the Pixel AVD live-chat Maestro extension and the full live failure-path matrix remain unrun and are closed by owner acceptance rather than automation.

- Pending Pixel AVD Maestro journey extension through configured OpenCode Go chat, a real evidence citation, proposal review without accidental apply, acceptance, restart, and undo. **Closed by owner acceptance instead of automation.**
- Motorola Moto G85 5G lifecycle checks for the coach: streaming while navigating/backgrounding, cancellation, key removal, invalid key, and provider failure without data loss. **Accepted from the owner's physical-device pass.**
- Live OpenCode Go usage behavior recorded from a real request. **Covered by the recorded live runs** (a 9-round request reported `805,290 in · 11,640 out` tokens).
- Owner review of grounded answer quality against local facts. **Accepted from the owner's physical-device pass.**
