// A server allows only so many requests from one address, for every program there. So a
// command reads the Space once, also if it writes, and still checks access before it does.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { dispatch, exitCode } from '../src/dispatch.mjs'
import { appReport } from '../src/namespace.mjs'
import { reportSchema, reportKey } from '../src/apps.mjs'
import { collection, everything, issue, mapping } from './limited.mjs'
import { withProject } from './trail-network.mjs'

const real = globalThis.fetch
let log = []
// Which of these requests, if any, a proxy in front of the server refuses.
let refused
globalThis.fetch = (input, init) => {
  const url = new URL(input.url ?? input)
  if (/\/space\.|\.space\./.test(url.pathname)) {
    log.push(url.pathname.split('.').at(-1) + (url.searchParams.has('cursor') ? '+' : ''))
    if (log.length === refused)
      return Promise.resolve(
        new Response('Too many requests', {
          status: 429,
          headers: { 'retry-after': '200' },
        }),
      )
  }
  return real(input, init)
}
const count = (name) => log.filter((n) => n === name).length
// What one call asks of the servers: full reads of the Space, and access checks.
async function cost(run) {
  log = []
  const value = await run()
  const [reads, checks] = [count('listWriters'), count('authorizeSpaceSync')]
  return { value, reads, checks, requests: log.length }
}

