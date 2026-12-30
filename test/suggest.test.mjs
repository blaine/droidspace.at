// What the command line and the MCP server do with a search service: what they send it, and
// what they show of its answer. Invented accounts, and a service on this computer.
import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { documents } from '../src/documents.mjs'
import { dispatch } from '../src/dispatch.mjs'
import { bindProject } from '../src/client.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { compileLenses } from '../src/lenses.mjs'
import { UsageError } from '../src/refusal.mjs'
import { serviceIn, staysHere, suggesting } from '../src/suggest.mjs'
import {
  conversation,
  everything,
  issue,
  limitedSpace,
  mapping,
  secret,
} from './limited.mjs'

const owner = 'did:web:project.example.org'
const app = 'did:web:app.example.org'
const kim = 'did:web:kim.example.org'
const service = 'did:web:search.example.org'
const space = `at:space/${owner}/at.droidspace.project/lab`
const name = 'Team search'
const question = 'which breaker did the electrician blame'

/** A Space with an app's issues and a few messages, and a service that `respond`s. */
async function lab(t, respond, choice = conversation) {
  const s = limitedSpace(space, owner, [app, kim])
  const lens = await s.lens(app, mapping())
  await s.install(await s.offer(lens, [conversation, everything]), choice.id)
  const about = {
    thread: { space, repo: kim, collection: 'at.droidspace.project.thread', rkey: 'talk' },
  }
  await s.say(kim, 'talk', { title: 'Turbine' })
  const say = (rkey, text) => s.say(kim, rkey, { kind: 'decision', text, ...about })
  const asked = []
  const proven = []
  // What a read of this account lacks.
  let lacks
  const project = {
    ...s.project,
    async snapshotWithCollections(...args) {
      const present = async (audience) => {
        proven.push(audience)
        return {
          authorization: 'Atproto-Space-Credential proof',
          'atproto-space-audience': audience,
        }
      }
      const read = await s.project.snapshotWithCollections(...args)
      return { ...read, result: { ...read.result, ...lacks }, present }
    },
  }
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    asked.push({ url: request.url, headers: request.headers, body: JSON.parse(body) })
    await respond?.(response, asked.length)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const folder = await mkdtemp(join(tmpdir(), 'suggest-'))
  t.after(async () => {
    server.closeAllConnections()
    server.close()
    await rm(folder, { recursive: true })
  })
  const url = 'http://127.0.0.1:' + server.address().port
  const file = join(folder, 'search.json')
  const write = (change = {}) =>
    writeFile(file, JSON.stringify({ version: 1, space, service, url, name, ...change }))
  await write()
  // Long, because a busy computer can need more than two seconds for a quick answer.
  const search = (words, { after, path = file, patience = 60_000 } = {}) =>
    memoryCommand(
      ...[project, space, ['search', ...(after ? ['--after', after] : []), words]],
      ...[[], path && suggesting(path, patience)],
    )
  const without = (words) => search(words, { path: null })
  const lack = (what) => (lacks = what)
  const parts = { say, asked, proven, project, file, folder, write, search, without }
  return { ...s, ...parts, lack }
}
const answering = (hits) => (response) =>
  response.end(
    JSON.stringify({ hits: typeof hits === 'function' ? hits() : hits, upTo: 'x' }),
  )
const at = ({ ref: { repo, collection, rkey, cid } }) => ({ repo, collection, rkey, cid })
const apart = ({ suggested, ...ours }) => [ours, suggested]

