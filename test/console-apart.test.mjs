// Spaces and people stay apart in the console. Two owners have a Space with the same name and
// the same record keys. Somebody shares in both, somebody else reads only one, and all of
// them ask everything that the console answers at the same time. Whoever sees a word, an
// owner or an address that isn't meant for them makes this fail.
//
// An order that failed can be asked again: SEED=NUMBER node --test test/console-apart.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomInt } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as pause } from 'node:timers/promises'
import { directory } from '../web/directory.mjs'
import { routes } from '../web/server.mjs'
import { pretendServer } from './pretend-server.mjs'
import { start } from './web-browser.mjs'

const origin = 'https://console.example.org'
const service = 'https://pds.example.org'
const issuer = 'https://auth.example.org'
const host = 'demo.getbb.app'
const called = (name) => 'did:web:' + name + '.example.org'
const [mia, jon, both, one, fay] = ['marigold', 'juniper', 'both', 'one', 'fay'].map(called)
const spaceOf = (did, name = 'garden') => `at:space/${did}/at.droidspace.project/${name}`
// `word` is in everything that somebody shared there, and `name` in its address.
const A = { space: spaceOf(mia), owner: mia, word: 'quokkapost', name: 'marigold' }
const B = { space: spaceOf(jon), owner: jon, word: 'narwhalite', name: 'juniper' }
const marks = [A, B].flatMap(({ word, name }) => [word, name])
const ticket = 'org.example.bench.ticket'
// Every route is asked. If one can't be, name it here with the reason.
const notAsked = new Map()

// The same numbers for the same seed.
function numbers(seed) {
  let now = (seed % 2147483646) + 1
  const next = (n) => (now = (now * 48271) % 2147483647) % n
  const shuffled = (list) => {
    const left = [...list]
    return list.map(() => left.splice(next(left.length), 1)[0])
  }
  return { next, shuffled }
}
const hex = () =>
  randomInt(2 ** 40)
    .toString(16)
    .padStart(64, '0')

async function garden() {
  const server = await pretendServer({ origin: service })
  for (const did of [mia, jon, both, one, fay]) await server.person(did)
  const type = (name) => 'at.droidspace.project.' + name
  const createdAt = '2026-01-01T00:00:00.000Z'
  for (const { space, owner, word } of [A, B]) {
    await server.create(space)
    const readers = owner === mia ? [{ did: one }] : []
    await server.admit(space, [{ did: both, write: true }, ...readers])
    for (const repo of [owner, both]) {
      const thread = { space, repo, collection: type('thread'), rkey: 'one' }
      const said = (speaker, text) => ({
        thread,
        createdAt,
        kind: 'exchange',
        speaker,
        text,
      })
      await server.write(space, repo, [
        [type('thread'), 'one', { title: word + ' title', createdAt }],
        [type('message'), 'ask', said('user', 'Who waters the ' + word + '?')],
        [type('message'), 'answer', said('assistant', 'The ' + word + ' is dry.')],
        [ticket, 'T-1', { schema: 1, id: 'T-1', by: 'somebody', title: word, body: word }],
      ])
    }
  }
  return server
}
const lens = {
  ...{ collection: ticket, version: 1, when: { path: 'schema', equals: 1 } },
  ...{ kind: 'ticket', title: 'title', actor: 'by', losses: ['None.'] },
  passages: [{ field: 'body', anchor: 'id', text: 'body', authorId: 'by' }],
}
const wordOf = (space) => [A, B].find((s) => s.space === space)?.word ?? 'nothing'

/**
 * Everybody asks everything. It returns what somebody got that isn't meant for them, what was
 * refused, and which routes answered. `fault` changes the console, to see that this notices.
 */