test('a command that writes reads the Space once', { timeout: 180000 }, async () => {
  await withProject(async (lab) => {
    const { space, people, settle } = lab
    const as = async (person, role) => {
      const account = await lab.signIn(person, role)
      const session = { role, space, identifier: account.did, profile: 'test' }
      const run = (args, input) =>
        dispatch(args, account, session, {
          input: async () => (typeof input === 'string' ? input : JSON.stringify(input)),
          lenses: async () => [],
        })
      // The review, then what the approved command costs.
      const approve = async (args, input) => {
        const { approval } = await run(args, input)
        const spent = await cost(() => run([...args, '--approve', approval], input))
        await settle()
        assert.equal(spent.reads, 1, args.join(' '))
        assert(spent.checks <= 3, args.join(' ') + ': ' + spent.checks)
        return spent.value
      }
      return { account, run, approve }
    }
    const { alice, bob } = people
    const provider = await as(bob, 'provider')
    const worker = await as(bob, 'worker:' + collection)
    const writer = await as(bob, 'writer')
    const manager = await as(alice, 'manager')

    const { ref: lens } = await provider.approve(['catalog', 'publish'], mapping())
    const names = { app: 'org.example.tracker.app', name: 'Tracker', summary: 'Issues.' }
    const offer = { ...names, version: 1, choices: [everything] }
    const { ref } = await provider.approve(['apps', 'offer', lens.rkey], offer)
    const install = ['apps', 'install', bob.did, ref.rkey, everything.id]
    const { approval } = await manager.run(install)
    const { ref: installed } = await manager.run([...install, '--approve', approval])
    await settle()
    const shared = await worker.approve(['apps', 'capture', installed.cid], issue())
    assert.equal(shared.created, true)
    // The same once more finds it, and writes nothing.
    assert.equal(
      (await worker.approve(['apps', 'capture', installed.cid], issue())).created,
      false,
    )
    const run = { at: new Date().toISOString(), processed: 1, failed: 0, remaining: 0 }
    await worker.approve(['apps', 'report', installed.cid], run)

    // Every citation of a handoff comes from the same read.
    const found = []
    for (const words of ['stops shortly', 'breaker trips', 'turbine night'])
      found.push((await writer.run(['evidence', words])).matches[0].citation)
    const args = ['handoff', '--new', 'Night stops']
    const costs = []
    for (const citations of [found.slice(0, 1), found])
      costs.push(await cost(() => writer.run(args, 'Result: ' + citations.join(' '))))
    assert.equal(costs[1].value.evidence.length, 3)
    assert(costs[1].value.evidence.every((e) => e.status === 'verified'))
    assert.deepEqual(costs[1].reads, costs[0].reads)
    const text = 'Result: ' + found.join(' ')
    const { approval: yes } = costs[1].value
    const { id } = await writer.run([...args, '--approve', yes], text)
    await settle()
    const checked = await cost(() => writer.run(['handoff', 'check', id]))
    assert.equal(checked.value.evidence.length, 3)
    assert(checked.reads <= 2, String(checked.reads))
    // A decision with the same evidence costs what a handoff does, and one read has
    // everything that leads from it to the issue and back.
    const plan = ['decision', '--new', 'Night plans']
    const { value, reads, checks } = await cost(() => writer.run(plan, text))
    assert.deepEqual([reads, checks], [costs[1].reads, costs[1].checks])
    // Looking for what the text only names takes no other read.
    const naming = await cost(() => writer.run(plan, text + ' See ISSUE-9.'))
    assert.deepEqual([naming.reads, naming.checks], [reads, checks])
    const { id: decided } = await writer.run([...plan, '--approve', value.approval], text)
    await settle()
    for (const [op, id, answer] of [
      ['related', decided, 'linked'],
      ['related', value.evidence[0].id, 'citedBy'],
      ['memory', value.evidence[0].id, 'citedBy'],
    ]) {
      const spent = await cost(() => writer.run([op, id]))
      assert.equal(spent.value[answer].total, answer === 'linked' ? 1 : 2)
      assert.equal(spent.reads, 1, op)
    }
    // Opening 20 records asks the servers for no more than opening one does.
    const { items: rows } = await writer.run(['memory'])
    const ids = rows.map((r) => r.id)
    const absent = Array.from({ length: 20 - ids.length }, (_, n) =>
      String(n).padStart(64, '0'),
    )
    const one = await cost(() => writer.run(['memory', ids[0]]))
    const many = await cost(() => writer.run(['memory', ...ids, ...absent]))
    assert.deepEqual(
      many.value.items.map((i) => i.item.id),
      ids,
    )
    assert.deepEqual(many.value.missing.ids, absent)
    assert(ids.length > 3)
    assert.deepEqual(
      [many.requests, many.reads, many.checks],
      [one.requests, one.reads, one.checks],
    )
    // The same for citations.
    const unopened = absent.map((id) => 'dsc1_' + id)
    const first = await cost(() => writer.run(['quote', found[0]]))
    const quoted = await cost(() => writer.run(['quote', ...found, ...unopened]))
    assert.deepEqual(
      quoted.value.items.map((i) => i.passage.citation),
      found,
    )
    assert.deepEqual(quoted.value.missing.citations, unopened)
    assert.deepEqual(
      [quoted.requests, quoted.reads, quoted.checks],
      [first.requests, first.reads, first.checks],
    )
    // Whichever request is refused, the command says so. Only a refused read of another
    // writer's records leaves that writer out, and the answer then names the limit.
    const refuse = async (run) => {
      const outcomes = {}
      const { requests } = await cost(run)
      for (let at = 1; at <= requests; at++) {
        refused = at
        const { value } = await cost(() => run().catch(exitCode))
        refused = undefined
        outcomes[at + ' ' + log[at - 1]] = value
      }
      return outcomes
    }
    // Everything here is by the writer or the owner. Without either, an answer would
    // be empty, and the writer's app would take its own records for withdrawn.
    const own = await refuse(() => writer.run(['search', 'breaker trips']))
    assert.deepEqual(new Set(Object.values(own)), new Set([5]), JSON.stringify(own))
    const reader = await as(people.carol, 'reader')
    const seen = await refuse(() => reader.run(['search', 'breaker trips']))
    const { '6 getRepo': others, ...steps } = seen
    assert.deepEqual(new Set(Object.values(steps)), new Set([5]), JSON.stringify(seen))
    assert.deepEqual([others.outcome, others.omitted], ['none', 1])
    assert.match(others.note, /^This read was incomplete/)
    assert.match(others.incomplete.about, /too many requests.*about 4 minutes/)
    assert.deepEqual(others.incomplete.writers, [
      { repo: bob.did, reason: 'too-many-requests', retryAfter: 200 },
    ])
    // The same writer published the mapping, so nobody else's issue would show either.
    assert.deepEqual(others.incomplete.unmapped, [collection])
    assert.match(others.incomplete.about, /rules for reading/)

    const words = { title: 'Access', prompt: 'Is it there?', reply: 'Yes.' }
    const talk = async (turn) => {
      const args = ['share', 'access', turn]
      const { approval } = await writer.run(args, words)
      return writer.run([...args, '--approve', approval], words)
    }
    const { threadId } = await talk('one')
    await settle()

    // Access that ends between the read and the write stops the write.
    const project = worker.account.open(space)
    const next = (processed) => ({
      ...{ $type: appReport, space, installation: installed.cid, failed: 0, remaining: 0 },
      ...{ at: new Date().toISOString(), processed },
    })
    const share = (value, allowed) =>
      project.createAdditional(reportSchema, reportKey(value), value, allowed)
    await project.snapshotWithCollections([])
    await share(next(2), async () => true)
    // One read serves one write.
    const second = await cost(() => share(next(3), async () => true))
    assert.equal(second.reads, 1)
    await project.snapshotWithCollections([])
    await assert.rejects(
      share(next(4), async () => {
        await lab.admin.grant(bob.did, 'reader')
        return true
      }),
    )
    await lab.admin.grant(bob.did, 'writer')
    // The Space's server lists the writer again only after another write. Until then,
    // nobody sees what they shared, and only their own account can know that.
    await settle()
    const search = () => writer.run(['search', 'breaker trips'])
    const gone = await cost(search)
    assert.deepEqual([gone.value.outcome, gone.value.omitted], ['none', 1])
    const unlisted = [{ repo: bob.did, reason: 'unlisted' }]
    assert.deepEqual(gone.value.incomplete.writers, unlisted)
    assert.equal(count('listRecords'), 1)
    // What needs an earlier record says why it isn't there. An app can't help itself,
    // because its own mapping is among what is missing.
    for (const command of [
      () => worker.run(['apps', 'report', installed.cid], { ...run, processed: 6 }),
      () => provider.run(['apps', 'offer', lens.rkey], offer),
    ])
      await assert.rejects(command(), (error) => {
        assert.equal(exitCode(error), 1)
        return /doesn't list it as a writer.*new message/.test(error.message)
      })
    // Everything else can still be written, or nobody could get listed again.
    const { preview } = await provider.run(['catalog', 'publish'], mapping())
    assert.equal(preview, true)
    // Also in a conversation that is among what is missing.
    const again = await talk('two')
    assert.deepEqual([again.created, again.threadId], [true, threadId])
    await settle()
    const back = await cost(search)
    assert.deepEqual([back.value.outcome, back.value.incomplete], ['match', undefined])
    assert.equal(count('listRecords'), 0)
    // An older read does not count.
    await project.snapshotWithCollections([])
    await delay(5100)
    const late = await cost(() => share(next(5), async () => true))
    assert.equal(late.reads, 1)
    // Someone who has never written is not on the list, and misses nothing.
    await lab.admin.grant(people.carol.did, 'writer')
    const fresh = await cost(() => reader.run(['search', 'breaker trips']))
    assert.equal(fresh.value.incomplete, undefined)
    assert.equal(count('listRecords'), 1)
  })
})
