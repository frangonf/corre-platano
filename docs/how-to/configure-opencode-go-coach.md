# Configure OpenCode Go coach

Use this guide to connect your personal OpenCode Go API key, control which training categories the coach can access, and review or undo coach calendar proposals.

## Ask a different model

Open **Coach → Ask another model**. This optional, separate form sends only the question you enter. Switching providers clears the draft and reply. The main conversation, its tools, and reviewed plan changes continue to use OpenCode Go.

- For [llama.cpp](https://github.com/ggml-org/llama.cpp/tree/master/tools/server), run your trusted model with the server bound to `127.0.0.1:8080` on this device. Choose **llama.cpp · local**. The app uses the server's model.
- For [Ollama](https://docs.ollama.com/api/chat), install a local GGUF model and [disable cloud features](https://docs.ollama.com/faq) with `OLLAMA_NO_CLOUD=1` on the server. Run the server on this device at `127.0.0.1:11434`. Enter the installed model name and tag. CorrePlatano checks local model details before sending the question.
- For [OpenRouter](https://openrouter.ai/docs/api/reference/overview), select **OpenRouter · online**, save a separate OpenRouter key, review the question and explicitly send it. Requests use the existing GPT-4o mini configuration with only OpenAI allowed upstream and fallbacks disabled. Remove the key here when finished.

CorrePlatano includes no model weights or model server. The local options require a separate running service on the same device, including on Android. A desktop server is outside a phone's loopback interface. Local requests use fixed loopback addresses with no proxy, redirect, API key or automatic online fallback. Only run a service you trust. It can log or forward requests independently. Cancelling stops waiting for a response and cannot recall data already sent.

To check an installed llama.cpp server with a synthetic question, run `mise exec -- cargo test --manifest-path src-tauri/Cargo.toml --lib local_llama_smoke -- --ignored`. This checks transport and a nonempty reply. Model quality requires separate evaluation.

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
