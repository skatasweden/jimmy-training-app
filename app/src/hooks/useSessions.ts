import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, apiJson, uploadWithProgress } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import i18n from '@/locales'
import { localToday } from './useAssignments'
import type { ScheduleMode } from './usePrograms'
import type { Prescription, SetTarget, VersionLevel, WorkoutBlock, WorkoutBlocks, ZoneLevel } from './useWorkouts'
import type { Translations } from '@/lib/content-name'

/** Mirrors server/session/validate.ts. */
export const SESSION_STATUSES = ['in_progress', 'completed', 'abandoned'] as const
export type SessionStatus = (typeof SESSION_STATUSES)[number]
export const OUTCOMES = ['done', 'adjusted', 'skipped'] as const
export type Outcome = (typeof OUTCOMES)[number]
export const SESSION_LIMITS = { athleteNotesMax: 1000, adjustmentNoteMax: 280, setsMax: 50, rpeMin: 1, rpeMax: 10 } as const

/** Mirrors server/ability/metrics.ts EffectiveAbilities — the person's numbers a session froze at start. */
export interface EffectiveAbilities {
  max_hr_bpm?: number
  ftp_w?: number
  threshold_pace_s_per_km?: number
  /** exercise id → the 1RM in use and where it came from. */
  one_rm_kg?: Record<string, { value: number; source: 'entered' | 'estimated'; lighter_start?: true }>
}

/** Mirrors server/session/snapshot.ts. */
export interface SnapshotRow {
  position: number
  workout_exercise_id: string
  exercise_id: string
  exercise: { id: string; name: string; load_type: string; movement_pattern: string }
  superset_group: string | null
  prescription: Prescription
  /** Set when the person swapped the exercise during the session: the one the plan asked for. */
  swapped_from?: { id: string; name: string; load_type: string; movement_pattern: string } | null
}
export interface Snapshot {
  workout: { id: string; name: string; slug: string; description: string | null; /** Absent in a session started before 2026-12-23. */ translations?: Translations; est_duration_min: number | null }
  rows: SnapshotRow[]
  /** The block formats as they were at the start, by superset letter. Optional: older cached answers lack it. */
  blocks?: WorkoutBlocks
  day: { id: string; label: string | null; notes: string | null; sequence_index: number | null; week_number: number | null; weekday: number | null; is_optional: boolean; plan_item_id: string | null; plan_position: number | null } | null
  program: { id: string; name: string; schedule_mode: ScheduleMode } | null
  /** The abilities frozen at start (only what the rows need); null for a session started before abilities existed. */
  abilities: EffectiveAbilities | null
}

export interface SetLog {
  id: string
  exercise_id: string
  workout_exercise_id: string | null
  position: number
  set_number: number
  outcome: Outcome
  reps: number | null
  weight_kg: number | null
  time_s: number | null
  distance_m: number | null
  /** Optional: answers cached before calories existed lack it. */
  calories?: number | null
  rpe: number | null
  rir: number | null
  adjustment_note: string | null
  prescribed: SetTarget | null
  logged_at: string
}

/** Mirrors server/ability/zones.ts (the level words live in useWorkouts — a load names them too). */
export interface Range { min: number; max: number }

/** Mirrors server/coach/guide.ts — a set's relative ask (zone, % of FTP / max HR / 1RM / top set) in the person's own numbers. */
export interface StepGuide {
  zone: number | null
  level: ZoneLevel | null
  /** Kilos for a percent_rm / percent_top_set load, rounded to 2.5. */
  kg: number | null
  watts: Range | null
  bpm: Range | null
  /** Seconds per km; `min` is the fastest end. */
  pace_s_per_km: Range | null
  rpe: Range | null
  from: {
    /** `lighter_start`: the value is the person's max lowered for a while, because they chose a lighter start. */
    one_rm_kg?: { value: number; source: 'entered' | 'estimated'; lighter_start?: true }
    ftp_w?: number
    max_hr_bpm?: number
    threshold_pace_s_per_km?: number
    top_set_kg?: { value: number; source: 'logged' | 'prescribed' }
  }
}

