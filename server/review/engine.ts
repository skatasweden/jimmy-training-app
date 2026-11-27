/**
 * Program reviews (spec docs/superpowers/specs/2026-11-27-program-feed-reviews-design.md §4):
 * ONE review per person per public program — a rating 1–5 and an optional text. THE rules, in one
 * place, for the app and `/api/v1` alike:
 *
 *   - only a live PUBLIC program in a live space can be reviewed or have its reviews read;
 *   - you never review your own program;
 *   - you review a program you follow or have followed: your space holds (or held) a copy of it.
 *     A rating then means "I have trained this", not "I like the cover".
 *
 * The average and the count are calculated on read (`ratingSummaries`), never stored. A review is
 * public — every signed-in person sees it with the author's name and picture, like a review in an
 * app store; the review sheet says so.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { personSummaries } from '../social/people.js'

export const REVIEW_LIMITS = { ratingMin: 1, ratingMax: 5, bodyMax: 1000, listDefault: 50, listMax: 100 } as const

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface RatingSummaryDto {
  /** Mean of the ratings, one decimal; null before the first review. */
  average: number | null
  count: number
}

export interface ReviewAuthorDto {
  id: string
  display_name: string
  /** Signed URL (1 h) of the profile picture; null without one. */
  avatar_url: string | null
}

export interface ReviewDto {
  id: string
  rating: number
  body: string | null
  created_at: string
  updated_at: string
  author: ReviewAuthorDto
}

/** Why the caller may not review this program — null when they may. */
export type ReviewBlock = 'own_program' | 'not_followed' | null

export interface ReviewsDto {
  rating: RatingSummaryDto
  /** The caller's own review of this program, if any (also inside `items`). */
  mine: ReviewDto | null
  can_review: boolean
  /** Why not, when can_review is false. */
  reason: ReviewBlock
  /** Newest first (last change). */
  items: ReviewDto[]
}

export interface ReviewInput {
  rating: number
  body: string | null
}

type Failure = { ok: false; status: 400 | 403 | 404 | 500; error: string }

const EMPTY_SUMMARY: RatingSummaryDto = { average: null, count: 0 }

/** One decimal, half up — 4.25 → 4.3. */
function round1(n: number): number {
  return Math.round(n * 10) / 10
}

/**
 * id → { average, count } for these programs, ONE query. A program without reviews answers
 * { average: null, count: 0 }. null on a DB error.
 */
export async function ratingSummaries(supabase: SupabaseClient, programIds: string[]): Promise<Map<string, RatingSummaryDto> | null> {
  const ids = [...new Set(programIds)].filter((id) => UUID_RE.test(id))
  const out = new Map<string, RatingSummaryDto>()
  for (const id of ids) out.set(id, { ...EMPTY_SUMMARY })
  if (ids.length === 0) return out
  const { data, error } = await supabase.from('program_reviews').select('program_id, rating').in('program_id', ids)
  if (error) {
    console.error('[review] summary read failed', error.message)
    return null
  }
  const sums = new Map<string, { sum: number; count: number }>()
  for (const r of (data ?? []) as Array<{ program_id: string; rating: number }>) {
    const s = sums.get(r.program_id) ?? { sum: 0, count: 0 }
    s.sum += r.rating
    s.count += 1
    sums.set(r.program_id, s)
  }
  for (const [id, s] of sums) out.set(id, { average: round1(s.sum / s.count), count: s.count })
  return out
}

/** The body of PUT …/reviews/mine: `{ rating: 1–5, body?: string | null }`. An empty text is no text. */
export function validateReviewInput(raw: unknown): { ok: true; value: ReviewInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid_body' }
  const b = raw as Record<string, unknown>
  const rating = b.rating
  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < REVIEW_LIMITS.ratingMin || rating > REVIEW_LIMITS.ratingMax) {
    return { ok: false, error: 'invalid_rating' }
  }
  let body: string | null = null
  if (b.body !== undefined && b.body !== null) {
    if (typeof b.body !== 'string') return { ok: false, error: 'invalid_review_body' }
    const trimmed = b.body.trim()
    if (trimmed.length > REVIEW_LIMITS.bodyMax) return { ok: false, error: 'review_body_too_long' }
    body = trimmed || null
  }
  return { ok: true, value: { rating, body } }
}

