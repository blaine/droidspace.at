// Learn from the console that a Space changed. The console only says that
// something changed. Every read still goes to the Space with its own access.
import { setTimeout as delay } from 'node:timers/promises'
import { createSafeFetch } from '@atproto-labs/fetch-node'

const second = 1000
const minute = 60 * second
const longest = 25
const shortest = 5
const perRequest = 16
const pause = (ms, signal) => delay(ms, undefined, { signal }).catch(() => {})

/**
 * @param {{
 *   list: () => Promise<{ key: string, console: string, space: string }[]>,
 *   check: (key: string) => Promise<void>,
 *   request: (url: string, body: object, signal: AbortSignal) => Promise<any>,
 *   clock?: () => number,
 *   sleep?: (ms: number, signal: AbortSignal) => Promise<void>,
 * }} options
 */
export function quickUpdates({ list, check, request, clock = Date.now, sleep = pause }) {
  const rows = new Map()
  const loops = new Map()
  // After the clock is set back, a time in the future counts as long ago.
  function within(at, ms) {
    const age = clock() - at
    return age >= 0 && age < ms
  }

  // Read the connections again and forget everything about those that are gone.
  async function refresh(signal) {
    const listed = await list()
    if (signal.aborted) return
    const consoles = new Map()
    for (const item of listed) {
      const covered = consoles.get(item.console) ?? []
      consoles.set(item.console, covered)
      if (covered.length < perRequest) covered.push(item)
    }
    const kept = new Map([...consoles.values()].flat().map((item) => [item.key, item]))
    for (const [key, row] of rows) {
      const item = kept.get(key)
      if (item?.console !== row.console || item.space !== row.space) rows.delete(key)
    }
    for (const [key, item] of kept)
      if (!rows.has(key))
        rows.set(key, {
          ...item,
          seen: 0,
          proven: false,
          started: -Infinity,
          refused: -Infinity,
        })
    for (const origin of consoles.keys())
      if (!loops.has(origin))
        loops.set(
          origin,
          follow(origin, signal).finally(() => loops.delete(origin)),
        )
  }

  // One check at a time for each Space. Changes in the meantime need only one more.
  async function start(row, signal) {
    row.due = true
    if (row.checking) return
    row.checking = true
    while (row.due && !signal.aborted && rows.get(row.key) === row) {
      if (within(row.started, 2 * second)) {
        await sleep(row.started + 2 * second - clock(), signal)
        continue
      }
      row.due = false
      row.started = clock()
      try {
        await check(row.key)
      } catch {
        // The change is still unread, so leave it to the minute check.
        row.proven = false
      }
    }
    row.checking = false
  }

  // A registration lasts an hour. Renew it, or try again after a refusal.
  function stale(row) {
    const limit = (row.confirmed === undefined ? 10 : 29) * minute
    return (
      !within(row.refused, 10 * minute) &&
      !within(row.started, limit) &&
      !within(row.confirmed, limit)
    )
  }

  async function follow(origin, signal) {
    let failures = 0
    let hold = longest
    let shortened = -Infinity
    while (!signal.aborted) {
      let active = []
      let asked
      try {
        await refresh(signal)
        active = [...rows.values()].filter((row) => row.console === origin)
        if (!active.length || signal.aborted) return
        for (const row of active) {
          if (row.token) continue
          const { token } = await request(
            origin + '/notify/token',
            { space: row.space },
            signal,
          )
          // The Space's server refuses a request with any other token.
          if (typeof token !== 'string' || !/^[\x20-\x7e]{1,512}$/.test(token))
            throw Error('Unexpected answer')
          row.token = token
        }
        if (!within(shortened, 24 * 60 * minute)) hold = longest
        asked = clock()
        const data = await request(
          origin + '/notify/wait',
          { tokens: active.map((row) => [row.token, row.seen]), hold },
          signal,
        )
        if (signal.aborted) return
        const early = within(asked, (hold - 1) * second)
        // The request was not cut off, whatever it says.
        asked = undefined
        const { changed, expired } = answer(data, active.length)
        if (!changed.length && !expired.length && early) throw Error('Unexpected answer')
        for (const index of expired) {
          const row = active[index]
          const unused = !row.seen
          // The console restarted. Its next answer reports a change.
          Object.assign(row, {
            token: undefined,
            seen: 0,
            proven: false,
            confirmed: undefined,
            refused: -Infinity,
          })
          if (unused) throw Error('Unexpected answer')
        }
        for (const [index, revision] of changed) {
          const row = active[index]
          // The first answer is always a change. Only a later one shows that
          // this Space's server really notifies the console. A new marker starts
          // at a random number, which is almost never just above the last one.
          const steps = revision - row.seen
          if (row.seen && steps > 0 && steps < 2 ** 16 && row.confirmed !== undefined)
            row.proven = true
          row.seen = revision
          void start(row, signal)
        }
        for (const row of active) if (row.token && stale(row)) void start(row, signal)
        failures = 0
        // Never ask in a tight loop, whatever the console answers.
        if (changed.length || expired.length) await sleep(second / 4, signal)
      } catch {
        if (signal.aborted) return
        for (const row of active) row.proven = false
        // Something between bb and the console may end long requests.
        if (asked !== undefined && clock() - asked >= 4 * second) {
          hold = Math.max(shortest, Math.floor(hold / 2))
          shortened = clock()
        }
        const wait = Math.min(5 * 2 ** failures++, 60) * second
        await sleep(wait * (0.8 + Math.random() * 0.4), signal)
      }
    }
  }

  return {
    // Runs until the signal aborts. Run it again after connections changed.
    async run(signal) {
      rows.clear()
      while (!signal.aborted) {
        await refresh(signal).catch(() => {})
        while (loops.size) await Promise.all(loops.values())
        if (!signal.aborted) await sleep(minute, signal)
      }
      rows.clear()
    },
    /** @returns {import('./client.mjs').Registration | undefined} */
    registration(key) {
      const row = rows.get(key)
      if (!row) return
      // The answer can arrive after the console, or the connection, was replaced.
      let sent
      const valid = () => rows.get(key) === row && row.token === sent
      return {
        current() {
          if (rows.get(key) !== row || !row.token) return
          if (within(row.refused, 10 * minute)) return
          sent = row.token
          return { endpoint: row.console, token: sent }
        },
        confirmed() {
          if (valid()) row.confirmed = clock()
        },
        refused() {
          if (!valid()) return
          row.refused = clock()
          row.confirmed = undefined
          row.proven = false
        },
      }
    },
    // Whether the minute check may be skipped.
    relaxed(key) {
      const row = rows.get(key)
      return !!row?.proven && within(row.confirmed, 50 * minute)
    },
    // A check found something that no notification announced.
    missed(key) {
      const row = rows.get(key)
      if (row) row.proven = false
    },
  }
}

function answer(data, count) {
  const index = (i) => Number.isInteger(i) && i >= 0 && i < count
  const { changed, expired } = data
  if (
    !Array.isArray(changed) ||
    !changed.every(
      (row) =>
        Array.isArray(row) && index(row[0]) && Number.isSafeInteger(row[1]) && row[1] > 0,
    ) ||
    !Array.isArray(expired) ||
    !expired.every(index)
  )
    throw Error('Unexpected answer')
  return { changed, expired }
}

// A wait takes up to 25 seconds, longer than the usual limit for a request.
export function consoleRequest() {
  const guarded = createSafeFetch({ timeout: 35 * second, responseMaxSize: 16 * 1024 })
  return {
    async request(url, body, signal) {
      const response = await guarded(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal,
      })
      const type = response.headers.get('content-type')?.split(';')[0]
      if (!response.ok || type !== 'application/json') {
        await response.body?.cancel()
        throw Error('Console unavailable')
      }
      return response.json()
    },
    close: () => guarded[Symbol.asyncDispose](),
  }
}
