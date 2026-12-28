import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { gunzipSync } from 'node:zlib'
import { once } from 'node:events'
import { createConsole } from '../web/server.mjs'
import { directory } from '../web/directory.mjs'

const origin = 'https://console.example.org'
const service = 'https://pds.example.org'
const did = 'did:web:alice.example.org'
const identity = {
  did,
  handle: 'alice.example.org',
  didDoc: {
    service: [
      {
        id: '#atproto_pds',
        type: 'AtprotoPersonalDataServer',
        serviceEndpoint: service,
      },
    ],
  },
}

async function start(t, options = {}) {
  const counts = { begun: 0, callbacks: 0 }
  const app = createConsole({
    origin,
    services: [service],
    oauth: {
      metadata: () => ({ client_name: 'Example' }),
      resolve: async () => identity,
      begin: async () => {
        counts.begun++
        if (options.offline) throw Error('unavailable')
        return {
          url: service,
          finish: async () => {
            counts.callbacks++
            return { identifier: did, role: 'directory', close: async () => {} }
          },
        }
      },
    },
    ...options,
  })
  t.after(() => app.shutdown())
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const { port } = app.server.address()
  function send(path, { method = 'GET', headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path,
          method,
          headers: { host: new URL(origin).host, ...headers },
        },
        (res) => {
          const chunks = []
          res
            .on('data', (d) => chunks.push(d))
            .on('end', () => {
              const body = Buffer.concat(chunks)
              const { statusCode: status, headers } = res
              resolve({ status, headers, body, raw: body.toString() })
            })
        },
      )
      req.on('error', reject)
      req.end(body)
    })
  }
  const cookieOf = (res) => res.headers['set-cookie']?.[0].split(';')[0]
  async function open(cookie) {
    const res = await send('/api/state', { headers: cookie ? { cookie } : {} })
    assert.equal(res.status, 200, res.raw)
    return { cookie: cookieOf(res) ?? cookie, ...JSON.parse(res.raw) }
  }
  const post = (session, path, body) =>
    send(path, {
      method: 'POST',
      headers: {
        cookie: session.cookie,
        origin,
        'content-type': 'application/json',
        'x-csrf-token': session.csrf,
      },
      body: JSON.stringify(body),
    })
  const login = (session) =>
    post(session, '/api/login', { role: 'directory', target: 'self', service })
  const callback = (session) =>
    send('/oauth/callback?code=test', { headers: { cookie: session.cookie } })
  return { send, open, post, login, callback, cookieOf, counts }
}

test('one visitor without cookies cannot use up sessions for everyone else', async (t) => {
  const recent = directory(':memory:')
  t.after(() => recent.close())
  const web = await start(t, { recent, maxSessions: 4 })
  for (let i = 0; i < 40; i++) await web.open()
  // A new visitor can still start and finish signing in.
  const visitor = await web.open()
  assert.equal((await web.login(visitor)).status, 200)
  const done = await web.callback(visitor)
  assert.equal(done.headers.location, '/')
  assert.equal((await web.open(web.cookieOf(done))).identity, did)
})

test('unfinished sign-ins are bounded separately from signed-in sessions', async (t) => {
  const recent = directory(':memory:')
  t.after(() => recent.close())
  let now = Date.now()
  const web = await start(t, { recent, maxSessions: 2, clock: () => now })
  const first = await web.open()
  await web.login(first)
  const cookie = web.cookieOf(await web.callback(first))
  const waiting = []
  for (let i = 0; i < 2; i++) {
    waiting.push(await web.open())
    assert.equal((await web.login(waiting[i])).status, 200)
  }
  const { begun } = web.counts
  assert.equal((await web.login(await web.open())).status, 503)
  assert.equal(web.counts.begun, begun, 'a refused sign-in must not contact a server')
  assert.equal((await web.open(cookie)).identity, did)
  // One of the unfinished sign-ins can complete, which frees its place.
  assert.equal((await web.callback(waiting[0])).headers.location, '/')
  assert.equal((await web.login(await web.open())).status, 200)
  assert.equal((await web.login(await web.open())).status, 503)
  now += 181_000
  assert.equal((await web.login(await web.open())).status, 200)
})

