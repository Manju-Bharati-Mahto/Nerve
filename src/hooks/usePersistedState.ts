/**
 * useState that survives a page refresh: the value is kept in localStorage,
 * per signed-in person, so a filter somebody set stays set when they reload
 * or come back to the page — and one person's filters never show up for the
 * next person signing in on the same browser.
 *
 *   const [status, setStatus] = usePersistedState('outreach.campaigns.status', '')
 *
 * `override`: a value that must win over what was saved — a link that
 * carries its own filter (?filter=idle from an alert, for instance). It is
 * applied when the page opens and then saved like any other choice.
 *
 * `isValid`: rejects a saved value that no longer makes sense (a stale enum,
 * a wrong shape) so the default is used instead of a broken filter.
 */
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useAuth } from '@/hooks/useAuth'

const PREFIX = 'nerve:ui'

export function persistedKey(userId: string | null | undefined, key: string): string {
  return `${PREFIX}:${userId ?? 'anon'}:${key}`
}

function read<T>(storageKey: string, fallback: T, isValid?: (v: unknown) => v is T): T {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (raw == null) return fallback
    const parsed = JSON.parse(raw) as unknown
    if (isValid) return isValid(parsed) ? parsed : fallback
    // Without a validator, at least insist on the same kind of value as the default.
    if (parsed === null || typeof parsed !== typeof fallback) return fallback
    if (Array.isArray(fallback) !== Array.isArray(parsed)) return fallback
    return parsed as T
  } catch {
    return fallback
  }
}

function write(storageKey: string, value: unknown) {
  try { window.localStorage.setItem(storageKey, JSON.stringify(value)) } catch { /* storage full or blocked — the filter just won't persist */ }
}

export function usePersistedState<T>(
  key: string,
  initial: T | (() => T),
  opts: { override?: T | null; isValid?: (v: unknown) => v is T } = {},
): [T, Dispatch<SetStateAction<T>>] {
  const { user } = useAuth()
  const storageKey = persistedKey(user?.id, key)
  const fallback = useRef<T>(typeof initial === 'function' ? (initial as () => T)() : initial).current
  const { override, isValid } = opts

  const [value, setValue] = useState<T>(() =>
    override != null ? override : read(storageKey, fallback, isValid))

  /* The person can become known after the page mounted, or change (a shared
     browser): load whatever that person last chose. */
  const loadedFor = useRef(storageKey)
  useEffect(() => {
    if (loadedFor.current === storageKey) return
    loadedFor.current = storageKey
    setValue(read(storageKey, fallback, isValid))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey])

  // An override (a filter in the link) is a choice like any other: remember it.
  useEffect(() => {
    if (override != null) write(storageKey, override)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const set = useCallback<Dispatch<SetStateAction<T>>>(next => {
    setValue(prev => {
      const v = typeof next === 'function' ? (next as (p: T) => T)(prev) : next
      write(loadedFor.current, v)
      return v
    })
  }, [])

  return [value, set]
}