/** Mirrors server/session/shared.ts PreviousSets — what the person did the last time they logged an exercise. */
export interface PreviousSets {
  session_id: string
  /** That session's completed_at (ISO 8601). */
  date: string
  sets: PreviousSet[]
  /** The exercise is in several rows today: each row's own sets last time, by today's row position. */
  by_row?: Record<string, PreviousSet[]>
}
interface PreviousSet { reps: number | null; weight_kg: number | null; time_s: number | null; distance_m: number | null; calories?: number | null }

/** Mirrors server/coach/script.ts — one set of the workout, in the order it is performed, with its clocks. */
export interface CoachStep {
  index: number
  position: number
  set_number: number
  set_count: number
  group: string | null
  round: number | null
  exercise: { id: string; name: string }
  set: SetTarget
  /** Seconds of timed work; null = not timed. */
  work_s: number | null
  /** Seconds of rest after the step (0 = go straight on); null = nothing prescribed. */
  rest_after_s: number | null
  /** The set's relative ask in the person's own numbers; null when there is nothing to add. */
  guide: StepGuide | null
}
/** One stretch of a formatted block's clock; `seconds` null = open (a round for time: the person says when it is done). */
export interface CoachPhase { kind: 'work' | 'rest'; seconds: number | null; round: number; steps: number[] }
/** Mirrors server/coach/script.ts — the workout's blocks in performing order; one with a `format` has ONE clock around it. */
export interface CoachBlock {
  index: number
  group: string | null
  positions: number[]
  /** The steps of the block (their `index`). */
  steps: number[]
  format: WorkoutBlock | null
  rounds: number | null
  phases: CoachPhase[]
  clock_s: number | null
}
export interface CoachScript {
  /** Optional: answers cached before blocks existed lack it. */
  blocks?: CoachBlock[]
  steps: CoachStep[]
  totals: { steps: number; timed_steps: number; work_s: number; rest_s: number; estimated_s: number }
  warnings: Array<{ code: string; position: number; exercise: string; message: string }>
}

/** Mirrors server/session/shared.ts RowProgress. */
export interface RowProgress { position: number; sets_planned: number; sets_logged: number; outcome: Outcome | null }

export interface SessionSummary { rows_total: number; rows_logged: number; done: number; adjusted: number; skipped: number }

/** Which number of a pair ("60/42,5 kg") a person uses. */
export type Variant = 'men' | 'women'

/** Mirrors server/session/block-result-shape.ts — what a formatted block came to. */
export interface BlockResult {
  time_s?: number
  rounds?: number
  reps?: number
  windows?: Array<{ rounds: number; reps: number }>
  capped?: boolean
  level?: VersionLevel
  variant?: Variant
  splits_s?: number[]
  weights?: Record<string, number | Array<number | null>>
  amounts?: Record<string, number | Array<number | null>>
  note?: string
}

/** The list shape (history, coach). */
export interface SessionListItem {
  id: string
  org_id: string
  athlete_user_id: string
  assignment_id: string | null
  program_day_id: string | null
  plan_item_id: string | null
  workout_id: string | null
  status: SessionStatus
  started_at: string
  completed_at: string | null
  athlete_notes: string | null
  rpe_session: number | null
  corrects_session_id: string | null
  /** A test run: kept, never counted in statistics, abilities or the feed. */
  is_test: boolean
  workout: Snapshot['workout']
  day: Snapshot['day']
  program: Snapshot['program']
  summary: SessionSummary
  athlete: { user_id: string; display_name: string }
  created_at: string
  updated_at: string
}

/**
 * One image or video of a post — a session's (on the whole session, or `exercise_id` = on that
 * exercise) or a free post's. Signed URLs, 1 h — server/social/media.ts.
 */
export interface SessionMedia {
  id: string
  /** The post it belongs to (a session's post has the session's id). */
  post_id: string
  exercise_id: string | null
  kind: 'image' | 'video'
  mime: string
  size_bytes: number
  position: number
  url: string | null
  poster_url: string | null
  /** The pixel size read at upload (an image, a video's poster); null when not known. */
  width?: number | null
  height?: number | null
  created_at: string
}

/** The post beside a completed session: the description followers see (never the secret note). */
export interface SessionPost { description: string | null; created_at: string; updated_at: string }

