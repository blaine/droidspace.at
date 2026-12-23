import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Agent, request } from 'node:http'
import { once } from 'node:events'
import { inspect } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { createRelay } from '../web/relay.mjs'
import { createConsole } from '../web/server.mjs'

const garden = 'at:space/did:web:alice.example.org/at.droidspace.project/garden'
const orchard = 'at:space/did:web:alice.example.org/at.droidspace.project/orchard'
const none = { changed: [], expired: [] }
const signal = () => new AbortController().signal
const full = (error) => error.status === 503
async function pending(promise) {
  const idle = Symbol()
  assert.equal(await Promise.race([promise, delay(20, idle)]), idle)
}
// The revision after a first wait, which always reports a change.
async function first(relay, token) {
  const { changed } = await relay.wait([[token, 0]], 25000, signal())
  return changed[0][1]
}

test('a token is only valid for its Space and this process', (t) => {
  const relay = createRelay()
  const other = createRelay()
  t.after(() => (relay.close(), other.close()))
  const token = relay.token(garden)
  assert.equal(relay.matches(token, garden), true)
  assert.equal(relay.matches(token, orchard), false)
  assert.equal(relay.matches(token + 'x', garden), false)
  assert.equal(relay.matches('', garden), false)
  assert.equal(relay.matches(undefined, garden), false)
  assert.equal(other.matches(token, garden), false)
  const [id, , mac] = token.split('.')
  const [, space] = relay.token(orchard).split('.')
  assert.equal(relay.matches([id, space, mac].join('.'), orchard), false)
  assert.notEqual(relay.token(garden), token)
  assert.ok(token.length <= 512)
  for (const part of ['did', 'web', 'alice', 'garden']) assert.ok(!token.includes(part))
})

test('a first wait reports a change, then holds until the next one', async (t) => {
  const relay = createRelay()
  t.after(() => relay.close())
  const token = relay.token(garden)
  const start = await relay.wait([[token, 0]], 25000, signal())
  assert.equal(start.changed[0][0], 0)
  const revision = start.changed[0][1]
  assert.ok(Number.isSafeInteger(revision) && revision > 0)
  const quiet = relay.token(orchard)
  const seen = await first(relay, quiet)
  const held = relay.wait(
    [
      [quiet, seen],
      [token, revision],
    ],
    25000,
    signal(),
  )
  await pending(held)
  relay.changed(token)
  assert.deepEqual(await held, { changed: [[1, revision + 1]], expired: [] })
})

test('a change between two waits is not lost', async (t) => {
  const relay = createRelay()
  t.after(() => relay.close())
  const token = relay.token(garden)
  const revision = await first(relay, token)
  relay.changed(token)
  relay.changed(token)
  assert.deepEqual(await relay.wait([[token, revision]], 25000, signal()), {
    changed: [[0, revision + 2]],
    expired: [],
  })
})

test('an unrecognised token is reported at once', async (t) => {
  const relay = createRelay()
  const old = createRelay()
  t.after(() => (relay.close(), old.close()))
  const token = relay.token(garden)
  const revision = await first(relay, token)
  assert.deepEqual(
    await relay.wait(
      [
        [token, revision],
        [old.token(garden), 5],
      ],
      25000,
      signal(),
    ),
    { changed: [], expired: [1] },
  )
})

test('hold, abort and close end a wait and free its place', async (t) => {
  const relay = createRelay({ maxWaiting: 1 })
  t.after(() => relay.close())
  const token = relay.token(garden)
  const revision = await first(relay, token)
  assert.deepEqual(await relay.wait([[token, revision]], 5, signal()), none)
  const controller = new AbortController()
  const aborted = relay.wait([[token, revision]], 25000, controller.signal)
  await pending(aborted)
  controller.abort()
  assert.deepEqual(await aborted, none)
  assert.deepEqual(await relay.wait([[token, revision]], 25000, controller.signal), none)
  const closed = relay.wait([[token, revision]], 25000, signal())
  await pending(closed)
  relay.close()
  assert.deepEqual(await closed, none)
  // A closing console must not answer at once, or bb would ask again at once.
  assert.throws(() => relay.wait([[token, revision]], 25000, signal()), full)
})

