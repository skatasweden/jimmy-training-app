import { useTranslation } from 'react-i18next'
import { breakAfterSlash } from '@/lib/text'
import type { Session } from '@/hooks/useSessions'
import { summarizePrescription, supersetLabels } from '@/lib/prescription'
import { actualsLabel, formatDate, formatTime, sessionTitle, summaryLabel, verdictLabel } from '@/lib/session'
import { rowBlocks, resultLine } from '@/lib/wod'
import { Badge } from '@/components/ui/Badge'
import { BlockView } from '@/components/workout/BlockView'
import { SessionMediaGallery } from '@/features/train/session/media/SessionMediaGallery'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useContentName } from '@/hooks/useContentName'

/**
 * The read-only record of a session — the SAME component for the athlete's history detail and the
 * coach's session page (one truth, two chromes). Every snapshot row with its outcome (computed by
 * the server from its sets — `session.progress`); adjusted
 * rows list the performed sets against the plan; skipped rows show the reason; then session RPE
 * and note. Stacked, no tables (usable on the phone). Since 2026-11-26 (social §5.4) the post's
 * description and the session's images/videos come first, under the title.
 */
export function SessionRecord({ session: s }: { session: Session }) {
  const exName = useExerciseName()
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const names = useContentName()
  const all = supersetLabels(s.snapshot.rows.map((r) => r.superset_group))
  const labels = new Map(s.snapshot.rows.map((r, i) => [r.position, all[i]]))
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
        {rowBlocks(s.snapshot.rows, s.snapshot.blocks).map(({ group, format, rows: [row, ...others] }) => {
          if (format) {
            // a block with a clock is one line of the record: what it was and what it came to
            const result = s.block_results?.[group!] ?? null
            const rows = [row, ...others]
            const skipped = !result && rows.every((r) => s.progress.find((p) => p.position === r.position)?.outcome === 'skipped')
            return (
              <li key={row.position} className="border-b border-line py-4" data-testid="record-block">
                <BlockView format={format} rows={rows} variant={result?.variant ?? null}>
                  <p className={result ? 'font-display text-[1.5rem] font-semibold leading-[1.2] tabular-nums text-accent' : 'text-[0.95rem] text-faint'} data-testid="record-score">
                    {result ? resultLine(format, rows, result, t as never) : t(skipped ? 'sessions:verdict.skipped' : 'sessions:record.unanswered')}
                  </p>
                  {result?.note ? <p className="text-[0.9rem] text-muted">{result.note}</p> : null}
                </BlockView>
              </li>
            )
          }
          const verdict = s.progress.find((p) => p.position === row.position)?.outcome ?? null
          const rowLogs = s.logs.filter((l) => l.position === row.position)
          const note = rowLogs.find((l) => l.adjustment_note)?.adjustment_note ?? null
          return (
            <li key={row.position} className="border-b border-line py-4" data-testid="record-row" data-verdict={verdict ?? 'unanswered'}>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-[1.1rem] leading-[1.2] text-ink">{breakAfterSlash(exName(row.exercise))}</span>
                    {labels.get(row.position) ? <Badge variant="faint">{labels.get(row.position)}</Badge> : null}
                  </div>
                  <p className="mt-1 font-mono text-[0.8rem] tracking-[0.02em] text-faint">{summarizePrescription(row.prescription, t as never)}</p>
                </div>
                <span className={`shrink-0 font-mono text-[0.72rem] uppercase tracking-[0.12em] ${verdict === 'done' || verdict === 'adjusted' ? 'text-accent' : 'text-faint'}`}>
                  {verdict ? verdictLabel(verdict, t) : t('sessions:record.unanswered')}
                </span>
              </div>
              {verdict === 'adjusted' ? (
                <ul className="mt-3 space-y-1 pl-4 border-l-2 border-line list-none">
                  {rowLogs.map((l) => (
                    <li key={l.id} className="text-[0.9rem] text-ink">
                      <span className="font-mono text-[0.72rem] uppercase tracking-[0.12em] text-faint mr-2">{t('sessions:record.setN', { n: l.set_number })}</span>
                      {l.outcome === 'skipped' ? t('sessions:verdict.skipped') : actualsLabel(l, t)}
                    </li>
                  ))}
                </ul>
              ) : null}
              {note ? <p className="mt-2 text-[0.9rem] text-muted">{verdict === 'skipped' ? t('sessions:record.skippedNote', { note }) : note}</p> : null}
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
