import { describe, expect, it } from 'vitest'
import {
  array,
  coerce,
  create,
  map,
  number,
  object,
  record,
  set,
  string,
  Struct,
  tuple,
  type,
  union,
} from '../src'

describe('collection coercion', () => {
  const cases: [string, Struct<any, any>, unknown][] = [
    ['array', array(number()), [1, 2]],
    ['array without elements', array(), [1, 2]],
    ['tuple', tuple([string(), number()]), ['a', 1]],
    ['object', object({ a: number() }), { a: 1 }],
    ['object without a schema', object(), { a: 1 }],
    ['type', type({ a: number() }), { a: 1, b: 2 }],
    ['record', record(string(), number()), { a: 1 }],
    ['map', map(string(), number()), new Map([['a', 1]])],
    ['map without entries', map(), new Map([['a', 1]])],
    ['set', set(number()), new Set([1, 2])],
    ['set without elements', set(), new Set([1, 2])],
    ['union', union([array(number()), string()]), [1, 2]],
  ]

  for (const [name, struct, data] of cases) {
    it(`copies ${name} data even when its values require no coercion`, () => {
      const result = create(data, struct)

      expect(result).toStrictEqual(data)
      expect(result).not.toBe(data)
    })
  }

  it('copies declared nested collections before coercing their values', () => {
    const data = { items: [{ count: '2' }] }
    const schema = object({
      items: array(object({ count: coerce(number(), string(), Number) })),
    })

    const result = create(data, schema)

    expect(result).toStrictEqual({ items: [{ count: 2 }] })
    expect(result).not.toBe(data)
    expect(result.items).not.toBe(data.items)
    expect(result.items[0]).not.toBe(data.items[0])
    expect(data).toStrictEqual({ items: [{ count: '2' }] })
  })
})