/** Mirrors server/social (post.ts POST_LIMITS, media.ts POST_MEDIA_MAX). */
export const POST_LIMITS = { descriptionMax: 2000, mediaMax: 10 } as const

/** The full record. */
export interface Session extends SessionListItem {
  /** null until the session is completed (the completion creates it). */
  post: SessionPost | null
  /** The images and videos of the session, in order. */
  media: SessionMedia[]
  /** Signed URL (1 h) of the live workout's cover — the hero on the session page; null without one. */
  workout_cover_url: string | null
  snapshot: Snapshot
  /** The row positions in the order they are performed — the plan's, or the person's own (server-computed). */
  row_order?: number[]
  logs: SetLog[]
  /** The results of the formatted blocks, by superset letter. Optional: older cached answers lack it. */
  block_results?: Record<string, BlockResult>
  /** Per snapshot row: sets planned / logged and what the row amounts to so far (server-computed). */
  progress: RowProgress[]
  /** The coach script of the snapshot — what the training page plays (server-computed). */
  coach: CoachScript
  /** A session in progress: per exercise id, the sets of the latest completed session that logged it. `{}` otherwise. */
  previous: Record<string, PreviousSets>
}

export interface SessionFilters {
  athlete_user_id?: string
  assignment_id?: string
  status?: SessionStatus | ''
  limit?: string
}

/** One performed set as the athlete adjusted it (numbers or null). */
export interface ActualSetInput {
  reps?: number | null
  weight_kg?: number | null
  time_s?: number | null
  distance_m?: number | null
  calories?: number | null
  rpe?: number | null
  rir?: number | null
}

export interface VerdictInput {
  outcome: Outcome
  sets?: ActualSetInput[]
  adjustment_note?: string | null
}

function toSearch(params: Record<string, string | undefined>): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v)
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** Coach list (any filters) — an athlete calling it gets only their own rows. */
export function useSessions(orgId: string | undefined, filters: SessionFilters = {}) {
  const key = { athlete_user_id: filters.athlete_user_id || undefined, assignment_id: filters.assignment_id || undefined, status: filters.status || undefined, limit: filters.limit || undefined }
  return useQuery({
    queryKey: qk.sessions(orgId ?? '', key),
    queryFn: () => apiJson<SessionListItem[]>(`/api/sessions/${orgId}${toSearch(key)}`),
    enabled: !!orgId,
    placeholderData: (prev) => prev,
  })
}

/** My sessions (history; `status: 'in_progress'` = the resume probe). */
export function useMySessions(orgId: string | undefined, filters: Omit<SessionFilters, 'athlete_user_id' | 'assignment_id'> = {}) {
  const key = { status: filters.status || undefined, limit: filters.limit || undefined }
  return useQuery({
    queryKey: qk.mySessions(orgId ?? '', key),
    queryFn: () => apiJson<SessionListItem[]>(`/api/sessions/${orgId}/mine${toSearch(key)}`),
    enabled: !!orgId,
  })
}

const HISTORY_PAGE = 100

/** Historik: every session of mine, newest first, 100 at a time (`fetchNextPage` = the older ones). */
export function useMySessionHistory(orgId: string | undefined) {
  return useInfiniteQuery({
    queryKey: [...qk.mySessions(orgId ?? ''), 'history'] as const,
    queryFn: ({ pageParam }) => apiJson<SessionListItem[]>(`/api/sessions/${orgId}/mine${toSearch({ limit: String(HISTORY_PAGE), offset: pageParam ? String(pageParam) : undefined })}`),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.length === HISTORY_PAGE ? pages.length * HISTORY_PAGE : undefined),
    enabled: !!orgId,
  })
}

export function useSession(orgId: string | undefined, sessionId: string | undefined) {
  return useQuery({
    queryKey: qk.session(orgId ?? '', sessionId ?? ''),
    queryFn: () => apiJson<Session>(`/api/sessions/${orgId}/${sessionId}`),
    enabled: !!orgId && !!sessionId,
    retry: false,
  })
}

/**
 * Every session query of the org + every assignment query (a completed session may move a cursor)
 * + every list of posts: a session's post is in Flöde and on your profile, so finishing, pausing or
 * correcting one changes what they show.
 */
