import { coerce, map, number, string } from '../../../src'

export const Struct = map(coerce(number(), string(), Number), string())

export const data = new Map([['1', 'value']])

export const output = new Map([[1, 'value']])

export const create = true
