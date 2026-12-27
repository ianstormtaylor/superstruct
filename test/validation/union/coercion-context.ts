import { coerce, object, string, union, unknown } from '../../../src'

const Value = coerce(string(), unknown(), (_, ctx) => {
  const parent = ctx.branch[ctx.branch.length - 2] as { value?: string }
  return `${ctx.path.join('.')}:${parent?.value}`
})

export const Struct = object({ value: union([Value]) })

export const data = { value: 'input' }

export const output = { value: 'value:input' }

export const create = true