function invalidateAll(qc: ReturnType<typeof useQueryClient>, orgId: string) {
  void qc.invalidateQueries({ queryKey: qk.sessionsRoot(orgId) })
  void qc.invalidateQueries({ queryKey: qk.assignmentsRoot(orgId) })
  invalidatePosts(qc)
}

/** The feed, every profile's posts and the single posts — a session's post changed (its photos, its text). */
function invalidatePosts(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: qk.postsRoot() })
}

export type StartSessionInput = { assignment_id: string; plan_item_id: string } | { workout_id: string }

/** "Starta passet" — a plan item of my assignment, or an ad hoc workout. */
export function useStartSession(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: StartSessionInput) => apiJson<Session>(`/api/sessions/${orgId}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (s) => {
      qc.setQueryData(qk.session(orgId, s.id), s)
      invalidateAll(qc, orgId)
    },
  })
}

/** Klar / Justera / Hoppade över for ONE exercise row (replaces the row's logs). */
export function useRecordVerdict(orgId: string, sessionId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { position: number; verdict: VerdictInput }) =>
      apiJson<Session>(`/api/sessions/${orgId}/${sessionId}/rows/${p.position}`, { method: 'PUT', body: JSON.stringify(p.verdict) }),
    onSuccess: (s) => {
      qc.setQueryData(qk.session(orgId, sessionId), s)
      void qc.invalidateQueries({ queryKey: qk.mySessions(orgId) })
      void qc.invalidateQueries({ queryKey: qk.sessions(orgId) })
    },
  })
}

/**
 * One set as the athlete logs it: only the values that are sent replace the plan; `skipped` skips the
 * set. `confirmed` = the kilos are not to be asked about (nobody typed them: they came along from the
 * set before).
 */
export interface SetLogInput extends ActualSetInput { skipped?: boolean; confirmed?: boolean }

const sameSet = (l: SetLog, position: number, setNumber: number) => l.position === position && l.set_number === setNumber
/** Shown before the server has answered. */
const isPending = (l: SetLog) => l.id.startsWith('pending-')

/** The session's write queue: its writes reach the server one after another, in the order they were made. */
const writeQueue = (sessionId: string) => ({ id: `session-${sessionId}` })

/**
 * Run a request last in a session's write queue, after every tick still on its way (or waiting for
 * a signal): a session that is ended, thrown away or started over first gets the sets that were
 * done. For the hooks that learn which session it is when they are called. `wanted` is asked when
 * its turn comes: a person who changed their mind while it waited gets nothing sent, and a rejection.
 */
function afterWrites<T>(qc: ReturnType<typeof useQueryClient>, sessionId: string, run: () => Promise<T>, wanted: () => boolean = () => true): Promise<T> {
  return qc.getMutationCache().build<T, Error, void, unknown>(qc, { scope: writeQueue(sessionId), mutationFn: () => (wanted() ? run() : Promise.reject(new Error('cancelled'))) }).execute()
}
/** A session to throw away; `wanted` turns false when the person takes it back before it was sent. */
interface ThrowAway { sessionId: string; wanted: () => boolean }

/** A write was refused and its own change is taken back: fetch what the server has, once no other write is on its way. */
function refetchWhenQuiet(qc: ReturnType<typeof useQueryClient>, orgId: string, sessionId: string) {
  if (qc.isMutating({ mutationKey: ['log-set', sessionId] }) <= 1) void qc.invalidateQueries({ queryKey: qk.session(orgId, sessionId) })
}

/**
 * Tick ONE set (`input` null = un-tick it). The tap shows at once: the log is written into the
 * cached session before the request leaves. If the server refuses, this one set is put back as it
 * was; other taps stay. Writes of one session run one after another (`scope`), so two quick taps
 * never overwrite each other, and a dropped connection is retried before the tap is given up.
 */
export function useLogSet(orgId: string, sessionId: string) {
  const qc = useQueryClient()
  const key = qk.session(orgId, sessionId)
  return useMutation({
    mutationKey: ['log-set', sessionId],
    scope: writeQueue(sessionId),
    // a refusal the server answered (4xx) is final — only a dropped connection or a 5xx is retried
    retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status < 500),
    mutationFn: async (p: { position: number; setNumber: number; input: SetLogInput | null }) => {
      const url = `/api/sessions/${orgId}/${sessionId}/rows/${p.position}/sets/${p.setNumber}`
      if (p.input === null) return apiJson<Session>(url, { method: 'DELETE' })
      try {
        return await apiJson<Session>(url, { method: 'PUT', body: JSON.stringify(p.input) })
      } catch (e) {
        // the check at the set: kilos far from the plan and the max are asked about once
        if (!(e instanceof ApiError && e.code === 'weight_unlikely') || typeof window === 'undefined') throw e
        if (!window.confirm(i18n.t('sessions:check.weight', { kg: p.input.weight_kg }))) throw e
        return apiJson<Session>(url, { method: 'PUT', body: JSON.stringify({ ...p.input, confirmed: true }) })
      }
    },
    onMutate: async (p) => {
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<Session>(key)
      if (before) {
        const row = before.snapshot.rows.find((r) => r.position === p.position)
        const others = before.logs.filter((l) => !sameSet(l, p.position, p.setNumber))
        // a set done before a swap stays with the exercise it was done in (the server's rule)
        const was = before.logs.find((l) => sameSet(l, p.position, p.setNumber) && l.outcome !== 'skipped')
        const optimistic: SetLog | null = p.input === null || !row ? null : {
          id: `pending-${p.position}-${p.setNumber}`, exercise_id: was?.exercise_id ?? row.exercise_id, workout_exercise_id: row.workout_exercise_id, position: p.position, set_number: p.setNumber,
          outcome: p.input.skipped ? 'skipped' : 'done',
          reps: p.input.reps ?? null, weight_kg: p.input.weight_kg ?? null, time_s: p.input.time_s ?? null, distance_m: p.input.distance_m ?? null, calories: p.input.calories ?? null, rpe: p.input.rpe ?? null, rir: p.input.rir ?? null,
          adjustment_note: null, prescribed: row.prescription.sets?.[p.setNumber - 1] ?? null, logged_at: new Date().toISOString(),
        }
        qc.setQueryData<Session>(key, { ...before, logs: optimistic ? [...others, optimistic] : others })
      }
      return { before }
    },
    onError: (_err, p, ctx) => {
      const was = ctx?.before?.logs.find((l) => sameSet(l, p.position, p.setNumber) && !isPending(l))
      qc.setQueryData<Session>(key, (cur) => cur && { ...cur, logs: [...cur.logs.filter((l) => !sameSet(l, p.position, p.setNumber)), ...(was ? [was] : [])] })
      refetchWhenQuiet(qc, orgId, sessionId)
    },
    onSuccess: (s) => {
      // while later taps are still on their way the cache already holds them — the last answer wins
      if (qc.isMutating({ mutationKey: ['log-set', sessionId] }) <= 1) qc.setQueryData(key, s)
      void qc.invalidateQueries({ queryKey: qk.mySessions(orgId) })
    },
  })
}

/**
 * The result of ONE formatted block (`input` null = take it back). The server turns the score into
 * the sets it stands for, so the card shows the result at once and the sets come with the answer.
 * In the session's write queue like every tick.
 */
export function useBlockResult(orgId: string, sessionId: string) {
  const qc = useQueryClient()
  const key = qk.session(orgId, sessionId)
  return useMutation({
    mutationKey: ['log-set', sessionId],
    scope: writeQueue(sessionId),
    retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status < 500),
    mutationFn: (p: { group: string; positions: number[]; input: BlockResult | null }) =>
      apiJson<Session>(`/api/sessions/${orgId}/${sessionId}/blocks/${encodeURIComponent(p.group)}/result`, p.input === null ? { method: 'DELETE' } : { method: 'PUT', body: JSON.stringify(p.input) }),
    onMutate: async (p) => {
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<Session>(key)
      if (before) {
        const { [p.group]: _old, ...others } = before.block_results ?? {}
        qc.setQueryData<Session>(key, {
          ...before,
          block_results: p.input === null ? others : { ...others, [p.group]: p.input },
          logs: p.input === null ? before.logs.filter((l) => !p.positions.includes(l.position)) : before.logs,
        })
      }
      return { before }
    },
    onError: (_err, p, ctx) => {
      const { before } = ctx ?? {}
      if (before) {
        qc.setQueryData<Session>(key, (cur) => {
          if (!cur) return cur
          const { [p.group]: _failed, ...others } = cur.block_results ?? {}
          const was = before.block_results?.[p.group]
          const mine = (l: SetLog) => p.positions.includes(l.position)
          return { ...cur, block_results: was ? { ...others, [p.group]: was } : others, logs: p.input === null ? [...cur.logs.filter((l) => !mine(l)), ...before.logs.filter(mine)] : cur.logs }
        })
      }
      refetchWhenQuiet(qc, orgId, sessionId)
    },
    onSuccess: (s) => {
      if (qc.isMutating({ mutationKey: ['log-set', sessionId] }) <= 1) qc.setQueryData(key, s)
      void qc.invalidateQueries({ queryKey: qk.mySessions(orgId) })
    },
  })
}

/** "Slutför passet" — the atomic complete (+ cursor move when the day is next). */
export function useCompleteSession(orgId: string, sessionId: string) {
  const qc = useQueryClient()
  return useMutation({
    // after the ticks still waiting to be sent: a finished session takes no more sets
    scope: writeQueue(sessionId),
    mutationFn: (input: { athlete_notes?: string | null; rpe_session?: number | null; description?: string | null }) =>
      apiJson<Session>(`/api/sessions/${orgId}/${sessionId}/complete?date=${localToday()}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (s) => {
      qc.setQueryData(qk.session(orgId, sessionId), s)
      invalidateAll(qc, orgId)
    },
  })
}

