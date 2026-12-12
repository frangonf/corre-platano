# Configure OpenCode Go coach

Use this guide to connect your personal OpenCode Go API key, control which training categories the coach can access, and review or undo coach calendar proposals.

## 1. Get and save an OpenCode Go API key

1. Sign in at `https://opencode.ai/zen`, subscribe to OpenCode Go, and copy your API key.
2. In CorrePlatano, open **Settings → Coach and privacy**.
3. Paste the key into **OpenCode Go API key** and select **Save key**.
4. Select **Test key** to run a minimal connectivity check without sending any athlete history.

To stop future requests at any time, select **Remove**. Existing local conversations stay readable on your device.

## 2. Choose shared data categories

Under **Settings → Coach and privacy → Shared data categories**, toggle which local data the coach may include or retrieve:

- **Activity facts** (IDs, dates, sports, recorded summaries, laps, source identity)
- **Deterministic metrics** (calculated values, units, coverage, quality, method versions)
- **Goals and schedule** (goals, progress, structured plan entries, statuses, links)
- **Planning context** (your availability, key dates, preferences, and constraints)
- **Notes** (activity, journal, and plan notes — **off by default**)

At least one category must stay enabled. Changes apply to all future requests; route GPS coordinates are never shared.

## 3. Chat and inspect evidence

1. Open **Coach** in the bottom navigation bar.
2. Use the conversation menu (**Open conversations**) to start a **New conversation**, **Rename**, or **Delete** a thread.
3. Ask a question (up to 8,000 characters) and send. While a response streams, select **Stop** to cancel immediately.
4. Expand **Shared with OpenCode Go** or tap returned evidence cards to jump straight to the cited activity or calendar date.

You can also start from an activity, the planner week or goal progress. Check the relevant sharing category in **Coach and privacy**, review the suggested question and select **Use this question**. Edit it in the composer before selecting **Send message**. Opening the preview sends nothing.

## 4. Review, accept, or undo a planner proposal

When the coach suggests schedule updates, it creates a **Proposed plan changes** preview card rather than editing your calendar automatically:

- Inspect each listed create, update, move, or delete change and its reason.
- Select **Accept** to apply all changes atomically against the current calendar revision, or **Reject** to leave the calendar untouched.
- After accepting, select **Undo changes** on the card to revert those entries while preserving unrelated manual edits made afterward (or surface a conflict if an entry was edited later).
