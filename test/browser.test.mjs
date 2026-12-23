import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { once } from 'node:events'
import { network } from './network.mjs'
import { createConsole } from '../web/server.mjs'

import { bindProject } from '../src/client.mjs'
import { collections, pin } from '../src/wire.mjs'
import { identity } from '../src/model.mjs'

const origin = 'https://console.example.org'
const service = 'https://pds.example.org'
async function start(t, config) {
  const app = createConsole(config)
  t.after(() => app.shutdown())
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const port = app.server.address().port
  const root = config.origin ?? 'http://127.0.0.1:' + port
  return function browser() {
    let cookie, csrf
    async function visit(path, body, headers = {}) {
      return new Promise((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port,
            path,
            method: body === undefined ? 'GET' : 'POST',
            headers: {
              host: new URL(root).host,
              ...(cookie ? { cookie } : {}),
              ...(body === undefined
                ? {}
                : {
                    origin: root,
                    'content-type': 'application/json',
                    'x-csrf-token': csrf ?? '',
                  }),
              ...headers,
            },
          },
          (res) => {
            if (res.headers['set-cookie'])
              cookie = res.headers['set-cookie'][0].split(';')[0]
            let raw = ''
            res
              .setEncoding('utf8')
              .on('data', (d) => (raw += d))
              .on('end', () => {
                const data = res.headers['content-type']?.startsWith('application/json')
                  ? JSON.parse(raw)
                  : raw
                if (data.csrf) csrf = data.csrf
                resolve({ data, status: res.statusCode, headers: res.headers, raw })
              })
          },
        )
        req.on('error', reject)
        req.end(body === undefined ? undefined : JSON.stringify(body))
      })
    }
    async function ok(path, body) {
      const r = await visit('/api/' + path, body)
      assert.equal(r.status, 200, r.raw)
      return r.data
    }
    return { visit, ok, state: () => ok('state') }
  }
}

test(
  'history is scoped to the authenticated reader and current writers',
  { timeout: 60000 },
  async (t) => {
    const demo = await network()
    t.after(demo.close)
    const { alice, bob, carol, processAll } = demo
    const space = await alice.create('review')
    await processAll()
    const owner = bindProject(alice, space)
    const { thread, response } = await owner.append(
      {
        threadKey: 'one',
        turnKey: 'turn',
        title: 'Private incident',
        prompt: 'Why?',
        reply: '<script>untrusted()</script>',
      },
      () => true,
    )
    await processAll()
    await owner.grant(bob.did, 'writer')
    await processAll()
    const { revisions } = await owner.state()
    const createdAt = new Date().toISOString()
    const oid = 'a'.repeat(40)
    const rows = [
      { $type: collections[1], kind: 'decision', speaker: 'user', text: 'Retry once' },
      { $type: collections[2], repository: 'https://example.org/repo', oid },
    ].map((value) => ({
      repo: bob.did,
      collection: value.$type,
      rkey: 'same',
      value: pin({ ...value, thread, createdAt, citations: [response] }, revisions),
    }))
    await bob.open(space).publish(rows, () => true)
    await processAll()
    const browser = await start(t, { demo })
    const b = browser()
    for (const asset of ['history.js', 'history.css'])
      assert.equal((await b.visit('/' + asset)).status, 200)
    assert.equal((await b.visit('/api/history', {})).status, 401)
    await b.state()
    assert.equal((await b.visit('/api/history', {})).status, 403)
    await b.ok('login', { service: carol.did, role: 'reader', target: space })
    await b.state()
    assert.equal((await b.visit('/api/history', {})).status, 403)
    await owner.grant(carol.did, 'reader')
    await processAll()
    assert.ok(!JSON.stringify(await b.state()).includes('Private incident'))
    for (const headers of [
      { origin: 'https://elsewhere.invalid' },
      { 'x-csrf-token': 'bad' },
      { 'sec-fetch-site': 'cross-site' },
    ])
      assert.equal((await b.visit('/api/history', {}, headers)).status, 403)
    assert.equal((await b.visit('/api/history')).status, 404)
    assert.equal((await b.visit('/api/history?space=other', {})).status, 400)
    for (const body of [{ space }, { reader: alice.did }, { action: 'share' }])
      assert.equal((await b.visit('/api/history', body)).status, 400)
    const r = await b.visit('/api/history', {})
    assert.equal(r.status, 200, r.raw)
    assert.equal(r.headers['cache-control'], 'no-store')
    assert.equal(r.data.reader, carol.did)
    assert.equal(r.data.space, space)
    assert.equal(r.data.untrusted, true)
    const { items } = r.data
    const answer = items.find((i) => i.speaker === 'assistant')
    assert.equal(answer.text, '<script>untrusted()</script>')
    assert.equal(answer.revision, revisions.get(identity(response)))
    assert.equal(answer.replyToId, items.find((i) => i.text === 'Why?').id)
    for (const kind of ['decision', 'gitLink']) {
      const item = items.find((i) => i.kind === kind)
      assert.equal(item.ref.repo, bob.did)
      assert.equal(item.threadId, answer.threadId)
      assert.deepEqual(item.citationIds, [answer.id])
    }
    assert.equal(items.find((i) => i.kind === 'gitLink').oid, oid)
    assert.ok(!(await b.ok('access', {})).items)
    await owner.remove(bob.did)
    await processAll()
    assert.ok(!(await b.ok('history', {})).items.some((i) => i.ref.repo === bob.did))
    await owner.remove(carol.did)
    await processAll()
    for (const op of ['access', 'history']) {
      const denied = await b.visit('/api/' + op, {})
      assert.equal(denied.status, 403)
      assert.ok(!denied.raw.includes('Private incident'))
    }
  },
)

test(
  'hosted session loss during a read discards the entire response',
  { timeout: 10000 },
  async (t) => {
    const did = 'did:web:alice.example.org'
    const space = 'at:space/' + did + '/at.droidspace.project/review'
    let now = 0,
      load
    const oauth = {
      begin: async () => ({
        url: service + '/authorize',
        finish: async () => ({
          identifier: did,
          agent: { did },
          role: 'owner',
          space,
          close: async () => {},
        }),
      }),
    }
    const open = async () => ({
      did,
      close: async () => {},
      open: () => ({
        members: async () => [{ did, read: true, write: true }],
        snapshot: () => load(),
      }),
    })
    const recent = {
      persist() {},
      revoke() {},
      remember() {},
      list: () => [],
      restore: () => null,
    }
    const browser = await start(t, {
      origin,
      services: [service],
      oauth,
      open,
      recent,
      clock: () => now,
    })
    for (const loss of ['logout', 'expiry', 'switch']) {
      const b = browser()
      await b.state()
      await b.ok('login', { service, role: 'owner', target: 'review' })
      await b.visit('/oauth/callback?code=test')
      await b.state()
      load = async () => ({ snapshot: { space: space + 'other', records: [] } })
      assert.equal((await b.visit('/api/history', {})).status, 502)
      const started = Promise.withResolvers(),
        done = Promise.withResolvers()
      load = () => {
        started.resolve()
        return done.promise
      }
      const reading = b.visit('/api/history', {})
      await started.promise
      if (loss !== 'expiry') await b.ok(loss, {})
      else now += 31 * 60000
      done.resolve({ snapshot: { space, records: [] }, revisions: new Map() })
      const result = await reading
      assert.equal(result.status, 401)
      assert.ok(!result.data.items)
      if (loss === 'switch') {
        const directory = await b.state()
        assert.equal(directory.identity, did)
        assert.equal(directory.account, null)
        assert.equal((await b.visit('/api/history', {})).status, 403)
      }
    }
  },
)
