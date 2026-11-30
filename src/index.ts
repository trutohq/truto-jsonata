import jsonata, { Expression } from 'jsonata'
import registerJsonataExtensions from './registerJsonataExtensions'
import deepUnwrapNative from './functions/deepUnwrapNative'
import mirrorNativeInput from './functions/mirrorNativeInput'

type EvaluateCallback = (err: unknown, value: unknown) => void

// JSONata 2.0 bound every for..in key of `bindings`, inherited ones too;
// 2.2 binds own keys only. Hand 2.2 a plain object of the 2.0 keys.
function bindingsRecord(
  bindings: Record<string, unknown>
): Record<string, unknown> {
  if (!bindings || typeof bindings !== 'object') return bindings
  const proto = Object.getPrototypeOf(bindings)
  if (proto === Object.prototype || proto === null) return bindings
  const record: Record<string, unknown> = {}
  for (const key in bindings) {
    Object.defineProperty(record, key, {
      value: bindings[key],
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  return record
}

export default function trutoJsonata(expression: string): Expression {
  const expr = registerJsonataExtensions(jsonata(expression))
  const evaluate = expr.evaluate.bind(expr)

  // JSONata 2.2 only reads own properties and boxes native returns in wrappers.
  // Mirror native inputs (URL/Response/File/Blob/ArrayBuffer/Date/DateTime/
  // ReadableStream/typed arrays) so expressions can read them, then unwrap
  // wrappers and normalize 2.2's null-prototype result objects so callers keep
  // the 2.0 host contract.
  // Lets a host upgrade by only bumping the version.
  function boundEvaluate(
    input: unknown,
    bindings?: Record<string, unknown>,
    callback?: EvaluateCallback
  ): Promise<unknown> | void {
    const safeInput = mirrorNativeInput(input)
    const safeBindings =
      bindings === undefined
        ? undefined
        : mirrorNativeInput(bindingsRecord(bindings))
    if (typeof callback === 'function') {
      const result = evaluate(
        safeInput,
        safeBindings,
        (err: unknown, value: unknown) =>
          callback(err, err ? value : deepUnwrapNative(value))
      )
      return result === undefined
        ? undefined
        : Promise.resolve(result).then(value => deepUnwrapNative(value))
    }
    return Promise.resolve(evaluate(safeInput, safeBindings)).then(value =>
      deepUnwrapNative(value)
    )
  }

  expr.evaluate = boundEvaluate as unknown as Expression['evaluate']
  return expr
}
