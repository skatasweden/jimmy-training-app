import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { PASSWORD_MIN_LENGTH, passwordErrorText } from '@/lib/auth-errors'
import { LoadingScreen } from '@/components/ProtectedRoute'
import { AuthShell } from './AuthShell'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'

export function ResetPasswordPage() {
  const { t } = useTranslation('auth')
  const { user, loading, updatePassword } = useAuth()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  if (loading) return <LoadingScreen />

  if (!user) {
    return (
      <AuthShell title={t('reset.title')} footer={<Link className="text-brown underline underline-offset-4" to="/forgot-password">{t('forgot.title')}</Link>}>
        <p className="text-sm font-medium text-text-body leading-[1.62]">{t('reset.invalid')}</p>
      </AuthShell>
    )
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (password.length < PASSWORD_MIN_LENGTH) return setError(t('errors.passwordTooShort', { min: PASSWORD_MIN_LENGTH }))
    if (password !== confirm) return setError(t('errors.passwordMismatch'))
    setBusy(true)
    const { error } = await updatePassword(password)
    setBusy(false)
    if (error) return setError(passwordErrorText(error))
    setDone(true)
  }

  if (done) {
    return (
      <AuthShell title={t('reset.title')}>
        <p className="text-sm font-medium text-text-body leading-[1.62]">{t('reset.done')}</p>
        <Link to="/" className="mt-5 inline-block"><Button variant="primary">{t('reset.toApp')}</Button></Link>
      </AuthShell>
    )
  }

  return (
    <AuthShell title={t('reset.title')}>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label={t('fields.newPassword')} htmlFor="password">
          <Input id="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label={t('fields.newPasswordConfirm')} htmlFor="confirm" error={error}>
          <Input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} invalid={!!error} />
        </Field>
        <div className="flex justify-end pt-1">
          <Button type="submit" variant="accent" loading={busy}>{t('reset.submit')}</Button>
        </div>
      </form>
    </AuthShell>
  )
}
