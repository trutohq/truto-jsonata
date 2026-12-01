import jsonata from 'jsonata'
import { DateTime } from 'luxon'
import dtFromIso from '../functions/dtFromIso'
import { registerDatetimeExtensions } from '../presets/datetime'
import { describe, expect, it } from 'vitest'

describe('dtFromIso', () => {
  it('should convert a valid ISO string to a jsonata-safe date object', () => {
    const isoString = '2023-10-01T12:00:00.000Z'
    const result = dtFromIso(isoString)
    expect(result.isValid).toBe(true)
    expect(result.year).toBe(2023)
    expect(result.toUTC().toISO()).toBe('2023-10-01T12:00:00.000Z')
  })

  it('should handle an invalid ISO string', () => {
    const invalidIsoString = 'invalid-date'
    const result = dtFromIso(invalidIsoString)
    expect(result.isValid).toBe(false)
  })

  it('should handle an empty string', () => {
    const emptyString = ''
    const result = dtFromIso(emptyString)
    expect(result.isValid).toBe(false)
  })

  it('should handle a null value', () => {
    const result = dtFromIso(null as unknown as string)
    expect(result.isValid).toBe(false)
  })

  it('should handle an undefined value', () => {
    const result = dtFromIso(undefined as unknown as string)
    expect(result.isValid).toBe(false)
  })

  // 2.x took one parameter: a $map/$filter callback passes the index second.
  it('ignores a zone given as the second argument, as 2.x did', () => {
    const result = (dtFromIso as (...args: unknown[]) => DateTime)(
      '2024-03-01T10:00:00Z',
      'Asia/Kolkata'
    )
    expect(result.isValid).toBe(true)
    expect(result.toISO()).toBe(
      DateTime.fromISO('2024-03-01T10:00:00Z').toISO()
    )
  })

  // 2.x ignored the second argument; stored mappings pass a format there.
  it('ignores a second argument that is not a zone', () => {
    const result = dtFromIso('2024-03-01', 'yyyy-LL-dd')
    expect(result.isValid).toBe(true)
    expect(result.toUTC().toISO()).toBe(
      DateTime.fromISO('2024-03-01').toUTC().toISO()
    )
  })

  it('exposes .year to JSONata 2.2+ expressions', async () => {
    const expr = registerDatetimeExtensions(
      jsonata('$dtFromIso("2024-01-15T00:00:00.000Z", "UTC").year')
    )
    await expect(expr.evaluate({})).resolves.toBe(2024)
  })
})
