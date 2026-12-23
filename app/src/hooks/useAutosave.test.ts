import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useAutosave } from './useAutosave'

describe('useAutosave', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('debounces rapid schedules into one save carrying the latest payload', async () => {
    let draft = 'a'
    const save = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() => useAutosave({ serialize: () => draft, save, delayMs: 1000 }))
    expect(result.current.status).toBe('saved')
    act(() => { draft = 'ab'; result.current.schedule() })
    act(() => { draft = 'abc'; result.current.schedule() })
    expect(result.current.status).toBe('saving')
    await act(async () => { await vi.advanceTimersByTimeAsync(1100) })
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith('abc')
    expect(result.current.status).toBe('saved')
  })

  it('coalesces changes made during an in-flight save into exactly one follow-up save', async () => {
    let draft = 'a'
    let release!: () => void
    const save = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((r) => { release = r }))
      .mockResolvedValue(undefined)
    const { result } = renderHook(() => useAutosave({ serialize: () => draft, save, delayMs: 1000 }))
    act(() => { draft = 'b'; void result.current.flush() })
    expect(save).toHaveBeenCalledTimes(1)
    act(() => { draft = 'c'; void result.current.flush() })
    act(() => { draft = 'd'; void result.current.flush() })
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(1) })
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith('d')
    expect(result.current.status).toBe('saved')
  })

  it('skips the write when the payload equals the last saved payload (initial seed)', async () => {
    let draft = { name: 'X' }
    const save = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() => useAutosave({ serialize: () => draft, save, delayMs: 1000, initial: { name: 'X' } }))
    act(() => { draft = { name: 'X' }; result.current.schedule() })
    await act(async () => { await vi.advanceTimersByTimeAsync(1100) })
    expect(save).not.toHaveBeenCalled()
    expect(result.current.status).toBe('saved')
  })

  it('an invalid draft (serialize → null) is never written and reports "invalid" until fixed', async () => {
    let draft: string | null = null
    const save = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() => useAutosave({ serialize: () => draft, save, delayMs: 1000 }))
    act(() => { result.current.schedule() })
    await act(async () => { await vi.advanceTimersByTimeAsync(1100) })
    expect(save).not.toHaveBeenCalled()
    expect(result.current.status).toBe('invalid')
    act(() => { draft = 'fixed'; result.current.schedule() })
    await act(async () => { await vi.advanceTimersByTimeAsync(1100) })
    expect(save).toHaveBeenCalledWith('fixed')
    expect(result.current.status).toBe('saved')
  })

  it('a failed save reports "error", keeps the draft dirty, and retry() re-runs it', async () => {
    let draft = 'a'
    const save = vi.fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(undefined)
    const { result } = renderHook(() => useAutosave({ serialize: () => draft, save, delayMs: 1000 }))
    act(() => { draft = 'b'; result.current.schedule() })
    await act(async () => { await vi.advanceTimersByTimeAsync(1100) })
    expect(result.current.status).toBe('error')
    act(() => { result.current.retry() })
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(save).toHaveBeenCalledTimes(2)
    expect(result.current.status).toBe('saved')
  })

  it('unmount flushes a dirty draft (the drill-into-another-editor case)', async () => {
    const draft = 'edited'
    const save = vi.fn().mockResolvedValue(undefined)
    const { result, unmount } = renderHook(() => useAutosave({ serialize: () => draft, save, delayMs: 60000 }))
    act(() => { result.current.schedule() })
    expect(save).not.toHaveBeenCalled()
    unmount()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith('edited')
  })

  it('a text edit made while a save runs stays unsaved: the chip does not say "saved" and leaving writes it', async () => {
    let draft = 'a'
    let release!: () => void
    const save = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((r) => { release = r }))
      .mockResolvedValue(undefined)
    const { result, unmount } = renderHook(() => useAutosave({ serialize: () => draft, save, delayMs: 2000 }))
    act(() => { draft = 'b'; void result.current.flush() })
    act(() => { draft = 'c'; result.current.schedule() })
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(1) })
    expect(save).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('saving')
    unmount()
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith('c')
  })

  it('a draft that became invalid while a save ran still reads "invalid" afterwards', async () => {
    let draft: string | null = 'a'
    let release!: () => void
    const save = vi.fn().mockImplementationOnce(() => new Promise<void>((r) => { release = r }))
    const { result } = renderHook(() => useAutosave({ serialize: () => draft, save, delayMs: 2000 }))
    act(() => { draft = 'b'; void result.current.flush() })
    act(() => { draft = null; result.current.schedule() })
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(1) })
    expect(result.current.status).toBe('invalid')
  })

  it('a structural change whose save failed is tried again on leaving', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined)
    const { result, unmount } = renderHook(() => useAutosave({ serialize: () => 'removed a row', save }))
    await act(async () => { await result.current.flush() })
    expect(result.current.status).toBe('error')
    unmount()
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('reseed from inside a save counts: the ids the server gave a new row are not written back', async () => {
    let draft = { id: '', name: 'X' }
    const save = vi.fn()
    const { result } = renderHook(() => {
      const engine = useAutosave({ serialize: () => draft, save: async (p: typeof draft) => { save(p); draft = { ...draft, id: 'r1' }; engine.reseed(draft) } })
      return engine
    })
    await act(async () => { await result.current.flush() })
    await act(async () => { await result.current.flush() })
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('isClean: only when nothing here is unsaved, invalid or on its way', async () => {
    let draft: string | null = 'a'
    let release!: () => void
    const save = vi.fn().mockImplementationOnce(() => new Promise<void>((r) => { release = r }))
    const { result } = renderHook(() => useAutosave({ serialize: () => draft, save, delayMs: 1000, initial: 'a' }))
    expect(result.current.isClean()).toBe(true)
    act(() => { draft = 'b'; result.current.schedule() })
    expect(result.current.isClean()).toBe(false)
    await act(async () => { await vi.advanceTimersByTimeAsync(1100) })
    expect(result.current.isClean()).toBe(false) // in flight
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(1) })
    expect(result.current.isClean()).toBe(true)
    draft = null
    expect(result.current.isClean()).toBe(false)
  })
})
