import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useOrgHref } from '@/lib/org-href'
import { WORKOUT_LIMITS, type Workout } from '@/hooks/useWorkouts'
import { BackLink } from '@/components/ui/BackLink'
import { SaveStatusChip } from '@/components/ui/SaveStatusChip'
import { MoreIcon } from '../ui'
import type { WorkoutEditor } from '../workouts/useWorkoutEditor'
import { WorkoutAbout } from '../workouts/WorkoutAbout'
import { WorkoutMenuSheet } from '../workouts/WorkoutMenuSheet'
import { LibraryPane, LIBRARY_SEARCH_ID } from './LibraryPane'
import { RowsPane, selectOnly, useRowSelection } from './RowsPane'
import { StudioScope, useStudio } from './StudioContext'
import { RAIL_BUTTON, StudioFrame } from './StudioFrame'
import { OutlineRailBadge, WorkoutOutline, type StudioView } from './WorkoutOutline'

/**
 * The workout editor from lg (spec 2026-12-18 §6): outline · inline rows · library, on the same
 * `useWorkoutEditor` state as the phone page — one write path. The name is edited in the top bar;
 * "Om passet" is the middle's second view (never a dialog). `/` opens the library's search.
 */
export function WorkoutStudio({ workout, editor }: { workout: Workout; editor: WorkoutEditor }) {
  return (
    <StudioScope>
      <Studio workout={workout} editor={editor} />
    </StudioScope>
  )
}

function Studio({ workout, editor }: { workout: Workout; editor: WorkoutEditor }) {
  const { t } = useTranslation(['build', 'workouts', 'common'])
  const href = useOrgHref()
  const { panes } = useStudio()
  const selection = useRowSelection()
  const [sel, setSel] = selection
  const [view, setView] = useState<StudioView>('rows')
  const [menu, setMenu] = useState(false)
  const { values, error, status, flushAll, actionError } = editor
  const nameError = error?.field === 'name'

  // `/` anywhere outside a field: open the library and put the cursor in its search
  const openRight = panes.open
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target
      if (el instanceof Element && el.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"]')) return
      e.preventDefault()
      openRight('right')
      requestAnimationFrame(() => document.getElementById(LIBRARY_SEARCH_ID)?.focus())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openRight])

  const top = (
    <>
      <span className="shrink-0 text-[0.9rem]"><BackLink fallbackTo="/train/build/workouts" /></span>
      <span className="h-6 w-px shrink-0 bg-line-soft" aria-hidden="true" />
      <label htmlFor="studio-name" className="sr-only">{t('workouts:fields.name')}</label>
      <input
        id="studio-name"
        value={values.name}
        maxLength={WORKOUT_LIMITS.nameMax}
        onChange={(e) => editor.onValues({ ...values, name: e.target.value })}
        onBlur={flushAll}
        aria-invalid={nameError || undefined}
        aria-describedby={nameError ? 'studio-name-error' : undefined}
        className={`min-w-0 flex-1 truncate rounded-control bg-transparent px-2 py-1 font-display text-[1.25rem] leading-[1.2] text-ink outline-none hover:bg-paper-2 focus-visible:bg-surface focus-visible:ring-2 focus-visible:ring-ink/20 ${nameError ? 'ring-2 ring-danger' : ''}`}
      />
      {nameError ? <span id="studio-name-error" role="alert" className="shrink-0 text-[0.85rem] text-danger">{error.text}</span> : null}
      <span className="shrink-0"><SaveStatusChip status={status} onRetry={flushAll} /></span>
      <button type="button" onClick={() => setMenu(true)} aria-haspopup="dialog" aria-label={t('build:menu.workout')} title={t('build:menu.workout')} className={RAIL_BUTTON} data-testid="editor-menu"><MoreIcon /></button>
    </>
  )

  return (
    <>
      <StudioFrame
        top={top}
        forceRightOpen={editor.drafts.length === 0}
        left={
          <WorkoutOutline
            editor={editor}
            workout={workout}
            view={view}
            onView={setView}
            selectedKeys={sel.keys}
            onSelectRow={(key, field) => {
              setView('rows')
              setSel(selectOnly(key, field ? { expand: true, field } : { name: true }))
            }}
          />
        }
        leftRailExtra={<OutlineRailBadge editor={editor} workout={workout} />}
        middle={
          <form onSubmit={(e: FormEvent) => { e.preventDefault(); flushAll() }} onBlur={flushAll} noValidate>
            {actionError ? <p role="alert" className="mb-4 text-[0.9rem] text-danger">{actionError}</p> : null}
            {view === 'rows' ? (
              <RowsPane
                editor={editor}
                workout={workout}
                selection={selection}
                exerciseHref={(exerciseId) => href(`/train/build/exercises/${exerciseId}`)}
                linkState={{ from: { label: workout.name, to: `/train/build/workouts/${workout.id}` } }}
              />
            ) : (
              <WorkoutAbout editor={editor} workout={workout} />
            )}
            {error && error.field === null ? <p role="alert" className="mt-4 text-[0.9rem] text-danger">{error.text}</p> : null}
          </form>
        }
        right={<LibraryPane />}
      />
      {menu ? <WorkoutMenuSheet editor={editor} label={values.name.trim() || workout.name} onClose={() => setMenu(false)} /> : null}
    </>
  )
}
