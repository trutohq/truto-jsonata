import { DateTime } from 'luxon'
import { describe, expect, it } from 'vitest'
import trutoJsonata from '../index'

type Fn = (...args: unknown[]) => unknown

// The three ways a caller hands JSONata its own function. Each gets values
// as under JSONata 2.0.
const WAYS: [string, (expression: string, name: string, fn: Fn) => unknown][] =
  [
    ['bindings', (e, name, fn) => trutoJsonata(e).evaluate({}, { [name]: fn })],
    [
      'assign',
      (e, name, fn) => {
        const expr = trutoJsonata(e)
        expr.assign(name, fn)
        return expr.evaluate({})
      },
    ],
    [
      'registerFunction',
      (e, name, fn) => {
        const expr = trutoJsonata(e)
        expr.registerFunction(name, fn)
        return expr.evaluate({})
      },
    ],
  ]

const protoName = (value: unknown) =>
  Object.getPrototypeOf(value) === null ? 'null' : 'Object'

describe.each(WAYS)("a caller's own function (%s)", (_, run) => {
  it('a clone that returns its argument: the transform changes that object', async () => {
    expect(
      await run(
        '($o := {"a": {"x": 1}}; $t := $o ~> | a | {"b": {"k": 1}} |; $jsToXml($o))',
        'clone',
        (x: unknown) => x
      )
    ).toBe('<a>\n    <x>1</x>\n    <b>\n        <k>1</k>\n    </b>\n</a>')
  })

  it('gets the object itself, so a change in place shows', async () => {
    expect(
      await run(
        '($o := {"a": 1}; $r := $f($o); [$o, $o = $r])',
        'f',
        (x: unknown) => {
          ;(x as Record<string, unknown>).added = 1
          return x
        }
      )
    ).toEqual([{ a: 1, added: 1 }, true])
  })

  it('gets objects with Object.prototype', async () => {
    expect(
      await run('$f({"a": {"b": 1}})', 'f', (x: unknown) =>
        [protoName(x), protoName((x as { a: unknown }).a), String(x)].join('|')
      )
    ).toBe('Object|Object|[object Object]')
  })

  it('gets a real luxon DateTime and can return one', async () => {
    expect(
      await run(
        '$f($dtFromIso("2024-01-02T03:04:05Z").toUTC())',
        'f',
        (x: unknown) => DateTime.isDateTime(x) && (x as DateTime).toISO()
      )
    ).toBe('2024-01-02T03:04:05.000Z')
    expect(
      await run('$f().year', 'f', () =>
        DateTime.fromISO('2024-01-02T03:04:05Z', { zone: 'utc' })
      )
    ).toBe(2024)
  })
})

describe("the caller's own null-prototype objects", () => {
  const input = () => ({
    n: Object.assign(Object.create(null), {
      a: 1,
      inner: Object.assign(Object.create(null), { b: 2 }),
    }),
  })

  it('reach a function as they are, and stay as they are', async () => {
    const value = input()
    expect(
      await trutoJsonata('[$f(n), $f(n.inner)]').evaluate(value, {
        f: (x: unknown) => protoName(x),
      })
    ).toEqual(['null', 'null'])
    expect(protoName(value.n)).toBe('null')
    // 2.0 handed xml-js the null-prototype object too, and it threw
    await expect(trutoJsonata('$jsToXml(n)').evaluate(input())).rejects.toThrow(
      'element.hasOwnProperty is not a function'
    )
  })
})

describe('2.0 error text from Truto functions', () => {
  it.each([
    ['$base64decode(5, true)', 'base64.replace is not a function'],
    ['$dtFromFormat(5, "RFC2822")', 's.replace is not a function'],
    [
      '$bufferToString(null)',
      "Cannot read properties of null (reading 'toString')",
    ],
    [
      '($w := function($a) { $each($a, $string) }; $w({"a": 1}))',
      'func.apply is not a function',
    ],
    [
      '($w := function($a) { $sift($a, $boolean) }; $w({"a": 1}))',
      'func.apply is not a function',
    ],
  ])('%s', async (expression, message) => {
    await expect(trutoJsonata(expression).evaluate({})).rejects.toMatchObject({
      name: 'TypeError',
      message,
    })
  })

  it('$getDataUri and $bufferToString take any value as 2.0 did', async () => {
    expect(await trutoJsonata('$bufferToString({"a": 1})').evaluate({})).toBe(
      '[object Object]'
    )
    await expect(
      trutoJsonata('$getDataUri(5, "text/plain")').evaluate({})
    ).rejects.toMatchObject({ code: 'ERR_INVALID_ARG_TYPE' })
  })
})

