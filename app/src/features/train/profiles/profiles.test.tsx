import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import type { CatalogAbility, GapItem, ProfileGap, ProfileSummary } from '@/hooks/useRequirementProfiles'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Fia', slug: 'u-x', is_personal: true }, role: 'owner' }) }))

const listState: { data: ProfileSummary[] | undefined } = { data: undefined }
const gapState: { data: ProfileGap | undefined } = { data: undefined }
const saveProfile = vi.fn()
const createProfile = vi.fn()
const mutation = (fn = vi.fn()) => ({ mutateAsync: fn, isPending: false })

const ability = (key: string, name: string, unit: string, extra: Partial<CatalogAbility> = {}): CatalogAbility => ({
  key, category: 'mobility', unit, better: 'higher', sided: false, per_exercise: key === 'one_rm_kg', is_standard: true, min: 0, max: 100, decimals: 0,
  texts: { sv: { name, instructions: '' }, en: { name: `${name} (en)`, instructions: '' } }, own: false, current: null, ...extra,
})
const catalog: CatalogAbility[] = [
  ability('one_rm_kg', 'Max i lyft', 'kg'),
  ability('vertical_jump_cm', 'Hopp rakt upp', 'cm'),
  ability('knee_to_wall_cm', 'Knä mot vägg', 'cm', { sided: true, current: { value: null, left: 8, right: 11, measured_on: '2026-12-01' } }),
  ability('vo2max', 'VO2max', 'ml/kg/min'),
  ability('single_leg_stance_s', 'Stå på ett ben', 's'),
]

vi.mock('@/hooks/useRequirementProfiles', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useRequirementProfiles')>()
  return {
    ...mod,
    useProfiles: () => ({ data: listState.data, isLoading: false, isError: false }),
    useProfileGap: () => ({ data: gapState.data, isLoading: false, isError: false }),
    useProfileItems: () => ({ data: undefined, isLoading: false, isError: false }),
    useAbilityCatalog: () => ({ data: catalog }),
    useSaveProfile: () => mutation(saveProfile),
    useCreateProfile: () => mutation(createProfile),
    useCopyProfile: () => mutation(),
    useDeleteProfile: () => mutation(),
    useCreateOwnTest: () => mutation(),
  }
})
vi.mock('@/hooks/useExerciseName', () => ({ useExerciseName: () => (ex: { name: string } | null | undefined) => ex?.name ?? '—' }))

import { ProfilesPage } from './ProfilesPage'
import { ProfileGapPage } from './ProfileGapPage'
import { ProfileForm, toItemInputs, type DraftItem } from './ProfileEditorPage'

const summary = (over: Partial<ProfileSummary>): ProfileSummary => ({
  id: 'p', kind: 'system', own: false, name: 'Profil', description: null, translations: {}, status: 'draft', copied_from: null,
  levels: ['recreational', 'competitive'], level_names: {}, items: 3, updated_at: '2026-12-16T00:00:00Z', ...over,
})

const item = (over: Partial<GapItem>): GapItem => ({
  id: 'i', ability_key: 'vertical_jump_cm', exercise: null, per_body_weight: false, level: 'recreational', target_value: 40, weight: 3,
  source: 'ai', source_note: null, sex: 'any', age_min: null, age_max: null, status: 'draft',
  unit: 'cm', better: 'higher', sided: false, value: null, measured_on: null, status_vs_target: 'not_tested', shortfall: null, weighted: null, ...over,
})

