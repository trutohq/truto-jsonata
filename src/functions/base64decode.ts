function base64decode(base64: string, urlSafe = false): string {
  if (urlSafe) {
    // The bundler may rename `base64`, so give 2.x's error text ourselves.
    if (
      base64 != null &&
      typeof (base64 as unknown as { replace?: unknown }).replace !== 'function'
    ) {
      throw new TypeError('base64.replace is not a function')
    }
    base64 = base64.replace(/-/g, '+').replace(/_/g, '/')
  }
  const binary = atob(base64)
  const len = binary.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}

export default base64decode