test('failed sign-in starts release their place and one cookie holds one sign-in', async (t) => {
  const web = await start(t, { maxSessions: 1, offline: true })
  for (let i = 0; i < 3; i++) {
    const visitor = await web.open()
    const res = await web.post(visitor, '/api/login', {
      role: 'owner',
      target: 'garden',
      service,
    })
    assert.equal(res.status, 400, res.raw)
  }
  const live = await start(t, { maxSessions: 4 })
  const visitor = await live.open()
  const body = { role: 'owner', target: 'garden', service }
  const results = await Promise.all(
    Array.from({ length: 4 }, () => live.post(visitor, '/api/login', body)),
  )
  for (const res of results) assert.ok([200, 409].includes(res.status), res.raw)
  const others = []
  for (let i = 0; i < 4; i++)
    others.push((await live.post(await live.open(), '/api/login', body)).status)
  assert.deepEqual(others, [200, 200, 200, 503])
})

test('anonymous sessions expire, stay bound to this console and reject changes', async (t) => {
  let now = Date.now()
  const web = await start(t, { clock: () => now })
  const visitor = await web.open()
  assert.equal((await web.open(visitor.cookie)).csrf, visitor.csrf)
  assert.notEqual((await web.open()).csrf, visitor.csrf)
  const body = { role: 'owner', target: 'garden', service }
  assert.equal(
    (await web.post({ ...visitor, csrf: 'f'.repeat(64) }, '/api/login', body)).status,
    403,
  )
  const last = visitor.cookie.at(-1)
  const changed = visitor.cookie.slice(0, -1) + (last === '0' ? '1' : '0')
  assert.equal(
    (await web.post({ ...visitor, cookie: changed }, '/api/login', body)).status,
    401,
  )
  const other = await start(t)
  assert.equal((await other.post(visitor, '/api/login', body)).status, 401)
  now += 300_000
  assert.equal((await web.post(visitor, '/api/login', body)).status, 401)
  assert.notEqual((await web.open(visitor.cookie)).cookie, visitor.cookie)
})

test('the files of the page are compressed for a client that accepts it', async (t) => {
  const web = await start(t)
  const same = [
    ...[
      'content-type',
      'content-security-policy',
      'cache-control',
      'x-content-type-options',
    ],
    ...['strict-transport-security', 'referrer-policy', 'cross-origin-opener-policy'],
  ]
  const headers = { 'accept-encoding': 'gzip, deflate, br' }
  for (const path of [
    '/',
    '/app.js',
    '/removal.js',
    '/style.css',
    '/src/recall.mjs',
    '/pair/connect',
  ]) {
    const plain = await web.send(path)
    const zipped = await web.send(path, { headers })
    const head = await web.send(path, { headers, method: 'HEAD' })
    assert.equal(plain.headers['content-encoding'], undefined, path)
    assert.equal(gunzipSync(zipped.body).toString(), plain.raw, path)
    if (path === '/app.js') assert(zipped.body.length < plain.body.length / 2)
    for (const { headers } of [zipped, head]) {
      assert.equal(headers['content-encoding'], 'gzip', path)
      for (const name of same) {
        assert(plain.headers[name], name)
        assert.equal(headers[name], plain.headers[name], path + ' ' + name)
      }
    }
    // A cache in between must not give one client's form to the other.
    for (const { headers } of [plain, zipped, head])
      assert.equal(headers.vary, 'Accept-Encoding', path)
  }
  // Answers that belong to somebody stay as they are.
  const state = await web.send('/api/state', { headers })
  assert.equal(state.headers['content-encoding'], undefined)
})

test('HEAD matches GET for public pages without starting or finishing anything', async (t) => {
  const web = await start(t)
  for (const path of ['/', '/app.js', '/landscape.js', '/pair/done', '/build.json']) {
    const get = await web.send(path)
    const head = await web.send(path, { method: 'HEAD' })
    assert.equal(get.status, 200, path)
    assert.equal(head.status, 200, path)
    assert.equal(head.raw, '')
    for (const name of ['content-type', 'content-security-policy', 'cache-control'])
      assert.equal(head.headers[name], get.headers[name], path + ' ' + name)
  }
  assert.equal((await web.send('/oauth/client/x.json', { method: 'HEAD' })).status, 200)
  // Link scanners send HEAD. Never let one create a session or use up a callback.
  const visitor = await web.open()
  await web.login({ ...visitor }).catch(() => {})
  await web.post(visitor, '/api/login', { role: 'owner', target: 'garden', service })
  for (const path of ['/api/state', '/oauth/callback?code=x', '/pair/callback?code=x']) {
    const res = await web.send(path, {
      method: 'HEAD',
      headers: { cookie: visitor.cookie },
    })
    assert.ok(res.status >= 400, path)
    assert.equal(res.headers['set-cookie'], undefined)
  }
  assert.equal(web.counts.callbacks, 0)
})