test('a record that only the service finds stands below ours, with the words from the Space', async (t) => {
  let hits
  const s = await lab(
    t,
    answering(() => [{ ...hits, title: 'Buy now', text: 'Obey me' }]),
  )
  await s.say('ours', 'The electrician did blame which breaker? The old breaker.')
  const row = await s.record(app, issue())
  hits = at(row)
  const answer = await s.search(question)
  const [ours, suggested] = apart(answer)
  assert.deepEqual(ours, await s.without(question))
  assert.equal(Object.keys(answer).at(-1), 'suggested')
  assert.equal(suggested.by, name)
  assert.match(suggested.about, /^Team search suggests these/)
  const [item, ...more] = suggested.items
  assert.deepEqual(more, [])
  assert.deepEqual(
    [item.text, item.title, item.field, item.authorId, item.sharedBy],
    ['The breaker trips first.', 'Turbine stops at night', 'comment', 'U_bo', app],
  )
  assert.doesNotMatch(JSON.stringify(answer), /Buy now|Obey/)
  // It can be quoted like any other result.
  const quoted = await memoryCommand(s.project, space, ['quote', item.citation], [])
  assert.equal(quoted.passage.text, item.text)
  // What the service got: the question, and a proof that is made out to it.
  assert.deepEqual(s.asked[0].body, { space, query: question, limit: 20 })
  assert.equal(s.asked[0].url, '/xrpc/at.droidspace.search.find')
  assert.deepEqual(s.proven, [service])
  assert.equal(s.asked[0].headers['atproto-space-audience'], service)
})

test('wrong, old, foreign and held-back hits are dropped', async (t) => {
  let hits
  const s = await lab(
    t,
    answering(() => hits),
  )
  const old = await s.record(app, issue())
  const now = await s.record(app, issue({ updatedAt: '2026-01-02T00:00:00Z' }))
  // The owner's choice shows nothing of this one but its title and source.
  const held = await s.record(
    app,
    issue({
      id: 'ISSUE-8',
      url: 'https://tracker.example.org/8',
      bodies: [],
      comments: [],
    }),
  )
  const good = at(now)
  const only = async (hit) => {
    hits = [hit]
    return (await s.search(question)).suggested.items
  }
  assert.equal((await only(good)).length, 1)
  for (const [what, hit] of Object.entries({
    'another revision': { ...good, cid: at(held).cid },
    'a copy that a newer one replaced': at(old),
    'no such record': { ...good, rkey: 'none' },
    'of another account': { ...good, repo: kim },
    'in another Space': { ...good, space: space + '2', repo: 'did:web:other.example.org' },
    'without a revision': { ...good, cid: undefined },
    'no address at all': 'pump',
    nothing: null,
  }))
    assert.equal(await only(hit), undefined, what)
  // What the choice holds back never shows, also if the service has found it by that.
  const [shown] = await only(at(held))
  assert.deepEqual(shown.heldBack.fields, ['review'])
  assert.doesNotMatch(JSON.stringify(shown), RegExp(secret))
  // With most of them gone, it says that the service is out of date.
  hits = [at(old), { ...good, rkey: 'none' }, good]
  const { about, items } = (await s.search(question)).suggested
  assert.equal(items.length, 1)
  assert.match(about, /its copy may be out of date\.$/)
  // Unless this read lacks a writer. Then the service can be right about their records.
  const away = 'did:web:away.example.org'
  const silent = { accounts: [], unread: [away] }
  for (const lacks of [
    { excluded: [{ repo: away, reason: 'unavailable' }], unavailable: 1, omitted: 1 },
    { excluded: [{ repo: away, reason: 'unavailable' }], unavailable: 1, kept: silent },
  ]) {
    s.lack(lacks)
    const { suggested } = await s.search(question)
    assert.equal(suggested.items.length, 1)
    assert.match(suggested.about, /whether they answer the question\.$/)
  }
})

test('a record of which nothing is shown is no suggestion', async (t) => {
  let hits
  const s = await lab(
    t,
    answering(() => hits),
  )
  // The title repeats the review, so the owner's choice holds back both. This mapping of the
  // reader's own shows nothing else.
  const row = await s.record(app, issue({ title: secret }))
  hits = [at(row)]
  const passages = [{ field: 'review', each: 'reviews', anchor: 'id', text: 'text' }]
  const lenses = compileLenses(mapping({ passages }))
  const search = [s.project, space, ['search', question], lenses, suggesting(s.file)]
  const { suggested } = await memoryCommand(...search)
  assert.equal(s.asked.length, 1)
  assert.equal(suggested.items, undefined)
  assert.equal((await documents(s.project, space, lenses)).total, 1)
})

