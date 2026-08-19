import { describe, it, expect } from 'vitest'
import {
  applyLifecycleToDocument, lifecycleHeaderFields, lifecycleOf, MIN_DEPRECATION_WINDOW_DAYS, toHttpDate, toSfDate,
  validateLifecycle, V1_ROUTES, versionLifecycle, type V1RouteEntry, VENDOR_EXT,
} from '../../server/api-v1/openapi'

/** Slice 8 D15 — the lifecycle state machine over V1_ROUTES (OWASP API9). */
describe('api-v1 lifecycle', () => {
  it('the real inventory + version lifecycle are valid (nothing non-active today)', () => {
    expect(validateLifecycle()).toEqual([])
    expect(versionLifecycle().status).toBe('active')
    expect(V1_ROUTES.every((r) => !r.lifecycle || r.lifecycle.status === 'active')).toBe(true)
  })

  it('lifecycleOf resolves :param segments and defaults to active', () => {
    expect(lifecycleOf('GET', '/exercises/8f1f1e1e-1111-4111-8111-111111111111').status).toBe('active')
    expect(lifecycleOf('GET', '/nope').status).toBe('active')
  })

  it('a route may never jump active → retired; sunset needs ≥ 90 days; retired needs an elapsed sunset', () => {
    const base = { method: 'get', path: '/x', summary: 'x', response: { schema: 'Me' } } as V1RouteEntry
    const now = Date.parse('2026-08-19T00:00:00Z')
    expect(validateLifecycle([{ ...base, lifecycle: { status: 'retired', sunset_at: '2026-01-01' } }], { status: 'active' }, now)).toHaveLength(1)
    expect(validateLifecycle([{ ...base, lifecycle: { status: 'sunset', deprecated_at: '2026-01-01', sunset_at: '2026-02-01' } }], { status: 'active' }, now)[0]).toContain(String(MIN_DEPRECATION_WINDOW_DAYS))
    expect(validateLifecycle([{ ...base, lifecycle: { status: 'retired', deprecated_at: '2026-01-01', sunset_at: '2026-12-31' } }], { status: 'active' }, now)[0]).toContain('still in the future')
    expect(validateLifecycle([{ ...base, lifecycle: { status: 'deprecated', deprecated_at: '2026-01-01' } }], { status: 'active' }, now)).toEqual([])
    expect(validateLifecycle([{ ...base, lifecycle: { status: 'retired', deprecated_at: '2026-01-01', sunset_at: '2026-05-01' } }], { status: 'active' }, now)).toEqual([])
    expect(validateLifecycle([], { status: 'deprecated' }, now)).toHaveLength(1)
  })

  it('headers: RFC 9745 Deprecation (@unix), RFC 8594 Sunset (HTTP-date), RFC 5829 Link; active emits nothing', () => {
    expect(lifecycleHeaderFields({ status: 'active' })).toEqual({})
    const h = lifecycleHeaderFields({ status: 'deprecated', deprecated_at: '2026-01-01T00:00:00Z', sunset_at: '2026-06-01T00:00:00Z', successor: '/v2/x' })
    expect(h.Deprecation).toBe(toSfDate('2026-01-01T00:00:00Z'))
    expect(h.Deprecation).toMatch(/^@\d+$/)
    expect(h.Sunset).toBe(toHttpDate('2026-06-01T00:00:00Z'))
    expect(h.Sunset).toContain('GMT')
    expect(h.Link).toBe('</v2/x>; rel="successor-version"')
    expect(toSfDate('garbage')).toBeNull()
  })

  it('applyLifecycleToDocument: retired paths vanish, deprecated are flagged, all-active is a no-op', () => {
    const mk = () => ({ paths: { '/a': { get: {} as Record<string, unknown> }, '/b': { get: {} as Record<string, unknown>, post: {} as Record<string, unknown> } } })
    const routes: V1RouteEntry[] = [
      { method: 'get', path: '/a', summary: '', response: { schema: 'Me' }, lifecycle: { status: 'retired', deprecated_at: '2025-01-01', sunset_at: '2025-06-01' } },
      { method: 'get', path: '/b', summary: '', response: { schema: 'Me' }, lifecycle: { status: 'deprecated', deprecated_at: '2026-01-01' } },
      { method: 'post', path: '/b', summary: '', response: { schema: 'Me' } },
    ]
    const doc = mk() as { paths: Record<string, Record<string, unknown>>; [VENDOR_EXT]?: Record<string, unknown> }
    applyLifecycleToDocument(doc, routes, { status: 'active' })
    expect(doc.paths['/a']).toBeUndefined()
    expect((doc.paths['/b'].get as { deprecated?: boolean }).deprecated).toBe(true)
    expect(doc.paths['/b'].post).toEqual({})
    expect((doc[VENDOR_EXT] as { lifecycle: { routes: unknown[] } }).lifecycle.routes).toHaveLength(2)

    const untouched = mk() as { paths: Record<string, Record<string, unknown>>; [VENDOR_EXT]?: Record<string, unknown> }
    applyLifecycleToDocument(untouched, [routes[2]], { status: 'active' })
    expect(untouched).toEqual(mk())
  })
})
