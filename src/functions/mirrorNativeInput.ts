import { isArray, isDate, isPlainObject } from 'lodash-es'
import { DateTime } from 'luxon'
import deepUnwrapNative from './deepUnwrapNative'
import jsonataSafeResponse from './jsonataSafeResponse'
import { toJsonataUrl } from './parseUrl'
import { toJsonataDateTime } from './toJsonataDateTime'
import { markHostOwned, originalLambda } from './toHostArg'
import {
  ROOT_MEMBERS,
  existingJsonataNative,
  nativeMethod,
  toJsonataNative,
} from './toJsonataNative'
import { toJsonataReadableStream } from './toJsonataReadableStream'
import { unwrapNative } from './unwrapNative'

const STAMPED = Symbol('jsonataNativePropsStamped')

// stamped copy -> the caller's Date or byte view it was made from; view or
// copy of a container -> the caller's array or object
const NATIVE_ORIGINALS = new WeakMap<object, object>()
// the caller's Date or byte view -> its stamped copy, so every read of it
// gives the same copy
const STAMPED_COPIES = new WeakMap<object, object>()
// the caller's array or object -> its view
const VIEWS = new WeakMap<object, object>()
// the caller's array or object a view cannot stand for -> its latest copy
const COPIES = new WeakMap<object, object>()

/**
 * The caller's Date, byte view, array or object a copy or view was made
 * from, if `value` is one. toHostArg and deepUnwrapNative hand that back, as
 * 2.0 passed the caller's value itself.
 */
export function originalNative(value: object): object | undefined {
  return NATIVE_ORIGINALS.get(value)
}

// Own + non-enumerable so JSONata 2.2 can read it by name without exposing it via
// `.*` / `$keys` (matching 2.0 prototype visibility). Configurable so re-stamping
// never throws. On Cloudflare Workers, ArrayBuffer.byteLength is non-configurable
// and defineProperty throws — swallow that so re-entering evaluate with a parquet
// ArrayBuffer (destination/run_if context) does not abort the sync.
function stampOwnProp(target: object, name: string, value: unknown): boolean {
  try {
    Object.defineProperty(target, name, {
      value,
      enumerable: false,
      configurable: true,
    })
  } catch {
    // leave prototype getter; JSONata may still not see it, but we must not throw
  }
  return Object.prototype.hasOwnProperty.call(target, name)
}

function markStamped(node: object) {
  try {
    Object.defineProperty(node, STAMPED, { value: true })
  } catch {
    // ignore — worst case we re-attempt stamps (also guarded)
  }
}

// A stamped method's result (`date.toJSON()`): a Blob or ArrayBuffer is read
// through its wrapper, so `blob.slice(1).size` reads in an expression and the
// native itself is never changed; anything else is returned as it is.
function stampResult(result: unknown): unknown {
  if (result instanceof Promise) return result.then(stampResult)
  if (result instanceof Blob || result instanceof ArrayBuffer) {
    return toJsonataNative(result)
  }
  return result
}

// JSONata 2.0 read every member a native's prototype defines (`date.getHours()`,
// `blob.text()`, `buf.maxByteLength`). Stamp each one the native does not
// already have as its own: methods run on the native, getters stay live.
// Non-enumerable, so `$keys`, `.*` and `$string` see what they saw before.
// The native stays a plain native for host code: same results, same errors.
// `self` is the native they run on: a stamped copy runs them on the caller's
// own value, as 2.0 did.
function stampProtoMembers(target: object, self: object = target) {
  for (
    let proto = Object.getPrototypeOf(target);
    proto;
    proto = Object.getPrototypeOf(proto)
  ) {
    // the root prototype (Object.prototype, from any realm): only the
    // members 2.0 let an expression call
    const root = Object.getPrototypeOf(proto) === null
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (
        name === 'constructor' ||
        (root && !ROOT_MEMBERS.has(name)) ||
        Object.prototype.hasOwnProperty.call(target, name)
      ) {
        continue
      }
      const descriptor = Object.getOwnPropertyDescriptor(proto, name)
      try {
        if (descriptor?.get) {
          const get = descriptor.get
          Object.defineProperty(target, name, {
            get: () => stampResult(get.call(self)),
            enumerable: false,
            configurable: true,
          })
        } else if (typeof descriptor?.value === 'function') {
          const method = descriptor.value as (...args: unknown[]) => unknown
          Object.defineProperty(target, name, {
            value: nativeMethod(
              target,
              method,
              stampResult,
              unwrapNative,
              self
            ),
            enumerable: false,
            configurable: true,
            writable: true,
          })
        }
      } catch {
        // a native that will not take the member: leave it unread
      }
    }
  }
}

