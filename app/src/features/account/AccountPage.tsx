import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import i18next from 'i18next'
import { useAuth } from '@/lib/auth'
import { PASSWORD_MIN_LENGTH } from '@/lib/auth-errors'
import { changePassword, requestReauthCode } from '@/lib/password-change'
import { downloadGdprExport, useProfile, useUpdateProfile, useUserEvents } from '@/hooks/useProfile'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'

/** `/konto` — USER-scoped (the documented exception to /o/:orgId): profile, language, password, GDPR export, activity. */
export function AccountPage() {
  const { t } = useTranslation(['account', 'common'])
  const { signOut } = useAuth()
  return (
    <main className="min-h-[100dvh] bg-bg px-4 py-8 md:py-10">
      <div className="mx-auto w-full max-w-[640px]">
        <div className="mb-6 flex items-center justify-between text-sm font-medium text-text-body">
          <Link to="/" className="hover:text-brown transition-colors duration-150">← {t('common:actions.back')}</Link>
          <button type="button" onClick={() => void signOut()} className="hover:text-brown transition-colors duration-150 cursor-pointer">{t('common:actions.logout')}</button>
        </div>
        <PageHeader title={t('account:title')} />
        <div className="space-y-5">
          <ProfileCard />
          <PasswordCard />
          <GdprCard />
          <ActivityCard />
        </div>
      </div>
    </main>
  )
}

function ProfileCard() {
  const { t } = useTranslation(['account', 'common'])
  const profile = useProfile()
  const update = useUpdateProfile()
  const [name, setName] = useState('')
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (profile.data) setName(profile.data.display_name) }, [profile.data])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSaved(false); setError(null)
    try { await update.mutateAsync({ display_name: name.trim() }); setSaved(true) } catch { setError(t('common:error.generic')) }
  }
  async function onLocale(locale: 'sv' | 'en') {
    const previous = i18next.resolvedLanguage
    await i18next.changeLanguage(locale)
    try {
      await update.mutateAsync({ locale })
    } catch {
      if (previous) await i18next.changeLanguage(previous)
      setError(t('common:error.generic'))
    }
  }

  const locale = profile.data?.locale ?? 'sv'
  return (
    <Card>
      <h2 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em] mb-4">{t('account:profile.title')}</h2>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label={t('account:profile.email')} htmlFor="email">
          <Input id="email" value={profile.data?.email ?? ''} disabled readOnly />
        </Field>
        <Field label={t('account:profile.displayName')} htmlFor="displayName" error={error} hint={saved ? t('account:profile.saved') : undefined}>
          <Input id="displayName" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div>
          <span className="mb-[6px] block text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted/70">{t('account:profile.language')}</span>
          <div role="group" aria-label={t('account:profile.language')} className="inline-flex rounded-pill border-[1.5px] border-border bg-bg-alt/40 p-[2px]">
            {(['sv', 'en'] as const).map((l) => (
              <button key={l} type="button" aria-pressed={locale === l} onClick={() => void onLocale(l)} className={`rounded-pill px-4 py-1 text-[13px] font-semibold transition-colors duration-150 cursor-pointer ${locale === l ? 'bg-brown text-white' : 'text-text-body hover:text-brown'}`}>
                {t(`account:profile.languages.${l}`)}
              </button>
            ))}
          </div>
        </div>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={update.isPending} disabled={name.trim().length === 0}>{t('common:actions.save')}</Button>
        </div>
      </form>
    </Card>
  )
}

function PasswordCard() {
  const { t } = useTranslation(['account', 'auth'])
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [code, setCode] = useState('')
  const [needCode, setNeedCode] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'info' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setMessage(null)
    if (password.length < PASSWORD_MIN_LENGTH) return setMessage({ kind: 'error', text: t('auth:errors.passwordTooShort', { min: PASSWORD_MIN_LENGTH }) })
    if (password !== confirm) return setMessage({ kind: 'error', text: t('auth:errors.passwordMismatch') })
    setBusy(true)
    const r = await changePassword(password, needCode ? code : undefined)
    setBusy(false)
    switch (r.status) {
      case 'ok': setNeedCode(false); setPassword(''); setConfirm(''); setCode(''); setMessage({ kind: 'ok', text: t('account:password.done') }); break
      case 'code_sent': setNeedCode(true); setMessage({ kind: 'info', text: t('account:password.codeSent') }); break
      case 'code_required': setNeedCode(true); setMessage({ kind: 'error', text: r.message }); break
      case 'bad_code': setMessage({ kind: 'error', text: t('account:password.errors.badCode') }); break
      case 'error': setMessage({ kind: 'error', text: r.message }); break
    }
  }

  async function onResend() {
    const { error } = await requestReauthCode()
    setMessage(error ? { kind: 'error', text: error } : { kind: 'info', text: t('account:password.codeSent') })
  }

  return (
    <Card>
      <h2 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em] mb-4">{t('account:password.title')}</h2>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label={t('auth:fields.newPassword')} htmlFor="newPassword">
          <Input id="newPassword" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label={t('auth:fields.newPasswordConfirm')} htmlFor="newPasswordConfirm">
          <Input id="newPasswordConfirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        {needCode ? (
          <Field label={t('account:password.code')} htmlFor="reauthCode">
            <Input id="reauthCode" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
        ) : null}
        {message ? (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={`text-[13px] font-medium ${message.kind === 'error' ? 'text-accent-dark' : message.kind === 'ok' ? 'text-pass' : 'text-text-body'}`}>{message.text}</p>
        ) : null}
        <div className="flex justify-end gap-3">
          {needCode ? <Button type="button" variant="outline" onClick={() => void onResend()}>{t('account:password.resend')}</Button> : null}
          <Button type="submit" variant="primary" loading={busy}>{t('account:password.submit')}</Button>
        </div>
      </form>
    </Card>
  )
}

function GdprCard() {
  const { t } = useTranslation(['account', 'common'])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function onDownload() {
    setBusy(true); setError(null)
    try { await downloadGdprExport() } catch { setError(t('common:error.generic')) } finally { setBusy(false) }
  }
  return (
    <Card>
      <h2 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em] mb-2">{t('account:gdpr.title')}</h2>
      <p className="text-sm font-medium text-text-body leading-[1.62]">{t('account:gdpr.text')}</p>
      {error ? <p role="alert" className="mt-2 text-[13px] font-medium text-accent-dark">{error}</p> : null}
      <div className="mt-4"><Button variant="outline" onClick={() => void onDownload()} loading={busy}>{t('account:gdpr.download')}</Button></div>
    </Card>
  )
}

function ActivityCard() {
  const { t, i18n } = useTranslation(['account', 'common'])
  const events = useUserEvents()
  const list = events.data ?? []
  const fmt = new Intl.DateTimeFormat(i18n.language === 'en' ? 'en-GB' : 'sv-SE', { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <Card>
      <h2 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em] mb-4">{t('account:activity.title')}</h2>
      {list.length === 0 ? <p className="text-sm font-medium text-text-body">{t('account:activity.empty')}</p> : (
        <ul className="divide-y divide-[rgba(26,15,9,.13)]">
          {list.map((e) => (
            <li key={e.id} className="flex items-center justify-between py-2 text-sm">
              <span className="font-medium text-brown">{t(`account:activity.types.${e.event_type}`, { defaultValue: e.event_type })}</span>
              <span className="text-[13px] font-medium text-text-muted tabular-nums">{fmt.format(new Date(e.occurred_at))}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
