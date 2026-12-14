import type {
  Struct,
  Context,
  Result,
  Coercer,
  Validator,
  Refiner,
} from './struct.js'
import { createStructError } from './error.js'
import type { StructError, Failure } from './error.js'
import { isObject, isNonArrayObject, isPlainObject, print } from './utils.js'

export const KIND_CUSTOM = 0
export const KIND_PRIMITIVE = 1
export const KIND_OBJECT = 2
export const KIND_TYPE = 3
export const KIND_ARRAY = 4
export const KIND_TUPLE = 5
export const KIND_UNION = 6
export const KIND_OPTIONAL = 7
export const KIND_NULLABLE = 8
export const KIND_REFINE = 9
export const KIND_COERCE = 10
export const KIND_LAZY = 11
export const KIND_DYNAMIC = 12
export const KIND_STRING = 13
export const KIND_NUMBER = 14
export const KIND_INTEGER = 15
export const KIND_BOOLEAN = 16
export const KIND_LITERAL = 17
export const KIND_ENUMS = 18
export const KIND_ANY = 19
export const KIND_NEVER = 20
export const KIND_TRIMMED = 21
export const KIND_DEFAULTED = 22
export const KIND_SIZE = 23
export const KIND_MIN = 24
export const KIND_MAX = 25

export const FAIL_SENTINEL = {}
const hasOwn = Object.prototype.hasOwnProperty

/**
 * Monomorphic internal execution plan for a `Struct`.
 * Stored in a `WeakMap` so `Struct` instances keep their exact public shape.
 */
export class StructPlan {
  kind: number
  type: string
  struct: Struct<any, any>
  hasCoercer: boolean
  hasEntries: boolean
  rawValidator: Validator | null
  rawRefiner: Refiner<any> | null
  inner: StructPlan | null
  keys: string[] | null
  keyPlans: StructPlan[] | null
  keySet: Set<string> | null
  plans: StructPlan[] | null
  elem: StructPlan | null
  refineName: string | null
  refineFn: Refiner<any> | null
  coercerFn: Coercer<any> | null
  condPlan: StructPlan | null
  pred: ((value: unknown) => boolean) | null
  errMsg: ((value: unknown) => string) | null
  neverPlan: StructPlan | null
  desc: string | null
  desc2: string | null
  lazyFn: ((value?: unknown, ctx?: Context) => Struct<any, any>) | null
  lazyCache: StructPlan | null
  litVal: any
  enumVals: readonly any[] | null
  enumSet: Set<any> | null
  numA: number
  numB: number
  flag: boolean

  constructor(kind: number, struct: Struct<any, any>) {
    this.kind = kind
    this.type = struct.type
    this.struct = struct
    this.hasCoercer = false
    this.hasEntries = false
    this.rawValidator = null
    this.rawRefiner = null
    this.inner = null
    this.keys = null
    this.keyPlans = null
    this.keySet = null
    this.plans = null
    this.elem = null
    this.refineName = null
    this.refineFn = null
    this.coercerFn = null
    this.condPlan = null
    this.pred = null
    this.errMsg = null
    this.neverPlan = null
    this.desc = null
    this.desc2 = null
    this.lazyFn = null
    this.lazyCache = null
    this.litVal = undefined
    this.enumVals = null
    this.enumSet = null
    this.numA = 0
    this.numB = 0
    this.flag = false
  }
}

const planMap = new WeakMap<Struct<any, any>, StructPlan>()

export function registerPlan(struct: Struct<any, any>, plan: StructPlan): void {
  planMap.set(struct, plan)
}

export function registerCustomPlan(
  struct: Struct<any, any>,
  hasCoercer: boolean,
  hasEntries: boolean,
  rawValidator: Validator | null,
  rawRefiner: Refiner<any> | null
): void {
  const plan = new StructPlan(KIND_CUSTOM, struct)
  plan.hasCoercer = hasCoercer
  plan.hasEntries = hasEntries
  plan.rawValidator = rawValidator
  plan.rawRefiner = rawRefiner
  planMap.set(struct, plan)
}

export function getPlan(struct: Struct<any, any>): StructPlan {
  let plan = planMap.get(struct)
  if (plan === undefined) {
    plan = new StructPlan(KIND_CUSTOM, struct)
    plan.hasCoercer = true
    plan.hasEntries = true
    plan.rawValidator = struct.validator
    plan.rawRefiner = struct.refiner
    planMap.set(struct, plan)
  }
  return plan
}

export function hasPlanCoercer(struct: Struct<any, any>): boolean {
  return getPlan(struct).hasCoercer
}

export function hasPlanEntries(struct: Struct<any, any>): boolean {
  return getPlan(struct).hasEntries
}