describe('Kravprofiler — the list', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })

  it("keeps the app's profiles and your own apart; only an app draft carries the draft tag", () => {
    listState.data = [
      summary({ id: 'a1', name: 'Puckelpist', translations: { en: { name: 'Moguls' } } }),
      summary({ id: 'a2', name: 'Klättring', status: 'approved' }),
      summary({ id: 'm1', kind: 'user', own: true, name: 'Min puckelpist', status: 'draft', copied_from: 'a1' }),
    ]
    render(<MemoryRouter><ProfilesPage /></MemoryRouter>)
    const app = within(screen.getByTestId('profiles-app'))
    const mine = within(screen.getByTestId('profiles-mine'))
    expect(screen.getByRole('heading', { name: 'Appens profiler' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Mina profiler' })).toBeTruthy()
    expect(app.getByText('Puckelpist')).toBeTruthy()
    expect(app.getByText('Klättring')).toBeTruthy()
    expect(app.queryByText('Min puckelpist')).toBeNull()
    expect(mine.getByText('Min puckelpist')).toBeTruthy()
    expect(mine.queryByText('Puckelpist')).toBeNull()
    // the draft tag: on the app's draft only — never on your own, never on an approved one
    expect(app.getAllByText('Utkast – inte granskat')).toHaveLength(1)
    expect(mine.queryByText('Utkast – inte granskat')).toBeNull()
    expect(mine.getByRole('link', { name: /Min puckelpist/ }).getAttribute('href')).toBe('/o/o1/train/profiles/m1')
  })

  it("shows the reader's language, else English, else the original", async () => {
    listState.data = [summary({ id: 'a1', name: 'Puckelpist', translations: { en: { name: 'Moguls' } } })]
    await i18n.changeLanguage('fi')
    render(<MemoryRouter><ProfilesPage /></MemoryRouter>)
    expect(screen.getByText('Moguls')).toBeTruthy()
    expect(screen.getByText('Sovelluksen profiilit')).toBeTruthy()
  })
})

describe('Kravprofiler — the gap to one profile', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })

  const renderGap = () => render(
    <MemoryRouter initialEntries={['/train/profiles/a1']}>
      <Routes><Route path="/train/profiles/:profileId" element={<ProfileGapPage />} /></Routes>
    </MemoryRouter>,
  )

  it('puts the focus items first, lists the tested ones, and the untested apart with a way to enter them; each item is a bar with the requirement in the middle', () => {
    gapState.data = {
      profile: summary({ id: 'a1', name: 'Puckelpist' }),
      level: 'recreational',
      items: [
        item({ id: 'jump', ability_key: 'vertical_jump_cm', target_value: 40, status_vs_target: 'not_tested' }),
        item({ id: 'vo2', ability_key: 'vo2max', unit: 'ml/kg/min', target_value: 45, value: 56, status_vs_target: 'met', shortfall: 0, weighted: 0 }),
        item({ id: 'squat', ability_key: 'one_rm_kg', exercise: { id: 'e1', name: 'Knäböj', translations: {} }, per_body_weight: true, unit: '× BW', target_value: 1.25, value: 1.09, status_vs_target: 'gap', shortfall: 0.128, weighted: 0.64 }),
        item({ id: 'knee', ability_key: 'knee_to_wall_cm', sided: true, target_value: 10, value: 8, status_vs_target: 'gap', shortfall: 0.2, weighted: 0.8 }),
      ],
      focus: ['knee', 'squat'],
      met_share: 0.33, tested: 3, not_tested: 1, note: 'physical_prerequisites_not_skill',
    }
    renderGap()
    expect(screen.getByTestId('profile-note').textContent).toBe('Profilen mäter fysiska förutsättningar, inte skicklighet.')
    // the level switch offers only the profile's levels
    const levels = within(screen.getByRole('group', { name: 'Nivå' }))
    expect(levels.getAllByRole('button').map((b) => b.textContent)).toEqual(['Motion', 'Tävling'])

    // one section, not two: what gives the most is a choice of the filter, not a card of its own
    expect(screen.queryByTestId('profile-focus')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Alla krav' })).toBeTruthy()
    const order = ['profile-items', 'profile-untested'].map((id) => screen.getByTestId(id))
    expect(order[0]!.compareDocumentPosition(order[1]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    const all = within(screen.getByTestId('profile-items'))
    expect(all.queryByText('Hopp rakt upp')).toBeNull()
    expect(all.getByText('VO2max')).toBeTruthy()
    expect(all.getByText('+24 %')).toBeTruthy()
    // the requirement is the middle of the bar: under lands left of it, over right of it
    const bars = screen.getByTestId('profile-items').querySelectorAll('[data-testid="target-bar"]')
    const pos = Array.from(bars).map((b) => Number(b.getAttribute('data-pos')))
    expect(pos.some((x) => x > 0.5)).toBe(true)
    expect(pos.some((x) => x < 0.5)).toBe(true)
    expect(all.getByText('−20 %')).toBeTruthy()
    expect(all.getByText('−13 %')).toBeTruthy()

    // the filter: my weaknesses (under, the biggest gap first), my strengths (met)
    const show = within(screen.getByRole('group', { name: 'Visa' }))
    fireEvent.click(show.getByRole('button', { name: 'Svagheter' }))
    const weak = within(screen.getByTestId('profile-items')).getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)
    expect(weak).toEqual(['Knä mot vägg', 'Knäböj × kroppsvikt'])
    expect(screen.getByRole('heading', { name: 'Dina svagheter' })).toBeTruthy()
    expect(screen.queryByTestId('profile-untested')).toBeNull()
    fireEvent.click(show.getByRole('button', { name: 'Styrkor' }))
    expect(within(screen.getByTestId('profile-items')).getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)).toEqual(['VO2max'])
    // what gives the most: the server's focus, in its order, numbered
    fireEvent.click(show.getByRole('button', { name: 'Ger mest nu' }))
    const focus = within(screen.getByTestId('profile-items'))
    expect(screen.getByRole('heading', { name: 'Det här ger mest just nu' })).toBeTruthy()
    expect(focus.getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)).toEqual(['Knä mot vägg', 'Knäböj × kroppsvikt'])
    // the side that counts sits behind the (i), not on the row
    expect(focus.queryByText('Vänster sida räknas')).toBeNull()
    fireEvent.click(focus.getByRole('button', { name: 'Om Knä mot vägg' }))
    expect(focus.getByText('Vänster sida räknas')).toBeTruthy()
    fireEvent.click(show.getByRole('button', { name: 'Alla' }))

    const untested = within(screen.getByTestId('profile-untested'))
    expect(untested.getByRole('heading', { name: 'Inte testat' })).toBeTruthy()
    expect(untested.getByText('Hopp rakt upp')).toBeTruthy()
    expect(untested.getByRole('button', { name: 'Lägg in' })).toBeTruthy()
    expect(untested.getByRole('link', { name: 'Be din AI' }).getAttribute('href')).toBe('/o/o1/train/connect')
    expect(untested.getByText('40 cm')).toBeTruthy()

    // an app profile: copy, never edit or delete
    expect(screen.getByRole('button', { name: 'Skapa egen kravprofil utifrån den här' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Redigera' })).toBeNull()
  })

  it('a profile with its own level names (climbing grades) shows them instead of the app\'s words', () => {
    gapState.data = {
      profile: summary({ id: 'c1', name: 'Klättring', levels: ['starter', 'recreational', 'competitive', 'elite'], level_names: { starter: 'V0–V2', recreational: 'V3–V5', competitive: 'V6–V9', elite: 'V10–V17' } }),
      level: 'starter', items: [], focus: [], met_share: null, tested: 0, not_tested: 0, note: 'physical_prerequisites_not_skill',
    }
    renderGap()
    const levels = within(screen.getByRole('group', { name: 'Nivå' }))
    expect(levels.getAllByRole('button').map((b) => b.textContent)).toEqual(['V0–V2', 'V3–V5', 'V6–V9', 'V10–V17'])
  })

  it('an own profile offers Redigera and Radera, and Radera asks first', () => {
    gapState.data = {
      profile: summary({ id: 'm1', kind: 'user', own: true, name: 'Min profil', levels: ['elite'] }),
      level: 'elite', items: [], focus: [], met_share: null, tested: 0, not_tested: 0, note: 'physical_prerequisites_not_skill',
    }
    renderGap()
    expect(screen.queryByText('Utkast – inte granskat')).toBeNull()
    expect(screen.getByRole('link', { name: 'Redigera' }).getAttribute('href')).toBe('/o/o1/train/profiles/m1/edit')
    fireEvent.click(screen.getByRole('button', { name: 'Radera' }))
    expect(screen.getByText('Radera profilen? Den går inte att få tillbaka.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ja, radera' })).toBeTruthy()
  })
})