test('limits', async (t) => {
  let now = 1000
  const relay = createRelay({ maxMarkers: 2, maxWaiting: 2, clock: () => now })
  t.after(() => relay.close())
  const [a, b, c] = Array.from({ length: 3 }, () => relay.token(garden))
  const seen = [await first(relay, a), await first(relay, b)]
  const held = relay.wait([[a, seen[0]]], 25000, signal())
  const other = relay.wait([[b, seen[1]]], 25000, signal())
  assert.throws(() => relay.wait([[c, 0]], 25000, signal()), full)
  relay.changed(b)
  await other
  now += 10 * 60_000 + 1
  // The marker that is being waited on stays. The unused one makes room.
  await first(relay, c)
  assert.equal(relay.markers.size, 2)
  relay.changed(a)
  assert.deepEqual(await held, { changed: [[0, seen[0] + 1]], expired: [] })
  const revision = seen[0] + 1
  const waits = [1, 2].map(() => relay.wait([[a, revision]], 25000, signal()))
  assert.throws(() => relay.wait([[a, revision]], 25000, signal()), full)
  relay.close()
  assert.deepEqual(await Promise.all(waits), [none, none])
})

test('a full table drops the marker unused for longest, never one with a waiter', async (t) => {
  let now = 1000
  const relay = createRelay({ maxMarkers: 4, clock: () => now })
  t.after(() => relay.close())
  const held = relay.token(garden)
  const heldAt = await first(relay, held)
  const wait = relay.wait([[held, heldAt]], 25000, signal())
  const tokens = Array.from({ length: 3 }, () => relay.token(garden))
  const seen = []
  for (const token of tokens) {
    now += 1000
    seen.push(await first(relay, token))
  }
  // The oldest one is used again, so the second is now unused for longest.
  now += 1000
  relay.changed(tokens[0])
  await relay.wait([[tokens[0], seen[0]]], 25000, signal())
  now += 1000
  await first(relay, relay.token(orchard))
  assert.equal(relay.markers.size, 4)
  const unchanged = await relay.wait([[tokens[2], seen[2]]], 5, signal())
  assert.deepEqual(unchanged, none, 'a newer marker stays')
  // A stranger cycles through every place that nobody waits on.
  for (let i = 0; i < 20; i++) await first(relay, relay.token(orchard))
  assert.equal(relay.markers.size, 4)
  relay.changed(held)
  assert.deepEqual(await wait, { changed: [[0, heldAt + 1]], expired: [] })
  // bb is told once that something changed, then waits as before.
  const { changed } = await relay.wait([[tokens[1], seen[1]]], 25000, signal())
  assert.equal(changed.length, 1)
  assert.notEqual(changed[0][1], seen[1])
  await pending(relay.wait([[tokens[1], changed[0][1]]], 25000, signal()))
})

