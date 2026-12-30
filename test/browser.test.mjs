import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { catalogCommand } from '../src/catalog-command.mjs'
import { compileLenses } from '../src/lenses.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { once } from 'node:events'
import { whole } from './two-lines.mjs'
import { network } from './network.mjs'
import { createConsole } from '../web/server.mjs'

import { bindProject } from '../src/client.mjs'
import { SpaceClient } from '@atproto/lex-space'
import { collections, pin, project } from '../src/wire.mjs'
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
                const type = res.headers['content-type'] ?? ''
                const data = type.startsWith('application/json')
                  ? JSON.parse(raw)
                  : type.startsWith('application/x-ndjson')
                    ? whole(raw)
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
  { timeout: 240000 },
  async (t) => {
    const demo = await network(t)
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
    await bob.open(space).agree()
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
    await SpaceClient.openSpace(project, space, { agent: bob.agent }).createRecord(
      { $type: collections[1], createdAt, text: 'Never repeated' },
      'broken',
      { validate: false },
    )
    await processAll()
    const dir = await mkdtemp(join(tmpdir(), 'ds-browser-lens-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const lensFile = join(dir, 'lenses.json')
    const install = (lenses) => writeFile(lensFile, JSON.stringify({ version: 1, lenses }))
    await install([])
    const browser = await start(t, { demo, lensFile })
    const b = browser()
    for (const asset of [
      'history.js',
      'history.css',
      'explorer.js',
      'explorer.css',
      'src/explore.mjs',
      'src/recall.mjs',
    ])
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
    assert.equal(r.headers['cache-control'], 'no-store, no-transform')
    assert.equal(r.data.reader, carol.did)
    assert.equal(r.data.space, space)
    assert.equal(r.data.untrusted, true)
    assert.equal(r.data.omitted, 1)
    const [lost] = r.data.leftOut
    assert.deepEqual([lost.repo, lost.rkey, lost.reason], [bob.did, 'broken', 'invalid'])
    assert(!r.raw.includes('Never repeated'))
    for (const body of [{ path: 'any' }, { space }, { lenses: [] }]) {
      assert.equal((await b.visit('/api/history', body)).status, 400)
    }
    assert.equal((await b.visit('/api/history', {}, { 'x-csrf-token': 'bad' })).status, 403)
    // A second independently shaped app. Start the browser first and install
    // only a data file after publication. No connector code on the reader.
    const collection = 'org.example.delivery.run'
    const spec = {
      collection,
      version: 1,
      when: { path: 'schema', equals: 3 },
      kind: 'run',
      title: 'pipeline',
      losses: ['Logs omitted.'],
      passages: [{ field: 'outcome', anchor: 'job.id', text: 'job.result' }],
    }
    const [lens] = compileLenses({ version: 1, lenses: [spec] })
    const row = {
      $type: collection,
      schema: 3,
      pipeline: 'Shipping',
      job: { id: 'lint', result: 'Static checks passed' },
      log: 'hidden diagnostic',
    }
    await bob.open(space).createAdditional(lens.schema, 'nightly', row, () => true)
    await processAll()
    const before = (await b.ok('history', {})).memory
    assert(!JSON.stringify(before).includes('Shipping'))
    await install([spec])
    const loaded = await b.visit('/api/history', {})
    assert.equal(loaded.status, 200, loaded.raw)
    assert.equal(loaded.headers['cache-control'], 'no-store, no-transform')
    assert(!loaded.raw.includes('hidden diagnostic'))
    const run = loaded.data.memory.resources.find((r) => r.kind === 'run')
    assert.equal(run.ref.repo, bob.did)
    assert.equal(run.title, 'Shipping')
    assert.equal(run.passages[1].text, row.job.result)
    assert.match(run.passages[1].citation, /^dsc1_/)
    await install([])
    assert(
      !JSON.stringify((await b.ok('history', {})).memory).includes(
        run.passages[1].citation,
      ),
    )
    // No reader configuration change or browser restart. Exercise a third
    // party collection over HTTP, including failure to resolve after disable.
    async function change(account, role, args) {
      const session = { identifier: account.did, role, space }
      const send = (flags) =>
        catalogCommand(account, session, [...args, ...flags], () =>
          JSON.stringify({ version: 1, lenses: [spec] }),
        )
      const { approval } = await send([])
      await send(['--approve', approval])
      await processAll()
    }
    await change(bob, 'publisher', ['publish'])
    assert(
      !(await b.ok('history', {})).memory.resources.some((item) => item.kind === 'run'),
    )
    await change(alice, 'curator', ['enable', bob.did, lens.digest])
    const shared = (await b.ok('history', {})).memory
    assert.equal(shared.catalog.entries[0].status, 'enabled')
    const resource = shared.resources.find((item) => item.kind === 'run')
    assert.equal(resource.lens.publisher, bob.did)
    assert.equal(resource.passages[1].citation, run.passages[1].citation)
    assert(!JSON.stringify(shared).includes('hidden diagnostic'))
    await change(alice, 'curator', ['disable', collection])
    assert(
      !(await b.ok('history', {})).memory.resources.some((item) => item.kind === 'run'),
    )
    await install([spec])
    // One of them cites another revision of the answer than the one that is there.
    await SpaceClient.openSpace(project, space, { agent: bob.agent }).createRecord(
      {
        ...rows[0].value,
        text: 'Retry twice',
        citations: [{ ...response, cid: revisions.get(identity(thread)) }],
      },
      'changed',
    )
    await processAll()
    // The page makes the same resources of the messages as the commands do.
    const { messagesOf } = await import('../web/ui/history.js')
    const { memory } = await import('../src/memory.mjs')
    const again = await b.ok('history', {})
    const { resources } = await memory(bob.open(space), space)
    const native = JSON.parse(
      JSON.stringify(resources.filter((made) => made.source === 'droidspace')),
      // Nothing on the page shows it.
      (key, value) => (key === 'gitLinkIds' ? undefined : value),
    )
    const byId = (list) => list.toSorted((x, y) => x.id.localeCompare(y.id))
    const edges = native.flatMap((made) => made.relations)
    assert.equal(edges.filter((edge) => edge.changed && edge.thereNow).length, 1)
    assert(native.some((made) => made.followups) && native.some((made) => !made.speaker))
    assert.deepEqual(JSON.parse(JSON.stringify(byId(messagesOf(again)))), byId(native))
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
        snapshotWithCollections: async () => ({
          members: [{ did, read: true, write: true }],
          result: await load(),
          additional: [],
          invalid: 0,
        }),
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
