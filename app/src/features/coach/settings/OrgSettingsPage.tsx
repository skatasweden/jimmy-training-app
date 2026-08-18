import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useUpdateOrganization } from '@/hooks/useOrganizations'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'

/** Org settings: name (owner edits; coach sees it read-only). The server gates the PATCH (owner). */
export function OrgSettingsPage() {
  const { t } = useTranslation(['org', 'common'])
  const { orgId, org, role } = useActiveOrg()
  const update = useUpdateOrganization(orgId)
  const [name, setName] = useState(org.name)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canEdit = role === 'owner'

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSaved(false)
    setError(null)
    try {
      await update.mutateAsync(name.trim())
      setSaved(true)
    } catch {
      setError(t('org:errors.generic'))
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
    </>
  )
}
