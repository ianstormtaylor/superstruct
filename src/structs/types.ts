import { Infer, Struct } from '../struct.js'
import {
  print,
  run,
  isObject,
  isNonArrayObject,
  ObjectSchema,
  ObjectType,
  AnyStruct,
  InferStructTuple,
  UnionToIntersection,
} from '../utils.js'
import {
  StructPlan,
  registerPlan,
  getPlan,
  hasPlanCoercer,
  hasPlanEntries,
  tryCoerceAndCheck,
  FAIL_SENTINEL,
  KIND_PRIMITIVE,
  KIND_OBJECT,
  KIND_TYPE,
  KIND_ARRAY,
  KIND_TUPLE,
  KIND_UNION,
  KIND_OPTIONAL,
  KIND_NULLABLE,
  KIND_STRING,
  KIND_NUMBER,
  KIND_INTEGER,
  KIND_BOOLEAN,
  KIND_LITERAL,
  KIND_ENUMS,
  KIND_ANY,
  KIND_NEVER,
} from '../fast.js'

function makePrimitive<T, S = null>(
  kind: number,
  typeName: string,
  schema: S,
  pred: (value: unknown) => boolean,
  errMsg: ((value: unknown) => string) | null
): Struct<T, S> {
  const s = new Struct<T, S>({
    type: typeName,
    schema,
    validator: errMsg
      ? (value) => pred(value) || errMsg(value)
      : (value) => pred(value),
  })
  const plan = new StructPlan(kind, s)
  plan.pred = pred
  plan.errMsg = errMsg
  registerPlan(s, plan)
  return s
}

/**
 * Ensure that any value passes validation.
 */

export function any(): Struct<any, null> {
  return makePrimitive(KIND_ANY, 'any', null, () => true, null)
}

/**
 * Ensure that a value is an array and that its elements are of a specific type.
 *
 * Note: If you omit the element struct, the arrays elements will not be
 * iterated at all. This can be helpful for cases where performance is critical,
 * and it is preferred to using `array(any())`.
 */

export function array<T extends Struct<any>>(Element: T): Struct<Infer<T>[], T>
export function array(): Struct<unknown[], undefined>
export function array<T extends Struct<any>>(Element?: T): any {
  const s = new Struct({
    type: 'array',
    schema: Element,
    *entries(value) {
      if (Element && Array.isArray(value)) {
        for (const [i, v] of value.entries()) {
          yield [i, v, Element]
        }
      }
    },
    coercer(value) {
      return Array.isArray(value) ? value.slice() : value
    },
    validator(value) {
      return (
        Array.isArray(value) ||
        `Expected an array value, but received: ${print(value)}`
      )
    },
  })
  const plan = new StructPlan(KIND_ARRAY, s)
  plan.hasCoercer = true
  plan.hasEntries = true
  plan.elem = Element ? getPlan(Element) : null
  registerPlan(s, plan)
  return s
}

/**
 * Ensure that a value is a bigint.
 */

export function bigint(): Struct<bigint, null> {
  return makePrimitive(
    KIND_PRIMITIVE,
    'bigint',
    null,
    (value) => typeof value === 'bigint',
    null
  )
}

/**
 * Ensure that a value is a boolean.
 */

export function boolean(): Struct<boolean, null> {
  return makePrimitive(
    KIND_BOOLEAN,
    'boolean',
    null,
    (value) => typeof value === 'boolean',
    null
  )
}

/**
 * Ensure that a value is a valid `Date`.
 *
 * Note: this also ensures that the value is *not* an invalid `Date` object,
 * which can occur when parsing a date fails but still returns a `Date`.
 */

export function date(): Struct<Date, null> {
  return makePrimitive(
    KIND_PRIMITIVE,
    'date',
    null,
    (value) => value instanceof Date && !isNaN(value.getTime()),
    (value) => `Expected a valid \`Date\` object, but received: ${print(value)}`
  )
}

/**
 * Ensure that a value is one of a set of potential values.
 *
 * Note: after creating the struct, you can access the definition of the
 * potential values as `struct.schema`.
 */

export function enums<U extends number, T extends readonly U[]>(
  values: T
): Struct<T[number], { [K in T[number]]: K }>
export function enums<U extends string, T extends readonly U[]>(
  values: T
): Struct<T[number], { [K in T[number]]: K }>
export function enums<U extends string | number, T extends readonly U[]>(
  values: T
): any {
  const schema: any = {}
  const description = values.map((v) => print(v)).join()

  for (const key of values) {
    schema[key] = key
  }

  const len = values.length
  const enumSet = len > 8 ? new Set<unknown>(values) : null
  const pred =
    enumSet !== null
      ? (value: unknown) => enumSet.has(value)
      : (value: unknown) => {
          for (let i = 0; i < len; i++) {
            if (values[i] === value) return true
          }
          return false
        }

  const s = new Struct({
    type: 'enums',
    schema,
    validator(value) {
      return (
        pred(value) ||
        `Expected one of \`${description}\`, but received: ${print(value)}`
      )
    },
  })
  const plan = new StructPlan(KIND_ENUMS, s)
  plan.enumVals = values
  plan.enumSet = enumSet
  plan.desc = description
  registerPlan(s, plan)
  return s
}