async function everybodyAsks(t, seed, { times = 2, fault = (config) => config } = {}) {
  const { next, shuffled } = numbers(seed)
  const dir = mkdtempSync(join(tmpdir(), 'console-apart-'))
  const server = await garden()
  const lensFile = join(dir, 'lenses.json')
  writeFileSync(lensFile, JSON.stringify({ version: 1, lenses: [lens] }))
  const recent = directory(join(dir, 'recent.sqlite'))
  t.after(() => {
    recent.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const leaks = []
  const refused = []
  const answered = new Map()
  const seen = new Map()
  const cited = new Map()
  let done = false

  const oauth = {
    metadata: (url) => ({ client_id: url.href }),
    discover: async () => ({ issuer, authorizeEndpoint: issuer + '/authorize' }),
    async resolve(name) {
      const did = name.startsWith('did:') ? name : 'did:web:' + name
      const handle = did.slice('did:web:'.length)
      const didDoc = { ...server.document(did), alsoKnownAs: ['at://' + handle] }
      return { did, handle, didDoc }
    },
    async begin({ target, role, did }) {
      const auth = { identifier: did, issuer, authorizeEndpoint: issuer + '/authorize' }
      const finish = async () => ({
        ...{ ...auth, agent: { did }, role, space: target, scope: '' },
        close: async () => {},
      })
      return { url: issuer + '/authorize', finish }
    },
  }
  // What the operator linked. The real ones have tests of their own.
  const integrations = {
    tick() {},
    async close() {},
    canManage: () => true,
    list: async (space) => ({ sources: [{ kind: 'github', name: wordOf(space) }] }),
    manage: async (space) => ({ about: wordOf(space), approval: 'yes' }),
    change: async (space) => ({ about: wordOf(space), approval: 'yes' }),
    control: async (space) => ({ about: wordOf(space) }),
  }
  const config = fault({
    ...{ origin, services: [service], federated: true, oauth, recent, lensFile },
    ...{ integrations, open: async ({ agent }) => open(agent.did) },
  })
  function open(did) {
    return { ...server.account(did), close: async () => {} }
  }
  const browser = await start(t, config)

  // One browser, or one bb. `may` has the marks that it may see at the moment.
  function visitor(who) {
    const client = browser()
    const self = { may: [] }
    async function visit(path, body, headers) {
      await pause(next(12))
      const { may } = self
      const answer = await client.visit(path, body, headers)
      const { status, raw } = answer
      const whole = JSON.stringify(answer.headers) + raw
      for (const mark of marks) {
        if (!whole.includes(mark)) continue
        if (may.includes(mark)) seen.set(who + ' ' + mark, path)
        else leaks.push(`${who} got ${mark} from ${path} (${status})`)
      }
      const plain = path.split('?')[0]
      const route = [...routes.keys()].find(
        (r) => r === plain || (r.endsWith('/client/') && plain.startsWith(r)),
      )
      if (status < 400) answered.set(route, (answered.get(route) ?? 0) + 1)
      else refused.push([who, path, status, raw])
      return answer
    }
    const api = async (name, body = {}) => (await visit('/api/' + name, body)).data
    async function state() {
      const { data } = await visit('/api/state')
      for (const { space } of data.spaces ?? [])
        if (![A, B].some((s) => s.space === space && self.may.includes(s.name)))
          leaks.push(`${who} got ${space} in the list of opened Spaces`)
      return data
    }
    async function signIn(did, role, target, more) {
      const known = (await state()).identity
      const { url } = await api('login', {
        ...{ service: known ? service : '@' + did.slice('did:web:'.length) },
        ...{ role, target, ...more },
      })
      if (url !== '/') await visit('/oauth/callback?code=one')
      // The page asks for this before anything else, and gets its token there.
      return state()
    }
    return Object.assign(self, { visit, api, state, signIn })
  }
  const bb = (who, may) => {
    const { visit } = Object.assign(visitor(who), { may })
    // Neither of the two has a cookie, an origin or a token of a page.
    return (path, body) => visit(path, body, { origin: '', 'x-csrf-token': '' })
  }
  const together = (it) => [it.word, it.name]
  const inTurn = async (errands) => {
    const all = Array(times).fill(errands).flat()
    for (const errand of shuffled(all)) await errand()
  }

  // bb takes over what somebody chose in the console, up to the sign-in.
  async function handOver(me, who, name, choose) {
    const proof = host + ':' + hex()
    const challenge = createHash('sha256').update(proof).digest('hex')
    const ask = bb('the bb of ' + who, [name])
    await choose(challenge)
    const { data } = await ask('/pair/collect', { proof })
    const state = hex()
    const requestUri = 'urn:ietf:params:oauth:request_uri:one'
    await ask('/pair/register', { secret: data.secret, state, requestUri })
    await me.api('continue', { challenge })
    const query = new URLSearchParams({ state, iss: issuer, code: 'one' })
    const { headers } = await ask('/pair/callback?' + query)
    await ask(headers.location)
    await ask('/pair/poll', { secret: data.secret, state })
  }
  const codeOf = ({ setupLink }) => new URL(setupLink).hash.slice('#bb='.length)
  const reading = (me, who, it) => {
    const other = it === A ? B : A
    // A citation from this Space, or from the other one, where the same keys lead elsewhere.
    const quote = (from) =>
      me.api('quote', { citation: cited.get(from) ?? 'dsc1_' + hex() })
    return [
      () => me.state(),
      () => me.api('access'),
      async () => {
        const { memory } = await me.api('history')
        const [{ passages }] = shuffled(memory?.resources ?? [{ passages: [] }])
        if (passages.length) cited.set(it, passages[0].citation)
      },
      () => quote(it),
      () => quote(other),
      async () => {
        const code = codeOf(await me.state())
        await bb('the bb of ' + who, [it.name])('/pair/claim', { code })
      },
      () =>
        handOver(me, who, it.name, async (challenge) => {
          const code = codeOf(await me.state())
          await me.api('transfer', { code, challenge, host })
        }),
    ]
  }
  async function leave(me) {
    await me.api('logout')
    me.may = []
    await me.state()
  }

  async function owner(it) {
    const who = 'the owner of ' + it.name
    const me = Object.assign(visitor(who), { may: together(it) })
    await me.signIn(it.owner, 'owner', it.space)
    const { space } = it
    const sources = (action, more) => me.api('integrations', { action, space, ...more })
    await inTurn([
      ...reading(me, who, it),
      () => me.api('sources', { action: 'list', space }),
      async () => {
        const choice = { kind: 'github', item: '1', mode: 'reference', message: 'none' }
        const { key } = await sources('preview', choice)
        await sources('confirm', { key })
      },
      () => sources('sync', { connection: 'one' }),
      () => me.api('preview', { member: fay, access: 'reader' }),
      () => me.api('preview', { member: both, access: 'none' }),
    ])
    await leave(me)
  }
  // Two people, or one with two sessions.
  async function reader(did, it, role, invited) {
    const who = did.split(/[:.]/)[2] + ' in ' + it.name
    const me = Object.assign(visitor(who), { may: together(it) })
    const { approval } = await me.signIn(did, role, it.space, {
      ...(invited && { intent: 'invitation' }),
    })
    if (invited) await me.api('accept', { approval })
    await inTurn(reading(me, who, it))
    await leave(me)
  }
  // One session that goes to and fro between the two Spaces.
  async function changing() {
    const who = 'both, to and fro'
    const me = Object.assign(visitor(who), { may: [A.name, B.name] })
    await me.signIn(both, 'directory', 'self')
    for (const it of [...shuffled([A, B]), ...shuffled([A, B])]) {
      // Between two Spaces, the page lists both, but nothing that is in them.
      me.may = [A.name, B.name]
      await me.signIn(both, 'writer', it.space)
      me.may = together(it)
      await inTurn(reading(me, who, it).slice(0, 5))
      me.may = [A.name, B.name]
      await me.api('switch')
      await me.state()
      for (const action of shuffled(['select', 'join']))
        await handOver(me, who, it.name, (challenge) =>
          me.api(action, {
            ...{ space: it.space, role: 'writer', service, host, challenge },
            identifier: both,
          }),
        )
    }
    await leave(me)
  }
  // Knows the address of a Space, and may not read there.
  async function stranger(did, it) {
    const who = did.split(/[:.]/)[2] + ' outside of ' + it.name
    const me = Object.assign(visitor(who), { may: [it.name] })
    await me.signIn(did, 'reader', it.space)
    const errands = [
      () => me.state(),
      () => me.api('history'),
      () => me.api('access'),
      () => me.api('quote', { citation: 'dsc1_' + hex() }),
      () => me.api('invitation', { space: it.space, role: 'reader' }),
      () => me.api('sources', { action: 'list', space: it.space }),
    ]
    // As long as the others are there, so that there is something to get.
    while (!done) {
      await inTurn(errands)
      await pause(100)
    }
    await leave(me)
  }
  // Agrees that what they shared can stay readable. That needs no access to the text.
  async function agreeing(it) {
    const me = Object.assign(visitor('both, agreeing in ' + it.name), { may: [it.name] })
    await me.signIn(both, 'agreement', it.space)
    const { approval } = await me.api('agreement', { action: 'read', space: it.space })
    await me.api('agreement', { action: 'confirm', space: it.space, approval })
    me.may = []
    await me.state()
  }
  async function creating() {
    const me = Object.assign(visitor('the owner of a new Space'), { may: [A.name] })
    const space = spaceOf(mia, 'meadow')
    await me.signIn(mia, 'owner', space)
    await me.api('create', { space })
    await me.state()
    const { approval } = await me.api('preview', { member: fay, access: 'reader' })
    await me.api('confirm', { approval })
    await leave(me)
  }
  // Nobody is signed in here. Each asks about one Space, whose address they know.
  async function outside(it) {
    const ask = bb('a bb that asks about ' + it.name, [it.name])
    const { space } = it
    const { token } = (await ask('/notify/token', { space })).data
    const waits = async () => {
      const { changed } = (await ask('/notify/wait', { tokens: [[token, 0]], hold: 1 }))
        .data
      await ask('/notify/wait', { tokens: [[token, changed[0][1]]], hold: 1 })
    }
    const xrpc = (name, more) =>
      ask('/xrpc/com.atproto.space.' + name, { space, token, ...more })
    const $type = 'com.atproto.space.notifySpaceUpdate#repoWrite'
    const id = Buffer.from(JSON.stringify([space, 'reader'])).toString('base64url')
    await Promise.all([
      waits(),
      inTurn([
        () => xrpc('confirmRegistration', { challenge: 'one' }),
        () => xrpc('notifySpaceUpdate', { update: { $type } }),
        () => ask('/pair/start', { handle: it.name + '.example.org' }),
        () => ask('/pair/client/' + id + '.json'),
        () => ask('/oauth/client/' + id + '.json'),
      ]),
    ])
  }
  async function pages() {
    const me = visitor('somebody without a sign-in')
    const all = [...routes].filter(([, kind]) => kind === 'page').map(([path]) => path)
    await inTurn([...all, '/pair/done', '/pair/failed'].map((path) => () => me.visit(path)))
    await me.state()
  }

  const output = []
  const streams = [process.stdout, process.stderr]
  const real = streams.map((stream) => stream.write)
  for (const [i, stream] of streams.entries())
    stream.write = function (chunk, ...rest) {
      output.push(Buffer.from(chunk).toString('latin1'))
      return real[i].call(stream, chunk, ...rest)
    }
  try {
    const others = Promise.all([
      ...[A, B].flatMap((it) => [owner(it), outside(it), agreeing(it)]),
      reader(both, A, 'writer'),
      reader(both, B, 'writer', true),
      reader(one, A, 'reader'),
      changing(),
      creating(),
      pages(),
    ]).finally(() => (done = true))
    await Promise.all([others, stranger(one, B)])
  } finally {
    for (const [i, stream] of streams.entries()) stream.write = real[i]
  }
  for (const mark of marks)
    if (output.some((text) => text.includes(mark))) leaks.push(mark + ' in the output')

  // The addresses are in the list of opened Spaces, each beside whoever opened it. Nothing
  // that somebody shared is in any file.
  for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue
    const bytes = readFileSync(join(file.parentPath, file.name))
    for (const { word } of [A, B])
      if (bytes.includes(word)) leaks.push(`${word} in the file ${file.name}`)
  }
  const db = new DatabaseSync(join(dir, 'recent.sqlite'), { readOnly: true })
  const opened = db.prepare('SELECT DISTINCT principal, space FROM recent').all()
  db.close()
  const kept = opened.map(({ principal, space }) => principal + ' ' + space).sort()
  return { leaks, refused, answered, seen, kept }
}

const seed = Number(process.env.SEED ?? randomInt(2 ** 31))
test(
  'nobody gets anything of a Space that they may not read',
  { timeout: 300000 },
  async (t) => {
    t.diagnostic('SEED=' + seed)
    const { leaks, refused, answered, seen, kept } = await everybodyAsks(t, seed)
    assert.deepEqual(leaks, [])
    // Whoever may read something got it, so the marks can be found.
    const got = [...seen.keys()]
    for (const { word, name } of [A, B])
      for (const who of [`the owner of ${name}`, `both in ${name}`, 'both, to and fro'])
        assert(got.includes(`${who} ${word}`), `${who} ${word}`)
    assert(got.includes('one in marigold quokkapost'))
    // Only the stranger is refused.
    const others = refused.filter(([who]) => who !== 'one outside of juniper')
    assert.deepEqual(others, [])
    const never = ['history', 'access', 'quote', 'sources'].map((name) => '/api/' + name)
    for (const path of never)
      assert(
        refused.some(([who, asked]) => who.startsWith('one outside') && asked === path),
      )
    assert.deepEqual(
      kept,
      [
        ...[mia, both, one].map((did) => did + ' ' + A.space),
        ...[jon, both].map((did) => did + ' ' + B.space),
        mia + ' ' + spaceOf(mia, 'meadow'),
      ].sort(),
    )
    const missing = [...routes.keys()].filter((r) => !answered.has(r) && !notAsked.has(r))
    assert.deepEqual(missing, [], 'Ask these routes, or name each with a reason')
    for (const route of notAsked.keys()) assert(routes.has(route), route)
  },
)

// Whoever keeps the text of Spaces must not mix up two with the same name. Here somebody did.
test('a mix-up of two Spaces is noticed', { timeout: 300000 }, async (t) => {
  const texts = new Map()
  const mixed = ({ open, ...config }) => ({
    ...config,
    async open(options) {
      const account = await open(options)
      return {
        ...account,
        open(space) {
          const project = account.open(space)
          const name = space.split('/').at(-1)
          const wrong = (row) => {
            const key = [name, row.repo, row.collection, row.rkey].join('/')
            if (!texts.has(key)) texts.set(key, row.value)
            const { title, text } = texts.get(key)
            return { ...row, value: { ...row.value, ...(text ? { text } : { title }) } }
          }
          return {
            ...project,
            async snapshotWithCollections(...args) {
              const read = await project.snapshotWithCollections(...args)
              const { snapshot } = read.result
              const records = snapshot.records.map(wrong)
              return {
                ...read,
                result: { ...read.result, snapshot: { ...snapshot, records } },
              }
            },
          }
        },
      }
    },
  })
  const { leaks } = await everybodyAsks(t, seed, { times: 1, fault: mixed })
  assert(leaks.some((leak) => leak.includes('/api/history')))
})
