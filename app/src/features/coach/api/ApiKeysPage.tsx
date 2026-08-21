import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { useActiveOrg } from '@/lib/org-context'
import { copyToClipboard } from '@/lib/clipboard'
import { apiErrorText } from '@/lib/api-errors'
import { SCOPE_RESOURCES, useApiKeys, useApiPrompt, useMintApiKey, useRevokeApiKey, type ApiKeyRecord, type MintedKey, type ScopeResource } from '@/hooks/useApiKeys'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { Row, Rows } from '@/components/ui/Rows'
import { Segmented } from '@/components/ui/Segmented'

const PRESETS = ['full', 'read', 'custom'] as const
type Preset = (typeof PRESETS)[number]
const EXPIRIES = ['never', 'd30', 'd90', 'y1'] as const
type Expiry = (typeof EXPIRIES)[number]
const EXPIRY_DAYS: Record<Expiry, number | null> = { never: null, d30: 30, d90: 90, y1: 365 }

function expiresAtFor(e: Expiry): string | null {
  const days = EXPIRY_DAYS[e]
  if (days === null) return null
  return new Date(Date.now() + days * 24 * 3600 * 1000).toISOString()
}

function scopesFor(preset: Preset, custom: Record<ScopeResource, { read: boolean; write: boolean }>): string[] {
  if (preset === 'full') return ['read', 'write']
  if (preset === 'read') return ['read']
  const out: string[] = []
  for (const r of SCOPE_RESOURCES) {
    if (custom[r].read) out.push(`${r}:read`)
    if (custom[r].write) out.push(`${r}:write`)
  }
  return out
}

function emptyCustom(): Record<ScopeResource, { read: boolean; write: boolean }> {
  return Object.fromEntries(SCOPE_RESOURCES.map((r) => [r, { read: false, write: false }])) as Record<ScopeResource, { read: boolean; write: boolean }>
}

function fmtDate(iso: string | null, locale: string): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })
}

/**
 * `/o/:orgId/coach/api` — "one key + one prompt" (slice 8, docs/EXTERNAL-API.md §3.5): mint a key
 * (label, scope preset or custom, optional expiry) → see the raw key ONCE → the org's keys with
 * revoke → the generated prompt to paste into any AI. Every write is the server's
 * (/api/api-keys); the page only disables what the role cannot do.
 */
export function ApiKeysPage() {
  const { t, i18n } = useTranslation(['api', 'common'])
  const { orgId, role } = useActiveOrg()
  const { user } = useAuth()
  const keys = useApiKeys(orgId)
  const mint = useMintApiKey(orgId)
  const [minted, setMinted] = useState<MintedKey | null>(null)
  const list = keys.data ?? []
  const canWrite = role === 'owner' || role === 'coach'

  return (
    <>
      <PageHeader title={t('api:title')} />
      <p className="mb-6 max-w-[640px] text-[0.95rem] leading-[1.6] text-muted">{t('api:intro')}</p>

      {minted ? (
        <MintedPanel minted={minted} onDone={() => setMinted(null)} />
      ) : (
        <MintForm canWrite={canWrite} loading={mint.isPending} onMint={async (input) => setMinted(await mint.mutateAsync(input))} />
      )}

      <section className="mt-10">
        <h2 className="mb-3 font-display text-[1.35rem] leading-[1.15] text-ink">{t('api:list.title')}</h2>
        {keys.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
        {keys.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(keys.error)}</p> : null}
        {!keys.isLoading && list.length === 0 ? <EmptyState text={t('api:list.empty')} /> : null}
        {list.length > 0 ? (
          <Rows className="animate-fade-up">
            {list.map((k) => (
              <KeyRow key={k.id} record={k} orgId={orgId} locale={i18n.language} canRevokeAny={canWrite} isOwn={k.user_id === user?.id} />
            ))}
          </Rows>
        ) : null}
      </section>

      <PromptCard orgId={orgId} />
    </>
  )
}

