import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { breakAfterSlash } from '@/lib/text'
import type { Outcome, Session, SetLog, SnapshotRow } from '@/hooks/useSessions'
import { loggedText } from '@/lib/coach'
import { formatNumber } from '@/lib/number'
import { summarizePrescription } from '@/lib/prescription'
import { formatDate, formatTime, sessionTitle, summaryLabel, verdictLabel } from '@/lib/session'
import { playedRests } from '@/lib/superset'
import { rowBlocks, resultLine } from '@/lib/wod'
import { Badge } from '@/components/ui/Badge'
import { BlockView } from '@/components/workout/BlockView'
import { SessionMediaGallery } from '@/features/train/session/media/SessionMediaGallery'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useContentName } from '@/hooks/useContentName'
import { useOwnText } from '@/hooks/useOwnText'

/** One performed set in words: "8 × 62,5 kg · RPE 9", "12 reps", "25 min", "Hoppade över". */
function setText(l: SetLog, t: TFunction, locale: string): string {
  if (l.outcome === 'skipped') return t('sessions:verdict.skipped')
  const done = loggedText(l, t, locale)
  const main = l.reps !== null && done === String(l.reps) ? t('workouts:wod.reps', { count: l.reps }) : done
  const effort = [l.rpe !== null ? `RPE ${formatNumber(l.rpe, locale)}` : '', l.rir !== null ? `RIR ${l.rir}` : '']
  return [main, ...effort].filter(Boolean).join(' · ') || t('sessions:verdict.done')
}

/**
 * What was really done, sets in a row that came out the same on one line: "Set 1–3 · 8 × 60 kg".
 * [] when a row done as planned has nothing to add: times that vary (an interval row) and equal the
 * plan by definition, or no numbers at all.
 */
function setLines(logs: SetLog[], verdict: Outcome | null, t: TFunction, locale: string): Array<{ from: number; to: number; text: string }> {
  if (verdict !== 'done' && verdict !== 'adjusted') return []
  const lines: Array<{ from: number; to: number; text: string }> = []
  for (const l of logs) {
    const text = setText(l, t, locale)
    const last = lines[lines.length - 1]
    if (last && last.text === text && last.to === l.set_number - 1) last.to = l.set_number
    else lines.push({ from: l.set_number, to: l.set_number, text })
  }
  const timesOnly = logs.every((l) => l.reps === null && l.weight_kg === null && l.distance_m === null && !l.calories && l.rpe === null && l.rir === null)
  return verdict === 'done' && timesOnly && (lines.length > 1 || logs.every((l) => l.time_s === null)) ? [] : lines
}

/** The kilos used in a row of a block with a clock: "24", "60/62,5". null when none, or when they are the planned ones (already in the line above). */
function usedKilos(logs: SetLog[], locale: string): string | null {
  const loaded = logs.filter((l) => l.weight_kg !== null && l.outcome !== 'skipped')
  if (loaded.every((l) => l.prescribed?.load?.kind === 'kg' && l.prescribed.load.value === l.weight_kg && l.prescribed.women?.kg === undefined)) return null
  return loaded.map((l) => l.weight_kg!).filter((kg, i, all) => kg !== all[i - 1]).map((kg) => formatNumber(kg, locale)).join('/')
}

/** "Klar", "Justerad", "Hoppade över" or "Obesvarad". */
function Verdict({ verdict }: { verdict: Outcome | null }) {
  const { t } = useTranslation(['sessions'])
  return (
    <span className={`shrink-0 font-mono text-[0.72rem] uppercase tracking-[0.12em] ${verdict === 'done' || verdict === 'adjusted' ? 'text-accent' : 'text-faint'}`}>
      {verdict ? verdictLabel(verdict, t) : t('sessions:record.unanswered')}
    </span>
  )
}

/**
 * The read-only record of a session — the SAME component for the athlete's history detail and the
 * coach's session page (one truth, two chromes). Every snapshot row with its outcome (computed by
 * the server from its sets — `session.progress`) and the sets that were done under the plan, also
 * when all went as planned ("done" says nothing about the kilos of a % or an empty load); skipped
 * rows show the reason; a superset is one group; a block with a clock shows its score and the kilos used; then session RPE
 * and note. Stacked, no tables (usable on the phone). Since 2026-11-26 (social §5.4) the post's
 * description and the session's images/videos come first, under the title.
 */
