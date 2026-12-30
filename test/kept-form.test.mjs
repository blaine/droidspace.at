// The form of a Space that commands search, kept in memory while nothing changed.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { SpaceClient } from '@atproto/lex-space'
import { frozen, snapshotCache } from '../src/cache.mjs'
import { bindProject } from '../src/client.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { parseDocument } from '../src/lenses.mjs'
import { memoryAndState } from '../src/memory.mjs'
import { collectionsForType, namespace } from '../src/namespace.mjs'
import { version, withApp } from './app-space.mjs'
import { collection, everything, limitedSpace, mapping } from './limited.mjs'
import { pretendServer } from './pretend-server.mjs'

const [, messages] = collectionsForType(namespace)
const all = ['create', 'update', 'delete']
const said = (value) => JSON.stringify(value)
const audience = 'atproto-space-audience'

test(
  'a kept form saves work and never changes an answer',
  { timeout: 960000 },
  async (t) => {
    await withApp(async ({ lab, as, capture, install }) => {
      const { space, admin, settle, people } = lab
      const { bob, carol } = people
      const writer = await as(bob, 'writer')
      const share = (key, prompt, reply) =>
        writer.approve(['share', 'garden', key], { title: 'Marigold order', prompt, reply })
      await share('one', 'Who pays for the marigolds?', 'The nursery was never paid.')
      const issue = await capture(
        version(1, {
          reviews: [{ id: 'r', text: 'A marigold is a weed.', authorId: 'U_cy' }],
        }),
      )

      const { account } = await as(carol, 'reader')
      const cache = snapshotCache()
      const project = account.open(space, cache)
      const archives = t.mock.method(SpaceClient.prototype, 'getRepo')
      const form = async (from = project, lenses = []) =>
        (await memoryAndState(from, space, lenses)).view.resources
      // The answer with what is kept, after it was compared with one that keeps nothing. The
      // same goes for an error.
      const ask = async (...args) => {
        const [kept, fresh] = await Promise.allSettled(
          [project, account.open(space)].map((from) =>
            memoryCommand(from, space, args, []),
          ),
        )
        assert.equal(kept.status, fresh.status, args.join(' '))
        assert.equal(kept.reason?.message, fresh.reason?.message, args.join(' '))
        assert.deepEqual(kept.value, fresh.value, args.join(' '))
        return kept.value
      }
      const everyCommand = async () => {
        const found = await ask('search', 'marigold')
        await ask('search', 'marigold', 'weed')
        await ask('memory', '--kind', 'issue')
        const { items } = await ask('memory', '--all')
        for (const { id } of items) await ask('memory', id)
        for (const hit of found.matches) {
          await ask('quote', hit.citation)
          await ask('conversation', hit.id)
        }
        return found
      }

      // Two in a row: the same records and passages, not others like them.
      const first = await form()
      const before = archives.mock.callCount()
      assert.equal(await form(), first)
      assert.equal(archives.mock.callCount(), before)
      // bb's lookups go through this narrower way.
      const lookup = bindProject(account, space, cache).lookup.open(space)
      assert.equal(await form(lookup), first)
      // Somebody with mappings of their own sees other things.
      const { lenses } = parseDocument(said(mapping({ kind: 'ticket' })))
      const own = await form(project, lenses)
      assert(
        own.some((r) => r.kind === 'ticket') && !first.some((r) => r.kind === 'ticket'),
      )
      assert.match(said(await everyCommand()), /never paid.*weed|weed.*never paid/)

      // Every change is in the very next answer.
      const words = await lab.app(messages, all, bob)
      const { value } = (await words.getRecord(messages, 'one:r')).body
      await words.putRecord(
        { ...value, text: 'The marigold bill was paid twice.' },
        'one:r',
      )
      await settle()
      const edited = said(await everyCommand())
      assert.match(edited, /paid twice/)
      assert.doesNotMatch(edited, /never paid/)

      await words.deleteRecord(messages, 'one:r')
      await settle()
      assert.doesNotMatch(said(await everyCommand()), /paid twice/)

      // The owner lets the app show only its link.
      await install('reference')
      const chosen = said(await everyCommand())
      assert.doesNotMatch(chosen, /weed/)
      assert.equal((await ask('memory', '--all')).items.length > 0, true)

      // Somebody new changes the audience that the owner approved for the app.
      await admin.grant(bob.did, 'reader')
      await settle()
      const without = await everyCommand()
      assert(without.formerWriters)
      assert.doesNotMatch(said(without), /marigolds\?/)
      assert(!(await form()).some((r) => r.ref.cid === issue.cid))

      // Whoever may not read any more gets nothing, and nothing of it stays.
      await form()
      await admin.remove(carol.did)
      await settle()
      for (const args of [['search', 'marigold'], ['memory']])
        await assert.rejects(memoryCommand(project, space, args, []), {
          error: 'SpaceNotFound',
        })
      assert.equal(cache.size, 0)
      assert.equal(cache.forms, 0)
    })
  },
)