interface ProgramRef { id: string; org_id: string }

/** The live public program, or null (missing / private / deleted / dead space — indistinguishable). */
async function publicProgram(supabase: SupabaseClient, programId: string): Promise<ProgramRef | null | 'error'> {
  if (!UUID_RE.test(programId)) return null
  const { data, error } = await supabase
    .from('programs')
    .select('id, org_id, org:organizations!inner(deleted_at)')
    .eq('id', programId)
    .eq('visibility', 'public')
    .is('deleted_at', null)
    .is('org.deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[review] program read failed', error.message)
    return 'error'
  }
  return data ? { id: data.id as string, org_id: data.org_id as string } : null
}

/** own_program / not_followed / null (may review). 'error' on a DB error. */
async function reviewBlock(supabase: SupabaseClient, userId: string, program: ProgramRef): Promise<ReviewBlock | 'error'> {
  const [member, copy] = await Promise.all([
    supabase.from('organization_memberships').select('user_id').eq('org_id', program.org_id).eq('user_id', userId).maybeSingle(),
    // "follow or have followed": a copy of it was made for you — kept even after you stopped
    // following it or removed the copy (deleted_at is not filtered on purpose).
    supabase.from('programs').select('id').eq('source_program_id', program.id).eq('created_by', userId).limit(1),
  ])
  if (member.error || copy.error) {
    console.error('[review] eligibility read failed', member.error?.message ?? copy.error?.message)
    return 'error'
  }
  if (member.data) return 'own_program'
  return (copy.data ?? []).length > 0 ? null : 'not_followed'
}

interface ReviewRow { id: string; program_id: string; author_id: string; rating: number; body: string | null; created_at: string; updated_at: string }
const REVIEW_COLUMNS = 'id, program_id, author_id, rating, body, created_at, updated_at'

async function toDtos(supabase: SupabaseClient, rows: ReviewRow[]): Promise<ReviewDto[] | null> {
  const people = await personSummaries(supabase, rows.map((r) => r.author_id))
  if (!people) return null
  return rows.map((r) => {
    const p = people.get(r.author_id)
    return {
      id: r.id,
      rating: r.rating,
      body: r.body ?? null,
      created_at: r.created_at,
      updated_at: r.updated_at,
      author: { id: r.author_id, display_name: p?.display_name ?? '', avatar_url: p?.avatar_url ?? null },
    }
  })
}

export type ReviewsResult = { ok: true; reviews: ReviewsDto; has_more: boolean } | Failure

