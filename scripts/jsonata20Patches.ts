// Every build of this library (and the tests) bundles jsonata with these
// small patches, so expressions written for JSONata 2.0 keep their results.
// This is deliberate 2.0 parity: do not "fix" them here.
//
// 1. Number text. JSONata 2.0 turned every number into text with 15
//    significant digits, so `1234567890123456 & ""` gave "1234567890123460".
//    JSONata 2.2 keeps every digit of a whole number. The one place it lives
//    is jsonata's `string()` (used by `&`, `$string` and the `$clone` copy
//    that the transform operator makes).
//
// 2. Function truthiness. In JSONata 2.0 a function value (a lambda, a
//    builtin such as `$string`, a partial application) was true in a
//    condition, `and`/`or`, a predicate and `$boolean`, like any non-empty
//    object. JSONata 2.2 makes it false.

export const JSONATA_FILE = /[\\/]node_modules[\\/]jsonata[\\/]jsonata\.js$/

const PATCHES: { name: string; from: string; to: string }[] = [
  {
    name: 'number text',
    from: 'return val.toPrecision && !Number.isInteger(val) ? Number(val.toPrecision(15)) : val;',
    to: 'return val.toPrecision ? Number(val.toPrecision(15)) : val;',
  },
  {
    name: 'function truthiness',
    from:
      "} else if (arg !== null && typeof arg === 'object' && !isFunction(arg)) {\n" +
      '            if (utils.keys(arg).length > 0) {',
    to:
      "} else if (arg !== null && typeof arg === 'object') {\n" +
      '            if (utils.keys(arg).length > 0) {',
  },
]

export function patchJsonata(source: string): string {
  let out = source
  for (const { name, from, to } of PATCHES) {
    const parts = out.split(from)
    if (parts.length !== 2) {
      // A jsonata upgrade moved the code: find it again before shipping.
      throw new Error(
        `jsonata ${name} patch: expected 1 match in jsonata.js, found ${
          parts.length - 1
        }`
      )
    }
    out = parts.join(to)
  }
  return out
}
