import { describe, expect, it } from 'vitest'
import { barPlace } from './target-bar'

describe('barPlace — the requirement is the middle of the bar', () => {
  it('on the requirement is the middle; under is left, over is right', () => {
    expect(barPlace(40, 40, 'higher', 100).pos).toBe(0.5)
    expect(barPlace(30, 40, 'higher', 100).pos).toBeLessThan(0.5)
    expect(barPlace(50, 40, 'higher', 100).pos).toBeGreaterThan(0.5)
  })
  it('lower is better (a sprint time): a faster time lands right of the requirement', () => {
    expect(barPlace(3.0, 3.2, 'lower', 8).pos).toBeGreaterThan(0.5)
    expect(barPlace(3.5, 3.2, 'lower', 8).off).toBeLessThan(0)
  })
  it('far off stays inside the bar', () => {
    expect(barPlace(1, 100, 'higher', 100).pos).toBeCloseTo(0.04)
    expect(barPlace(1000, 100, 'higher', 100).pos).toBeCloseTo(0.96)
  })
  it('a requirement of 0 measures against a quarter of the span', () => {
    const p = barPlace(-5, 0, 'higher', 90)
    expect(p.off).toBeCloseTo(-5 / 22.5)
    expect(p.pos).toBeLessThan(0.5)
  })
})
