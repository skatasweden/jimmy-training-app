import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { apiErrorText } from '@/lib/api-errors'
import { formatNumber } from '@/lib/number'
import { parseNum } from '@/lib/session'
import { useOrgHref } from '@/lib/org-href'
import { useExerciseName } from '@/hooks/useExerciseName'
import {
  useAnswerQuestion, useOpenQuestions, useSessionQuestions, type AbilityQuestion, type AnswerResult, type QuestionAnswer,
} from '@/hooks/useAbilityTests'
import { NumberInput } from '@/components/ui/NumberInput'
import { ACCEPT_SMALL, CARD, QUIET, QUIET_SMALL } from '@/components/soft/soft'

/**
 * The questions after a session (the owner's list 2026-12-16 §5): an ability never changes without
 * the person's yes. Each question is a card in plain, calm words — the logs pointing above the max
 * ("Uppdatera?"), a first max, or a set lighter than the plan ("Tyngre än vanligt idag?", where
 * "Bara en tung dag" is the default and nothing changes). Never "svagare". The answer stays on the
 * card (the question itself is gone from the server once answered).
 */
export function SessionQuestions({ orgId, sessionId, onCorrect }: { orgId: string; sessionId: string; onCorrect: () => void }) {
  const q = useSessionQuestions(orgId, sessionId)
  /** Answered on this visit: the card stays with what the answer did. */
  const [answered, setAnswered] = useState<Array<{ question: AbilityQuestion; result: AnswerResult }>>([])
  const open = (q.data ?? []).filter((x) => !answered.some((a) => a.question.exercise.id === x.exercise.id))
  if (open.length === 0 && answered.length === 0) return null
  return (
    <div className="mt-4 space-y-4" data-testid="session-questions">
      {answered.map((a) => <AnsweredCard key={`a-${a.question.exercise.id}`} question={a.question} result={a.result} />)}
      {open.map((x) => (
        <QuestionCard
          key={x.exercise.id} orgId={orgId} question={x} onCorrect={onCorrect}
          onAnswered={(result) => setAnswered((xs) => [...xs, { question: x, result }])}
        />
      ))}
    </div>
  )
}

/** "Hoppa över": closes a question without an answer — underlined words, never a pill beside the answers (Erik 2026-12-17). */
const SKIP_LINK = 'inline-flex min-h-[44px] w-full items-center justify-center text-[0.9rem] text-muted underline underline-offset-4 [touch-action:manipulation] disabled:opacity-50'

const kg = (n: number | null, locale: string) => (n === null ? '–' : formatNumber(n, locale))

