/**
 * The "one prompt" (spec D17, docs/EXTERNAL-API.md §1): the blob the coach copies into ANY AI
 * (their own Claude/GPT, a script, an automation platform) so it can drive the training API
 * correctly without a bespoke SDK. Generated at request time from the SAME constants the engines
 * enforce — the blob cannot drift from the wire. English by design: the consumer is a machine.
 */
import { LOAD_KINDS, PRESCRIPTION_LIMITS } from '../workout/prescription.js'
import { MOVEMENT_PATTERNS, LOAD_TYPES, EQUIPMENT } from '../exercise/validate.js'
import { SCHEDULE_MODES } from '../program/validate.js'
import { TRANSITIONS } from '../assignment/validate.js'
import { OUTCOMES } from '../session/validate.js'
import { KG_STEP } from '../coach/guide.js'
import { ONE_RM_FORMULAS, ONE_RM_REPS_MAX, SYSTEM_FORMULA } from '../ability/formulas.js'
import { LEARN_WINDOW_DAYS, SUGGEST_FACTOR } from '../ability/learn.js'
import { METRIC_SPECS, PERSON_METRICS } from '../ability/metrics.js'
import { ZONE_LEVELS, ZONES } from '../ability/zones.js'
import { ERROR_CODE_STATUS, ERROR_CODE_DESCRIPTIONS, type ApiErrorCode } from './errors.js'
import { SCOPE_RESOURCES } from './scopes.js'
import { API_KEY_PREFIX } from '../api-keys/generate.js'
import { buildComponentSchemas, honoPathToOpenApi, V1_ROUTES, V1_VERSION } from './openapi.js'

/** Older keys may carry narrower scopes; keys made in the app today are always full access. */
const SCOPE_NOTE = `Older keys may carry narrower scopes than full access (\`read\` / \`write\`, or \`<resource>:<read|write>\` over ${SCOPE_RESOURCES.map((r) => `\`${r}\``).join(', ')}); a call outside the key's scopes answers \`scope_denied\`.`

/**
 * A superset with any rests you like, as the rows to send: straight on from the first exercise to
 * the second, 60 s after round 1, 5 minutes after round 2. The guide and the create_workout tool
 * show it; a unit test sends it through the row validator and the coach script.
 */
export const SUPERSET_EXAMPLE = '[ { "exercise_id": "<Front squat>", "superset_group": "A", "prescription": { "sets": [ { "reps": 3, "load": { "kind": "percent_rm", "value": 80 } }, { "reps": 3, "load": { "kind": "percent_rm", "value": 80 } }, { "reps": 3, "load": { "kind": "percent_rm", "value": 80 } } ], "rest_s": 0 } }, { "exercise_id": "<Back squat>", "superset_group": "A", "prescription": { "sets": [ { "reps": 3, "load": { "kind": "percent_rm", "value": 80 } }, { "reps": 3, "load": { "kind": "percent_rm", "value": 80 }, "rest_s": 300 }, { "reps": 3, "load": { "kind": "percent_rm", "value": 80 } } ], "rest_s": 60 } } ]'

/** The effort scale, straight from the zone table the server converts with (server/ability/zones.ts). */
const ZONE_TABLE = ZONES
  .map((z) => `| ${z.zone} | \`${z.level}\` | ${z.name.sv} | ${z.percent_max_hr.min}–${z.percent_max_hr.max} | ${z.percent_ftp.min}–${z.percent_ftp.max} | ${z.rpe.min}–${z.rpe.max} |`)
  .join('\n')

const METRIC_LIST = PERSON_METRICS.map((m) => `\`${m}\` (${METRIC_SPECS[m].unit}, ${METRIC_SPECS[m].min}–${METRIC_SPECS[m].max})`).join(', ')

/** "at least 2.5 %" — from the factor the suggestion engine uses. */
const SUGGEST_PERCENT = Math.round((SUGGEST_FACTOR - 1) * 1000) / 10

/**
 * Every endpoint on one line each, straight from the inventory (V1_ROUTES): method, path, what it
 * does, and — for a write — the top-level fields of its body. An AI that cannot (or should not)
 * read the whole OpenAPI document still knows what exists and what to send.
 */
function endpointIndex(): string {
  const schemas = buildComponentSchemas()
  return V1_ROUTES
    .filter((r) => (r.lifecycle?.status ?? 'active') !== 'retired')
    .map((r) => {
      const fields = r.request ? Object.keys((schemas[r.request]?.properties as Record<string, unknown> | undefined) ?? {}) : []
      const required = new Set((r.request ? (schemas[r.request]?.required as string[] | undefined) : undefined) ?? [])
      const body = fields.length > 0 ? ` Body${r.bodyOptional ? ' (optional)' : ''}: ${fields.map((f) => (required.has(f) ? `${f}*` : f)).join(', ')}.` : ''
      const query = (r.query ?? []).filter((q) => q.name !== 'limit' && q.name !== 'offset').map((q) => q.name)
      return `- \`${r.method.toUpperCase()} ${honoPathToOpenApi(r.path)}\` — ${r.summary}${query.length > 0 ? ` Query: ${query.join(', ')}.` : ''}${body}`
    })
    .join('\n')
}

