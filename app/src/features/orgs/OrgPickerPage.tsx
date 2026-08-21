import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { roleLanding, useAuth } from '@/lib/auth'
import { apiErrorText } from '@/lib/api-errors'
import { useCreateOrganization, useJoinOrganization, useOpenOrganizations, useOrganizations, type OpenOrgSummary } from '@/hooks/useOrganizations'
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
 * `/` for a signed-in user. Spec D9: an explicit choice ALWAYS — never auto-jump. Landing per
 * role (D8). Slice 2: below your own orgs, the OPEN orgs you are not in, each with "Följ" — an
 * athlete signing up for Finsk Sisu sees "Följ" first and is never pushed to create an org. The
 * inline create form only appears when there is nothing else to choose (0 orgs, 0 open orgs).
 */
export function OrgPickerPage() {
  const { t } = useTranslation(['org', 'common'])
  const { signOut } = useAuth()
  const orgs = useOrganizations()
  const openOrgs = useOpenOrganizations()
  const [creating, setCreating] = useState(false)
  const list = orgs.data ?? []
  const open = openOrgs.data ?? []
  const loading = orgs.isLoading || openOrgs.isLoading
  const hasChoices = list.length > 0 || open.length > 0
  const showCreate = !loading && (!hasChoices || creating)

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
          actions={hasChoices && !creating ? <Button variant="ghost" onClick={() => setCreating(true)}>{t('org:picker.newOrg')}</Button> : null}
        />

        {loading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
        {orgs.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(orgs.error)}</p> : null}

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
        {open.length > 0 ? <OpenOrgsSection orgs={open} className={list.length > 0 ? 'mt-10' : ''} /> : null}
        {showCreate ? <div className={hasChoices ? 'mt-8' : ''}><CreateOrgCard onCancel={hasChoices ? () => setCreating(false) : undefined} /></div> : null}
      </Wrap>
      </main>
    </div>
  )
}

/** Open orgs the user may self-join. The server enforces join_mode; this only offers the button. */
function OpenOrgsSection({ orgs, className = '' }: { orgs: OpenOrgSummary[]; className?: string }) {
  const { t } = useTranslation(['org', 'common'])
  const navigate = useNavigate()
  const join = useJoinOrganization()
  const [error, setError] = useState<string | null>(null)

  async function follow(orgId: string) {
    setError(null)
    try {
      const r = await join.mutateAsync(orgId)
      navigate(roleLanding(r.org_id, r.role))
    } catch {
      setError(t('org:errors.generic'))
    }
  }

  return (
    <section className={`animate-fade-up-100 ${className}`} aria-labelledby="open-orgs-title">
      <h2 id="open-orgs-title" className="text-[clamp(1.35rem,1.15rem+0.8vw,1.75rem)] leading-[1.1]">{t('org:picker.openOrgs.title')}</h2>
      <p className="mt-2 mb-5 text-[0.95rem] text-muted leading-[1.65]">{t('org:picker.openOrgs.text')}</p>
      {error ? <p className="mb-3 text-[0.85rem] text-danger">{error}</p> : null}
      <Rows>
        {orgs.map((o) => (
          <Row key={o.id}>
            <h3 className="text-[clamp(1.25rem,1.05rem+0.9vw,1.75rem)] leading-[1.15]">{o.name}</h3>
            <Button variant="primary" onClick={() => void follow(o.id)} loading={join.isPending && join.variables === o.id} disabled={join.isPending}>
              {t('org:picker.openOrgs.follow')}
            </Button>
          </Row>
        ))}
      </Rows>
    </section>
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