describe('Kravprofiler — the editor', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    saveProfile.mockReset(); createProfile.mockReset()
    saveProfile.mockResolvedValue({ id: 'm1' })
  })

  const drafts = (): DraftItem[] => [
    { key: 'a', ability_key: 'one_rm_kg', exercise: { id: 'e1', name: 'Knäböj' }, per_body_weight: true, level: 'recreational', target: '1,25', weight: 5, source: 'ai', note: 'Utkast', keep: { sex: 'any', age_min: null, age_max: null, status: 'draft' } },
    { key: 'b', ability_key: 'vertical_jump_cm', exercise: null, per_body_weight: false, level: 'competitive', target: '50', weight: 4, source: 'research', note: '' },
  ]

  it('Spara sends the whole item list (PUT) and the name, description and status (PATCH)', async () => {
    render(<MemoryRouter><ProfileForm orgId="o1" profileId="m1" start={{ name: 'Min profil', description: '', status: 'draft', items: drafts() }} /></MemoryRouter>)
    // change the lift's target and how much it matters, then approve the profile
    fireEvent.change(screen.getByLabelText('Mål (× kroppsvikt)'), { target: { value: '1,5' } })
    fireEvent.click(within(screen.getByRole('group', { name: 'Hur viktigt (1–5)' })).getByRole('button', { name: '3' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Status' })).getByRole('button', { name: 'Godkänd' }))
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(saveProfile).toHaveBeenCalledTimes(1))
    expect(saveProfile.mock.calls[0]![0]).toEqual({
      id: 'm1',
      meta: { name: 'Min profil', description: null, status: 'approved' },
      items: [
        { ability_key: 'one_rm_kg', exercise_id: 'e1', per_body_weight: true, level: 'recreational', target_value: 1.5, weight: 3, source: 'ai', source_note: 'Utkast', sex: 'any', age_min: null, age_max: null, status: 'draft' },
        { ability_key: 'vertical_jump_cm', exercise_id: null, per_body_weight: false, level: 'competitive', target_value: 50, weight: 4, source: 'research', source_note: null },
      ],
    })
  })

  it('sends nothing while a lift has no exercise or a target is not a number', () => {
    const bad = toItemInputs([
      { ...drafts()[0]!, exercise: null },
      { ...drafts()[1]!, target: 'femtio' },
    ])
    expect(bad).toEqual({ ok: false, errors: { a: 'exercise', b: 'target' } })
    expect(toItemInputs([{ ...drafts()[1]!, target: '' }])).toMatchObject({ ok: true, items: [{ target_value: null }] })
  })
})