function isIterable<T>(x: unknown): x is Iterable<T> {
  return isObject(x) && typeof x[Symbol.iterator] === 'function'
}

class RunState {
  value: any
  coerce: boolean
  mask: boolean
  message: string | undefined
  stopOnFirst: boolean
  skipFirst: boolean
  skipped: boolean
  hasCustomFailure: boolean
  failures: Failure[] | null
  firstFailure: Failure | null
  path: any[]
  branch: any[]
  ctx: Context

  constructor(
    coerce: boolean,
    mask: boolean,
    message: string | undefined,
    stopOnFirst: boolean,
    skipFirst: boolean,
    failures: Failure[] | null,
    path: any[],
    branch: any[]
  ) {
    this.value = undefined
    this.coerce = coerce
    this.mask = mask
    this.message = message
    this.stopOnFirst = stopOnFirst
    this.skipFirst = skipFirst
    this.skipped = false
    this.hasCustomFailure = false
    this.failures = failures
    this.firstFailure = null
    this.path = path
    this.branch = branch
    this.ctx = { path, branch, mask }
  }
}

function makeFailure(
  value: any,
  type: string,
  refinement: string | undefined,
  message: string,
  explanation: string | undefined,
  path: any[],
  branch: any[]
): Failure {
  const pLen = path.length
  const pathCopy =
    pLen === 0
      ? []
      : pLen === 1
        ? [path[0]]
        : pLen === 2
          ? [path[0], path[1]]
          : path.slice()
  const bLen = branch.length
  const branchCopy =
    bLen === 1
      ? [branch[0]]
      : bLen === 2
        ? [branch[0], branch[1]]
        : branch.slice()
  const key = pLen === 0 ? undefined : pathCopy[pLen - 1]
  return {
    value,
    type,
    refinement,
    key,
    path: pathCopy,
    branch: branchCopy,
    message,
    explanation,
  }
}

function pushFailure(state: RunState, failure: Failure): void {
  if (state.stopOnFirst) {
    if (state.firstFailure === null) {
      state.firstFailure = failure
    }
    return
  }
  if (state.skipFirst && !state.skipped) {
    state.skipped = true
    return
  }
  if (state.failures !== null) {
    state.failures.push(failure)
  }
}

function isResultOk(result: Result): boolean {
  if (result === true) return true
  if (result === false || typeof result === 'string') return false
  if (isIterable(result)) {
    for (const r of result) {
      if (r !== true) return false
    }
    return true
  }
  return false
}

function emitSingleResult(
  r: string | boolean | Partial<Failure>,
  state: RunState,
  type: string,
  value: any,
  overrideRefinement: string | undefined
): boolean {
  if (r === true) return false
  const path = state.path
  const branch = state.branch
  if (r === false) {
    const ref = overrideRefinement
    const msg = `Expected a value of type \`${type}\`${
      ref ? ` with refinement \`${ref}\`` : ''
    }, but received: \`${print(value)}\``
    pushFailure(
      state,
      makeFailure(value, type, ref, msg, state.message, path, branch)
    )
    return true
  }
  if (typeof r === 'string') {
    pushFailure(
      state,
      makeFailure(
        value,
        type,
        overrideRefinement,
        r,
        state.message,
        path,
        branch
      )
    )
    return true
  }
  const pathCopy = path.slice()
  const branchCopy = branch.slice()
  const ref =
    overrideRefinement !== undefined ? overrideRefinement : r.refinement
  const msg =
    r.message !== undefined
      ? r.message
      : `Expected a value of type \`${type}\`${
          r.refinement ? ` with refinement \`${r.refinement}\`` : ''
        }, but received: \`${print(value)}\``
  const f: Failure = {
    value,
    type,
    refinement: ref,
    key: pathCopy[pathCopy.length - 1],
    path: pathCopy,
    branch: branchCopy,
    ...r,
    message: msg,
    explanation: state.message,
  }
  if (overrideRefinement !== undefined) {
    f.refinement = overrideRefinement
  }
  if (f.path === path) {
    f.path = pathCopy
  }
  if (f.branch === branch) {
    f.branch = branchCopy
  }
  state.hasCustomFailure = true
  pushFailure(state, f)
  return true
}

function emitResultFailures(
  result: Result,
  state: RunState,
  type: string,
  value: any,
  overrideRefinement: string | undefined
): boolean {
  if (result === true) return false
  if (result === false || typeof result === 'string') {
    return emitSingleResult(result, state, type, value, overrideRefinement)
  }
  if (isIterable(result)) {
    let anyFail = false
    for (const r of result) {
      if (emitSingleResult(r, state, type, value, overrideRefinement)) {
        anyFail = true
        if (state.stopOnFirst) return true
      }
    }
    return anyFail
  }
  return emitSingleResult(result, state, type, value, overrideRefinement)
}

