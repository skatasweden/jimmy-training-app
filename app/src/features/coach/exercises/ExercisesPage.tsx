import { useExerciseName } from '@/hooks/useExerciseName'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { EQUIPMENT, LOAD_TYPES, MOVEMENT_PATTERNS, useExercises, type Equipment, type Exercise, type LoadType, type MovementPattern } from '@/hooks/useExercises'
import { Badge } from '@/components/ui/Badge'
import { buttonClass } from '@/components/ui/Button'
import { ChipGroup } from '@/components/ui/ChipGroup'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { Row, Rows } from '@/components/ui/Rows'

/** The video filter: `missing` lists the exercises without a video in the order to film them (server order). */
const VIDEO_FILTERS = ['missing', 'present'] as const
type VideoFilter = (typeof VIDEO_FILTERS)[number]

/**
 * The exercise library (coach). Search + three chip filters over the org's live exercises,
 * hairline rows (name · pattern · load · equipment · media marks), "Ny övning" as the one primary
 * action. Athletes never land here (RoleGate) — they meet exercises inside workouts.
 */
export function ExercisesPage() {
  const { t } = useTranslation(['exercises', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const [q, setQ] = useState('')
  const [movement, setMovement] = useState<MovementPattern | null>(null)
  const [load, setLoad] = useState<LoadType | null>(null)
  const [equipment, setEquipment] = useState<Equipment | null>(null)
  const [video, setVideo] = useState<VideoFilter | null>(null)
  const filtered = !!(q.trim() || movement || load || equipment || video)
  const list = useExercises(orgId, { q, movement_pattern: movement ?? '', load_type: load ?? '', equipment: equipment ?? '', has_video: video === null ? undefined : video === 'present' })
  const items = list.data ?? []
  // One green per screen: when the library is empty the EmptyState carries the primary action.
  const showHeaderAction = !(list.data && items.length === 0 && !filtered)

  function clear() {
    setQ('')
    setMovement(null)
    setLoad(null)
    setEquipment(null)
    setVideo(null)
  }

  return (
    <>
      <PageHeader
        title={t('exercises:list.title')}
        eyebrow={list.data ? t('exercises:list.count', { count: items.length }) : undefined}
        actions={showHeaderAction ? <Link to={href('/coach/exercises/new')} className={buttonClass({ variant: 'primary' })}>{t('exercises:list.new')}</Link> : null}
      />
      <p className="mb-6 max-w-[56ch] text-[0.9rem] leading-[1.6] text-muted">{t('exercises:list.sharedLead')}</p>

      <div className="mb-8 space-y-4">
        <label className="block max-w-[420px]">
          <span className="sr-only">{t('exercises:list.search')}</span>
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('exercises:list.searchPlaceholder')} autoComplete="off" />
        </label>
        <div className="space-y-3">
          <FilterRow label={t('exercises:list.filterMovement')}>
            <ChipGroup options={MOVEMENT_PATTERNS} value={movement} onChange={setMovement} label={t('exercises:list.filterMovement')} render={(v) => t(`exercises:movement.${v}`)} />
          </FilterRow>
          <FilterRow label={t('exercises:list.filterLoad')}>
            <ChipGroup options={LOAD_TYPES} value={load} onChange={setLoad} label={t('exercises:list.filterLoad')} render={(v) => t(`exercises:loadType.${v}`)} />
          </FilterRow>
          <FilterRow label={t('exercises:list.filterEquipment')}>
            <ChipGroup options={EQUIPMENT} value={equipment} onChange={setEquipment} label={t('exercises:list.filterEquipment')} render={(v) => t(`exercises:equipment.${v}`)} />
          </FilterRow>
          <FilterRow label={t('exercises:list.filterVideo')}>
            <ChipGroup options={VIDEO_FILTERS} value={video} onChange={setVideo} label={t('exercises:list.filterVideo')} render={(v) => t(`exercises:list.video_${v}`)} />
          </FilterRow>
          {video === 'missing' ? <p className="max-w-[56ch] text-[0.85rem] leading-[1.6] text-muted">{t('exercises:list.videoMissingLead')}</p> : null}
          {filtered ? (
            <button type="button" onClick={clear} className="link-arrow cursor-pointer">{t('exercises:list.clearFilters')}</button>
          ) : null}
        </div>
      </div>

      {list.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
      {list.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(list.error)}</p> : null}
      {list.data && items.length === 0 ? (
        <EmptyState
          text={filtered ? t('exercises:list.emptyFiltered') : t('exercises:list.empty')}
          action={filtered ? null : <Link to={href('/coach/exercises/new')} className={buttonClass({ variant: 'primary' })}>{t('exercises:list.new')}</Link>}
        />
      ) : null}
      {items.length > 0 ? (
        <Rows className="animate-fade-up">
          {items.map((ex) => (
            <ExerciseRow key={ex.id} exercise={ex} to={href(`/coach/exercises/${ex.id}`)} />
          ))}
        </Rows>
      ) : null}
    </>
  )
}

function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 md:flex-row md:items-start md:gap-6">
      <span className="eyebrow eyebrow--faint md:w-[140px] md:shrink-0 md:pt-[10px]">{label}</span>
      {children}
    </div>
  )
}

function ExerciseRow({ exercise, to }: { exercise: Exercise; to: string }) {
  const exName = useExerciseName()
  const { t } = useTranslation('exercises')
  const meta = [t(`movement.${exercise.movement_pattern}`), t(`loadType.${exercise.load_type}`), ...exercise.equipment.map((e) => t(`equipment.${e}`))]
  return (
    <Row>
      <div className="min-w-0 flex flex-col gap-1">
        <Link to={to} className="font-display text-[1.2rem] leading-[1.15] text-ink hover:text-accent transition-colors duration-[250ms]">
          {exName(exercise)}
        </Link>
        <div className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">{meta.join(' · ')}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {exercise.media.image ? <Badge variant="faint">{t('list.hasImage')}</Badge> : null}
        {exercise.media.video || exercise.video_url ? <Badge variant="faint">{t('list.hasVideo')}</Badge> : null}
        <Link to={to} className={buttonClass({ variant: 'ghost' })}>{t('list.open')}</Link>
      </div>
    </Row>
  )
}
