import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import i18next from 'i18next'
import { PASSWORD_MIN_LENGTH } from '@/lib/auth-errors'
import { changePassword, requestReauthCode } from '@/lib/password-change'
import { apiErrorText } from '@/lib/api-errors'
import { useAuth } from '@/lib/auth'
import { downloadGdprExport, useProfile, useUpdateProfile, useUserEvents } from '@/hooks/useProfile'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { Segmented } from '@/components/ui/Segmented'
import { PageColumn } from '@/components/shell/AppShell'

/** `/konto` — USER-scoped (the documented exception to /o/:orgId): profile, language, password, GDPR export, activity. */
export function AccountPage() {
  const { t } = useTranslation(['account', 'common'])
  return (
    <PageColumn column="wide">
      <div className="max-w-[760px]">
          <ProfileHeader />
          <div className="space-y-6">
            <InstallCard />
            <ProfileCard />
            <PasswordCard />
            <GdprCard />
            <ActivityCard />
            <PhoneFooter />
          </div>
      </div>
    </PageColumn>
  )
}

/** Who you are, like the top of a profile: a round initial, your name, your email. */
function ProfileHeader() {
  const { t } = useTranslation('account')
  const profile = useProfile()
  const { user } = useAuth()
  const name = profile.data?.display_name?.trim() || t('title')
  const email = profile.data?.email ?? user?.email ?? ''
  return (
    <header className="mb-8 flex items-center gap-4 pt-4 lg:pt-0" data-testid="profile-header">
      <span aria-hidden="true" className="flex h-[76px] w-[76px] shrink-0 items-center justify-center rounded-full bg-accent font-display text-[2rem] font-semibold leading-none text-paper">
        {(name[0] ?? '?').toUpperCase()}
      </span>
      <div className="min-w-0">
        <h1 className="truncate font-display text-[clamp(1.6rem,1.3rem+1.4vw,2.2rem)] font-semibold leading-[1.1] text-ink">{name}</h1>
        {email ? <p className="mt-1 truncate text-[0.9rem] text-muted">{email}</p> : null}
      </div>
    </header>
  )
}

/** Phone only: the bottom bar has no menu, so signing out lives here — and the one line that says where building happens. */
function PhoneFooter() {
  const { t } = useTranslation('common')
  const { signOut } = useAuth()
  return (
    <div className="space-y-4 lg:hidden" data-testid="phone-footer">
      <p className="text-[0.9rem] leading-[1.6] text-muted">{t('nav.buildOnComputer')}</p>
      <Button type="button" variant="ghost" size="athlete" onClick={() => void signOut()}>{t('actions.logout')}</Button>
    </div>
  )
}

/** How to put the app on the phone's home screen. Hidden when it already runs as an installed app. */
function InstallCard() {
  const { t } = useTranslation('account')
  const installed = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches
  if (installed) return null
  return (
    <Card data-testid="install-card">
      <h2 className="text-[clamp(1.35rem,1.15rem+0.8vw,1.75rem)] leading-[1.1]">{t('install.title')}</h2>
      <p className="mt-3 text-[0.95rem] leading-[1.65] text-muted">{t('install.iphone')}</p>
      <p className="mt-1 text-[0.95rem] leading-[1.65] text-muted">{t('install.android')}</p>
      <p className="mt-3 text-[0.85rem] leading-[1.6] text-faint">{t('install.note')}</p>
    </Card>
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
    try { await update.mutateAsync({ display_name: name.trim() }); setSaved(true) } catch (err) { setError(apiErrorText(err)) }
  }
  async function onLocale(locale: 'sv' | 'en') {
    const previous = i18next.resolvedLanguage
    await i18next.changeLanguage(locale)
    try {
      await update.mutateAsync({ locale })
    } catch (err) {
      if (previous) await i18next.changeLanguage(previous)
      setError(apiErrorText(err))
    }
  }

  const locale = profile.data?.locale ?? 'sv'
  return (
    <Card>
      <h2 className="text-[clamp(1.35rem,1.15rem+0.8vw,1.75rem)] leading-[1.1] mb-5">{t('account:profile.title')}</h2>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label={t('account:profile.email')} htmlFor="email">
          <Input id="email" value={profile.data?.email ?? ''} disabled readOnly />
        </Field>
        <Field label={t('account:profile.displayName')} htmlFor="displayName" error={error} hint={saved ? t('account:profile.saved') : undefined}>
          <Input id="displayName" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div>
          <span className="eyebrow eyebrow--faint mb-2 block">{t('account:profile.language')}</span>
          <Segmented
            options={['sv', 'en'] as const}
            value={locale}
            onChange={(l) => void onLocale(l)}
            label={t('account:profile.language')}
            render={(l) => t(`account:profile.languages.${l}`)}
          />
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
      <h2 className="text-[clamp(1.35rem,1.15rem+0.8vw,1.75rem)] leading-[1.1] mb-5">{t('account:password.title')}</h2>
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
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={`text-[0.85rem] ${message.kind === 'error' ? 'text-danger' : message.kind === 'ok' ? 'text-accent' : 'text-muted'}`}>{message.text}</p>
        ) : null}
        <div className="flex justify-end gap-3">
          {needCode ? <Button type="button" variant="ghost" onClick={() => void onResend()}>{t('account:password.resend')}</Button> : null}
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
    try { await downloadGdprExport() } catch (err) { setError(apiErrorText(err)) } finally { setBusy(false) }
  }
  return (
    <Card>
      <h2 className="text-[clamp(1.35rem,1.15rem+0.8vw,1.75rem)] leading-[1.1] mb-3">{t('account:gdpr.title')}</h2>
      <p className="text-[0.95rem] text-muted leading-[1.65]">{t('account:gdpr.text')}</p>
      {error ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{error}</p> : null}
      <div className="mt-4"><Button variant="ghost" onClick={() => void onDownload()} loading={busy}>{t('account:gdpr.download')}</Button></div>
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
      <h2 className="text-[clamp(1.35rem,1.15rem+0.8vw,1.75rem)] leading-[1.1] mb-5">{t('account:activity.title')}</h2>
      {list.length === 0 ? <p className="text-[0.95rem] text-muted">{t('account:activity.empty')}</p> : (
        <ul className="border-t border-line list-none p-0 m-0">
          {list.map((e) => (
            <li key={e.id} className="flex items-baseline justify-between gap-6 border-b border-line py-3">
              <span className="text-[0.95rem] text-ink">{t(`account:activity.types.${e.event_type}`, { defaultValue: e.event_type })}</span>
              <span className="font-mono text-[0.8rem] tracking-[0.04em] text-faint tabular-nums shrink-0">{fmt.format(new Date(e.occurred_at))}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