function checkIs(
  value: unknown,
  plan: StructPlan,
  path: any[],
  branch: any[],
  ctx: Context
): boolean {
  switch (plan.kind) {
    case KIND_STRING:
      return typeof value === 'string'

    case KIND_NUMBER:
      return typeof value === 'number' && !Number.isNaN(value)

    case KIND_INTEGER:
      return typeof value === 'number' && Number.isInteger(value)

    case KIND_BOOLEAN:
      return typeof value === 'boolean'

    case KIND_LITERAL:
      return value === plan.litVal

    case KIND_ENUMS: {
      const set = plan.enumSet
      if (set !== null) return set.has(value)
      const vals = plan.enumVals!
      const len = vals.length
      for (let i = 0; i < len; i++) {
        if (vals[i] === value) return true
      }
      return false
    }

    case KIND_ANY:
      return true

    case KIND_NEVER:
      return false

    case KIND_PRIMITIVE:
      return plan.pred!(value)

    case KIND_TRIMMED:
    case KIND_DEFAULTED:
    case KIND_COERCE:
      return checkIs(value, plan.inner!, path, branch, ctx)

    case KIND_SIZE: {
      if (!checkIs(value, plan.inner!, path, branch, ctx)) return false
      const min = plan.numA
      const max = plan.numB
      if (typeof value === 'string') {
        const l = value.length
        return min <= l && l <= max
      }
      if (typeof value === 'number' || value instanceof Date) {
        const n = value as number
        return min <= n && n <= max
      }
      if (value instanceof Map || value instanceof Set) {
        const sz = value.size
        return min <= sz && sz <= max
      }
      const l = (value as any[]).length
      return min <= l && l <= max
    }

    case KIND_MIN: {
      if (!checkIs(value, plan.inner!, path, branch, ctx)) return false
      const v = value as number
      return plan.flag ? v > plan.numA : v >= plan.numA
    }

    case KIND_MAX: {
      if (!checkIs(value, plan.inner!, path, branch, ctx)) return false
      const v = value as number
      return plan.flag ? v < plan.numA : v <= plan.numA
    }

    case KIND_OBJECT: {
      if (!isNonArrayObject(value)) return false
      const keys = plan.keys
      if (keys !== null) {
        const keyPlans = plan.keyPlans!
        const obj = value as Record<string, any>
        const len = keys.length
        for (let i = 0; i < len; i++) {
          const k: string = keys[i]
          const v = obj[k]
          path.push(k)
          branch.push(v)
          const ok = checkIs(v, keyPlans[i], path, branch, ctx)
          path.pop()
          branch.pop()
          if (!ok) return false
        }
        const keySet = plan.keySet!
        for (const k in obj) {
          if (!keySet.has(k) && hasOwn.call(obj, k)) {
            return false
          }
        }
      }
      return true
    }

    case KIND_TYPE: {
      if (!isNonArrayObject(value)) return false
      const keys = plan.keys!
      const keyPlans = plan.keyPlans!
      const obj = value as Record<string, any>
      const len = keys.length
      for (let i = 0; i < len; i++) {
        const k = keys[i]
        const v = obj[k]
        path.push(k)
        branch.push(v)
        const ok = checkIs(v, keyPlans[i], path, branch, ctx)
        path.pop()
        branch.pop()
        if (!ok) return false
      }
      return true
    }

    case KIND_ARRAY: {
      if (!Array.isArray(value)) return false
      const elem = plan.elem
      if (elem !== null) {
        const len = value.length
        for (let i = 0; i < len; i++) {
          const v = value[i]
          path.push(i)
          branch.push(v)
          const ok = checkIs(v, elem, path, branch, ctx)
          path.pop()
          branch.pop()
          if (!ok) return false
        }
      }
      return true
    }

    case KIND_TUPLE: {
      if (!Array.isArray(value)) return false
      const plans = plan.plans!
      if (value.length > plans.length) return false
      const maxLen = plans.length
      for (let i = 0; i < maxLen; i++) {
        const v = value[i]
        path.push(i)
        branch.push(v)
        const ok = checkIs(v, plans[i], path, branch, ctx)
        path.pop()
        branch.pop()
        if (!ok) return false
      }
      return true
    }

    case KIND_UNION: {
      const plans = plan.plans!
      const len = plans.length
      for (let i = 0; i < len; i++) {
        if (checkIs(value, plans[i], path, branch, ctx)) return true
      }
      return false
    }

    case KIND_OPTIONAL:
      return (
        value === undefined || checkIs(value, plan.inner!, path, branch, ctx)
      )

    case KIND_NULLABLE:
      return value === null || checkIs(value, plan.inner!, path, branch, ctx)

    case KIND_REFINE: {
      if (!checkIs(value, plan.inner!, path, branch, ctx)) return false
      return isResultOk(plan.refineFn!(value, ctx))
    }

    case KIND_LAZY: {
      let inner = plan.lazyCache
      if (inner === null) {
        inner = getPlan(plan.lazyFn!())
        plan.lazyCache = inner
      }
      return checkIs(value, inner, path, branch, ctx)
    }

    case KIND_DYNAMIC:
      return checkIs(
        value,
        getPlan(plan.lazyFn!(value, ctx)),
        path,
        branch,
        ctx
      )

    default: {
      if (plan.rawValidator !== null) {
        if (!isResultOk(plan.rawValidator(value, ctx))) return false
      }
      if (plan.hasEntries) {
        for (const [k, v, s] of plan.struct.entries(value, ctx)) {
          if (k === undefined) {
            if (!checkIs(v, getPlan(s as Struct), path, branch, ctx)) {
              return false
            }
          } else {
            path.push(k)
            branch.push(v)
            const ok = checkIs(v, getPlan(s as Struct), path, branch, ctx)
            path.pop()
            branch.pop()
            if (!ok) return false
          }
        }
      }
      if (plan.rawRefiner !== null) {
        if (!isResultOk(plan.rawRefiner(value, ctx))) return false
      }
      return true
    }
  }
}

