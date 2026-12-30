// A search service with real account servers on this computer: the list it follows, the proof
// of access that it gets, and what that proof is good for elsewhere. Invented accounts.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { IdResolver, MemoryCache } from '@atproto/identity'
import { TokenRefreshError, TokenRevokedError } from '@atproto/oauth-client-node'
import { parseSpaceToken } from '@atproto/space'
import { refresh, searchService } from '../examples/word-search/service.mjs'
import { wordIndex } from '../examples/word-search/words.mjs'
import { exitCode } from '../src/dispatch.mjs'
import { version, withApp } from './app-space.mjs'

const service = 'did:web:search.example.org'
const audience = 'atproto-space-audience'

test('a service gets a proof of access that works nowhere else', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'search-network-'))
  const file = join(folder, 'search.json')
  process.env.DROIDSPACE_SEARCH = file
  t.after(async () => {
    delete process.env.DROIDSPACE_SEARCH
    await rm(folder, { recursive: true })
  })
  await withApp(async ({ lab, as, capture }) => {
    const { space, people, admin, settle, plc } = lab
    const { alice, bob, carol } = people
    await capture(version(1))
    await settle()
    // What Carol's reads send to the servers of others.
    const sent = []
    const watching = async (input, init) => {
      const request = new Request(input, init)
      if (request.headers.has(audience)) sent.push(request.clone())
      return fetch(request)
    }
    const reader = await as(carol, 'reader', undefined, { fetch: watching })
    const listOf = (run) => async () => {
      const found = await run(['documents']).catch((error) => {
        throw Object.assign(error, { code: exitCode(error) })
      })
      return JSON.stringify(found)
    }
    const list = listOf(reader.run)
    const settings = { space, command: [] }
    const index = wordIndex()
    assert.equal(await refresh(index, settings, list), 'complete')
    // It knows one more word than an exact search does.
    const { find } = index
    index.find = (query, limit) => find(query.replace('calendula', 'marigold'), limit)
    const { did } = new IdResolver({ plcUrl: plc, fetch, didCache: new MemoryCache() })
    const keyOf = (owner, again) => did.resolveAtprotoKey(owner, again)
    // The question has two seconds, so the service knows the owner's key already.
    await keyOf(alice.did)
    const server = searchService({ space, service, index, keyOf })
    const got = []
    server.prependListener('request', ({ headers }) => got.push(headers))
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const url = 'http://127.0.0.1:' + server.address().port
      const named = (as) =>
        writeFile(
          file,
          JSON.stringify({ version: 1, space, service: as, url, name: 'Synonyms' }),
        )
      await named(service)
      const started = Math.floor(Date.now() / 1000)
      sent.length = 0
      const { matches, suggested } = await reader.run(['search', 'calendula'])
      assert.deepEqual(matches, [])
      assert.match(suggested.about, /^Synonyms suggests these/)
      assert.deepEqual(
        suggested.items.map(({ ref, text }) => [ref.repo, /Marigold/.test(text)]),
        [[bob.did, true]],
      )

      // The credential is as new as the read, and nothing in the request names Carol.
      assert.equal(got.length, 1)
      const [proof] = got
      const token = proof.authorization.split(' ')[1]
      const { payload } = parseSpaceToken('credential', token)
      assert(payload.iat >= started)
      assert(!JSON.stringify([proof, payload]).includes(carol.did))

      // The next question comes with another credential and another key.
      await reader.run(['search', 'calendula'])
      const next = got.pop().authorization.split(' ')[1]
      const { payload: other } = parseSpaceToken('credential', next)
      assert.notEqual(next, token)
      assert.notEqual(other.cnf.kid, payload.cnf.kid)

      // Bob's and Alice's servers answer Carol's own requests, and refuse the same ones with
      // what the service got, also with their own names put in.
      const names = Object.keys(proof).filter((n) => /^(atproto-|signature|dpop)/.test(n))
      const taken = Object.fromEntries(
        ['authorization', ...names].map((n) => [n, proof[n]]),
      )
      for (const holder of [alice.did, bob.did]) {
        const own = sent.find(({ headers }) => headers.get(audience) === holder)
        const again = async (headers) =>
          (await fetch(own.url, { method: own.method, headers })).status
        assert.equal(await again(own.headers), 200)
        assert.equal(await again(taken), 401)
        assert.equal(await again({ ...taken, [audience]: holder }), 401)
      }

      // Only a clear no by the Space's own server deletes a service's copy. The first request
      // goes to Carol's server, and whatever that says, it doesn't know who may read here.
      const says = (status, error) => () => Response.json({ error }, { status })
      const breaks = (error) => () => Promise.reject(error)
      const silent = breaks(new DOMException('No answer in time', 'TimeoutError'))
      const no = ['AccountNotAuthorized', 'SpaceNotFound', 'SpaceDeleted']
      const cases = [
        ['own', breaks(new TokenRefreshError(carol.did, 'The session has expired'))],
        ['own', breaks(new TokenRevokedError(carol.did))],
        ['own', says(401, 'ExpiredToken')],
        ['own', silent],
        ...no.map((error) => ['own', says(400, error)]),
        ['space', silent],
        ['space', breaks(new TypeError('fetch failed'))],
        ['space', () => new Response('<h1>Bad gateway</h1>', { status: 502 })],
        ['space', says(500, 'InternalServerError')],
        ['space', says(401, 'InvalidToken')],
        ['space', says(403, 'AppNotAuthorized')],
        ...no.map((error) => ['space', says(400, error), 'gone']),
      ]
      const everything = await list()
      const requests = { own: 'getDelegationToken', space: 'authorizeSpaceSync' }
      for (const [where, answer, becomes = 'failed'] of cases) {
        let asked = 0
        const instead = (server, url, go) =>
          server === where && String(url).includes(requests[where])
            ? (asked++, answer())
            : go()
        const wrap = (agent) => ({
          did: agent.did,
          fetchHandler: (path, init) =>
            instead('own', path, () => agent.fetchHandler(path, init)),
        })
        const { run } = await as(carol, 'reader', wrap, {
          fetch: (input, init) =>
            instead('space', input.url ?? input, () => fetch(input, init)),
        })
        const copy = wordIndex()
        await refresh(copy, settings, async () => everything)
        const { size } = copy
        assert(size > 0)
        const about = `${where}: ${answer}`
        assert.equal(await refresh(copy, settings, listOf(run)), becomes, about)
        assert.equal(copy.size, becomes === 'gone' ? 0 : size, about)
        assert(asked, about)
      }

      // So it is never made out to anybody in the Space, or to a former writer, whose server
      // still has records of it.
      const refuses = async (person) => {
        await named(person)
        const { suggested } = await reader.run(['search', 'calendula'])
        assert.deepEqual(suggested, {
          by: 'Synonyms',
          about:
            "Synonyms wasn't asked, because the DID in its entry belongs to an account that is or was in this Space. A search service needs a DID of its own.",
        })
      }
      for (const { did } of [alice, bob, carol]) await refuses(did)
      await admin.remove(bob.did)
      await settle()
      await refuses(bob.did)
      assert.equal(got.length, 1)

      // A server that doesn't answer is no refusal, so a service keeps its copy.
      const offline = async () => Promise.reject(Error('Offline'))
      const cut = await as(carol, 'reader', undefined, { fetch: offline })
      await assert.rejects(cut.run(['documents']), (error) => exitCode(error) === 1)

      // Without access there is no proof, and the service has to delete its copy.
      await named(service)
      await admin.remove(carol.did)
      await settle()
      await assert.rejects(reader.run(['search', 'calendula']))
      assert.equal(got.length, 1)
      assert.equal(await refresh(index, settings, list), 'gone')
      assert.equal(index.size, 0)
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
})
