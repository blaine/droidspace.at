// A writer takes back what they shared, on disposable servers.
import test from 'node:test'
import assert from 'node:assert/strict'
import { lexicons } from '@atproto/lex-space'
import { reportKey } from '../src/apps.mjs'
import { snapshotCache } from '../src/cache.mjs'
import { dispatch, exitCode, explain } from '../src/dispatch.mjs'
import { profileTarget } from '../src/profile.mjs'
import { recordId } from '../src/model.mjs'
import {
  appReport,
  collectionsForType,
  namespace,
  releaseCollection,
} from '../src/namespace.mjs'
import { collection, everything, issue, mapping, reference } from './limited.mjs'
import { withProject } from './trail-network.mjs'

const [threads, messages] = collectionsForType(namespace)
const rejected = (code, text) => (error) => {
  assert.equal(exitCode(error), code, explain(error))
  assert.match(explain(error), text)
  return true
}
const said = (value) => JSON.stringify(value)

// A Space with an app of bob's that shares issues, and a sign-in for each purpose.
const withApp = (run, document = mapping()) =>
  withProject(async (lab) => {
    const { space, people, settle } = lab
    const as = async (person, role, wrap = undefined) => {
      const account = await lab.signIn(person, role, wrap)
      const session = { role, space, identifier: account.did, profile: 'test' }
      const run = (args, input, by = account) =>
        dispatch(args, by, session, {
          input: async () => (typeof input === 'string' ? input : JSON.stringify(input)),
          lenses: async () => [],
        })
      const approve = async (args, input, by = account) => {
        const { approval } = await run(args, input)
        const result = await run([...args, '--approve', approval], input, by)
        await settle()
        return result
      }
      return { account, run, approve }
    }
    const { alice, bob } = people
    const provider = await as(bob, 'provider')
    const manager = await as(alice, 'manager')
    const names = { app: 'org.example.tracker.app', name: 'Tracker', summary: 'Issues.' }
    const lens = (await provider.approve(['catalog', 'publish'], document)).ref
    const choices = [everything, reference]
    const offer = { ...names, version: 1, choices }
    const { ref } = await provider.approve(['apps', 'offer', lens.rkey], offer)
    const install = (choice) =>
      manager.approve(['apps', 'install', bob.did, ref.rkey, choice])
    await install('everything')
    const worker = await as(bob, 'worker:' + collection)
    const reader = await as(people.carol, 'reader')
    const installation = async () =>
      (await reader.run(['apps', 'list'])).installations[0].cid
    const capture = async (record, by = undefined) =>
      (await worker.approve(['apps', 'capture', await installation()], record, by)).ref
    const taker = await as(bob, 'withdraw:' + collection)
    const items = async () =>
      (await reader.run(['memory'])).items.filter((i) => i.ref.collection === collection)
    const parts = { lab, as, provider, manager, install, worker, reader, taker }
    return await run({ ...parts, installation, capture, items })
  })
const version = (n, change = {}) =>
  issue({
    title: 'Marigold plan ' + n,
    updatedAt: `2026-01-0${n}T00:00:00Z`,
    reviews: [],
    bodies: [{ id: 'b1', text: `Marigold budget draft ${n}.`, authorId: 'U_ada' }],
    ...change,
  })
// The same account, with one of its steps on the Space done differently.
const doing = ({ account }, change) => ({
  ...account,
  open: (...args) => {
    const project = account.open(...args)
    return { ...project, ...change(project) }
  },
})

test('only a withdraw sign-in can delete, and it can do nothing else', () => {
  const space = 'at:space/did:example:alice/at.droidspace.project/lab'
  const query = (role) =>
    new URLSearchParams(profileTarget(space, role).scope.split('?')[1])
  for (const name of [collection, ...collectionsForType(namespace)]) {
    const params = query('withdraw:' + name)
    assert.deepEqual(params.getAll('collection'), [name])
    assert.deepEqual(params.getAll('action'), ['read', 'delete'])
    assert.equal(params.has('manage'), false)
  }
  for (const role of ['worker:' + collection, 'source:' + collection])
    assert.deepEqual(query(role).getAll('action'), ['read', 'create'])
  for (const role of 'owner writer handoff provider manager publisher curator'.split(' '))
    assert(!query(role).getAll('action').includes('delete'), role)
  for (const name of [appReport, 'at.droidspace.source.linear', 'com.atproto.space.policy'])
    assert.throws(() => profileTarget(space, 'withdraw:' + name))
})

