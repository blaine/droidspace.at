// Whoever ran an app takes back its old reports, on disposable servers. Readers see the same
// of the app afterwards.
import test from 'node:test'
import assert from 'node:assert/strict'
import { lexicons } from '@atproto/lex-space'
import { reportKey } from '../src/apps.mjs'
import { exitCode, explain } from '../src/dispatch.mjs'
import { appReport, collectionsForType, namespace } from '../src/namespace.mjs'
import { profileTarget } from '../src/profile.mjs'
import { withApp } from './app-space.mjs'
import { collection } from './limited.mjs'

const rejected = (code, text) => (error) => {
  assert.equal(exitCode(error), code, explain(error))
  assert.match(explain(error), text)
  return true
}
const time = (n) => new Date(Date.UTC(2026, 0, 1) + n * 300000).toISOString()

test('only its own sign-in can take back reports, and nothing else', () => {
  const space = 'at:space/did:example:alice/at.droidspace.project/lab'
  const query = (role) =>
    new URLSearchParams(profileTarget(space, role).scope.split('?')[1])
  const params = query('withdraw:reports')
  assert.deepEqual(params.getAll('collection'), [appReport])
  assert.deepEqual(params.getAll('action'), ['read', 'delete'])
  assert.equal(params.has('manage'), false)
  // The sign-in that an app has, and those that withdraw anything else.
  assert(
    !query('worker:' + collection)
      .getAll('action')
      .includes('delete'),
  )
  for (const name of [collection, ...collectionsForType(namespace)])
    assert(
      !query('withdraw:' + name)
        .getAll('collection')
        .includes(appReport),
    )
})

