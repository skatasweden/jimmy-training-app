# Abilities, zones, learning, onboarding and MCP — design

**Date:** 2026-11-23 · **Status:** built and proved end to end against the local Worker (§9), merged as PR #88 and
**live on finsksisu.app since 2026-11-24** (tag `79fb5ca`, version `a6b10713…`; staging smoke with a
throwaway account: shared-exercise rules, abilities and MCP over both credential forms, 34 tools) — Erik has not
seen it yet. Decided by delegation (Erik:
"you can do this yourself … take your own initiative … I am going away, you have to manage on your
own"), so every choice below that is not marked **ERIK** is Claude's call and can be overruled.
Builds on `2026-11-23-digital-coach-design.md` (the coach script and the player) — read that first.

## 1. What Erik asked for

**ERIK, 2026-11-23** (translated):

- "What about more time-based training, say 5 min easy, 30 seconds hard?"
- "And if there actually are watts and such that you should try to hold? The simplest would be
  hard / easy / moderate, but you may want to train by your own FTP, VO2max. So through the open
  API you choose moderate, easy, hard on things like conditioning and intervals — but it should be
  possible to choose zones, so that it can be converted to other units."
- "Then you need a place on your own account to enter your abilities — and the AI must be able to
  enter them through the open API."
- "Since there are statistics, the system should be able to update and learn from how you actually
  train, so that it comes out right — then you can build programs by ability, say 70 % of max, and
  the system can suggest from earlier data or from data you entered with the AI." He pasted the
  1RM formulas: Epley `w × (1 + r/30)`, Brzycki `w × 36 / (37 − r)`, Lombardi `w × r^0.10`,
  O'Conner `w × (1 + 0.025 r)`.
- "But the system should be super simple: all these special functions exist only in the web
  dashboard and the open API, so an AI can create an ability on yourself — you chat with your AI,
  tell it what you can do, and the AI sets the system up so the coming workouts get good
  recommendations. So the API should maybe have an onboarding GET with questions to the user."
- "It would be really nice to have an MCP so you can connect Claude from the phone and log and
  update."

## 2. Goals, non-goals, anti-goals

**Goals**

1. A workout can say how hard timed work is in the simplest words (easy / moderate / hard) and
   every person sees it in their own numbers (watts, heart rate, pace) when they have told the
   system what they can do.
2. A workout can say "80 % of max" and every person sees their own kilos.
3. One place per account holds what you can do (abilities). An AI can read and write it through
   `/api/v1`; a person can in the web dashboard.
4. The system learns the strength numbers from what is logged, uses them when nothing is entered,
   and suggests an update when the logs say you are stronger than the entered number.
5. An AI gets the questions to ask a new user from the API (onboarding).
6. Claude can be connected to the account as an MCP connector and do what the API can do,
   including logging training from the phone.
7. ~~The phone app stays as simple as it is: it shows the numbers, it never asks for them.~~
   Reversed 2026-11-27 (Erik: "on the phone you want to be able to enter your own ability — not only an AI"):
   the phone's Förmåga page edits them too, spec `2026-11-27-phone-abilities-edit-design.md`. The
   session player still only shows them.

**Non-goals**

- ~~Editing abilities on the phone.~~ Reversed 2026-11-27 (see goal 7). Heart-rate or power data from devices. Learning endurance
  abilities (FTP, max heart rate, pace) from logs — nothing logged today can carry them.
- ~~A history of ability values over time (only the current value is stored; the logs are the history).~~
  Reversed 2026-11-26 (Erik): every change is kept in `athlete_ability_history` (migration
  `20261126500005`, `GET /api/v1/abilities/history`) so progress can be shown over time.
- EMOM as its own structure; a spoken coach.
- OAuth for the MCP endpoint (see §4.7).

**Anti-goals**

- A second place that decides what a set asks for. The coach script stays the one definition; the
  personal numbers are part of it.
- Rewriting a logged session when an ability changes. A session freezes the abilities it was
  started with.
- Refusing a workout because the person has not entered an ability. Without it the page shows the
  relative ask ("80 % av 1RM", "Hårt").

## 3. Approaches

| | What | Trade-off |
|---|---|---|
| A | Zones and percentages stay text the athlete interprets | Nothing to build; no personal numbers, nothing to learn from |
| B | **Chosen.** Relative asks in the prescription (zone, % of FTP, % of 1RM), one abilities record per account, the server resolves them into the coach script per person | One new table, one new engine folder, additive API |
| C | Per-athlete copies of every workout with absolute numbers written in | Simple to show, but a program stops being shareable and every ability change means rewriting workouts |

B: a public program must fit everybody who follows it, so the program says the relative thing and
the account holds the personal thing.

## 4. The design

### 4.1 Abilities — what an account can do

One table, **`athlete_abilities`** (migration `20261123000021_athlete_abilities.sql`), one row per
(space, person, metric, exercise):

| Column | |
|---|---|
| `id` uuid pk · `org_id` → organizations (cascade) · `user_id` → auth.users (cascade) | |
| `metric` text, CHECK in the closed list below | |
| `exercise_id` uuid null → exercises — set exactly when `metric = 'one_rm_kg'` (CHECK) | |
| `value` numeric(8,2), > 0 | |
| `source` text CHECK in (`entered`, `from_set`) | how the value was given |
| `basis` jsonb null (object) | `from_set`: `{ weight_kg, reps, formula }` |
| `measured_on` date null · `note` text null (≤ 280) · `created_at` · `updated_at` (trigger) | |

Unique per (org_id, user_id, metric, exercise_id) with NULL exercise treated as one value (a
`NULLS NOT DISTINCT` unique index, or two partial unique indexes). RLS: SELECT own row
(`user_id = (select auth.uid())`); no client writes; service role writes. Hard delete is allowed
(a setting, not a record). Follow "Database Lint & Realtime Conventions" in CLAUDE.md.

**Metrics** (the closed list, `server/ability/metrics.ts`, with unit and range):

| metric | unit | range | used for |
|---|---|---|---|
| `one_rm_kg` (per exercise) | kg | 1–1000 | `percent_rm` loads → kilos |
| `max_hr_bpm` | beats/min | 80–240 | zones and `percent_max_hr` → beats/min |
| `ftp_w` | watts | 30–700 | zones and `percent_ftp` → watts |
| `threshold_pace_s_per_km` | s/km | 120–900 | zones → pace |
| `vo2max` | ml/kg/min | 10–100 | kept and shown; no conversion in this version |
| `body_weight_kg` | kg | 20–300 | kept and shown (W/kg on the abilities page) |

**Engine folder `server/ability/`** (pure where possible, same style as `server/coach/`):

- `metrics.ts` — the list above, validation.
- `formulas.ts` — the four 1RM formulas, pure: `estimateOneRm(weight_kg, reps, formula = 'epley')`.
  Valid for reps 1–12; reps 1 → the weight itself. Result rounded to 0.5 kg.
- `zones.ts` — the zone table and `resolveZone` (§4.3).
- `learn.ts` — estimates from the logs (§4.4).
- `read.ts` — `readAbilities(supabase, orgId, userId)` → the DTO below; `effectiveAbilities(...)` →
  the compact object the coach script and a session snapshot use.
- `write.ts` — `setMetric`, `setExerciseMax` (`{ one_rm_kg }` or `{ from_set: { weight_kg, reps,
  formula? } }` — the server does the formula), `deleteMetric`, `deleteExerciseMax`.
- `routes.ts` — in-app routes, mounted in `server/mountRoutes.ts`.

**AbilitiesDto** (in-app and `/api/v1`, one shape):

```
{
  metrics: { max_hr_bpm: { value, source, measured_on, note, updated_at } | null, ftp_w: …, … },   // every non-exercise metric, null when not set
  exercises: [ {
     exercise: { id, name },
     entered:   { one_rm_kg, source, basis, measured_on, note, updated_at } | null,
     estimated: { one_rm_kg, formula: 'epley', from: { weight_kg, reps, session_id, date }, alternatives: { brzycki, lombardi, oconner } } | null,
     effective_one_rm_kg: number,            // entered ?? estimated
     suggestion: { one_rm_kg, reason } | null   // see §4.4
  } ],                                        // every exercise that has an entered value or an estimate, by name
  zones: [ { zone: 1..5, level, bpm: {min,max} | null, watts: {min,max} | null, pace_s_per_km: {min,max} | null, rpe: {min,max} } ]   // the person's own zone table
}
```

**In-app routes** (`/api/abilities`, self-only — the space's one member):

- `GET /:orgId` → AbilitiesDto
- `PUT /:orgId/metrics/:metric` `{ value, measured_on?, note? }` · `DELETE /:orgId/metrics/:metric`
- `PUT /:orgId/exercises/:exerciseId` `{ one_rm_kg, … }` or `{ from_set: { weight_kg, reps, formula? }, … }` · `DELETE /:orgId/exercises/:exerciseId`

Every write answers the fresh AbilitiesDto. Abilities are personal data: add them to
`server/user/gdpr-export.ts`.

### 4.2 How hard — new load kinds

`server/workout/prescription.ts` `LOAD_KINDS` gains three (the prescription is jsonb validated in
TypeScript — no migration):

| kind | value | means |
|---|---|---|
| `zone` | integer 1–5 | effort zone. **Input alias:** `{ kind: 'zone', level }` with `level` ∈ `very_easy` (1) · `easy` (2) · `moderate` (3) · `hard` (4) · `max` (5) is normalised to `value`. Stored and read back as `value`. |
| `watts` | 1–2000 | an absolute power target |
| `percent_ftp` | 1–300 | percent of the person's FTP |

`percent_max_hr`, `percent_rm`, `rpe`, `kg` … stay as they are. "5 min easy, 30 s hard" is one row
with sets `[{ time_s: 300, load: {kind:'zone', level:'easy'} }, { time_s: 30, load: {kind:'zone',
level:'hard'} }, …]` and `rest_s: 0` — the clock already chains timed sets with no rest.

New coach warning **`intensity_missing`**: a timed set (`time_s`) of an exercise whose
`movement_pattern` is `locomotion` and whose load is `free` without text or `bodyweight` — "say how
hard: load { kind: 'zone', level: 'easy' | 'moderate' | 'hard' }". A set that carries its own `rpe`
or `rir` already says how hard and is not warned about (added after review, 2026-11-23).

### 4.3 Zones — one scale, converted per person (`server/ability/zones.ts`)

| zone | level | Swedish · English | % of max HR | % of FTP | % of threshold speed | RPE |
|---|---|---|---|---|---|---|
| 1 | very_easy | Mycket lätt · Very easy | 50–60 | 40–55 | 65–78 | 1–2 |
| 2 | easy | Lätt · Easy | 60–70 | 56–75 | 78–88 | 3–4 |
| 3 | moderate | Måttligt · Moderate | 70–80 | 76–90 | 88–95 | 5–6 |
| 4 | hard | Hårt · Hard | 80–90 | 91–105 | 95–102 | 7–8 |
| 5 | max | Max · Max | 90–100 | 106–130 | 102–115 | 9–10 |

`resolveZone(zone, abilities)` → `{ bpm, watts, pace_s_per_km, rpe }`, each a `{min, max}` range or
null when the ability is missing (RPE is always there). Pace: speed fraction f of threshold speed →
pace = threshold_pace / f (so the faster end is the smaller number: `min` = fastest). Round bpm
and watts to whole numbers, pace to whole seconds.

### 4.4 Learning from the logs (`server/ability/learn.ts`)

Calculated on read, never stored (docs/ARCHITECTURE.md "stored vs calculated").

- **Estimated 1RM per exercise:** the best Epley value over the person's logged sets of that
  exercise in the last 90 days — sets of completed, not soft-deleted sessions, outcome not
  `skipped`, `weight_kg > 0`, reps 1–12. The DTO carries the set it came from and the other three
  formulas' values for the same set.
- **Effective 1RM** = entered ?? estimated. So with nothing entered, a few logged weeks are enough
  for `percent_rm` to turn into kilos.
- **Suggestion:** when both exist and estimated ≥ entered × 1.025 → `suggestion: { one_rm_kg:
  estimated, reason: 'logged_more' }` ("you lifted 100 kg × 5 on 12 Nov — that points to 116.5 kg").
  The system never changes an entered value by itself; accepting a suggestion is a normal
  `PUT …/exercises/:id { one_rm_kg }`. No suggestion to lower.

### 4.5 The coach script carries the personal numbers

`buildCoachScript(rows, abilities?)` — each step gets **`guide`** (null when there is nothing to add):

```
guide: {
  zone: 1..5 | null,                 // load.kind = zone
  level: 'very_easy' | … | null,
  kg: number | null,                 // percent_rm × effective 1RM of that exercise, rounded to 2.5; percent_top_set × the row's heaviest resolved set
  watts: { min, max } | null,        // zone → range · percent_ftp / watts → min = max
  bpm: { min, max } | null,          // zone → range · percent_max_hr → min = max
  pace_s_per_km: { min, max } | null,// zone → range
  rpe: { min, max } | null,          // zone
  from: { one_rm_kg?: { value, source: 'entered' | 'estimated' }, ftp_w?, max_hr_bpm?, threshold_pace_s_per_km? }   // which abilities were used
}
```

- **Sessions:** `startSession` freezes `effectiveAbilities` (only what the workout's rows need) into
  the snapshot as `snapshot.abilities`; the session's `coach` is built with it. Old snapshots
  without it read fine (no guides). An ability changed later never changes a started session.
- **"Done as prescribed"** (`server/session/derive.ts`): a `percent_rm` / `percent_top_set` set whose
  guide has kilos logs those kilos as `weight_kg`. Logging other kilos against a % load is still not
  a deviation.
- **Workout reads:** `WorkoutDto.coach` is resolved for the caller where the route knows the caller
  (in-app and `/api/v1`), so the builder and an AI see the person's numbers; otherwise guides are null.
- **`previous`** on a session in progress: per exercise of the snapshot, the sets of the latest
  completed session that logged it before this one — `{ [exercise_id]: { session_id, date, sets:
  [{ reps, weight_kg, time_s, distance_m }] } }`. Shown as one quiet line in the player.

### 4.6 The open API (`/api/v1` 1.4.0, additive) and onboarding

| Route | Engine |
|---|---|
| `GET /abilities` · `PUT`/`DELETE /abilities/metrics/:metric` · `PUT`/`DELETE /abilities/exercises/:id` | `server/ability/*` |
| `GET /onboarding` | `server/ability/onboarding.ts` |
| `POST /sessions/start` · `GET /sessions/current` · `PUT`/`DELETE /sessions/:id/rows/:position/sets/:setNumber` · `POST /sessions/:id/complete` · `POST /sessions/:id/abandon` | `server/session/*` — the app's live session, now in v1 too (the gap named in the 2026-11-22 spec) |

`GET /onboarding` answers the conversation an AI should have with a new person, generated from the
same constants and from what is already set:

```
{ data: {
    complete: boolean,                       // at least one ability is set
    intro: string,                           // how to run the conversation: one question at a time, skip what the person does not know, never guess a number without saying so
    questions: [ { id, ask: { sv, en }, why, applies_if: string | null, answered: boolean, current: … | null,
                   save: { method, path, body_example }, tips: string[] } ],
    then: string[]                           // what to do after: build or follow a program with relative loads, read coach.warnings, …
} }
```

Questions (in order): what and how often they train and with what equipment (not stored — for the
AI's own planning); body weight; strength — for each main lift, a recent heavy set (→ `from_set`) or
a known max; max heart rate (tip: a recent all-out effort; `220 − age` only as a stated rough
start); cycling FTP (only if they ride with a power meter); running threshold pace (tip: the pace
they can hold for about an hour; a recent 10 km race pace is close); VO2max if their watch shows it.

The integration prompt (`server/api-v1/prompt.ts`) gets a rule "write for everybody, resolve per
person": use `percent_rm`, `zone` (or `level`), `percent_ftp` instead of absolute numbers in
programs meant to be shared; start with `GET /onboarding` for a new person; read `coach.steps[].guide`
to see the person's numbers; tell the person about `suggestion`s in `GET /abilities`. OpenAPI,
`V1_ROUTES`, scopes (reuse the existing resources — the scope list is frozen with a DB CHECK),
`docs/EXTERNAL-API.md` §3.3e.

### 4.7 MCP — Claude as a connector

A remote MCP endpoint in the same Worker: `server/mcp/` (Streamable HTTP, stateless: one JSON-RPC
request → one JSON response; no SSE stream, no session), mounted from `server/mountRoutes.ts`.

- **Tools are a facade over `/api/v1`**, never a second implementation: each tool call is turned
  into a request to the v1 router in-process with the caller's key. A curated set with clear
  descriptions and JSON-Schema inputs (who am I · onboarding · abilities read/write · exercises
  search/add · workouts list/read/create/replace rows · programs list/read/create/days/publish ·
  explore + follow · assignments + today's plan · sessions list/read/import/start/log set/complete)
  plus one generic `api_request { method, path, query?, body? }` so nothing the API can do is out
  of reach.
- **Server `instructions`** = the integration prompt, so a connected Claude knows the domain rules.
- **Auth:** the account's API key. `Authorization: Bearer fs_live_…` for clients that can send a
  header. Claude's custom-connector dialog takes a URL (and OAuth) but no header, so the key may
  also be part of the URL (`/api/v1/mcp/<key>`), handled by the same key check. This is a secret
  URL, not OAuth — a deliberate hobby-project call ("no security work"); written down as such in
  `docs/EXTERNAL-API.md`, with OAuth named as the later proper way. The builder verifies against the
  current MCP specification and Claude's connector documentation and adjusts the transport details
  to what actually connects — the decision that stays fixed is "a facade over v1, the key is the
  credential".
- The API page (`/coach/api`) shows the connector URL and the three steps to add it in Claude.

### 4.8 The web dashboard and the phone

- **Dashboard (desktop only, the build group of the nav): "Förmåga"** at `/o/:orgId/coach/abilities`
  — the metrics as a short form; the person's zone table in their own units; the strength maxes as
  rows (entered · estimated from which set · the value used) with "Använd" on a suggestion and
  "Räkna ut från ett set" (weight × reps → the formula); one line saying an AI can fill this in
  through the API (link to the API page). Coach-dashboard style (hairline rows), not soft cards.
- **Builder:** `PrescriptionEditor` offers the new load kinds — `zone` as five named chips,
  `watts`, `percent_ftp`.
- **Player (phone):** shows, never asks. The set in hand shows the relative ask and the personal
  number ("5 × 80 % av 1RM · ≈ 95 kg"), the kilo stepper starts from it; a zone set shows the level
  word with the person's targets as chips ("Hårt" · "228–263 W" · "152–171 slag/min" · "4:06–4:26
  /km"); the full-screen clock shows the level word as its phase word ("Lätt" / "Hårt") with the
  targets under it; one quiet line "Förra gången: 6 × 80 kg" on the open exercise card. Without
  abilities nothing is missing — the relative ask stands alone.
- Swedish via `t()` with English added; glossary: ability = förmåga, zone = zon, effort level names
  as in §4.3.

## 5. Claude's calls (overrule any of them)

- Five zones, with easy / moderate / hard as zones 2 / 3 / 4; the zone percentages in §4.3.
- Epley is the formula the system uses; the other three are shown beside it.
- Learned values are used when nothing is entered, and only *suggest* when something is.
- 90 days of logs count for the estimate.
- Kilos from a percentage are rounded to 2.5 kg.
- ~~Abilities are edited in the dashboard and the API only; the phone shows them.~~ Reversed 2026-11-27:
  the phone's Förmåga page edits them too; the player only shows them.
- The MCP endpoint is authenticated by the API key, in a header or in the URL.
- `/api/v1` now has the live session (start, log a set, complete) because an MCP that logs from
  the phone needs it.

## 6. Definition of done

`npm run typecheck`, `npx vitest run`, `npm run test:app`, `npx vite build` green; the migration
applied with `npx supabase migration up` (never `db reset`); a happy-path test and a rule test per
new route; `ARCHITECTURE_PRD.md`, `docs/EXTERNAL-API.md`, `app/DESIGN_SYSTEM.md` (the new player
patterns), `app/src/locales/GLOSSARY.md` updated; the flows driven in a phone-sized browser and
the MCP endpoint exercised with real JSON-RPC calls against the local Worker.

## 7. As built — the open API and MCP (2026-11-23)

Where the build differs from §4.6–§4.7, and why. `docs/EXTERNAL-API.md` §3.3e and §3.6 are the
reference for what exists.

- **Scopes.** `abilities` and `onboarding` ride on the existing `sessions` resource (the person's
  own training record; `sessions:write` is the one write an athlete key may hold). `mcp` is a
  contract segment: any valid key may open the endpoint, and each tool call is scope-checked as the
  request it becomes.
- **`GET /sessions/current`** answers `{ "data": null }` (200) when nothing is in progress — an
  AI asking "is there a session?" should not have to treat the normal case as an error.
- **A refused start names the open session**: `details.session_id` beside
  `details.reason: session_in_progress` (also on the import `POST /sessions`).
- **Server instructions are the SHORT form of the integration prompt.** Claude Code shows a model
  only the first 4 096 characters of a server's instructions and the prompt is about 28 000. The
  instructions (`buildMcpInstructions`, under 4 000 characters, same constants) carry the eight
  rules that matter most and point at the tool `get_guide`, which answers the whole prompt
  (`GET /prompt?via=mcp`, an additive query).
- **The prompt lists every endpoint.** The whole OpenAPI document is 191 000 characters — more
  than one tool result can carry (Claude: about 150 000) — so the prompt ends with every route on
  one line (method, path, summary, the fields of the body), generated from `V1_ROUTES`.
- **The key in the URL** is a path segment, `/api/v1/mcp/<key>`; a miss on that form is a JSON 404,
  never a 401 (a 401 makes an MCP client start an OAuth sign-in). `/.well-known/*` reaches the
  Worker and answers a JSON 404 for the same reason (`run_worker_first` in `wrangler.toml`).
- **Two protocol eras on one endpoint**: `initialize` / `ping` for 2025-11-25 … 2025-03-26 and
  `server/discover` with per-request `_meta` for 2026-07-28 (the current specification, which
  Claude's connector asks for first). Lenient where it cannot hurt: the mirrored headers and
  `clientCapabilities` may be absent; `Origin` is not checked.
- **34 tools**: the set in §4.7 plus `get_guide`, `get_onboarding`, `remove_ability`,
  `remove_exercise_max`, `get_public_program`, `get_current_session`, `remove_set_log`,
  `abandon_session`, `set_program_visibility` (publish / unpublish). Assigning a program you built
  yourself, the plan edits, favourites, deletes and duplicates go through `api_request`.
- **The live-session writes have a short answer** (`?view=compact` on the set `PUT` / `DELETE`,
  `complete` and `abandon`; added after review): the set just written, the progress and `next`,
  the next set to do with its guide. The MCP tools `log_set`, `remove_set_log`, `complete_session`
  and `abandon_session` always ask for it — the whole session on every set (20–30 000 characters)
  filled a conversation before an ordinary workout was logged.
- **One set is written atomically** (RPC `session_write_set_log`, migration `20261123000022`,
  added after review): four `log_set` calls sent at once store four sets. A set number above the
  plan must carry a value; a body that is not valid JSON is refused, never read as "no body".
- **Not in v1:** the whole-row verdict and the correction of a completed session stay app-only.
- **Not verified:** a real Claude connector against a public URL (nothing is deployed). Verified
  locally: curl and the official MCP inspector CLI, both credential forms.

## 8. As built — the dashboard, the builder and the player (2026-11-23)

Where the build differs from §4.8, or adds to it. `ARCHITECTURE_PRD.md` §4.2–4.3 and
`app/DESIGN_SYSTEM.md` ("Soft cards", the component table) are the reference for what exists.

- **The metrics form has no save button.** A field is written when it is left (a number sets it, an
  empty field clears it), like the other editors since 2026-08-28. Threshold pace is typed as
  `4:10`. `measured_on` and `note` exist in the API but have no field on the page.
- **"Räkna ut från ett set" is a mode of the row's form**, beside "Ange max" — not a button of its
  own on every row. The page does not preview the result: the server does the formula, and the row
  shows it after the save.
- **The zone table has an effort column** (the RPE range) besides heart rate, watts and pace, so a
  person with nothing entered still sees what the five levels mean.
- **A zone without the person's numbers shows one chip, "Ansträngning 7–8 av 10"** (from the
  guide's RPE range) in the player and on the clock. With any of watts / heart rate / pace it is
  left out.
- **The sets to come carry their kilos too** (` · ≈ 95 kg`), not only the set in hand.
- **One-line summaries**: whole minutes from two up read as minutes (`3 × 2 min`, was `3 × 120 s`),
  and sets that repeat as a block read as the block: `6 × (5 min @ Lätt + 30 s @ Hårt)`. Both apply
  to every load kind, not only the new ones. A rest of 0 reads `utan vila` ("go straight on"), not
  `vila 0 s`.
- **A `percent_rm` / `percent_top_set` set always has a kilo field**, also on an exercise whose
  load type is not `weight`.
- **A zone line in the builder has no RPE and RIR boxes** (a zone already says how hard) unless a
  set carries one, e.g. written through the API — a value is never hidden.
- **The rest controls of the clock were cut at 320px** ("Hoppa öve") since the digital coach; fixed
  here.
- **The clock stays green for every zone**; the level word and five small bars (`ZoneBars`) say how
  hard. During a rest the next set's targets are shown under its line.
- **The full-screen clock shrinks on a short screen** (ring, time and gaps), which it did not
  before — the targets under the phase word needed the room.
- **The connector card is always on the API page**; the whole address is copyable only while the
  key is shown (right after it is made), because the app never sees a key again.
- **After review (2026-11-23):** a `percent_top_set` follows its row's top set per set — each
  other set counts as lifted when it is logged, as planned until then, so a ticked warm-up never
  stands in for a top set still to come. The builder keeps a row whose sets mix target or load
  kinds exactly as stored (read-only, "Gör om raden från första setet" is the way out) — it used
  to fold such a row onto the first set's kinds and save it. On the clock "Sedan" names the next
  bout of the same exercise also across rows; paused, the bout line carries the level. Load
  values follow the language (`82,5 % av 1RM`).
- **Not built:** the builder does not show the person's own numbers beside a row (the workout
  answer carries them in `coach.steps[].guide`), and still does not show `coach.warnings`.

## 9. Proved end to end (2026-11-24)

The whole story was driven against the local Worker (workerd, port 5195) on fresh accounts, with
the four checks green (`typecheck`; `vitest` 61 files / 484 tests; `test:app` 37 files / 189 tests;
`vite build`).

**As an outside AI, with only an API key and curl.** `GET /onboarding` (seven questions, nothing
answered) → body weight, a squat max from a set (100 kg × 5 → 116.5 kg), max heart rate, FTP and
threshold pace saved → `GET /onboarding` says `complete: true`. A workout written with a bare timed
run answers `rest_missing` and `intensity_missing`; the same rows with `{ kind: 'zone', level }` and
`rest_s: 0` answer `warnings: []`. Read back, every step carries the guide in that person's numbers
(80 % → 92.5 kg; easy → 140–188 W, 114–133 beats/min, 4:44–5:21 /km). A program with the workout,
assigned to the key's owner, puts it on Idag.

**Through the MCP endpoint.** `initialize` (2025-11-25 and 2025-06-18), `tools/list` (34 tools),
`get_onboarding`, `get_workout`, `get_abilities`, `set_ability` (and its refusal of a value out of
range as `isError: true`), `whoami` and `api_request` with the key in the URL, `server/discover` and
a tool call in the 2026-07-28 form, and the misses (401 for a wrong key in the header, a JSON 404
for one in the URL and for `/.well-known/*`).

**On a phone-sized screen** (headless Chromium with touch, 390 × 844 and 320 × 568). Idag → "Starta
passet" → the set in hand says `5 × 80 % av 1RM` with `≈ 92,5 kg · Ditt max 116,5 kg`, the stepper
starts on 92,5 and "Klar" stores 5 × 92.5 kg as `done`; 105 kg on the third set is still `done`. The
run shows "Lätt" with the three targets; "Starta 5:00" opens the full-screen clock, which hands over
easy → hard → easy → hard and opens the finish sheet **without a tap** (the 30 s hard bout was
watched in real time; the five-minute bouts were fast-forwarded to their last seconds with the
browser's clock and the hand-over then watched). Nine sets stored, the session completed, Idag says
"1 av 3 klara".

**What the system learned from it.** The abilities page shows the squat estimate 122.5 kg "ur
loggen" from 105 kg × 5 beside the entered 116.5 kg, with the suggestion line; "Använd" writes it.
The RDL, never entered, is used at its estimate (60 kg × 8 → 76 kg). The same is in
`get_abilities` over MCP. The next session of the program then asks for `≈ 97,5 kg · Ditt max
122,5 kg` and shows "Förra gången, 24 nov: 5 × 92,5 kg, 5 × 92,5 kg, 5 × 105 kg".

**The same for an account with no abilities.** `5 × 80 % av 1RM` stands alone with an empty kilo
field, a zone shows "Ansträngning 3–4 av 10" and nothing else, the clock chain runs the same. After
one session with 70 kg × 5 typed in, the next one asks for `≈ 65 kg · Beräknat max 81,5 kg`.

**Fixed on the way:** a row with rest 0 read "vila 0 s" (now "utan vila"); the rest dock cut the
next set's ask to "5 × 80 …" (two lines now, and below 360px the +15 s pill is on the full clock
only); the card summary could leave a lone "s" on its second line; the four formula options on the
abilities page were cut at 320px; a five-digit total ("10800 kg") left its card on the finish sheet
at 320px.

**Not verified, and why**

- **A real Claude connector.** The endpoint is public since 2026-11-24 and answers MCP `initialize`,
  `tools/list` and `tools/call` over both credential forms (proved on staging with curl). Whether
  Claude.ai's own connector dialog accepts the key as a path segment of the URL, and whether a
  connector can be added from the phone app itself, is still untried.
- **Sound and vibration.** The page asks for them at every turn (23 beeps and 8 buzzes were counted
  in one session), but a headless browser has no speaker. iOS Safari does not vibrate at all.
- **A real phone.** `dvh` in the full-screen clock, the safe areas of the installed app and a
  locked screen during a five-minute bout have only been seen in desktop Chromium's phone mode.
- **The workout builder below about 360px**: its page header (Tillbaka · Duplicera · Ta bort) is
  wider than the screen — older than this feature, and the builder is a computer page. The row
  editor with the zone chips fits.
- A set logged with no kilos reads as the bare number of reps ("5") in the player and in "Förra
  gången" — as bodyweight sets have since the digital coach.
