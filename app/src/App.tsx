import { Routes, Route } from 'react-router-dom'
import { StartPage } from './features/start/StartPage'

/**
 * Route table. Slice 1 adds: public /login /signup /forgot-password, ProtectedRoute → /konto,
 * / (org picker) and /o/:orgId/* (coach + train surfaces) — see app/FRONTEND.md.
 */
export function App() {
  return (
    <Routes>
      <Route path="*" element={<StartPage />} />
    </Routes>
  )
}
