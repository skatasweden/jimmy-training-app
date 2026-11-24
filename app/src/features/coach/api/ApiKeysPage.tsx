import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { copyToClipboard } from '@/lib/clipboard'
import { apiErrorText } from '@/lib/api-errors'
import { FULL_ACCESS, useApiKeys, useApiPrompt, useMintApiKey, useRevokeApiKey, type ApiKeyRecord, type MintedKey } from '@/hooks/useApiKeys'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { Row, Rows } from '@/components/ui/Rows'

function fmtDate(iso: string | null, locale: string): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })
}

/**
 * `/o/:orgId/coach/api` — one key + one prompt (spec 2026-11-22 §4.3). Name a key → see it ONCE →
 * paste it into Claude together with the prompt. A key always has full access to your own space:
 * everything the app can do, the key can do. Below: your keys (revoke), how to add the app to
 * Claude as a connector (MCP — spec 2026-11-23 §4.7), and the prompt.
 */
export function ApiKeysPage() {
  const { t, i18n } = useTranslation(['api', 'common'])
  const { orgId } = useActiveOrg()
  const keys = useApiKeys(orgId)
  const mint = useMintApiKey(orgId)
  const prompt = useApiPrompt(orgId)
  const [minted, setMinted] = useState<MintedKey | null>(null)
  const list = keys.data ?? []

  return (
    <>
      <PageHeader title={t('api:title')} />
      <p className="mb-6 max-w-[640px] text-[0.95rem] leading-[1.6] text-muted">{t('api:intro')}</p>

      {minted ? (
        <MintedPanel minted={minted} prompt={prompt.data ?? null} onDone={() => setMinted(null)} />
      ) : (
        <MintForm loading={mint.isPending} onMint={async (label) => setMinted(await mint.mutateAsync({ label, scopes: [...FULL_ACCESS] }))} />
      )}

      <section className="mt-10">
        <h2 className="mb-3 font-display text-[1.35rem] leading-[1.15] text-ink">{t('api:list.title')}</h2>
        {keys.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
        {keys.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(keys.error)}</p> : null}
        {!keys.isLoading && list.length === 0 ? <EmptyState text={t('api:list.empty')} /> : null}
        {list.length > 0 ? (
          <Rows className="animate-fade-up">
            {list.map((k) => <KeyRow key={k.id} record={k} orgId={orgId} locale={i18n.language} />)}
          </Rows>
        ) : null}
      </section>

      <ConnectorCard apiKey={minted?.key ?? null} />
      <PromptCard orgId={orgId} />
    </>
  )
}

/** The MCP endpoint of this origin; with a key, the secret URL Claude's connector dialog takes (it has no field for a header). */
export function connectorUrl(key?: string | null): string {
  return `${window.location.origin}/api/v1/mcp${key ? `/${key}` : ''}`
}

/**
 * Claude as a connector (MCP): the URL to paste and the three steps. A key can only be read right
 * after it is made, so the whole URL is copyable then; otherwise the card shows where the key goes.
 * The URL holds the key — said plainly, with what to do about it (revoke the key).
 */
function ConnectorCard({ apiKey }: { apiKey: string | null }) {
  const { t } = useTranslation(['api', 'common'])
  const [copied, setCopied] = useState<boolean | null>(null)
  const url = apiKey ? connectorUrl(apiKey) : `${connectorUrl()}/${t('api:connector.keyPlaceholder')}`
  const bearer = apiKey ?? t('api:connector.keyPlaceholder')
  const pre = 'overflow-x-auto rounded border border-line bg-paper-2 p-3 font-mono text-[0.8rem] leading-[1.5] text-ink'
  return (
    <section className="mt-10" aria-labelledby="connector-title">
      <Card className="max-w-[760px]">
        <div className="space-y-4">
          <h2 id="connector-title" className="font-display text-[1.35rem] leading-[1.15] text-ink">{t('api:connector.title')}</h2>
          <p className="text-[0.9rem] leading-[1.6] text-muted">{t('api:connector.intro')}</p>
          <pre data-testid="connector-url" className={pre}>{url}</pre>
          {apiKey ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="ghost" onClick={() => void copyToClipboard(url).then(setCopied)}>{t('api:connector.copy')}</Button>
              {copied === true ? <span className="text-[0.85rem] text-accent">{t('api:actions.copied')}</span> : null}
              {copied === false ? <span className="text-[0.85rem] text-danger">{t('api:actions.copyFailed')}</span> : null}
            </div>
          ) : <p className="text-[0.85rem] text-muted">{t('api:connector.needsKey')}</p>}
          <ol className="m-0 list-none space-y-2 border-t border-line p-0 pt-4" data-testid="connector-steps">
            {(['step1', 'step2', 'step3'] as const).map((k, i) => (
              <li key={k} className="flex gap-3 text-[0.92rem] leading-[1.55] text-ink">
                <span className="w-[1.4em] shrink-0 font-mono text-[0.8rem] leading-[1.75] text-faint tabular-nums">{i + 1}</span>
                <span>{t(`api:connector.${k}`)}</span>
              </li>
            ))}
          </ol>
          <p className="text-[0.85rem] leading-[1.6] text-muted">{t('api:connector.warning')}</p>
          <details className="border-t border-line pt-4">
            <summary className="cursor-pointer text-[0.9rem] font-medium text-ink">{t('api:connector.otherTitle')}</summary>
            <div className="mt-3 space-y-3">
              <p className="text-[0.85rem] leading-[1.6] text-muted">{t('api:connector.otherIntro')}</p>
              <p className="eyebrow eyebrow--faint">Claude Code</p>
              <pre data-testid="connector-claude-code" className={pre}>{`claude mcp add --transport http finsksisu ${connectorUrl()} --header "Authorization: Bearer ${bearer}"`}</pre>
              <p className="eyebrow eyebrow--faint">{t('api:connector.messagesApi')}</p>
              <pre className={pre}>{`"mcp_servers": [{ "type": "url", "url": "${connectorUrl()}", "name": "finsksisu", "authorization_token": "${bearer}" }]`}</pre>
            </div>
          </details>
        </div>
      </Card>
    </section>
  )
}

