/**
 * The MCP tools — a FACADE over /api/v1, never a second implementation (spec 2026-11-23 §4.7).
 *
 * Every tool is ONE /api/v1 request. A curated tool names a route of the inventory `V1_ROUTES`
 * (server/api-v1/openapi.ts) and its input schema is assembled from that route: the path params,
 * the query params and the request body's component schema — the same JSON Schemas the OpenAPI
 * document publishes. So a tool can never accept something the API does not, and nothing here
 * validates, decides or computes: the request goes through the whole Worker (auth, scopes,
 * idempotency, audit, the engines) exactly as if the caller had made it over HTTP.
 *
 * `api_request` is the one generic tool: any method and path under /api/v1, so nothing the API can
 * do is out of reach of a connected AI.
 */
import { buildComponentSchemas, V1_ROUTES, type V1Method, type V1RouteEntry } from '../api-v1/openapi.js'
import { SUPERSET_EXAMPLE } from '../api-v1/prompt.js'
import { POST_LIMITS } from '../social/post.js'
import type { McpToolDescriptor } from './protocol.js'

type Schema = Record<string, unknown>

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
const HTTP_METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE']

/** The /api/v1 request a tool call turns into. `path` is relative to /api/v1. */
export interface V1Call {
  method: HttpMethod
  path: string
  query: Record<string, string>
  body?: unknown
  idempotencyKey?: string
}

/** The arguments cannot be turned into a request — told to the model as a tool error. */
export class ToolInputError extends Error {}

export interface McpTool extends McpToolDescriptor {
  toCall(args: Record<string, unknown>): V1Call
}

/** One curated tool: a route of V1_ROUTES and the words the model reads. */
interface RouteTool {
  name: string
  title: string
  description: string
  route: `${V1Method} /${string}`
  /** Path params of the route → the tool argument that fills each (default: the param's own name). */
  path?: Record<string, { arg: string; description: string }>
  /** Query params of the route that mean nothing for one account's key. */
  omitQuery?: readonly string[]
  /** Query params the tool always sends (not arguments). */
  fixedQuery?: Record<string, string>
  /** Use this body schema instead of the route's request schema (a narrower write). */
  body?: Schema
}

const UUID: Schema = { type: 'string', format: 'uuid' }
const IDEMPOTENCY: Schema = { type: 'string', maxLength: 200, description: 'Optional. Your own stable id for this write: repeating the call with the same key and the same arguments replays the first answer instead of writing twice.' }

const id = (arg: string, description: string) => ({ id: { arg, description } })

/**
 * The live-session writes answer the short form (`?view=compact`, server/session/compact.ts): a
 * person logging from a chat ticks sets off one call at a time, and the whole session on every
 * call (20–30 000 characters) filled a conversation before an ordinary workout was done.
 */
const COMPACT = { view: 'compact' } as const

/**
 * The same schema, written the way every tool-calling client reads: the OpenAPI components say
 * "string or null" as `type: ["string", "null"]`, which is legal JSON Schema but which clients
 * that map onto a single-`type` dialect drop. Here it becomes `anyOf` with one type per branch.
 * Nothing is added or removed — it is the same contract.
 */
export function portableSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(portableSchema)
  if (!schema || typeof schema !== 'object') return schema
  const out: Schema = {}
  for (const [k, v] of Object.entries(schema as Schema)) {
    out[k] = k === 'properties' && v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v as Schema).map(([name, sub]) => [name, portableSchema(sub)]))
      : k === 'items' || k === 'additionalProperties' || k === 'anyOf' ? portableSchema(v) : v
  }
  if (!Array.isArray(out.type)) return out
  const { type, description, ...rest } = out
  // a nullable enum carries null in its list (openapi.ts nullable): the null branch says it here
  const branch = Array.isArray(rest.enum) ? { ...rest, enum: (rest.enum as unknown[]).filter((v) => v !== null) } : rest
  return { anyOf: (type as string[]).map((t) => (t === 'null' ? { type: 'null' } : { ...branch, type: t })), ...(description === undefined ? {} : { description }) }
}

/** `$ref` written out: a tool's schema travels alone, so a pointer into the OpenAPI document points at nothing. */
function withoutRefs(schema: unknown, schemas: Record<string, Schema>): unknown {
  if (Array.isArray(schema)) return schema.map((s) => withoutRefs(s, schemas))
  if (!schema || typeof schema !== 'object') return schema
  const { $ref, ...rest } = schema as Schema
  const own = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, withoutRefs(v, schemas)]))
  return typeof $ref === 'string' ? { ...(withoutRefs(schemas[$ref.split('/').pop()!], schemas) as Schema), ...own } : own
}

/** How to write a superset, in the two tools that write rows. */
const SUPERSET = `A superset = rows one after another with exactly the same superset_group ("A" and "A", never "A1" and "A2"), as many sets on each as there are rounds. rest_s 0 on a row = straight on to the next exercise; rest_s on the LAST row = the rest after each round; rest_s on one set = after that set only. Example, 3 rounds with 60 s after round 1 and 5 min after round 2: rows ${SUPERSET_EXAMPLE}. Then read \`coach.plays\` in the answer: it says in words how the app runs it, here "3 rounds: 3 reps Front squat → straight on → 3 reps Back squat → rest 60 s (round 2: 300 s)". \`coach.warnings\` must be [].`

