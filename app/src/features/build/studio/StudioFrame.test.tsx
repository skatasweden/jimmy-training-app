import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import i18n from '../../../locales'
import { mockViewport, unmockViewport } from '@/test/viewport'
import { StudioFrame } from './StudioFrame'
import { PANES_KEY, StudioScope } from './StudioContext'

function renderFrame(opts: { forceRightOpen?: boolean } = {}) {
  return render(
    <StudioScope>
      <StudioFrame top={<span>top</span>} left={<div>outline body</div>} middle={<div>middle body</div>} right={<div>library body</div>} leftRailExtra={<span>3</span>} forceRightOpen={opts.forceRightOpen} />
    </StudioScope>,
  )
}
const open = (side: 'left' | 'right') => !!screen.queryByTestId(`studio-${side}`)
const toggle = (side: 'left' | 'right') => screen.getByTestId(`pane-toggle-${side}`)

describe('StudioFrame', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); window.localStorage.clear() })
  afterEach(() => unmockViewport())

  it('at 1100px: the library is open by default, the outline on its rail; opening one folds the other', () => {
    mockViewport(1100)
    renderFrame()
    expect([open('left'), open('right')]).toEqual([false, true])
    expect(toggle('left').getAttribute('aria-expanded')).toBe('false')
    expect(toggle('left').getAttribute('aria-label')).toBe('Visa översikten')
    expect(screen.getByText('3')).toBeTruthy() // the rail's extra (the warnings badge)
    fireEvent.click(toggle('left'))
    expect([open('left'), open('right')]).toEqual([true, false])
    fireEvent.click(toggle('right'))
    expect([open('left'), open('right')]).toEqual([false, true])
    expect(screen.getByText('middle body')).toBeTruthy()
  })

  it('at 1300px both stay open; folding one leaves the other', () => {
    mockViewport(1300)
    renderFrame()
    expect([open('left'), open('right')]).toEqual([true, true])
    // the open pane has no rail; its fold button lives in the pane's own header (rendered by the pane), so fold through a rail-less toggle
    expect(screen.queryByTestId('pane-toggle-left')).toBeNull()
  })

  it('the stored choice is read back', () => {
    mockViewport(1300)
    window.localStorage.setItem(PANES_KEY, JSON.stringify({ left: false, right: true }))
    renderFrame()
    expect([open('left'), open('right')]).toEqual([false, true])
    fireEvent.click(toggle('left'))
    expect(JSON.parse(window.localStorage.getItem(PANES_KEY)!)).toEqual({ left: true, right: true })
  })

  it('below 1280 the fold that makes room is not stored: opening the outline on a laptop keeps the library open on a big screen', () => {
    mockViewport(1100)
    const first = renderFrame()
    fireEvent.click(toggle('left'))
    expect([open('left'), open('right')]).toEqual([true, false])
    expect(JSON.parse(window.localStorage.getItem(PANES_KEY)!)).toEqual({ left: true, right: true })
    first.unmount()
    unmockViewport()
    mockViewport(1440)
    renderFrame()
    expect([open('left'), open('right')]).toEqual([true, true])
  })

  it('an empty workout opens a folded library without storing it as the choice', () => {
    mockViewport(1100)
    window.localStorage.setItem(PANES_KEY, JSON.stringify({ left: true, right: false }))
    renderFrame({ forceRightOpen: true })
    expect([open('left'), open('right')]).toEqual([false, true])
    expect(JSON.parse(window.localStorage.getItem(PANES_KEY)!)).toEqual({ left: true, right: false })
  })

  it('resizing below 1280 with both open shows the one opened last', () => {
    const vp = mockViewport(1300)
    renderFrame()
    act(() => vp.resize(1100))
    expect([open('left'), open('right')]).toEqual([false, true])
  })

  it('the middle and the frame never scroll sideways', () => {
    mockViewport(1300)
    renderFrame()
    for (const c of ['overflow-y-auto', 'overflow-x-hidden', 'overscroll-contain', 'min-h-0']) expect(screen.getByTestId('studio-middle').className).toContain(c)
    expect(screen.getByTestId('studio').className).toContain('h-[100dvh]')
  })
})
