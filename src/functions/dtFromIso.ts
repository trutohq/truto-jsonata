import { DateTime } from 'luxon'
import { toJsonataDateTime } from './toJsonataDateTime'

// One parameter, as in 2.x: jsonata passes an index as the second argument
// when the function is a $map/$filter callback, so it must not take a zone.
function dtFromIso(arg: string) {
  return toJsonataDateTime(DateTime.fromISO(arg))
}

export default dtFromIso