const ROUTE_TOOLS: readonly RouteTool[] = [
  { name: 'whoami', title: 'Who am I', route: 'get /me', description: 'Check the connection: whose account and space this is (user_id, space name) and what the key may do. Call it first.' },
  { name: 'get_guide', title: 'The full guide', route: 'get /prompt', fixedQuery: { via: 'mcp' }, description: 'The complete rulebook of the app, as text: how workouts, programs, abilities, zones and sessions work, how to write a workout so the app\'s clocks run it, worked examples, the error codes, and a list of every endpoint (for api_request). Read it once before you build or change a workout or a program.' },

  { name: 'get_api_description', title: 'The API description, in parts', route: 'get /openapi.json', description: 'The OpenAPI description of the HTTP API, a part at a time (the whole is too large for one answer). Start with view "index": every tag with its endpoints and a one-line summary. Then ask for one tag (e.g. "workouts") or one path (e.g. "/sessions/{id}/complete"): its parameters, body and every schema it uses. Use it when get_guide does not say enough about a field.' },

  // ── abilities ──
  { name: 'get_onboarding', title: 'Onboarding questions', route: 'get /onboarding', description: 'The questions to ask a new person about what they can do (body weight, main lifts, max heart rate, FTP, running pace, VO2max) — one at a time, with which are already answered and exactly how to save each answer. Use it before building the first program for somebody whose `complete` is false.' },
  { name: 'get_abilities', title: 'Read abilities', route: 'get /abilities', description: 'What the person can do: the entered values, what their logged training says (estimated max per lift, and a `suggestion` when the logs point higher than the entered max — tell the person), and their own zone table in heart rate, watts and pace.' },
  { name: 'get_ability_history', title: 'Read the history of abilities', route: 'get /abilities/history', description: 'Every value the person\'s abilities have had, newest first — one entry per change (set, or removed = value null) with when it was recorded. Filter with metric, or exercise_id for the max in one lift. Use it to show progress over time; the estimate from the logs is not stored, so it is not in here.' },
  { name: 'get_ability_catalog', title: 'Read the ability catalog', route: 'get /abilities/catalog', description: 'Every ability described once, with the person\'s current value: what it is (strength, endurance, explosiveness, mobility, balance, coordination, body), what it is for (intensity = sets the intensity of workouts; guide = a test that tells what to train), its unit, whether higher or lower is better, sides, how to test it (texts per language — use the person\'s), and when to test again. current null = never measured: say "not tested", never zero. The standard tests (is_standard) take about 30 minutes in all.' },
  { name: 'record_test', title: 'Record a test', route: 'post /abilities/tests', description: 'Record the result of a test from the catalog: { ability, value } — or for a sided test { ability, left, right } (one side is fine). tested_on defaults to today. A test is the person\'s own number, so an ability stored as one value (max_hr_bpm, ftp_w, one_rm_kg with exercise_id …) is set by it directly. A value outside the range is refused with the range in the message: check the unit with the person.' },
  { name: 'list_test_results', title: 'Read test results', route: 'get /abilities/tests', description: 'Every test result, newest first — the person\'s development over time. Filter with ability (a catalog key).' },
  { name: 'delete_test_result', title: 'Delete a test result', route: 'delete /abilities/tests/:id', path: id('result_id', 'The test result (from list_test_results).'), description: 'Delete one test result (soft — it can be restored with api_request POST /abilities/tests/{id}/restore).' },
  { name: 'get_ability_questions', title: 'Read the questions after sessions', route: 'get /abilities/questions', description: 'The open questions after the person\'s sessions of the last 7 days. An ability never changes without the person\'s yes: when a session points to a higher max, gives a first max, or was clearly lighter than the plan, a question waits here. Put each to the person in their own language (never call them weaker — "a heavy day" is the normal answer) and send the answer with answer_ability_question.' },
  { name: 'answer_ability_question', title: 'Answer a question after a session', route: 'post /sessions/:id/questions/:exercise_id', path: { ...id('session_id', 'The session the question belongs to.'), exercise_id: { arg: 'exercise_id', description: 'The exercise the question is about.' } }, description: 'Send the person\'s answer: one of the question\'s options. update / lower save the max (value in kg, default suggested_kg); keep, heavy_day and lighter_start change nothing now (lighter_start lowers the kilos for two weeks); correct = the set was logged wrong — fix it with correct_session; pain = advice: rest the movement and see a physiotherapist or doctor if it stays — the ability is not changed; skip = the person does not want to answer (always allowed, nothing changes).' },
  { name: 'list_requirement_profiles', title: 'List requirement profiles', route: 'get /requirement-profiles', description: 'The requirement profiles the person can use: the app\'s own (kind system — e.g. moguls, climbing; their targets may be unreviewed drafts: say so) and the person\'s own. A profile says what a sport asks of the body, ability by ability, per level (starter, recreational, competitive, elite).' },
  { name: 'get_requirement_gap', title: 'Read the gap to a profile', route: 'get /requirement-profiles/:id/gap', path: id('profile_id', 'The profile (from list_requirement_profiles).'), description: 'The person\'s gap to a requirement profile at one level: every item with their approved value, met / gap / not tested, and `focus` — the three biggest weighted gaps, biggest first. Lead with those three; offer the missing tests (record_test) instead of guessing; always say it measures physical prerequisites, not skill. A program from the gap: build it with create_workout / create_program and ask before saving.' },
  { name: 'get_requirement_profile', title: 'Read a requirement profile', route: 'get /requirement-profiles/:id', path: id('profile_id', 'The profile.'), description: 'One requirement profile with every item at every level — the targets, their weight 1–5, source and note.' },
  { name: 'create_requirement_profile', title: 'Create a requirement profile', route: 'post /requirement-profiles', description: 'Create a requirement profile of the person\'s own: { name, description?, items: [{ ability_key, exercise_id? (one_rm_kg only), per_body_weight?, level, target_value, weight 1–5, source: research | coach | ai, source_note? }] }. Ability keys come from get_ability_catalog; a sport-specific test can be added first with api_request POST /abilities/tests/own. Mark targets you made up as source "ai" and say they are a draft.' },
  { name: 'copy_requirement_profile', title: 'Copy a requirement profile', route: 'post /requirement-profiles/:id/copy', path: id('profile_id', 'The profile to copy.'), description: 'Copy a profile (the app\'s or the person\'s) into a new profile of their own that they can change — the app\'s own profiles are read-only.' },
  { name: 'set_requirement_items', title: 'Replace a profile\'s targets', route: 'put /requirement-profiles/:id/items', path: id('profile_id', 'The person\'s own profile.'), description: 'Replace every item (target) of the person\'s own profile: { items: [...] } in the same shape as create_requirement_profile. Read the profile first and send the whole list.' },
  { name: 'set_ability', title: 'Set an ability', route: 'put /abilities/metrics/:metric', path: { metric: { arg: 'metric', description: 'Which ability to set.' } }, description: 'Set one of the person\'s abilities: max_hr_bpm, ftp_w, threshold_pace_s_per_km (seconds per km: 4:30 /km = 270), vo2max or body_weight_kg. Replaces the current value; answers the fresh abilities with the zones recalculated.' },
  { name: 'set_own_zone', title: 'Set your own zone', route: 'put /abilities/zones/:zone', path: { zone: { arg: 'zone', description: 'The zone, 1 (very easy) – 5 (max).' } }, description: 'Set the person\'s own range for one zone instead of the one worked out from max heart rate / FTP / threshold pace — e.g. from a lab test. bpm, watts and pace_s_per_km are each { min, max } or null (back to the worked-out range); leave one out to keep it. Pace in seconds per km, min = the fast end (4:30 /km = 270). Answers the fresh abilities; workouts use the own range from the next session on.' },
  { name: 'reset_own_zone', title: 'Reset a zone', route: 'delete /abilities/zones/:zone', path: { zone: { arg: 'zone', description: 'The zone, 1–5.' } }, description: 'Put one zone back to the ranges worked out from the person\'s abilities (all measures).' },
  { name: 'set_exercise_max', title: 'Set the max in a lift', route: 'put /abilities/exercises/:id', path: id('exercise_id', 'The exercise (from search_exercises).'), description: 'Set the person\'s max (1RM) in one exercise. Give EITHER `one_rm_kg` (the max itself) OR `from_set` { weight_kg, reps } — a recent heavy set of 1–12 reps; the server works the max out. Percent-of-1RM loads then show as the person\'s own kilos.' },
  { name: 'remove_ability', title: 'Remove an ability', route: 'delete /abilities/metrics/:metric', path: { metric: { arg: 'metric', description: 'Which ability to remove.' } }, description: 'Remove one entered ability (max_hr_bpm, ftp_w, threshold_pace_s_per_km, vo2max, body_weight_kg).' },
  { name: 'remove_exercise_max', title: 'Remove the max in a lift', route: 'delete /abilities/exercises/:id', path: id('exercise_id', 'The exercise whose entered max to remove.'), description: 'Remove the saved max of one exercise. Percent-based sets in that lift then have no kilos until a new max is saved; an estimate from the logs is only a suggestion.' },

  // ── exercises ──
  { name: 'search_exercises', title: 'Search exercises', route: 'get /exercises', description: 'Search the ONE exercise list every account shares. Always search before adding: a workout row needs an exercise id, and reusing the same exercise is what makes training comparable. Use view "compact" (with lang, e.g. "en") for long lists — id, name, movement_pattern, load_type and equipment only, so 200 fit in one answer. has_video false = the exercises that still lack a video, in the order to film them.' },
  { name: 'get_exercise_names', title: 'Exercise names in every language', route: 'get /exercises/names', description: 'Every exercise\'s name in every language at once: { exercise id: { sv, en, fi … } }. Compact — use it to find an id by name, or to see which exercises still lack a translation.' },
  { name: 'translate_exercise', title: 'Translate an exercise', route: 'put /exercises/:id/translations/:lang', path: { ...id('exercise_id', 'The exercise.'), lang: { arg: 'lang', description: 'Language code other than sv, e.g. en or fi.' } }, description: 'Add or correct an exercise\'s name (and optional description) in one language. The Swedish name is the original and is not changed here. Any account may translate.' },
  { name: 'add_exercise', title: 'Add an exercise', route: 'post /exercises', description: 'Add an exercise to the shared list — get-or-create by name: a name that already exists answers the existing exercise and changes nothing. Use movement_pattern "locomotion" for running, cycling, rowing and skiing.' },

  // ── workouts ──
  { name: 'list_workouts', title: 'List workouts', route: 'get /workouts', description: 'The workouts in the person\'s space (summaries). Read one with get_workout.' },
  { name: 'get_workout', title: 'Read a workout', route: 'get /workouts/:id', path: id('workout_id', 'The workout.'), description: 'One workout with its rows and `coach`: `plays` (how each block runs, in words) and every set in the order the app plays it, with the clocks and — in `guide` — the person\'s own kilos, watts, heart rate and pace.' },
  { name: 'create_workout', title: 'Create a workout', route: 'post /workouts', description: `Create a workout, with its rows inline. Each row is an exercise_id and a structured prescription: one set per bout, exactly one of reps | reps_range | time_s | distance_m | calories per set, a load (prefer percent_rm, zone with level easy|moderate|hard, percent_ftp), and rest_s. ${SUPERSET} For time / AMRAP / EMOM: the same letter plus blocks { "A": { "format": "amrap", "duration_s": 720 } } — see get_guide. Texts are in Swedish; other languages go in translations.` },
  { name: 'replace_workout_rows', title: 'Replace the rows of a workout', route: 'put /workouts/:id/rows', path: id('workout_id', 'The workout to rewrite.'), description: `Replace the whole ordered row list of a workout (keep a row's id to keep its history). ${SUPERSET} blocks (for time, AMRAP, EMOM) left out keeps the ones whose letter is still there; { "A": null } makes A an ordinary superset again.` },

  // ── programs ──
  { name: 'list_programs', title: 'List programs', route: 'get /programs', description: 'The programs in the person\'s space: the ones they built and their own copies of programs they follow.' },
  { name: 'get_program', title: 'Read a program', route: 'get /programs/:id', path: id('program_id', 'The program.'), description: 'One program of the person\'s space with its days (each day a workout, or a rest day).' },
  { name: 'create_program', title: 'Create a program', route: 'post /programs', description: 'Create a program from workouts. schedule_mode "sequence" = an ordered list of days walked at the person\'s own pace; "weekly" = every day has week_number and weekday (1 = Monday), with length_weeks when it is longer than 4 weeks. A rest day is { "workout_id": null }. To train it: api_request POST /assignments { program_id, athlete_user_id: <user_id from whoami> } — it becomes the active program and the one before it is paused. Other languages: `translations` on the program ({ "fi": { "name", "description" } }) and on a day (its label, as `name`).' },
  { name: 'replace_program_days', title: 'Replace the days of a program', route: 'put /programs/:id/days', path: id('program_id', 'The program to rewrite.'), description: 'Replace the whole day list of a program (keep a day\'s id to keep its history). The person\'s own plan of this program follows the change. People who followed it when it was public have their own copy and do not get it.' },
  {
    name: 'set_program_visibility', title: 'Publish or unpublish a program', route: 'patch /programs/:id', path: id('program_id', 'The program.'),
    body: { type: 'object', properties: { visibility: { type: 'string', enum: ['public', 'private'], description: 'public = listed for every account to follow.' } }, required: ['visibility'] },
    description: 'Publish a program so every account can find and follow it, or make it private again. Ask the person before publishing. A program needs at least one day.',
  },

  // ── explore + follow ──
  { name: 'explore_programs', title: 'Find public programs', route: 'get /explore/programs', description: 'Search the public programs of every account. Each carries its rating (average + count) and who made it. scope "friends" = only people who accepted the person as a follower; sort "rating" = best rated first.' },
  { name: 'get_public_program', title: 'Read a public program', route: 'get /explore/programs/:id', path: id('program_id', 'A public program (from explore_programs).'), description: 'One public program in full — days, workouts, prescriptions, exercises — to judge it before following.' },
  { name: 'list_program_categories', title: 'Program categories', route: 'get /explore/categories', description: 'The categories in use among public programs (e.g. Skidor, Simning), most used first — the values for explore_programs\' category filter.' },
  { name: 'get_program_reviews', title: 'Read the reviews of a program', route: 'get /explore/programs/:id/reviews', path: id('program_id', 'A public program.'), description: 'The average rating, how many have rated it, the newest reviews, the person\'s own review and whether they may write one.' },
  { name: 'review_program', title: 'Rate and review a program', route: 'put /explore/programs/:id/reviews/mine', path: id('program_id', 'The public program (for a copy the person follows: its source_program_id).'), description: 'Write or change the person\'s review: rating 1–5 and an optional text. Only for a program they follow or have followed, never their own. Reviews are public — write only what the person said, and ask before posting.' },
  { name: 'remove_program_review', title: 'Remove a review', route: 'delete /explore/programs/:id/reviews/mine', path: id('program_id', 'The program.'), description: 'Remove the person\'s review of a public program (the rating then no longer counts it).' },
  { name: 'get_program_content', title: 'Read everything in one of your programs', route: 'get /programs/:id/content', path: id('program_id', 'A program of the person\'s space.'), description: 'Days → workouts → prescriptions → exercises of one of the person\'s own programs in one call.' },
  { name: 'follow_program', title: 'Follow a public program', route: 'post /explore/programs/:id/follow', path: id('program_id', 'The public program to follow.'), description: 'Follow a public program: it is copied into the person\'s own space (theirs to change) and started for them. One program at a time: the one they were following is paused, and paused_assignments says which — ask first when list_assignments shows an active one. Answers the copy\'s program_id and the assignment_id whose plan drives their training. To only save it for later: favorite_program.' },

  { name: 'list_favorite_programs', title: 'Favourite programs', route: 'get /favorites/programs', description: 'The programs the person has starred: their own (own true) and public ones they want to find again.' },
  { name: 'favorite_program', title: 'Star a program', route: 'put /favorites/programs/:id', path: id('program_id', 'A public program (from explore_programs) or one of the person\'s own.'), description: 'Save a program among the person\'s favourites without following it.' },
  { name: 'unfavorite_program', title: 'Remove a star', route: 'delete /favorites/programs/:id', path: id('program_id', 'The starred program.'), description: 'Remove a program from the person\'s favourites. Following it is not affected.' },

  // ── assignments + the plan ──
  { name: 'list_assignments', title: 'What the person is following', route: 'get /assignments', omitQuery: ['athlete_user_id'], description: 'The programs the person follows, each with its `plan`: `next` (the workout to do now), `today`, `upcoming`, `finished`. At most one is active; the others are paused and go on with api_request POST /assignments/{id}/resume (which pauses the active one). Use status "active" for what is going on now, and pass `date` as the person\'s local day.' },
  { name: 'get_plan', title: 'Read the plan of an assignment', route: 'get /assignments/:id/plan', path: id('assignment_id', 'The assignment (from list_assignments or follow_program).'), description: 'The plan queue of one assignment: next, today, upcoming, optional (every bonus item), optional_now (the bonus items to offer now — in a weekly program the ones dated this week), finished. `next.id` is the plan_item_id to start a session from.' },

  // ── sessions ──
  { name: 'list_sessions', title: 'Training history', route: 'get /sessions', omitQuery: ['athlete_user_id'], description: 'What the person has trained, newest first (summaries). Read one with get_session.' },
  { name: 'get_session', title: 'Read a session', route: 'get /sessions/:id', path: id('session_id', 'The session.'), description: 'One session: what was prescribed when it started and every logged set.' },
  { name: 'get_current_session', title: 'The session in progress', route: 'get /sessions/current', description: 'The session the person has in progress right now, or null. Use it to pick up logging where they are.' },
  { name: 'start_session', title: 'Start a session', route: 'post /sessions/start', description: 'Start training: { assignment_id, plan_item_id } when the workout is in the person\'s plan (list_assignments → plan.next.id) — only then does the plan move on when it is finished; { workout_id } for a workout on its own. The answer\'s `coach.steps` is the workout set by set (position, set_number, and `guide` — the person\'s own numbers) and `previous` what they did last time. One session at a time: a conflict names the open session in details.session_id.' },
  {
    name: 'log_set', title: 'Log a set', route: 'put /sessions/:id/rows/:position/sets/:setNumber',
    path: { id: { arg: 'session_id', description: 'The session in progress.' }, position: { arg: 'position', description: 'The row: `position` of the coach step.' }, setNumber: { arg: 'set_number', description: 'The set inside the row: `set_number` of the coach step.' } },
    fixedQuery: COMPACT,
    description: 'Log ONE set of the session in progress as the person reports it. With no other argument the set is logged as prescribed (a percentage load logs their resolved kilos); otherwise give only what differed (weight_kg, reps, time_s, distance_m, calories, rpe, rir) or skipped: true. A weight far from the plan and the max is refused once with weight_unlikely: ask the person ("Is 900 kg right?") and send it again with confirmed: true. Logging the same set again replaces it. The answer is short: `set` (what was stored), `rest_after_s`, `progress` per row, `sets_left` and `next` — the next set to do with the person\'s own numbers. Read the whole record with get_session.',
  },
  {
    name: 'remove_set_log', title: 'Un-log a set', route: 'delete /sessions/:id/rows/:position/sets/:setNumber',
    path: { id: { arg: 'session_id', description: 'The session in progress.' }, position: { arg: 'position', description: 'The row: `position` of the coach step.' }, setNumber: { arg: 'set_number', description: 'The set inside the row.' } },
    fixedQuery: COMPACT,
    description: 'Remove the log of one set of the session in progress (it was logged by mistake). Answers the same short form as log_set.',
  },
  { name: 'complete_session', title: 'Finish the session', route: 'post /sessions/:id/complete', path: id('session_id', 'The session in progress.'), fixedQuery: COMPACT, description: 'Finish the session in progress. It becomes a permanent record and the plan item it was started from is done. Optional: rpe_session (how hard the whole session felt, 1–10), athlete_notes (the person\'s secret note — only they see it) and description (the post the people who follow them see in their feed); a note or rating you leave out keeps what the session holds (a correction keeps the original\'s). Answers the short form (status, summary, progress); read the record with get_session.' },
  { name: 'abandon_session', title: 'Abandon the session', route: 'post /sessions/:id/abandon', path: id('session_id', 'The session in progress.'), fixedQuery: COMPACT, description: 'Stop the session in progress without finishing it. What was logged is kept; the plan item stays planned. Ask the person first.' },
  {
    name: 'skip_rest_of_exercise', title: 'Skip the rest of an exercise', route: 'post /sessions/:id/rows/:position/skip-rest',
    path: { id: { arg: 'session_id', description: 'The session in progress.' }, position: { arg: 'position', description: 'The row: `position` of the coach step.' } },
    fixedQuery: COMPACT,
    description: 'The person goes on to the next exercise before this one is finished (tired, the equipment is taken, it hurts). What is logged stays; every planned set of the row not logged yet is marked skipped — never done. block: true does it for the whole superset / circuit (end the circuit after round 3 of 5). Log an interrupted timed set first with log_set and the actual time_s (40 of 60 s). remove_set_log on a skipped set takes it back. Answers the short form with `next`.',
  },
  {
    name: 'record_block_result', title: 'Write the score of a block', route: 'put /sessions/:id/blocks/:group/result',
    path: { id: { arg: 'session_id', description: 'The session in progress.' }, group: { arg: 'group', description: 'The block: `group` of a coach.blocks entry that has a format.' } },
    fixedQuery: COMPACT,
    description: 'The score of a for time / AMRAP / EMOM block, once, when the person has done it — the sets are logged from it, so never use log_set for these. for_time: time_s (or capped true with rounds and reps when the time ran out). amrap: rounds and reps. emom: rounds done (all when left out). Ask which number of a pair they used (variant men/women) when the loads are written "60/42.5", and the kilos when they changed them (weights by row position). Writing it again replaces it.',
  },
  {
    name: 'remove_block_result', title: 'Remove the score of a block', route: 'delete /sessions/:id/blocks/:group/result',
    path: { id: { arg: 'session_id', description: 'The session in progress.' }, group: { arg: 'group', description: 'The block: its superset letter.' } },
    fixedQuery: COMPACT,
    description: 'Take back the score of a block and the sets it stood for (it was written by mistake).',
  },
  { name: 'reorder_session', title: 'Change the order of the exercises', route: 'put /sessions/:id/order', path: id('session_id', 'The session in progress.'), description: 'The person does the exercises in another order (this one later — the rack is taken). order = every row position of the session once, in the new order; a superset moves as one block. coach.steps follows it. order null = the plan\'s order again.' },
  {
    name: 'swap_exercise', title: 'Swap an exercise during the session', route: 'put /sessions/:id/rows/:position/exercise',
    path: { id: { arg: 'session_id', description: 'The session in progress.' }, position: { arg: 'position', description: 'The row to swap.' } },
    description: 'Do another exercise instead of the planned one in one row (search_exercises for its id). The prescription stays, except its kilos: they were meant for the planned exercise, so ask the person what they lift. Sets logged from now on count for the new exercise; a set already logged keeps the one it was done in. exercise_id null puts the planned one back.',
  },
  { name: 'discard_session', title: 'Throw the session away', route: 'post /sessions/:id/discard', path: id('session_id', 'The session in progress.'), description: 'Throw away the session in progress: it leaves the history at once (soft — restore_session brings it back in progress). To begin the same workout again use restart_session; to keep what was logged use complete_session or abandon_session. Ask the person first.' },
  { name: 'restart_session', title: 'Start the session over', route: 'post /sessions/:id/restart', path: id('session_id', 'The session in progress.'), description: 'Begin the session in progress again from the first set: nothing logged, no swaps, the workout as it is now. The answer is a NEW session with its own id — use that one from here; what was logged goes away with the old one. Ask the person first.' },
  { name: 'update_session_notes', title: 'Change a session\'s note or effort', route: 'patch /sessions/:id', path: id('session_id', 'The session.'), description: 'Change the person\'s own note (athlete_notes) and how hard the session felt (rpe_session, 1–10) directly — no correction needed; the sets and the date stay. is_test: true marks it as a test run (kept, but never counted in statistics, abilities or the feed); false counts it again. Leave a field out to keep it, null to clear it.' },
  { name: 'delete_session', title: 'Delete a session', route: 'delete /sessions/:id', path: id('session_id', 'The session to delete.'), description: 'Delete a finished or abandoned session from the history (soft — restore_session undoes it). It stops counting in statistics, the feed and the estimated max at once. Confirm with the person first.' },
  { name: 'restore_session', title: 'Restore a deleted session', route: 'post /sessions/:id/restore', path: id('session_id', 'The session (from list_deleted_sessions).'), description: 'Undo a delete. A finished session counts again everywhere; one that was thrown away or stopped comes back in progress, to go on with — not while another session is open (details.session_id names it).' },
  { name: 'list_deleted_sessions', title: 'List deleted sessions', route: 'get /sessions/deleted', description: 'The person\'s deleted sessions, newest first — the ones restore_session can bring back.' },
  { name: 'correct_session', title: 'Correct a finished session', route: 'post /sessions/:id/correct', path: id('session_id', 'The completed session to correct.'), description: 'Change a session that is already finished — a wrong set, a forgotten set, the note or how hard it felt. Opens a correction: a new session in progress with everything from the original copied (logs, athlete_notes, rpe_session). Then log_set / remove_set_log what was wrong and complete_session (give only what changes: athlete_notes, rpe_session; what you leave out stays). Completing replaces the original; abandon_session drops the correction and keeps the original. Only when nothing else is in progress.' },
  { name: 'set_session_description', title: 'Change the post of a finished session', route: 'put /sessions/:id/post', path: id('session_id', 'The completed session.'), description: 'Change the description of a finished session\'s post — the text the people who follow the person see in their feed. Never put the secret note (athlete_notes) here. Images and videos are added in the app.' },
  { name: 'import_session', title: 'Log a finished session in one call', route: 'post /sessions', description: 'Record a whole session that is already done (the person tells you afterwards): the workout (or assignment + plan item) and a verdict per row — done, adjusted with the sets actually performed, or skipped. For logging while they train use start_session and log_set instead.' },
  // people, follows, notifications (1.7.0 social)
  { name: 'search_people', title: 'Find people', route: 'get /people', description: 'Find other people in the app by name (at least 2 characters). Each result says whether the person already follows them (following: none, pending, accepted). Only who they are — never their training.' },
  { name: 'list_person_sessions', title: 'Read a person\'s sessions', route: 'get /people/:id/sessions', path: id('user_id', 'The person (from search_people or list_following).'), description: 'Another person\'s completed sessions, newest first — only when they share their sessions with the person you work for (their profile says sessions_shared). Read one in detail with get_person_session. Their secret note is never included.' },
  { name: 'get_person_session', title: 'Read one of a person\'s sessions', route: 'get /people/:id/sessions/:session_id', path: { ...id('user_id', 'The person.'), session_id: { arg: 'session_id', description: 'The session (from list_person_sessions).' } }, description: 'One of another person\'s sessions set by set — what was planned and what was done, how hard it felt. Only when they share sessions; never their secret note. Use it to compare, never to judge.' },
  { name: 'get_person', title: 'Read a person\'s profile', route: 'get /people/:id', path: id('user_id', 'The person (from search_people).'), description: 'A person\'s profile: name, picture, bio, where the two stand with each other — and in `content` what they share with the person you work for, item by item (statistics, abilities, body weight, sessions; each private / followers / public). Something not shared is null, as if never entered — never guess it.' },
  { name: 'follow_person', title: 'Ask to follow a person', route: 'post /people/:id/follow', path: id('user_id', 'The person to follow.'), description: 'Send a follow request. The other person accepts or declines it in the app; their training shows up for the person once they accept. Ask the person first.' },
  { name: 'unfollow_person', title: 'Stop following a person', route: 'delete /people/:id/follow', path: id('user_id', 'The person.'), description: 'Cancel a follow request or stop following a person.' },
  { name: 'list_notifications', title: 'Notifications', route: 'get /notifications', description: 'The person\'s notifications: pending follow requests (answer them with accept_follow_request / decline_follow_request), accepted requests, likes and comments, and how many are unread.' },
  { name: 'accept_follow_request', title: 'Accept a follow request', route: 'post /followers/:id/accept', path: id('user_id', 'The person who asked (from list_notifications).'), description: 'Accept a pending follow request: that person can then see the person\'s training. Ask the person first.' },
  { name: 'decline_follow_request', title: 'Decline a follow request', route: 'post /followers/:id/decline', path: id('user_id', 'The person who asked.'), description: 'Decline a pending follow request: the request goes and that person sees nothing of the training.' },
  { name: 'mark_notifications_read', title: 'Mark notifications read', route: 'post /notifications/read', description: 'Mark every notification of the person read — after telling them what list_notifications said. The unread count goes to 0.' },
  { name: 'list_followers', title: 'Who follows the person', route: 'get /followers', description: 'The people who follow the person (status accepted) or have asked to (status pending), newest first. Filter with status.' },
  { name: 'list_following', title: 'Whom the person follows', route: 'get /following', description: 'The people the person follows (status accepted) or has asked to follow (status pending), newest first. Filter with status.' },
  { name: 'remove_follower', title: 'Remove a follower', route: 'delete /followers/:id', path: id('user_id', 'The follower to remove (from list_followers).'), description: 'Remove a follower (or a pending request): that person no longer sees the person\'s training. Ask the person first.' },
  { name: 'get_profile', title: 'Read the person\'s own profile', route: 'get /profile', description: 'The person\'s own profile as others see it: display name, language, bio and their profile picture (a signed URL). The picture itself is changed in the app.' },
  { name: 'update_profile', title: 'Change the person\'s profile', route: 'patch /profile', description: 'Change the person\'s display name, language (sv | en | fi) and/or bio — only what you give changes; "" or null removes the bio. `sharing` changes what they share, item by item: { body_weight | abilities | stats | sessions: "private" | "followers" | "public" } (give only the items to change). Use their own words, and ask them first — never widen what they share without a clear yes.' },
  // the feed, likes, comments (1.7.0 social)
  { name: 'get_feed', title: 'The feed', route: 'get /feed', description: 'The posts of the people who accepted the person as a follower, and their own, newest first (20 a page; pass next_cursor as cursor for more): finished sessions (kind session — the workout, time · sets · kilos) and posts without a workout (kind free — text and/or images/videos, not training). Each post: who, the description, images/videos, likes and comments.' },
  { name: 'get_person_posts', title: 'A person\'s posts', route: 'get /people/:id/posts', path: id('user_id', 'The person (from search_people or a post\'s author).'), description: 'The posts of one person, newest first — their finished sessions (kind session) and their posts without a workout (kind free) — only when that person has accepted the follow (or it is the person themselves).' },
  { name: 'get_post', title: 'Read a post', route: 'get /posts/:id', path: id('post_id', 'The post (from get_feed, get_person_posts or a notification\'s post_id; a session\'s post has the session\'s id, a free post its own).'), description: 'One post of the feed in full: the description, images/videos, likes and comments counts — and for a finished session (kind session) the workout and time · sets · kilos; a free post (kind free) has neither.' },
  { name: 'like_post', title: 'Like a post', route: 'post /posts/:id/like', path: id('post_id', 'The post.'), description: 'Like a post in the feed. Its author is told. Ask the person first.' },
  { name: 'unlike_post', title: 'Take a like back', route: 'delete /posts/:id/like', path: id('post_id', 'The post.'), description: 'Take the person\'s like of a post back; the author\'s notification about it goes too.' },
  { name: 'list_likes', title: 'Who liked a post', route: 'get /posts/:id/likes', path: id('post_id', 'The post.'), description: 'The people who liked a post, newest like first (paginated).' },
  { name: 'list_comments', title: 'Comments on a post', route: 'get /posts/:id/comments', path: id('post_id', 'The post.'), description: 'The comments on a post, oldest first; can_delete says which the person may delete.' },
  { name: 'comment_on_post', title: 'Comment on a post', route: 'post /posts/:id/comments', path: id('post_id', 'The post.'), description: 'Write a comment (1–500 characters) on a post in the feed, in the person\'s own words. Its author is told. Ask the person first.' },
  { name: 'delete_comment', title: 'Delete a comment', route: 'delete /posts/:id/comments/:commentId', path: { id: { arg: 'post_id', description: 'The post.' }, commentId: { arg: 'comment_id', description: 'The comment (from list_comments).' } }, description: 'Delete one of the person\'s own comments, or any comment on the person\'s own post.' },
  // free posts (1.7.0): a post without a workout
  {
    name: 'create_post', title: 'Write a post', route: 'post /posts',
    body: { type: 'object', additionalProperties: false, required: ['description'], properties: { description: { type: 'string', minLength: 1, maxLength: POST_LIMITS.descriptionMax, description: 'The text of the post, in the person\'s own words.' } } },
    description: 'Share a post without a workout — a thought, a tip, news — in the feed of the people who follow the person and on their profile. It is not training: it never counts in their stats or shows among their sessions. Text only here (images and videos are added in the app). Ask the person first and use their own words.',
  },
  { name: 'edit_post', title: 'Change a post', route: 'patch /posts/:id', path: id('post_id', 'The person\'s own free post (kind free, from get_feed or create_post).'), description: 'Change one of the person\'s own free posts (kind free): description = the new text, and/or media = the ids of the images/videos it keeps, in the order to show them (one left out is deleted for real). The post of a session is changed with set_session_description instead.' },
  { name: 'delete_post', title: 'Delete a post', route: 'delete /posts/:id', path: id('post_id', 'The person\'s own free post.'), description: 'Delete one of the person\'s own free posts for real — its images, videos, likes and comments go with it. A session\'s post cannot be deleted. Ask the person first.' },
]

