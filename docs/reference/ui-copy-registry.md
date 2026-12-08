# UI copy and message registry

Every user-facing string that React renders — visible text, `placeholder`, `aria-label`, `<title>` and `role="status"` announcements — lives in `messages/en.json`. Paraglide JS compiles that file into typed functions under `src/paraglide/`, which is generated and not tracked. Components, plain modules and tests import the same functions, so changing copy never changes a test unless the meaning changed. Rust-owned contract data stays outside the registry: metric headings are mapped to registry keys in `src/lib/tauri-metrics.ts`, while raw technical payloads (parser metadata labels, tracker state, provider key-test diagnostics) render only in collapsed technical-details sections.

## How the registry works

- `project.inlang/settings.json` sets `baseLocale` to `en`, lists `locales` (currently only `en`) and loads the message-format plugin from `node_modules`, so compilation is offline and lockfile-pinned.
- Vite and Vitest compile the messages on startup through `paraglideVitePlugin`. `pnpm typecheck` and `pnpm build:web` run `pnpm messages:compile` first (`scripts/compile-messages.ts`) so a clean checkout has the declarations `tsc` needs.
- Only `messages/en.json` is edited by hand. `src/paraglide/` is git-ignored, prettier-ignored and oxlint-ignored.
- Adding a locale means adding its code to `locales` and a `messages/<locale>.json`; nothing else changes.
- The developer probes gate on the `import.meta.env.DEV || VITE_ENABLE_PROBES === "1"` check in the probe routes and the settings probe section. Development and explicit probe builds (`VITE_ENABLE_PROBES=1`, set by the `:probe` mise tasks) keep them; shipped builds fold the check and tree-shake the probe screens.

```ts
import { m } from "@/paraglide/messages.js";

m.activities_import_button(); // "Import FIT"
m.activities_count({ count: 3 }); // "3 activities"
```

## Adding or changing a message

1. Add the key to `messages/en.json` in its feature group. Groups are separated by a blank line; keys inside a group are alphabetical.
2. Name keys `<feature>_<element>_<purpose>` in `snake_case`, after what the string is for, never after its current wording: `activities_import_button`, not `import_fit`. Feature prefixes in use: `common`, `layout`, `today`, `activities`, `chart`, `map`, `coach`, `planner`, `tracking`, `settings`.
3. Use the message syntax for anything dynamic: `{name}` for a value, `{count, plural, one {1 activity} other {# activities}}` for plurals, `{kind, select, fit {Recorded} manual {Logged} other {Unknown}}` for enumerated variants, `{'{'}` for a literal brace.
4. Pass values already formatted: dates through `Temporal` and `Intl.DateTimeFormat("en-GB")`, durations and distances through the existing `format` helpers. Raw ISO dates appear only in `datetime` attributes.
5. Use the function wherever the text appears: the component, the plain module that builds a label map, and the test — `screen.getByRole("button", { name: m.activities_import_button() })`.
6. Run `pnpm typecheck` (compiles) and the feature's tests.

Never render `String(error)`. Map the error `code` to an `error_*` message and show the raw detail only inside a Technical details disclosure.

## Copy rules

1. Describe the runner's task and state, never the stack, the model, the pipeline or the prompt history. No sprint IDs, version strings, column names or Rust identifiers in messages.
2. No eyebrow above a heading. If a heading needs one to make sense, rename the heading.
3. Badges only for exceptional or in-flight states; nothing perpetual, nothing animated unless work is in progress.
4. `role="status"` regions render only after a state change, never on load.
5. A hint only where it changes what the user does next; no taglines under page titles, no sentence beside a button that repeats it.
6. Plain verbs and nouns. No "unlock", "seamless", no semicolon status strings ("Saved; plan completed").
7. One vocabulary per concept (table below).

## Vocabulary

| Concept                    | UI term                            | Retired                                      |
| -------------------------- | ---------------------------------- | -------------------------------------------- |
| Recorded or manual session | activity                           | actual, workout (planner context)            |
| FIT device record          | source, device                     | FIT source, exporter                         |
| Goal period                | Repeats (Weekly, Monthly, Yearly)  | cadence (reserved for strides/min)           |
| Load method                | HR-based load (TRIMP), Session RPE | HR TRIMP, HR-reserve TRIMP, `hrReserveTrimp` |
| Starting fitness           | Starting fitness (CTL, ATL)        | seed, owner seed, zero-history seed          |
| API credential             | OpenCode Go key                    | provider key                                 |
| Map data                   | map pack                           | archive, override, pinned pack               |
| Coach tool run             | step                               | tool call, work performed                    |
| Evidence                   | source                             | data read, evidence                          |
| Pace                       | min/km                             | m/s, seconds/km                              |
| Day completeness           | (not shown)                        | Full, Partial, No entry                      |

## Provenance and technical details

Metrics, plans, coach messages and map packs expose method versions, coverage, quality flags, comparison definitions, hashes and parser details by contract. They are shown in one collapsed `<details>` titled "Technical details" per screen, not as labels on individual cards. Cards carry the value, its unit and any exceptional note.

## Palette and containers

- Tokens: `accent` (yellow) for brand and selection, `warning` (amber), `error` (red). Lime, rose and blue are not used for UI chrome; zone colors are a single hard-coded data-viz palette.
- Lists use `divide-y`; the row is the link. Borders are reserved for true containers — map, chart surface, composer, import status, proposal, alerts — and never nest.

## Tests and end-to-end

- Assert by role and name through the registry: `getByRole(name: m.key())`, `getByLabelText(m.key())`, `getByText(m.key({ count }))`. Literal strings remain only in data-format assertions such as `"6.00 km.*40:00"`.
- `aria-label` matches the visible text (label-in-name). Toggle buttons keep one stable label and expose state through `aria-pressed`.
- Maestro flows locate copy-bound elements by accessibility identifier (`id:`), so copy changes do not touch `.maestro/flows/smoke.yaml` (the OpenCode probe flow keeps visible-text selectors for the probe section names). Flows stay Pixel-AVD-scoped.
