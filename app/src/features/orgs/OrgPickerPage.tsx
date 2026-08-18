import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { roleLanding, useAuth } from '@/lib/auth'
import { useCreateOrganization, useOrganizations } from '@/hooks/useOrganizations'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'

/**
 * `/` for a signed-in user. Spec D9: an explicit choice ALWAYS — 0 orgs → the inline create form,
 * 1+ → the list with a role badge; never auto-jump. Landing per role (D8).
 */
export function OrgPickerPage() {
  const { t } = useTranslation(['org', 'common'])
  const { signOut } = useAuth()
  const orgs = useOrganizations()
  const [creating, setCreating] = useState(false)
  const list = orgs.data ?? []
  const showCreate = !orgs.isLoading && (list.length === 0 || creating)

  return (
    <main className="min-h-[100dvh] bg-bg px-4 py-10">
      <div className="mx-auto w-full max-w-[640px]">
        <div className="mb-8 flex items-center justify-between">
          <span className="font-display font-black text-[22px] tracking-[-0.03em] text-brown">{t('common:app.name')}</span>
          <nav className="flex items-center gap-4 text-sm font-medium text-text-body">
            <Link to="/konto" className="hover:text-brown transition-colors duration-150">{t('common:nav.account')}</Link>
            <button type="button" onClick={() => void signOut()} className="hover:text-brown transition-colors duration-150 cursor-pointer">{t('common:actions.logout')}</button>
          </nav>
        </div>

        <PageHeader
          title={t('org:picker.title')}
          actions={list.length > 0 && !creating ? <Button variant="outline" onClick={() => setCreating(true)}>{t('org:picker.newOrg')}</Button> : null}
        />

        {orgs.isLoading ? <p className="text-[13px] font-medium text-text-muted">{t('common:loading')}</p> : null}
        {orgs.isError ? <p className="text-[13px] font-medium text-accent-dark">{t('common:error.generic')}</p> : null}

        <div className="space-y-4">
          {list.map((o) => (
            <Card key={o.id} className="flex items-center justify-between gap-4 animate-fade-up">
              <div>
                <h2 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em]">{o.name}</h2>
                <div className="mt-2"><Badge variant={o.role === 'athlete' ? 'ink' : 'accent'}>{t(`org:roles.${o.role}`)}</Badge></div>
              </div>
              <Link to={roleLanding(o.id, o.role)} className="font-body font-semibold rounded-pill text-sm px-6 py-2 bg-brown text-white hover:bg-brown/90 transition-all duration-200">
                {t('org:picker.open')}
              </Link>
            </Card>
          ))}
          {showCreate ? <CreateOrgCard onCancel={list.length > 0 ? () => setCreating(false) : undefined} /> : null}
        </div>
      </div>
    </main>
  )
}

function CreateOrgCard({ onCancel }: { onCancel?: () => void }) {
  const { t } = useTranslation(['org', 'common'])
  const navigate = useNavigate()
  const create = useCreateOrganization()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      const { org, role } = await create.mutateAsync(name.trim())
      navigate(roleLanding(org.id, role))
    } catch {
      setError(t('org:errors.generic'))
    }
  }

  return (
    <Card className="animate-fade-up-100">
      <h2 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em]">{t('org:picker.create.title')}</h2>
      {!onCancel ? <p className="mt-2 text-sm font-medium text-text-body leading-[1.62]">{t('org:picker.create.text')}</p> : null}
      <form onSubmit={onSubmit} className="mt-5 space-y-4" noValidate>
        <Field label={t('org:picker.create.name')} htmlFor="orgName" error={error}>
          <Input id="orgName" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} invalid={!!error} />
        </Field>
        <div className="flex justify-end gap-3">
          {onCancel ? <Button type="button" variant="outline" onClick={onCancel}>{t('common:actions.cancel')}</Button> : null}
          <Button type="submit" variant="accent" loading={create.isPending} disabled={name.trim().length === 0}>{t('org:picker.create.submit')}</Button>
        </div>
      </form>
    </Card>
  )
}
