/// <reference types="@cloudflare/workers-types" />

import { unwrapNative, unwrapReadableStream } from './unwrapNative'

async function bufferToString(
  value: Buffer | ReadableStream | unknown,
  encoding: BufferEncoding | undefined
) {
  const stream = unwrapReadableStream(value)
  if (stream) {
    const chunks: Buffer[] = []
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk))
    }
    const buffer = Buffer.concat(chunks as readonly Uint8Array[])
    return buffer.toString(encoding)
  }
  // As in 2.x: the value's own toString(encoding). A Buffer decodes; other
  // bytes and objects give their default text; null throws.
  const native = unwrapNative(value) as {
    toString?(encoding?: string): string
  }
  if (native != null && typeof native.toString !== 'function') {
    // 2.x's text for a value without toString (a null-prototype object)
    throw new TypeError('value.toString is not a function')
  }
  return (native as { toString(encoding?: string): string }).toString(encoding)
}

export default bufferToString