function MintForm({ canWrite, loading, onMint }: { canWrite: boolean; loading: boolean; onMint: (input: { label: string; scopes: string[]; expires_at: string | null }) => Promise<void> }) {
  const { t } = useTranslation(['api', 'common'])
  const [label, setLabel] = useState('')
  const [preset, setPreset] = useState<Preset>(canWrite ? 'full' : 'read')
  const [custom, setCustom] = useState(emptyCustom)
  const [expiry, setExpiry] = useState<Expiry>('never')
  const [error, setError] = useState<string | null>(null)
  const scopes = scopesFor(preset, custom)
  const presets = canWrite ? PRESETS : (['read', 'custom'] as const)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (label.trim().length === 0) return setError(t('api:mint.errors.label'))
    if (scopes.length === 0) return setError(t('api:mint.errors.scopes'))
    try {
      await onMint({ label: label.trim(), scopes, expires_at: expiresAtFor(expiry) })
      setLabel('')
      setCustom(emptyCustom())
    } catch {
      setError(t('api:mint.errors.generic'))
    }
  }

  return (
    <Card className="max-w-[640px]">
      <form onSubmit={onSubmit} className="space-y-5" noValidate>
        <h2 className="font-display text-[1.35rem] leading-[1.15] text-ink">{t('api:mint.title')}</h2>
        <Field label={t('api:mint.label')} htmlFor="keyLabel" hint={t('api:mint.labelHint')}>
          <Input id="keyLabel" required maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('api:mint.labelPlaceholder')} />
        </Field>

        <div className="space-y-2">
          <p className="text-[0.85rem] font-medium">{t('api:mint.scopes')}</p>
          <Segmented options={presets} value={preset} onChange={setPreset} label={t('api:mint.scopes')} render={(p) => t(`api:mint.presets.${p}`)} />
          <p className="text-[0.85rem] leading-[1.6] text-muted">{t(`api:mint.presetHints.${preset}`)}</p>
          {preset === 'custom' ? (
            <table className="mt-2 w-full text-[0.9rem]">
              <thead>
                <tr className="text-left text-[0.75rem] uppercase tracking-[0.08em] text-faint">
                  <th className="py-1 font-medium">{t('api:mint.resource')}</th>
                  <th className="py-1 font-medium">{t('api:mint.read')}</th>
                  {canWrite ? <th className="py-1 font-medium">{t('api:mint.write')}</th> : null}
                </tr>
              </thead>
              <tbody>
                {SCOPE_RESOURCES.map((r) => (
                  <tr key={r} className="border-t border-line">
                    <td className="py-2">{t(`api:resources.${r}`)}</td>
                    <td className="py-2">
                      <input type="checkbox" className="h-4 w-4 accent-accent" aria-label={`${t(`api:resources.${r}`)} ${t('api:mint.read')}`} checked={custom[r].read} onChange={(e) => setCustom({ ...custom, [r]: { ...custom[r], read: e.target.checked } })} />
                    </td>
                    {canWrite ? (
                      <td className="py-2">
                        <input type="checkbox" className="h-4 w-4 accent-accent" aria-label={`${t(`api:resources.${r}`)} ${t('api:mint.write')}`} checked={custom[r].write} onChange={(e) => setCustom({ ...custom, [r]: { ...custom[r], write: e.target.checked } })} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>

        <div className="space-y-2">
          <p className="text-[0.85rem] font-medium">{t('api:mint.expiry')}</p>
          <Segmented options={EXPIRIES} value={expiry} onChange={setExpiry} label={t('api:mint.expiry')} render={(e) => t(`api:mint.expiries.${e}`)} />
        </div>

        {error ? <p role="alert" className="text-[0.85rem] text-danger">{error}</p> : null}
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={loading}>{t('api:mint.submit')}</Button>
        </div>
      </form>
    </Card>
  )
}

function MintedPanel({ minted, onDone }: { minted: MintedKey; onDone: () => void }) {
  const { t } = useTranslation(['api', 'common'])
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <Card className="max-w-[640px] border-accent">
      <div className="space-y-4">
        <h2 className="font-display text-[1.35rem] leading-[1.15] text-ink">{t('api:minted.title', { label: minted.record.label })}</h2>
        <p className="text-[0.9rem] leading-[1.6] text-muted">{t('api:minted.warning')}</p>
        <pre data-testid="minted-key" className="overflow-x-auto rounded border border-line bg-paper-2 p-3 font-mono text-[0.85rem] leading-[1.5] text-ink">{minted.key}</pre>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" onClick={() => void copyToClipboard(minted.key).then(setCopied)}>{t('api:actions.copyKey')}</Button>
          <Button variant="ghost" onClick={onDone}>{t('api:actions.done')}</Button>
          {copied === true ? <span className="text-[0.85rem] text-accent">{t('api:actions.copied')}</span> : null}
          {copied === false ? <span className="text-[0.85rem] text-danger">{t('api:actions.copyFailed')}</span> : null}
        </div>
      </div>
    </Card>
  )
}

function KeyRow({ record, orgId, locale, canRevokeAny, isOwn }: { record: ApiKeyRecord; orgId: string; locale: string; canRevokeAny: boolean; isOwn: boolean }) {
  const { t } = useTranslation(['api', 'common'])
  const revoke = useRevokeApiKey(orgId)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const revoked = !!record.revoked_at
  const expired = !!record.expires_at && Date.parse(record.expires_at) <= Date.now()

  async function onRevoke() {
    setError(null)
    try {
      await revoke.mutateAsync(record.id)
      setConfirming(false)
    } catch {
      setError(t('api:errors.generic'))
      setConfirming(false)
    }
  }

  return (
    <Row>
      <div className="min-w-0 flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2 font-display text-[1.2rem] leading-[1.15] text-ink">
          <span>{record.label}</span>
          {revoked ? <Badge variant="faint">{t('api:list.revoked')}</Badge> : expired ? <Badge variant="faint">{t('api:list.expired')}</Badge> : null}
        </div>
        <div className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">{record.token_prefix}…</div>
        <div className="flex flex-wrap gap-1">
          {record.scopes.map((s) => <Badge key={s} variant={s.endsWith('write') || s === 'write' ? 'accent' : 'ink'}>{scopeLabel(s, t)}</Badge>)}
        </div>
        <div className="text-[0.8rem] text-muted">
          {t('api:list.meta', { name: record.created_by_name ?? '—', created: fmtDate(record.created_at, locale), used: record.last_used_at ? fmtDate(record.last_used_at, locale) : t('api:list.neverUsed') })}
          {record.expires_at ? ` · ${t('api:list.expires', { date: fmtDate(record.expires_at, locale) })}` : ''}
        </div>
        {error ? <p role="alert" className="mt-1 text-[0.85rem] text-danger">{error}</p> : null}
      </div>
      {!revoked && (canRevokeAny || isOwn) ? (
        <div className="flex flex-wrap items-center gap-2">
          {confirming ? (
            <>
              <span className="text-[0.85rem] text-muted">{t('api:list.confirmRevoke', { label: record.label })}</span>
              <Button variant="danger" onClick={() => void onRevoke()} loading={revoke.isPending}>{t('api:actions.revoke')}</Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</Button>
            </>
          ) : (
            <Button variant="ghost" onClick={() => setConfirming(true)}>{t('api:actions.revoke')}</Button>
          )}
        </div>
      ) : null}
    </Row>
  )
}

function scopeLabel(scope: string, t: (k: string) => string): string {
  if (scope === 'read') return t('api:scopes.read')
  if (scope === 'write') return t('api:scopes.write')
  const [resource, action] = scope.split(':')
  return `${t(`api:resources.${resource}`)} · ${t(`api:mint.${action}`)}`
}

function PromptCard({ orgId }: { orgId: string }) {
  const { t } = useTranslation(['api', 'common'])
  const prompt = useApiPrompt(orgId)
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <section className="mt-10">
      <Card className="max-w-[760px]">
        <div className="space-y-3">
          <h2 className="font-display text-[1.35rem] leading-[1.15] text-ink">{t('api:prompt.title')}</h2>
          <p className="text-[0.9rem] leading-[1.6] text-muted">{t('api:prompt.intro')}</p>
          <p className="font-mono text-[0.8rem] text-faint">{t('api:prompt.openapi')} {`${window.location.origin}/api/v1/openapi.json`}</p>
          {prompt.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
          {prompt.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(prompt.error)}</p> : null}
          {prompt.data ? (
            <>
              <pre data-testid="prompt-text" className="max-h-[320px] overflow-auto whitespace-pre-wrap rounded border border-line bg-paper-2 p-3 font-mono text-[0.78rem] leading-[1.5] text-ink">{prompt.data}</pre>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" onClick={() => void copyToClipboard(prompt.data).then(setCopied)}>{t('api:actions.copyPrompt')}</Button>
                {copied === true ? <span className="text-[0.85rem] text-accent">{t('api:actions.copied')}</span> : null}
                {copied === false ? <span className="text-[0.85rem] text-danger">{t('api:actions.copyFailed')}</span> : null}
              </div>
            </>
          ) : null}
        </div>
      </Card>
    </section>
  )
}
