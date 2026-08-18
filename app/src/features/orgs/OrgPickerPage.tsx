import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { roleLanding, useAuth } from '@/lib/auth'
import { useCreateOrganization, useOrganizations } from '@/hooks/useOrganizations'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Row, Rows } from '@/components/ui/Rows'
import { buttonClass } from '@/components/ui/Button'
import { AppHeader, Wrap } from '@/components/ui/AppHeader'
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
    <div className="min-h-[100dvh]">
      <AppHeader
        aside={
          <>
            <Link to="/konto" className="nav-link text-ink">{t('common:nav.account')}</Link>
            <button type="button" onClick={() => void signOut()} className="nav-link text-ink cursor-pointer">{t('common:actions.logout')}</button>
          </>
        }
      />
      <main className="py-10 md:py-14">
      <Wrap className="max-w-[calc(760px+2*clamp(1.25rem,5vw,3.5rem))]">

        <PageHeader
          title={t('org:picker.title')}
          actions={list.length > 0 && !creating ? <Button variant="ghost" onClick={() => setCreating(true)}>{t('org:picker.newOrg')}</Button> : null}
        />

        {orgs.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
        {orgs.isError ? <p className="text-[0.85rem] text-danger">{t('common:error.generic')}</p> : null}

        {list.length > 0 ? (
          <Rows className="animate-fade-up">
            {list.map((o) => (
              <Row key={o.id}>
                <div className="flex flex-col gap-2">
                  <h2 className="text-[clamp(1.25rem,1.05rem+0.9vw,1.75rem)] leading-[1.15]">{o.name}</h2>
                  <div><Badge variant={o.role === 'athlete' ? 'ink' : 'accent'}>{t(`org:roles.${o.role}`)}</Badge></div>
                </div>
                <Link to={roleLanding(o.id, o.role)} className={buttonClass({ variant: 'primary' })}>
                  {t('org:picker.open')}<span aria-hidden="true">→</span>
                </Link>
              </Row>
            ))}
          </Rows>
        ) : null}
        {showCreate ? <div className={list.length > 0 ? 'mt-8' : ''}><CreateOrgCard onCancel={list.length > 0 ? () => setCreating(false) : undefined} /></div> : null}
      </Wrap>
      </main>
    </div>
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
      <h2 className="text-[clamp(1.35rem,1.15rem+0.8vw,1.75rem)] leading-[1.1]">{t('org:picker.create.title')}</h2>
      {!onCancel ? <p className="mt-2 text-[0.95rem] text-muted leading-[1.65]">{t('org:picker.create.text')}</p> : null}
      <form onSubmit={onSubmit} className="mt-5 space-y-4" noValidate>
        <Field label={t('org:picker.create.name')} htmlFor="orgName" error={error}>
          <Input id="orgName" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} invalid={!!error} />
        </Field>
        <div className="flex justify-end gap-3">
          {onCancel ? <Button type="button" variant="ghost" onClick={onCancel}>{t('common:actions.cancel')}</Button> : null}
          <Button type="submit" variant="primary" loading={create.isPending} disabled={name.trim().length === 0}>{t('org:picker.create.submit')}</Button>
        </div>
      </form>
    </Card>
  )
}