export interface IntegrationPromptInput {
  baseUrl: string
  orgId: string
  orgName?: string | null
  /**
   * `mcp` = the text is the `instructions` of the MCP server (server/mcp/): the reader already has
   * the tools and the key, so it opens with how the tools map onto the API. Default: plain HTTP.
   */
  via?: 'http' | 'mcp'
}

export function buildIntegrationPrompt(input: IntegrationPromptInput): string {
  const { baseUrl, orgId, orgName } = input
  const api = `${baseUrl}/api/v1`
  const opening = input.via === 'mcp'
    ? `You are connected to Finsk Sisu, a training app, as an MCP server. Each tool is ONE call of the app's HTTP API, which is described below; the user's API key is already attached to the connection, so never ask for it. Where the text says \`GET /abilities\` use the tool that does it (\`get_abilities\`); for an endpoint without a tool of its own use \`api_request { method, path, query?, body? }\` with the path as written here (relative to ${api}). A tool answers the API's JSON; a failed call answers the error envelope below with \`isError\`.

With the key you can do everything the app can do: build training programs, publish them, find and follow other people's programs, change the user's own copy of a program, set what the user can do (their abilities), log their training set by set, and read what they have trained. Never invent endpoints — every endpoint of the API (version ${V1_VERSION}) is listed at the end of this text, and each tool's input schema is the exact shape of the request it makes.`
    : `You are helping a person on Finsk Sisu, a training app, through its HTTP API. With the user's API key you can do everything the app can do: build training programs, publish them, find and follow other people's programs, change the user's own copy of a program, set what the user can do (their abilities), log their training set by set, and read what they have trained. Use this contract. Never invent endpoints — fetch ${api}/openapi.json (OpenAPI 3.1, version ${V1_VERSION}) for the complete, always-true interface (it is large: \`?view=index\` lists every endpoint, \`?tag=workouts\` or \`?path=/sessions/{id}\` gives one part with its schemas).`
  const errorTable = Object.entries(ERROR_CODE_STATUS)
    .map(([code, status]) => `| \`${code}\` | ${status} | ${ERROR_CODE_DESCRIPTIONS[code as ApiErrorCode]} |`)
    .join('\n')

  return `${opening}

## How the app works

- **One account = one space.** Everything the user builds or follows lives in their own space${orgName ? ` ("${orgName}")` : ''}. There are no teams, coaches or organizations.
- **Building blocks:** EXERCISES → WORKOUTS ("pass": ordered rows of exercises, each with a structured prescription) → PROGRAMS (days of workouts, scheduled as \`sequence\` or \`weekly\`).
- **Sharing:** a program is \`private\` until its owner sets \`visibility: "public"\`. Public programs from every account are listed under \`/explore/programs\`.
- **Following = your own copy.** \`POST /explore/programs/{id}/follow\` copies the program and its workouts into the user's space and starts it (the exercises are shared, not copied). The copy is theirs: change it with the normal program/workout endpoints. The creator never sees the follower or their training.
- **Training:** following a program creates an ASSIGNMENT with a PLAN (a queue of workouts). The user trains from the plan in the app and logs SESSIONS (one per workout done, with set logs) — and you can log for them through the API.
- **Abilities:** each account holds what that person can do (max heart rate, FTP, threshold pace, the max in each lift). A workout says the RELATIVE thing ("hard", "80 % of 1RM"); the app shows each person their own watts, heart rate, pace and kilos.

The API is a thin facade over the exact code the app runs, so whatever you write shows up in the app immediately. Base URL: ${api}

## Authentication

${input.via === 'mcp' ? 'The connection carries the user\'s API key — you never send it.' : `Every request carries the user's API key:

    Authorization: Bearer ${API_KEY_PREFIX}...
`}
The key belongs to one person and their space (\`${orgId}\`). Never send a space or organization id — the server takes it from the key. **Start with \`GET /me\`** to check that the key works. Keys made in the app have full access (\`read\` + \`write\`); the role is always \`owner\`.

## Domain rules (get it right on the first try)

1. **Exercises are ONE shared list for every account** — so everybody logs against the same "Knäböj" and training can be compared. A workout row references an \`exercise_id\` — never free text. Search first (\`GET /exercises?q=\`) and reuse — \`view=compact\` (with \`lang=en\`/\`fi\` for the name) answers only id, name, movement_pattern, load_type and equipment, so a long list fits in one answer; \`has_video=false\` lists the exercises still without a video, in the order to film them. \`POST /exercises\` is get-or-create by name: a new name answers 201; a name that already exists (any case) answers 200 with the EXISTING exercise and changes nothing. Only the account that added an exercise can change or delete it (\`role_denied\`, \`details.reason: not_your_exercise\`), and an exercise used by any workout cannot be deleted (\`exercise_in_use\`) — never rename a shared exercise to fit one program; add a new one instead. Create what is missing with \`POST /exercises\` (\`movement_pattern\` ∈ ${MOVEMENT_PATTERNS.join('|')}; \`load_type\` ∈ ${LOAD_TYPES.join('|')}; \`equipment\` ⊆ ${EQUIPMENT.join('|')}). An exercise you added can carry a demo: \`PUT /exercises/{id}/media/video\` and \`PUT /exercises/{id}/media/image\` with the raw file bytes as the body (the image is the still shown before the video plays).
2. **Prescriptions are structured, not prose.** Each workout row has \`prescription: { sets: [...], rest_s?, tempo?, notes? }\`; each set target has EXACTLY ONE of \`reps\` | \`reps_range {min,max}\` | \`time_s\` | \`distance_m\` | \`calories\`, plus \`load: { kind, value?, rm_reps?, text? }\` with \`kind\` ∈ ${LOAD_KINDS.join('|')} (\`percent_rm\` takes \`rm_reps\`, default 1 = 1RM; \`zone\` takes \`value\` 1–5 or the word \`level\` ∈ ${ZONE_LEVELS.join('|')}; \`watts\` ≤ ${PRESCRIPTION_LIMITS.wattsMax}; \`percent_ftp\` ≤ ${PRESCRIPTION_LIMITS.percentFtpMax}; \`free\` takes \`text\`; \`bodyweight\` takes nothing), and optional per-set \`rpe\` (${PRESCRIPTION_LIMITS.rpeMin}–${PRESCRIPTION_LIMITS.rpeMax}), \`rir\`, \`rest_s\`. Max ${PRESCRIPTION_LIMITS.setsMax} sets per row. Numbers are JSON numbers, never strings. Put coaching cues in \`notes\`, not in the numbers. Supersets: rows one after another with exactly the same \`superset_group\` (\`A\` and \`A\`, never \`A1\` and \`A2\`) — rule 3 has two examples.
3. **The app is a digital coach — every clock comes from the numbers you write.** When a person trains, the app plays the workout set by set: it counts timed work down, counts the rest down after each set, and shows what comes next. It can only do that from the structured fields, never from text. So:
   - **Always give the rest.** \`rest_s\` on the prescription is the rest after every set of that row; \`rest_s\` on one set overrides it for that set. \`0\` means "go straight on". A row without rest gets no countdown.
   - **Timed work is \`time_s\`**, never "30 sek" in \`notes\`. Planks, holds, runs, rowing, cycling, skipping, mobility: one set per bout with \`time_s\`.
   - **Intervals are sets.** "4 × 4 min, 3 min rest" = four sets with \`time_s: 240\` and \`rest_s: 180\`. "Tabata" = eight sets with \`time_s: 20\` and \`rest_s: 10\`. A pyramid = one set per bout with its own \`time_s\` and \`rest_s\`. The app runs the whole chain automatically: work, rest, work.
   - **Circuits and supersets** are rows one after another with the same \`superset_group\`: the app runs them in rounds (set 1 of every row, then set 2 …). Inside a round a row's \`rest_s\` is the rest before the next exercise (\`0\` = straight on); the LAST row's \`rest_s\` is the rest after each round. Give every row one set per round (a row with fewer sets is left out of the last rounds). The ordinary one, and what the app then plays (\`coach.plays\` in the answer):

     { "rows": [ { "exercise_id": "<Bench press>", "superset_group": "A", "prescription": { "sets": [ { "reps": 8, "load": { "kind": "percent_rm", "value": 70 } }, { "reps": 8, "load": { "kind": "percent_rm", "value": 70 } }, { "reps": 8, "load": { "kind": "percent_rm", "value": 70 } } ], "rest_s": 0 } }, { "exercise_id": "<Barbell row>", "superset_group": "A", "prescription": { "sets": [ { "reps": 8, "load": { "kind": "percent_rm", "value": 70 } }, { "reps": 8, "load": { "kind": "percent_rm", "value": 70 } }, { "reps": 8, "load": { "kind": "percent_rm", "value": 70 } } ], "rest_s": 90 } } ] }
     → \`3 rounds: 8 reps Bench press → straight on → 8 reps Barbell row → rest 90 s\`

     Any rests you like: \`rest_s\` on ONE set is the rest after that set only. Straight on between the exercises, 60 s after round 1 and 5 minutes after round 2:

     { "rows": ${SUPERSET_EXAMPLE} }
     → \`3 rounds: 3 reps Front squat → straight on → 3 reps Back squat → rest 60 s (round 2: 300 s)\`
   - **CrossFit workouts — for time, AMRAP, EMOM — are blocks with a format.** Give the rows of the block the same \`superset_group\` (one row alone works too) and say how it runs in \`blocks\`, beside \`rows\`: \`{ "rows": [...], "blocks": { "A": { "format": "amrap", "duration_s": 720 } } }\`. The app then shows it as ONE thing with ONE clock and asks for ONE score.
     - \`for_time\` — as fast as possible, \`time_cap_s\` when there is a cap. The rounds are the sets: "5 rounds" = five sets on every row, "21-15-9" = three sets (21, 15, 9), a chipper = one set per row. "Rest 1 min between rounds" = \`rest_s: 60\` on the block.
     - \`amrap\` — \`duration_s\`, and the rows' sets are ONE round (one set per row). A ladder (3-6-9 …) lists its first rungs. "3 × 4 min, 2 min rest" = \`duration_s: 240, windows: 3, rest_s: 120\`.
     - \`emom\` — \`every_s\` (60 = every minute, 90, 120 = E2MOM …); the sets are the rounds: "EMOM 10" = ten sets. Different work in different minutes = \`alternate: true\` ("EMOM 12: min 1 row, min 2 burpees, min 3 rest" = two rows of four sets, \`alternate: true, rest_s: 60\`).
     - A buy-in or a finisher is a row of the same block with \`"once": "start" | "end"\` on its prescription ("1 000 m row, then 3 rounds of …").
     - "Max reps", "for calories": \`max: "reps" | "calories" | "distance_m"\` instead of a target, or beside \`time_s\`; "5+" = \`reps: 5, max: "reps"\`. Calories on a machine are \`calories\`, never reps.
     - Loads written as a pair ("60/42.5 kg", "20/15 cal"): the first number on the set, the second in \`women\`: \`{ "reps": 10, "load": { "kind": "kg", "value": 60 }, "women": { "kg": 42.5 } }\`. Fixed kilos are right here — that is how these workouts are written.
     - \`goal\`, \`effort_percent\` and \`versions\` (\`[{ "level": "scaled", "text": "…" }]\`) carry the coach's aim and the easier or harder versions in words. Strength before the conditioning stays ordinary rows with rest.
   - **A warm-up, a cool-down and a run are rows too** — one set with \`time_s\` (or \`distance_m\`) on a fitting exercise — never a paragraph in the workout description.
   - **Check your work.** Every workout you read or write comes back with \`coach\`: \`plays\` (one line per block in words: the rounds, what follows what, every rest), \`steps\` (exactly what the app will play, in order, with \`work_s\` and \`rest_after_s\`), \`totals\` and \`warnings\`. After each \`POST /workouts\` and \`PUT /workouts/{id}/rows\`, read \`coach.plays\` — is it what was asked for? — and \`coach.warnings\`; if it is not empty, fix the rows and write them again (\`superset_alone\`: a letter only one row has; \`superset_split\`: the rows of a letter are not next to each other; \`rest_ignored\`: a row's rest inside a block with a format, where the clock decides). A workout is finished when \`warnings\` is \`[]\`.
   \`notes\` is for cues the person reads ("knees out", "easy pace") — never for sets, reps, load, time or rest.
   - **Every text can be written in every language of the app** (Swedish is the original; also \`en\` and \`fi\`). A name and description have \`translations\`; every other text has a field beside it: \`notes_translations\` on the prescription, \`text_translations\` on a \`free\` load and on each of a block's \`versions\`, \`goal_translations\` on the block — \`{ "en": "…", "fi": "…" }\`. For a program others will follow, write them all.
4. **Write for everybody, resolve per person.** A program has to fit everyone who follows it, so say how hard in RELATIVE terms and let the server turn it into each person's own numbers:
   - **Strength:** \`{ "kind": "percent_rm", "value": 80 }\` — not the kilos of the person you happen to be talking to. Use \`kg\` only when the person asks for fixed kilos in a workout that is theirs alone.
   - **Conditioning and intervals:** an effort zone — \`{ "kind": "zone", "level": "easy" }\` (the same as \`"value": 2\`; \`level\` is accepted on write, a read gives \`value\`). Also \`percent_ftp\` and \`percent_max_hr\`; \`watts\` is an absolute target. The scale:

     | zone | level | in the app | % of max heart rate | % of FTP | effort (RPE) |
     |---|---|---|---|---|---|
${ZONE_TABLE.split('\n').map((l) => `     ${l}`).join('\n')}

   - **Continuous work that changes intensity is ONE row**: one set per piece and \`rest_s: 0\`. "5 min easy, then 30 s hard, six times" = twelve sets alternating \`{ "time_s": 300, "load": { "kind": "zone", "level": "easy" } }\` and \`{ "time_s": 30, "load": { "kind": "zone", "level": "hard" } }\`, with \`"rest_s": 0\` on the prescription. The app's clock runs straight from one piece into the next and shows the level word and the person's own targets for each.
   - **Every timed set of running, cycling, rowing or skiing says how hard** (an exercise with \`movement_pattern: "locomotion"\`) — a zone, a percentage, watts or an RPE (as the load or as the set's \`rpe\`). Without it \`coach.warnings\` carries \`intensity_missing\`.
   - **Read \`coach.steps[].guide\`** in every workout and session answer: that set in the key owner's own numbers — \`kg\` (rounded to ${KG_STEP}), \`watts\`, \`bpm\`, \`pace_s_per_km\` (each \`{ min, max }\`; for pace \`min\` is the fastest), \`rpe\`, \`level\`, and \`from\` (which of their abilities was used). \`guide: null\` or a null field means the person has not got that ability: the app then shows the relative ask alone ("80 % av 1RM", "Hårt"). Never refuse or rewrite a workout because of that — offer to set the ability.
5. **Abilities — what the person can do.** \`GET /abilities\` → \`metrics\` (${METRIC_LIST}; null when not set), \`exercises[]\` (per lift: \`entered\`, \`estimated\` = what the logs of the last ${LEARN_WINDOW_DAYS} days say, \`in_use_one_rm_kg\` = the approved max the kilos are worked out from (null until the person approved one), and \`suggestion\`) and \`zones\` (the person's own zone table; \`own\` marks a range set by hand). A zone range from a lab test: \`PUT /abilities/zones/{zone} { "bpm": { "min": 135, "max": 148 } }\` (also \`watts\`, \`pace_s_per_km\`; \`null\` = back to the worked-out range; \`DELETE\` resets the zone). Set one with \`PUT /abilities/metrics/{metric} { "value": 250 }\`; a lift with \`PUT /abilities/exercises/{exercise_id}\` and either \`{ "one_rm_kg": 120 }\` or \`{ "from_set": { "weight_kg": 100, "reps": 5 } }\` (a heavy set of 1–${ONE_RM_REPS_MAX} reps — the server works the max out; \`formula\` ∈ ${ONE_RM_FORMULAS.join('|')}, default ${SYSTEM_FORMULA}). \`DELETE\` on the same paths removes a value. Each write answers the fresh abilities. Every change is also kept: \`GET /abilities/history\` (\`?metric=\`, \`?exercise_id=\`) lists every value each ability has had, newest first, with \`recorded_at\` (\`value: null\` = removed) — use it to show progress over time.
   - **A new person: start with \`GET /onboarding\`.** It answers the questions to ask (one at a time, in Swedish and English), which of them already have an answer, and exactly how to save each one. When \`complete\` is false, run it before you build the first program.
   - **An ability never changes without the person's yes.** An estimate from the logs is a question, never a value in use: \`percent_rm\` shows kilos only from an approved max. After a session read \`GET /abilities/questions\`, put each question to the person (an "under the plan" question is usually just a heavy day — never call anyone weaker) and send the answer to \`POST /sessions/{id}/questions/{exercise_id}\`. Never ask anybody to test a real one-rep max.
   - **Tests and requirement profiles.** \`GET /abilities/catalog\` describes every ability and test (with how to do it, per language); record a result with \`POST /abilities/tests\` (\`left\`/\`right\` for a sided test). \`GET /requirement-profiles/{id}/gap\` compares the person with what a sport asks — lead with \`focus\`, offer the tests that are missing (never count them as zero), and say it measures physical prerequisites, not skill. A session done as a test: \`PATCH /sessions/{id} { "is_test": true }\`.
   - **Tell the person about suggestions.** \`exercises[].suggestion\` is set when the logs point at least ${SUGGEST_PERCENT} % above the entered max ("you lifted 100 kg × 5 — that points to 116.5 kg"), or when nothing is approved yet (\`reason: no_max_yet\`). The system never changes an entered value itself and never suggests lowering one: say it, and if the person agrees \`PUT\` the suggested value.
   - A session freezes the abilities it was started with; changing one changes coming sessions only.
6. **One schedule mode per program** — \`schedule_mode\` ∈ ${SCHEDULE_MODES.join('|')}. \`sequence\`: \`days\` is an ordered list the user walks at their own pace (rest day = \`{ "workout_id": null }\`, a label is optional). \`weekly\`: every day carries \`week_number\` (1..\`length_weeks\`) and \`weekday\` (1 = Monday … 7 = Sunday); send \`length_weeks\` when it is longer than 4 weeks. Never mix; the mode is locked once the program has days or is being followed (\`mode_locked\`). Replace the whole day list with \`PUT /programs/{id}/days\` (keep existing day \`id\`s to keep history).
7. **Publish / unpublish** with \`PATCH /programs/{id} { "visibility": "public" | "private" }\`. A program needs at least one day to be published (\`empty_program\`).
8. **Follow.** Somebody else's public program: \`POST /explore/programs/{id}/follow\` → \`{ program_id, assignment_id, paused_assignments }\` (the copy in the user's space, and the assignment that drives their plan). A program the user built themselves: \`POST /assignments { program_id, athlete_user_id: <user_id from GET /me> }\`. **One program at a time:** the program that was active is paused, and \`paused_assignments\` says which — tell the person; its plan waits where it was. Going back to it: \`POST /assignments/{id}/resume\` (never a new follow: a program that is active or paused answers \`resource_conflict\`, \`details.reason: already_assigned\`); a weekly plan then moves forward by the whole weeks the pause lasted, so the next session lands in the week they go on. Without a \`start_date\` a program starts today, or the coming Monday when a weekly one would start behind. To only remember a program: \`PUT /favorites/programs/{id}\` (their own or a public one), \`GET /favorites/programs\` lists them.
9. **Stop following:** \`POST /assignments/{id}/cancel\`. The program stays in the user's space. When a session of it is still in progress the answer names it in \`open_session_id\`: ask whether to finish or discard it. Other status moves: \`POST /assignments/{id}/${TRANSITIONS.join('|')}\`.
10. **The plan** of an assignment: \`GET /assignments/{id}/plan\` (\`next\`, \`upcoming\`, \`optional\` = every bonus item, \`optional_now\` = the bonus items to offer now — in a weekly program this week's, \`finished\`, \`plan_version\`). Change it with \`POST …/plan/items\` (add a workout; \`after_item_id\` = a finished item puts that one back), \`POST …/plan/items/{itemId}/skip|done|move\`, \`DELETE …/plan/items/{itemId}\` and \`POST …/plan/reorder { item_ids, plan_version }\`. "What is next" is always computed by the server — read it, never guess it.
11. **Changing a followed program** changes the user's COPY only (\`source_program_id\` on the program tells which public program it came from). Edit the copy's workouts with \`PATCH /workouts/{id}\` and \`PUT /workouts/{id}/rows\`, its days with \`PUT /programs/{id}/days\`.
12. **A logged session keeps what was trained.** \`GET /sessions\` / \`GET /sessions/{id}\` read the record (snapshot of the prescription at start + every set log, outcome ∈ ${OUTCOMES.join('|')}). The snapshot never changes. A wrong set is corrected (rule 13), the note and the effort are changed with \`PATCH /sessions/{id}\`, and \`DELETE /sessions/{id}\` removes a session from the history (undo: \`POST /sessions/{id}/restore\`).
13. **Logging training** — two ways, both for the key owner only:
   - **While the person trains** (what the app's training page does): \`POST /sessions/start { "workout_id" }\` or \`{ "assignment_id", "plan_item_id" }\` (the plan's \`next.id\`) → the answer's \`coach.steps\` is the workout set by set (\`position\`, \`set_number\`, the \`guide\`) and \`previous\` is what they did last time per exercise → for each set \`PUT /sessions/{id}/rows/{position}/sets/{set_number}\` with \`{}\` (done as prescribed — a percentage load logs the person's resolved kilos) or only what differed (\`{ "weight_kg": 100, "reps": 4 }\`, \`{ "skipped": true }\`); \`DELETE\` on the same path un-logs it → \`POST /sessions/{id}/complete { "rpe_session"?, "athlete_notes"?, "description"? }\` — \`athlete_notes\` is the person's secret note (only they see it), \`description\` the post the people who follow them see; \`PUT /sessions/{id}/post { "description" }\` changes it later. Images and videos go on a session as the raw file bytes: \`POST /sessions/{id}/media?kind=image|video\` (\`&exercise_id=\` to put one on an exercise of the session). Add \`?view=compact\` to these writes when you log set by set: the answer is then short — the \`set\` as stored, \`rest_after_s\`, \`progress\`, \`sets_left\` and \`next\` (the next set to do, with its \`guide\`) — instead of the whole session every time. A set number above the plan is an extra set and must carry what was done. \`GET /sessions/current\` is the session in progress, or \`null\`. One session at a time: a second start answers \`resource_conflict\` (\`details.reason: session_in_progress\`, \`details.session_id\`); \`POST /sessions/{id}/abandon\` stops one and keeps what was logged. **When the person stops early or changes the plan mid-session:** an interrupted timed set is logged with the time actually done (\`{ "time_s": 40 }\` of 60); \`POST /sessions/{id}/rows/{position}/skip-rest\` marks the rest of that exercise skipped (never done; \`{ "block": true }\` = the whole superset / circuit); \`PUT /sessions/{id}/order { "order": [...] }\` changes the order of the exercises; \`PUT /sessions/{id}/rows/{position}/exercise { "exercise_id" }\` swaps one (the planned kilos do not come along: ask what they lift); \`POST /sessions/{id}/restart\` starts it over (a new session id, nothing logged, the workout as it is now); \`POST /sessions/{id}/discard\` throws the session away (undo: \`POST /sessions/{id}/restore\` — it comes back in progress, so only when no other session is open). **Correcting a finished session:** \`POST /sessions/{id}/correct\` opens a correction — a new session in progress with the original's logs, \`athlete_notes\` and \`rpe_session\` copied → change only what was wrong with the set \`PUT\` / \`DELETE\` → \`POST /sessions/{correction id}/complete\` with only the fields that change (a field left out keeps its value; \`null\` clears it). Completing replaces the original; abandoning the correction keeps the original.
   - **Afterwards, in one call:** \`POST /sessions\` imports a whole completed session (a verdict per row).
14. **People and follows** (like a private Instagram account, one way): \`GET /people?q=\` finds people by name; \`GET /people/{id}\` is their profile — who they are, and their training only once they have ACCEPTED the person as a follower (\`can_see\`; before that \`content\` is \`null\`). \`POST /people/{id}/follow\` sends a request, \`DELETE\` on the same path takes it back or unfollows. Requests to the person are in \`GET /notifications\` (\`requests\`) and are answered with \`POST /followers/{id}/accept\` or \`/decline\`; \`DELETE /followers/{id}\` removes a follower. Ask the person before you follow, accept or decline anything. \`PATCH /profile { "bio" }\` sets the line about them; \`PUT /profile/avatar\` (raw image bytes) the picture. **Posts:** \`GET /feed\` is the posts of the people who accepted them and their own — a finished session (\`kind: session\`) or a post without a workout (\`kind: free\`). \`POST /posts { "description" }\` shares a free post (not training: it never counts in their numbers or sessions); \`PATCH /posts/{id} { "description"?, "media"? }\` changes their own (\`media\` = the ids it keeps, in order) and \`DELETE\` deletes it. Write it in their own words and ask first.
15. **Deletes are soft** (\`DELETE\` hides the object; history that references it stays) — except a free post: \`DELETE /posts/{id}\` deletes it for real, with its images/videos, likes and comments (it is not training). A program that is being followed cannot be deleted (\`program_in_use\`) — cancel the assignment first.

## Idempotency (never create twice)

Send a unique \`Idempotency-Key\` header per logical write (any POST/PATCH/PUT/DELETE) — use your own stable id for the action${input.via === 'mcp' ? ' (with the tools: the `idempotency_key` argument every writing tool takes)' : ''}. A retry with the same key + same body replays the stored response (\`Idempotency-Replayed: true\`). Same key + different body = 409 \`idempotency_conflict\`.

## Pagination

Lists return \`{ "data": [...], "pagination": { "limit", "offset", "has_more" } }\` — \`limit\` max 200 (default 50), \`offset\` to page. Single objects return \`{ "data": {...} }\`. Deletes return \`{ "data": { "id", "deleted": true } }\`.

## Error contract

Every error is one envelope:

    { "error": "<code>", "code": "<code>", "message": "...", "hint": "...", "details": { "reason": "<engine code>" }, "request_id": "..." }

Branch on \`code\` (and \`details.reason\` for specifics), never on the prose. \`message\` says what is wrong; \`hint\` says what to do instead (which endpoint to call, which value to send) — follow it before you retry.

| code | HTTP status | meaning |
|---|---|---|
${errorTable}

Common \`details.reason\` values: \`invalid_prescription\`, \`invalid_load\`, \`invalid_superset_group\`, \`invalid_exercise\` (unknown or deleted exercise id), \`not_your_exercise\`, \`exercise_exists\`, \`exercise_in_use\`, \`invalid_workout\`, \`invalid_week\` (a week above \`length_weeks\`), \`mode_locked\`, \`empty_program\`, \`program_in_use\`, \`already_assigned\`, \`session_in_progress\`, \`not_in_progress\`, \`invalid_metric\`, \`invalid_value\`, \`invalid_from_set\`.

## Worked flow — build a program, share it, follow somebody else's

1. \`GET /me\` → the key works; note \`user_id\`. \`GET /onboarding\` → when \`complete\` is false, ask its questions and save the answers before building.
2. \`GET /exercises?q=knäböj\` → reuse; else \`POST /exercises { "name": "Knäböj", "movement_pattern": "squat", "load_type": "weight", "equipment": ["barbell"] }\`.
3. \`POST /workouts { "name": "Ben A", "rows": [ { "exercise_id": "<id>", "prescription": { "sets": [ { "reps": 5, "load": { "kind": "percent_rm", "value": 80 } }, { "reps": 5, "load": { "kind": "percent_rm", "value": 80 } } ], "rest_s": 180 } } ] }\`.
   Intervals in the same shape — \`POST /workouts { "name": "4 × 4", "rows": [ { "exercise_id": "<löpning>", "prescription": { "sets": [ { "time_s": 600, "load": { "kind": "zone", "level": "easy" } } ], "rest_s": 60, "notes": "Uppvärmning" } }, { "exercise_id": "<löpning>", "prescription": { "sets": [ { "time_s": 240, "load": { "kind": "zone", "level": "hard" } }, { "time_s": 240, "load": { "kind": "zone", "level": "hard" } }, { "time_s": 240, "load": { "kind": "zone", "level": "hard" } }, { "time_s": 240, "load": { "kind": "zone", "level": "hard" } } ], "rest_s": 180 } } ] }\` → read \`data.coach.warnings\` in the answer (\`[]\` means the app has every clock it needs) and \`data.coach.steps[].guide\` (the person's own heart rate, watts and pace for each piece).
   Changing intensity without rest — \`{ "exercise_id": "<cykel>", "prescription": { "rest_s": 0, "sets": [ { "time_s": 300, "load": { "kind": "zone", "level": "easy" } }, { "time_s": 30, "load": { "kind": "zone", "level": "hard" } }, { "time_s": 300, "load": { "kind": "zone", "level": "easy" } }, { "time_s": 30, "load": { "kind": "zone", "level": "hard" } } ] } }\`.
4. \`POST /programs { "name": "Grundblock", "schedule_mode": "sequence", "days": [ { "workout_id": "<id>" }, { "workout_id": null, "label": "Vila" } ] }\`.
5. Share it: \`PATCH /programs/<id> { "visibility": "public" }\`. Train it yourself: \`POST /assignments { "program_id": "<id>", "athlete_user_id": "<user_id>" }\`.
6. Find others: \`GET /explore/programs?q=skid\` → \`GET /explore/programs/<id>\` to read it → \`POST /explore/programs/<id>/follow\`.
7. Adjust the copy: \`GET /programs/<program_id from step 6>\` → change a workout with \`PUT /workouts/<id>/rows\`.
8. Train: \`GET /assignments/<assignment_id>/plan\` → \`POST /sessions/start { "assignment_id": "<id>", "plan_item_id": "<next.id>" }\` → \`PUT /sessions/<id>/rows/0/sets/1 {}\` per set as the person reports it → \`POST /sessions/<id>/complete { "rpe_session": 7 }\`.
9. Later: \`GET /sessions\` → what was actually done; \`GET /abilities\` → what the logs now say, and any \`suggestion\` to tell the person about.

## Every endpoint

Paths are relative to ${api}. A \`*\` marks a required body field; every list also takes \`limit\` and \`offset\`.

${endpointIndex()}

${SCOPE_NOTE}

Keep payloads minimal and reuse ids.${input.via === 'mcp' ? '' : ` Read the OpenAPI document for every field you are unsure about.

The same API is also an MCP server (Streamable HTTP, tools only) at ${api}/mcp — authenticated with the same key.`}`
}

