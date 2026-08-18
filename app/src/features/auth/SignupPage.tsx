import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { PASSWORD_MIN_LENGTH, signupErrorText } from '@/lib/auth-errors'
import { AuthShell } from './AuthShell'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'

export function SignupPage() {
  const { t } = useTranslation('auth')
  const { signUp } = useAuth()
  const navigate = useNavigate()
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (password.length < PASSWORD_MIN_LENGTH) return setError(t('errors.passwordTooShort', { min: PASSWORD_MIN_LENGTH }))
    if (password !== confirm) return setError(t('errors.passwordMismatch'))
    setBusy(true)
    const { error, needsConfirmation } = await signUp(email.trim(), password, displayName)
    setBusy(false)
    if (error) return setError(signupErrorText(error))
    if (needsConfirmation) setSent(true)
    else navigate('/', { replace: true })
  }

  const footer = <span>{t('signup.hasAccount')} <Link className="text-brown underline underline-offset-4" to="/login">{t('signup.login')}</Link></span>

  if (sent) {
    return (
      <AuthShell title={t('signup.title')} footer={footer}>
        <p className="text-sm font-medium text-text-body leading-[1.62]">{t('signup.checkMail')}</p>
      </AuthShell>
    )
  }

  return (
    <AuthShell title={t('signup.title')} footer={footer}>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label={t('fields.displayName')} htmlFor="displayName">
          <Input id="displayName" autoComplete="name" required maxLength={80} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label={t('fields.email')} htmlFor="email">
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('fields.password')} htmlFor="password">
          <Input id="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label={t('fields.newPasswordConfirm')} htmlFor="confirm" error={error}>
          <Input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} invalid={!!error} />
        </Field>
        <div className="flex justify-end pt-1">
          <Button type="submit" variant="accent" loading={busy}>{t('signup.submit')}</Button>
        </div>
      </form>
    </AuthShell>
  )
}
