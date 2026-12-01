import { ROOT_MEMBERS, nativeMethod } from './toJsonataNative'
import {
  NATIVE_READABLE_STREAM,
  NATIVE_READABLE_STREAM_READER,
  unwrapNative,
} from './unwrapNative'

// JSONata 2.0 saw the raw stream and reader: no own keys, so `&`,
// conditions and key lists see an empty object, and every member its
// prototype defines could be read (`locked`, `getReader()`, `pipeTo`,
// `values`, `toString()`). Members here are own but not enumerable, so
// JSONata 2.2 can read them and key lists stay empty. Methods run on the
// native, as nativeMethod calls them; a stream or reader they return is
// wrapped the same way.
const STREAMS = new WeakMap<object, object>()

function isReader(value: unknown): value is ReadableStreamDefaultReader {
  return (
    typeof ReadableStreamDefaultReader !== 'undefined' &&
    value instanceof ReadableStreamDefaultReader
  )
}

function toJsonataStreamValue(value: unknown): unknown {
  if (value instanceof Promise) return value.then(toJsonataStreamValue)
  if (Array.isArray(value)) return value.map(toJsonataStreamValue)
  if (
    typeof ReadableStream !== 'undefined' &&
    value instanceof ReadableStream
  ) {
    return toJsonataReadableStream(value)
  }
  if (isReader(value)) return wrap(value, NATIVE_READABLE_STREAM_READER)
  return value
}

function wrap(native: object, marker: symbol): object {
  const known = STREAMS.get(native)
  if (known) return known
  const value = {}
  STREAMS.set(native, value)
  for (
    let proto = Object.getPrototypeOf(native);
    proto;
    proto = Object.getPrototypeOf(proto)
  ) {
    const root = Object.getPrototypeOf(proto) === null
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (
        name === 'constructor' ||
        (root && !ROOT_MEMBERS.has(name)) ||
        Object.prototype.hasOwnProperty.call(value, name)
      ) {
        continue
      }
      const descriptor = Object.getOwnPropertyDescriptor(proto, name)
      if (descriptor?.get) {
        const get = descriptor.get
        Object.defineProperty(value, name, {
          get: () => toJsonataStreamValue(get.call(native)),
          enumerable: false,
          configurable: true,
        })
      } else if (typeof descriptor?.value === 'function') {
        Object.defineProperty(value, name, {
          value: nativeMethod(
            native,
            descriptor.value as (...args: unknown[]) => unknown,
            toJsonataStreamValue,
            unwrapNative
          ),
          enumerable: false,
          configurable: true,
          writable: true,
        })
      }
    }
  }
  Object.defineProperty(value, marker, { value: native, enumerable: false })
  return value
}

export function toJsonataReadableStream(stream: ReadableStream) {
  return wrap(stream, NATIVE_READABLE_STREAM)
}
