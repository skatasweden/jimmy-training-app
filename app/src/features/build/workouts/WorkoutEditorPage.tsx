import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { useCreateWorkout, useWorkout, type Workout } from '@/hooks/useWorkouts'
import { SaveStatusChip } from '@/components/ui/SaveStatusChip'
import { SoftCard } from '@/components/soft/SoftCard'
import { PRIMARY, QUIET, QUIET_ICON } from '@/components/soft/soft'
import { BuildTop, MoreIcon, SectionHead } from '../ui'
import { toWorkoutInput, validateWorkoutValues, valuesFromWorkout, WorkoutMetaFields, type WorkoutFieldError, type WorkoutFormValues } from './WorkoutForm'
import { useWorkoutEditor, type WorkoutEditor } from './useWorkoutEditor'
import { WorkoutAbout } from './WorkoutAbout'
import { WorkoutMenuSheet } from './WorkoutMenuSheet'
import { useIsDesktop } from '@/lib/use-media-query'
import { WorkoutStudio } from '../studio/WorkoutStudio'
import { WorkoutRowsBuilder } from './WorkoutRowsBuilder'

/**
 * `/train/build/workouts/new` (name → POST → lands on the editor) and `/train/build/workouts/:workoutId`
 * (the builder: meta fields + rows). The editor autosaves (spec 2026-08-28 D1): meta PATCHes on a
 * 1 s debounce, rows PUT on a 2 s debounce, structural row changes save immediately, everything
 * flushes on blur/unmount. Duplicate + soft delete in the header, inline confirm — never a modal.
 * From lg (1024px) the same editor state renders as the workout studio (spec 2026-12-18 §6):
 * outline · inline rows · library, one write path (`useWorkoutEditor`).
 */
export function WorkoutEditorPage() {
  const { workoutId } = useParams<{ workoutId: string }>()
  const isNew = !workoutId || workoutId === 'new'
  return isNew ? <CreateWorkout /> : <EditWorkout workoutId={workoutId} />
}

function CreateWorkout() {
  const { t } = useTranslation(['workouts', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const navigate = useNavigate()
  const create = useCreateWorkout(orgId)
  const [values, setValues] = useState<WorkoutFormValues>(valuesFromWorkout(null))
  const [error, setError] = useState<WorkoutFieldError | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const v = validateWorkoutValues(values, t)
    setError(v)
    if (v) return
    try {
      const w = await create.mutateAsync(toWorkoutInput(values))
      navigate(href(`/train/build/workouts/${w.id}`), { replace: true })
      window.scrollTo({ top: 0 })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_name') setError({ field: 'name', text: t('workouts:errors.invalidName') })
      else setError({ field: null, text: apiErrorText(err) })
    }
  }

  return (
    <div className="mx-auto max-w-[640px]">
      <BuildTop back="/train/build/workouts" title={t('workouts:editor.newTitle')} />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <SoftCard>
          <WorkoutMetaFields values={values} onChange={setValues} error={error} compact />
        </SoftCard>
        {error && error.field === null ? <p role="alert" className="text-[0.9rem] text-danger">{error.text}</p> : null}
        <button type="submit" className={PRIMARY} disabled={create.isPending}>{t('workouts:editor.submitCreate')}</button>
      </form>
    </div>
  )
}

function EditWorkout({ workoutId }: { workoutId: string }) {
  const { t } = useTranslation(['workouts', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const workout = useWorkout(orgId, workoutId)

  if (workout.isLoading) return <p className="text-[0.85rem] text-muted">{t('common:loading')}</p>
  if (!workout.data) {
    return (
      <>
        <BuildTop back="/train/build/workouts" title={t('workouts:list.title')} />
        <SoftCard>
          <p className="text-[0.95rem] leading-[1.6] text-muted">{t('workouts:errors.notFound')}</p>
          <Link to={href('/train/build/workouts')} className={`${QUIET} mt-4`}>{t('common:actions.back')}</Link>
        </SoftCard>
      </>
    )
  }
  return <EditLoaded key={workout.data.id} workout={workout.data} />
}

export function EditLoaded({ workout }: { workout: Workout }) {
  const editor = useWorkoutEditor(workout)
  return useIsDesktop() ? <WorkoutStudio workout={workout} editor={editor} /> : <PhoneEditor workout={workout} editor={editor} />
}

/** Below lg: the one-column editor (unchanged since 2026-08-28; rows in sheets). */
function PhoneEditor({ workout, editor }: { workout: Workout; editor: WorkoutEditor }) {
  const { t } = useTranslation(['workouts', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const { values, drafts, error, rowErrors, status, onDrafts, flushAll, actionError } = editor
  const [menu, setMenu] = useState(false)

  return (
    <div className="mx-auto max-w-[640px]">
      <BuildTop
        back="/train/build/workouts"
        title={values.name.trim() || workout.name}
        status={<SaveStatusChip status={status} onRetry={flushAll} />}
        action={<button type="button" onClick={() => setMenu(true)} aria-haspopup="dialog" aria-label={t('build:menu.workout')} className={QUIET_ICON} data-testid="editor-menu"><MoreIcon /></button>}
      />
      {actionError ? <p role="alert" className="mb-4 text-[0.9rem] text-danger">{actionError}</p> : null}

      <form onSubmit={(e: FormEvent) => { e.preventDefault(); flushAll() }} onBlur={flushAll} className="space-y-8" noValidate>
        <WorkoutRowsBuilder
          orgId={orgId}
          drafts={drafts}
          onChange={onDrafts}
          errors={rowErrors}
          exerciseHref={(exerciseId) => href(`/train/build/exercises/${exerciseId}`)}
          linkState={{ from: { label: workout.name, to: `/train/build/workouts/${workout.id}` } }}
        />
        <section className="space-y-3" aria-labelledby="woAbout">
          <SectionHead id="woAbout" title={t('build:about.workout')} />
          <WorkoutAbout editor={editor} workout={workout} />
        </section>
        {error && error.field === null ? <p role="alert" className="text-[0.9rem] text-danger">{error.text}</p> : null}
      </form>

      {menu ? <WorkoutMenuSheet editor={editor} label={values.name.trim() || workout.name} onClose={() => setMenu(false)} /> : null}
    </div>
  )
}
