import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { ApiError } from '@/lib/api-client'
import { useAuth } from '@/lib/auth'
import { useActiveOrg } from '@/lib/org-context'
import { useChangeMemberRole, useMembers, useRemoveMember, type Member } from '@/hooks/useMembers'
import type { MemberRole } from '@/hooks/useOrganizations'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'

const ROLES: MemberRole[] = ['owner', 'coach', 'athlete']

/** Members list (owner/coach). Owner: change roles + remove; anyone: leave. Invite button lands in slice 2. */
export function MembersPage() {
  const { t } = useTranslation(['org', 'common'])
  const { orgId, role: myRole } = useActiveOrg()
  const { user } = useAuth()
  const members = useMembers(orgId, myRole === 'owner' || myRole === 'coach')
  const list = members.data ?? []

  return (
    <>
      <PageHeader title={t('org:members.title')} />
      {members.isLoading ? <p className="text-[13px] font-medium text-text-muted">{t('common:loading')}</p> : null}
      {members.isError ? <p className="text-[13px] font-medium text-accent-dark">{t('common:error.generic')}</p> : null}
      {!members.isLoading && list.length === 0 ? <EmptyState text={t('org:members.empty')} /> : null}
      {list.length > 0 ? (
        <ul className="bg-white border-y border-[rgba(26,15,9,.13)]">
          {list.map((m) => (
            <MemberRow key={m.user_id} member={m} isSelf={m.user_id === user?.id} canManage={myRole === 'owner'} orgId={orgId} />
          ))}
        </ul>
      ) : null}
    </>
  )
}

function MemberRow({ member, isSelf, canManage, orgId }: { member: Member; isSelf: boolean; canManage: boolean; orgId: string }) {
  const { t } = useTranslation(['org', 'common'])
  const navigate = useNavigate()
  const changeRole = useChangeMemberRole(orgId)
  const remove = useRemoveMember(orgId)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function errorText(err: unknown) {
    return err instanceof ApiError && err.code === 'last_owner' ? t('org:errors.lastOwner') : t('org:errors.generic')
  }

  async function onRole(role: MemberRole) {
    setError(null)
    try { await changeRole.mutateAsync({ userId: member.user_id, role }) } catch (err) { setError(errorText(err)) }
  }

  async function onRemove() {
    setError(null)
    try {
      await remove.mutateAsync(member.user_id)
      if (isSelf) navigate('/', { replace: true })
    } catch (err) {
      setError(errorText(err))
      setConfirming(false)
    }
  }

  return (
    <li className="flex flex-col gap-3 border-b border-[rgba(26,15,9,.13)] px-4 py-3 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <div className="text-sm font-semibold text-brown">
          {member.display_name}{isSelf ? <span className="ml-2 text-[13px] font-medium text-text-muted">({t('org:members.you')})</span> : null}
        </div>
        <div className="text-[13px] font-medium text-text-muted">{member.email}</div>
        {error ? <p role="alert" className="mt-1 text-[13px] font-medium text-accent-dark">{error}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canManage ? (
          <div role="group" aria-label={t('org:members.roleLabel')} className="flex rounded-pill border-[1.5px] border-border bg-bg-alt/40 p-[2px]">
            {ROLES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => void onRole(r)}
                disabled={changeRole.isPending}
                aria-pressed={member.role === r}
                className={`rounded-pill px-3 py-1 text-[13px] font-semibold transition-colors duration-150 cursor-pointer ${member.role === r ? 'bg-brown text-white' : 'text-text-body hover:text-brown'}`}
              >
                {t(`org:roles.${r}`)}
              </button>
            ))}
          </div>
        ) : (
          <Badge variant={member.role === 'athlete' ? 'ink' : 'accent'}>{t(`org:roles.${member.role}`)}</Badge>
        )}
        {(canManage || isSelf) ? (
          confirming ? (
            <>
              <span className="text-[13px] font-medium text-text-body">{t('org:members.confirmRemove', { name: member.display_name })}</span>
              <Button variant="accent" onClick={() => void onRemove()} loading={remove.isPending}>{isSelf ? t('org:members.leave') : t('org:members.remove')}</Button>
              <Button variant="outline" onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => setConfirming(true)}>{isSelf ? t('org:members.leave') : t('org:members.remove')}</Button>
          )
        ) : null}
      </div>
    </li>
  )
}