/**
 * End a session in progress the way the switch dialog asks (useStartFlow): `finish` = complete
 * with what is logged ("Spara"), `discard` = throw it away ("Släng" — abandoned and soft-deleted,
 * restorable). A 409/404 = it already ended elsewhere (another tab, the phone) — fine for a
 * switch, resolved as done.
 */
export function useEndSession(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (p: { sessionId: string; how: 'finish' | 'discard' }) => {
      const path = p.how === 'discard'
        ? `/api/sessions/${orgId}/${p.sessionId}/discard`
        : `/api/sessions/${orgId}/${p.sessionId}/complete?date=${localToday()}`
      try {
        await afterWrites(qc, p.sessionId, () => apiJson<unknown>(path, { method: 'POST', body: p.how === 'finish' ? '{}' : undefined }))
      } catch (err) {
        if (!(err instanceof ApiError && (err.status === 409 || err.status === 404))) throw err
      }
    },
    onSettled: () => invalidateAll(qc, orgId),
  })
}

/** "Släng passet" from the player: abandoned and soft-deleted at once (restorable from history). */
export function useDiscardSession(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ sessionId, wanted }: ThrowAway) => afterWrites(qc, sessionId, () => apiJson<{ id: string; deleted: true }>(`/api/sessions/${orgId}/${sessionId}/discard`, { method: 'POST' }), wanted),
    onSuccess: (_r, { sessionId }) => {
      qc.removeQueries({ queryKey: qk.session(orgId, sessionId) })
      invalidateAll(qc, orgId)
    },
  })
}

