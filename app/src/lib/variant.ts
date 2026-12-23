import { useSyncExternalStore } from 'react'
import type { Variant } from '@/hooks/useSessions'
import type { SetTarget } from '@/hooks/useWorkouts'

export type { Variant }

/**
 * Which number of a pair ("60/42,5 kg") this person uses. The app does not know anybody's sex, so
 * both numbers are shown until the person picks one; the choice is remembered on the phone and can
 * be changed at any pair. Nothing is stored about the person — only the kilos they lifted.
 */
const KEY = 'fs.coach.variant'
const listeners = new Set<() => void>()
/** Private mode has no storage: the choice then lasts until the page closes. */
let memory: Variant | null = null

export function readVariant(): Variant | null {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'men' || v === 'women' ? v : memory
  } catch { return memory }
}

/** `null` = nobody has chosen (again). */
export function setVariant(v: Variant | null): void {
  memory = v
  try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY) } catch { /* private mode */ }
  listeners.forEach((l) => l())
}

/** The person's choice, or null while nobody has chosen. */
export function useVariant(): Variant | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, readVariant, () => null)
}

export const hasPair = (s: SetTarget): boolean => !!s.women && Object.keys(s.women).length > 0

/** The set with only the person's own number of each pair; unchanged (both numbers) while nobody has chosen. */
export function setForVariant(s: SetTarget, variant: Variant | null): SetTarget {
  if (!s.women || !variant) return s
  const { women, ...first } = s
  if (variant === 'men') return first
  const { kg, ...values } = women
  return { ...first, ...values, ...(kg !== undefined ? { load: { ...first.load, value: kg } } : {}) }
}
