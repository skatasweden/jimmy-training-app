import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePrograms, type ProgramSummary } from '@/hooks/usePrograms'
import { Badge } from '@/components/ui/Badge'
import { Input } from '@/components/ui/Input'

/**
 * Inline program picker for the assign form (the WorkoutPicker recipe over the org's programs):
 * a search field and a short hairline list — tap a name to choose it. Programs already followed
 * by the athlete are shown but disabled ("Följer") — the server would answer 409 anyway.
 */
export function ProgramPicker({ orgId, selectedId, disabledIds, onPick }: { orgId: string; selectedId: string | null; disabledIds: Set<string>; onPick: (p: ProgramSummary) => void }) {
  const { t } = useTranslation(['assignments', 'programs', 'common'])
  const [q, setQ] = useState('')
  const lib = usePrograms(orgId)
  const items = useMemo(() => {
    const all = lib.data ?? []
    const needle = q.trim().toLowerCase()
    return (needle ? all.filter((p) => p.name.toLowerCase().includes(needle)) : all).slice(0, 12)
  }, [lib.data, q])

  return (
    <div className="space-y-3" data-testid="program-picker">
      <label className="block max-w-[420px]">
        <span className="sr-only">{t('assignments:assign.search')}</span>
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('assignments:assign.search')} autoComplete="off" />
      </label>
      {lib.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
      {lib.data && lib.data.length === 0 ? <p className="text-[0.85rem] text-muted">{t('assignments:assign.programsEmpty')}</p> : null}
      {lib.data && lib.data.length > 0 && items.length === 0 ? <p className="text-[0.85rem] text-muted">{t('assignments:assign.noMatch')}</p> : null}
      {items.length > 0 ? (
        <ul className="border-t border-line list-none p-0 m-0 max-h-[320px] overflow-y-auto" role="listbox" aria-label={t('assignments:assign.pick')}>
          {items.map((p) => {
            const taken = disabledIds.has(p.id)
            const selected = p.id === selectedId
            return (
              <li key={p.id} className="border-b border-line" role="option" aria-selected={selected}>
                <button
                  type="button"
                  disabled={taken}
                  onClick={() => onPick(p)}
                  className={`w-full min-h-[44px] py-2 flex items-center justify-between gap-4 text-left cursor-pointer transition-colors duration-[250ms] [touch-action:manipulation] disabled:cursor-not-allowed disabled:opacity-60 ${selected ? 'text-accent' : 'text-ink hover:text-accent'}`}
                >
                  <span className="text-[0.95rem]">{selected ? '✓ ' : ''}{p.name}</span>
                  <span className="flex items-center gap-2 shrink-0">
                    {taken ? <Badge variant="faint">{t('assignments:actions.following')}</Badge> : null}
                    {p.is_template ? <Badge variant="faint">{t('programs:list.template')}</Badge> : null}
                    <span className="font-mono text-[0.75rem] tracking-[0.02em] text-faint">
                      {t(`programs:mode.${p.schedule_mode}`)} · {t('programs:list.days', { count: p.day_count })}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