// A second view of the same bytes, at the same offset: it reads and writes
// what the caller's view does (`offset`, `byteOffset`, `buffer` included), as
// 2.0 used the caller's view itself.
function cloneArrayBufferView(view: ArrayBufferView): ArrayBufferView {
  const { buffer, byteOffset, byteLength } = view
  if (view instanceof DataView) {
    return new DataView(buffer, byteOffset, byteLength)
  }
  // `new Buffer(…)` is deprecated (DEP0005) and warns
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(view)) {
    return Buffer.from(buffer, byteOffset, byteLength)
  }
  const View = view.constructor as new (
    buffer: ArrayBufferLike,
    byteOffset: number,
    length: number
  ) => ArrayBufferView
  const length = byteLength / ((view as Uint8Array).BYTES_PER_ELEMENT || 1)
  const copy = new View(buffer, byteOffset, length)
  Object.setPrototypeOf(copy, Object.getPrototypeOf(view))
  return copy
}

function stampArrayBufferView(view: ArrayBufferView): ArrayBufferView {
  // Always clone. Unlike Blob/ArrayBuffer/Date, TypedArrays get a large set of
  // own method props for JSONata readability; keep that decoration off the
  // caller's instance.
  const cached = STAMPED_COPIES.get(view)
  if (cached) return cached as ArrayBufferView
  const target = cloneArrayBufferView(view)
  NATIVE_ORIGINALS.set(target, view)
  STAMPED_COPIES.set(view, target)

  let prototype = Object.getPrototypeOf(target)
  while (prototype) {
    const root = Object.getPrototypeOf(prototype) === null
    for (const name of Object.getOwnPropertyNames(prototype)) {
      if (
        name === 'constructor' ||
        (root && !ROOT_MEMBERS.has(name)) ||
        Object.prototype.hasOwnProperty.call(target, name)
      ) {
        continue
      }
      let member: unknown
      try {
        member = Reflect.get(target, name)
      } catch {
        continue
      }
      if (typeof member === 'function') {
        stampOwnProp(
          target,
          name,
          nativeMethod(
            target,
            member as (...args: unknown[]) => unknown,
            // `valueOf()` gives the view itself: the copy, as it was read
            result =>
              result === view
                ? target
                : ArrayBuffer.isView(result)
                ? stampArrayBufferView(result)
                : result,
            arg => arg,
            // run on the caller's view, as 2.0 did: Buffer's own methods
            // read `this.buffer`, which on the copy is the wrapper
            view
          )
        )
      } else if (name === 'buffer' && member instanceof ArrayBuffer) {
        // `bytes.buffer.byteLength`: the wrapper, so the caller's buffer is
        // not changed; host code is given the buffer itself (toHostArg)
        stampOwnProp(target, name, toJsonataNative(member))
      } else {
        stampOwnProp(target, name, member)
      }
    }
    prototype = Object.getPrototypeOf(prototype)
  }
  markStamped(target)
  return target
}

// Host `new Date()` (e.g. sync_job_run.started_at) — a copy with every Date
// method stamped as an own prop so JSONata 2.2 can call it. The copy is a
// real Date (unlike URL/Response wrappers), so instanceof / lodash isDate
// hold for $jsonToParquet and other custom functions mid-expression. The
// caller's Date is left as it was; toHostArg and deepUnwrapNative hand it
// back in place of the copy, as 2.0 passed the Date itself.
function stampDateInstance(date: Date): Date {
  if ((date as unknown as Record<symbol, unknown>)[STAMPED]) {
    return date
  }
  const cached = STAMPED_COPIES.get(date)
  if (cached) return cached as Date
  const target = new Date(date.getTime())
  Object.setPrototypeOf(target, Object.getPrototypeOf(date))
  for (const key of Object.keys(date)) {
    stampOwnProp(target, key, (date as unknown as Record<string, unknown>)[key])
    Object.defineProperty(target, key, { enumerable: true })
  }
  stampProtoMembers(target, date)
  markStamped(target)
  NATIVE_ORIGINALS.set(target, date)
  STAMPED_COPIES.set(date, target)
  return target
}

type Mode = {
  // give a native that already has a toJsonataNative wrapper that wrapper
  reuseWrappers: boolean
  // the value is the caller's: mark its null-prototype objects (toHostArg)
  hostOwned: boolean
}

type Walk = Mode & {
  // each node's result; an unchanged node maps to itself
  seen: Map<object, unknown>
  // times a node that maps to itself was reached again: a back-reference
  // in a cycle, or a node shared by two parents
  backRefs: number
  // views made in this walk
  views: number
}