/** "Starta om passet": the open session is thrown away like a discard and the same workout starts again. Answers the new session. */
export function useRestartSession(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ sessionId, wanted }: ThrowAway) => afterWrites(qc, sessionId, () => apiJson<Session>(`/api/sessions/${orgId}/${sessionId}/restart`, { method: 'POST' }), wanted),
    onSuccess: (s, { sessionId }) => {
      qc.removeQueries({ queryKey: qk.session(orgId, sessionId) })
      qc.setQueryData(qk.session(orgId, s.id), s)
      invalidateAll(qc, orgId)
    },
  })
}

/**
 * The player's changes to a session in progress (2026-12-17): "Nästa" in the middle of an
 * exercise (the row's open sets skipped; `block` = the whole superset), the person's own order of
 * the exercises, a swapped exercise. Run in the session's write queue, after any set still on its way.
 */
export function useAdjustSession(orgId: string, sessionId: string) {
  const qc = useQueryClient()
  const key = qk.session(orgId, sessionId)
  return useMutation({
    mutationKey: ['log-set', sessionId],
    scope: writeQueue(sessionId),
    retry: 2,
    mutationFn: (p: { kind: 'skip-rest'; position: number; block?: boolean } | { kind: 'order'; order: number[] | null } | { kind: 'swap'; position: number; exerciseId: string | null }) => {
      const at = `/api/sessions/${orgId}/${sessionId}`
      if (p.kind === 'skip-rest') return apiJson<Session>(`${at}/rows/${p.position}/skip-rest`, { method: 'POST', body: JSON.stringify(p.block ? { block: true } : {}) })
      if (p.kind === 'order') return apiJson<Session>(`${at}/order`, { method: 'PUT', body: JSON.stringify({ order: p.order }) })
      return apiJson<Session>(`${at}/rows/${p.position}/exercise`, { method: 'PUT', body: JSON.stringify({ exercise_id: p.exerciseId }) })
    },
    onMutate: async (p) => {
      // the skip shows at once: the row's open sets read as skipped before the answer comes back
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<Session>(key)
      const skipped = new Set<string>()
      if (before && p.kind === 'skip-rest') {
        const target = before.snapshot.rows.find((r) => r.position === p.position)
        const group = (target?.superset_group ?? '').trim().toUpperCase()
        const rows = before.snapshot.rows.filter((r) => r.position === p.position || (p.block && group && (r.superset_group ?? '').trim().toUpperCase() === group))
        const has = new Set(before.logs.map((l) => `${l.position}:${l.set_number}`))
        const added: SetLog[] = rows.flatMap((r) => (r.prescription.sets ?? []).map((set, i) => ({
          id: `pending-${r.position}-${i + 1}`, exercise_id: r.exercise_id, workout_exercise_id: r.workout_exercise_id, position: r.position, set_number: i + 1, outcome: 'skipped' as const,
          reps: null, weight_kg: null, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: set, logged_at: new Date().toISOString(),
        })).filter((l) => !has.has(`${l.position}:${l.set_number}`)))
        qc.setQueryData<Session>(key, { ...before, logs: [...before.logs, ...added] })
        for (const l of added) skipped.add(l.id)
      }
      return { skipped }
    },
    onError: (_err, _p, ctx) => {
      // only the sets this one showed as skipped; one ticked since then is another write's
      qc.setQueryData<Session>(key, (cur) => cur && { ...cur, logs: cur.logs.filter((l) => !(ctx?.skipped.has(l.id) && l.outcome === 'skipped')) })
      refetchWhenQuiet(qc, orgId, sessionId)
    },
    onSuccess: (s) => {
      if (qc.isMutating({ mutationKey: ['log-set', sessionId] }) <= 1) qc.setQueryData(key, s)
      void qc.invalidateQueries({ queryKey: qk.mySessions(orgId) })
    },
  })
}