/**
 * Ensure that a value is a function.
 */

export function func(): Struct<Function, null> {
  return makePrimitive(
    KIND_PRIMITIVE,
    'func',
    null,
    (value) => typeof value === 'function',
    (value) => `Expected a function, but received: ${print(value)}`
  )
}

/**
 * Ensure that a value is an instance of a specific class.
 */

export function instance<T extends { new (...args: any): any }>(
  Class: T
): Struct<InstanceType<T>, null> {
  return makePrimitive(
    KIND_PRIMITIVE,
    'instance',
    null,
    (value) => value instanceof Class,
    (value) =>
      `Expected a \`${Class.name}\` instance, but received: ${print(value)}`
  )
}

/**
 * Ensure that a value is an integer.
 */

export function integer(): Struct<number, null> {
  return makePrimitive(
    KIND_INTEGER,
    'integer',
    null,
    (value) =>
      typeof value === 'number' && !isNaN(value) && Number.isInteger(value),
    (value) => `Expected an integer, but received: ${print(value)}`
  )
}

/**
 * Ensure that a value matches all of a set of types.
 */

export function intersection<A extends AnyStruct, B extends AnyStruct[]>(
  Structs: [A, ...B]
): Struct<Infer<A> & UnionToIntersection<InferStructTuple<B>[number]>, null> {
  return new Struct({
    type: 'intersection',
    schema: null,
    *entries(value, ctx) {
      for (const S of Structs) {
        yield* S.entries(value, ctx)
      }
    },
    *validator(value, ctx) {
      for (const S of Structs) {
        yield* S.validator(value, ctx)
      }
    },
    *refiner(value, ctx) {
      for (const S of Structs) {
        yield* S.refiner(value, ctx)
      }
    },
  })
}

/**
 * Ensure that a value is an exact value, using `===` for comparison.
 */

export function literal<T extends boolean>(constant: T): Struct<T, T>
export function literal<T extends number>(constant: T): Struct<T, T>
export function literal<T extends string>(constant: T): Struct<T, T>
export function literal<T>(constant: T): Struct<T, null>
export function literal<T>(constant: T): any {
  const description = print(constant)
  const t = typeof constant
  const s = new Struct({
    type: 'literal',
    schema:
      t === 'string' || t === 'number' || t === 'boolean' ? constant : null,
    validator(value) {
      return (
        value === constant ||
        `Expected the literal \`${description}\`, but received: ${print(value)}`
      )
    },
  })
  const plan = new StructPlan(KIND_LITERAL, s)
  plan.litVal = constant
  plan.desc = description
  registerPlan(s, plan)
  return s
}

/**
 * Ensure that a value is a `Map` object, and that its keys and values are of
 * specific types.
 */

export function map(): Struct<Map<unknown, unknown>, null>
export function map<K, V>(
  Key: Struct<K>,
  Value: Struct<V>
): Struct<Map<K, V>, null>
export function map<K, V>(Key?: Struct<K>, Value?: Struct<V>): any {
  return new Struct({
    type: 'map',
    schema: null,
    *entries(value) {
      if (Key && Value && value instanceof Map) {
        for (const [k, v] of value.entries()) {
          yield [k as string, k, Key]
          yield [k as string, v, Value]
        }
      }
    },
    coercer(value) {
      return value instanceof Map ? new Map(value) : value
    },
    validator(value) {
      return (
        value instanceof Map ||
        `Expected a \`Map\` object, but received: ${print(value)}`
      )
    },
  })
}

/**
 * Ensure that no value ever passes validation.
 */

export function never(): Struct<never, null> {
  return makePrimitive(KIND_NEVER, 'never', null, () => false, null)
}

/**
 * Augment an existing struct to allow `null` values.
 */

export function nullable<T, S>(struct: Struct<T, S>): Struct<T | null, S> {
  const hasCoercer = hasPlanCoercer(struct)
  const hasEntries = hasPlanEntries(struct)
  const s = new Struct<T | null, S>({
    type: struct.type,
    schema: struct.schema,
    coercer: hasCoercer ? struct.coercer : undefined,
    entries: hasEntries ? struct.entries : undefined,
    validator: (value, ctx) => value === null || struct.validator(value, ctx),
    refiner: (value, ctx) => value === null || struct.refiner(value, ctx),
  })
  const plan = new StructPlan(KIND_NULLABLE, s)
  plan.hasCoercer = hasCoercer
  plan.hasEntries = hasEntries
  plan.inner = getPlan(struct)
  registerPlan(s, plan)
  return s
}