/** One open question with its answers; "Uppdatera" / "Sänk förmågan" first show the kilos to save (adjustable). */
export function QuestionCard({ orgId, question: q, onAnswered, onCorrect }: {
  orgId: string
  question: AbilityQuestion
  onAnswered: (r: AnswerResult) => void
  onCorrect: () => void
}) {
  const { t, i18n } = useTranslation(['abilities', 'common'])
  const exName = useExerciseName()
  const answer = useAnswerQuestion(orgId)
  const [asking, setAsking] = useState<null | 'update' | 'lower'>(null)
  const [value, setValue] = useState(q.suggested_kg === null ? '' : formatNumber(q.suggested_kg, i18n.language))
  const [error, setError] = useState<string | null>(null)
  const name = exName(q.exercise)
  const lang = i18n.language

  async function send(a: QuestionAnswer, v?: number) {
    setError(null)
    try {
      const r = await answer.mutateAsync({ sessionId: q.session_id, exerciseId: q.exercise.id, answer: a, ...(v !== undefined ? { value: v } : {}) })
      if (a === 'correct') onCorrect()
      else onAnswered(r)
    } catch (err) { setError(apiErrorText(err)) }
  }

  function saveValue() {
    const n = parseNum(value)
    if (n === null || n < 1 || n > 1000) return setError(t('abilities:questions.errors.kg'))
    void send(asking ?? 'update', n)
  }

  const title = q.kind === 'under'
    ? t('abilities:questions.under', { planned: kg(q.planned?.weight_kg ?? null, lang), logged: kg(q.logged.weight_kg, lang) })
    : q.kind === 'first_max'
      ? t('abilities:questions.firstMax', { exercise: name, kg: kg(q.estimate_kg, lang) })
      : t('abilities:questions.over', { exercise: name, kg: kg(q.estimate_kg, lang), current: kg(q.current_kg, lang) })
  const label = (o: QuestionAnswer) =>
    o === 'keep'
      ? (q.kind === 'first_max' || q.current_kg === null ? t('abilities:questions.options.notNow') : t('abilities:questions.options.keep', { kg: kg(q.current_kg, lang) }))
      : o === 'update' && (q.kind === 'first_max' || q.current_kg === null)
        ? t('abilities:questions.options.saveMax')
        : t(`abilities:questions.options.${o}`)
  const busy = answer.isPending

  return (
    <section className={`${CARD} p-5`} data-testid="question-card" data-kind={q.kind} aria-label={name}>
      <p className="text-[0.9rem] font-semibold text-accent">{name}</p>
      <p className="mt-1 text-[1rem] leading-[1.5] text-ink">{title}</p>
      {q.kind !== 'under' ? (
        <p className="mt-1 text-[0.88rem] text-muted">{t('abilities:questions.logged', { weight: kg(q.logged.weight_kg, lang), reps: q.logged.reps })}</p>
      ) : null}
      {asking ? (
        <div className="mt-4 space-y-3" data-testid="question-value">
          <label htmlFor={`q-${q.session_id}-${q.exercise.id}`} className="block text-[0.95rem] font-medium text-ink">{t('abilities:questions.newMax')}</label>
          <div className="flex items-center gap-2">
            <NumberInput id={`q-${q.session_id}-${q.exercise.id}`} mode="decimal" widthClass="w-[120px]" maxLength={6} value={value} onChange={(e) => { setValue(e.target.value); setError(null) }} invalid={!!error} className="!py-2 font-display !text-[1.3rem]" />
            <span className="text-[0.95rem] text-muted">kg</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${ACCEPT_SMALL} grow`} disabled={busy} onClick={saveValue}>{t('common:actions.save')}</button>
            <button type="button" className={`${QUIET_SMALL} grow`} disabled={busy} onClick={() => { setAsking(null); setError(null) }}>{t('common:actions.cancel')}</button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          {q.options.map((o, i) => (
            <button
              key={o} type="button" disabled={busy}
              className={`${i === 0 ? ACCEPT_SMALL : QUIET_SMALL} grow`}
              onClick={() => (o === 'update' || o === 'lower' ? setAsking(o) : void send(o))}
            >{label(o)}</button>
          ))}
          <button type="button" disabled={busy} className={SKIP_LINK} onClick={() => void send('skip')}>{t('abilities:questions.skip')}</button>
        </div>
      )}
      {error ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{error}</p> : null}
    </section>
  )
}

/** What an answer did, in one calm line — "Jag har ont" with the advice to rest the movement and see care if it stays. */
function AnsweredCard({ question: q, result }: { question: AbilityQuestion; result: AnswerResult }) {
  const { t, i18n } = useTranslation('abilities')
  const exName = useExerciseName()
  const name = exName(q.exercise)
  const text = result.advice === 'see_care' || result.answer === 'pain'
    ? t('questions.done.pain', { exercise: name })
    : result.answer === 'update' || result.answer === 'lower'
      ? t('questions.done.saved', { exercise: name, kg: kg(result.one_rm_kg, i18n.language) })
      : result.answer === 'lighter_start'
        ? t('questions.done.lighterStart', { exercise: name })
        : t('questions.done.unchanged')
  return (
    <section className={`${CARD} p-5`} data-testid="question-answered" aria-label={name}>
      <p className="text-[0.9rem] font-semibold text-accent">{name}</p>
      <p role="status" className="mt-1 text-[1rem] leading-[1.5] text-ink">{text}</p>
    </section>
  )
}

/**
 * Idag: a calm card when the last week's sessions left questions — one link per session to its
 * record, where the questions are answered.
 */
export function OpenQuestionsCard({ orgId }: { orgId: string }) {
  const { t } = useTranslation('abilities')
  const href = useOrgHref()
  const exName = useExerciseName()
  const q = useOpenQuestions(orgId)
  const answer = useAnswerQuestion(orgId)
  const [error, setError] = useState<string | null>(null)
  const list = q.data ?? []
  async function skipSession(id: string) {
    setError(null)
    try {
      for (const x of list.filter((y) => y.session_id === id)) await answer.mutateAsync({ sessionId: id, exerciseId: x.exercise.id, answer: 'skip' })
    } catch (err) { setError(apiErrorText(err)) }
  }
  if (list.length === 0) return null
  const sessions = [...new Set(list.map((x) => x.session_id))]
  return (
    <section className={`${CARD} mb-8 p-5`} data-testid="open-questions">
      <p className="text-[0.9rem] font-semibold text-accent">{t('questions.cardTitle')}</p>
      <p className="mt-1 text-[1rem] leading-[1.5] text-ink">{t('questions.cardText', { count: list.length })}</p>
      <div className="mt-4 space-y-2">
        {sessions.map((id) => {
          const names = list.filter((x) => x.session_id === id).map((x) => exName(x.exercise)).join(', ')
          return (
            <div key={id} className="flex gap-2">
              <Link to={href(`/train/history/${id}`)} className={`${QUIET} min-w-0 flex-1`}>
                <span className="min-w-0 truncate">{t('questions.answer', { exercises: names })}</span>
              </Link>
              <button type="button" className={`${QUIET} shrink-0`} disabled={answer.isPending} aria-label={t('questions.skipSession', { exercises: names })} onClick={() => void skipSession(id)}>
                {t('questions.skipShort')}
              </button>
            </div>
          )
        })}
      </div>
      {error ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{error}</p> : null}
    </section>
  )
}