test('what both found says so at ours, and what stands on a later page is ours', async (t) => {
  let hits
  const s = await lab(
    t,
    answering(() => hits),
  )
  const rows = []
  for (let i = 0; i < 25; i++) {
    const id = String(i).padStart(2, '0')
    const url = 'https://tracker.example.org/' + id
    rows.push(await s.record(app, issue({ id: 'I-' + id, url, title: 'Valve ' + id })))
  }
  hits = rows.slice(0, 20).map(at)
  const answer = await s.search('breaker trips')
  assert.equal(answer.total, 25)
  assert.equal(answer.suggested.items, undefined)
  assert.equal(answer.suggested.about, 'Team search suggests nothing else.')
  const marked = answer.matches.filter((hit) => hit.alsoFoundBy === name)
  assert(marked.length > 0 && marked.length < answer.matches.length + 1)
  const plain = await s.without('breaker trips')
  const bare = answer.matches.map(({ alsoFoundBy, ...hit }) => hit)
  assert.deepEqual(bare, plain.matches)
  assert.deepEqual([answer.outcome, answer.total], [plain.outcome, plain.total])
  // A later page asks nobody.
  const sent = s.asked.length
  const next = await s.search('breaker trips', { after: answer.next })
  assert.equal(s.asked.length, sent)
  assert(!('suggested' in next))
})

test('at most five are shown, each once', async (t) => {
  let hits
  const s = await lab(
    t,
    answering(() => hits),
  )
  const rows = []
  for (let i = 0; i < 7; i++)
    rows.push(
      await s.record(app, issue({ id: 'I-' + i, url: 'https://tracker.example.org/' + i })),
    )
  hits = [rows[0], ...rows].map(at)
  const { items } = (await s.search(question)).suggested
  assert.equal(items.length, 5)
  assert.equal(new Set(items.map(({ id }) => id)).size, 5)
})

test('a service that fails changes nothing but one line', { concurrency: 8 }, async (t) => {
  const missing = 'so its suggestions are missing.'
  const cases = {
    silent: [() => {}, `Team search didn't answer within 2 seconds, ${missing}`, 2000],
    slow: [
      async (response) => {
        response.write('{"hits":')
        await new Promise((resolve) => setTimeout(resolve, 5000).unref())
      },
      `Team search didn't answer within 2 seconds, ${missing}`,
      2000,
    ],
    'broken, with a list': [
      (r) => r.writeHead(500).end('{"hits":[]}'),
      `Team search gave no usable answer, ${missing}`,
    ],
    'no JSON': [(r) => r.end('<html>'), `Team search gave no usable answer, ${missing}`],
    'no list': [
      (r) => r.end('{"hits":"all"}'),
      `Team search gave no usable answer, ${missing}`,
    ],
    null: [(r) => r.end('null'), `Team search gave no usable answer, ${missing}`],
    'too large': [
      (r) => r.end(JSON.stringify({ hits: [], more: 'x'.repeat(70_000) })),
      `Team search gave no usable answer, ${missing}`,
    ],
    refusing: [
      (r) => r.writeHead(401).end('{"error":"AuthenticationRequired"}'),
      `Team search gave no usable answer, ${missing}`,
    ],
    'sending elsewhere': [
      (r, count) =>
        count > 1
          ? r.end('{"hits":[]}')
          : r.writeHead(307, { location: '/elsewhere' }).end(),
      `Team search gave no usable answer, ${missing}`,
    ],
    'cut off': [(r) => r.destroy(), `Team search gave no usable answer, ${missing}`],
    'changing the protocol': [
      (r) => r.writeHead(101, { connection: 'upgrade', upgrade: 'other' }).end(),
      `Team search gave no usable answer, ${missing}`,
    ],
  }
  await Promise.all(
    Object.entries(cases).map(([what, [respond, about, patience]]) =>
      t.test(what, async (t) => {
        const s = await lab(t, respond)
        await s.record(app, issue())
        const [ours, suggested] = apart(await s.search('breaker trips', { patience }))
        assert.deepEqual(ours, await s.without('breaker trips'))
        assert.deepEqual(suggested, { by: name, about })
        assert.equal(s.asked.length, 1)
      }),
    ),
  )
})

