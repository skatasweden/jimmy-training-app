import { useEffect } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth, spaceLanding } from './lib/auth'
import { StartPage } from './features/start/StartPage'
import { LoginPage } from './features/auth/LoginPage'
import { SignupPage } from './features/auth/SignupPage'
import { ForgotPasswordPage } from './features/auth/ForgotPasswordPage'
import { ResetPasswordPage } from './features/auth/ResetPasswordPage'
import { LoadingScreen } from './components/ProtectedRoute'
import { NotFoundPage } from './components/NotFoundPage'
import { ProtectedRoute } from './components/ProtectedRoute'
import { AppShell } from './components/shell/AppShell'
import { OrgProvider, useActiveOrg } from './lib/org-context'
import { useMySpace, useOrganizations } from './hooks/useOrganizations'
import { ApiError } from './lib/api-client'
import { AccountPage } from './features/account/AccountPage'
import { CoachLayout } from './features/coach/CoachLayout'
import { ApiKeysPage } from './features/coach/api/ApiKeysPage'
import { AbilitiesPage } from './features/coach/abilities/AbilitiesPage'
import { ExercisesPage } from './features/build/exercises/ExercisesPage'
import { ExerciseEditorPage } from './features/build/exercises/ExerciseEditorPage'
import { WorkoutsPage } from './features/build/workouts/WorkoutsPage'
import { WorkoutEditorPage } from './features/build/workouts/WorkoutEditorPage'
import { ProgramsPage } from './features/build/programs/ProgramsPage'
import { ProgramEditorPage } from './features/build/programs/ProgramEditorPage'
import { BuildLayout } from './features/build/BuildLayout'
import { BuildHubPage } from './features/build/BuildHubPage'
import { TrainLayout } from './features/train/TrainLayout'
import { TrainHomePage } from './features/train/today/TrainHomePage'
import { TrainProgramsPage } from './features/train/programs/TrainProgramsPage'
import { OwnProgramPage } from './features/train/programs/OwnProgramPage'
import { TrainProgramPage } from './features/train/program/TrainProgramPage'
import { SessionPage } from './features/train/session/SessionPage'
import { HistoryPage } from './features/train/history/HistoryPage'
import { SessionRecordPage } from './features/train/history/SessionRecordPage'
import { FavoritesPage } from './features/train/favorites/FavoritesPage'
import { FeedPage } from './features/train/feed/FeedPage'
import { TrainAbilitiesPage } from './features/train/abilities/TrainAbilitiesPage'
import { ProfilesPage } from './features/train/profiles/ProfilesPage'
import { ProfileGapPage } from './features/train/profiles/ProfileGapPage'
import { ProfileEditorPage } from './features/train/profiles/ProfileEditorPage'
import { PersonPage } from './features/train/people/PersonPage'
import { PersonSessionPage, PersonSessionsPage } from './features/train/people/PersonSessionsPage'
import { NotificationsPage } from './features/train/notifications/NotificationsPage'
import { PostPage } from './features/train/post/PostPage'
import { ConnectAiPage } from './features/train/connect/ConnectAiPage'
import { ExploreProgramPage } from './features/explore/ExploreProgramPage'

/**
 * `/` — the public start page signed out; signed in, straight to Idag in your own space. The
 * space is created on the first session (`AuthProvider` → POST /api/user/personal-org), so a
 * brand-new account waits on the loading screen for the moment that takes.
 */
function HomeRoute() {
  const { user, loading } = useAuth()
  if (loading) return <LoadingScreen />
  return user ? <SpaceRedirect /> : <StartPage />
}

function SpaceRedirect() {
  const orgs = useOrganizations()
  const { signOut } = useAuth()
  const space = (orgs.data ?? []).find((o) => o.is_personal)
  // A session the server no longer accepts (the account is gone, the token is from another
  // database) would wait here forever. Sign out instead: `/` then shows the start page.
  const rejected = orgs.isError && orgs.error instanceof ApiError && (orgs.error.status === 401 || orgs.error.status === 403)
  useEffect(() => { if (rejected) void signOut() }, [rejected, signOut])
  if (space) return <Navigate to={spaceLanding(space.id)} replace />
  return <LoadingScreen />
}

