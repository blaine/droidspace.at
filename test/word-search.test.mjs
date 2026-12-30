// The example service: whom it answers, and what it keeps. Invented accounts, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { P256Keypair, Secp256k1Keypair } from '@atproto/crypto'
import { createSpaceCredential, createSpaceSigHeaders } from '@atproto/space'
import { gone, refresh, searchService } from '../examples/word-search/service.mjs'
import { wordIndex } from '../examples/word-search/words.mjs'

const owner = 'did:web:mira.example.org'
const stranger = 'did:web:stranger.example.org'
const service = 'did:web:search.example.org'
const space = `at:space/${owner}/at.droidspace.project/garden`
const other = `at:space/${owner}/at.droidspace.project/kitchen`
const keys = await Secp256k1Keypair.create()
const strangers = await Secp256k1Keypair.create()
const asker = await P256Keypair.create()
const credential = (change) =>
  createSpaceCredential({
    ...{ iss: owner, sub: space, keyId: asker.did(), keypair: keys, ...change },
  })
const shown = async (token, audience = service, keypair = asker) =>
  (
    await createSpaceSigHeaders({
      ...{ authorization: 'Atproto-Space-Credential ' + token, audience, keypair },
    })
  ).headers
const doc = (rkey, text, more) => ({
  ...{ repo: owner, collection: 'org.example.note', rkey, cid: 'cid-' + rkey, text },
  ...more,
})
const list = (documents, incomplete) => ({
  ...{ space, documents, complete: !incomplete, ...(incomplete && { incomplete }) },
})

async function running(t) {
  const index = wordIndex()
  index.take(list([doc('pump', 'We moved the pump behind the shed.')]))
  const resolved = []
  const keyOf = (did) => {
    resolved.push(did)
    return (did === owner ? keys : strangers).did()
  }
  const server = searchService({ space, service, index, keyOf })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = `http://127.0.0.1:${server.address().port}/xrpc/at.droidspace.search.find`
  const ask = async (headers, body = { space, query: 'pump' }, method = 'POST') => {
    const text = typeof body === 'string' ? body : JSON.stringify(body)
    const response = await fetch(url, {
      method,
      headers,
      ...(method === 'POST' && { body: text }),
    })
    return { status: response.status, body: await response.json() }
  }
  return { index, ask, resolved }
}

test('it answers whoever shows a credential of the Space, with addresses only', async (t) => {
  const { ask } = await running(t)
  const { status, body } = await ask(await shown(await credential()))
  assert.equal(status, 200)
  assert.deepEqual(body.hits, [
    { repo: owner, collection: 'org.example.note', rkey: 'pump', cid: 'cid-pump' },
  ])
  assert.deepEqual(Object.keys(body), ['hits', 'upTo'])
})

test('it refuses everybody else, and says nothing more', async (t) => {
  const { ask, resolved } = await running(t)
  const good = await credential()
  const old = (clock) => {
    const { now } = Date
    Date.now = () => now() - clock
    return credential({ expiresInSec: 3600 }).finally(() => (Date.now = now))
  }
  const cases = {
    'no credential': {},
    'a credential for another Space': await shown(await credential({ sub: other })),
    'signed by somebody else for the owner': await shown(
      await credential({ keypair: strangers }),
    ),
    'a stranger’s own credential for this Space': await shown(
      await credential({ iss: stranger, keypair: strangers }),
    ),
    'older than ten minutes, although it still counts': await shown(await old(11 * 60_000)),
    'made out to another service': await shown(good, 'did:web:other.example.org'),
    'made out to another one, and the header changed': {
      ...(await shown(good, 'did:web:other.example.org')),
      'atproto-space-audience': service,
    },
    'stolen, and signed with another key': await shown(
      good,
      service,
      await P256Keypair.create(),
    ),
    'without the signature': {
      authorization: 'Atproto-Space-Credential ' + good,
      'atproto-space-audience': service,
    },
    nonsense: {
      authorization: 'Atproto-Space-Credential a.b.c',
      'atproto-space-audience': service,
    },
  }
  for (const [what, headers] of Object.entries(cases)) {
    const { status, body } = await ask(headers)
    assert.deepEqual([status, body], [401, { error: 'AuthenticationRequired' }], what)
  }
  // Nobody can make it look up an account of their choice.
  assert(!resolved.includes(stranger))
  // Nine minutes are fine.
  assert.equal((await ask(await shown(await old(9 * 60_000)))).status, 200)
})

