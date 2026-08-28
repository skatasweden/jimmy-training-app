import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useProfile } from '@/hooks/useProfile'
import { usePrograms } from '@/hooks/usePrograms'
import { useAssignments } from '@/hooks/useAssignments'
import { useJoinOrganization, useOpenOrganizations } from '@/hooks/useOrganizations'
import { Button, buttonClass } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { PageHeader } from '@/components/ui/PageHeader'

function readDismissed(orgId: string): boolean {
  try { return localStorage.getItem(`welcome:${orgId}`) === '1' } catch { return false }
}

/**
 * Coach Hem. In a personal space with no programs and no assignments it opens with the welcome
 * card (spec 2026-08-28 §1.3): the paths into the product — follow an open org, build your first
 * program (the Utforska path arrives with `/utforska`). Dismissible per browser (localStorage),
 * same try/catch stance as `lib/nav-org.ts`.
 */
export function CoachHomePage() {
  const { t } = useTranslation('org')
  const { orgId, org } = useActiveOrg()
  const profile = useProfile()
  const programs = usePrograms(orgId)
  const assignments = useAssignments(orgId)
  const openOrgs = useOpenOrganizations()
  const join = useJoinOrganization()
  const navigate = useNavigate()
  const [dismissed, setDismissed] = useState(() => readDismissed(orgId))
  const [joinError, setJoinError] = useState<string | null>(null)

  const empty = (programs.data?.length ?? 0) === 0 && (assignments.data?.length ?? 0) === 0
  const showWelcome = org.is_personal && !dismissed && !programs.isLoading && !assignments.isLoading && empty

  function dismiss() {
    try { localStorage.setItem(`welcome:${orgId}`, '1') } catch { /* private mode — the card simply returns next visit */ }
    setDismissed(true)
  }

  async function follow(id: string) {
    setJoinError(null)
    try {
      const r = await join.mutateAsync(id)
      navigate(`/o/${r.org_id}/train`)
    } catch {
      setJoinError(t('errors.generic'))
    }
  }

  const title = profile.data ? t('coachHome.greeting', { name: profile.data.display_name }) : org.name
  return (
    <>
      <PageHeader title={title} />
      {showWelcome ? (
        <Card className="max-w-[560px] animate-fade-up-100">
          <div className="flex items-start justify-between gap-4">
            <h2 className="text-[clamp(1.35rem,1.15rem+0.8vw,1.75rem)] leading-[1.1]">{t('welcomeCard.title')}</h2>
            <Button variant="ghost" onClick={dismiss}>{t('welcomeCard.dismiss')}</Button>
          </div>
          <p className="mt-2 text-[0.95rem] text-muted leading-[1.65]">{t('welcomeCard.lead')}</p>
          <div className="mt-6 space-y-5">
            <div>
              <p className="eyebrow eyebrow--faint mb-2 block">{t('welcomeCard.exploreTitle')}</p>
              <Link to="/utforska" className={buttonClass({ variant: 'ghost' })}>{t('welcomeCard.exploreAction')}</Link>
            </div>
            {(openOrgs.data ?? []).length > 0 ? (
              <div>
                <p className="eyebrow eyebrow--faint mb-2 block">{t('welcomeCard.followTitle')}</p>
                <ul className="divide-y divide-line-soft border-y border-line-soft">
                  {(openOrgs.data ?? []).map((o) => (
                    <li key={o.id} className="flex min-h-[44px] items-center justify-between gap-3 py-2">
                      <span className="text-[0.95rem]">{o.name}</span>
                      <Button variant="ghost" onClick={() => void follow(o.id)} loading={join.isPending}>{t('picker.openOrgs.follow')}</Button>
                    </li>
                  ))}
                </ul>
                {joinError ? <p className="mt-2 text-[0.85rem] text-danger" role="alert">{joinError}</p> : null}
              </div>
            ) : null}
            <div>
              <p className="eyebrow eyebrow--faint mb-2 block">{t('welcomeCard.buildTitle')}</p>
              <Link to={`/o/${orgId}/coach/programs/new`} className={buttonClass({ variant: 'ghost' })}>{t('welcomeCard.buildAction')}</Link>
            </div>
          </div>
        </Card>
      ) : (
        <Card className="max-w-[560px] animate-fade-up-100">
          <p className="text-[0.95rem] text-muted leading-[1.65]">{t('coachHome.comingNext')}</p>
        </Card>
      )}
    </>
  )
}