export function checkIsRoot<T, S>(
  value: unknown,
  struct: Struct<T, S>
): boolean {
  const plan = getPlan(struct)
  const k = plan.kind
  if (k === KIND_STRING) return typeof value === 'string'
  if (k === KIND_ANY) return true
  if (k === KIND_PRIMITIVE) return plan.pred!(value)
  const path: any[] = []
  const branch: any[] = [value]
  const ctx: Context = { path, branch, mask: false }
  return checkIs(value, plan, path, branch, ctx)
}

function runNode(value: unknown, plan: StructPlan, state: RunState): number {
  switch (plan.kind) {
    case KIND_STRING: {
      if (typeof value === 'string') {
        if (state.coerce) state.value = value
        return 0
      }
      pushFailure(
        state,
        makeFailure(
          value,
          'string',
          undefined,
          `Expected a string, but received: ${print(value)}`,
          state.message,
          state.path,
          state.branch
        )
      )
      return 2
    }

    case KIND_NUMBER: {
      if (typeof value === 'number' && !Number.isNaN(value)) {
        if (state.coerce) state.value = value
        return 0
      }
      pushFailure(
        state,
        makeFailure(
          value,
          'number',
          undefined,
          `Expected a number, but received: ${print(value)}`,
          state.message,
          state.path,
          state.branch
        )
      )
      return 2
    }

    case KIND_INTEGER: {
      if (typeof value === 'number' && Number.isInteger(value)) {
        if (state.coerce) state.value = value
        return 0
      }
      pushFailure(
        state,
        makeFailure(
          value,
          'integer',
          undefined,
          `Expected an integer, but received: ${print(value)}`,
          state.message,
          state.path,
          state.branch
        )
      )
      return 2
    }

    case KIND_BOOLEAN: {
      if (typeof value === 'boolean') {
        if (state.coerce) state.value = value
        return 0
      }
      pushFailure(
        state,
        makeFailure(
          value,
          'boolean',
          undefined,
          `Expected a value of type \`boolean\`, but received: \`${print(
            value
          )}\``,
          state.message,
          state.path,
          state.branch
        )
      )
      return 2
    }

    case KIND_LITERAL: {
      if (value === plan.litVal) {
        if (state.coerce) state.value = value
        return 0
      }
      pushFailure(
        state,
        makeFailure(
          value,
          'literal',
          undefined,
          `Expected the literal \`${plan.desc}\`, but received: ${print(value)}`,
          state.message,
          state.path,
          state.branch
        )
      )
      return 2
    }

    case KIND_ENUMS: {
      const set = plan.enumSet
      let ok = false
      if (set !== null) {
        ok = set.has(value)
      } else {
        const vals = plan.enumVals!
        const len = vals.length
        for (let i = 0; i < len; i++) {
          if (vals[i] === value) {
            ok = true
            break
          }
        }
      }
      if (ok) {
        if (state.coerce) state.value = value
        return 0
      }
      pushFailure(
        state,
        makeFailure(
          value,
          'enums',
          undefined,
          `Expected one of \`${plan.desc}\`, but received: ${print(value)}`,
          state.message,
          state.path,
          state.branch
        )
      )
      return 2
    }

    case KIND_ANY: {
      if (state.coerce) state.value = value
      return 0
    }

    case KIND_NEVER: {
      pushFailure(
        state,
        makeFailure(
          value,
          'never',
          undefined,
          `Expected a value of type \`never\`, but received: \`${print(
            value
          )}\``,
          state.message,
          state.path,
          state.branch
        )
      )
      return 2
    }

    case KIND_TRIMMED: {
      if (state.coerce && typeof value === 'string') {
        value = value.trim()
      }
      return runNode(value, plan.inner!, state)
    }

    case KIND_DEFAULTED: {
      if (state.coerce) {
        const fallback = plan.litVal
        if (value === undefined) {
          value = typeof fallback === 'function' ? fallback() : fallback
        } else if (!plan.flag && isPlainObject(value)) {
          const f = typeof fallback === 'function' ? fallback() : fallback
          if (isPlainObject(f)) {
            const ret: Record<string, any> = { ...value }
            let changed = false
            for (const key in f) {
              if (ret[key] === undefined) {
                ret[key] = f[key]
                changed = true
              }
            }
            if (changed) value = ret
          }
        }
      }
      return runNode(value, plan.inner!, state)
    }

    case KIND_SIZE: {
      const inner = plan.inner!
      let status = runNode(value, inner, state)
      if (state.stopOnFirst && status !== 0) return status
      if (status !== 2) {
        const v = state.coerce ? state.value : value
        const min = plan.numA
        const max = plan.numB
        if (typeof v === 'string') {
          const l = v.length
          if (l < min || l > max) {
            pushFailure(
              state,
              makeFailure(
                v,
                inner.type,
                'size',
                `${plan.desc} with a length ${plan.desc2} but received one with a length of \`${l}\``,
                state.message,
                state.path,
                state.branch
              )
            )
            status = 1
          }
        } else if (typeof v === 'number' || v instanceof Date) {
          const n = v as number
          if (!(min <= n && n <= max)) {
            pushFailure(
              state,
              makeFailure(
                v,
                inner.type,
                'size',
                `${plan.desc} ${plan.desc2} but received \`${v}\``,
                state.message,
                state.path,
                state.branch
              )
            )
            status = 1
          }
        } else if (v instanceof Map || v instanceof Set) {
          const sz = v.size
          if (sz < min || sz > max) {
            pushFailure(
              state,
              makeFailure(
                v,
                inner.type,
                'size',
                `${plan.desc} with a size ${plan.desc2} but received one with a size of \`${sz}\``,
                state.message,
                state.path,
                state.branch
              )
            )
            status = 1
          }
        } else {
          const l = (v as any[]).length
          if (l < min || l > max) {
            pushFailure(
              state,
              makeFailure(
                v,
                inner.type,
                'size',
                `${plan.desc} with a length ${plan.desc2} but received one with a length of \`${l}\``,
                state.message,
                state.path,
                state.branch
              )
            )
            status = 1
          }
        }
        if (state.coerce) state.value = v
      }
      return status
    }

    case KIND_MIN: {
      const inner = plan.inner!
      let status = runNode(value, inner, state)
      if (state.stopOnFirst && status !== 0) return status
      if (status !== 2) {
        const v = (state.coerce ? state.value : value) as number
        const threshold = plan.numA
        const ok = plan.flag ? v > threshold : v >= threshold
        if (!ok) {
          const msg = plan.flag
            ? `Expected a value of type \`${inner.type}\` with refinement \`min\`, but received: \`${print(
                v
              )}\``
            : `Expected a ${inner.type} greater than or equal to ${threshold} but received \`${v}\``
          pushFailure(
            state,
            makeFailure(
              v,
              inner.type,
              'min',
              msg,
              state.message,
              state.path,
              state.branch
            )
          )
          status = 1
        }
        if (state.coerce) state.value = v
      }
      return status
    }

    case KIND_MAX: {
      const inner = plan.inner!
      let status = runNode(value, inner, state)
      if (state.stopOnFirst && status !== 0) return status
      if (status !== 2) {
        const v = (state.coerce ? state.value : value) as number
        const threshold = plan.numA
        const ok = plan.flag ? v < threshold : v <= threshold
        if (!ok) {
          const msg = plan.flag
            ? `Expected a value of type \`${inner.type}\` with refinement \`max\`, but received: \`${print(
                v
              )}\``
            : `Expected a ${inner.type} less than or equal to ${threshold} but received \`${v}\``
          pushFailure(
            state,
            makeFailure(
              v,
              inner.type,
              'max',
              msg,
              state.message,
              state.path,
              state.branch
            )
          )
          status = 1
        }
        if (state.coerce) state.value = v
      }
      return status
    }

    case KIND_PRIMITIVE: {
      if (plan.pred!(value)) {
        if (state.coerce) state.value = value
        return 0
      }
      const msg =
        plan.errMsg !== null
          ? plan.errMsg(value)
          : `Expected a value of type \`${plan.type}\`, but received: \`${print(
              value
            )}\``
      pushFailure(
        state,
        makeFailure(
          value,
          plan.type,
          undefined,
          msg,
          state.message,
          state.path,
          state.branch
        )
      )
      return 2
    }

    case KIND_OBJECT: {
      if (state.coerce && isNonArrayObject(value)) {
        const src = value as Record<string, any>
        if (state.mask && plan.keySet !== null) {
          const masked: Record<string, any> = {}
          const keySet = plan.keySet
          for (const k in src) {
            if (keySet.has(k) && hasOwn.call(src, k)) {
              masked[k] = src[k]
            }
          }
          value = masked
        } else {
          value = { ...src }
        }
      }
      if (!isNonArrayObject(value)) {
        pushFailure(
          state,
          makeFailure(
            value,
            'object',
            undefined,
            `Expected an object, but received: ${print(value)}`,
            state.message,
            state.path,
            state.branch
          )
        )
        return 2
      }
      const keys = plan.keys
      if (keys !== null) {
        let status = 0
        const keyPlans = plan.keyPlans!
        const obj = value as Record<string, any>
        const path = state.path
        const branch = state.branch
        const doCoerce = state.coerce
        const len = keys.length
        for (let i = 0; i < len; i++) {
          const k: string = keys[i]
          const v = obj[k]
          path.push(k)
          branch.push(v)
          const cs = runNode(v, keyPlans[i], state)
          path.pop()
          branch.pop()
          if (cs !== 0) {
            status = cs
            if (state.stopOnFirst) return status
          } else if (doCoerce) {
            const cv = state.value
            if (cv !== undefined || k in obj) obj[k] = cv
          }
        }
        const keySet = plan.keySet!
        const neverPlan = plan.neverPlan!
        for (const k in obj) {
          if (!keySet.has(k) && hasOwn.call(obj, k)) {
            const v = obj[k]
            path.push(k)
            branch.push(v)
            const cs = runNode(v, neverPlan, state)
            path.pop()
            branch.pop()
            if (cs !== 0) {
              status = cs
              if (state.stopOnFirst) return status
            }
          }
        }
        if (doCoerce && status !== 2) state.value = value
        return status
      }
      if (state.coerce) state.value = value
      return 0
    }

    case KIND_TYPE: {
      if (state.coerce && isNonArrayObject(value)) {
        value = { ...(value as Record<string, any>) }
      }
      if (!isNonArrayObject(value)) {
        pushFailure(
          state,
          makeFailure(
            value,
            'type',
            undefined,
            `Expected an object, but received: ${print(value)}`,
            state.message,
            state.path,
            state.branch
          )
        )
        return 2
      }
      let status = 0
      const keys = plan.keys!
      const keyPlans = plan.keyPlans!
      const obj = value as Record<string, any>
      const path = state.path
      const branch = state.branch
      const doCoerce = state.coerce
      const len = keys.length
      for (let i = 0; i < len; i++) {
        const k = keys[i]
        const v = obj[k]
        path.push(k)
        branch.push(v)
        const cs = runNode(v, keyPlans[i], state)
        path.pop()
        branch.pop()
        if (cs !== 0) {
          status = cs
          if (state.stopOnFirst) return status
        } else if (doCoerce) {
          const cv = state.value
          if (cv !== undefined || k in obj) obj[k] = cv
        }
      }
      if (doCoerce && status !== 2) state.value = value
      return status
    }

    case KIND_ARRAY: {
      if (state.coerce && Array.isArray(value)) {
        value = value.slice()
      }
      if (!Array.isArray(value)) {
        pushFailure(
          state,
          makeFailure(
            value,
            'array',
            undefined,
            `Expected an array value, but received: ${print(value)}`,
            state.message,
            state.path,
            state.branch
          )
        )
        return 2
      }
      const elem = plan.elem
      if (elem !== null) {
        let status = 0
        const arr = value as any[]
        const path = state.path
        const branch = state.branch
        const doCoerce = state.coerce
        const len = arr.length
        for (let i = 0; i < len; i++) {
          const v = arr[i]
          path.push(i)
          branch.push(v)
          const cs = runNode(v, elem, state)
          path.pop()
          branch.pop()
          if (cs !== 0) {
            status = cs
            if (state.stopOnFirst) return status
          } else if (doCoerce) {
            const cv = state.value
            if (cv !== undefined || i in arr) arr[i] = cv
          }
        }
        if (doCoerce && status !== 2) state.value = value
        return status
      }
      if (state.coerce) state.value = value
      return 0
    }

    case KIND_TUPLE: {
      if (state.coerce && Array.isArray(value)) {
        value = value.slice()
      }
      if (!Array.isArray(value)) {
        pushFailure(
          state,
          makeFailure(
            value,
            'tuple',
            undefined,
            `Expected an array, but received: ${print(value)}`,
            state.message,
            state.path,
            state.branch
          )
        )
        return 2
      }
      let status = 0
      const plans = plan.plans!
      const neverPlan = plan.neverPlan!
      const arr = value as any[]
      const path = state.path
      const branch = state.branch
      const doCoerce = state.coerce
      const len = plans.length > arr.length ? plans.length : arr.length
      for (let i = 0; i < len; i++) {
        const v = arr[i]
        const p = i < plans.length ? plans[i] : neverPlan
        path.push(i)
        branch.push(v)
        const cs = runNode(v, p, state)
        path.pop()
        branch.pop()
        if (cs !== 0) {
          status = cs
          if (state.stopOnFirst) return status
        } else if (doCoerce) {
          const cv = state.value
          if (cv !== undefined || i in arr) arr[i] = cv
        }
      }
      if (doCoerce && status !== 2) state.value = value
      return status
    }

    case KIND_UNION: {
      const plans = plan.plans!
      const len = plans.length
      if (state.coerce) {
        for (let i = 0; i < len; i++) {
          const coerced = tryCoerceAndCheckPlan(value, plans[i], state.mask)
          if (coerced !== FAIL_SENTINEL) {
            state.value = coerced
            return 0
          }
        }
      } else {
        for (let i = 0; i < len; i++) {
          if (checkIs(value, plans[i], state.path, state.branch, state.ctx)) {
            return 0
          }
        }
      }
      pushFailure(
        state,
        makeFailure(
          value,
          'union',
          undefined,
          `Expected the value to satisfy a union of \`${plan.desc}\`, but received: ${print(
            value
          )}`,
          state.message,
          state.path,
          state.branch
        )
      )
      if (state.stopOnFirst) return 2
      const savedCoerce = state.coerce
      state.coerce = false
      for (let i = 0; i < len; i++) {
        runNode(value, plans[i], state)
      }
      state.coerce = savedCoerce
      return 2
    }

    case KIND_OPTIONAL: {
      if (value === undefined) {
        if (!state.coerce || !plan.hasCoercer) {
          if (state.coerce) state.value = undefined
          return 0
        }
        const cv = plan.struct.coercer(value, state.ctx)
        if (cv === undefined) {
          state.value = undefined
          return 0
        }
        let target = plan.inner!
        while (
          target.kind === KIND_COERCE ||
          target.kind === KIND_DEFAULTED ||
          target.kind === KIND_TRIMMED
        ) {
          target = target.inner!
        }
        if (target.kind === KIND_CUSTOM) {
          return runCustom(cv, target, state, false)
        }
        if (target.kind === KIND_UNION) {
          const savedCoerce = state.coerce
          state.coerce = false
          const s = runNode(cv, target, state)
          state.coerce = savedCoerce
          if (s !== 2) state.value = cv
          return s
        }
        return runNode(cv, target, state)
      }
      return runNode(value, plan.inner!, state)
    }

    case KIND_NULLABLE: {
      if (value === null) {
        if (!state.coerce || !plan.hasCoercer) {
          if (state.coerce) state.value = null
          return 0
        }
        const cv = plan.struct.coercer(value, state.ctx)
        if (cv === null) {
          state.value = null
          return 0
        }
        let target = plan.inner!
        while (
          target.kind === KIND_COERCE ||
          target.kind === KIND_DEFAULTED ||
          target.kind === KIND_TRIMMED
        ) {
          target = target.inner!
        }
        if (target.kind === KIND_CUSTOM) {
          return runCustom(cv, target, state, false)
        }
        if (target.kind === KIND_UNION) {
          const savedCoerce = state.coerce
          state.coerce = false
          const s = runNode(cv, target, state)
          state.coerce = savedCoerce
          if (s !== 2) state.value = cv
          return s
        }
        return runNode(cv, target, state)
      }
      return runNode(value, plan.inner!, state)
    }

    case KIND_REFINE: {
      const inner = plan.inner!
      let status = runNode(value, inner, state)
      if (state.stopOnFirst && status !== 0) return status
      if (status !== 2) {
        const v = state.coerce ? state.value : value
        const res = plan.refineFn!(v, state.ctx)
        if (res !== true) {
          if (emitResultFailures(res, state, inner.type, v, plan.refineName!)) {
            status = 1
          }
        }
        if (state.coerce) state.value = v
      }
      return status
    }

    case KIND_COERCE: {
      if (state.coerce) {
        if (
          checkIs(value, plan.condPlan!, state.path, state.branch, state.ctx)
        ) {
          value = plan.coercerFn!(value, state.ctx)
        }
      }
      return runNode(value, plan.inner!, state)
    }

    case KIND_LAZY: {
      let inner = plan.lazyCache
      if (inner === null) {
        inner = getPlan(plan.lazyFn!())
        plan.lazyCache = inner
      }
      return runNode(value, inner, state)
    }

    case KIND_DYNAMIC:
      return runNode(value, getPlan(plan.lazyFn!(value, state.ctx)), state)

    default:
      return runCustom(value, plan, state, state.coerce)
  }
}