/**
 * Make native inputs readable by JSONata 2.2 expressions (which only see own
 * properties): read Date and byte views through stamped copies, wrap
 * ReadableStream, and give every other class instance a toJsonataNative
 * wrapper. An array or object that holds one is read through a view of the
 * caller's own value: reads and writes go to that value, as in 2.0, and each
 * child is read through its wrapper or copy. One with a read-only prop (a
 * frozen one) is copied instead. Plain JSON is left as it is. Cycle-safe.
 *
 * `reuseWrappers` is for a Truto function's result: a native it got unwrapped
 * (see toHostArg) goes back into the wrapper it came out of, and URL/Response
 * keep their older wrappers. Input never takes it.
 */
function mirrorNativeInput<T>(
  value: T,
  reuseWrappers = false,
  hostOwned = !reuseWrappers
): T {
  if (!value || typeof value !== 'object') return value
  for (;;) {
    const walk: Walk = {
      seen: new Map(),
      backRefs: 0,
      views: 0,
      reuseWrappers,
      hostOwned,
    }
    const result = mirrorNativeInputInner(value, walk)
    // A cycle: walk again until no new view is made, so a back-reference
    // to a container that got a view reads through that view.
    if (walk.backRefs === 0 || walk.views === 0) return result as T
  }
}

// A container whose child changed: its view, or a copy when a view cannot
// stand for it.
function containerView(
  original: object,
  walk: Walk,
  copy: () => object
): object {
  const existing = VIEWS.get(original)
  if (existing) return existing
  for (const key of Reflect.ownKeys(original)) {
    if (Array.isArray(original) && key === 'length') continue
    // a proxy must give a read-only prop's own value: copy, keeping the
    // original's frozen or sealed state so a write fails as it did
    const descriptor = Object.getOwnPropertyDescriptor(original, key)
    if (
      descriptor &&
      !descriptor.configurable &&
      descriptor.writable === false
    ) {
      const out = copy()
      if (Object.isFrozen(original)) Object.freeze(out)
      else if (Object.isSealed(original)) Object.seal(out)
      else if (!Object.isExtensible(original)) Object.preventExtensions(out)
      NATIVE_ORIGINALS.set(out, original)
      COPIES.set(original, out)
      return out
    }
  }
  const mode: Mode = {
    reuseWrappers: walk.reuseWrappers,
    hostOwned: walk.hostOwned,
  }
  const view = new Proxy(original, viewHandler(mode))
  VIEWS.set(original, view)
  NATIVE_ORIGINALS.set(view, original)
  walk.views++
  return view
}

// A child as an expression reads it from a view
function readChild(value: unknown, mode: Mode): unknown {
  if (!value || typeof value !== 'object') return value
  const view = VIEWS.get(value) ?? COPIES.get(value)
  if (view) return view
  if (Array.isArray(value)) return value
  const proto = Object.getPrototypeOf(value)
  if (proto === Object.prototype || proto === null) {
    const lambda = mode.reuseWrappers && originalLambda(value)
    return lambda || value
  }
  // a native read before: the same copy or wrapper, found fast
  const known = STAMPED_COPIES.get(value) ?? existingJsonataNative(value)
  if (known) return known
  return mirrorNativeInput(value, mode.reuseWrappers, mode.hostOwned)
}

// A value an expression writes through a view, as 2.0 wrote it: the caller's
// native or value for a wrapper, copy or view, and host-shaped objects
function writeChild(value: unknown, mode: Mode): unknown {
  if (!value || typeof value !== 'object') return value
  const original = NATIVE_ORIGINALS.get(value)
  if (original) return original
  const native = unwrapNative(value)
  if (native !== value) return native
  const written = deepUnwrapNative(value)
  // so a later read gets views for what it holds
  mirrorNativeInput(written, mode.reuseWrappers, mode.hostOwned)
  return written
}

function viewHandler(mode: Mode): ProxyHandler<object> {
  return {
    get(target, key) {
      const value = Reflect.get(target, key)
      return typeof key === 'symbol' ? value : readChild(value, mode)
    },
    getOwnPropertyDescriptor(target, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(target, key)
      if (
        descriptor &&
        'value' in descriptor &&
        descriptor.configurable &&
        typeof key !== 'symbol'
      ) {
        descriptor.value = readChild(descriptor.value, mode)
      }
      return descriptor
    },
    set(target, key, value) {
      return Reflect.set(target, key, writeChild(value, mode))
    },
    defineProperty(target, key, descriptor) {
      if ('value' in descriptor) {
        descriptor = {
          ...descriptor,
          value: writeChild(descriptor.value, mode),
        }
      }
      return Reflect.defineProperty(target, key, descriptor)
    },
  }
}

