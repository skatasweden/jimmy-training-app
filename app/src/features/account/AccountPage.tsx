import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ComponentProps, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import i18next from 'i18next'
import { PASSWORD_MIN_LENGTH } from '@/lib/auth-errors'
import { changePassword, requestReauthCode } from '@/lib/password-change'
import { apiErrorText } from '@/lib/api-errors'
import { ApiError } from '@/lib/api-client'
import { useAuth } from '@/lib/auth'
import { downloadGdprExport, useProfile, useRemoveAvatar, useUpdateProfile, useUploadAvatar, useUserEvents } from '@/hooks/useProfile'
import { useMySpace } from '@/hooks/useOrganizations'
import { Avatar } from '@/components/social/Avatar'
import { Textarea } from '@/components/ui/Textarea'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { Segmented } from '@/components/ui/Segmented'
import { PageColumn } from '@/components/shell/AppShell'

/** `/konto` — "Kontoinställningar". USER-scoped (the documented exception to /o/:orgId): profile, language, password, GDPR export, activity. On the phone it is a row of the Konto sheet. */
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

/**
 * The page's name (Kontoinställningar) over who you are, like the top of a profile: your picture
 * (or your initial), your name, your email — and the way to your profile as others see it.
 */
function ProfileHeader() {
  const { t } = useTranslation('account')
  const profile = useProfile()
  const { user } = useAuth()
  const space = useMySpace()
  const name = profile.data?.display_name?.trim() || t('noName')
  const email = profile.data?.email ?? user?.email ?? ''
  return (
    <header className="mb-8 pt-4 lg:pt-0" data-testid="profile-header">
      <h1 className="mb-5 text-[clamp(2rem,1.5rem+2vw,2.6rem)]">{t('title')}</h1>
      <div className="flex items-center gap-4">
        <Avatar name={name} url={profile.data?.avatar_url} size={76} />
        <div className="min-w-0">
          <p className="truncate font-display text-[clamp(1.35rem,1.2rem+0.8vw,1.75rem)] font-semibold leading-[1.1] text-ink">{name}</p>
          {email ? <p className="mt-1 truncate text-[0.9rem] text-muted">{email}</p> : null}
          {space && user ? (
            <Link to={`/o/${space.id}/train/people/${user.id}`} className="mt-1 inline-flex min-h-[44px] items-center text-[0.9rem] font-medium text-accent underline underline-offset-4">
              {t('profile.viewProfile')}
            </Link>
          ) : null}
        </div>
      </div>
    </header>
  )
}

/** Phone only: signing out lives here (the Konto sheet holds exactly its three rows) — and the one line that says where building happens. */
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
  const [bio, setBio] = useState('')
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (profile.data) {
      setName(profile.data.display_name)
      setBio(profile.data.bio ?? '')
    }
  }, [profile.data])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSaved(false); setError(null)
    try { await update.mutateAsync({ display_name: name.trim(), bio: bio.trim() }); setSaved(true) } catch (err) { setError(apiErrorText(err)) }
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
      <AvatarField />
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <Field label={t('account:profile.email')} htmlFor="email">
          <Input id="email" value={profile.data?.email ?? ''} disabled readOnly />
        </Field>
        <Field label={t('account:profile.displayName')} htmlFor="displayName">
          <Input id="displayName" required maxLength={80} value={name} onChange={(e) => { setName(e.target.value); setSaved(false) }} />
        </Field>
        <Field label={t('account:profile.bio')} htmlFor="bio" hint={`${t('account:profile.bioHint')} ${bio.trim().length}/${BIO_MAX}`}>
          <AutoTextarea id="bio" minRows={4} maxLength={BIO_MAX} value={bio} onChange={(e) => { setBio(e.target.value); setSaved(false) }} />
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
        {/* what happened to the save sits beside the Spara button — not under one of the fields */}
        <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
          {error ? <p role="alert" className="m-0 min-w-0 flex-1 text-[0.9rem] text-danger" data-testid="profile-save-message">{error}</p> : null}
          {!error && saved ? <p role="status" className="m-0 min-w-0 flex-1 text-right text-[0.9rem] text-muted" data-testid="profile-save-message">{t('account:profile.saved')}</p> : null}
          <Button type="submit" variant="primary" loading={update.isPending} disabled={name.trim().length === 0}>{t('common:actions.save')}</Button>
        </div>
      </form>
    </Card>
  )
}

const BIO_MAX = 160

/** A textarea that grows with what is written (never below `minRows`), so a full bio is always visible. */
function AutoTextarea({ minRows, value, ...props }: Omit<ComponentProps<typeof Textarea>, 'rows'> & { minRows: number; value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px` // + the 1px hairline top and bottom
  }, [value])
  return <Textarea ref={ref} rows={minRows} value={value} className="overflow-hidden" {...props} />
}

/** What went wrong with a picture, in words the person can act on (the server checks the bytes: 415 not a picture we read, 413 too big). */
function avatarErrorText(err: unknown): string {
  if (err instanceof ApiError && err.status === 415) return i18next.t('account:profile.avatarUnreadable')
  if (err instanceof ApiError && err.status === 413) return i18next.t('account:profile.avatarTooLarge')
  return apiErrorText(err)
}

/**
 * The profile picture (spec 2026-11-26 social §5.2): your circle with Välj bild / Ta bort bilden.
 * The browser shrinks the picture to ≤ 800 px JPEG; the server checks the bytes. It is what people
 * see when they search for you, on your profile and beside your posts.
 */
function AvatarField() {
  const { t } = useTranslation(['account', 'common'])
  const profile = useProfile()
  const upload = useUploadAvatar()
  const remove = useRemoveAvatar()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const name = profile.data?.display_name ?? '?'
  const busy = upload.isPending || remove.isPending

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    try { await upload.mutateAsync(file) } catch (err) { setError(avatarErrorText(err)) }
  }
  async function onRemove() {
    setError(null)
    try { await remove.mutateAsync() } catch (err) { setError(apiErrorText(err)) }
  }

  return (
    <div data-testid="avatar-field">
      <span className="eyebrow eyebrow--faint mb-3 block">{t('account:profile.avatar')}</span>
      {/* the picture always sits beside its buttons — one button or two, stacked on a narrow screen */}
      <div className="flex items-center gap-4">
        <Avatar name={name} url={profile.data?.avatar_url} size={64} />
        <div className="flex min-w-0 flex-col items-start gap-2 sm:flex-row sm:flex-wrap">
          <input ref={input} id="avatar-input" type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void onFile(e)} tabIndex={-1} />
          <Button type="button" variant="ghost" onClick={() => input.current?.click()} loading={upload.isPending} disabled={busy}>
            {t('account:profile.avatarChoose')}
          </Button>
          {profile.data?.avatar_url ? (
            <Button type="button" variant="ghost" onClick={() => void onRemove()} disabled={busy}>{t('account:profile.avatarRemove')}</Button>
          ) : null}
        </div>
      </div>
      {upload.isPending ? <p role="status" className="mt-2 text-[0.85rem] text-muted">{t('account:profile.avatarUploading')}</p> : null}
      {error ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{error}</p> : null}
    </div>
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
            <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-line py-3">
              <span className="min-w-0 text-[0.95rem] text-ink">{t(`account:activity.types.${e.event_type}`, { defaultValue: e.event_type })}</span>
              <span className="font-mono text-[0.8rem] tracking-[0.04em] text-faint tabular-nums whitespace-nowrap">{fmt.format(new Date(e.occurred_at))}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