test('old reports go, and apps list stays the same', { timeout: 480000 }, async () => {
  await withApp(async ({ lab, as, install, installation, worker, reader }) => {
    const { space, people, settle } = lab
    const { alice, bob } = people
    const { create } = lexicons.com.atproto.space.applyWrites
    const counts = { processed: 3, failed: 0, remaining: 0 }
    const report = (installation, at, change = counts) => {
      const value = { $type: appReport, space, installation, at: time(at), ...change }
      return { rkey: reportKey(value), value }
    }
    const raws = new Map()
    const put = async (person, rows) => {
      if (!raws.has(person)) raws.set(person, await lab.app(appReport, ['create'], person))
      const all = rows.map((row) => create.$build({ collection: appReport, ...row }))
      while (all.length) await raws.get(person).applyWrites(() => all.splice(0, 200))
      await settle()
    }
    const range = (from, to) => Array.from({ length: to - from }, (_, i) => from + i)
    const stop = { processed: 0, failed: 0, remaining: 0, stopped: true }

    // Two installations, each with runs and stops. In the second, the app came back after
    // its newest stop.
    const first = await installation()
    await put(bob, [
      ...range(0, 120).map((n) => report(first, n)),
      ...[50, 130].map((n) => report(first, n, stop)),
    ])
    await install('reference')
    const second = await installation()
    assert.notEqual(first, second)
    await put(bob, [
      ...range(200, 520).map((n) => report(second, n)),
      ...[210, 220].map((n) => report(second, n, stop)),
    ])
    // Another client wrote this under a key that doesn't fit, so readers count it as invalid.
    const odd = { ...report(second, 900), rkey: 'odd' }
    await put(bob, [odd])
    // Somebody else's are not the account's own.
    await put(alice, [report(second, 1), report(second, 2)])

    const taker = await as(bob, 'withdraw:reports')
    const args = ['withdraw', 'reports']
    const shown = () => reader.run(['apps', 'list'])
    const before = await shown()
    assert.equal(before.installations[0].report.at, time(519))

    const preview = await taker.run(args)
    assert.deepEqual(
      [preview.reports, preview.keeps, preview.unknown, preview.from, preview.to],
      [120 + 2 + 320 + 2 - 4, 4, 1, time(0), time(518)],
    )
    assert(preview.bytes > preview.reports * 250)
    assert.match(preview.notice, /newest run and the newest stop of each installation stay/)
    const approve = (approval, by = undefined) =>
      taker.run([...args, '--approve', approval], undefined, by)

    // No other sign-in can, least of all the one that an app has.
    for (const role of ['worker:' + collection, 'withdraw:' + collection, 'reader']) {
      const { run } = role.startsWith('worker') ? worker : await as(bob, role)
      const denied = rejected(2, /Only a sign-in with the role withdraw:reports/)
      await assert.rejects(run(args), denied)
      await assert.rejects(run([...args, '--approve', preview.approval]), denied)
    }
    // This sign-in takes back no single record, or apps list could change.
    await assert.rejects(taker.run(['withdraw', '0'.repeat(64)]), rejected(2, /only old/))
    await assert.rejects(
      approve('0'.repeat(64)),
      rejected(2, /Review the withdrawal again/),
    )
    assert.deepEqual(await shown(), before)

    // The app goes on meanwhile. The server stops after the first of three writes.
    await put(bob, [report(second, 520), report(second, 521)])
    const running = await shown()
    let writes = 0
    const cut = await as(bob, 'withdraw:reports', undefined, {
      own: (url, init) =>
        String(url?.url ?? url).includes('applyWrites') && ++writes > 1
          ? Promise.reject(Error('gone'))
          : fetch(url, init),
    })
    const halfway = cut.run([...args, '--approve', preview.approval])
    await assert.rejects(halfway, rejected(1, /droidspace withdraw reports again/))
    await settle()
    assert.deepEqual(await shown(), running)
    const rest = await taker.run(args)
    assert(rest.reports > 200 && rest.reports < 442, rest.reports)

    const headers = { 'retry-after': '120' }
    const busy = () =>
      Response.json({ error: 'RateLimitExceeded' }, { status: 429, headers })
    const limited = await as(bob, 'withdraw:reports', undefined, {
      own: async (url, init) =>
        String(url?.url ?? url).includes('applyWrites') ? busy() : fetch(url, init),
    })
    await assert.rejects(
      limited.run([...args, '--approve', rest.approval]),
      rejected(
        1,
        /takes no more requests.*about 2 minutes.*can't share anything.*withdraw reports again/,
      ),
    )

    // After each write, a server says how much it still allows. The command leaves a fifth
    // of that to the app, and stops here after two of three writes.
    let remaining = 1500
    const careful = await as(bob, 'withdraw:reports', undefined, {
      own: async (url, init) => {
        const response = await fetch(url, init)
        if (!String(url?.url ?? url).includes('applyWrites')) return response
        const headers = new Headers(response.headers)
        headers.set('RateLimit-Limit', '5000')
        headers.set('RateLimit-Remaining', String((remaining -= 200)))
        headers.set('RateLimit-Reset', String(Math.floor(Date.now() / 1000) + 5 * 3600))
        return new Response(response.body, { status: response.status, headers })
      },
    })
    const part = await careful.run([...args, '--approve', rest.approval])
    await settle()
    assert.equal(part.status, 'withdrawn')
    assert.deepEqual([part.reports, part.left], [rest.reports - 200, 200])
    assert.match(part.notice, /room for.*Wait about 5 hours.*withdraw reports again/)
    assert.deepEqual(await shown(), running)
    const last = await taker.run(args)
    assert.equal(last.reports, 200)

    const done = await approve(last.approval)
    await settle()
    assert.deepEqual([done.status, done.reports, done.keeps], ['withdrawn', 200, 4])
    assert.match(done.notice, /Log out.*droidspace --profile test logout/)
    assert.deepEqual(await shown(), running)
    const nothing = await taker.run(args)
    assert.deepEqual([nothing.status, 'approval' in nothing], ['nothing-left', false])
    assert.match(nothing.notice, /1 of your reports is invalid.*stays.*can't be taken back/)
    const { collections } = await taker.run(['withdraw', 'list'])
    assert.equal(collections.find((c) => c.collection === appReport).records, 5)
    const alices = await (await as(alice, 'reader')).run(['withdraw', 'list'])
    assert.equal(alices.collections.find((c) => c.collection === appReport).records, 2)
  })
})