const origin = 'https://console.example.org'
async function start(t, options = {}) {
  const app = createConsole({
    origin,
    services: ['https://pds.example.org'],
    oauth: { metadata: () => ({ client_name: 'Example' }) },
    ...options,
  })
  let stopped
  const stop = () => (stopped ??= app.shutdown())
  t.after(stop)
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const agent = new Agent({ keepAlive: true, maxSockets: Infinity })
  t.after(() => agent.destroy())
  function open(path, { method = 'POST', headers = {}, body } = {}) {
    const req = request({
      host: '127.0.0.1',
      port: app.server.address().port,
      agent,
      path,
      method,
      headers: {
        host: new URL(origin).host,
        ...(body && { 'content-type': 'application/json' }),
        ...headers,
      },
    })
    const done = new Promise((resolve, reject) => {
      req.on('error', reject).on('response', (res) => {
        let raw = ''
        res
          .setEncoding('utf8')
          .on('data', (d) => (raw += d))
          .on('end', () => resolve({ status: res.statusCode, raw }))
      })
    })
    req.end(body && JSON.stringify(body))
    return { req, done }
  }
  const send = (...args) => open(...args).done
  const post = async (path, body, headers) => {
    const { status, raw } = await send(path, { body, headers })
    return { status, raw, data: raw && JSON.parse(raw) }
  }
  async function token(space = garden) {
    const { status, data } = await post('/notify/token', { space })
    assert.equal(status, 200)
    return data.token
  }
  async function ready(space) {
    const value = await token(space)
    const { data } = await post('/notify/wait', { tokens: [[value, 0]], hold: 25 })
    return [value, data.changed[0][1]]
  }
  return { open, send, post, token, ready, stop }
}
const confirm = '/xrpc/com.atproto.space.confirmRegistration'
const notify = '/xrpc/com.atproto.space.notifySpaceUpdate'
const writer = 'did:web:bob.example.org'
const update = {
  $type: 'com.atproto.space.defs#repoWrite',
  repo: writer,
  repoRev: '3l3qo2vutsw2b',
}

test('a Space’s server can confirm and notify, and a waiting bb is answered', async (t) => {
  const web = await start(t)
  const token = await web.token()
  const confirmed = await web.post(confirm, { space: garden, token, challenge: 'abc' })
  assert.deepEqual([confirmed.status, confirmed.data], [200, { challenge: 'abc' }])
  const { data } = await web.post('/notify/wait', { tokens: [[token, 0]], hold: 25 })
  const [[index, revision]] = data.changed
  assert.equal(index, 0)
  const held = web.post('/notify/wait', { tokens: [[token, revision]], hold: 25 })
  await pending(held)
  const notified = await web.post(notify, { space: garden, token, update })
  assert.deepEqual([notified.status, notified.raw], [200, ''])
  assert.deepEqual((await held).data, { changed: [[0, revision + 1]], expired: [] })
})

test('an expired registration is given up only when no bb is waiting for it', async (t) => {
  let now = 1_700_000_000_000
  const web = await start(t, { relay: createRelay({ clock: () => now }) })
  const expired = {
    $type: 'com.atproto.space.notifySpaceUpdate#registrationExpired',
    spaceRev: '3l3qo2vutsw2b',
  }
  const send = (token, update) => web.post(notify, { space: garden, token, update })
  // A 400 lets the Space's server forget a registration that already lapsed.
  const abandoned = await web.token()
  assert.equal((await send(abandoned, expired)).status, 400)
  assert.equal((await send(abandoned, update)).status, 200)
  const [token, seen] = await web.ready()
  const held = web.post('/notify/wait', { tokens: [[token, seen]], hold: 25 })
  await pending(held)
  now += 60 * 60_000
  assert.equal((await send(token, expired)).status, 200)
  assert.deepEqual((await held).data.changed, [[0, seen + 1]])
  assert.equal((await send(token, expired)).status, 200, 'between two waits')
  now += 10 * 60_000 + 1
  assert.equal((await send(token, expired)).status, 400, 'bb has been gone for a while')
})