function runCustom(
  value: unknown,
  plan: StructPlan,
  state: RunState,
  doCoerceTop: boolean
): number {
  const customCtx: Context = {
    path: state.path.slice(),
    branch: state.branch.slice(),
    mask: state.mask,
  }
  if (doCoerceTop && plan.hasCoercer) {
    value = plan.struct.coercer(value, customCtx)
  }

  let status = 0

  if (plan.rawValidator !== null) {
    const res = plan.rawValidator(value, customCtx)
    if (res !== true) {
      if (emitResultFailures(res, state, plan.type, value, undefined)) {
        status = 2
        if (state.stopOnFirst) return status
      }
    }
  }

  if (plan.hasEntries) {
    const path = state.path
    const branch = state.branch
    const doCoerce = state.coerce
    for (const [k, v, s] of plan.struct.entries(value, customCtx)) {
      let cs: number
      if (k === undefined) {
        cs = runNode(v, getPlan(s as Struct), state)
      } else {
        path.push(k)
        branch.push(v)
        cs = runNode(v, getPlan(s as Struct), state)
        path.pop()
        branch.pop()
      }
      if (cs !== 0) {
        status = cs
        if (state.stopOnFirst) return status
      } else if (doCoerce) {
        const cv = state.value
        if (k === undefined) {
          value = cv
        } else if (value instanceof Map) {
          value.set(k, cv)
        } else if (value instanceof Set) {
          value.add(cv)
        } else if (isObject(value)) {
          if (cv !== undefined || k in value) value[k] = cv
        }
      }
    }
  }

  if (status !== 2 && plan.rawRefiner !== null) {
    const res = plan.rawRefiner(value, customCtx)
    if (res !== true) {
      if (emitResultFailures(res, state, plan.type, value, undefined)) {
        status = 1
        if (state.stopOnFirst) return status
      }
    }
  }

  if (state.coerce && status !== 2) {
    state.value = value
  }
  return status
}

