import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bounded, MetadataLimitError } from '../src/bounded.mjs'
import { login, remoteFetch } from '../src/profile.mjs'
import { connect } from '../src/transport.mjs'
import { createOAuth } from '../web/oauth.mjs'

// Zod 3 keeps every error of an invalid array (GHSA-mrhx-c7xc-m3w5). This is
// 8 KB, well below any byte limit. The attack uses 100,000 elements or more.
const hostile = '[' + '0,'.repeat(4096) + '0]'
const reply = (body, type = 'application/json') =>
  new Response(body, { headers: { 'content-type': type } })
const refused = (error) => {
  for (let e = error; e; e = e.cause) if (e instanceof MetadataLimitError) return true
  return false
}

async function serve(t, respond) {
  const paths = []
  const server = createServer((req, res) => {
    paths.push(req.url)
    res.setHeader('content-type', 'application/json')
    res.end(respond(req, 'http://localhost:' + server.address().port))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return { port: server.address().port, paths }
}

test('bounds unauthenticated documents by size and number of values', async () => {
  const get = (body, init) => bounded(async () => reply(body))('https://a.example', init)
  await assert.rejects(get(hostile), MetadataLimitError)
  await assert.rejects(get('"' + 'a'.repeat(256 * 1024) + '"'), MetadataLimitError)
  assert.equal((await (await get('[' + '0,'.repeat(1024) + '0]')).json()).length, 1025)
  await assert.rejects(get('[' + '0,'.repeat(1025) + '0]'), MetadataLimitError)
  assert.equal(await (await get(null)).text(), '')
})

test('leaves requests that carry our own credential to the caller’s limit', async () => {
  const get = bounded(async () => reply(hostile))
  const headers = { authorization: 'DPoP synthetic' }
  assert.equal(
    (await (await get('https://a.example', { headers })).text()).length,
    hostile.length,
  )
  const request = new Request('https://a.example', { headers })
  assert.equal((await (await get(request)).text()).length, hostile.length)
  // As in fetch, init.headers replace the headers of a Request.
  await assert.rejects(get(request, { headers: {} }), MetadataLimitError)
})

test('stops reading an endless document', { timeout: 5000 }, async () => {
  let pulled = 0
  let cancelled = false
  const body = new ReadableStream({
    pull(controller) {
      pulled++
      controller.enqueue(new Uint8Array(65536).fill(97))
    },
    cancel() {
      cancelled = true
    },
  })
  await assert.rejects(
    bounded(async () => reply(body))('https://a.example'),
    MetadataLimitError,
  )
  assert(pulled < 10)
  assert(cancelled)
})

test(
  'console refuses oversized identity and OAuth documents',
  { timeout: 20000 },
  async (t) => {
    const { port, paths } = await serve(t, (req, origin) => {
      if (req.url.endsWith('did.json'))
        return JSON.stringify({
          id: 'did:web:localhost%3A' + new URL(origin).port,
        }).replace('}', ',"authentication":' + hostile + '}')
      if (req.url.endsWith('oauth-protected-resource'))
        return JSON.stringify({ resource: origin }).replace(
          '}',
          ',"scopes_supported":' + hostile + '}',
        )
      return '{}'
    })
    const oauth = createOAuth('https://console.example.org', {
      allowHttp: true,
      plcDirectoryUrl: 'http://localhost:' + port,
    })
    t.after(() => oauth.close())
    await assert.rejects(oauth.resolve('did:web:localhost%3A' + port), refused)
    await assert.rejects(oauth.discover('http://localhost:' + port), refused)
    assert(paths.includes('/.well-known/did.json'))
    assert(paths.includes('/.well-known/oauth-protected-resource'))
  },
)

test('CLI sign-in refuses oversized OAuth documents', { timeout: 20000 }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'droidspace-bounded-'))
  const old = process.env.HOME
  process.env.HOME = home
  t.after(() => {
    process.env.HOME = old
    rmSync(home, { recursive: true, force: true })
  })
  const { port, paths } = await serve(t, (req, origin) =>
    JSON.stringify({ resource: origin }).replace(
      '}',
      ',"scopes_supported":' + hostile + '}',
    ),
  )
  const service = 'http://localhost:' + port
  await assert.rejects(
    login({ profile: 'bounded', target: 'garden', role: 'owner', service }, () => {}, {
      allowHttp: true,
      plcDirectoryUrl: service,
    }),
    refused,
  )
  assert.equal(paths[0], '/.well-known/oauth-protected-resource')
})

// Pairing, repair, invitations and Space readers share this fetch. Replace
// only the network underneath its address checks.
test('the shared remote fetch refuses oversized documents', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => reply(hostile))
  await assert.rejects(
    remoteFetch('https://pds.droidspace.test/.well-known/did.json'),
    refused,
  )
  const headers = { authorization: 'Atproto-Space-Credential synthetic' }
  const response = await remoteFetch('https://pds.droidspace.test/xrpc/x', { headers })
  assert.equal((await response.text()).length, hostile.length)
})

test('reading a Space refuses an oversized owner identity', async (t) => {
  const urls = []
  t.mock.method(globalThis, 'fetch', async (input) => {
    urls.push(String(input.url ?? input))
    return reply(hostile)
  })
  const api = await connect({
    agent: {
      did: 'did:web:reader.droidspace.test',
      fetchHandler: async () => Response.json({ token: 'synthetic' }),
    },
  })
  t.after(() => api.close())
  const space = 'at:space/did:web:owner.droidspace.test/at.droidspace.project/garden'
  await assert.rejects(api.open(space).members(), refused)
  assert(urls.some((url) => url.includes('owner.droidspace.test')))
})