/** "Rätta" — a new in-progress session pre-filled from a completed one. */
export function useCorrectSession(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (sessionId: string) => apiJson<Session>(`/api/sessions/${orgId}/${sessionId}/correct`, { method: 'POST' }),
    onSuccess: (s) => {
      qc.setQueryData(qk.session(orgId, s.id), s)
      invalidateAll(qc, orgId)
    },
  })
}

/** Your deleted sessions (restorable), newest first. */
export function useDeletedSessions(orgId: string | undefined) {
  return useQuery({
    queryKey: [...qk.sessionsRoot(orgId ?? ''), 'deleted'] as const,
    queryFn: () => apiJson<SessionListItem[]>(`/api/sessions/${orgId}/deleted`),
    enabled: !!orgId,
  })
}

/** Deleting or restoring a session changes what counts: the estimated max, the profile's numbers. */
function invalidateCounted(qc: ReturnType<typeof useQueryClient>, orgId: string) {
  invalidateAll(qc, orgId)
  void qc.invalidateQueries({ queryKey: qk.abilities(orgId) })
  void qc.invalidateQueries({ queryKey: ['social'] })
}

/** Delete a session from history — soft, undone by useRestoreSession. */
export function useDeleteSession(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (sessionId: string) => apiJson<{ id: string }>(`/api/sessions/${orgId}/${sessionId}`, { method: 'DELETE' }),
    onSuccess: (_r, sessionId) => {
      qc.removeQueries({ queryKey: qk.session(orgId, sessionId) })
      invalidateCounted(qc, orgId)
    },
  })
}

