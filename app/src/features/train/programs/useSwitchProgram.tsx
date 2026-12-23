import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Sheet } from '@/components/ui/Sheet'
import { PRIMARY, QUIET } from '@/components/soft/soft'
import { useMyAssignments } from '@/hooks/useAssignments'
import { useContentName } from '@/hooks/useContentName'

/**
 * One program at a time (spec 2026-12-23 §E): the ONE question before another program takes the
 * place of the one you follow — used by every Följ, Återuppta and Börja om. `begin` goes straight
 * on when nothing else is active. The pause itself is the server's, in the same step as the follow.
 */
export function useSwitchProgram(orgId: string | null | undefined) {
  const { t } = useTranslation(['assignments', 'common'])
  const names = useContentName()
  const mine = useMyAssignments(orgId ?? undefined)
  const [asking, setAsking] = useState<{ name: string; go: () => void } | null>(null)
  const close = useCallback(() => setAsking(null), [])

  /** `programId` = the program of YOUR space about to become active (null when it is not copied there yet). */
  function begin(programId: string | null, go: () => void) {
    const active = (mine.data ?? []).find((a) => a.status === 'active' && a.program_id !== programId)
    if (active) setAsking({ name: active.program ? names.program(active.program) : '', go })
    else go()
  }

  const sheet = asking ? (
    <Sheet label={t('assignments:switch.title')} closeLabel={t('common:actions.close')} onClose={close}>
      <div className="py-5" data-testid="switch-program">
        <p className="text-[1rem] leading-[1.55] text-ink">{t('assignments:switch.question', { name: asking.name })}</p>
        <div className="mt-5 space-y-3">
          <button type="button" onClick={() => { close(); asking.go() }} className={PRIMARY}>{t('assignments:switch.yes')}</button>
          <button type="button" onClick={close} className={`${QUIET} w-full`}>{t('common:actions.cancel')}</button>
        </div>
      </div>
    </Sheet>
  ) : null

  return { begin, sheet }
}
