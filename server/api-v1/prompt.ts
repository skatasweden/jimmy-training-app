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
import { ERROR_CODE_STATUS, ERROR_CODE_DESCRIPTIONS, type ApiErrorCode } from './errors.js'
import { SCOPE_RESOURCES } from './scopes.js'
import { API_KEY_PREFIX } from '../api-keys/generate.js'
import { V1_VERSION } from './openapi.js'

/** Older keys may carry narrower scopes; keys made in the app today are always full access. */
const SCOPE_NOTE = `Older keys may carry narrower scopes than full access (\`read\` / \`write\`, or \`<resource>:<read|write>\` over ${SCOPE_RESOURCES.map((r) => `\`${r}\``).join(', ')}); a call outside the key's scopes answers \`scope_denied\`.`

export interface IntegrationPromptInput {
  baseUrl: string
  orgId: string
  orgName?: string | null
}

export function buildIntegrationPrompt(input: IntegrationPromptInput): string {
  const { baseUrl, orgId, orgName } = input
  const api = `${baseUrl}/api/v1`
  const errorTable = Object.entries(ERROR_CODE_STATUS)
    .map(([code, status]) => `| \`${code}\` | ${status} | ${ERROR_CODE_DESCRIPTIONS[code as ApiErrorCode]} |`)
    .join('\n')

  return `You are helping a person on Finsk Sisu, a training app, through its HTTP API. With the user's API key you can do everything the app can do: build training programs, publish them, find and follow other people's programs, change the user's own copy of a program, and read what they have trained. Use this contract. Never invent endpoints — fetch ${api}/openapi.json (OpenAPI 3.1, version ${V1_VERSION}) for the complete, always-true interface.

## How the app works

- **One account = one space.** Everything the user builds or follows lives in their own space${orgName ? ` ("${orgName}")` : ''}. There are no teams, coaches or organizations.
- **Building blocks:** EXERCISES → WORKOUTS ("pass": ordered rows of exercises, each with a structured prescription) → PROGRAMS (days of workouts, scheduled as \`sequence\` or \`weekly\`).
- **Sharing:** a program is \`private\` until its owner sets \`visibility: "public"\`. Public programs from every account are listed under \`/explore/programs\`.
- **Following = your own copy.** \`POST /explore/programs/{id}/follow\` copies the program and its workouts into the user's space and starts it (the exercises are shared, not copied). The copy is theirs: change it with the normal program/workout endpoints. The creator never sees the follower or their training.
- **Training:** following a program creates an ASSIGNMENT with a PLAN (a queue of workouts). The user trains from the plan in the app and logs SESSIONS (one per workout done, with set logs).

The API is a thin facade over the exact code the app runs, so whatever you write shows up in the app immediately. Base URL: ${api}

## Authentication

Every request carries the user's API key:

    Authorization: Bearer ${API_KEY_PREFIX}...

The key belongs to one person and their space (\`${orgId}\`). Never send a space or organization id — the server takes it from the key. **Start with \`GET /me\`** to check that the key works. Keys made in the app have full access (\`read\` + \`write\`); the role is always \`owner\`.

## Domain rules (get it right on the first try)

1. **Exercises are ONE shared list for every account** — so everybody logs against the same "Knäböj" and training can be compared. A workout row references an \`exercise_id\` — never free text. Search first (\`GET /exercises?q=\`) and reuse. \`POST /exercises\` is get-or-create by name: a new name answers 201; a name that already exists (any case) answers 200 with the EXISTING exercise and changes nothing. Only the account that added an exercise can change or delete it (\`role_denied\`, \`details.reason: not_your_exercise\`), and an exercise used by any workout cannot be deleted (\`exercise_in_use\`) — never rename a shared exercise to fit one program; add a new one instead. Create what is missing with \`POST /exercises\` (\`movement_pattern\` ∈ ${MOVEMENT_PATTERNS.join('|')}; \`load_type\` ∈ ${LOAD_TYPES.join('|')}; \`equipment\` ⊆ ${EQUIPMENT.join('|')}).
2. **Prescriptions are structured, not prose.** Each workout row has \`prescription: { sets: [...], rest_s?, tempo?, notes? }\`; each set target has EXACTLY ONE of \`reps\` | \`reps_range {min,max}\` | \`time_s\` | \`distance_m\`, plus \`load: { kind, value?, rm_reps?, text? }\` with \`kind\` ∈ ${LOAD_KINDS.join('|')} (\`percent_rm\` takes \`rm_reps\`, default 1 = 1RM; \`free\` takes \`text\`; \`bodyweight\` takes nothing), and optional per-set \`rpe\` (${PRESCRIPTION_LIMITS.rpeMin}–${PRESCRIPTION_LIMITS.rpeMax}), \`rir\`, \`rest_s\`. Max ${PRESCRIPTION_LIMITS.setsMax} sets per row. Numbers are JSON numbers, never strings. Put coaching cues in \`notes\`, not in the numbers. Supersets: give rows the same \`superset_group\` letter (\`A\`, \`B\`, …).
3. **The app is a digital coach — every clock comes from the numbers you write.** When a person trains, the app plays the workout set by set: it counts timed work down, counts the rest down after each set, and shows what comes next. It can only do that from the structured fields, never from text. So:
   - **Always give the rest.** \`rest_s\` on the prescription is the rest after every set of that row; \`rest_s\` on one set overrides it for that set. \`0\` means "go straight on". A row without rest gets no countdown.
   - **Timed work is \`time_s\`**, never "30 sek" in \`notes\`. Planks, holds, runs, rowing, cycling, skipping, mobility: one set per bout with \`time_s\`.
   - **Intervals are sets.** "4 × 4 min, 3 min rest" = four sets with \`time_s: 240\` and \`rest_s: 180\`. "Tabata" = eight sets with \`time_s: 20\` and \`rest_s: 10\`. A pyramid = one set per bout with its own \`time_s\` and \`rest_s\`. The app runs the whole chain automatically: work, rest, work.
   - **Circuits and supersets** are rows with the same \`superset_group\`: the app runs them in rounds (set 1 of every row, then set 2 …). Inside a round a row's \`rest_s\` is the rest before the next exercise (leave it out to go straight on); the LAST row's \`rest_s\` is the rest between rounds.
   - **A warm-up, a cool-down and a run are rows too** — one set with \`time_s\` (or \`distance_m\`) on a fitting exercise — never a paragraph in the workout description.
   - **Check your work.** Every workout you read or write comes back with \`coach\`: \`steps\` (exactly what the app will play, in order, with \`work_s\` and \`rest_after_s\`), \`totals\` and \`warnings\`. After each \`POST /workouts\` and \`PUT /workouts/{id}/rows\`, read \`coach.warnings\`; if it is not empty, fix the rows and write them again. A workout is finished when \`warnings\` is \`[]\`.
   \`notes\` is for cues the person reads ("knees out", "easy pace") — never for sets, reps, load, time or rest.
4. **One schedule mode per program** — \`schedule_mode\` ∈ ${SCHEDULE_MODES.join('|')}. \`sequence\`: \`days\` is an ordered list the user walks at their own pace (rest day = \`workout_id: null\`). \`weekly\`: every day carries \`week_number\` (1..\`length_weeks\`) and \`weekday\` (1 = Monday … 7 = Sunday). Never mix; the mode is locked once the program has days or is being followed (\`mode_locked\`). Replace the whole day list with \`PUT /programs/{id}/days\` (keep existing day \`id\`s to keep history).
5. **Publish / unpublish** with \`PATCH /programs/{id} { "visibility": "public" | "private" }\`. A program needs at least one day to be published (\`empty_program\`).
6. **Follow.** Somebody else's public program: \`POST /explore/programs/{id}/follow\` → \`{ program_id, assignment_id }\` (the copy in the user's space, and the assignment that drives their plan). A program the user built themselves: \`POST /assignments { program_id, athlete_user_id: <user_id from GET /me> }\`. One open assignment per program — following twice answers \`resource_conflict\` (\`details.reason: already_assigned\`).
7. **Stop following:** \`POST /assignments/{id}/cancel\`. The program stays in the user's space. Other status moves: \`POST /assignments/{id}/${TRANSITIONS.join('|')}\`.
8. **The plan** of an assignment: \`GET /assignments/{id}/plan\` (\`next\`, \`upcoming\`, \`optional\`, \`finished\`, \`plan_version\`). Change it with \`POST …/plan/items\` (add a workout), \`POST …/plan/items/{itemId}/skip|done|move\`, \`DELETE …/plan/items/{itemId}\` and \`POST …/plan/reorder { item_ids, plan_version }\`. "What is next" is always computed by the server — read it, never guess it.
9. **Changing a followed program** changes the user's COPY only (\`source_program_id\` on the program tells which public program it came from). Edit the copy's workouts with \`PATCH /workouts/{id}\` and \`PUT /workouts/{id}/rows\`, its days with \`PUT /programs/{id}/days\`.
10. **Logged sessions are immutable.** \`GET /sessions\` / \`GET /sessions/{id}\` read the record (snapshot of the prescription at start + every set log, outcome ∈ ${OUTCOMES.join('|')}). You cannot edit or delete a logged session. \`POST /sessions\` imports a completed session for the key owner.
11. **Deletes are soft** (\`DELETE\` hides the object; history that references it stays). A program that is being followed cannot be deleted (\`program_in_use\`) — cancel the assignment first.

## Idempotency (never create twice)

Send a unique \`Idempotency-Key\` header per logical write (any POST/PATCH/PUT/DELETE) — use your own stable id for the action. A retry with the same key + same body replays the stored response (\`Idempotency-Replayed: true\`). Same key + different body = 409 \`idempotency_conflict\`.

## Pagination

Lists return \`{ "data": [...], "pagination": { "limit", "offset", "has_more" } }\` — \`limit\` max 200 (default 50), \`offset\` to page. Single objects return \`{ "data": {...} }\`. Deletes return \`{ "data": { "id", "deleted": true } }\`.

## Error contract

Every error is one envelope:

    { "error": "<code>", "code": "<code>", "message": "...", "details": { "reason": "<engine code>" }, "request_id": "..." }

Branch on \`code\` (and \`details.reason\` for specifics), never on the prose.

| code | HTTP status | meaning |
|---|---|---|
${errorTable}

Common \`details.reason\` values: \`invalid_prescription\`, \`invalid_exercise\` (unknown or deleted exercise id), \`not_your_exercise\`, \`exercise_exists\`, \`exercise_in_use\`, \`invalid_workout\`, \`mode_locked\`, \`empty_program\`, \`program_in_use\`, \`already_assigned\`, \`session_in_progress\`.

## Worked flow — build a program, share it, follow somebody else's

1. \`GET /me\` → the key works; note \`user_id\`.
2. \`GET /exercises?q=knäböj\` → reuse; else \`POST /exercises { "name": "Knäböj", "movement_pattern": "squat", "load_type": "weight", "equipment": ["barbell"] }\`.
3. \`POST /workouts { "name": "Ben A", "rows": [ { "exercise_id": "<id>", "prescription": { "sets": [ { "reps": 5, "load": { "kind": "percent_rm", "value": 80 } }, { "reps": 5, "load": { "kind": "percent_rm", "value": 80 } } ], "rest_s": 180 } } ] }\`.
   Intervals in the same shape — \`POST /workouts { "name": "4 × 4", "rows": [ { "exercise_id": "<löpning>", "prescription": { "sets": [ { "time_s": 600, "load": { "kind": "free", "text": "lugnt" } } ], "rest_s": 60, "notes": "Uppvärmning" } }, { "exercise_id": "<löpning>", "prescription": { "sets": [ { "time_s": 240, "load": { "kind": "percent_max_hr", "value": 90 } }, { "time_s": 240, "load": { "kind": "percent_max_hr", "value": 90 } }, { "time_s": 240, "load": { "kind": "percent_max_hr", "value": 90 } }, { "time_s": 240, "load": { "kind": "percent_max_hr", "value": 90 } } ], "rest_s": 180 } } ] }\` → read \`data.coach.warnings\` in the answer; \`[]\` means the app has every clock it needs.
4. \`POST /programs { "name": "Grundblock", "schedule_mode": "sequence", "days": [ { "workout_id": "<id>" }, { "workout_id": null, "label": "Vila" } ] }\`.
5. Share it: \`PATCH /programs/<id> { "visibility": "public" }\`. Train it yourself: \`POST /assignments { "program_id": "<id>", "athlete_user_id": "<user_id>" }\`.
6. Find others: \`GET /explore/programs?q=skid\` → \`GET /explore/programs/<id>\` to read it → \`POST /explore/programs/<id>/follow\`.
7. Adjust the copy: \`GET /programs/<program_id from step 6>\` → change a workout with \`PUT /workouts/<id>/rows\`.
8. Later: \`GET /sessions\` → what was actually done.

${SCOPE_NOTE}

Keep payloads minimal, reuse ids, and read the OpenAPI document for every field you are unsure about.`
}