/** The reviews of one public program for `viewerId`: summary, their own review, whether they may write one, the newest reviews. */
export async function listReviews(
  supabase: SupabaseClient,
  viewerId: string | null,
  programId: string,
  page: { limit?: number; offset?: number } = {},
): Promise<ReviewsResult> {
  const program = await publicProgram(supabase, programId)
  if (program === 'error') return { ok: false, status: 500, error: 'review_read_failed' }
  if (!program) return { ok: false, status: 404, error: 'not_found' }

  const limit = Math.min(Math.max(page.limit ?? REVIEW_LIMITS.listDefault, 1), REVIEW_LIMITS.listMax)
  const offset = Math.max(page.offset ?? 0, 0)
  const [list, summaries, block, mineRow] = await Promise.all([
    supabase.from('program_reviews').select(REVIEW_COLUMNS).eq('program_id', program.id)
      .order('updated_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + limit),
    ratingSummaries(supabase, [program.id]),
    viewerId ? reviewBlock(supabase, viewerId, program) : Promise.resolve<ReviewBlock>('own_program'),
    viewerId
      ? supabase.from('program_reviews').select(REVIEW_COLUMNS).eq('program_id', program.id).eq('author_id', viewerId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])
  if (list.error || !summaries || block === 'error' || mineRow.error) {
    console.error('[review] list failed', list.error?.message ?? mineRow.error?.message)
    return { ok: false, status: 500, error: 'review_read_failed' }
  }
  const rows = (list.data ?? []) as ReviewRow[]
  const hasMore = rows.length > limit
  const pageRows = rows.slice(0, limit)
  const mine = mineRow.data as ReviewRow | null
  const dtos = await toDtos(supabase, mine && !pageRows.some((r) => r.id === mine.id) ? [...pageRows, mine] : pageRows)
  if (!dtos) return { ok: false, status: 500, error: 'review_read_failed' }
  const items = dtos.slice(0, pageRows.length)
  const mineDto = mine ? dtos.find((d) => d.id === mine.id) ?? null : null
  return {
    ok: true,
    has_more: hasMore,
    reviews: {
      rating: summaries.get(program.id) ?? { ...EMPTY_SUMMARY },
      mine: mineDto,
      can_review: block === null,
      reason: block,
      items,
    },
  }
}

export type ReviewWriteResult = { ok: true; review: ReviewDto; created: boolean; rating: RatingSummaryDto } | Failure

/** Write (or change) the caller's review of a public program. */
export async function upsertReview(supabase: SupabaseClient, userId: string | null, programId: string, raw: unknown): Promise<ReviewWriteResult> {
  if (!userId) return { ok: false, status: 403, error: 'forbidden' } // the local service bypass has no self
  const input = validateReviewInput(raw)
  if (!input.ok) return { ok: false, status: 400, error: input.error }
  const program = await publicProgram(supabase, programId)
  if (program === 'error') return { ok: false, status: 500, error: 'review_failed' }
  if (!program) return { ok: false, status: 404, error: 'not_found' }
  const block = await reviewBlock(supabase, userId, program)
  if (block === 'error') return { ok: false, status: 500, error: 'review_failed' }
  if (block) return { ok: false, status: 403, error: block }

  const existing = await supabase.from('program_reviews').select('id').eq('program_id', program.id).eq('author_id', userId).maybeSingle()
  if (existing.error) {
    console.error('[review] read failed', existing.error.message)
    return { ok: false, status: 500, error: 'review_failed' }
  }
  const { data, error } = await supabase
    .from('program_reviews')
    .upsert(
      { program_id: program.id, author_id: userId, rating: input.value.rating, body: input.value.body, updated_at: new Date().toISOString() },
      { onConflict: 'program_id,author_id' },
    )
    .select(REVIEW_COLUMNS)
    .single()
  if (error || !data) {
    console.error('[review] write failed', error?.message)
    return { ok: false, status: 500, error: 'review_failed' }
  }
  const [dtos, summaries] = await Promise.all([toDtos(supabase, [data as ReviewRow]), ratingSummaries(supabase, [program.id])])
  if (!dtos || !summaries) return { ok: false, status: 500, error: 'review_failed' }
  return { ok: true, review: dtos[0]!, created: !existing.data, rating: summaries.get(program.id) ?? { ...EMPTY_SUMMARY } }
}

export type ReviewRemoveResult = { ok: true; removed: boolean; rating: RatingSummaryDto } | Failure

/** Remove the caller's review of a program (idempotent: no review → removed false). */
export async function removeReview(supabase: SupabaseClient, userId: string | null, programId: string): Promise<ReviewRemoveResult> {
  if (!userId) return { ok: false, status: 403, error: 'forbidden' }
  if (!UUID_RE.test(programId)) return { ok: false, status: 404, error: 'not_found' }
  const { data, error } = await supabase.from('program_reviews').delete().eq('program_id', programId).eq('author_id', userId).select('id')
  if (error) {
    console.error('[review] delete failed', error.message)
    return { ok: false, status: 500, error: 'review_failed' }
  }
  const summaries = await ratingSummaries(supabase, [programId])
  if (!summaries) return { ok: false, status: 500, error: 'review_failed' }
  return { ok: true, removed: (data ?? []).length > 0, rating: summaries.get(programId) ?? { ...EMPTY_SUMMARY } }
}
