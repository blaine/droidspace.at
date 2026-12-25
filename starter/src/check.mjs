import { createHash } from 'node:crypto'

// An error whose message was written for the person who runs the app.
export class InputError extends Error {}
// Something no longer matches what that person approved. A run must stop.
export class Changed extends InputError {}
// Writing this item now could lose something. It waits, and has not failed.
export class Held extends InputError {}
export function check(ok, message, Kind = InputError) {
  if (!ok) throw new Kind(message)
}

export const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const isHash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
// The same value with its object keys in order, so that equal values hash alike.
export function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered)
  if (!value || typeof value !== 'object') return value
  const keys = Object.keys(value).sort()
  return Object.fromEntries(keys.map((key) => [key, ordered(value[key])]))
}