function mirrorNativeInputInner(value: unknown, walk: Walk): unknown {
  if (!value || typeof value !== 'object') {
    return value
  }
  const seen = walk.seen.get(value)
  if (seen !== undefined) {
    if (seen === value) {
      walk.backRefs++
      // a container still being walked that got a view in an earlier walk
      return VIEWS.get(value) ?? value
    }
    return seen
  }

  // Plain JSON (arrays and Object.prototype objects) is almost all of any
  // input, so test for it first and walk it without allocating; a container
  // gets a view only once a child actually changes.
  if (Array.isArray(value)) {
    walk.seen.set(value, value)
    let next: unknown[] | undefined
    for (let i = 0; i < value.length; i++) {
      const child = mirrorNativeInputInner(value[i], walk)
      if (next) {
        next.push(child)
      } else if (child !== value[i]) {
        next = value.slice(0, i)
        next.push(child)
      }
    }
    if (!next) return value
    const out = containerView(value, walk, () => next as unknown[])
    walk.seen.set(value, out)
    return out
  }
  const proto = Object.getPrototypeOf(value)
  if (proto === Object.prototype || proto === null) {
    // already a JSONata-safe wrapper: readable as-is, don't walk its methods
    if (unwrapNative(value) !== value) return value
    // a lambda copy toHostArg made, handed back: the lambda itself
    const lambda = walk.reuseWrappers && originalLambda(value)
    if (lambda) return lambda
    return mirrorRecord(value as Record<string, unknown>, walk)
  }

  const wrapper = walk.reuseWrappers && existingJsonataNative(value as object)
  if (wrapper) return wrapper
  // Blob, File, ArrayBuffer: a wrapper, so the caller's native keeps no
  // props of ours (on Workers an ArrayBuffer will not take them anyway)
  if (value instanceof Blob || value instanceof ArrayBuffer) {
    return toJsonataNative(value)
  }
  if (ArrayBuffer.isView(value)) {
    return stampArrayBufferView(value)
  }
  if (isDate(value)) {
    return stampDateInstance(value as Date)
  }
  if (DateTime.isDateTime(value)) {
    return toJsonataDateTime(value)
  }
  if (
    typeof ReadableStream !== 'undefined' &&
    value instanceof ReadableStream
  ) {
    return toJsonataReadableStream(value)
  }
  // a plain object from another realm (lodash's wider definition)
  if (isPlainObject(value)) {
    if (unwrapNative(value) !== value) return value
    return mirrorRecord(value as Record<string, unknown>, walk)
  }
  if (walk.reuseWrappers) {
    // a Truto function's result keeps the shapes it always had
    if (value instanceof URL) return toJsonataUrl(value)
    if (typeof Response !== 'undefined' && value instanceof Response) {
      return jsonataSafeResponse(value)
    }
    return value
  }
  // Any other class instance in the input (URL, Response, Headers, Map,
  // URLSearchParams, Error, an object with its own prototype, …): a wrapper
  // that reads like the native did in JSONata 2.0. It lists the native's own
  // keys and answers every member its prototype defines. Truto functions
  // and the caller get the native back.
  if (value instanceof Promise) return value
  return toJsonataNative(value as object)
}

function mirrorRecord(record: Record<string, unknown>, walk: Walk): unknown {
  // a caller's null-prototype object stays one, as 2.0 left it
  const nullProto = Object.getPrototypeOf(record) === null
  if (nullProto && walk.hostOwned) markHostOwned(record)
  walk.seen.set(record, record)
  const keys = Object.keys(record)
  let next: unknown[] | undefined
  for (let i = 0; i < keys.length; i++) {
    const child = record[keys[i]]
    const mirrored = mirrorNativeInputInner(child, walk)
    if (next) {
      next[i] = mirrored
    } else if (mirrored !== child) {
      next = new Array(keys.length)
      for (let j = 0; j < i; j++) next[j] = record[keys[j]]
      next[i] = mirrored
    }
  }
  if (!next) return record
  const values = next
  const out = containerView(record, walk, () => {
    const copy: Record<string, unknown> = nullProto ? Object.create(null) : {}
    if (nullProto && walk.hostOwned) markHostOwned(copy)
    for (let i = 0; i < keys.length; i++) {
      // Define rather than assign so a data key named "__proto__" stays data.
      Object.defineProperty(copy, keys[i], {
        value: values[i],
        enumerable: true,
        configurable: true,
        writable: true,
      })
    }
    return copy
  })
  walk.seen.set(record, out)
  return out
}

export default mirrorNativeInput