test('a writer withdraws every version of an item', { timeout: 180000 }, async () => {
  await withApp(async ({ lab, as, worker, reader, taker, capture, ...rest }) => {
    const { space, settle, people } = lab
    const { alice, bob } = people
    const first = await capture(version(1))
    const second = await capture(version(2))
    const other = await capture(version(3, { id: 'ISSUE-8', title: 'Heron', bodies: [] }))
    const source = await as(alice, 'source:' + collection)
    const theirs = version(1, { title: 'Lantern plan', bodies: [], comments: [] })
    const hers = (await source.approve(['catalog', 'capture'], theirs)).ref
    const writer = await as(bob, 'writer')
    const exchange = { title: 'Costs', prompt: 'How much?', reply: 'See the draft.' }
    const { threadId } = await writer.approve(['share', 'a', 'b'], exchange)
    const [hit] = (await reader.run(['evidence', 'marigold budget draft 2'])).matches
    const old = (await reader.run(['evidence', 'marigold budget draft 1'])).matches[0]
    const note = 'Result: done. Next action: read ' + hit.citation
    const handoff = await writer.approve(['handoff', threadId], note)

    // Not by the app, by another sign-in, or for somebody else's record.
    const args = ['withdraw', recordId(second)]
    for (const { run } of [worker, writer, reader])
      await assert.rejects(run(args), rejected(2, /withdraw:COLLECTION/))
    const project = worker.account.open(space)
    await assert.rejects(project.withdraw(collection, [second.rkey], async () => true))
    assert.equal((await rest.items()).length, 4)
    await assert.rejects(taker.run(['withdraw', recordId(hers)]), (error) => {
      assert.doesNotMatch(explain(error), /lantern/i)
      return rejected(2, /another writer/)(error)
    })

    // A reader's program can keep an encrypted copy, as bb does.
    let copy
    const save = (key, repos) => {
      copy = said([...repos.values()].flatMap((repo) => [...repo.rows.values()]))
    }
    const keeping = lab.open(snapshotCache({ vault: { load: async () => {}, save } }))
    await keeping.snapshot()
    assert.match(copy, /marigold/i)

    const preview = await taker.run(args)
    assert.deepEqual(
      [preview.title, preview.versions, preview.linked, preview.preview],
      ['Marigold plan 2', 2, 1, true],
    )
    assert(preview.audience.some(([did, read]) => did === people.carol.did && read))
    assert.match(preview.notice, /at their next read.*Copies.*quoted.*can't be undone/)
    assert.equal((await rest.items()).length, 4)

    // The versions changed after the review.
    const third = await capture(version(3))
    const stale = [...args, '--approve', preview.approval]
    await assert.rejects(taker.run(stale), rejected(2, /[Rr]eview/))
    assert.equal((await rest.items()).length, 5)

    const receipt = await taker.approve(args)
    assert.deepEqual(
      [receipt.status, receipt.id, receipt.title, receipt.versions],
      ['withdrawn', recordId(second), 'Marigold plan 2', 3],
    )
    assert(Date.parse(receipt.at) <= Date.now())
    await keeping.snapshot()
    assert.doesNotMatch(copy, /marigold/i)
    const left = (await rest.items()).map((i) => i.id).sort()
    assert.deepEqual(left, [recordId(other), recordId(hers)].sort())

    // A run that names them, and every command that could still say the words.
    const at = new Date().toISOString()
    const counts = { processed: 0, failed: 1, remaining: 0, failing: [third.rkey] }
    const report = {
      ...{ $type: appReport, space, installation: await rest.installation(), at },
      ...counts,
    }
    await (await lab.app(appReport)).createRecord(report, reportKey(report))
    await settle()
    const unknown = 'dsc1_' + '0'.repeat(64)
    for (const command of [
      ['search', 'marigold'],
      ['search', 'budget', 'draft'],
      ['evidence', 'marigold budget draft'],
      ['memory'],
      ['brief'],
      ['catchup'],
      ['prior', 'marigold', 'budget'],
      ['related', handoff.id],
      ['conversation', threadId],
      ['handoff', 'check', handoff.id],
      ['apps', 'list'],
    ]) {
      const { terms, missing, ...answer } = await reader.run(command)
      assert.doesNotMatch(said({ ...answer, query: 0 }), /marigold/i, command.join(' '))
    }
    const failure = (run) => run.then(assert.fail, explain)
    for (const ref of [first, second, third])
      assert.equal(
        (await failure(reader.run(['memory', recordId(ref)]))).replace(recordId(ref), ''),
        (await failure(reader.run(['memory', '0'.repeat(64)]))).replace(/0{64}/, ''),
      )
    for (const { citation } of [hit, old])
      assert.equal(
        await failure(reader.run(['quote', citation])),
        await failure(reader.run(['quote', unknown])),
      )

    // Nothing is left, and another run says so.
    for (const again of [args, stale]) {
      const done = await taker.run(again)
      assert.deepEqual([done.status, 'approval' in done], ['nothing-left', false])
    }
  })
})

test('a withdrawal that is cut short can be finished', { timeout: 180000 }, async () => {
  await withApp(async ({ lab, as, capture, items }) => {
    const { create } = lexicons.com.atproto.space.applyWrites
    const raw = await lab.app(collection)
    const day = (n) => new Date(Date.UTC(2025, 0, 1) + n * 86400000).toISOString()
    // More versions than the server deletes in one write.
    const many = Array.from({ length: 230 }, (_, n) =>
      create.$build({
        collection,
        rkey: 'v' + n,
        value: version(1, { title: 'Marigold ' + n, updatedAt: day(n) }),
      }),
    )
    for (const at of [0, 115]) await raw.applyWrites(() => many.slice(at, at + 115))
    await lab.settle()
    let sent = 0,
      fault
    const taker = await as(lab.people.bob, 'withdraw:' + collection, (agent) => ({
      did: agent.did,
      async fetchHandler(path, init) {
        if (!path.includes('space.applyWrites')) return agent.fetchHandler(path, init)
        sent++
        if (fault === 'refuse' && sent === 2) return new Response('{}', { status: 502 })
        const answer = await agent.fetchHandler(path, init)
        if (fault === 'lose' && answer.ok) throw TypeError('fetch failed')
        return answer
      },
    }))
    const ref = { space: lab.space, repo: lab.bob, collection, rkey: 'v3' }
    const args = ['withdraw', recordId(ref)]
    fault = 'refuse'
    await assert.rejects(taker.approve(args), rejected(1, /[Rr]un .*again/))
    await lab.settle()
    // The newest is still there, so no old version looks current.
    const own = await taker.account.open(lab.space).ownRecords(collection)
    const keys = own.map((row) => row.ref.rkey)
    assert.deepEqual([sent, keys.length], [2, 200])
    for (const key of ['v3', 'v31', 'v229']) assert(keys.includes(key), key)
    assert(!keys.includes('v0') && !keys.includes('v30'))
    fault = 'lose'
    await assert.rejects(taker.approve(args), rejected(1, /[Rr]un .*again/))
    await lab.settle()
    assert.equal((await taker.run(args)).status, 'nothing-left')
    assert.deepEqual(await items(), [])
    // An answer that is lost for a single version ends the same way.
    const one = ['withdraw', recordId(await capture(version(4)))]
    await assert.rejects(taker.approve(one), rejected(1, /[Rr]un .*again/))
    assert.equal((await taker.run(one)).status, 'nothing-left')
    // The only record that somebody has.
    const { carol } = lab.people
    await lab.admin.grant(carol.did, 'writer')
    await lab.settle()
    const source = await as(carol, 'source:' + collection)
    const { ref: only } = await source.approve(['catalog', 'capture'], version(5))
    const last = ['withdraw', recordId(only)]
    const hers = await as(carol, 'withdraw:' + collection)
    assert.equal((await hers.approve(last)).status, 'withdrawn')
    assert.equal((await hers.run(last)).status, 'nothing-left')
    assert.deepEqual(await items(), [])
  })
})

test('a withdrawal and a capture that cross', { timeout: 180000 }, async () => {
  await withApp(async ({ lab, worker, reader, taker, capture, installation, items }) => {
    const { space } = lab
    const app = ['apps', 'capture', await installation()]
    const first = await capture(version(1))
    const after = (ref) => [...app, '--after', ref.rkey]
    // Without a crossing, it only becomes part of what is approved.
    const plain = await worker.run(app, version(2))
    const named = await worker.run(after(first), version(2))
    assert.notEqual(named.approval, plain.approval)
    assert.equal(named.after, first.rkey)
    assert(!('after' in plain))
    const second = (await worker.approve(after(first), version(2))).ref
    assert.equal((await worker.approve(after(first), version(2))).created, false)
    const take = (ref, by) => taker.approve(['withdraw', recordId(ref)], undefined, by)

    // The new version is ready, and the item is withdrawn before it is sent.
    const ready = await worker.run(after(second), version(3))
    await take(second)
    const send = [...after(second), '--approve', ready.approval]
    for (const args of [send, after(second)])
      await assert.rejects(worker.run(args, version(3)), rejected(3, /withdrawn/))
    assert.deepEqual(await items(), [])

    // It is withdrawn between the last look and the write. Only the app can tell.
    const last = await capture(version(4))
    const late = doing(worker, (project) => ({
      createAdditional: (schema, key, value, allowed, pin) =>
        project.createAdditional(
          schema,
          key,
          value,
          async (...view) => {
            const answer = await allowed(...view)
            await take(last)
            return answer
          },
          pin,
        ),
    }))
    const next = version(5)
    let newer
    await assert.rejects(worker.approve(after(last), next, late), (error) => {
      newer = /withdraw ([0-9a-f]{64})/.exec(explain(error))[1]
      return rejected(4, /was shared/)(error)
    })
    await lab.settle()
    assert.deepEqual(
      (await items()).map((i) => i.id),
      [newer],
    )
    // Sending it again after that can't make it look fine.
    await assert.rejects(worker.run(after(last), next), rejected(4, /was shared/))
    const receipt = await taker.approve(['withdraw', newer])
    assert.equal(receipt.versions, 1)
    await assert.rejects(worker.run(after(last), next), rejected(3, /withdrawn/))

    // The capture comes between the last look and the delete.
    const fourth = await capture(version(6))
    let crossing
    const slow = doing(taker, (project) => ({
      withdraw: (name, keys, allowed) =>
        project.withdraw(name, keys, async (...view) => {
          const answer = await allowed(...view)
          crossing = await worker.approve(after(fourth), version(7))
          return answer
        }),
    }))
    await assert.rejects(take(fourth, slow), (error) => {
      assert(explain(error).includes('withdraw ' + recordId(crossing.ref)))
      return rejected(1, /newer version/)(error)
    })
    await take(crossing.ref)
    assert.deepEqual(await items(), [])

    // A repository that can't be read now says nothing about the record.
    const fifth = await capture(version(8))
    const away = doing(worker, () => ({
      ownRecords: async () => {
        throw Error('fetch failed')
      },
    }))
    await assert.rejects(worker.run(after(fifth), version(9), away), rejected(1, /./))
    const silent = doing(taker, () => ({
      ownRecords: async () => {
        throw Error('fetch failed')
      },
    }))
    const args = ['withdraw', recordId(fifth)]
    await assert.rejects(taker.run(args, undefined, silent), rejected(1, /./))
    // Nor does a delete that can't be read back.
    let reads = 0
    const blind = doing(taker, (project) => ({
      ownRecords: async (name) => {
        if (++reads > 2) throw Error('fetch failed')
        return project.ownRecords(name)
      },
    }))
    await assert.rejects(take(fifth, blind), rejected(1, /[Rr]un .*again/))
    assert.equal((await reader.run(['apps', 'list'])).space, space)
  })
})

test(
  'records that no mapping can place are named, never passed over',
  { timeout: 180000 },
  async () => {
    await withApp(async ({ lab, as, manager, install, taker, worker, capture, items }) => {
      const { alice } = lab.people
      const first = await capture(version(1))
      await capture(version(2))
      const args = ['withdraw', recordId(first)]
      // The choice hides titles from everyone else. The mapping is then switched off.
      await install('reference')
      assert.equal((await taker.run(args)).title, 'Marigold plan 1')
      await manager.approve(['apps', 'disconnect', collection])
      const curator = await as(alice, 'curator')
      await curator.approve(['catalog', 'disable', collection])
      assert.deepEqual(await items(), [])
      const whole = await taker.run(args)
      assert.deepEqual([whole.versions, 'unidentified' in whole], [2, false])
      // Without the mapping's publisher, two versions would look like lone records.
      const { bob } = lab.people
      const away = doing(taker, (project) => ({
        snapshotWithCollections: async (schemas, discover) => {
          const found = await project.snapshotWithCollections(schemas, (select) =>
            discover((names) =>
              select(names).filter(({ ref }) => ref.collection !== releaseCollection),
            ),
          )
          found.result.excluded = [{ repo: bob.did, reason: 'unavailable' }]
          return found
        },
      }))
      await assert.rejects(taker.run(args, undefined, away), rejected(1, /[Tt]ry again/))
      // Nobody can tell which item these belong to.
      const { create } = lexicons.com.atproto.space.applyWrites
      const raw = await lab.app(collection)
      const odd = Array.from({ length: 21 }, (_, n) => 'odd-' + n)
      const value = { ...version(3), format: 2 }
      const write = (rkey) => create.$build({ collection, rkey, value })
      await raw.applyWrites(() => odd.map(write))
      await lab.settle()
      const id = (rkey) => recordId({ ...first, rkey })
      const preview = await taker.run(args)
      assert.deepEqual([preview.versions, preview.unidentified.total], [2, 21])
      assert.equal(preview.unidentified.ids.length, 20)
      assert(preview.unidentified.ids.every((i) => odd.some((rkey) => id(rkey) === i)))
      assert.match(preview.notice, /: 21\. They may be versions/)
      // One more of them, listed or not, needs another review.
      await raw.applyWrites(() => [write('odd-21')])
      await lab.settle()
      const stale = [...args, '--approve', preview.approval]
      await assert.rejects(taker.run(stale), rejected(2, /[Rr]eview/))
      const receipt = await taker.approve(args)
      assert.deepEqual([receipt.versions, receipt.unidentified.total], [2, 22])
      assert.match(receipt.notice, /could identify/)
      assert.doesNotMatch(said([preview, receipt]), /budget draft/)

      // Such a record goes alone.
      const alone = await taker.run(['withdraw', id('odd-0')])
      assert.deepEqual([alone.versions, alone.otherVersions], [1, 'unknown'])
      assert.match(alone.notice, /[Nn]obody can tell/)
      const gone = await taker.approve(['withdraw', id('odd-0')])
      assert.deepEqual([gone.versions, gone.otherVersions], [1, 'unknown'])
      assert.match(gone.notice, /[Nn]obody can tell/)
      assert.equal((await taker.run(['withdraw', id('odd-1')])).versions, 1)
    })
  },
)

test(
  'messages, conversations and what the owner relies on',
  { timeout: 180000 },
  async () => {
    await withApp(async ({ lab, as, reader, taker }) => {
      const { alice, bob } = lab.people
      const [writer, owner, notes, titles] = [
        await as(bob, 'writer'),
        await as(alice, 'writer'),
        await as(bob, 'withdraw:' + messages),
        await as(bob, 'withdraw:' + threads),
      ]
      const exchange = {
        title: 'Marigold',
        prompt: 'Which marigold?',
        reply: 'The orange.',
      }
      const shared = await writer.approve(['share', 'a', 'b'], exchange)
      const { threadId, answerId } = shared
      const asked = (rkey) =>
        recordId({
          space: lab.space,
          repo: bob.did,
          collection: messages,
          rkey: rkey + ':q',
        })
      const ask = ['decision', threadId, answerId]
      const { id: reply } = await owner.approve(ask, 'Plant them in May.')
      const title = ['withdraw', threadId]
      await assert.rejects(titles.run(title), rejected(2, /other people/))
      await assert.rejects(notes.run(title), rejected(2, new RegExp('withdraw:' + threads)))
      await assert.rejects(notes.run(['withdraw', reply]), rejected(2, /another writer/))

      const preview = await notes.run(['withdraw', answerId])
      assert.deepEqual([preview.title, preview.versions], ['The orange.', 1])
      assert.equal(preview.linked, 1)
      assert.equal((await notes.approve(['withdraw', answerId])).status, 'withdrawn')
      assert.doesNotMatch(said(await reader.run(['conversation', threadId])), /The orange/)
      const kept = await reader.run(['memory', reply])
      assert.match(said(kept), /Plant them in May/)
      assert.match(said(kept), /unavailable-or-changed/)
      await notes.approve(['withdraw', asked('b')])

      const own = await writer.approve(['share', 'c', 'd'], { ...exchange, title: 'Own' })
      const mine = ['withdraw', own.threadId]
      await assert.rejects(titles.run(mine), rejected(2, /your own messages/))
      for (const id of [asked('d'), own.answerId]) await notes.approve(['withdraw', id])
      assert.equal((await titles.approve(mine)).title, 'Own')

      const { releases, installations } = await reader.run(['apps', 'list'])
      const offer = {
        space: lab.space,
        repo: bob.did,
        collection: 'at.droidspace.app.release',
      }
      const id = recordId({ ...offer, rkey: releases[0].key })
      for (const by of [taker, notes])
        await assert.rejects(by.run(['withdraw', id]), rejected(2, /[Oo]ffers.*can't be/))
      assert.equal(installations.length, 1)
      await assert.rejects(
        taker.run(['withdraw', 'x']),
        rejected(2, /withdraw RESOURCE_ID/),
      )
    })
  },
)