// See suggest.mjs. If what makes the proof outlived its read, it would still be there after somebody
// was removed.
test(
  'each search makes its own proof for a service, and the kept form holds none',
  { timeout: 240000 },
  async (t) => {
    await withApp(async ({ lab, as, capture }) => {
      const { space, settle, people } = lab
      await capture(version(1))
      await settle()
      const { account } = await as(people.carol, 'reader')
      const cache = snapshotCache()
      const project = account.open(space, cache)
      const archives = t.mock.method(SpaceClient.prototype, 'getRepo')
      const service = 'did:web:search.example.org'
      const proofs = []
      const makers = []
      const ask = async ({ present }) => {
        proofs.push(await present(service))
        makers.push(new WeakRef(present))
      }
      const search = () => memoryCommand(project, space, ['search', 'marigold'], [], ask)
      const { matches } = await search()
      assert(matches.length > 0)
      const before = archives.mock.callCount()
      assert.deepEqual((await search()).matches, matches)
      // The second one came from the kept form, and has a new proof all the same.
      assert.equal(archives.mock.callCount(), before)
      assert.equal(cache.forms, 1)
      const [first, second] = proofs
      assert.equal(second[audience], service)
      assert.notEqual(second.authorization, first.authorization)
      // Nothing holds what made them, while the form is still there.
      setFlagsFromString('--expose-gc')
      const collect = runInNewContext('gc')
      const held = () => makers.filter((maker) => maker.deref()).length
      for (let i = 0; i < 50 && held(); i++) {
        await new Promise((resolve) => setTimeout(resolve, 20))
        collect()
      }
      assert.equal(held(), 0)
      assert.equal(cache.forms, 1)
      assert.deepEqual((await search()).matches, matches)
      assert.equal(archives.mock.callCount(), before)
      // bb's lookups get none, with or without a kept form.
      const lookup = bindProject(account, space, cache).lookup.open(space)
      for (const from of [lookup, lookup, bindProject(account, space).lookup.open(space)])
        assert(!('present' in (await from.snapshotWithCollections([]))))
      const asked = []
      await memoryCommand(lookup, space, ['search', 'marigold'], [], async (question) => {
        asked.push(question.present)
      })
      assert.deepEqual(asked, [undefined])
    })
  },
)

test('a record with bytes or links in it can be kept', () => {
  const value = { list: [{ bytes: new Uint8Array(3) }], deep: null }
  assert.equal(frozen(value), value)
  assert.throws(() => (value.list[0].more = 1), TypeError)
  assert.throws(() => value.list.push(1), TypeError)
  // However deep somebody nests it.
  let deep = {}
  for (let i = 0; i < 100000; i++) deep = { deep }
  frozen(deep)
})

const [ada, bo] = ['did:web:ada.example', 'did:web:bo.example']
const lab = 'at:space/' + ada + '/' + namespace + '/lab'
test('what depends on the time is not kept', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-02T00:00:00Z') })
  const w = limitedSpace(lab, ada, [bo])
  await w.install(await w.offer(await w.lens(bo, mapping()), [everything]), everything.id)
  await w.report(bo, { failed: 0, standing: { until: '2026-01-03T00:00:00.000Z' } })
  let made
  const project = {
    ...w.project,
    async snapshotWithCollections(schemas, discover, { making } = {}) {
      assert.equal(typeof making, 'string')
      const read = await w.project.snapshotWithCollections(schemas, discover)
      return { ...read, made, keep: (form) => (made = form) }
    },
  }
  const state = async () => {
    const { view } = await memoryAndState(project, lab, [])
    return view.apps.find((app) => app.collection === collection).report.standing.state
  }
  assert.equal(await state(), 'current')
  assert(made)
  t.mock.timers.setTime(Date.parse('2026-01-04T00:00:00Z'))
  assert.equal(await state(), 'overdue')
})

