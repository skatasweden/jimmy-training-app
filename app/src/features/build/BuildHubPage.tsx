import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { useExerciseImages, useExercises } from '@/hooks/useExercises'
import { useWorkouts } from '@/hooks/useWorkouts'
import { usePrograms } from '@/hooks/usePrograms'
import { START_SMALL } from '@/components/soft/soft'
import { PlusIcon } from '@/features/train/session/icons'
import { Chevron, H1, LEAD } from './ui'

/**
 * `/o/:orgId/train/build` — Skapa (Erik 2026-12-17): the way into building, the top row of the
 * phone's Konto sheet. Three big cards — Program, Pass, Övningar — each with what you have and a
 * "Ny" pill, in the order you build top-down: a program holds workouts, a workout holds exercises.
 */
export function BuildHubPage() {
  const { t } = useTranslation(['build', 'programs', 'workouts', 'exercises'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const programs = usePrograms(orgId)
  const workouts = useWorkouts(orgId)
  const exercises = useExercises(orgId)
  const images = useExerciseImages(orgId)
  const covers = (list: Array<{ cover_url?: string | null }> | undefined) => (list ?? []).map((x) => x.cover_url).filter((u): u is string => !!u).slice(0, 3)
  const exerciseImages = Object.values(images.data ?? {}).slice(0, 3)

  return (
    <>
      <header className="mb-6">
        <h1 className={H1}>{t('build:hub.title')}</h1>
        <p className={LEAD}>{t('build:hub.lead')}</p>
      </header>
      <div className="grid gap-4 lg:grid-cols-3">
        <HubCard
          to={href('/train/build/programs')} newTo={href('/train/build/programs/new')}
          title={t('build:hub.programs')} text={t('build:hub.programsText')} newLabel={t('build:hub.newProgram')}
          count={programs.data ? t('programs:list.count', { count: programs.data.length }) : null}
          pictures={covers(programs.data)}
        />
        <HubCard
          to={href('/train/build/workouts')} newTo={href('/train/build/workouts/new')}
          title={t('build:hub.workouts')} text={t('build:hub.workoutsText')} newLabel={t('build:hub.newWorkout')}
          count={workouts.data ? t('workouts:list.count', { count: workouts.data.length }) : null}
          pictures={covers(workouts.data)}
        />
        <HubCard
          to={href('/train/build/exercises')} newTo={href('/train/build/exercises/new')}
          title={t('build:hub.exercises')} text={t('build:hub.exercisesText')} newLabel={t('build:hub.newExercise')}
          count={exercises.data ? t('exercises:list.count', { count: exercises.data.length }) : null}
          pictures={exerciseImages}
        />
      </div>
    </>
  )
}

/** One kind of thing you build: three of its pictures fanned out, its name, what it is, how many you have — and "Ny". */
function HubCard({ to, newTo, title, text, newLabel, count, pictures }: { to: string; newTo: string; title: string; text: string; newLabel: string; count: string | null; pictures: string[] }) {
  return (
    <article className="relative overflow-hidden rounded-card bg-surface shadow-card" data-testid="hub-card">
      <Link to={to} className="flex items-center gap-4 p-5 pb-3 [touch-action:manipulation] active:bg-paper-2">
        <Fan pictures={pictures} />
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[1.5rem] leading-[1.1] text-ink">{title}</span>
          <span className="mt-1 block text-[0.9rem] leading-[1.45] text-muted">{text}</span>
        </span>
        <Chevron />
      </Link>
      <div className="flex items-center justify-between gap-3 px-5 pb-5">
        <span className="text-[0.85rem] font-medium text-accent">{count ?? ' '}</span>
        <Link to={newTo} className={START_SMALL}><PlusIcon size={16} />{newLabel}</Link>
      </div>
    </article>
  )
}

function Fan({ pictures }: { pictures: string[] }): ReactNode {
  const tilt = ['-rotate-6', 'rotate-3', 'rotate-0']
  return (
    <span className="relative h-[64px] w-[64px] shrink-0" aria-hidden="true">
      {pictures.length === 0 ? <span className="absolute inset-0 rounded-control bg-accent-tint" /> : null}
      {pictures.map((src, i) => (
        <img key={src} src={src} alt="" loading="lazy" decoding="async"
          className={`absolute inset-0 h-full w-full rounded-control border-2 border-surface object-cover shadow-card ${tilt[i] ?? ''}`}
          style={{ zIndex: i }} />
      ))}
    </span>
  )
}