/** Take a deleted session back. One that was never finished comes back in progress: 409 `session_in_progress` (+ `session_id`) while another is. */
export function useRestoreSession(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (sessionId: string) => apiJson<Session>(`/api/sessions/${orgId}/${sessionId}/restore`, { method: 'POST' }),
    onSuccess: (s) => {
      qc.setQueryData(qk.session(orgId, s.id), s)
      invalidateCounted(qc, orgId)
    },
  })
}

/** The note, the effort and "this was a test", changed directly — no correction. */
export function useUpdateSessionNotes(orgId: string, sessionId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { athlete_notes?: string | null; rpe_session?: number | null; is_test?: boolean }) =>
      apiJson<Session>(`/api/sessions/${orgId}/${sessionId}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: (s, body) => {
      qc.setQueryData(qk.session(orgId, s.id), s)
      invalidateAll(qc, orgId)
      // a test session counts in nothing: the estimates from the logs and the questions after it change
      if ('is_test' in body) void qc.invalidateQueries({ queryKey: qk.abilities(orgId) })
    },
  })
}

/** One file to attach (already compressed / converted by the caller). */
export interface MediaUpload { kind: 'image' | 'video'; file: Blob; poster?: Blob | null; exerciseId?: string | null; onProgress?: (fraction: number) => void }

/**
 * Upload one file to `<base>/media` — progress 0..1 as the bytes leave. A video's poster frame
 * follows as a second upload; a poster that fails never fails the video. `base` is a session
 * (`/api/sessions/:orgId/:id`) or a free post (`/api/social/posts/:id`) — the same media engine.
 */
export async function uploadMedia(base: string, p: MediaUpload): Promise<SessionMedia> {
  const q = new URLSearchParams({ kind: p.kind })
  if (p.exerciseId) q.set('exercise_id', p.exerciseId)
  let media = await uploadWithProgress<SessionMedia>(`${base}/media?${q.toString()}`, p.file, { onProgress: p.onProgress })
  if (p.kind === 'video' && p.poster) {
    try {
      media = await uploadWithProgress<SessionMedia>(`${base}/media/${media.id}/poster`, p.poster, { method: 'PUT' })
    } catch {
      // the video is there; it simply shows without a poster
    }
  }
  return media
}

/** Attach one file to a session (it lands on the session's post). The session query is refreshed when done. */
export function useAddSessionMedia(orgId: string, sessionId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: MediaUpload) => uploadMedia(`/api/sessions/${orgId}/${sessionId}`, p),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.session(orgId, sessionId) })
      invalidatePosts(qc)
    },
  })
}

export function useRemoveSessionMedia(orgId: string, sessionId: string) {
  const qc = useQueryClient()
  const key = qk.session(orgId, sessionId)
  return useMutation({
    mutationFn: (mediaId: string) => apiJson<void>(`/api/sessions/${orgId}/${sessionId}/media/${mediaId}`, { method: 'DELETE' }),
    onMutate: async (mediaId) => {
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<Session>(key)
      if (before) qc.setQueryData<Session>(key, { ...before, media: before.media.filter((m) => m.id !== mediaId) })
      return { before }
    },
    onError: (_e, _id, ctx) => { if (ctx?.before) qc.setQueryData(key, ctx.before) },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: key })
      invalidatePosts(qc)
    },
  })
}

/** Change the description of a completed session's post. */
export function useUpdatePost(orgId: string, sessionId: string) {
  const qc = useQueryClient()
  const key = qk.session(orgId, sessionId)
  return useMutation({
    mutationFn: (description: string | null) => apiJson<SessionPost>(`/api/sessions/${orgId}/${sessionId}/post`, { method: 'PUT', body: JSON.stringify({ description }) }),
    onSuccess: (post) => {
      const before = qc.getQueryData<Session>(key)
      if (before) qc.setQueryData<Session>(key, { ...before, post })
      void qc.invalidateQueries({ queryKey: key })
      invalidatePosts(qc)
    },
  })
}
