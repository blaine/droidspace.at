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
  linearCollection,
  namespace,
  releaseCollection,
} from '../src/namespace.mjs'
import { collection, issue, limitedSpace, mapping } from './limited.mjs'
import { goesNotice, versionsOf, withdraw } from '../src/withdraw.mjs'
import { version, withApp } from './app-space.mjs'

const [threads, messages] = collectionsForType(namespace)
const rejected = (code, text) => (error) => {
  assert.equal(exitCode(error), code, explain(error))
  assert.match(explain(error), text)
  return true
}
const said = (value) => JSON.stringify(value)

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

test('the preview says no more about a version than its record does', () => {
  const at = (rkey, collection) => ({
    ...{ space: 'at:space/did:example:a/at.droidspace.project/lab', repo: 'did:example:a' },
    ...{ collection, rkey, cid: 'cid-' + rkey },
  })
  const row = (rkey, revision) => ({
    ref: at(rkey, collection),
    value: { createdAt: 'whenever', text: 'Raw.' },
    item: {
      ...{ title: 'Plan ' + rkey, revision },
      passages: [{ field: 'source', anchor: 'I', text: 'I' }],
    },
  })
  // Two of the same time: readers can't tell which is current, so neither can this.
  const day = '2026-01-02T00:00:00Z'
  const tied = versionsOf([row('a', day), row('b', day)], { app: true, known: true })
  assert.deepEqual(
    tied.map((v) => v.status),
    ['unordered', 'unordered'],
  )
  assert.match(goesNotice(tied, true), /^All 2 versions go, whichever .*is current/)
  // No mapping reads it, so it has no title, time or place among versions.
  const { item, ...bare } = row('c')
  const [alone] = versionsOf([bare], { app: true, known: false })
  assert.deepEqual(alone, { id: recordId(bare.ref) })
  assert.equal(goesNotice([alone], true), '')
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
    const old = (await reader.run(['evidence', recordId(first)])).matches[0]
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
    assert.match(preview.notice, /at their next read.*Copies.*quoted.*You can't undo this/)
    assert.equal((await rest.items()).length, 4)
    // Which versions go, in the words that readers get for them. An old one can't go alone.
    const going = [
      [recordId(second), 'latest', 'Marigold plan 2', '2026-01-02T00:00:00Z'],
      [recordId(first), 'superseded', 'Marigold plan 1', '2026-01-01T00:00:00Z'],
    ]
    const older = await taker.run(['withdraw', recordId(first)])
    for (const { goes, notice } of [preview, older]) {
      assert.deepEqual(
        goes.map((v) => [v.id, v.status, v.title, v.revision]),
        going,
      )
      assert.match(notice, /^All 2 versions go, the current one too\..*share it again/)
    }
    // Only their own handoff points to it.
    assert.deepEqual(preview.linkedRecords, {
      byOthers: 0,
      repeating: 0,
      items: [{ id: handoff.id, kind: 'observation', writer: bob.did, repeats: false }],
    })
    assert.doesNotMatch(preview.notice, /by others/)

    // The versions changed after the review.
    const third = await capture(version(3))
    const stale = [...args, '--approve', preview.approval]
    await assert.rejects(taker.run(stale), rejected(2, /[Rr]eview/))
    assert.equal((await rest.items()).length, 5)

    const receipt = await taker.approve(args)
    const { id, collection: name, kind, versions } = receipt
    assert.deepEqual(
      [receipt.status, id, name, kind, versions],
      ['withdrawn', recordId(second), collection, 'issue', 3],
    )
    // Whoever took words back doesn't want them in a terminal or a log once more.
    assert.doesNotMatch(said(receipt), /marigold|budget/i)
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
      ['memory', '--all'],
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

test(
  'a writer takes back only the versions with words that were edited out',
  { timeout: 180000 },
  async () => {
    await withApp(async ({ lab, worker, reader, taker, capture, items, installation }) => {
      const { settle } = lab
      const body = (text) => [{ id: 'b1', text, authorId: 'U_ada' }]
      const make = (n, text, more = {}) =>
        capture(version(n, { title: 'Crane', bodies: body(text), ...more }))
      const secret = /orlo|0555 0142/i
      const first = await make(1, 'Call Orlo on 0555 0142. The winch is loose.')
      const second = await make(2, 'The winch is loose.')
      const comments = [
        { id: 'c1', text: 'The breaker trips first.', authorId: 'U_bo' },
        { id: 'c2', text: 'Paint is ordered.', authorId: 'U_bo' },
      ]
      const third = await make(3, 'The winch is loose, still.', { comments })
      const other = await capture(version(4, { id: 'ISSUE-8', title: 'Heron' }))
      const old = (await reader.run(['evidence', recordId(first)])).matches[0]
      const fields = 'title,body,comment'

      // Every sign-in of the app may ask which items have such versions, and learns no words.
      const list = async () => worker.run(['withdraw', 'list', '--edited', fields])
      const found = await list()
      assert.deepEqual(
        [found.total, found.items],
        [
          1,
          [
            {
              id: recordId(third),
              collection,
              sourceAnchor: 'ISSUE-7',
              versions: 1,
            },
          ],
        ],
      )
      assert.match(found.notice, /withdraw ID --edited title,body,comment/)
      assert.doesNotMatch(said(found), secret)

      // The preview names exactly what goes. An older one that only lacks new text stays.
      const args = ['withdraw', recordId(third), '--edited', fields]
      await assert.rejects(worker.run(args), rejected(2, /withdraw:COLLECTION/))
      const preview = await taker.run(args)
      assert.deepEqual(preview.goes, [
        { id: recordId(first), revision: '2026-01-01T00:00:00Z', wordsGoneFrom: ['body'] },
      ])
      assert.deepEqual(preview.stays, { id: recordId(third), others: 1 })
      assert.deepEqual([preview.title, preview.versions], ['Crane', 1])
      assert.match(preview.notice, /Only this older version goes. The current one stays/)
      assert.doesNotMatch(said(preview), secret)
      // An older one of them leads to the same.
      const same = await taker.run(['withdraw', recordId(first), '--edited', fields])
      assert.deepEqual(same.goes, preview.goes)
      // A mistyped field must not look like nothing.
      const typo = ['withdraw', recordId(third), '--edited', 'title,boddy']
      await assert.rejects(taker.run(typo), rejected(2, /boddy.*body/))
      await assert.rejects(
        worker.run(['withdraw', 'list', '--edited', 'boddy']),
        rejected(2, /boddy.*body/),
      )

      // Whoever edits once more in between changes what goes.
      const fourth = await make(4, 'The winch is tight.', { comments })
      const stale = [...args, '--approve', preview.approval]
      await assert.rejects(taker.run(stale), rejected(2, /[Rr]eview/))
      const now = ['withdraw', recordId(fourth), '--edited', fields]
      const all = await taker.run(now)
      assert.deepEqual(
        all.goes.map(({ id }) => id).sort(),
        [first, second, third].map(recordId).sort(),
      )
      const receipt = await taker.approve(now)
      assert.deepEqual([receipt.status, receipt.versions], ['withdrawn', 3])
      assert.match(
        receipt.notice,
        /older versions are gone. The current one is still there/,
      )
      assert.doesNotMatch(said(receipt), secret)
      assert.deepEqual(
        (await items()).map((i) => i.id).sort(),
        [recordId(fourth), recordId(other)].sort(),
      )
      await assert.rejects(reader.run(['quote', old.citation]))
      // Nothing is left to do, and the app goes on with its next version.
      assert.equal((await taker.run(now)).status, 'nothing-left')
      assert.deepEqual([(await list()).total, (await list()).items], [0, []])
      const after = ['apps', 'capture', await installation(), '--after', fourth.rkey]
      const next = version(5, {
        title: 'Crane',
        bodies: body('The winch is tight.'),
        comments,
      })
      const { ref } = await worker.approve(after, next)
      await settle()
      // Two of the same time: nobody can tell which is current.
      const twin = version(5, { title: 'Crane', bodies: body('Sold.'), comments })
      await capture(twin)
      await assert.rejects(
        taker.run(['withdraw', recordId(ref), '--edited', fields]),
        rejected(2, /order .*unknown.*droidspace withdraw /),
      )
    })
  },
)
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
    await (await as(carol, 'agreement')).approve(['agree'])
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

test('without a former writer’s mapping, another one identifies what it can', async () => {
  const names = ['owner', 'bob', 'dan'].map((name) => `did:web:${name}.example`)
  const [owner, bob, dan] = names
  const space = 'at:space/' + owner + '/at.droidspace.project/lab'
  const world = limitedSpace(space, owner, [bob, dan])
  const reads = (format) => ({ version: format, when: { path: 'format', equals: format } })
  await world.enable(await world.lens(bob, mapping(reads(1))))
  await world.enable(await world.lens(owner, mapping(reads(2))))
  const share = (n, format) =>
    world.record(dan, issue({ format, updatedAt: `2026-01-0${n}T00:00:00Z` }))
  const rows = [await share(1, 1), await share(2, 2), await share(3, 2)]
  const [oldest, , latest] = rows.map((row) => recordId(row.ref))
  let gone = false
  const view = async () => {
    const seen = world.rows.filter(({ ref }) => !gone || ref.repo !== bob)
    const { result } = await world.project.snapshotWithCollections([], () => [])
    if (gone) {
      result.excluded = [{ repo: bob, reason: 'unavailable' }]
      result.kept = { accounts: [], unread: [bob] }
    }
    const select = (names) => seen.filter((r) => names.includes(r.ref.collection))
    return { result, members: world.members, select }
  }
  const project = {
    async snapshotWithCollections(schemas, discover) {
      const { select, ...read } = await view()
      discover(select)
      return read
    },
    ownRecords: async (name) =>
      world.rows.filter(({ ref }) => ref.repo === dan && ref.collection === name),
    async withdraw(name, keys, allowed) {
      const { members, result, select } = await view()
      await allowed(members, result, select)
      for (const row of rows) if (keys.includes(row.ref.rkey)) world.remove(row)
    },
  }
  const account = { did: dan, open: () => project }
  const session = { identifier: dan, space, role: 'withdraw:' + collection }
  const run = (...args) => withdraw([latest, ...args], account, session)
  const whole = await run()
  assert.deepEqual([whole.versions, whole.unidentified], [3, undefined])
  gone = true
  const part = await run()
  assert.deepEqual([part.versions, part.unidentified.ids], [2, [oldest]])
  assert.match(part.notice, /mapping by somebody who lost write access can't be read now/)
  assert.deepEqual([part.keptWriters.total, part.keptWriters.unread], [0, 1])
  assert.deepEqual([part.incomplete, whole.keptWriters], [undefined, undefined])
  const { approval } = await run('--edited', 'body')
  assert.equal(approval, undefined)
  // Between the review and the deletion counts too.
  const { withdraw: send } = project
  project.withdraw = (...args) => {
    gone = false
    return send(...args)
  }
  await assert.rejects(run('--approve', part.approval), rejected(2, /Review/))
  assert.equal((await project.ownRecords(collection)).length, 3)
  gone = true
  project.withdraw = send
  const receipt = await run('--approve', part.approval)
  assert.deepEqual([receipt.status, receipt.versions], ['withdrawn', 2])
  assert.match(receipt.notice, /could identify is gone.*mapping by somebody.*: 1\./)
  // Nor is it sure if every record that is left could be placed.
  world.remove(rows[0])
  await share(2, 2)
  await share(3, 2)
  const again = await run('--approve', (await run()).approval)
  assert.deepEqual([again.versions, again.unidentified], [2, undefined])
  assert.match(again.notice, /could identify is gone.*mapping by somebody/)
})

// They may still read, but their records are too large for the shared read. Their own server
// gives them these, with their mapping.
test('a former operator’s own mapping counts as read', async () => {
  const [owner, bob] = ['did:web:owner.example', 'did:web:bob.example']
  const space = 'at:space/' + owner + '/at.droidspace.project/lab'
  const world = limitedSpace(space, owner, [bob])
  await world.enable(await world.lens(bob, mapping()))
  const share = (n) => world.record(bob, issue({ updatedAt: `2026-01-0${n}T00:00:00Z` }))
  const rows = [await share(1), await share(2)]
  world.leave(bob)
  const view = async () => {
    const { result } = await world.project.snapshotWithCollections([], () => [])
    result.excluded = [{ repo: bob, reason: 'too-large' }]
    result.kept = { accounts: [], unread: [bob] }
    const select = (names) => world.select(names).filter(({ ref }) => ref.repo !== bob)
    return { result, members: world.members, select }
  }
  const project = {
    async snapshotWithCollections(schemas, discover) {
      const { select, ...read } = await view()
      discover(select)
      return read
    },
    ownRows: async (names) => world.select(names).filter(({ ref }) => ref.repo === bob),
    async withdraw(name, keys, allowed) {
      const { members, result, select } = await view()
      await allowed(members, result, select)
      for (const row of rows) if (keys.includes(row.ref.rkey)) world.remove(row)
    },
  }
  const account = { did: bob, open: () => project }
  const session = { identifier: bob, space, role: 'withdraw:' + collection }
  const run = (...args) => withdraw([recordId(rows[1].ref), ...args], account, session)
  const preview = await run()
  assert.equal(preview.versions, 2)
  assert.doesNotMatch(preview.notice, /mapping/)
  const receipt = await run('--approve', preview.approval)
  assert.deepEqual([receipt.status, receipt.versions], ['withdrawn', 2])
  assert.match(receipt.notice, /Every version is gone/)
  assert.doesNotMatch(receipt.notice, /mapping/)
  assert.deepEqual(await project.ownRows([collection]), [])
})

test('the preview compares what a built-in connector shared, too', async () => {
  const [owner, bob] = ['did:web:owner.example', 'did:web:bob.example']
  const space = 'at:space/' + owner + '/at.droidspace.project/lab'
  const world = limitedSpace(space, owner, [bob])
  const { at: thread } = await world.say(bob, 'plan', { title: 'Night plans' })
  const text = 'Nobody has paid for the new breaker so far.'
  const { at, id } = await world.say(bob, 'one', { thread, kind: 'decision', text })
  const { result } = await world.project.snapshotWithCollections([], () => [])
  const [row] = result.snapshot.records.filter((r) => r.collection === messages)
  const cid = result.revisions.get(JSON.stringify(Object.values(at)))
  const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const add = (n, description, change = {}, by = owner) =>
    world.put(by, linearCollection, 'link-' + n, {
      ...{ $type: linearCollection, organizationId: uuid(0), issueId: uuid(n) },
      ...{ identifier: 'MAP-' + n, target: { ...at, cid } },
      capture: {
        ...{ title: 'Zephyrine', description, updatedAt: '2026-01-01T00:00:00Z' },
        state: { id: 's', name: 'Open', type: 'started' },
        ...change,
      },
    })
  const rows = [
    await add(1, 'She says: nobody has paid for the new breaker.'),
    await add(2, 'Order another one.'),
    // By another client, in a form that no reader can read.
    await add(3, 'Nobody has paid for the new breaker.', { state: 7 }),
  ]
  const select = (names) => world.rows.filter((r) => names.includes(r.ref.collection))
  const project = {
    ...world.project,
    async snapshotWithCollections(schemas, discover) {
      const read = await world.project.snapshotWithCollections(schemas, () => [])
      discover(select)
      return read
    },
    ownRecords: async () => [{ ref: { ...at, cid }, value: row.value }],
  }
  const account = { did: bob, open: () => project }
  const session = { identifier: bob, space, role: 'withdraw:' + messages }
  const preview = await withdraw([id], account, session)
  assert.doesNotMatch(said([preview.linkedRecords, preview.notice]), /Zephyrine|paid/)
  // Somebody else's record. A mistyped ID is no reason to ask the server of their domain.
  const theirs = [preview.linkedRecords.items[0].id]
  const never = () => assert.fail('looked up')
  await assert.rejects(withdraw(theirs, account, session, never), (error) => {
    assert.equal(
      explain(error),
      `This record belongs to another writer, ${owner}. Only they can withdraw it. To see their name, run droidspace members.`,
    )
    return rejected(2, /another writer/)(error)
  })
  // An ID that was cut short is named, without the whole manual.
  for (const args of [[id.slice(0, 9)], [id.slice(0, 9), '--approve', id]])
    await assert.rejects(withdraw(args, account, session), (error) => {
      assert.match(explain(error), /^"[0-9a-f]{9}" isn't a whole ID, .* Copy it again/)
      return rejected(2, /whole ID/)(error)
    })
  for (const args of [[], ['--what'], ['lists'], [id, 'x']])
    await assert.rejects(withdraw(args, account, session), rejected(2, /^Take back/))
  const each = preview.linkedRecords.items.map((r) => [r.id, r.repeats])
  const [loud, quiet, broken] = rows.map((r) => recordId(r.ref))
  assert.deepEqual(each, [
    [loud, true],
    [broken, 'unknown'],
    [quiet, false],
  ])
  // Very long records are compared only up to a limit, and the rest is not claimed.
  const long = 'Tall grass grows here now. '.repeat(2300)
  for (let n = 4; n < 104; n++) await add(n, long)
  // CPU time, because a clock also counts what else a busy machine does.
  const worked = () => {
    const { user, system } = process.threadCpuUsage()
    return (user + system) / 1000
  }
  const started = worked()
  const { linkedRecords, notice } = await withdraw([id], account, session)
  const took = worked() - started
  assert.deepEqual([linkedRecords.byOthers, linkedRecords.repeating], [103, 1])
  assert.equal(linkedRecords.items[0].id, loud)
  assert.match(notice, / \d+ (more|of them) may/)
  assert(took < 1000, String(took))
  // Shorter ones of the writer's own don't use up that limit.
  for (let n = 104; n < 204; n++) await add(n, long.slice(0, 30000), {}, bob)
  const more = await withdraw([id], account, session)
  assert.equal(more.linkedRecords.byOthers, 103)
  assert.equal(more.notice, notice)
})

test(
  'the preview says which records by others repeat the words',
  { timeout: 180000 },
  async () => {
    await withApp(async ({ lab, as, install }) => {
      const { alice, bob } = lab.people
      const writer = await as(bob, 'writer')
      const owner = await as(alice, 'writer')
      const notes = await as(bob, 'withdraw:' + messages)
      const reply = 'The marigold order was never paid, says the nursery.'
      const exchange = { title: 'Order', prompt: 'What about the order?', reply }
      const { threadId, answerId } = await writer.approve(['share', 'a', 'b'], exchange)
      const decide = async (text) =>
        (await owner.approve(['decision', threadId, answerId], text)).id
      const quiet = await decide('We look for another supplier.')
      const args = ['withdraw', answerId]
      const alone = await notes.run(args)
      assert.match(
        alone.notice,
        /^1 record by others points to it and stays\. In what Droidspace shows, it doesn't repeat five .*other words/,
      )

      const loud = await decide('Ada: “the marigold order was never paid”. Ask Zephyrine.')
      const { item } = await writer.run(['memory', answerId])
      const source = await as(alice, 'source:' + collection)
      const comments = [{ id: 'c1', text: 'Bob: ' + reply, authorId: 'U_ada' }]
      const links = [{ target: item.ref }]
      const issue = version(1, { title: 'Heron', bodies: [], comments, links })
      const { ref } = await source.approve(['catalog', 'capture'], issue)
      const at = async () => {
        const { linkedRecords, notice, approval } = await notes.run(args)
        // Only which records, and never what they say or which words they repeat.
        assert.doesNotMatch(said([linkedRecords, notice]), /Zephyrine|Heron|marigold/i)
        const { byOthers, repeating, items } = linkedRecords
        assert.equal(byOthers, 3)
        const each = Object.fromEntries(items.map((row) => [row.id, row.repeats]))
        return { each, repeating, notice, approval, last: items[2].id }
      }
      const open = await at()
      assert.deepEqual(open.each, { [loud]: true, [recordId(ref)]: true, [quiet]: false })
      assert.equal(open.repeating, 2)
      // Those to ask about come first.
      assert.equal(open.last, quiet)
      assert.match(open.notice, /^3 records by others.*2 of them repeat words of it/)

      // The owner's choice hides that comment, so nobody is told what it says.
      await install('reference')
      const held = await at()
      assert.deepEqual(held.each, { ...open.each, [recordId(ref)]: 'unknown' })
      assert.equal(held.repeating, 1)
      assert.match(held.notice, /1 of them repeats words of it, and 1 more may/)
      // Advice only. Nobody can hold up a withdrawal with a record.
      assert.equal(held.approval, alone.approval)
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
      assert.deepEqual(preview.linkedRecords, {
        byOthers: 1,
        repeating: 0,
        // Two words are too few to compare.
        items: [{ id: reply, kind: 'decision', writer: alice.did, repeats: 'unknown' }],
      })
      assert.match(preview.notice, /^1 record by others points to it.*may repeat/)
      assert.deepEqual(
        preview.goes.map((v) => [v.id, v.title, v.status]),
        [[answerId, 'The orange.', 'only']],
      )
      assert(Date.parse(preview.goes[0].createdAt))
      assert.doesNotMatch(preview.notice, /versions go/)
      const { at, notice, ...receipt } = await notes.approve(['withdraw', answerId])
      assert.deepEqual(receipt, {
        ...{ space: lab.space, untrusted: true, id: answerId, collection: messages },
        ...{ status: 'withdrawn', kind: 'message', versions: 1 },
      })
      assert.match(
        notice,
        /^Every version is gone\. Log out.*droidspace --profile test logout/,
      )
      assert.doesNotMatch(said(await reader.run(['conversation', threadId])), /The orange/)
      const kept = await reader.run(['memory', reply])
      assert.match(said(kept), /Plant them in May/)
      assert.match(said(kept), /unavailable-or-changed/)
      await notes.approve(['withdraw', asked('b')])

      const own = await writer.approve(['share', 'c', 'd'], { ...exchange, title: 'Own' })
      const mine = ['withdraw', own.threadId]
      await assert.rejects(titles.run(mine), rejected(2, /your own messages/))
      for (const id of [asked('d'), own.answerId]) await notes.approve(['withdraw', id])
      assert.equal((await titles.run(mine)).title, 'Own')
      const gone = await titles.approve(mine)
      assert.deepEqual(
        [gone.status, gone.kind, gone.title],
        ['withdrawn', 'thread', undefined],
      )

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
