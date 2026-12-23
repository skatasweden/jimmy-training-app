import { useState } from 'react'
import { ApiError } from '@/lib/api-client'
import { useAssignmentTransition } from '@/hooks/useAssignments'
import { useEndSession, useMySessions, useSession } from '@/hooks/useSessions'

/**
 * Stopping a program (Sluta följa = cancel, Avsluta program = complete) while one of its sessions
 * may be in progress (spec 2026-12-23 §E). The page asks ONE question that covers both; here the
 * session is saved or thrown away first, with the calls every other place uses, then the program is
 * stopped. `session` is null when there is nothing in progress in this program.
 */
export function useStopProgram(orgId: string, assignmentId: string) {
  const open = useMySessions(orgId, { status: 'in_progress', limit: '1' })
  const session = open.data?.[0]?.assignment_id === assignmentId ? open.data[0] : null
  const detail = useSession(orgId, session?.id)
  const end = useEndSession(orgId)
  const transition = useAssignmentTransition(orgId)
  const [pending, setPending] = useState(false)

  async function stop(how: 'cancel' | 'complete', endSession?: 'finish' | 'discard') {
    setPending(true)
    try {
      if (session && endSession) await end.mutateAsync({ sessionId: session.id, how: endSession })
      await transition.mutateAsync({ assignmentId, transition: how })
    } catch (err) {
      // Saving the last session finishes the program by itself: there is nothing left to stop.
      if (!(endSession === 'finish' && err instanceof ApiError && err.code === 'invalid_transition')) throw err
    } finally {
      setPending(false)
    }
  }

  return { session, hasMedia: (detail.data?.media?.length ?? 0) > 0, ready: !open.isLoading, pending, stop }
}
