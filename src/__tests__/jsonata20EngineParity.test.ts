import { describe, expect, it } from 'vitest'
import trutoJsonata from '../index'

// Expressions whose JSONata 2.2 result differs from 2.0 and that the bundled
// jsonata patches (scripts/jsonata20Patches.ts) bring back to the 2.0 result.
// Each expected value is what 2.0 gave. A row is [expression, expected,
// input?], where expected is the result, or { code } / { name } and the
// message for an error.
type Row = [string, unknown, unknown?]
const ROWS: Row[] = [
  ['$toMillis("2024-01-01-02")', null],
  ['$toMillis("2024T10:10:10T10:10:10")', null],
  ['$pad("ab",4.5)', { name: 'RangeError', message: 'Invalid array length' }],
  [
    'items#$i{"k":$i}',
    {
      name: 'TypeError',
      message: "Cannot read properties of undefined (reading '@')",
    },
    {},
  ],
  ['$pad("ab",-4.5)', { name: 'RangeError', message: 'Invalid array length' }],
  ['$pad("abcd",4.5)', { name: 'RangeError', message: 'Invalid array length' }],
  [
    'items@$x{"k":$x}',
    {
      name: 'TypeError',
      message: "Cannot read properties of undefined (reading '@')",
    },
    {},
  ],
  ['$fromMillis(1704067200000,"[M,1-2]/[D,1-2]")', '01/01'],
  ['$fromMillis(1704067200000,"[M1,*-2] [D1,*-3]")', '01 001'],
  ['$toMillis("2024115","[Y0001][M01][D01]")', undefined],
  [
    '$toMillis("20240115103030","[Y0001][M01][D01][H01][m01][s01]")',
    1708984980000,
  ],
  [
    '$toMillis("2024-01-15 10:30:30.5","[Y0001]-[M01]-[D01] [H01]:[m01]:[s01].[f001]")',
    1705314630005,
  ],
  [
    '$toMillis("2024-01-15 10:30:30.123456","[Y0001]-[M01]-[D01] [H01]:[m01]:[s01].[f001]")',
    1705314753456,
  ],
  [
    '$toMillis("2024-01-15 10:30:30.05","[Y0001]-[M01]-[D01] [H01]:[m01]:[s01].[f]")',
    1705314630005,
  ],
  ['$toMillis("2024-1-15","[Y0001]-[M01]-[D01]")', undefined],
  ['$toMillis("2024-001-15","[Y0001]-[M01]-[D01]")', undefined],
  ['function($a1,$a2)<n+>{[$a1,$a2]}(1,2)', [1, 1]],
  ['function($a,$b)<s+>{$a&$b}("x","y")', 'xx'],
  [
    'a ?? "d"',
    {
      code: 'S0211',
      message: 'The symbol "?" cannot be used as a unary operator',
    },
  ],
  [
    'a ?: "d"',
    {
      code: 'S0211',
      message: 'The symbol ":" cannot be used as a unary operator',
    },
  ],
  [
    'a ?? ',
    {
      code: 'S0211',
      message: 'The symbol "?" cannot be used as a unary operator',
    },
  ],
  [
    '"x" ?? ',
    {
      code: 'S0211',
      message: 'The symbol "?" cannot be used as a unary operator',
    },
  ],
  ['($x:=5; $eval(?)("$x"))', undefined],
  [
    '$eval(?)("$string(1)")',
    {
      code: 'D3121',
      message:
        'Dynamic error evaluating the expression passed to function eval: "Attempted to invoke a non-function"',
    },
  ],
  ['($x:=5; $f:=$eval(?); $f("$x + 1"))', undefined],
  [
    '$contains("ab",$nothing)',
    {
      name: 'TypeError',
      message: "Cannot read properties of undefined (reading 'apply')",
    },
  ],
  [
    '$formatNumber(5,"abc")',
    {
      name: 'TypeError',
      message: "Cannot read properties of undefined (reading 'length')",
    },
  ],
  [
    '[1..10000001]',
    {
      code: 'D2014',
      message:
        'The size of the sequence allocated by the range operator (..) must not exceed 1e6.  Attempted to allocate 10000001.',
    },
  ],
  [
    'a ?? b',
    {
      code: 'S0211',
      message: 'The symbol "?" cannot be used as a unary operator',
    },
  ],
  [
    '$string(a ?: "b")',
    {
      code: 'S0211',
      message: 'The symbol ":" cannot be used as a unary operator',
    },
  ],
]

const isError = (value: unknown) =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  ('code' in value || 'name' in value)

describe('jsonata 2.0 engine results', () => {
  it.each(ROWS)('%s', async (expression, expected, input) => {
    // a parse error throws from trutoJsonata itself
    const run = (async () => trutoJsonata(expression).evaluate(input ?? {}))()
    if (isError(expected)) {
      await expect(run).rejects.toMatchObject(expected as object)
    } else {
      const result = await run
      expect(
        result === undefined ? undefined : JSON.parse(JSON.stringify(result))
      ).toEqual(expected)
    }
  })

  // 2.2 links every frame back to the root, so a lambda in the result was a
  // cycle and could not be serialized; 2.0 frames had no such link.
  it.each([
    '$contains("ab", ?)',
    '{"f":function($x){$x}}',
    'function($x){$x}',
    '{"a":function($x){$x}}.*',
    '{"f":$substring(?,0,1)}',
  ])('%s serializes', async expression => {
    const result = await trutoJsonata(expression).evaluate({})
    expect(() => JSON.stringify(result)).not.toThrow()
  })
})
