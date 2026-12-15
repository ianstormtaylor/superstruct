import { describe, expect, it, vi } from 'vitest'
import {
  any,
  assert,
  create,
  defaulted,
  deprecated,
  dynamic,
  object,
  string,
} from '../src'

describe('deprecated', () => {
  it('does not log deprecated type if value is undefined', () => {
    const spy = vi.fn()
    expect(spy).not.toHaveBeenCalled()
    assert(undefined, deprecated(any(), spy))
    expect(spy).not.toHaveBeenCalled()
  })

  it('skips dynamic validation for an omitted deprecated property', () => {
    const product = object({ name: string() })
    const resolve = vi.fn((value: unknown) => {
      if (value === undefined) throw new Error('expected a product')
      return product
    })
    const log = vi.fn()
    const struct = object({ product: deprecated(dynamic(resolve), log) })

    assert({}, struct)
    expect(resolve).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()

    const present = { product: { name: 'Lamp' } }
    assert(present, struct)
    expect(log).toHaveBeenCalledOnce()
    expect(() => assert({ product: {} }, struct)).toThrow('product.name')
  })

  it('preserves defaults when creating a deprecated property', () => {
    const log = vi.fn()
    const struct = deprecated(defaulted(string(), 'fallback'), log)

    expect(create(undefined, struct)).toBe('fallback')
    expect(log).toHaveBeenCalledOnce()
  })

  it('logs deprecated type to passed function if value is present', () => {
    const spy = vi.fn()
    expect(spy).not.toHaveBeenCalled()
    assert('present', deprecated(any(), spy))
    expect(spy).toHaveBeenCalledOnce()
  })
})