describe("the caller's native values, as 2.0 read them", () => {
  it('a Date in the input is read but not changed, and comes back itself', async () => {
    const d = new Date(5)
    const result = (await trutoJsonata('{"t": d.getTime(), "d": d}').evaluate({
      d,
    })) as { t: number; d: Date }
    expect(result).toEqual({ t: 5, d })
    expect(result.d).toBe(d)
    expect(Object.getOwnPropertyNames(d)).toEqual([])
  })

  it('a Buffer in the input reads and writes the same bytes and comes back itself', async () => {
    const x = Buffer.from('hello')
    const result = (await trutoJsonata('[x.offset, x.toString(), x]').evaluate({
      x,
    })) as unknown[]
    expect(result).toEqual([x.byteOffset, 'hello', x])
    expect(result[2]).toBe(x)
  })

  it('Object.prototype methods and 2.0 receivers', async () => {
    const input = () => ({ b: new Blob(['hi']), u: new URL('https://a.b/') })
    expect(
      await trutoJsonata(
        '[b.toString(), b.toLocaleString(), u.toString(), $map([1], b.toString)]'
      ).evaluate(input())
    ).toEqual([
      '[object Blob]',
      '[object Blob]',
      'https://a.b/',
      '[object Null]',
    ])
  })

  it('a native method keeps its parameter count', async () => {
    const result = (await trutoJsonata('$merge([h, {}])').evaluate({
      h: new Headers(),
    })) as Record<string, { length: number }>
    expect(result.append.length).toBe(2)
    expect(result.get.length).toBe(1)
  })

  it('a stream lists every member 2.0 listed', async () => {
    const result = (await trutoJsonata('$merge([s, {}])').evaluate({
      s: new ReadableStream(),
    })) as Record<string, unknown>
    for (const key of ['cancel', 'getReader', 'pipeThrough', 'pipeTo', 'tee']) {
      expect(typeof result[key]).toBe('function')
    }
    expect((result.cancel as Fn).length).toBe(0)
    expect(
      await trutoJsonata('s.toString()').evaluate({ s: new ReadableStream() })
    ).toBe('[object ReadableStream]')
  })

  it('an array result keeps its jsonata flags', async () => {
    const result = (await trutoJsonata('arr.{"x": a}').evaluate({
      arr: [{ a: 1 }, { a: 2 }],
    })) as { sequence?: boolean }
    expect(result.sequence).toBe(true)
  })

  it('a null-prototype object in the input comes back as it was', async () => {
    const n = Object.assign(Object.create(null), { a: 1 })
    const result = await trutoJsonata('{"n": n}.n').evaluate({ n })
    expect(result).toBe(n)
  })

  it("leaves the caller's natives and containers as they were", async () => {
    const own = (v: object) =>
      Object.getOwnPropertyNames(v).filter(n => !/^\d+$/.test(n))
    const blob = new Blob(['hello'], { type: 'text/plain' })
    const file = new File(['body'], 'a.txt', { type: 'text/plain' })
    const ab = new TextEncoder().encode('bytes').buffer
    const buf = Buffer.from('buffer!')
    const n = { list: [blob, { file }], ab, buf, d: new Date(0) }
    const result = (await trutoJsonata(
      `[blob.size, file.name, ab.byteLength, buf.buffer.byteLength > 0,
        buf.slice(1).toString(), buf.subarray(2).toString(),
        blob.stream().locked]`
    ).evaluate({ blob, file, ab, buf, n })) as unknown[]
    expect(result).toEqual([5, 'a.txt', 5, true, 'uffer!', 'ffer!', false])
    expect(await trutoJsonata('n').evaluate({ n })).toBe(n)
    expect(await trutoJsonata('n.list').evaluate({ n })).toBe(n.list)
    for (const v of [blob, file, ab, buf, buf.buffer]) {
      expect(own(v)).toEqual([])
    }
  })

  it("writes reach the caller's object that holds a native, as in 2.0", async () => {
    const make = () => ({ list: [new Date(0), { at: new Date(1) }], k: 1 })
    const tagged = make()
    const added = await trutoJsonata(
      '($tag(n.list[1]); n.list[1].added)'
    ).evaluate(
      { n: tagged },
      { tag: (v: Record<string, unknown>) => (v.added = 1) }
    )
    expect(added).toBe(1)
    expect(tagged.list[1]).toEqual({ at: new Date(1), added: 1 })

    const cloned = make()
    const both = await trutoJsonata(
      '($x := n ~> |$|{"k": 2}|; [$x.k, n.k])'
    ).evaluate({ n: cloned }, { clone: (v: unknown) => v })
    expect(both).toEqual([2, 2])
    expect(cloned.k).toBe(2)

    const frozen = Object.freeze({ d: new Date(9) })
    expect(await trutoJsonata('f.d.getTime()').evaluate({ f: frozen })).toBe(9)
  })
})
