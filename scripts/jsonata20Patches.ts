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
//
// 3. Every other result or error that 2.2 changed, back to 2.0: date picture
//    widths and parsing, `$pad` with a fractional width, `$contains` with an
//    undefined token, `$formatNumber` pictures with no active character,
//    grouping an empty input, `??` and `?:` (not operators in 2.0),
//    variadic signatures, the range error text, the scope of a partially
//    applied builtin, and hidden internal frame fields.
//
// Kept from 2.2 on purpose: its safer property lookup, its end to the
// `$formatNumber` exponent loop, each evaluate getting its own frame (no
// state shared between evaluates), and its linear ISO date check (truto's own
// `$toMillis` gives the 2.0 result).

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
  {
    name: 'dt YMD',
    from: "                    if (def.component === 'Y') {\n                        // §9.8.4.4",
    to: "                    if ('YMD'.indexOf(def.component) !== -1) {\n                        // §9.8.4.4",
  },
  {
    name: 'dt parseWidth',
    from: '                    // if the previous part is also an integer with no intervening markup, then its width for parsing must be precisely defined\n                    const previousPart = spec[spec.length - 1];\n                    if (previousPart && previousPart.integerFormat) {\n                        previousPart.integerFormat.parseWidth = previousPart.integerFormat.mandatoryDigits;\n                    }\n',
    to: '',
  },
  {
    name: 'dt f + n',
    from: "                } else if (part.component === 'f') {\n                    res.regex = '[0-9]+';\n                    res.parse = function(value) {\n                        return parseFloat('0.' + value.substring(0, 3)) * 1000;\n                    };\n                } else if (part.integerFormat) {\n                    res = generateRegex(part.integerFormat);",
    to: '                } else if (part.integerFormat) {\n                    part.integerFormat.n = part.n;\n                    res = generateRegex(part.integerFormat);',
  },
  {
    name: 'dt occurrences',
    from: '            const isUpper = formatSpec.case === tcase.UPPER;\n\n            switch (formatSpec.primary) {',
    to: "            const isUpper = formatSpec.case === tcase.UPPER;\n            let occurrences;\n            if(formatSpec.n && formatSpec.n > 0){\n                if(formatSpec.optionalDigits === 0){\n                    occurrences = `{${formatSpec.n}}`;\n                }else{\n                    occurrences = `{${formatSpec.n - formatSpec.optionalDigits},${formatSpec.n}}`;\n                }\n            }else{\n                occurrences = '+';\n            }\n\n            switch (formatSpec.primary) {",
  },
  {
    name: 'dt decimal regex',
    from: "                    matcher.regex = '[0-9]';\n                    if (formatSpec.parseWidth) {\n                        matcher.regex += `{${formatSpec.parseWidth}}`;\n                    } else {\n                        matcher.regex += '+';\n                    }\n",
    to: '                    matcher.regex = `[0-9]${occurrences}`;\n',
  },
  {
    name: 'pad trunc',
    from: '        width = Math.trunc(width);\n',
    to: '',
  },
  {
    name: 'contains',
    from: "        if (typeof str === 'undefined' || typeof token === 'undefined') {\n            return undefined;\n        }\n\n        var result;\n\n        if (typeof token === 'string') {",
    to: "        if (typeof str === 'undefined') {\n            return undefined;\n        }\n\n        var result;\n\n        if (typeof token === 'string') {",
  },
  {
    name: 'fmt prefix',
    from: '                        return subpicture.substring(0, ii);\n                    }\n                }\n                return "";\n',
    to: '                        return subpicture.substring(0, ii);\n                    }\n                }\n',
  },
  {
    name: 'fmt suffix',
    from: '                        return subpicture.substring(ii + 1);\n                    }\n                }\n                return "";\n',
    to: '                        return subpicture.substring(ii + 1);\n                    }\n                }\n',
  },
  {
    name: 'filter await',
    from: 'var item = await input[index];',
    to: 'var item = input[index];',
  },
  {
    name: 'empty join',
    from: 'if (input.length === 0 && !reduce) {',
    to: 'if (input.length === 0) {',
  },
  {
    name: 'lexer elvis',
    from: "            if (currentChar === '?' && path.charAt(position + 1) === ':') {\n                // ?: default / elvis operator\n                position += 2;\n                return create('operator', '?:');\n            }\n            if (currentChar === '?' && path.charAt(position + 1) === '?') {\n                // ?? coalescing operator\n                position += 2;\n                return create('operator', '??');\n            }\n",
    to: '',
  },
  {
    name: 'sig variadic',
    from: "                            match.split('').forEach(function (single) {\n                                arg = args[argIndex];\n                                if (param.type === 'a') {\n                                    if (single === 'm') {\n                                        // missing (undefined)\n                                        arg = undefined;\n                                    } else {\n",
    to: "                            match.split('').forEach(function (single) {\n                                if (param.type === 'a') {\n                                    if (single === 'm') {\n                                        // missing (undefined)\n                                        arg = undefined;\n                                    } else {\n                                        arg = args[argIndex];\n",
  },
  {
    name: 'D2014 text',
    from: 'must not exceed 1e7.  Attempted',
    to: 'must not exceed 1e6.  Attempted',
  },
  {
    name: 'partial env',
    from: 'var env = createFrame(proc.environment || environment);',
    to: "var env = createFrame(proc.environment);\n        if (!proc.environment) {\n            Object.defineProperty(env, 'base', { value: environment.base, writable: true, configurable: true });\n        }",
  },
  {
    name: 'frame base',
    from: '            newFrame.base = enclosingEnvironment.base;',
    to: "            Object.defineProperty(newFrame, 'base', { value: enclosingEnvironment.base, writable: true, configurable: true });",
  },
  {
    name: 'exec_env hide',
    from: '                    exec_env.RegexEngine = RegExp;\n                }\n',
    to: "                    exec_env.RegexEngine = RegExp;\n                }\n                for (const k of ['options', 'createSequence', 'guardrails', 'base', 'depth', 'RegexEngine']) {\n                    Object.defineProperty(exec_env, k, { enumerable: false });\n                }\n",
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
