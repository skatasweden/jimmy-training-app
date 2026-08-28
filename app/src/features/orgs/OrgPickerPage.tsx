import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { roleLanding } from '@/lib/auth'
import { apiErrorText } from '@/lib/api-errors'
import { useCreateOrganization, useJoinOrganization, useOpenOrganizations, useOrganizations, type OpenOrgSummary } from '@/hooks/useOrganizations'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Row, Rows } from '@/components/ui/Rows'
import { buttonClass } from '@/components/ui/Button'
import { AppShell } from '@/components/shell/AppShell'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'

/**
 * `/` for a signed-in user. A user with exactly ONE org (post-backfill: their personal space)
 * auto-forwards to its role landing (spec 2026-08-28 §1.3 — "signup lands directly in the
 * personal space"); an EXPLICIT visit (the sidebar's Organisationer link sends
 * `state.picker = true`) and every multi-org user get the picker — the URL still owns the
 * tenant, nothing is inferred from "last used". Below your own orgs: the OPEN orgs you are not
 * in, each with "Följ" (slice 2).
 */
export function OrgPickerPage() {
  const { t } = useTranslation(['org', 'common'])
  const orgs = useOrganizations()
  const openOrgs = useOpenOrganizations()
  const location = useLocation()
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const list = [...(orgs.data ?? [])].sort((a, b) => Number(b.is_personal) - Number(a.is_personal) || a.name.localeCompare(b.name, 'sv'))
  const open = openOrgs.data ?? []
  const loading = orgs.isLoading || openOrgs.isLoading

  const explicitPicker = Boolean((location.state as { picker?: boolean } | null)?.picker)
  const soleOrg = !orgs.isLoading && list.length === 1 ? list[0]! : null
  useEffect(() => {
    if (!explicitPicker && soleOrg) navigate(roleLanding(soleOrg.id, soleOrg.role), { replace: true })
  }, [explicitPicker, soleOrg, navigate])

  return (
    <AppShell column="wide">
      <div className="max-w-[760px]">

        <PageHeader
          title={t('org:picker.title')}
          actions={!loading && !creating ? <Button variant="ghost" onClick={() => setCreating(true)}>{t('org:picker.newOrg')}</Button> : null}
        />

        {loading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
        {orgs.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(orgs.error)}</p> : null}

        {list.length > 0 ? (
          <Rows className="animate-fade-up">
            {list.map((o) => (
              <Row key={o.id}>
                <div className="flex flex-col gap-2">
                  <h2 className="text-[clamp(1.25rem,1.05rem+0.9vw,1.75rem)] leading-[1.15]">{o.is_personal ? t('org:personal.name') : o.name}</h2>
                  <div><Badge variant={o.role === 'athlete' ? 'ink' : 'accent'}>{t(`org:roles.${o.role}`)}</Badge></div>
                </div>
                <Link to={roleLanding(o.id, o.role)} className={buttonClass({ variant: 'primary' })}>
                  {t('org:picker.open')}<span aria-hidden="true">→</span>
                </Link>
              </Row>
            ))}
          </Rows>
        ) : null}
        {open.length > 0 ? <OpenOrgsSection orgs={open} className={list.length > 0 ? 'mt-10' : 'mt-7'} /> : null}
        {creating ? <div className="mt-8"><CreateOrgCard onCancel={() => setCreating(false)} /></div> : null}
      </div>
    </AppShell>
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

function CreateOrgCard({ onCancel }: { onCancel: () => void }) {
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
      <form onSubmit={onSubmit} className="mt-5 space-y-4" noValidate>
        <Field label={t('org:picker.create.name')} htmlFor="orgName" error={error}>
          <Input id="orgName" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} invalid={!!error} />
        </Field>
        <div className="flex justify-end gap-3">
          <Button type="button" variant="ghost" onClick={onCancel}>{t('common:actions.cancel')}</Button>
          <Button type="submit" variant="primary" loading={create.isPending} disabled={name.trim().length === 0}>{t('org:picker.create.submit')}</Button>
        </div>
      </form>
    </Card>
  )
}
