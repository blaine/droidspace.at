// Tell a waiting bb that a Space changed. This holds no Space, account or text:
// only a digest of each token and a number that goes up.
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto'

const unused = 10 * 60_000
const nothing = () => ({ changed: [], expired: [] })
const busy = () =>
  Object.assign(Error('Too many waiting requests. Try again later.'), { status: 503 })

export function createRelay({
  clock = Date.now,
  maxMarkers = 4096,
  maxWaiting = 256,
} = {}) {
  // Tokens are authenticated by this process, so none of them needs to be stored.
  const key = randomBytes(32)
  const sign = (value) => createHmac('sha256', key).update(value).digest('hex')
  const fingerprint = (space) => sign('space:' + space).slice(0, 32)
  const equal = (a, b) => timingSafeEqual(Buffer.from(a), Buffer.from(b))
  const digest = (token) => createHash('sha256').update(token).digest('hex')
  const markers = new Map()
  const waiting = new Set()
  let closed = false

  function spaceOf(token) {
    const [, body, space, mac] =
      /^([0-9a-f]{32}\.([0-9a-f]{32}))\.([0-9a-f]{64})$/.exec(token ?? '') ?? []
    return body && equal(mac, sign('token:' + body)) ? space : undefined
  }
  // Markers stay in the order of their last use.
  function touch(id, marker) {
    marker.used = clock()
    markers.delete(id)
    markers.set(id, marker)
  }
  // Make room before adding, so that a refused request leaves nothing behind.
  // When full, drop what was unused for longest. If a bb still wants it, its next
  // wait gets a new marker, which looks like a change. Never drop one with a waiter.
  function reserve(ids) {
    const added = new Set(ids.filter((id) => !markers.has(id))).size
    if (!added) return
    const excess = markers.size + added - maxMarkers
    const dropped = []
    for (const [id, marker] of markers) {
      if (marker.waiters.size || ids.includes(id)) continue
      if (marker.used + unused > clock() && dropped.length >= excess) break
      dropped.push(id)
    }
    if (dropped.length < excess) throw busy()
    for (const id of dropped) markers.delete(id)
  }
  return {
    markers,
    token(space) {
      const body = randomBytes(16).toString('hex') + '.' + fingerprint(space)
      return body + '.' + sign('token:' + body)
    },
    matches(token, space) {
      const found = spaceOf(token)
      return found !== undefined && equal(found, fingerprint(space))
    },
    // Without a marker nobody has waited yet, and a first wait reports a change.
    // Returns whether a bb still waits on this token from time to time.
    changed(token) {
      const marker = markers.get(digest(token))
      if (!marker) return false
      const active = marker.waiters.size > 0 || marker.used + unused > clock()
      marker.revision++
      for (const finish of [...marker.waiters]) finish()
      return active
    },
    wait(tokens, holdMs, signal) {
      if (closed) throw busy()
      const expired = []
      const watched = []
      for (const [index, [token, seen]] of tokens.entries())
        if (spaceOf(token) === undefined) expired.push(index)
        else watched.push({ index, seen, id: digest(token) })
      reserve(watched.map(({ id }) => id))
      for (const row of watched) {
        row.marker = markers.get(row.id)
        // A random start makes a restart look like a change.
        row.marker ??= { revision: randomInt(1, 2 ** 31), waiters: new Set() }
        touch(row.id, row.marker)
      }
      const result = () => ({
        changed: watched
          .filter(({ marker, seen }) => marker.revision !== seen)
          .map(({ index, marker }) => [index, marker.revision]),
        expired,
      })
      const now = result()
      if (now.changed.length || expired.length) return Promise.resolve(now)
      if (signal.aborted) return Promise.resolve(nothing())
      if (waiting.size >= maxWaiting) throw busy()
      return new Promise((resolve) => {
        const finish = () => {
          clearTimeout(timer)
          signal.removeEventListener('abort', finish)
          waiting.delete(finish)
          for (const { id, marker } of watched) {
            marker.waiters.delete(finish)
            touch(id, marker)
          }
          resolve(result())
        }
        const timer = setTimeout(finish, holdMs)
        signal.addEventListener('abort', finish)
        waiting.add(finish)
        for (const { marker } of watched) marker.waiters.add(finish)
      })
    },
    close() {
      closed = true
      for (const finish of [...waiting]) finish()
    },
  }
}
