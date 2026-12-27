import { describe, expect, it } from 'vitest'
import { assert, create, is, number, record, string } from '../../src'

describe('record', () => {
  it('ignores inherited enumerable properties', () => {
    const value = Object.create({ inherited: 'not a number' })
    value.own = 1
    const S = record(string(), number())

    expect(is(value, S)).toBe(true)
    expect(() => assert(value, S)).not.toThrow()
    expect(create(value, S)).toStrictEqual({ own: 1 })
  })
})
