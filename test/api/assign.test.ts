import { describe, expect, it } from 'vitest'
import { assign, number, object, refine, string } from '../../src'

describe('assign', () => {
  it('preserves refiners from assigned structs', () => {
    const positive = refine(
      object({ value: number() }),
      'positive',
      (value) => value.value > 0
    )
    const combined = assign(positive, object({ label: string() }))

    expect(combined.is({ value: 1, label: 'ok' })).toBe(true)
    expect(combined.is({ value: 0, label: 'ok' })).toBe(false)
  })
})