/**
 * Ensure that a value is a number.
 */

export function number(): Struct<number, null> {
  return makePrimitive(
    KIND_NUMBER,
    'number',
    null,
    (value) => typeof value === 'number' && !isNaN(value),
    (value) => `Expected a number, but received: ${print(value)}`
  )
}

/**
 * Ensure that a value is an object, that is has a known set of properties,
 * and that its properties are of specific types.
 *
 * Note: Unrecognized properties will fail validation.
 */

export function object(): Struct<Record<string, unknown>, null>
export function object<S extends ObjectSchema>(
  schema: S
): Struct<ObjectType<S>, S>
export function object<S extends ObjectSchema>(schema?: S): any {
  const knowns = schema ? Object.keys(schema) : []
  const knownSet = schema ? new Set(knowns) : null
  const Never = never()
  const s = new Struct({
    type: 'object',
    schema: schema ? schema : null,
    *entries(value) {
      if (schema && isObject(value)) {
        const unknowns = new Set(Object.keys(value))

        for (const key of knowns) {
          unknowns.delete(key)
          yield [key, value[key], schema[key]]
        }

        for (const key of unknowns) {
          yield [key, value[key], Never]
        }
      }
    },
    validator(value) {
      return (
        isNonArrayObject(value) ||
        `Expected an object, but received: ${print(value)}`
      )
    },
    coercer(value, ctx) {
      if (!isNonArrayObject(value)) {
        return value
      }

      if (ctx.mask && schema && knownSet) {
        const masked: { [key: string]: any } = {}
        for (const key in value) {
          if (
            knownSet.has(key) &&
            Object.prototype.hasOwnProperty.call(value, key)
          ) {
            masked[key] = (value as any)[key]
          }
        }
        return masked
      }

      return { ...value }
    },
  })
  const plan = new StructPlan(KIND_OBJECT, s)
  plan.hasCoercer = true
  plan.hasEntries = true
  plan.keys = schema ? knowns : null
  plan.keyPlans = schema ? knowns.map((k) => getPlan(schema[k])) : null
  plan.keySet = knownSet
  plan.neverPlan = getPlan(Never as unknown as Struct<any, any>)
  registerPlan(s, plan)
  return s
}

/**
 * Augment a struct to allow `undefined` values.
 */

export function optional<T, S>(struct: Struct<T, S>): Struct<T | undefined, S> {
  const hasCoercer = hasPlanCoercer(struct)
  const hasEntries = hasPlanEntries(struct)
  const s = new Struct<T | undefined, S>({
    type: struct.type,
    schema: struct.schema,
    coercer: hasCoercer ? struct.coercer : undefined,
    entries: hasEntries ? struct.entries : undefined,
    validator: (value, ctx) =>
      value === undefined || struct.validator(value, ctx),
    refiner: (value, ctx) => value === undefined || struct.refiner(value, ctx),
  })
  const plan = new StructPlan(KIND_OPTIONAL, s)
  plan.hasCoercer = hasCoercer
  plan.hasEntries = hasEntries
  plan.inner = getPlan(struct)
  registerPlan(s, plan)
  return s
}

/**
 * Ensure that a value is an object with keys and values of specific types, but
 * without ensuring any specific shape of properties.
 *
 * Like TypeScript's `Record` utility.
 */

export function record<K extends string, V>(
  Key: Struct<K>,
  Value: Struct<V>
): Struct<Record<K, V>, null> {
  return new Struct({
    type: 'record',
    schema: null,
    *entries(value) {
      if (isObject(value)) {
        for (const k in value) {
          const v = value[k]
          yield [k, k, Key]
          yield [k, v, Value]
        }
      }
    },
    validator(value) {
      return (
        isNonArrayObject(value) ||
        `Expected an object, but received: ${print(value)}`
      )
    },
    coercer(value) {
      return isNonArrayObject(value) ? { ...value } : value
    },
  })
}

/**
 * Ensure that a value is a `RegExp`.
 *
 * Note: this does not test the value against the regular expression! For that
 * you need to use the `pattern()` refinement.
 */

export function regexp(): Struct<RegExp, null> {
  return makePrimitive(
    KIND_PRIMITIVE,
    'regexp',
    null,
    (value) => value instanceof RegExp,
    null
  )
}

/**
 * Ensure that a value is a `Set` object, and that its elements are of a
 * specific type.
 */

