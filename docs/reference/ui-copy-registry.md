# UI copy and message registry

Maintain app-authored interface text in the English, Spanish and Galician catalogues, including the splash screen, accessibility labels, status announcements, map controls, chart labels and developer probes. Paraglide compiles the catalogue into typed functions in the generated `src/paraglide/` directory.

Keep user content, provider responses, stored coach evidence and tool transcripts, imported metadata, proper names and required attribution in their original form. Technical disclosures can show the original diagnostic, method version or data definition. Native file pickers and third-party widgets supply their own system text.

Rust sends stable metric identifiers and structured `MetricIssue` values. Map them in `src/lib/tauri-metrics.ts`. Preserve the original English diagnostic for existing consumers. Achievement headings use `kind` and the numeric `target` from Rust, measured in metres for distance records and seconds for duration efforts.

## How the registry works

- `project.inlang/settings.json` sets `baseLocale` to `en`, registers `en`, `es` and `gl` and loads the message-format plugin from `node_modules`, so compilation is offline and lockfile-pinned.
- Vite and Vitest compile the messages on startup through `paraglideVitePlugin`. `pnpm typecheck` and `pnpm build:web` run `pnpm messages:compile` first (`scripts/compile-messages.ts`) so a clean checkout has the declarations `tsc` needs.
- Edit `messages/en.json`, `messages/es.json` and `messages/gl.json` together. `src/paraglide/` is git-ignored, prettier-ignored and oxlint-ignored.
- Settings changes the active Paraglide locale. For dates and decimal formatting, `src/lib/locale.ts` maps English to `en-GB` and passes Spanish and Galician through as `es` and `gl`.
- The developer probes gate on the `import.meta.env.DEV || VITE_ENABLE_PROBES === "1"` check in the probe routes and the settings probe section. Development and explicit probe builds (`VITE_ENABLE_PROBES=1`, set by the `:probe` mise tasks) keep them; shipped builds fold the check and tree-shake the probe screens.

```ts
import { m } from "@/paraglide/messages.js";

m.activities_import_button(); // "Import FIT"
m.today_recent_activity_count({ count: 3 }); // "3 activities"
```

## Adding or changing a message

1. Add the key in the same feature group in all three catalogues. Translate the wording and preserve the interpolation names and plural branches.
2. Name keys for their purpose using `<feature>_<element>_<purpose>` in `snake_case`, such as `activities_import_button`.
3. Use `{name}` for interpolation. For plurals, follow `today_recent_activity_count` in `messages/en.json`. Declare `input count` and `local countPlural = count :plural`, select on `countPlural` and provide `match` entries for `countPlural=one` and `countPlural=other`. For enumerated values, follow `tracking_goal_summary_label`, including its wildcard fallback.
4. Format dates with `src/lib/date.ts`, decimals with `formatDecimal` and durations and distances with the existing format helpers. Pass numeric counts to plural selectors.
5. Call the message function in components, label maps and tests. Map known error codes to `error_*` messages and reserve raw diagnostics for technical details.
6. Run `mise run typecheck`, `mise run test:tooling` and the feature tests. Check calendar layout with `mise run test:browser` in all three languages.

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

The `scripts/ui-copy.test.ts` suite in `mise run test:tooling` compares keys, plural branches and interpolations across the three catalogues. It also checks for hardcoded JSX text, text attributes, direct status strings and DOM accessibility labels. The check parses source files with Vite. It cannot infer the content of arbitrary variables, function calls or backend payloads. Review those at their rendering sites and test their mappings with representative data.

- Assert by role and name through the registry: `getByRole(name: m.key())`, `getByLabelText(m.key())`, `getByText(m.key({ count }))`. Literal strings remain only in data-format assertions such as `"6.00 km.*40:00"`.
- `aria-label` matches the visible text (label-in-name). Toggle buttons keep one stable label and expose state through `aria-pressed`.
- Check visible English selectors and assertions in all three Pixel AVD flows under `.maestro/flows/` (`smoke.yaml`, `archives.yaml` and `opencode-go-probe.yaml`). Keep stable accessibility identifiers such as `nav-activities` and `route-replay-play` intact.