export function SessionRecord({ session: s }: { session: Session }) {
  const exName = useExerciseName()
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const names = useContentName()
  const own = useOwnText()
  const blocks = rowBlocks(s.snapshot.rows, s.snapshot.blocks, { supersets: true })
  const rests = playedRests(s.snapshot.rows, s.snapshot.blocks)
  /** How a row went, and its sets with the note under them. */
  function done(row: SnapshotRow) {
    const verdict = s.progress.find((p) => p.position === row.position)?.outcome ?? null
    const rowLogs = s.logs.filter((l) => l.position === row.position)
    const lines = setLines(rowLogs, verdict, t, i18n.language)
    const note = rowLogs.find((l) => l.adjustment_note)?.adjustment_note ?? null
    return {
      verdict,
      sets: (
        <>
          {lines.length > 0 ? (
            <ul className="mt-3 space-y-1 pl-4 border-l-2 border-line list-none" data-testid="record-sets">
              {lines.map((l) => (
                <li key={l.from} className="text-[0.9rem] tabular-nums text-ink">
                  <span className="font-mono text-[0.72rem] uppercase tracking-[0.12em] text-faint mr-1">{t('sessions:record.setN', { n: l.from === l.to ? l.from : `${l.from}–${l.to}` })}</span> {l.text}
                </li>
              ))}
            </ul>
          ) : null}
          {note ? <p className="mt-2 text-[0.9rem] text-muted">{verdict === 'skipped' ? t('sessions:record.skippedNote', { note }) : note}</p> : null}
        </>
      ),
    }
  }
  return (
    <div data-testid="session-record">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-[clamp(1.6rem,1.2rem+1.5vw,2.2rem)] leading-[1.1]">{sessionTitle(s, t, names)}</h1>
        {s.status !== 'completed' ? <Badge variant="faint">{t(`sessions:status.${s.status}`)}</Badge> : null}
        {s.corrects_session_id ? <Badge variant="faint">{t('sessions:record.correctedFrom')}</Badge> : null}
        {s.is_test ? <Badge variant="faint">{t('sessions:history.testBadge')}</Badge> : null}
      </div>
      <p className="mt-2 font-mono text-[0.8rem] tracking-[0.04em] uppercase text-faint">
        {formatDate(s.started_at, i18n.language)} · {formatTime(s.started_at, i18n.language)}
        {s.program ? ` · ${names.program(s.program)}` : ''}
        {s.day?.label && s.day.label !== s.workout.name ? ` · ${names.workout(s.workout)}` : ''}
      </p>
      <p className="mt-1 text-[0.9rem] text-muted">{summaryLabel(s.summary, t)}{s.rpe_session !== null ? ` · ${t('sessions:record.rpe', { n: s.rpe_session })}` : ''}</p>
      {s.post?.description ? <p className="mt-4 text-[1rem] leading-[1.6] text-ink whitespace-pre-line" data-testid="record-description">{s.post.description}</p> : null}
      <SessionMediaGallery media={s.media ?? []} exerciseNames={Object.fromEntries(s.snapshot.rows.map((r) => [r.exercise_id, exName(r.exercise)]))} />

      <ul className="mt-6 border-t border-line list-none p-0 m-0">
        {blocks.map(({ group, format, rows: [row, ...others] }, i) => {
          if (format) {
            // a block with a clock is one line of the record: what it was and what it came to
            const result = s.block_results?.[group!] ?? null
            const rows = [row, ...others]
            const skipped = !result && rows.every((r) => s.progress.find((p) => p.position === r.position)?.outcome === 'skipped')
            return (
              <li key={row.position} className="border-b border-line py-4" data-testid="record-block">
                <BlockView
                  format={format} rows={rows} variant={result?.variant ?? null}
                  under={(r) => {
                    const kg = usedKilos(s.logs.filter((l) => l.position === r.position), i18n.language)
                    return kg ? <p className="pb-1.5 text-[0.9rem] tabular-nums text-ink" data-testid="record-weight">{t('sessions:record.usedWeight', { kg })}</p> : null
                  }}
                >
                  <p className={result ? 'font-display text-[1.5rem] font-semibold leading-[1.2] tabular-nums text-accent' : 'text-[0.95rem] text-faint'} data-testid="record-score">
                    {result ? resultLine(format, rows, result, t as never) : t(skipped ? 'sessions:verdict.skipped' : 'sessions:record.unanswered')}
                  </p>
                  {result?.note ? <p className="text-[0.9rem] text-muted">{result.note}</p> : null}
                </BlockView>
              </li>
            )
          }
          if (others.length > 0) {
            // an ordinary superset is one line too: the exercises in order, what was done under each
            return (
              <li key={row.position} className="border-b border-line py-4" data-testid="record-superset">
                <BlockView
                  format={null} rows={[row, ...others]} last={i === blocks.length - 1}
                  under={(r) => {
                    const { verdict, sets } = done(r)
                    return <div className="pb-1.5" data-testid="record-row" data-verdict={verdict ?? 'unanswered'}><Verdict verdict={verdict} />{sets}</div>
                  }}
                />
              </li>
            )
          }
          const { verdict, sets } = done(row)
          const cue = row.prescription.notes
          return (
            <li key={row.position} className="border-b border-line py-4" data-testid="record-row" data-verdict={verdict ?? 'unanswered'}>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <span className="font-display text-[1.1rem] leading-[1.2] text-ink">{breakAfterSlash(exName(row.exercise))}</span>
                  <p className="mt-1 font-mono text-[0.8rem] tracking-[0.02em] text-faint">{summarizePrescription(row.prescription, t as never, rests[s.snapshot.rows.indexOf(row)])}</p>
                </div>
                <Verdict verdict={verdict} />
              </div>
              {cue ? <p className="mt-1.5 text-[0.9rem] leading-[1.45] text-muted whitespace-pre-line">{own.text(cue, row.prescription.notes_translations)}</p> : null}
              {sets}
            </li>
          )
        })}
      </ul>

      {s.athlete_notes ? (
        <div className="mt-6 border-l-2 border-line pl-4">
          <p className="eyebrow eyebrow--faint mb-1">{t('sessions:record.notesSecret')}</p>
          <p className="text-[0.95rem] leading-[1.6] text-ink whitespace-pre-line">{s.athlete_notes}</p>
        </div>
      ) : null}
    </div>
  )
}