function MintForm({ loading, onMint }: { loading: boolean; onMint: (label: string) => Promise<void> }) {
  const { t } = useTranslation(['api', 'common'])
  const [label, setLabel] = useState('Claude')
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (label.trim().length === 0) return setError(t('api:mint.errors.label'))
    try {
      await onMint(label.trim())
    } catch {
      setError(t('api:mint.errors.generic'))
    }
  }

  return (
    <Card className="max-w-[640px]">
      <form onSubmit={onSubmit} className="space-y-5" noValidate>
        <h2 className="font-display text-[1.35rem] leading-[1.15] text-ink">{t('api:mint.title')}</h2>
        <Field label={t('api:mint.label')} htmlFor="keyLabel" hint={t('api:mint.labelHint')}>
          <Input id="keyLabel" required maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        {error ? <p role="alert" className="text-[0.85rem] text-danger">{error}</p> : null}
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={loading}>{t('api:mint.submit')}</Button>
        </div>
      </form>
    </Card>
  )
}

/** What you paste into Claude in one go: the prompt, then the key. */
export function promptWithKey(prompt: string, key: string): string {
  return `${prompt}\n\n## The user's API key\n\n${key}`
}

function MintedPanel({ minted, prompt, onDone }: { minted: MintedKey; prompt: string | null; onDone: () => void }) {
  const { t } = useTranslation(['api', 'common'])
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <Card className="max-w-[640px] border-accent">
      <div className="space-y-4">
        <h2 className="font-display text-[1.35rem] leading-[1.15] text-ink">{t('api:minted.title', { label: minted.record.label })}</h2>
        <p className="text-[0.9rem] leading-[1.6] text-muted">{t('api:minted.warning')}</p>
        <pre data-testid="minted-key" className="overflow-x-auto rounded border border-line bg-paper-2 p-3 font-mono text-[0.85rem] leading-[1.5] text-ink">{minted.key}</pre>
        <div className="flex flex-wrap items-center gap-2">
          {prompt ? <Button variant="primary" onClick={() => void copyToClipboard(promptWithKey(prompt, minted.key)).then(setCopied)}>{t('api:actions.copyAll')}</Button> : null}
          <Button variant={prompt ? 'ghost' : 'primary'} onClick={() => void copyToClipboard(minted.key).then(setCopied)}>{t('api:actions.copyKey')}</Button>
          <Button variant="ghost" onClick={onDone}>{t('api:actions.done')}</Button>
          {copied === true ? <span className="text-[0.85rem] text-accent">{t('api:actions.copied')}</span> : null}
          {copied === false ? <span className="text-[0.85rem] text-danger">{t('api:actions.copyFailed')}</span> : null}
        </div>
      </div>
    </Card>
  )
}

function KeyRow({ record, orgId, locale }: { record: ApiKeyRecord; orgId: string; locale: string }) {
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
        <div className="text-[0.8rem] text-muted">
          {t('api:list.meta', { created: fmtDate(record.created_at, locale), used: record.last_used_at ? fmtDate(record.last_used_at, locale) : t('api:list.neverUsed') })}
          {record.expires_at ? ` · ${t('api:list.expires', { date: fmtDate(record.expires_at, locale) })}` : ''}
        </div>
        {error ? <p role="alert" className="mt-1 text-[0.85rem] text-danger">{error}</p> : null}
      </div>
      {!revoked ? (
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
