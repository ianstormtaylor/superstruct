/**
 * A `StructFailure` represents a single specific failure in validation.
 */

export type Failure = {
  value: any
  key: any
  type: string
  refinement: string | undefined
  message: string
  explanation?: string
  branch: Array<any>
  path: Array<any>
}

let pendingAllFailures: (() => Array<Failure>) | null = null
let pendingIsStandard = false

function* emptyGenerator(): Generator<Failure> {}

/**
 * `StructError` objects are thrown (or returned) when validation fails.
 *
 * Validation logic is design to exit early for maximum performance. The error
 * represents the first error encountered during validation. For more detail,
 * the `error.failures` property is a generator function that can be run to
 * continue validation and receive all the failures in the data.
 */

export class StructError extends TypeError {
  value: any
  key!: any
  type!: string
  refinement!: string | undefined
  path!: Array<any>
  branch!: Array<any>
  failures: () => Array<Failure>;
  [x: string]: any

  constructor(failure: Failure, failures: () => Generator<Failure>) {
    const allFailures = pendingAllFailures
    const isStandard = pendingIsStandard
    pendingAllFailures = null
    pendingIsStandard = false

    let cached: Array<Failure> | undefined
    const { message, explanation, path } = failure
    const pLen = path.length
    const msg =
      pLen === 0
        ? message
        : pLen === 1
          ? `At path: ${path[0]} -- ${message}`
          : `At path: ${path.join('.')} -- ${message}`
    super(explanation ?? msg)
    if (explanation != null) this.cause = msg
    if (isStandard) {
      this.value = failure.value
      this.key = failure.key
      this.type = failure.type
      this.refinement = failure.refinement
      this.path = path
      this.branch = failure.branch
      this.name =
        this.constructor === StructError ? 'StructError' : this.constructor.name
    } else {
      const rest: Record<string, any> = { ...failure }
      delete rest.message
      delete rest.explanation
      Object.assign(this, rest)
      this.name = this.constructor.name
    }
    if (allFailures !== null) {
      this.failures = () => {
        if (cached === undefined) {
          cached = allFailures()
        }
        return cached
      }
    } else {
      this.failures = () => {
        return (cached ??= [failure, ...failures()])
      }
    }
  }
}

/**
 * Internal helper to construct a `StructError` backed by a direct failure
 * collector without changing `StructError`'s public constructor signature.
 */

export function createStructError(
  failure: Failure,
  isStandard: boolean,
  getAll: () => Array<Failure>
): StructError {
  pendingAllFailures = getAll
  pendingIsStandard = isStandard
  try {
    return new StructError(failure, emptyGenerator)
  } finally {
    pendingAllFailures = null
    pendingIsStandard = false
  }
}