export function set(): Struct<Set<unknown>, null>
export function set<T>(Element: Struct<T>): Struct<Set<T>, null>
export function set<T>(Element?: Struct<T>): any {
  return new Struct({
    type: 'set',
    schema: null,
    *entries(value) {
      if (Element && value instanceof Set) {
        for (const v of value) {
          yield [v as string, v, Element]
        }
      }
    },
    coercer(value) {
      return value instanceof Set ? new Set(value) : value
    },
    validator(value) {
      return (
        value instanceof Set ||
        `Expected a \`Set\` object, but received: ${print(value)}`
      )
    },
  })
}

/**
 * Ensure that a value is a string.
 */

export function string(): Struct<string, null> {
  return makePrimitive(
    KIND_STRING,
    'string',
    null,
    (value) => typeof value === 'string',
    (value) => `Expected a string, but received: ${print(value)}`
  )
}

/**
 * Ensure that a value is a tuple of a specific length, and that each of its
 * elements is of a specific type.
 */

export function tuple<A extends AnyStruct, B extends AnyStruct[]>(
  Structs: [A, ...B]
): Struct<[Infer<A>, ...InferStructTuple<B>], null> {
  const Never = never()

  const s = new Struct<[Infer<A>, ...InferStructTuple<B>], null>({
    type: 'tuple',
    schema: null,
    *entries(value) {
      if (Array.isArray(value)) {
        const length = Math.max(Structs.length, value.length)

        for (let i = 0; i < length; i++) {
          yield [i, value[i], Structs[i] || Never]
        }
      }
    },
    validator(value) {
      return (
        Array.isArray(value) ||
        `Expected an array, but received: ${print(value)}`
      )
    },
    coercer(value) {
      return Array.isArray(value) ? value.slice() : value
    },
  })
  const plan = new StructPlan(KIND_TUPLE, s)
  plan.hasCoercer = true
  plan.hasEntries = true
  plan.plans = Structs.map((st) => getPlan(st))
  plan.neverPlan = getPlan(Never as unknown as Struct<any, any>)
  registerPlan(s, plan)
  return s
}

/**
 * Ensure that a value has a set of known properties of specific types.
 *
 * Note: Unrecognized properties are allowed and untouched. This is similar to
 * how TypeScript's structural typing works.
 */

export function type<S extends ObjectSchema>(
  schema: S
): Struct<ObjectType<S>, S> {
  const keys = Object.keys(schema)
  const s = new Struct<ObjectType<S>, S>({
    type: 'type',
    schema,
    *entries(value) {
      if (isObject(value)) {
        for (const k of keys) {
          yield [k, value[k], schema[k]]
        }
      }
    },
    validator(value) {
      return (
        isNonArrayObject(value) ||
        `Expected an object, but received: ${print(value)}`
      )
    },
    coercer(value) {
      return isNonArrayObject(value) ? { ...value } : value
    },
  })
  const plan = new StructPlan(KIND_TYPE, s)
  plan.hasCoercer = true
  plan.hasEntries = true
  plan.keys = keys
  plan.keyPlans = keys.map((k) => getPlan(schema[k]))
  registerPlan(s, plan)
  return s
}

/**
 * Ensure that a value matches one of a set of types.
 */

export function union<A extends AnyStruct, B extends AnyStruct[]>(
  Structs: [A, ...B]
): Struct<Infer<A> | InferStructTuple<B>[number], null> {
  const description = Structs.map((st) => st.type).join(' | ')
  const s = new Struct<Infer<A> | InferStructTuple<B>[number], null>({
    type: 'union',
    schema: null,
    coercer(value, ctx) {
      for (let i = 0; i < Structs.length; i++) {
        const coerced = tryCoerceAndCheck(value, Structs[i], ctx.mask === true)
        if (coerced !== FAIL_SENTINEL) {
          return coerced
        }
      }

      return value
    },
    validator(value, ctx) {
      const failures = []

      for (const S of Structs) {
        const [...tuples] = run(value, S, ctx)
        const [first] = tuples

        if (!first[0]) {
          return []
        } else {
          for (const [failure] of tuples) {
            if (failure) {
              failures.push(failure)
            }
          }
        }
      }

      return [
        `Expected the value to satisfy a union of \`${description}\`, but received: ${print(
          value
        )}`,
        ...failures,
      ]
    },
  })
  const plan = new StructPlan(KIND_UNION, s)
  plan.hasCoercer = true
  plan.plans = Structs.map((st) => getPlan(st))
  plan.desc = description
  registerPlan(s, plan)
  return s
}

/**
 * Ensure that any value passes validation, without widening its type to `any`.
 */

export function unknown(): Struct<unknown, null> {
  return makePrimitive(KIND_ANY, 'unknown', null, () => true, null)
}
