// The answer of a server, or of a proxy in front of it, that got too many requests.

import { isRefusal } from './refusal.mjs'

// Any server can send this header, so take a plain number of seconds and at most a day.
function secondsIn(headers) {
  const [seconds] = /^[1-9]\d{0,4}$/.exec(headers?.get?.('retry-after')) ?? []
  return seconds && seconds <= 86400 ? { retryAfter: Number(seconds) } : {}
}
// Finds it wherever a library put it. An error around it can repeat the status without
// the headers, which say how long to wait.
export function tooMany(error, seen = new Set()) {
  if (!(error instanceof Error) || seen.has(error)) return
  seen.add(error)
  const { status, statusCode, response, headers = response?.headers } = error
  // For an answer that isn't JSON, a sign-in library gives a status of its own.
  const limited = [status, statusCode, response?.status].includes(429)
  if (limited && headers) return secondsIn(headers)
  for (const inner of [error.cause, ...(error.errors ?? [])]) {
    const found = tooMany(inner, seen)
    if (found) return found
  }
  if (limited) return {}
}
// Did a server say nothing at all, or only that it has a fault of its own? Then neither the
// account nor its access is the reason. An answer that was too large for us has a status like
// a fault, but the server did answer.
const lost =
  /^(UND_ERR_|ECONN|EHOST|ENET|EPIPE|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ETIMEOUT|ESERVFAIL|EREFUSED)/
// The sign-in library gives a request that never arrived a status as well.
const lostBy = (e, depth = 0) =>
  e instanceof Error && depth < 8 && (lost.test(e.code) || lostBy(e.cause, depth + 1))
export function isSilent(error) {
  const all = new Set()
  const add = (one) => {
    if (!(one instanceof Error) || all.has(one) || all.size > 20) return
    all.add(one)
    for (const inner of [one.cause, ...(one.errors ?? [])]) add(inner)
  }
  add(error)
  const status = (e) =>
    lostBy(e) ? undefined : (e.status ?? e.statusCode ?? e.response?.status)
  const each = [...all]
  return (
    !each.some(
      (e) =>
        isRefusal(e) ||
        e.message === 'Response too large' ||
        (status(e) >= 400 && status(e) < 500),
    ) &&
    each.some((e) => e.name === 'TimeoutError' || lost.test(e.code) || status(e) >= 500)
  )
}
// What a server still allows after a request that it took, if it says so. The header names
// the limit that ends first, in points, and the time at which it starts anew, in seconds.
export function roomIn(headers, now = Date.now()) {
  const read = (name) => {
    const value = headers?.get?.('ratelimit-' + name) ?? ''
    return /^\d{1,12}$/.test(value) ? Number(value) : undefined
  }
  const [limit, remaining, reset] = ['limit', 'remaining', 'reset'].map(read)
  if (!limit || remaining === undefined) return
  const seconds = Math.ceil(reset - now / 1000)
  return {
    limit,
    remaining,
    resetIn: seconds > 0 && seconds <= 86400 ? seconds : undefined,
  }
}
export function time(seconds) {
  if (!seconds) return 'a few minutes'
  const minutes = Math.ceil(seconds / 60)
  const [count, unit] =
    minutes > 90 ? [Math.ceil(minutes / 60), 'hour'] : [minutes, 'minute']
  return `about ${count} ${unit}${count === 1 ? '' : 's'}`
}
// For a command. Our apps read the time from these words, so they stay as they are.
export const waitFor = (seconds) => 'Wait ' + time(seconds)
