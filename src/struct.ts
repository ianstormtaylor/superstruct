import { toFailures, StructSchema } from './utils.js'
import { StructError, Failure } from './error.js'
import { registerCustomPlan, checkIsRoot, validateDirect } from './fast.js'

const EMPTY_LIST: any[] = []
const IDENTITY_COERCER = (value: unknown) => value
const EMPTY_ENTRIES = () => EMPTY_LIST
const EMPTY_FAILURES = () => EMPTY_LIST

/**
 * `Struct` objects encapsulate the validation logic for a specific type of
 * values. Once constructed, you use the `assert`, `is` or `validate` helpers to
 * validate unknown input data against the struct.
 */

export class Struct<T = unknown, S = unknown> {
  readonly TYPE!: T
  type: string
  schema: S
  coercer: (value: unknown, context: Context) => unknown
  validator: (value: unknown, context: Context) => Iterable<Failure>
  refiner: (value: T, context: Context) => Iterable<Failure>
  entries: (
    value: unknown,
    context: Context
  ) => Iterable<[string | number, unknown, Struct<any> | Struct<never>]>

  constructor(props: {
    type: string
    schema: S
    coercer?: Coercer
    validator?: Validator
    refiner?: Refiner<T>
    entries?: Struct<T, S>['entries']
  }) {
    const { type, schema, validator, refiner, coercer, entries } = props

    this.type = type
    this.schema = schema
    this.entries = entries ?? EMPTY_ENTRIES
    this.coercer = coercer ?? IDENTITY_COERCER

    this.validator = validator
      ? (value, context) => {
          const result = validator(value, context)
          return toFailures(result, context, this, value)
        }
      : EMPTY_FAILURES

    this.refiner = refiner
      ? (value, context) => {
          const result = refiner(value, context)
          return toFailures(result, context, this, value)
        }
      : EMPTY_FAILURES

    registerCustomPlan(
      this,
      coercer !== undefined && coercer !== IDENTITY_COERCER,
      entries !== undefined && entries !== EMPTY_ENTRIES,
      validator ?? null,
      refiner ?? null
    )
  }

  /**
   * Assert that a value passes the struct's validation, throwing if it doesn't.
   */

  assert(value: unknown, message?: string): asserts value is T {
    return assert(value, this, message)
  }

  /**
   * Create a value with the struct's coercion logic, then validate it.
   */

  create(value: unknown, message?: string): T {
    return create(value, this, message)
  }

  /**
   * Check if a value passes the struct's validation.
   */

  is(value: unknown): value is T {
    return is(value, this)
  }

  /**
   * Mask a value, coercing and validating it, but returning only the subset of
   * properties defined by the struct's schema. Masking applies recursively to
   * props of `object` structs only.
   */

  mask(value: unknown, message?: string): T {
    return mask(value, this, message)
  }

  /**
   * Validate a value with the struct's validation logic, returning a tuple
   * representing the result.
   *
   * You may optionally pass `true` for the `coerce` argument to coerce
   * the value before attempting to validate it. If you do, the result will
   * contain the coerced result when successful. Also, `mask` will turn on
   * masking of the unknown `object` props recursively if passed.
   */

  validate(
    value: unknown,
    options: {
      coerce?: boolean
      mask?: boolean
      message?: string
    } = {}
  ): [StructError, undefined] | [undefined, T] {
    return validate(value, this, options)
  }
}

/**
 * Assert that a value passes a struct, throwing if it doesn't.
 */

export function assert<T, S>(
  value: unknown,
  struct: Struct<T, S>,
  message?: string
): asserts value is T {
  const result = validateDirect(value, struct, false, false, message)

  if (result[0]) {
    throw result[0]
  }
}

/**
 * Create a value with the coercion logic of struct and validate it.
 */

export function create<T, S>(
  value: unknown,
  struct: Struct<T, S>,
  message?: string
): T {
  const result = validateDirect(value, struct, true, false, message)

  if (result[0]) {
    throw result[0]
  } else {
    return result[1]
  }
}

/**
 * Mask a value, returning only the subset of properties defined by a struct.
 */

export function mask<T, S>(
  value: unknown,
  struct: Struct<T, S>,
  message?: string
): T {
  const result = validateDirect(value, struct, true, true, message)

  if (result[0]) {
    throw result[0]
  } else {
    return result[1]
  }
}

/**
 * Check if a value passes a struct.
 */

export function is<T, S>(value: unknown, struct: Struct<T, S>): value is T {
  return checkIsRoot(value, struct)
}

/**
 * Validate a value against a struct, returning an error if invalid, or the
 * value (with potential coercion) if valid.
 */

export function validate<T, S>(
  value: unknown,
  struct: Struct<T, S>,
  options: {
    coerce?: boolean
    mask?: boolean
    message?: string
  } = {}
): [StructError, undefined] | [undefined, T] {
  return validateDirect(
    value,
    struct,
    options.coerce === true,
    options.mask === true,
    options.message
  )
}

/**
 * A `Context` contains information about the current location of the
 * validation inside the initial input value. It also carries `mask`
 * since it's a run-time flag determining how the validation was invoked
 * (via `mask()` or via `validate()`), plus it applies recursively
 * to all of the nested structs.
 */

export type Context = {
  branch: Array<any>
  path: Array<any>
  mask?: boolean
}

/**
 * A type utility to extract the type from a `Struct` class.
 */

export type Infer<T extends Struct<any, any>> = T['TYPE']

/**
 * A type utility to describe that a struct represents a TypeScript type.
 */

export type Describe<T> = Struct<T, StructSchema<T>>

/**
 * A `Result` is returned from validation functions.
 */

export type Result =
  | boolean
  | string
  | Partial<Failure>
  | Iterable<boolean | string | Partial<Failure>>

/**
 * A `Coercer` takes an unknown value and optionally coerces it.
 */

export type Coercer<T = unknown> = (value: T, context: Context) => unknown

/**
 * A `Validator` takes an unknown value and validates it.
 */

export type Validator = (value: unknown, context: Context) => Result

/**
 * A `Refiner` takes a value of a known type and validates it against a further
 * constraint.
 */

export type Refiner<T> = (value: T, context: Context) => Result