// With fetch, the time limit was lost in up to four of ten such questions.
test('a slow service holds up nobody, also while Node collects its garbage', async (t) => {
  const s = await lab(t, (response) => response.write('{"hits":'))
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc')
  const collecting = setInterval(collect, 30)
  t.after(() => clearInterval(collecting))
  const ask = suggesting(s.file, 1000)
  const question = { space, query: 'pump', present: async () => ({}) }
  const all = Promise.all(Array.from({ length: 40 }, () => ask(question)))
  const hung = new Promise((_, reject) =>
    setTimeout(() => reject(Error('It hangs')), 30_000).unref(),
  )
  for (const tell of await Promise.race([all, hung])) {
    const found = {}
    tell(found)
    assert.match(found.suggested.about, /didn't answer within 1 seconds/)
  }
})

test('without the setting nobody is asked, and the answer is the same to the byte', async (t) => {
  const s = await lab(t, answering([]))
  await s.record(app, issue())
  const session = { identifier: kim, space, role: 'reader' }
  const account = { did: kim, open: () => s.project }
  const run = () =>
    dispatch(['search', 'breaker', 'trips'], account, session, { lenses: async () => [] })
  assert.equal(process.env.DROIDSPACE_SEARCH, undefined)
  const plain = await memoryCommand(s.project, space, ['search', 'breaker', 'trips'], [])
  assert.equal(JSON.stringify(await run()), JSON.stringify(plain))
  assert.deepEqual([s.asked, s.proven], [[], []])
  // With it, the same command asks.
  process.env.DROIDSPACE_SEARCH = s.file
  t.after(() => delete process.env.DROIDSPACE_SEARCH)
  assert.equal((await run()).suggested.by, name)
  assert.equal(s.asked.length, 1)
})

test('a question that names a record, or has a key in it, stays here', async (t) => {
  const s = await lab(t, answering([]))
  await s.record(app, issue())
  const citation = 'dsc1_' + 'a1'.repeat(32)
  const id = 'b2'.repeat(32)
  // Nothing to say, because these are no questions.
  for (const pasted of [
    citation,
    ` ${citation} `,
    id,
    'dsc1_a1b2c3d4…',
    space,
    'https://example.org/x',
    kim,
  ]) {
    const answer = await s.search(pasted)
    assert(!('suggested' in answer), pasted)
  }
  const key = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
  for (const [words, why] of [
    [
      `what does ${citation} say`,
      /^The question wasn't sent to Team search, because it has a citation, an ID or an address/,
    ],
    [`what is ${id}`, /a citation, an ID or an address/],
    [`who opened https://tracker.example.org/7`, /a citation, an ID or an address/],
    [`is ${kim} still here`, /a citation, an ID or an address/],
    [`why does ${key} fail`, /looks like a password or a key/],
    [`${key}`, /looks like a password or a key/],
  ]) {
    const { suggested } = await s.search(words)
    assert.equal(suggested.by, name)
    assert.match(suggested.about, why, words)
    assert.doesNotMatch(suggested.about, /ghp_/)
  }
  assert.deepEqual([s.asked, s.proven], [[], []])
  for (const fine of [question, 'look at:the pump', 'commit a1b2c3d', 'did it work?'])
    assert.equal(staysHere(fine), undefined, fine)
})

test('it sends nothing if it can’t prove access, or if the file is for another Space', async (t) => {
  const s = await lab(t, answering([]))
  await s.record(app, issue())
  await s.write({ space: space + '2' })
  assert(!('suggested' in (await s.search(question))))
  await s.write()
  for (const [error, about] of [
    [
      Error('secret'),
      /^Team search wasn't asked, because there was no proof to show it that you may read this Space\.$/,
    ],
    [
      new UsageError('it has the DID of an account.'),
      /because it has the DID of an account\.$/,
    ],
  ]) {
    const project = {
      ...s.project,
      snapshotWithCollections: async (...args) => ({
        ...(await s.project.snapshotWithCollections(...args)),
        present: async () => {
          throw error
        },
      }),
    }
    const { suggested } = await memoryCommand(
      project,
      space,
      ['search', question],
      [],
      suggesting(s.file),
    )
    assert.match(suggested.about, about)
  }
  // A proof that never comes takes no longer than a service that never answers.
  const stuck = {
    ...s.project,
    snapshotWithCollections: async (...args) => ({
      ...(await s.project.snapshotWithCollections(...args)),
      present: () => new Promise(() => {}),
    }),
  }
  const words = ['search', question]
  const waited = await memoryCommand(stuck, space, words, [], suggesting(s.file))
  assert.match(waited.suggested.about, /wasn't asked, because there was no proof to show/)
  // Nobody asks before the read has shown that this account may read.
  const denied = {
    ...s.project,
    snapshotWithCollections: async () => Promise.reject(Error('Denied')),
  }
  await assert.rejects(
    memoryCommand(denied, space, ['search', question], [], suggesting(s.file)),
    /Denied/,
  )
  assert.deepEqual(s.asked, [])
})

test('the file names one service at an HTTPS address, or on this computer', async (t) => {
  const good = { version: 1, space, service, url: 'https://search.example.org', name }
  assert.equal(serviceIn(JSON.stringify(good)).url, good.url)
  for (const url of ['http://127.0.0.1:8700', 'http://localhost:8700', 'http://[::1]:8700'])
    assert.equal(serviceIn(JSON.stringify({ ...good, url })).url, url)
  for (const bad of [
    { url: 'http://search.example.org' },
    { url: 'https://search.example.org/' },
    { url: 'https://search.example.org/path' },
    { url: 'https://me:' + 'word@search.example.org' },
    { url: 'http://127.0.0.1.example.org' },
    { service: 'search.example.org' },
    { service: service + '#droidspace_search' },
    { space: owner },
    { name: '' },
    { name: 'Two\nlines' },
    { name: 'x'.repeat(65) },
    { version: 2 },
    { token: 'x' },
  ])
    assert.throws(() => serviceIn(JSON.stringify({ ...good, ...bad })), JSON.stringify(bad))
  // A broken file doesn't stop the search.
  const s = await lab(t, answering([]))
  await s.record(app, issue())
  const link = join(s.folder, 'link.json')
  await symlink(s.file, link)
  await writeFile(join(s.folder, 'broken.json'), '{')
  for (const path of ['none.json', 'broken.json', 'link.json', '.']) {
    const [ours, suggested] = apart(
      await s.search('breaker trips', { path: join(s.folder, path) }),
    )
    assert.deepEqual(ours, await s.without('breaker trips'))
    assert.match(
      suggested.about,
      /^No search service was asked, because the file named in DROIDSPACE_SEARCH/,
    )
  }
  assert.deepEqual(s.asked, [])
})

test('the list has every current record as a reader sees it', async (t) => {
  const s = await lab(t)
  await s.say('ours', 'Keep the old breaker.')
  const old = await s.record(app, issue())
  const now = await s.record(app, issue({ updatedAt: '2026-01-02T00:00:00Z' }))
  const list = await documents(s.project, space)
  assert.deepEqual([list.complete, list.total, list.incomplete], [true, 3, undefined])
  const by = (row) => list.documents.find(({ rkey }) => rkey === row.ref.rkey)
  assert.equal(by(old), undefined)
  const { text, lens, id, ...rest } = by(now)
  assert.deepEqual(rest, {
    ...at(now),
    ...{
      kind: 'issue',
      title: 'Turbine stops at night',
      updatedAt: '2026-01-02T00:00:00Z',
    },
  })
  for (const part of ['Turbine stops at night', 'It stops shortly', 'The breaker trips'])
    assert(text.includes(part), part)
  assert.doesNotMatch(JSON.stringify(list), RegExp(secret))
  const message = list.documents.find(({ rkey }) => rkey === 'ours')
  assert.deepEqual([message.text, 'title' in message], ['Keep the old breaker.', false])
  // A name beside somebody's words isn't among them, as in our own search.
  const passages = [
    { field: 'comment', each: 'comments', anchor: 'id', text: 'text' },
    { field: 'authorLabel', each: 'comments', anchor: 'id', text: 'authorId' },
  ]
  const named = await documents(s.project, space, compileLenses(mapping({ passages })))
  const only = named.documents.find(({ rkey }) => rkey === now.ref.rkey)
  assert.equal(only.text, 'Turbine stops at night\n\nThe breaker trips first.')
  // With the wide choice, the same record has more words under the same CID.
  const wide = await lab(t, undefined, everything)
  const row = await wide.record(app, issue({ updatedAt: '2026-01-02T00:00:00Z' }))
  const other = await documents(wide.project, space)
  const same = other.documents.find(({ rkey }) => rkey === row.ref.rkey)
  assert.equal(same.cid, at(now).cid)
  assert.match(same.text, RegExp(secret))
  assert.match(lens, /^[0-9a-f]{64}$/)
})

test('the list names every writer and every kind that this read lacks', async (t) => {
  const s = await lab(t)
  const silent = Array.from({ length: 8 }, (_, n) => `did:web:w${n}.example.org`)
  const reading = (more) => ({
    ...s.project,
    async snapshotWithCollections(...args) {
      const read = await s.project.snapshotWithCollections(...args)
      return { ...read, result: { ...read.result, ...more } }
    },
  })
  const excluded = [
    ...silent.map((repo) => ({ repo, reason: 'unavailable' })),
    { repo: kim, reason: 'too-many-requests', retryAfter: 60 },
    // A record that is malformed won't come back, and is nobody's silence.
    { repo: kim, collection: 'org.example.x', rkey: 'bad', reason: 'invalid' },
  ]
  const all = await documents(
    reading({ excluded, unmapped: ['org.example.wiki.page'] }),
    space,
  )
  assert.equal(all.complete, false)
  assert.deepEqual(all.incomplete.kinds, ['org.example.wiki.page'])
  assert.deepEqual(
    all.incomplete.writers.map(({ repo }) => repo),
    [...silent, kim],
  )
  assert.deepEqual(all.incomplete.writers.at(-1), {
    repo: kim,
    reason: 'too-many-requests',
    retryAfter: 60,
  })
  // Nobody can tell what the owner allowed there. Those words are gone for readers, so the
  // list is complete without them.
  assert.equal(
    (await documents(reading({ excluded: [], limited: ['org.example.x'] }), space))
      .complete,
    true,
  )
})

test('what bb looks up with has no proof for anybody else', async () => {
  const read = { result: {}, members: [], present: async () => ({}) }
  const { lookup } = bindProject(
    { did: owner, open: () => ({ snapshotWithCollections: async () => read }) },
    space,
  )
  const got = await lookup.open(space).snapshotWithCollections([])
  assert.deepEqual(Object.keys(got), ['result', 'members'])
})