function tryCoerceAndCheckPlan(
  value: unknown,
  plan: StructPlan,
  mask: boolean
): any {
  const k = plan.kind
  if (k === KIND_STRING)
    return typeof value === 'string' ? value : FAIL_SENTINEL
  if (k === KIND_NUMBER) {
    return typeof value === 'number' && !Number.isNaN(value)
      ? value
      : FAIL_SENTINEL
  }
  if (k === KIND_INTEGER) {
    return typeof value === 'number' && Number.isInteger(value)
      ? value
      : FAIL_SENTINEL
  }
  if (k === KIND_BOOLEAN) {
    return typeof value === 'boolean' ? value : FAIL_SENTINEL
  }
  if (k === KIND_LITERAL) {
    return value === plan.litVal ? value : FAIL_SENTINEL
  }
  if (k === KIND_ANY) return value
  if (k === KIND_NEVER) return FAIL_SENTINEL
  if (k === KIND_PRIMITIVE) return plan.pred!(value) ? value : FAIL_SENTINEL
  const state = new RunState(
    true,
    mask,
    undefined,
    true,
    false,
    null,
    [],
    [value]
  )
  const status = runNode(value, plan, state)
  return status === 0 ? state.value : FAIL_SENTINEL
}

export function tryCoerceAndCheck(
  value: unknown,
  struct: Struct<any, any>,
  mask: boolean
): any {
  return tryCoerceAndCheckPlan(value, getPlan(struct), mask)
}

export function validateDirect<T, S>(
  value: unknown,
  struct: Struct<T, S>,
  coerce: boolean,
  mask: boolean,
  message: string | undefined
): [StructError, undefined] | [undefined, T] {
  const plan = getPlan(struct)
  const state = new RunState(
    coerce,
    mask,
    message,
    true,
    false,
    null,
    [],
    [value]
  )
  const status = runNode(value, plan, state)
  if (status === 0) {
    return [undefined, coerce ? state.value : (value as T)]
  }
  const first = state.firstFailure!
  const error = createStructError(first, !state.hasCustomFailure, () => {
    const all: Failure[] = [first]
    const state2 = new RunState(
      coerce,
      mask,
      message,
      false,
      true,
      all,
      [],
      [value]
    )
    runNode(value, plan, state2)
    return all
  })
  return [error, undefined]
}
