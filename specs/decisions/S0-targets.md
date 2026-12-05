# S0 target and owner decisions

Updated: 2026-09-14
Status: owner decisions and S0 technical selections recorded; physical-phone evidence pending

This record supplies the implementation inputs for S0 in the [product tracker](../TODO.md). It does not replace the product scope or acceptance contracts.

## Target device and Android evidence

- Physical acceptance target: Motorola Moto G85 5G running Android 15 (API 35, security patch 2025-02-01), ARM64, build fingerprint `motorola/malmo_gen/malmo:15/V1UO35H.74-16-4/00c9c-aeaba6:user/release-keys`. The Pixel 9/API 36 AVD is the virtual development proxy. Mandatory device identity rows in [`evidence/S0-native-probes.md`](../evidence/S0-native-probes.md) are safe to publish: model, Android version, and fingerprint are not device-identifying. Never commit the adb serial; keep it in a local note and pin it with `ANDROID_SERIAL` when needed.
- Android-specific claims must be demonstrated on that physical phone. Pure Rust/domain behavior and browser-independent React behavior do not require phone evidence.
- S0 phone evidence is required for installed-app launch/restart, picker and share/open behavior, WebView chart gestures, local PMTiles access, platform secure storage, and Rig provider streaming/cancellation lifecycle behavior.
- The pinned emulator AVD uses Google's `pixel_9` profile as a virtual proxy; it is not the physical acceptance device. AVD passes are supplemental host evidence only, never substitutes for the physical-phone rows.
- Maestro end-to-end stories are written against the Pixel 9 AVD's Google system software and run there only (`mise run test:android:avd`). The Moto G85 5G ships different system software — its DocumentsUI picker exposes no "Show roots" navigation, which already fails the Pixel picker journey — so Pixel Maestro flows do not apply to the physical phone. Physical-phone verification uses build/install plus manual or adb-assisted checks recorded as evidence. If Motorola Maestro coverage is ever needed, it must be a separate pipeline: its own flow set and its own mise task, never the Pixel flows or task.
- Zepp exposes FIT export through the ordinary Android share sheet, which presents recent conversations, applications, and contacts. The S0 implementation must test CorrePlatano as a share target in addition to its own file picker.
- Tauri dialog 2.7.3 translates `.fit` to the unrelated astronomical `image/fits` MIME type on Android; a bare `*/*` request is also routed to Motorola's media picker. The S0 KISS workaround requests document mode and pairs `image/fits` with `application/octet-stream`, which the target phone routes to DocumentsUI with activity FIT files enabled. Desktop keeps its ordinary `.fit` extension filter. The PMTiles picker similarly uses `application/octet-stream` on Android. A vendored `ACTION_OPEN_DOCUMENT` alternative was considered but not shipped.

## Representative personal dataset

- Current history is approximately 40 activities.
- Typical activity duration is 20–60 minutes.
- Optimize correctness and ownership first. There is no strict general application-storage budget at this scale; retain original FIT bytes and ordinary indexed samples until measurements justify another representation.
- Start with one locally managed map pack. There is no fixed pack-size cap yet; measure the selected pack and device behavior before introducing one.

## Units, HR, and cadence

- MVP display and input use metric units only. Unit-system selection is deferred until later unless actual use creates a need.
- Personal resting HR, maximum HR, and zone boundaries remain unrecorded.
- Do not silently assign fixed physiological values to the owner. HR-dependent metrics remain unavailable until the owner enters resting/max HR and zone boundaries.
- HR settings are user-modifiable and effective-dated so changing them does not rewrite the meaning of earlier calculations silently.
- Fixed HR/profile values are appropriate in deterministic test fixtures, but test defaults must never become an undisclosed athlete profile.
- A privately inspected Zepp run informed cadence interpretation. Preserve the raw FIT value and apply sport-specific normalization only with evidence.
- The FIT file is the implementation contract. Zepp application and watch firmware versions are not required inputs; preserve source/device/application metadata found inside FIT without claiming external version coverage.

## Offline map