function routeOf(spec: RouteTool): V1RouteEntry {
  const [method, path] = spec.route.split(' ') as [V1Method, string]
  const entry = V1_ROUTES.find((r) => r.method === method && r.path === path)
  if (!entry) throw new Error(`MCP tool ${spec.name}: ${spec.route} is not a route of V1_ROUTES`)
  return entry
}

function buildRouteTool(spec: RouteTool, schemas: Record<string, Schema>): McpTool {
  const route = routeOf(spec)
  const method = route.method.toUpperCase() as HttpMethod
  const write = method !== 'GET'
  const properties: Record<string, Schema> = {}
  const required: string[] = []

  // path params → required arguments
  const pathArgs: Array<{ param: string; arg: string }> = []
  for (const m of route.path.matchAll(/:([A-Za-z0-9_]+)/g)) {
    const param = m[1]!
    const named = spec.path?.[param]
    const arg = named?.arg ?? param
    properties[arg] = { ...(route.params?.[param]?.schema ?? UUID), description: named?.description ?? route.params?.[param]?.description ?? param }
    required.push(arg)
    pathArgs.push({ param, arg })
  }

  // query params → optional arguments
  const queryArgs: string[] = []
  for (const q of route.query ?? []) {
    if (spec.omitQuery?.includes(q.name) || spec.fixedQuery?.[q.name] !== undefined) continue
    properties[q.name] = { ...q.schema, description: q.description }
    queryArgs.push(q.name)
  }

  // the request body's own properties → arguments
  const body = spec.body ?? (route.request ? schemas[route.request] : undefined)
  const bodyArgs = Object.keys((body?.properties as Record<string, Schema> | undefined) ?? {})
  for (const key of bodyArgs) properties[key] = (body!.properties as Record<string, Schema>)[key]!
  for (const key of (body?.required as string[] | undefined) ?? []) required.push(key)
  if (write) properties.idempotency_key = IDEMPOTENCY

  const inputSchema = portableSchema(withoutRefs({ type: 'object', properties, ...(required.length > 0 ? { required } : {}) }, schemas)) as Schema
  if (Object.keys(properties).length === 0) inputSchema.additionalProperties = false

  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    inputSchema,
    annotations: {
      title: spec.title,
      readOnlyHint: !write,
      destructiveHint: method === 'DELETE' || ['abandon_session', 'discard_session', 'restart_session'].includes(spec.name),
      idempotentHint: method === 'GET' || method === 'PUT' || method === 'DELETE',
      openWorldHint: false,
    },
    toCall(args) {
      let path = route.path
      for (const { param, arg } of pathArgs) {
        const value = args[arg]
        if ((typeof value !== 'string' || value.length === 0) && !(typeof value === 'number' && Number.isInteger(value))) throw new ToolInputError(`Missing argument: ${arg}. Give it: ${String(properties[arg]?.description ?? arg)}`)
        path = path.replace(`:${param}`, encodeURIComponent(String(value)))
      }
      const query: Record<string, string> = { ...spec.fixedQuery }
      for (const name of queryArgs) {
        const value = args[name]
        if (value !== undefined && value !== null && value !== '') query[name] = String(value)
      }
      const call: V1Call = { method, path, query }
      if (body) {
        const payload: Record<string, unknown> = {}
        for (const key of bodyArgs) if (args[key] !== undefined) payload[key] = args[key]
        call.body = payload
      }
      if (write && typeof args.idempotency_key === 'string' && args.idempotency_key.length > 0) call.idempotencyKey = args.idempotency_key
      return call
    },
  }
}

