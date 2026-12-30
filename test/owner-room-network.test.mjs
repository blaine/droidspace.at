// The same as in owner-room.test.mjs, with the real limits on disposable servers.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createSafeFetch } from '@atproto-labs/fetch-node'
import { lexicons } from '@atproto/lex-space'
import { exitCode, explain } from '../src/dispatch.mjs'
import { appReport } from '../src/namespace.mjs'
import { reportKey } from '../src/apps.mjs'
import { version, withApp } from './app-space.mjs'
import { collection, issue } from './limited.mjs'

const MiB = 1024 * 1024
const failing = (run) =>
  run.then(
    () => assert.fail('It worked.'),
    (error) => [exitCode(error), explain(error)],
  )

test('an owner over the limit brings the Space back', { timeout: 1200000 }, async (t) => {
  await withApp(async ({ lab, as, capture, installation }) => {
    const { people, settle } = lab
    const { alice, bob, carol } = people
    await capture(version(1))
    const app = await installation()
    // Like the production sign-in, take at most 32 MiB in one answer. A sign-in that bb
    // paired takes no more from its own server either.
    const guarded = createSafeFetch({ ssrfProtection: false, responseMaxSize: 32 * MiB })
    const far = (url, init) => guarded(url, { ...init, redirect: 'error' })
    t.after(() => guarded[Symbol.asyncDispose]())
    const reader = await as(bob, 'reader', undefined, { fetch: far })
    const removed = await as(carol, 'reader', undefined, { fetch: far })
    const native = await as(alice, 'owner', undefined, { fetch: far })
    const paired = await as(alice, 'writer', undefined, { fetch: far, own: far })
    const taker = await as(alice, `withdraw:${collection}`, undefined, {
      fetch: far,
      own: far,
    })
    await native.approve(['remove', carol.did])
    const denied = await failing(removed.run(['members']))

    // The owner's own app, which writes with another program and so passes our limit.
    const raw = await lab.app(collection, ['create'], alice)
    const { create } = lexicons.com.atproto.space.applyWrites
    const day = (n) => new Date(Date.UTC(2025, 0, 1) + n * 86400000).toISOString()
    const long = (id, title, count) =>
      Array.from({ length: count }, (_, n) =>
        create.$build({
          collection,
          rkey: id + '-' + n,
          value: issue({
            ...{ id, title: title + ' ' + n, updatedAt: day(n), comments: [], reviews: [] },
            bodies: [{ id: 'b1', text: 'x'.repeat(60000), authorId: 'U_ada' }],
          }),
        }),
      )
    const fill = async (rows) => {
      const send = async () => {
        while (rows.length) await raw.applyWrites(() => rows.splice(0, 15))
      }
      await Promise.all([send(), send(), send()])
      await settle()
    }
    await fill(long('PLOVER', 'Plover', 435))
    const exchange = { title: 'Costs', prompt: 'How much?', reply: 'See the draft.' }
    const [code, text] = await failing(native.run(['share', 'a', 'b'], exchange))
    assert.equal(code, 2)
    assert.match(text, /Nothing was shared.*droidspace withdraw list/)
    // Readers still get everything, and the owner can still change who they are.
    assert.equal((await reader.run(['memory'])).incomplete, undefined)
    await native.approve(['grant', carol.did, 'reader'])
    await native.approve(['remove', carol.did])

    // The owner's account runs an app too, which reports every five minutes.
    const reporting = await lab.app(appReport, ['create'], alice)
    const ran = Array.from({ length: 251 }, (_, n) => {
      const at = new Date(Date.UTC(2026, 0, 1) + n * 300000).toISOString()
      const counts = { processed: 1, failed: 0, remaining: 0 }
      const value = { $type: appReport, space: lab.space, installation: app, at, ...counts }
      return create.$build({ collection: appReport, rkey: reportKey(value), value })
    })
    while (ran.length) await reporting.applyWrites(() => ran.splice(0, 200))
    await fill(long('HERON', 'Heron', 150))
    for (const { run } of [reader, paired]) {
      const [code, text] = await failing(run(['memory']))
      assert.equal(code, 2)
      assert.match(text, /nobody can read this Space now/)
      assert.match(text, run === paired.run ? /You own it/ : /Only its owner can/)
    }
    // Somebody without access learns nothing new.
    assert.deepEqual(await failing(removed.run(['members'])), denied)

    const { items, writer, reports } = await paired.run(['withdraw', 'list'])
    assert.equal(writer, alice.did)
    // Old reports can go while the Space is stopped.
    assert.equal(reports.records, 250)
    const pruner = await as(alice, 'withdraw:reports', undefined, { fetch: far, own: far })
    const gone = await pruner.approve(['withdraw', 'reports'])
    assert.deepEqual([gone.status, gone.reports, gone.keeps], ['withdrawn', 250, 1])
    assert.equal((await paired.run(['withdraw', 'list'])).reports, undefined)
    const [plover, heron] = items
    assert.deepEqual(
      [plover, heron].map((i) => [i.title, i.versions]),
      [
        ['Plover 434', 435],
        ['Heron 149', 150],
      ],
    )
    const args = ['withdraw', heron.id]
    const preview = await taker.run(args)
    assert.deepEqual([preview.versions, preview.linked], [150, 'unknown'])
    assert.deepEqual(
      preview.audience.map(([did]) => did).sort(),
      [alice.did, bob.did].sort(),
    )
    assert.equal((await taker.approve(args)).status, 'withdrawn')

    const after = await reader.run(['memory'])
    assert.equal(after.incomplete, undefined)
    assert(after.items.some((i) => i.title === 'Plover 434'))
    assert(after.items.every((i) => !i.title.startsWith('Heron')))
    // Readers are back, but the reserve isn't.
    const { tooMuch, noNewShares } = await paired.run(['withdraw', 'list'])
    assert.equal(tooMuch, undefined)
    assert(noNewShares.bytes > 0)
  })
})
