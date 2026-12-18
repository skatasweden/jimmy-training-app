import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { apiErrorText } from '@/lib/api-errors'
import { LOAD_TYPES, MOVEMENT_PATTERNS, useCreateExercise, type Exercise, type LoadType, type MovementPattern } from '@/hooks/useExercises'
import { Input } from '@/components/ui/Input'
import { Pills } from '@/components/ui/Pills'
import { ACCEPT_SMALL, PRIMARY, QUIET, QUIET_SMALL } from '@/components/soft/soft'

/** A missing exercise, made right where you build: its name, its load and its movement — the rest can wait for the exercise's page. */
export function QuickCreate({ orgId, initialName, onCancel, onCreated, submitLabel, compact = false }: {
  orgId: string
  initialName: string
  onCancel: () => void
  onCreated: (ex: Exercise) => void
  /** The yes: "Skapa och välj" in the gallery's pick mode (default), "Skapa och lägg till" in the studio's library. */
  submitLabel?: string
  /** The studio's library (spec 2026-12-18 §4.4): small pills side by side — no full green button in the studio. */
  compact?: boolean
}) {
  const { t } = useTranslation(['build', 'exercises', 'common'])
  const create = useCreateExercise(orgId)
  const [name, setName] = useState(initialName)
  const [load, setLoad] = useState<LoadType>('weight')
  const [movement, setMovement] = useState<MovementPattern>('other')
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) { setError(t('exercises:errors.invalidName')); return }
    setError(null)
    try {
      onCreated(await create.mutateAsync({ name: name.trim(), load_type: load, movement_pattern: movement }))
    } catch (err) {
      setError(apiErrorText(err))
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate data-testid="quick-create">
      <div>
        <label htmlFor="qcName" className="mb-2 block text-[0.95rem] font-medium text-ink">{t('exercises:fields.name')}</label>
        <Input id="qcName" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus className="!text-[16px]" />
        <p className="mt-2 text-[0.85rem] leading-[1.5] text-muted">{t('build:gallery.quickHint')}</p>
      </div>
      <div>
        <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('exercises:fields.loadType')}</p>
        <Pills label={t('exercises:fields.loadType')} options={LOAD_TYPES} value={load} onChange={setLoad} render={(v) => t(`exercises:loadType.${v}`)} />
      </div>
      <div>
        <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('exercises:fields.movementPattern')}</p>
        <Pills label={t('exercises:fields.movementPattern')} options={MOVEMENT_PATTERNS} value={movement} onChange={setMovement} render={(v) => t(`exercises:movement.${v}`)} />
      </div>
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
      <div className={compact ? 'flex flex-wrap gap-2' : 'space-y-2'}>
        <button type="submit" className={compact ? ACCEPT_SMALL : PRIMARY} disabled={create.isPending}>{submitLabel ?? t('build:gallery.createAndChoose')}</button>
        <button type="button" onClick={onCancel} className={compact ? QUIET_SMALL : `${QUIET} w-full`}>{t('common:actions.cancel')}</button>
      </div>
    </form>
  )
}