const API_REQUEST: McpTool = {
  name: 'api_request',
  title: 'Any API request',
  description: 'Make any request of the HTTP API (everything under /api/v1) for which there is no tool of its own: edit or delete a workout, a program or an exercise, duplicate, follow a program you built, pause, resume or stop one (POST /assignments/{id}/pause | resume | cancel — a session still open is named in open_session_id), change a plan (skip, move, reorder, add), favourite workouts. Every endpoint, with the fields of its body, is listed at the end of get_guide. `path` is relative to /api/v1 and written as in that list, e.g. "/assignments/{id}/cancel" with the id filled in.',
  inputSchema: {
    type: 'object',
    properties: {
      method: { type: 'string', enum: [...HTTP_METHODS] },
      path: { type: 'string', description: 'Path under /api/v1, starting with "/". Example: "/workouts/3f6c…/duplicate".' },
      query: { type: 'object', additionalProperties: { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] }, description: 'Query parameters, e.g. { "limit": 20 }.' },
      body: { type: 'object', additionalProperties: true, description: 'The JSON body of a POST, PATCH or PUT.' },
      idempotency_key: IDEMPOTENCY,
    },
    required: ['method', 'path'],
  },
  annotations: { title: 'Any API request', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  toCall(args) {
    const method = typeof args.method === 'string' ? (args.method.toUpperCase() as HttpMethod) : null
    if (!method || !HTTP_METHODS.includes(method)) throw new ToolInputError(`method must be one of ${HTTP_METHODS.join(', ')}`)
    if (typeof args.path !== 'string' || !args.path.startsWith('/')) throw new ToolInputError('path must start with "/" and is relative to /api/v1, e.g. "/workouts". Every path: get_api_description with view "index".')
    const query: Record<string, string> = {}
    if (args.query !== undefined && args.query !== null) {
      if (typeof args.query !== 'object' || Array.isArray(args.query)) throw new ToolInputError('query must be an object of name → value')
      for (const [k, v] of Object.entries(args.query as Record<string, unknown>)) if (v !== undefined && v !== null) query[k] = String(v)
    }
    const call: V1Call = { method, path: args.path, query }
    if (method !== 'GET' && args.body !== undefined && args.body !== null) call.body = args.body
    if (method !== 'GET' && typeof args.idempotency_key === 'string' && args.idempotency_key.length > 0) call.idempotencyKey = args.idempotency_key
    return call
  },
}

let cached: McpTool[] | null = null

/** The tool list, in a fixed order (built once per isolate — the inventory is static). */
export function mcpTools(): McpTool[] {
  if (!cached) {
    const schemas = buildComponentSchemas()
    cached = [...ROUTE_TOOLS.map((spec) => buildRouteTool(spec, schemas)), API_REQUEST]
  }
  return cached
}

/** What `tools/list` answers: the tools without their request builder. */
export function describeTools(): McpToolDescriptor[] {
  return mcpTools().map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations }))
}
