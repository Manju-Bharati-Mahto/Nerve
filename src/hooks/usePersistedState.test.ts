import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePersistedState } from './usePersistedState'

const auth = { user: { id: 'u1' } as { id: string } | null }
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }))

// A plain in-memory Storage: the runner's global localStorage is not a usable one.
let mem = new Map<string, string>()
beforeEach(() => {
  mem = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
    removeItem: (k: string) => { mem.delete(k) },
    clear: () => mem.clear(),
  })
})
afterEach(() => { vi.unstubAllGlobals(); auth.user = { id: 'u1' } })

describe('usePersistedState — filters survive a refresh', () => {
  it('restores the last choice after a remount (a page refresh)', () => {
    const first = renderHook(() => usePersistedState('t.status', 'all'))
    act(() => first.result.current[1]('idle'))
    first.unmount()
    const again = renderHook(() => usePersistedState('t.status', 'all'))
    expect(again.result.current[0]).toBe('idle')
  })

  it('keeps each person\'s filters apart on a shared browser', () => {
    const a = renderHook(() => usePersistedState('t.state', ''))
    act(() => a.result.current[1]('Gujarat'))
    a.unmount()
    auth.user = { id: 'u2' }
    expect(renderHook(() => usePersistedState('t.state', '')).result.current[0]).toBe('')
  })

  it('lets a filter carried in the link win, and remembers it', () => {
    const a = renderHook(() => usePersistedState('t.f', 'all'))
    act(() => a.result.current[1]('over-used'))
    a.unmount()
    const linked = renderHook(() => usePersistedState('t.f', 'all', { override: 'idle' }))
    expect(linked.result.current[0]).toBe('idle')
    linked.unmount()
    expect(renderHook(() => usePersistedState('t.f', 'all')).result.current[0]).toBe('idle')
  })

  it('ignores a saved value of the wrong shape', () => {
    window.localStorage.setItem('nerve:ui:u1:t.sort', JSON.stringify('oops'))
    const { result } = renderHook(() => usePersistedState('t.sort', { key: 'handle', dir: 'asc' }))
    expect(result.current[0]).toEqual({ key: 'handle', dir: 'asc' })
  })
})
