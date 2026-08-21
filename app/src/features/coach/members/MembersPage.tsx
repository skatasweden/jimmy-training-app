import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { ApiError } from '@/lib/api-client'
import { useAuth } from '@/lib/auth'
import { useActiveOrg } from '@/lib/org-context'
import { apiErrorText } from '@/lib/api-errors'
import { useChangeMemberRole, useMembers, useRemoveMember, type Member } from '@/hooks/useMembers'
import type { MemberRole } from '@/hooks/useOrganizations'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { Row, Rows } from '@/components/ui/Rows'
import { Segmented } from '@/components/ui/Segmented'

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
      {members.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
      {members.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(members.error)}</p> : null}
      {!members.isLoading && list.length === 0 ? <EmptyState text={t('org:members.empty')} /> : null}
      {list.length > 0 ? (
        <Rows className="animate-fade-up">
          {list.map((m) => (
            <MemberRow key={m.user_id} member={m} isSelf={m.user_id === user?.id} canManage={myRole === 'owner'} orgId={orgId} />
          ))}
        </Rows>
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
    <Row>
      <div className="min-w-0 flex flex-col gap-1">
        <div className="font-display text-[1.2rem] leading-[1.15] text-ink">
          {member.display_name}{isSelf ? <span className="ml-2 font-body text-[0.85rem] text-faint">({t('org:members.you')})</span> : null}
        </div>
        <div className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">{member.email}</div>
        {error ? <p role="alert" className="mt-1 text-[0.85rem] text-danger">{error}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canManage ? (
          <Segmented
            options={ROLES}
            value={member.role}
            onChange={(r) => void onRole(r)}
            disabled={changeRole.isPending}
            label={t('org:members.roleLabel')}
            render={(r) => t(`org:roles.${r}`)}
          />
        ) : (
          <Badge variant={member.role === 'athlete' ? 'ink' : 'accent'}>{t(`org:roles.${member.role}`)}</Badge>
        )}
        {(canManage || isSelf) ? (
          confirming ? (
            <>
              <span className="text-[0.85rem] text-muted">{t('org:members.confirmRemove', { name: member.display_name })}</span>
              <Button variant="danger" onClick={() => void onRemove()} loading={remove.isPending}>{isSelf ? t('org:members.leave') : t('org:members.remove')}</Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</Button>
            </>
          ) : (
            <Button variant="ghost" onClick={() => setConfirming(true)}>{isSelf ? t('org:members.leave') : t('org:members.remove')}</Button>
          )
        ) : null}
      </div>
    </Row>
  )
}