test('routes refuse browsers, wrong Spaces and odd input', async (t) => {
  const web = await start(t)
  const [token, seen] = await web.ready()
  const bodies = {
    '/notify/token': { space: garden },
    '/notify/wait': { tokens: [[token, 0]], hold: 1 },
    [confirm]: { space: garden, token, challenge: 'abc' },
    [notify]: { space: garden, token, update },
  }
  for (const [path, body] of Object.entries(bodies)) {
    for (const headers of [{ origin }, { cookie: 'a=b' }, { 'sec-fetch-site': 'none' }])
      assert.equal((await web.post(path, body, headers)).status, 403, path)
    assert.equal((await web.post(path + '?a=b', body)).status, 403, path)
    assert.equal((await web.send(path, { method: 'GET' })).status, 404, path)
  }
  const other = await web.token(orchard)
  const wait = (tokens, hold = 1) => ['/notify/wait', { tokens, hold }]
  for (const [path, body] of [
    [confirm, { space: garden, token: other, challenge: 'abc' }],
    [confirm, { space: garden, token }],
    [confirm, { space: garden, token, challenge: 'a'.repeat(513) }],
    [notify, { space: garden, token: other, update }],
    [notify, { space: garden, token }],
    ['/notify/token', { space: garden + '/' }],
    ['/notify/token', { space: 'garden' }],
    ['/notify/token', { space: [garden] }],
    wait(Array(17).fill([token, seen])),
    wait([]),
    wait('x'),
    wait([[token]]),
    wait([[5, seen]]),
    wait([[token, 1.5]]),
    wait([[token, '1']]),
    wait([[token, -1]]),
    wait([[token, seen]], 26),
    wait([[token, seen]], 0),
    wait([[token, seen]], 1.5),
  ])
    assert.equal((await web.post(path, body)).status, 400, path + JSON.stringify(body))
  // None of that counted as a notification.
  const { data } = await web.post(...wait([[token, seen]]))
  assert.deepEqual(data, none)
  assert.equal(
    (await web.post('/xrpc/com.atproto.space.getSpace', { space: garden })).status,
    404,
  )
})

test('many waiting requests do not block pages or sign-in', async (t) => {
  const web = await start(t)
  const [token, seen] = await web.ready()
  let answered = 0
  const waits = Array.from({ length: 300 }, async () => {
    const res = await web.post('/notify/wait', { tokens: [[token, seen]], hold: 25 })
    answered++
    return res
  })
  while (answered < 44) await delay(10)
  await delay(100)
  assert.equal(answered, 44)
  assert.equal((await web.send('/', { method: 'GET' })).status, 200)
  assert.equal((await web.send('/api/state', { method: 'GET' })).status, 200)
  await web.post(notify, { space: garden, token, update })
  const statuses = (await Promise.all(waits)).map((r) => r.status)
  assert.equal(statuses.filter((s) => s === 200).length, 256)
  assert.equal(statuses.filter((s) => s === 503).length, 44)
})

test('a closed connection frees its place', async (t) => {
  const web = await start(t, { relay: createRelay({ maxWaiting: 1 }) })
  const [token, seen] = await web.ready()
  const body = { tokens: [[token, seen]], hold: 1 }
  const held = web.open('/notify/wait', { body: { ...body, hold: 25 } })
  held.done.catch(() => {})
  while ((await web.post('/notify/wait', body)).status !== 503) await delay(5)
  held.req.destroy()
  const deadline = Date.now() + 2000
  while ((await web.post('/notify/wait', body)).status !== 200)
    assert.ok(Date.now() < deadline)
})

test('shutdown finishes while requests wait', async (t) => {
  const web = await start(t)
  const [token, seen] = await web.ready()
  const held = web.post('/notify/wait', { tokens: [[token, seen]], hold: 25 })
  await pending(held)
  const before = Date.now()
  await web.stop()
  assert.ok(Date.now() - before < 1000)
  assert.deepEqual((await held).data, none)
})

test('nothing private is kept or logged', async (t) => {
  const relay = createRelay()
  const web = await start(t, { relay })
  const output = []
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write
    t.mock.method(stream, 'write', function (...args) {
      output.push(String(args[0]))
      return write.apply(this, args)
    })
  }
  const [token, seen] = await web.ready()
  await web.post(confirm, { space: garden, token, challenge: 'abc' })
  const held = web.post('/notify/wait', { tokens: [[token, seen]], hold: 25 })
  await pending(held)
  await web.post(notify, { space: garden, token, update })
  await held
  const kept = inspect(relay, { depth: Infinity, showHidden: true, maxArrayLength: null })
  assert.ok(kept.includes(String(seen + 1)), 'the marker itself is visible here')
  for (const secret of [garden, 'alice.example.org', 'garden', writer, token])
    assert.ok(!(kept + output.join('')).includes(secret), secret)
})
