# Configure OpenCode Go coach

Use this guide to connect your personal OpenCode Go API key, control which training categories the coach can access, and review or undo coach calendar proposals.

## 1. Get and save an OpenCode Go API key

1. Sign in at `https://opencode.ai/zen`, subscribe to OpenCode Go, and copy your API key.
2. In CorrePlatano, open **Settings → Coach and privacy**.
3. Paste the key into **OpenCode Go key** and select **Save key**.
4. Select **Test key** to run a minimal connectivity check without sending any athlete history.

To stop future requests at any time, select **Remove**. Existing local conversations stay readable on your device.

## 2. Choose shared data categories

Under **Settings → Coach and privacy → Shared data categories**, toggle which local data the coach may include or retrieve:

- **Activity facts** (IDs, dates, sports, recorded summaries, laps, source identity)
- **Deterministic metrics** (calculated values, units, coverage, quality, method versions)
- **Goals and schedule** (goals, progress, structured plan entries, statuses, links and accepted change counts)
- **Planning context** (your availability, days off, key dates, named phases, preferences and constraints)
- **Notes** (activity, journal, and plan notes — **off by default**)

At least one category must stay enabled. Changes apply to future requests. Coach tools exclude route coordinates. Anything you type into the message itself can be sent.

## 3. Chat and inspect evidence

1. Open **Coach** in the bottom navigation bar.
2. Use the conversation menu (**Open conversations**) to start a **New conversation**, **Rename**, or **Delete** a thread.
3. Ask a question (up to 8,000 characters) and send. While a response streams, select **Stop** to cancel immediately.
4. Expand **Shared with OpenCode Go** or tap returned evidence cards to jump straight to the cited activity or calendar date.

You can also start from an activity, the planner week or goal progress. Check the relevant sharing category in **Coach and privacy**, review the suggested question and select **Use this question**. Edit it in the composer before selecting **Send message**. Opening the preview sends nothing.

### Ask about a reviewed interval session

[Review and confirm the intervals](manage-workouts.md#review-intervals-in-a-structured-workout) first. Then open Coach from that activity and ask “How did my work intervals compare with their targets? Cite the recording and flag any missing matches.”

The activity detail tool can include the first 60 steps and full match counts when **Activity facts**, **Deterministic metrics**, **Goals and schedule** and any categories used to create the saved and current plans are enabled. Unknown plan origins or missing consent keep the review out of the response. A missing match leaves the step's execution unknown.

The interval section includes duration or distance targets, optional pace targets and matched timer time, distance, pace and lap or sample origin. It excludes unconfirmed suggestions, heart rate, free text and coordinates. Other sections of the activity response can include lap heart rates and permitted notes. The past-session comparison stays local.

### Review four weeks of changes

1. In a new conversation choose **Review my last four weeks of plan changes**. The question fills the composer. Edit it before selecting **Send message**.
2. Ask for dated evidence and compare the cited plans with **Plan → Calendar**. [Follow-up limits](../reference/training-calendar.md#coach-follow-up) apply. A plan with no visible workout link may have been completed.
3. Check **Shared with OpenCode Go**. If a source is absent, review the date range and [sharing permissions](../explanation/local-first-and-ai-privacy.md). Leave any category disabled that you do not want to share.

## 4. Review, accept, or undo a planner proposal

When the coach suggests schedule updates, it creates a **Proposed plan changes** preview card rather than editing your calendar automatically:

- Inspect each listed create, update, move, or delete change and its reason.
- Review highlighted days off or key dates. Confirm the exception only if intentional. The app checks saved rules locally, even if you keep planning context private. If the schedule cannot load, retry or reject the proposal.
- Select **Accept** to apply all changes atomically against the current calendar revision, or **Reject** to leave the calendar untouched.
- After accepting, select **Undo changes** on the card to revert those entries while preserving unrelated manual edits made afterward (or surface a conflict if an entry was edited later).

## Ask a different model

Open **Coach → Ask another model**. This optional, separate form sends only the question you enter. Switching providers clears the draft and reply. The main conversation, its tools, and reviewed plan changes continue to use OpenCode Go.

- For [llama.cpp](https://github.com/ggml-org/llama.cpp/tree/master/tools/server), run your trusted model with the server bound to `127.0.0.1:8080` on this device. Choose **llama.cpp · local**. The app uses the server's model.
- For [OpenRouter](https://openrouter.ai/docs/api/reference/overview), select **OpenRouter · online**, save a separate OpenRouter key, review the question and explicitly send it. Requests use the existing GPT-4o mini configuration with only OpenAI allowed upstream and fallbacks disabled. Remove the key here when finished.

CorrePlatano includes no model weights or model server. The local option requires a separately managed llama.cpp server on the same device. Embedded Android inference is deferred. A desktop server is outside a phone's loopback interface. Local requests use a fixed loopback address with no proxy, redirect, API key or automatic online fallback. Only run a service you trust. It can log or forward requests independently. Cancelling stops waiting for a response and cannot recall data already sent.

To check an installed llama.cpp server with a synthetic question, run `mise exec -- cargo test --manifest-path src-tauri/Cargo.toml --lib local_llama_smoke -- --ignored`. This checks transport and a nonempty reply. Model quality requires separate evaluation.
