import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useUpdateOrganization, type JoinMode } from '@/hooks/useOrganizations'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { Segmented } from '@/components/ui/Segmented'

const JOIN_MODES = ['invite', 'open'] as const

/**
 * Org settings: name (owner edits; coach sees it read-only) and, slice 2, WHO CAN JOIN —
 * invite-only (default) or open to anyone with an account ("Följ" on the start page). The mode
 * saves on tap; the server gates both writes to the owner (G4) — the UI only disables.
 */
export function OrgSettingsPage() {
  const { t } = useTranslation(['org', 'common'])
  const { orgId, org, role } = useActiveOrg()
  const update = useUpdateOrganization(orgId)
  const [name, setName] = useState(org.name)
  const [joinMode, setJoinMode] = useState<JoinMode>(org.join_mode)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [modeError, setModeError] = useState<string | null>(null)
  const canEdit = role === 'owner'

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSaved(false)
    setError(null)
    try {
      await update.mutateAsync({ name: name.trim() })
      setSaved(true)
    } catch {
      setError(t('org:errors.generic'))
    }
  }

  async function onJoinMode(next: JoinMode) {
    if (!canEdit || next === joinMode) return
    setModeError(null)
    const previous = joinMode
    setJoinMode(next)
    try {
      const updated = await update.mutateAsync({ join_mode: next })
      setJoinMode(updated.join_mode)
    } catch {
      setJoinMode(previous)
      setModeError(t('org:errors.generic'))
    }
  }

  return (
    <>
      <PageHeader title={t('org:settings.title')} />
      <Card className="max-w-[560px]">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <Field label={t('org:settings.name')} htmlFor="orgName" error={error} hint={saved ? t('org:settings.saved') : undefined}>
            <Input id="orgName" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} disabled={!canEdit} invalid={!!error} />
          </Field>
          {canEdit ? (
            <div className="flex justify-end">
              <Button type="submit" variant="primary" loading={update.isPending} disabled={name.trim().length === 0 || name.trim() === org.name}>{t('common:actions.save')}</Button>
            </div>
          ) : null}
        </form>
      </Card>

      {!org.is_personal ? (
        <Card className="mt-6 max-w-[560px]">
          <div className="space-y-3">
            <p className="text-[0.85rem] font-medium">{t('org:settings.joinMode.label')}</p>
            <Segmented
              options={JOIN_MODES}
              value={joinMode}
              onChange={(v) => void onJoinMode(v)}
              label={t('org:settings.joinMode.label')}
              disabled={!canEdit}
              render={(v) => t(`org:settings.joinMode.${v}`)}
            />
            <p className={`text-[0.85rem] leading-[1.6] ${modeError ? 'text-danger' : 'text-muted'}`}>{modeError ?? t('org:settings.joinMode.hint')}</p>
          </div>
        </Card>
      ) : null}
    </>
  )
}