/** `/utforska` (the old public-program list) → the Program page, where "Hitta program" now lives. */
function SpaceProgramsRedirect() {
  const space = useMySpace()
  if (space) return <Navigate to={`/o/${space.id}/train/programs`} replace />
  return <LoadingScreen />
}

/** `/o/:orgId` with nothing after it → Idag. */
function SpaceIndexRedirect() {
  const { orgId } = useActiveOrg()
  return <Navigate to={spaceLanding(orgId)} replace />
}

function SpaceRoutes() {
  return (
    <Routes>
      <Route index element={<SpaceIndexRedirect />} />
      <Route path="coach" element={<CoachLayout />}>
        <Route index element={<Navigate to="../train/build" replace />} />
        <Route path="abilities" element={<AbilitiesPage />} />
        <Route path="api" element={<ApiKeysPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      {/* Skapa (2026-12-17): the builders, the phone's way on every screen — reached from the Konto sheet and the desktop sidebar. */}
      <Route path="train/build" element={<BuildLayout />}>
        <Route index element={<BuildHubPage />} />
        <Route path="exercises" element={<ExercisesPage />} />
        <Route path="exercises/new" element={<ExerciseEditorPage />} />
        <Route path="exercises/:exerciseId" element={<ExerciseEditorPage />} />
        <Route path="workouts" element={<WorkoutsPage />} />
        <Route path="workouts/new" element={<WorkoutEditorPage />} />
        <Route path="workouts/:workoutId" element={<WorkoutEditorPage />} />
        <Route path="programs" element={<ProgramsPage />} />
        <Route path="programs/new" element={<ProgramEditorPage />} />
        <Route path="programs/:programId" element={<ProgramEditorPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="train" element={<TrainLayout />}>
        <Route index element={<TrainHomePage />} />
        <Route path="programs" element={<TrainProgramsPage />} />
        <Route path="programs/:programId" element={<OwnProgramPage />} />
        <Route path="program/:assignmentId" element={<TrainProgramPage />} />
        <Route path="session/:sessionId" element={<SessionPage />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="history/:sessionId" element={<SessionRecordPage />} />
        <Route path="favorites" element={<FavoritesPage />} />
        <Route path="feed" element={<FeedPage />} />
        <Route path="abilities" element={<TrainAbilitiesPage />} />
        <Route path="connect" element={<ConnectAiPage />} />
        <Route path="profiles" element={<ProfilesPage />} />
        <Route path="profiles/new" element={<ProfileEditorPage />} />
        <Route path="profiles/:profileId" element={<ProfileGapPage />} />
        <Route path="profiles/:profileId/edit" element={<ProfileEditorPage />} />
        <Route path="people/:userId" element={<PersonPage />} />
        <Route path="people/:userId/sessions" element={<PersonSessionsPage />} />
        <Route path="people/:userId/sessions/:sessionId" element={<PersonSessionPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="posts/:postId" element={<PostPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

/**
 * Route table (app/FRONTEND.md). Public: /, /login, /signup, /forgot-password, /reset-password.
 * Signed in, everything renders inside ONE persistent chrome (`AppShell`, a layout route):
 * /konto, /utforska/:programId (a public program's detail) and /o/:orgId/* — the account's own
 * space: training under /o/:orgId/train/*, the builders under /o/:orgId/coach/*. One account =
 * one space (spec 2026-11-22): there is no organization picker and nothing to switch between.
 */
export function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRoute />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route element={<ProtectedRoute><AppShell /></ProtectedRoute>}>
        <Route path="/konto" element={<AccountPage />} />
        <Route path="/utforska" element={<SpaceProgramsRedirect />} />
        <Route path="/utforska/:programId" element={<ExploreProgramPage />} />
        <Route path="/o/:orgId/*" element={<OrgProvider><SpaceRoutes /></OrgProvider>} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
