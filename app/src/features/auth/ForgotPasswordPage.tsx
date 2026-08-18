import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { AuthShell } from './AuthShell'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'

export function ForgotPasswordPage() {
  const { t } = useTranslation('auth')
  const { requestPasswordReset } = useAuth()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    await requestPasswordReset(email.trim())
    setBusy(false)
    setSent(true) // always — no account enumeration
  }

  const footer = <Link className="text-brown underline underline-offset-4" to="/login">{t('forgot.back')}</Link>
  return (
    <AuthShell title={t('forgot.title')} footer={footer}>
      {sent ? (
        <p className="text-sm font-medium text-text-body leading-[1.62]">{t('forgot.sent')}</p>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <p className="text-sm font-medium text-text-body leading-[1.62]">{t('forgot.text')}</p>
          <Field label={t('fields.email')} htmlFor="email">
            <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <div className="flex justify-end pt-1">
            <Button type="submit" variant="accent" loading={busy}>{t('forgot.submit')}</Button>
          </div>
        </form>
      )}
    </AuthShell>
  )
}