test('a kept form is only shown after a look at the members of this read', async () => {
  const server = await pretendServer()
  for (const did of [ada, bo]) await server.person(did)
  await server.create(lab)
  await server.admit(lab, [{ did: bo }])
  const createdAt = '2026-01-01T00:00:00.000Z'
  const [threads] = collectionsForType(namespace)
  await server.write(lab, ada, [[threads, 'one', { title: 'Marigold order', createdAt }]])

  const project = server.account(bo).open(lab, snapshotCache())
  const seen = []
  const read = (check = (members) => void seen.push(members)) => {
    server.asked.length = 0
    return memoryAndState(project, lab, [], check)
  }
  const first = await read()
  assert.equal(first.view.resources[0].title, 'Marigold order')
  assert(server.asked.some((a) => a.method === 'getRepo'))

  const second = await read()
  // It is the form of the first read, and no archive came for it.
  assert.equal(second.view.resources, first.view.resources)
  assert(!server.asked.some((a) => a.method === 'getRepo'))
  assert.equal(seen.length, 2)
  assert.notEqual(seen[1], seen[0])
  assert.deepEqual(seen[1], [
    { did: ada, read: true, write: true },
    { did: bo, read: true, write: false },
  ])
  // Whoever is refused gets nothing of what is kept.
  const refused = Error('Audience changed')
  const refuse = async () => Promise.reject(refused)
  await assert.rejects(read(refuse), (error) => error === refused)
  assert(!server.asked.some((a) => a.method === 'getRepo'))
})

test('kept forms have a limit and end without use', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const saved = []
  const vault = {
    ...{ save: (...args) => saved.push(args), forget() {}, retain() {} },
    ...{ size: () => 0, load() {} },
  }
  const cache = snapshotCache({ ttl: 1000, idle: 400, maxForms: 10, vault })
  const entry = (n) => ({
    repos: new Map([['did:web:a', { bytes: 1, n }]]),
    projection: {},
  })
  const [a, b] = [entry(1), entry(2)]
  const read = (key, entry) => cache.set(key, entry, new Set(), cache.generation())
  read('a', a)
  read('b', b)
  const keep = (key, { projection }, form, bytes) =>
    cache.keep(key, projection, { name: 'n', form, bytes })
  keep('a', a, 'form a', 6)
  assert.equal(cache.made('a', 'n'), 'form a')
  assert.equal(cache.made('a', 'another state'), undefined)
  assert.equal(cache.made('b', 'n'), undefined)
  // One Space may use all of it, and the one that was used last stays.
  keep('b', b, 'form b', 6)
  assert.deepEqual([cache.made('a', 'n'), cache.made('b', 'n')], [undefined, 'form b'])
  keep('a', a, 'too large', 11)
  assert.deepEqual([cache.made('a', 'n'), cache.made('b', 'n')], [undefined, 'form b'])
  // Reads that search nothing, such as bb's check every minute, don't count as use.
  t.mock.timers.tick(300)
  assert.equal(cache.made('b', 'n'), 'form b')
  t.mock.timers.tick(300)
  read('b', b)
  assert.equal(cache.forms, 1)
  t.mock.timers.tick(101)
  assert.deepEqual([cache.forms, cache.size], [0, 2])
  // It belongs to one read, and ends with that.
  keep('b', b, 'form b', 6)
  const next = entry(3)
  read('b', next)
  assert.equal(cache.made('b', 'n'), undefined)
  // Whoever was still at work with an earlier read can't bring it back.
  keep('b', b, 'late', 6)
  assert.equal(cache.made('b', 'n'), undefined)
  for (const end of [
    () => cache.forget('b'),
    () => cache.clear(),
    () => cache.retain([]),
  ]) {
    read('b', next)
    keep('b', next, 'form b', 6)
    assert.equal(cache.forms, 1)
    end()
    keep('b', next, 'late', 6)
    assert.equal(cache.forms, 0)
  }
  // On disk there is only what was there before, the verified copies.
  assert(saved.every(([, repos]) => repos instanceof Map))
  assert.doesNotMatch(said(saved.map(([, repos]) => [...repos])), /form/)
})