test('it answers for its own Space only, and only questions of a reasonable size', async (t) => {
  const { ask } = await running(t)
  const headers = await shown(await credential())
  for (const [status, body] of [
    [400, { space: other, query: 'pump' }],
    [400, { query: 'pump' }],
    [400, { space, query: ' ' }],
    [400, { space, query: 'x'.repeat(513) }],
    [400, { space, query: ['pump'] }],
    [400, { space, query: 'pump', limit: 51 }],
    [400, 'null'],
    [400, '{'],
    [413, { space, query: 'x'.repeat(9000) }],
  ])
    assert.equal(
      (await ask(headers, body)).status,
      status,
      JSON.stringify(body).slice(0, 60),
    )
  assert.equal((await ask(headers, undefined, 'GET')).status, 405)
})

test('it writes down no question', async (t) => {
  const { ask, index } = await running(t)
  const said = []
  for (const name of ['log', 'error', 'warn', 'info'])
    t.mock.method(console, name, (...args) => said.push(args))
  await ask(await shown(await credential()))
  index.find = () => {
    throw Error('pump')
  }
  const { status, body } = await ask(await shown(await credential()))
  assert.deepEqual([status, body], [500, { error: 'InternalServerError' }])
  assert.deepEqual(said, [])
})

const hour = 60 * 60_000
const found = (index, query) => index.find(query, 20)?.hits.map(({ rkey }) => rkey)
function clocked() {
  let time = Date.parse('2026-12-29T12:00:00Z')
  const index = wordIndex({ now: () => time })
  return { index, later: (hours) => (time += hours * hour) }
}

test('a new list replaces the old one by its text, not only by its CID', () => {
  const { index } = clocked()
  index.take(list([doc('a', 'pump and password'), doc('b', 'pump')]))
  assert.deepEqual(found(index, 'password'), ['a'])
  // The owner's choice holds a passage back now. The CID is the same.
  index.take(list([doc('a', 'pump')]))
  assert.deepEqual(found(index, 'password'), [])
  assert.deepEqual(found(index, 'pump'), ['a'])
})

test('what a read couldn’t see stays for 24 hours, and everything else goes at once', () => {
  const { index, later } = clocked()
  const kim = { repo: 'did:web:kim.example.org' }
  const all = [
    doc('own', 'pump'),
    doc('kim', 'pump', kim),
    doc('issue', 'pump', { collection: 'org.example.issue' }),
  ]
  index.take(list(all))
  later(1)
  index.take(
    list([], {
      writers: [{ ...kim, reason: 'unavailable' }],
      kinds: ['org.example.Issue'],
    }),
  )
  assert.deepEqual(found(index, 'pump').sort(), ['issue', 'kim'])
  later(22)
  index.take(list([], { writers: [{ ...kim, reason: 'unavailable' }], kinds: [] }))
  assert.deepEqual(found(index, 'pump'), ['kim'])
  later(2)
  // The list is new, but Kim's record was last seen 25 hours ago.
  index.take(list([], { writers: [{ ...kim, reason: 'unavailable' }], kinds: [] }))
  assert.deepEqual(found(index, 'pump'), [])
  assert.equal(index.size, 0)
})

test('without a list it answers for a day, and after a refusal not at all', async (t) => {
  const settings = { space, command: ['droidspace'] }
  const { index, later } = clocked()
  assert.equal(index.find('pump', 20), undefined)
  index.take(list([doc('a', 'pump')]))
  const failing = (code) => async () => {
    throw Object.assign(Error('Failed'), { code })
  }
  assert.equal(await refresh(index, settings, failing(1)), 'failed')
  assert.deepEqual(found(index, 'pump'), ['a'])
  // A list of another Space is no list.
  assert.equal(
    await refresh(index, settings, async () =>
      JSON.stringify({ ...list([]), space: other }),
    ),
    'failed',
  )
  assert.deepEqual(found(index, 'pump'), ['a'])
  later(25)
  assert.equal(index.find('pump', 20), undefined)
  assert.equal(index.size, 0)
  index.take(list([doc('a', 'pump')]))
  assert.equal(await refresh(index, settings, failing(gone)), 'gone')
  assert.equal(index.size, 0)
  assert.equal(index.find('pump', 20), undefined)
  const { ask, index: served } = await running(t)
  served.forget()
  assert.equal((await ask(await shown(await credential()))).status, 503)
})

test('records with more of the rare words come first', () => {
  const { index } = clocked()
  index.take(
    list([doc('a', 'the garden'), doc('b', 'the garden pump'), doc('c', 'the shed')]),
  )
  assert.deepEqual(found(index, 'where is the PUMP'), ['b', 'a', 'c'])
  assert.deepEqual(found(index, 'nothing here'), [])
})
