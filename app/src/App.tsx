import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth, roleLanding } from './lib/auth'
import { StartPage } from './features/start/StartPage'
import { LoginPage } from './features/auth/LoginPage'
import { SignupPage } from './features/auth/SignupPage'
import { ForgotPasswordPage } from './features/auth/ForgotPasswordPage'
import { ResetPasswordPage } from './features/auth/ResetPasswordPage'
import { OrgPickerPage } from './features/orgs/OrgPickerPage'
import { LoadingScreen } from './components/ProtectedRoute'
import { NotFoundPage } from './components/NotFoundPage'
import { ProtectedRoute } from './components/ProtectedRoute'
import { RoleGate } from './components/RoleGate'
import { OrgProvider, useActiveOrg } from './lib/org-context'
import { AccountPage } from './features/account/AccountPage'
import { CoachLayout } from './features/coach/CoachLayout'
import { CoachHomePage } from './features/coach/home/CoachHomePage'
import { MembersPage } from './features/coach/members/MembersPage'
import { OrgSettingsPage } from './features/coach/settings/OrgSettingsPage'
import { ApiKeysPage } from './features/coach/api/ApiKeysPage'
import { ExercisesPage } from './features/coach/exercises/ExercisesPage'
import { ExerciseEditorPage } from './features/coach/exercises/ExerciseEditorPage'
import { WorkoutsPage } from './features/coach/workouts/WorkoutsPage'
import { WorkoutEditorPage } from './features/coach/workouts/WorkoutEditorPage'
import { ProgramsPage } from './features/coach/programs/ProgramsPage'
import { ProgramEditorPage } from './features/coach/programs/ProgramEditorPage'
import { TrainLayout } from './features/train/TrainLayout'
import { TrainHomePage } from './features/train/today/TrainHomePage'
import { TrainProgramsPage } from './features/train/programs/TrainProgramsPage'
import { TrainProgramPage } from './features/train/program/TrainProgramPage'
import { SessionPage } from './features/train/session/SessionPage'
import { HistoryPage } from './features/train/history/HistoryPage'
import { SessionRecordPage } from './features/train/history/SessionRecordPage'
import { FavoritesPage } from './features/train/favorites/FavoritesPage'
import { CoachSessionPage } from './features/coach/athletes/CoachSessionPage'
import { AthletesPage } from './features/coach/athletes/AthletesPage'
import { AthletePage } from './features/coach/athletes/AthletePage'
import { CoachAthletePlanPage } from './features/coach/athletes/CoachAthletePlanPage'
import { ExplorePage } from './features/explore/ExplorePage'
import { ExploreProgramPage } from './features/explore/ExploreProgramPage'

/** `/` — public start page signed out, the org picker signed in (explicit choice, D9). */
function HomeRoute() {
  const { user, loading } = useAuth()
  if (loading) return <LoadingScreen />
  return user ? <OrgPickerPage /> : <StartPage />
}

/** `/o/:orgId` with no surface → the caller's role landing (D8). */
function OrgIndexRedirect() {
  const { orgId, role } = useActiveOrg()
  return <Navigate to={roleLanding(orgId, role)} replace />
}

function OrgRoutes() {
  return (
    <Routes>
      <Route index element={<OrgIndexRedirect />} />
      <Route path="coach" element={<RoleGate roles={['owner', 'coach']}><CoachLayout /></RoleGate>}>
        <Route index element={<CoachHomePage />} />
        <Route path="exercises" element={<ExercisesPage />} />
        <Route path="exercises/new" element={<ExerciseEditorPage />} />
        <Route path="exercises/:exerciseId" element={<ExerciseEditorPage />} />
        <Route path="workouts" element={<WorkoutsPage />} />
        <Route path="workouts/new" element={<WorkoutEditorPage />} />
        <Route path="workouts/:workoutId" element={<WorkoutEditorPage />} />
        <Route path="programs" element={<ProgramsPage />} />
        <Route path="programs/new" element={<ProgramEditorPage />} />
        <Route path="programs/:programId" element={<ProgramEditorPage />} />
        <Route path="athletes" element={<AthletesPage />} />
        <Route path="athletes/:userId" element={<AthletePage />} />
        <Route path="athletes/:userId/plan/:assignmentId" element={<CoachAthletePlanPage />} />
        <Route path="athletes/:userId/sessions/:sessionId" element={<CoachSessionPage />} />
        <Route path="members" element={<MembersPage />} />
        <Route path="settings" element={<OrgSettingsPage />} />
        <Route path="api" element={<ApiKeysPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="train" element={<TrainLayout />}>
        <Route index element={<TrainHomePage />} />
        <Route path="programs" element={<TrainProgramsPage />} />
        <Route path="program/:assignmentId" element={<TrainProgramPage />} />
        <Route path="session/:sessionId" element={<SessionPage />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="history/:sessionId" element={<SessionRecordPage />} />
        <Route path="favorites" element={<FavoritesPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

/**
 * Route table (app/FRONTEND.md). Public: /, /login, /signup, /forgot-password, /reset-password.
 * Protected: /konto and /utforska[/:programId] (USER-scoped — the two documented exceptions to
 * org-scoped routing; no OrgProvider, so no org hooks there) and /o/:orgId/* — coach dashboard
 * under /o/:orgId/coach/* (owner/coach only, RoleGate) and athlete surface under
 * /o/:orgId/train/*. /o/:orgId with no surface redirects to the caller's role landing.
 */
export function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRoute />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/konto" element={<ProtectedRoute><AccountPage /></ProtectedRoute>} />
      <Route path="/utforska" element={<ProtectedRoute><ExplorePage /></ProtectedRoute>} />
      <Route path="/utforska/:programId" element={<ProtectedRoute><ExploreProgramPage /></ProtectedRoute>} />
      <Route path="/o/:orgId/*" element={<ProtectedRoute><OrgProvider><OrgRoutes /></OrgProvider></ProtectedRoute>} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
