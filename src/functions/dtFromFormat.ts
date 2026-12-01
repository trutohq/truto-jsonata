import { DateTime, DateTimeOptions } from 'luxon'
import { toJsonataDateTime } from './toJsonataDateTime'

function dtFromFormat(date: string, format: string, options?: DateTimeOptions) {
  let dt: DateTime
  if (format === 'RFC2822') {
    // luxon calls s.replace(...) on the text; the bundler may rename `s`, so
    // give 2.x's error text ourselves.
    if (
      date != null &&
      typeof (date as unknown as { replace?: unknown }).replace !== 'function'
    ) {
      throw new TypeError('s.replace is not a function')
    }
    dt = DateTime.fromRFC2822(date, options)
  } else if (format === 'ISO') {
    dt = DateTime.fromISO(date, options)
  } else if (format === 'fromSeconds') {
    dt = DateTime.fromSeconds(parseInt(date), options)
  } else {
    dt = DateTime.fromFormat(date, format, options)
  }
  return toJsonataDateTime(dt)
}

export default dtFromFormat
