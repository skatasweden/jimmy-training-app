import { Routes, Route } from 'react-router-dom'
import { useAuth } from './lib/auth'
import { StartPage } from './features/start/StartPage'
import { LoginPage } from './features/auth/LoginPage'
import { SignupPage } from './features/auth/SignupPage'
import { ForgotPasswordPage } from './features/auth/ForgotPasswordPage'
import { ResetPasswordPage } from './features/auth/ResetPasswordPage'
import { OrgPickerPage } from './features/orgs/OrgPickerPage'
import { LoadingScreen } from './components/ProtectedRoute'
import { NotFoundPage } from './components/NotFoundPage'

/** `/` — public start page signed out, the org picker signed in (explicit choice, D9). */
function HomeRoute() {
  const { user, loading } = useAuth()
  if (loading) return <LoadingScreen />
  return user ? <OrgPickerPage /> : <StartPage />
}

/**
 * Route table (app/FRONTEND.md). Public: /, /login, /signup, /forgot-password, /reset-password.
 * Task 9 adds ProtectedRoute → /konto and /o/:orgId/* (coach + train surfaces).
 */
export function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRoute />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