/** Claude Code shows a model only the first 4 096 characters of a server's instructions. */
export const MCP_INSTRUCTIONS_MAX_CHARS = 4000

/**
 * The `instructions` of the MCP server (server/mcp/): the rules that matter most, short enough to
 * survive a client that cuts long instructions, and pointing at `get_guide` — the full prompt
 * above — for the rest. Generated from the same constants.
 */
export function buildMcpInstructions(input: { orgName?: string | null }): string {
  const levels = ZONE_LEVELS.map((l) => `"${l}"`).join(' | ')
  return `Finsk Sisu is a training app. This connection acts as ONE person in their own space${input.orgName ? ` ("${input.orgName}")` : ''}: every tool is one call of the app's HTTP API with their key already attached. You can build workouts and programs, publish and follow programs, set what the person can do (their abilities), log their training set by set, and read what they have trained. \`api_request\` reaches every endpoint that has no tool of its own.

Call \`get_guide\` once before you build or change a workout or a program: it is the full rulebook, with examples and every endpoint. The rules that matter most:

1. Start with \`whoami\`. For a new person call \`get_onboarding\` and ask its questions one at a time before you build anything.
2. Exercises are ONE list shared by every account: \`search_exercises\` first, \`add_exercise\` only when it is missing. A workout row always points at an exercise id.
3. Prescriptions are numbers, never prose: one set per bout with exactly one of reps | reps_range | time_s | distance_m | calories, a load, and rest_s. The app plays the workout as a coach with clocks, from those numbers only. Intervals are sets ("4 × 4 min" = four sets with time_s 240 and rest_s 180). A superset = rows with the same superset_group ("A" and "A"): rest_s 0 = straight on to the next exercise, the last row's rest_s = after each round, and a set may have its own rest_s. For time / AMRAP / EMOM = rows with one superset_group + blocks (see the guide); score them with record_block_result.
4. Write for everybody, resolve per person: say how hard in RELATIVE terms. Strength: { "kind": "percent_rm", "value": 80 }. Conditioning: an effort zone, { "kind": "zone", "level": ${levels} } (zones 1–${ZONES.length}). "5 min easy, then 30 s hard" is ONE row whose sets alternate time_s 300 / easy and time_s 30 / hard, with rest_s 0. The server turns this into the person's own kilos, watts, heart rate and pace: read \`coach.steps[].guide\`. After every write \`coach.plays\` says in words how it will run, and \`coach.warnings\` must be [].
5. Abilities (\`get_abilities\`, \`set_ability\`, \`set_exercise_max\`): max heart rate, FTP, threshold pace, the max in each lift. A heavy set of 1–${ONE_RM_REPS_MAX} reps is enough to work a max out; never ask for a real one-rep-max test. When an exercise carries a \`suggestion\`, the logs say the person is stronger than the entered max: tell them, and set it only if they agree.
6. Logging while the person trains: \`list_assignments\` (the plan's \`next\`) → \`start_session\` → \`log_set\` for each set as they report it (no values = done as prescribed; the answer's \`next\` is the set that follows) → \`complete_session\`. Afterwards, in one call: \`import_session\`. When they stop an exercise early: \`log_set\` with the time actually done for an interrupted timed set, then \`skip_rest_of_exercise\`; \`reorder_session\` / \`swap_exercise\` when they change the order or the exercise; \`discard_session\` only when they want the session thrown away. To change a finished session (a set, the note, how hard it felt): \`correct_session\` → \`log_set\` / \`remove_set_log\` → \`complete_session\` with only what changes.
7. Following a public program copies it into the person's own space; changing it changes only their copy. One program at a time: starting one pauses the other (paused_assignments). Ask before you publish, delete or abandon anything.
8. A failed call answers the API's error envelope: act on \`code\` and \`details.reason\`, not on the prose, and do what \`hint\` says before you retry.
9. Lists can be long: \`search_exercises\` with view "compact" fits 200 exercises in one answer. The API description comes in parts: \`get_api_description\` with view "index", then one tag or path.`
}
