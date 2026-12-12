# Local-first storage and AI privacy

This document explains what stays strictly on your device, what leaves it when you enable the AI coach, and how consent revocation and backups work.

## On-device authority

Originals, activities, deterministic metrics, athlete profiles, goals, shoes, planner entries, notes, and chat history live authoritatively on your device in local storage and SQLite.

- **Works offline without an account or key:** Importing FITs, analyzing metrics, browsing offline Galicia maps, tracking goals, and editing your training calendar require neither network access nor an API key.
- **No hidden network traffic:** CorrePlatano includes no ads, telemetry, remote fonts, or background cloud uploads.

**Optional data sources.** Health Connect exercise access is requested on demand on supported Android devices. Saving a run or walk creates a manual journal entry. Revoking access stops new reads but leaves previously saved data in the library. A folder connection is separate and checks the chosen folder when Activities opens or resumes. See [workout import](../how-to/manage-workouts.md).

## Credentials and secure storage

API keys are never written to SQLite, WebView storage, application logs, prompts, or workspace backups:

- **Native vault:** Keys live in platform secure storage via `keyring-core` (Android Keystore-backed encrypted SharedPreferences on Android, Secret Service on Linux, native stores on Apple/Windows).
- **Provider isolation:** `opencode-go-api-key` and the optional `openrouter-api-key` slot are isolated. There is no silent fallback or redirect forwarding (`HTTPS` redirects are disabled).
- **Local chat independence:** Deleting your OpenCode Go key stops future OpenCode Go requests while keeping all existing local conversations readable.

## Outbound coach data and consent categories

When you send a message in the main **Coach** conversation, Rust reconstructs context locally and communicates only with OpenCode Go (`https://opencode.ai/zen/go/v1`, model `deepseek-v4-flash`, using the local conversation ID as `x-opencode-session` routing metadata).

Two categories have fixed rules, while five optional categories can be toggled in **Settings → Coach and privacy**:

| Category                  | Behavior                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------- |
| **Conversation text**     | Required while sending: your current prompt plus eligible completed prior messages.         |
| **Route coordinates**     | Coach tools exclude GPS tracks. Text you enter yourself can contain locations.              |
| **Activity facts**        | Enabled by default: IDs, dates, sports, recorded summaries, laps, source identity.          |
| **Deterministic metrics** | Enabled by default: locally calculated values, units, coverage, quality, versions.          |
| **Goals and schedule**    | Enabled by default: goals, progress, plans, links and counts of accepted changes.           |
| **Planning context**      | Enabled by default: availability, days off, key dates, phases, preferences and constraints. |
| **Notes**                 | **Off by default**: activity, journal, and plan note text.                                  |

### How consent revocation works

Consent changes apply immediately to future requests (checked against `consentRevision`):

1. Revoking a category blocks new tool queries for that category.
2. Every stored message, tool result, evidence snapshot, and proposal carries category lineage; historical assistant messages and tool outputs that relied on a newly revoked category (or whose lineage cannot be established) are **omitted from future outbound context**.
3. Revocation never deletes local history from your screen, and cannot recall text already transmitted in earlier requests.

Every main conversation run records an expandable **Shared with OpenCode Go** audit block showing the categories and local evidence/tool sources used.

## Why a follow-up can have gaps

The [four-week question](../how-to/configure-opencode-go-coach.md#review-four-weeks-of-changes) stays in the composer until you send it. The summary uses current permissions and eligible plans with directly accepted changes. It excludes proposal rationale and conversation prose. The conversation itself still follows the history rules above. Linked workout counts require activity sharing.

Local schedule warnings can still appear when planning context is private. A warning during proposal review does not give the provider permission to read the underlying rule.

## Optional exchanges

**Ask another model** sends the single question you type to the service you select. It has no history, evidence tools or planner access. The local option requires a separately installed llama.cpp server. The app sends requests to `127.0.0.1:8080` and never retries them online. OpenRouter uses its own key and sends the question to OpenAI. [Review the service settings](../how-to/configure-opencode-go-coach.md#ask-a-different-model) before sending personal data.

**Nearby workout sync** shares missing original files with the paired device, including any locations, device identifiers, embedded notes and health information. Both peers must opt in to exchange optional notes and effort ratings. The receiving athlete reviews the proposed changes. Coach sharing controls apply only to the main conversation. **Make a workout card** saves a local PNG of the preview with the sport and selected measurements. You control any further sharing.

## Reviewed proposals and workspace backups

- **No autonomous calendar edits:** Coach planning tools only create preview cards (`propose_plan_changes`) bound to the current `calendarRevision`. Accepting applies changes atomically; **Undo changes** checks row revisions so unrelated manual edits made afterward are preserved or flagged as conflicts.
- **Portable backups:** **Back up library** exports one unencrypted, checksummed file containing authoritative data (including FIT originals, plans, and conversations) while excluding API keys and keeping current sharing settings on restore. Treat backup files as private data.
- **Encrypted backup** protects the exported backup with a separate passphrase. The [recovery guide](../how-to/export-and-restore.md) explains restore and sync boundaries.
