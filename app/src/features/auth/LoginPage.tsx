import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { loginErrorText } from '@/lib/auth-errors'
import { safeRedirectPath } from '@/lib/safe-redirect'
import { AuthShell } from './AuthShell'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'

export function LoginPage() {
  const { t } = useTranslation('auth')
  const { user, loading, signIn } = useAuth()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const redirect = safeRedirectPath(params.get('redirect'))

  if (!loading && user) return <Navigate to={redirect} replace />

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await signIn(email.trim(), password)
    setBusy(false)
    if (error) return setError(loginErrorText(error))
    navigate(redirect, { replace: true })
  }

  return (
    <AuthShell
      title={t('login.title')}
      footer={<span>{t('login.noAccount')} <Link className="text-brown underline underline-offset-4" to="/signup">{t('login.signup')}</Link></span>}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label={t('fields.email')} htmlFor="email">
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('fields.password')} htmlFor="password" error={error}>
          <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} invalid={!!error} />
        </Field>
        <div className="flex items-center justify-between pt-1">
          <Link to="/forgot-password" className="text-[13px] font-medium text-text-muted hover:text-brown">{t('login.forgot')}</Link>
          <Button type="submit" variant="accent" loading={busy}>{t('login.submit')}</Button>
        </div>
      </form>
    </AuthShell>
  )
}