- The intended MVP offline region is Galicia.
- Use a Lugo city pack for the S0 technical probe because it is the smallest acceptable region. Expand to the required Galicia workflow during the full map phase after the access path is proven.
- S0 bundles one locally prepared PMTiles pack and opens it automatically through Tauri's resource path. In-app map downloading or pack generation is not required; the document-picker button remains only for external-pack/range-loading verification.
- The S0 pack was cut from the Protomaps daily build `https://build.protomaps.com/20260913.pmtiles` with go-pmtiles 1.31.2. That dated source is no longer retained upstream. `mise run map:probe:prepare` now copies and verifies the tracked archive instead of regenerating it.
- The exact cutout is tracked at `src-tauri/maps/lugo-s0.pmtiles`: longitude -7.65 to -7.45, latitude 42.95 to 43.08, zooms 0–15. It contains 474 addressed vector tiles, is 4,693,097 bytes (4.48 MiB), and has SHA-256 `edfdf7621c2e4e772dfa94d6119d35c0014d0c985df6a547f280a50bc0f096e5`.
- Protomaps basemap output is primarily derived from OpenStreetMap and osmdata.openstreetmap.de under ODbL, with Natural Earth public-domain inputs. Redistribution requires OpenStreetMap attribution and compliance with the source data licenses. The probe renders `© OpenStreetMap contributors · Protomaps` in the UI.
- Offline labels use only the bundled Noto Sans Regular, Medium, and Italic glyph ranges 0–511 from `protomaps/basemaps-assets`; those font assets are redistributed under the included SIL Open Font License 1.1. Icon-only symbol layers are omitted and icon properties are stripped from retained text layers, so the S0 style has no sprite dependency or network asset request.

## Coach providers, credentials, and local history

- Runtime inference for MVP uses **OpenCode Go**. The app never fails over or switches providers automatically; the isolated OpenRouter probe adapter remains post-MVP groundwork rather than an S0/MVP acceptance dependency.
- OpenCode Go pins `deepseek-v4-flash` through its OpenAI-compatible Chat Completions API at `https://opencode.ai/zen/go/v1`. Requests use the selected provider’s Bearer key and carry the request run ID as `x-opencode-session`, matching OpenCode’s per-conversation routing convention.
- The retained experimental OpenRouter adapter pins `openai/gpt-4o-mini-2024-07-18` with `OpenAI` as the sole allowed upstream and keeps fallback/data-collection protections, but live OpenRouter support is deferred until after MVP.
- A curated provider/model catalog is deferred. OpenCode Go is the supported MVP path rather than a user-editable endpoint or model field.
- Normal builds accept runtime BYOK entry only through platform secure storage. For repeated S0 testing, explicit `:probe` Android tasks may load a scoped rotatable OpenCode Go key from the ignored mode-600 `.env.android-probe` file. The key is compiled only into debug builds and copied into OpenCode Go's secure-storage account when that account is missing; existing credentials are never overwritten, OpenRouter never receives it, and release builds cannot include it. Probe APKs remain sensitive/extractable artifacts and are never distributed. `fnox.toml` contains generic development logging configuration, not installed-app credentials.
- OpenCode Go and OpenRouter keys use separate secure-storage accounts. The existing `openrouter-api-key` account is preserved; OpenCode Go uses `opencode-go-api-key`. Switching or deleting one provider never exposes or removes the other key.
- Conversations, messages, evidence references, accepted plans, and all other non-secret user data remain locally readable without an API key.
- Removing the OpenCode Go key disables future inference but does not remove local conversations.
- Runtime keys are stored by Rust through `keyring-core`: Android uses encrypted SharedPreferences protected by Android Keystore; Linux uses Secret Service; Apple and Windows builds use their native stores. No command returns a key to React.
- API keys are excluded from ordinary exports/backups and must be entered again after restore. Generated Android projects set `allowBackup=false`, disable legacy full backup, and install cloud/device-transfer exclusion rules.
- Activity summaries, deterministic metrics, goals, and calendar data may be sent only to the configured OpenCode Go endpoint during MVP.
- Personal notes are opt-in and disabled initially. Exact route coordinates are excluded initially.
- Allow at most five model/tool rounds per request, use bounded query pages and output/context limits appropriate to the selected model, and never retry automatically after cancellation. The OpenCode Go path limits prompts to 2,000 characters and output to 512 tokens, applies a 10-second connection timeout and 90-second total request timeout, and does not configure automatic retries for timeout or rate-limit failures. The probe tool returns a fixed invented activity summary (5,000 m, 1,800 s, five laps); it does not access the imported library.

## Delivery policy

- Each phase S0–S8 is delivered as exactly one PR, including the larger S2 and S7 phases.
- Focused commits and intermediate verification keep each phase reviewable.

## Deferred input

- Resting HR, maximum HR, and desired bpm zone boundaries are required before S2 acceptance, not before S0 starts.
