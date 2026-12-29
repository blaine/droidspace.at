import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { githubOffer, runWorker } from '../examples/github/worker.mjs'
import { appCommand } from '../src/app-command.mjs'
import { HiddenReturns } from '../src/coming-back.mjs'
import { UsageError } from '../src/refusal.mjs'
import { minding, showAgain } from '../src/show-again.mjs'
import { githubSync, localGithub, inventory, watching } from '../src/github-sync.mjs'
import { github, lens } from '../src/github.mjs'
import { catalogCommand } from '../src/catalog-command.mjs'
import { connectorState } from '../src/profile.mjs'
import { memory, queryMemory, resolveCitation } from '../src/memory.mjs'
import { withProject } from './trail-network.mjs'

const name = 'orchard/maps'
const updatedAt = '2026-05-01T12:00:00Z'
const author = { id: 'U_1', login: 'plum' }
const page = (nodes, totalCount = nodes.length, endCursor = null) => ({
  nodes,
  totalCount,
  pageInfo: { hasNextPage: !!endCursor, endCursor },
})
function issue(number) {
  return {
    __typename: 'Issue',
    number,
    id: 'I_' + number,
    url: 'https://github.com/' + name + '/issues/' + number,
    updatedAt,
    title: 'Ferry report ' + number,
    body: 'Winter timetable',
    author,
    state: 'OPEN',
    comments: page([]),
  }
}
function source() {
  const threads = [issue(1)]
  const viewer = { ...author }
  const repository = { id: 'R_1', nameWithOwner: name, visibility: 'PRIVATE' }
  const calls = []
  function read(query, { number, cursor }) {
    const repo = { ...repository }
    if (number) {
      calls.push(number)
      repo.thread = threads.find((t) => t.number === number)
    } else {
      const field = query.match(/(issues|pullRequests|discussions)\(first:/)[1]
      const all = field === 'issues' ? threads : []
      const i = Number(cursor)
      repo[field] = page(
        all.slice(i, i + 2).map(({ id, number, updatedAt, comments }) => ({
          id,
          number,
          updatedAt,
          comments: { totalCount: comments.totalCount },
        })),
        all.length,
        all.length > i + 2 ? String(i + 2) : null,
      )
    }
    return { data: { repository: repo, viewer } }
  }
  return { threads, repository, viewer, calls, read }
}
test('inventory pages through ties without reading bodies, and rejects gaps, duplicates and identity changes', async () => {
  const s = source()
  s.threads.push(issue(2), issue(3))
  const { items, source: pin } = await inventory(s.read, name)
  assert.equal(items.size, 3)
  assert.deepEqual(s.calls, [])
  assert(!JSON.stringify([...items.values()]).includes('Winter'))
  for (const mutate of [
    (r) => (r.data.viewer = { id: 'changed', login: 'plum' }),
    (r) => (r.data.repository.issues.nodes[0].id = 'I_1'),
    (r) => r.data.repository.issues.totalCount++,
    (r) => (r.errors = [{}]),
  ]) {
    await assert.rejects(
      inventory(
        (q, v) => {
          const r = s.read(q, v)
          if (v.cursor) mutate(r)
          return r
        },
        name,
        pin,
      ),
    )
  }
})
async function disk(t) {
  const dir = await mkdtemp(join(tmpdir(), 'github-sync-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'state')
  return { file, store: connectorState(file) }
}
// `passes` are what each one gives or throws. It says what the watch printed and how often it
// waited until it ended.
async function watched(...passes) {
  const [said, end] = [[], Error('No more passes')]
  let waits = 0
  const ended = await watching(
    async () => {
      if (!passes.length) throw end
      const next = passes.shift()
      if (next instanceof Error) throw next
      return next
    },
    {
      wait: async () => void waits++,
      report: (result) => said.push(result),
      refuse: (error) => said.push(error.message),
    },
  ).catch((error) => error)
  return { said, waits, ended: ended === end ? undefined : ended }
}
test('a watch waits for what only the person can do, and says it once', async () => {
  const hidden = () => new HiddenReturns({ state: 'hidden', id: 'a' })
  const agree = () => Object.assign(new UsageError('Agree first.'), { needs: 'agreement' })
  const [{ message }, first, second] = [hidden(), { pending: 1 }, { pending: 0 }]
  assert.deepEqual(await watched(hidden(), hidden(), hidden(), first, second), {
    ...{ said: [message, first, second], waits: 5, ended: undefined },
  })
  // Another reason is said, and so is the same one after it went on in between.
  assert.deepEqual(
    (await watched(hidden(), agree(), agree(), first, agree(), hidden())).said,
    [message, 'Agree first.', first, 'Agree first.', message],
  )
  // Everything else ends it, also while it waits.
  for (const error of [new UsageError('Source changed.'), Error('Connection lost')]) {
    assert.deepEqual(await watched(error, first), { said: [], waits: 0, ended: error })
    assert.deepEqual(await watched(first, hidden(), hidden(), error, first), {
      ...{ said: [first, message], waits: 3, ended: error },
    })
  }
})

test('offline disconnect works even after corruption and logout', async (t) => {
  const { store } = await disk(t)
  store.save({ checkpoint: [] })
  await assert.rejects(localGithub(['status'], store), /Invalid/)
  assert.equal((await localGithub(['disconnect'], store)).connected, false)
  assert.equal((await localGithub(['status'], store)).connected, false)
})
test(
  'three PDSes: baseline, reviewed automation, recovery after restart and loss of consent',
  { timeout: 150000 },
  async (t) => {
    const { file, store } = await disk(t)
    await withProject(async (lab) => {
      const { space, bob, catalogAccount, settle } = lab
      async function profile(role) {
        const account = await catalogAccount(role)
        return [account, { role, identifier: account.did, space, profileId: 'one' }]
      }
      const publisher = await profile('publisher'),
        curator = await profile('curator')
      async function write([account, session], args, json) {
        const op = (args) => catalogCommand(account, session, args, () => json)
        const preview = await op(args)
        const receipt = await op([...args, '--approve', preview.approval])
        await settle()
        return receipt.ref
      }
      const release = await write(
        publisher,
        ['publish'],
        JSON.stringify(await github(['lens'])),
      )
      const enable = ['enable', bob, release.rkey]
      await write(curator, enable)
      const [account, session] = await profile('source:' + lens.collection)
      const s = source()
      const run = (args, overrides = {}) =>
        githubSync(args, account, session, {
          store: connectorState(file),
          read: s.read,
          ...overrides,
        })
      const link = ['connect', name]
      const preview = await run(link)
      assert(preview.automaticSharing && preview.preview)
      assert.equal(preview.source.visibility, 'PRIVATE')
      assert.equal(preview.policy.writer, bob)
      assert.equal(store.load(), null)
      await assert.rejects(
        run([...link, '--include-existing', '--approve', preview.approval]),
        /changed/,
      )
      const connected = await run([...link, '--approve', preview.approval])
      assert.equal(connected.tracked, 1)
      assert.equal((await stat(file)).mode & 0o777, 0o600)
      const watch = {}
      assert.equal((await run(['sync'], { watch })).pending, 0)
      s.threads.push(issue(2))
      assert.deepEqual((await run(['sync', '--dry-run'])).next, [s.threads[1].url])
      assert.deepEqual(s.calls, [])
      const first = await run(['sync'])
      assert(first.receipts[0].created)
      await settle()
      assert.equal((await run(['sync'])).pending, 0)
      assert.deepEqual(s.calls, [2])
      const history = () => memory(lab.open(), space)
      const hit = queryMemory(await history(), 'Winter timetable').matches[0]
      assert.equal(hit.ref.repo, bob)
      assert(!/Winter|Ferry report/.test(await readFile(file, 'utf8')))
      const item = s.threads[1]
      item.body = 'Spring service'
      item.updatedAt = '2026-05-02T00:00:00Z'
      // Simulate loss of the local acknowledgement after a successful write.
      await assert.rejects(
        run(['sync'], {
          store: {
            ...store,
            save: () => {
              throw Error('interrupted')
            },
          },
        }),
        /interrupted/,
      )
      await settle()
      assert.equal((await run(['sync'])).receipts[0].created, false)
      const after = await history()
      assert.equal(after.resources.length, 2)
      assert.equal(resolveCitation(after, hit.citation).passage.text, 'Winter timetable')
      // A comment count change can be visible even with a tied timestamp.
      item.comments = page([
        { id: 'C_1', body: 'New boarding gate', author, updatedAt, isMinimized: false },
      ])
      assert((await run(['sync'])).receipts[0].created)
      await settle()
      item.comments.nodes[0].body = 'Unsignalled edit'
      assert.equal((await run(['sync'])).pending, 0)
      const refresh = await run(['sync', '--refresh'])
      assert.equal(refresh.receipts.length, 1)
      assert.equal(refresh.receipts[0].url, item.url)
      await settle()
      assert.equal(queryMemory(await history(), 'Unsignalled edit').total, 1)
      for (const [object, key, value] of [
        [session, 'profileId', 'two'],
        [s.repository, 'id', 'R_other'],
        [s.viewer, 'id', 'other'],
        [s.repository, 'visibility', 'PUBLIC'],
      ]) {
        const old = object[key]
        object[key] = value
        await assert.rejects(run(['sync']), /changed/)
        object[key] = old
      }
      await lab.admin.grant(lab.carol, 'writer')
      await settle()
      await assert.rejects(run(['sync']), /changed/)
      await lab.admin.grant(lab.carol, 'reader')
      await settle()
      await write(curator, ['disable', lens.collection])
      await assert.rejects(run(['sync']), /Enable/)
      await write(curator, enable)
      await assert.rejects(run(['sync']), /changed/)
      await localGithub(['disconnect'], store)
      const all = [...link, '--include-existing']
      await run([...all, '--approve', (await run(all)).approval])
      await assert.rejects(run(['sync'], { watch }), /replaced/)
      assert.equal((await run(['sync', '--dry-run'])).pending, 2)
      await assert.rejects(
        run(['sync'], {
          read: async (q, v) => {
            if (v.number) await localGithub(['disconnect'], store)
            return s.read(q, v)
          },
        }),
        /removed/,
      )
      assert.equal(store.load(), null)
      assert.equal(queryMemory(await history(), 'Ferry report 1').total, 0)
      // A batch of unsupported records cannot starve a later valid thread.
      s.threads.splice(
        0,
        s.threads.length,
        ...Array.from({ length: 21 }, (_, i) => issue(i + 10)),
      )
      for (const bad of s.threads.slice(0, 20)) bad.author = null
      await run([...all, '--approve', (await run(all)).approval])
      const blocked = await run(['sync'])
      assert.equal(blocked.remaining, 1)
      assert.equal(blocked.failed.length, 20)
      assert.equal(blocked.receipts.length, 0)
      const next = await run(['sync'])
      assert.equal(next.receipts[0].url, s.threads.at(-1).url)
      assert.equal(next.failed.length, 19)
      await settle()
      s.threads[0].author = author
      assert.equal((await run(['sync'])).receipts[0].url, s.threads[0].url)
      await settle()
      // One with a key waits until somebody takes it out. The others go on.
      const key = 'gh' + 'p_' + 'aB3dE5gH7jK9mN1pQ2sT4vW6yZ8bC0fL1234'
      for (const bad of s.threads) bad.author = author
      s.threads.splice(0, s.threads.length, issue(40), issue(41))
      s.threads[0].body = 'It fails with ' + key
      const kept = await run(['sync'])
      assert.deepEqual(
        [kept.failed.map((f) => f.url), kept.receipts.map((r) => r.url)],
        [[s.threads[0].url], [s.threads[1].url]],
      )
      assert.match(kept.failed[0].reason, /known format/)
      assert(!JSON.stringify(kept).includes(key))
      await settle()
      s.threads[0].body = 'It fails with [GitHub token]'
      s.threads[0].updatedAt = '2026-05-03T00:00:00Z'
      assert.equal((await run(['sync'])).receipts[0].url, s.threads[0].url)
      await settle()
      // Source identity must stay pinned on the full read too.
      s.threads.unshift(issue(9))
      await assert.rejects(
        run(['sync'], {
          read: (q, v) => {
            const result = s.read(q, v)
            if (v.number) result.data.viewer = { ...author, id: 'different' }
            return result
          },
        }),
        /changed/,
      )
      assert.equal(queryMemory(await history(), 'Ferry report 9').total, 0)

      // Bob was removed while this ran, everything by Bob is hidden, and Bob may write again.
      // The next write would show all of it, so nothing goes out before Bob confirms that.
      s.threads.splice(0, s.threads.length, issue(50))
      const mine = { ...session, profile: 'github' }
      const stateDir = join(dirname(file), 'github-state')
      const minded = (work) => {
        const mind = minding(account, mine, { stateDir })
        return mind.run(() => work(mind.account))
      }
      const again = (args) =>
        minded((account) =>
          githubSync(args, account, session, { store: connectorState(file), read: s.read }),
        )
      await lab.admin.remove(bob)
      await settle()
      await lab.admin.grant(bob, 'writer')
      await settle()
      const before = await readFile(file, 'utf8')
      // As often as somebody starts it.
      for (const args of [['sync'], ['sync', '--refresh'], ['sync', '--dry-run'], ['sync']])
        await assert.rejects(again(args), (error) => {
          assert(error instanceof HiddenReturns, String(error))
          assert.match(error.message, /To go on: droidspace --profile github show-again$/)
          return true
        })
      await settle()
      assert.equal((await history()).resources.length, 0)
      assert.equal(await readFile(file, 'utf8'), before)
      const confirm = (...args) =>
        minded((account) => showAgain(args, account, mine, { stateDir }))
      // A watch stays, says it once, and goes on by itself after that.
      const [said, reports, end] = [[], [], Error('Enough')]
      let waits = 0
      const staying = watching(() => again(['sync']), {
        report: (result) => reports.push(result),
        refuse: (error) => said.push(error.needs),
        async wait() {
          await settle()
          if (++waits === 2) {
            assert.equal(await readFile(file, 'utf8'), before)
            await confirm('--approve', (await confirm()).approval)
            await settle()
            assert.equal((await history()).resources.length, 0)
          }
          if (waits === 4) throw end
        },
      })
      await assert.rejects(staying, end)
      assert.deepEqual(said, ['returning'])
      assert.deepEqual(
        reports.map((r) => r.receipts.map((r) => r.url)),
        [[s.threads[0].url], []],
      )
      assert.equal(queryMemory(await history(), 'Ferry report 50').total, 1)
      assert.equal(queryMemory(await history(), 'Winter timetable').total > 1, true)
      assert.equal((await run(['sync'])).pending, 0)
    })
  },
)

test(
  'standalone GitHub operator approves a specific installation and stops before the next upstream read on disconnect',
  { timeout: 150000 },
  async (t) => {
    const { store } = await disk(t)
    await withProject(async (lab) => {
      const { space, bob, catalogAccount, settle } = lab
      async function profile(role, owner = false) {
        const account = await catalogAccount(role, owner)
        const session = { role, identifier: account.did, space, profileId: 'local' }
        const action = (args, json) =>
          (args[0] === 'publish' ? catalogCommand : appCommand)(
            account,
            session,
            args,
            () => JSON.stringify(json),
          )
        const write = async (args, json) => {
          const { approval } = await action(args, json)
          const result = await action([...args, '--approve', approval], json)
          await settle()
          return result.ref
        }
        return { account, session, action, write }
      }
      const provider = await profile('provider'),
        manager = await profile('manager', true)
      const worker = await profile('worker:' + lens.collection)
      const s = source()
      let reads = 0
      const run = (args) =>
        runWorker(args, worker.account, worker.session, {
          store,
          read: (...args) => {
            reads++
            return s.read(...args)
          },
        })
      await provider.write(['publish'], await github(['lens']))
      const release = await provider.write(['offer', lens.digest], githubOffer(name))
      const first = await manager.write(['install', bob, release.rkey, 'all'])
      await assert.rejects(run(['connect', 'other/repo', first.cid]), /installed/)
      assert.equal(reads, 0)
      const connect = ['connect', name, first.cid]
      const review = await run(connect)
      assert.equal(review.includeExisting, true)
      assert.equal(review.policy.installation.installationCid, first.cid)
      await run([...connect, '--approve', review.approval])
      const sync = await run(['sync'])
      assert.equal(sync.receipts.length, 1)
      assert(sync.report)
      await settle()
      const list = await manager.action(['list'])
      assert.equal(list.installations[0].report.processed, 1)
      assert.equal((await run(['sync'])).report, undefined)
      const evidence = queryMemory(await memory(lab.open(), space), 'winter timetable')
      assert.equal(evidence.matches.length, 1)
      const previous = reads
      await manager.write(['disconnect', lens.collection])
      await assert.rejects(run(['sync']), /disconnected/)
      assert.equal(reads, previous)
      assert(resolveCitation(await memory(lab.open(), space), evidence.matches[0].citation))
    })
  },
)
