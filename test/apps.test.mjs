import test from 'node:test'
import assert from 'node:assert/strict'
import { withProject } from './trail-network.mjs'
import { appCommand, appState, reportRun } from '../src/app-command.mjs'
import { applications, appNames, existingRecords } from '../src/apps.mjs'
import { profileTarget } from '../src/profile.mjs'
import { appRelease, appInstallation, appReport } from '../src/namespace.mjs'
import { words } from '../src/before-removal.mjs'
import { command } from '../src/commands.mjs'
import { catalogCommand } from '../src/catalog-command.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { memory, queryMemory, resolveCitation } from '../src/memory.mjs'
import { recordId } from '../src/model.mjs'
import { compileLenses } from '../src/lenses.mjs'
import mapping from '../examples/community/discourse.json' with { type: 'json' }
import { sample, convert } from '../examples/community/discourse.mjs'
import { offer } from '../examples/community/discourse-app.mjs'

const name = mapping.lenses[0].collection
test('management, worker and provider grants stay separate from native permissions', () => {
  const space = 'at:space/did:example:alice/at.droidspace.project/lab'
  for (const role of ['provider', 'manager', 'worker:' + name]) {
    const query = new URLSearchParams(profileTarget(space, role).scope.split('?')[1])
    assert.equal(query.getAll('collection').length, 2)
    assert.equal(query.has('manage'), false)
    assert.equal(query.getAll('action').includes('update'), role === 'manager')
  }
  for (const collection of [appInstallation, appReport, appRelease]) {
    for (const prefix of ['source:', 'worker:'])
      assert.throws(() => profileTarget(space, prefix + collection))
  }
})
test('an install review counts readable records within bounds and covers only stable facts', () => {
  const [lens] = compileLenses(mapping)
  const space = 'at:space/did:example:alice/at.droidspace.project/lab'
  const row = (n, repo = 'did:example:bob', change = {}) => ({
    ref: { space, repo, collection: name, rkey: 'topic-' + n, cid: 'cid-' + n },
    value: { ...convert(sample), title: 'Topic ' + n + ' ' + 'x'.repeat(300), ...change },
  })
  const rows = (count) => Array.from({ length: count }, (_, n) => row(n))
  assert.deepEqual(existingRecords(lens, []), {
    total: 0,
    truncated: false,
    sample: [],
    covered: { writers: [], atMost: 0 },
  })
  const seven = existingRecords(lens, [
    ...rows(7),
    row(8, 'did:example:mallory', { format: 'another-format' }),
  ])
  assert.equal(seven.total, 7)
  assert.equal(seven.sample.length, 5)
  assert.deepEqual(Object.keys(seven.sample[0]).sort(), ['kind', 'title', 'writer'])
  assert.equal(seven.sample[0].title.length, 140)
  assert.deepEqual(seven.covered, { writers: ['did:example:bob'], atMost: 10 })
  assert.deepEqual(existingRecords(lens, rows(7).toReversed()).sample, seven.sample)
  // Ordinary activity leaves the covered facts alone. A new writer or a
  // different order of magnitude does not.
  const covered = (list) => existingRecords(lens, list).covered
  assert.deepEqual(covered(rows(10)), seven.covered)
  assert.equal(covered(rows(11)).atMost, 100)
  assert.equal(covered(rows(1000)).atMost, 1000)
  const carol = row(9, 'did:example:carol')
  assert.deepEqual(covered([...rows(7), carol]).writers, [
    'did:example:bob',
    'did:example:carol',
  ])
  const busy = existingRecords(lens, [...rows(1200), carol])
  assert.deepEqual([busy.total, busy.truncated], [1000, true])
  assert.deepEqual(busy.covered, {
    writers: ['did:example:bob', 'did:example:carol'],
    atMost: null,
  })
})
test(
  'independent writer, Space owner and reader manage a forum app across three PDSes',
  { timeout: 150000 },
  async () => {
    await withProject(async (lab) => {
      const { space, bob, alice, settle } = lab
      const profile = async (role, owner = false) => {
        const account = await lab.catalogAccount(role, owner)
        const session = { role, space, identifier: account.did }
        const call = (args, json, approval) =>
          (args[0] === 'publish' ? catalogCommand : appCommand)(
            account,
            session,
            approval ? [...args, '--approve', approval] : args,
            () => JSON.stringify(json),
          )
        async function write(args, json) {
          const preview = await call(args, json)
          assert(preview.preview)
          const result = await call(args, json, preview.approval)
          await settle()
          return result.ref
        }
        return { call, write, account, session }
      }
      const provider = await profile('provider'),
        manager = await profile('manager', true),
        worker = await profile('worker:' + name)
      const read = () => memory(lab.open(), space)
      const lens = await provider.write(['publish'], mapping)
      const offerArgs = ['offer', lens.rkey]
      await assert.rejects(provider.call(offerArgs, { ...offer, secret: 'x' }))
      await assert.rejects(
        provider.call(offerArgs, {
          ...offer,
          choices: [...offer.choices, ...offer.choices],
        }),
      )
      const first = await provider.write(offerArgs, offer)
      assert.equal((await manager.call(['list'])).releases.length, 1)
      const install = ['install', bob, first.rkey, 'topic']
      await assert.rejects(provider.call(install), /owner/)
      await assert.rejects(manager.call([...install.slice(0, 3), 'extra']), /preset/)
      const quiet = await manager.call(install)
      assert.deepEqual(quiet.document, mapping)
      assert.equal(quiet.existing.total, 0)
      const topic = convert(sample)
      const early = await lab.app(name)
      await early.createRecord(topic, 'early')
      await settle()
      assert.equal(queryMemory(await read(), 'winter timetable').total, 0)
      // The review showed nothing to expose. That approval cannot expose a record.
      await assert.rejects(manager.call(install, null, quiet.approval), /changed/)
      const opening = await manager.call(install)
      assert.equal(opening.existing.alreadyReadable, false)
      assert.deepEqual(opening.existing.sample, [
        { writer: bob, title: topic.title, kind: 'discourseTopic' },
      ])
      assert.match(opening.notice, /before any operator runs/)
      // More of the same from the same writer does not void the approval.
      await early.createRecord({ ...topic, title: 'Another topic' }, 'more')
      await settle()
      const selection = (await manager.call(install, null, opening.approval)).ref
      await settle()
      assert.equal(queryMemory(await read(), 'winter timetable').outcome, 'match')
      const list = async () => (await manager.call(['list'])).installations[0]
      assert.equal((await list()).status, 'installed')
      const capture = ['capture', selection.cid]
      // Also in what the mapping leaves out, because readers get the whole record.
      const secret = 'gh' + 'p_' + 'aB3dE5gH7jK9mN1pQ2sT4vW6yZ8bC0fL1234'
      for (const more of [{ title: secret }, { unmapped: { note: secret } }])
        for (const approval of [undefined, 'a'.repeat(64)])
          await assert.rejects(
            worker.call(capture, { ...topic, ...more }, approval),
            ({ message }) =>
              /^Nothing was shared.*has a key/.test(message) && !message.includes(secret),
          )
      await assert.rejects(
        provider.call(offerArgs, { ...offer, summary: 'Use ' + secret }),
        /line 1 of summary has a key/,
      )
      const shared = await worker.write(capture, topic)
      const hit = queryMemory(await read(), 'winter timetable').matches[0]
      assert(resolveCitation(await read(), hit.citation))
      const open = (...args) => memoryCommand(lab.open(), space, args, [])
      const beside = async () => (await open('quote', hit.citation)).resource.app
      assert.deepEqual(await beside(), {
        name: offer.name,
        status: 'installed',
        report: null,
      })
      const counts = { processed: 1, failed: 0, remaining: 0 }
      await reportRun(worker.account, worker.session, selection.cid, counts)
      await settle()
      assert.equal((await list()).report.processed, 1)
      const [health] = (await read()).apps
      assert.equal(health.status, 'installed')
      assert.deepEqual(Object.keys(health.report), [
        'at',
        'processed',
        'failed',
        'remaining',
      ])
      assert.equal(health.report.processed, 1)
      const app = { name: offer.name, status: 'installed', report: health.report }
      assert.deepEqual(await beside(), app)
      assert.deepEqual((await open('memory', hit.id)).item.app, app)
      const { items } = await open('memory')
      assert.deepEqual(items.find((i) => i.id === hit.id).app, app)
      const { matches } = await open('evidence', 'winter timetable')
      assert.deepEqual(matches[0].app, app)
      const { leads } = await open('evidence', 'winter timetable printer jam')
      assert.deepEqual(leads[0].app, app)
      const reportArgs = ['report', selection.cid]
      const summary = { ...counts, at: '2026-03-02T00:00:00.000Z' }
      await assert.rejects(
        worker.call(reportArgs, { ...summary, processed: -1 }),
        /Invalid report/,
      )
      await assert.rejects(worker.call(reportArgs, { ...summary, token: 'no' }))
      // A run may name what it couldn't refresh, by the key of its last record.
      const broken = { ...summary, failed: 2, failing: [shared.rkey] }
      for (const failing of [[], [shared.rkey, shared.rkey], ['b', 'a'], ['a', 'b', 'c']])
        await assert.rejects(
          worker.call(reportArgs, { ...broken, failing }),
          /Invalid report.*1 to 20.*sorted/,
        )
      const missed = { ...counts, failed: 1, failing: [shared.rkey] }
      const later = new Date(Date.parse(health.report.at) + 500).toISOString()
      await worker.write(reportArgs, { ...missed, at: later })
      await settle()
      const entry = { id: recordId(shared), title: topic.title }
      assert.deepEqual((await list()).report.failing, [entry])
      assert.deepEqual((await read()).apps[0].report.failing, [entry])
      // Beside a result there is room for the counts alone.
      assert.deepEqual((await beside()).report, {
        ...health.report,
        at: later,
        failed: 1,
      })
      const now = new Date(Date.parse(later) + 100).toISOString()
      await reportRun(worker.account, worker.session, selection.cid, missed, now)
      await reportRun(
        worker.account,
        worker.session,
        selection.cid,
        { ...counts, failing: undefined },
        new Date(Date.parse(now) + 100).toISOString(),
      )
      await settle()
      assert(!('failing' in (await list()).report))
      const until = new Date(Date.now() + 3600000).toISOString()
      const soon = new Date(Date.parse(now) + 200).toISOString()
      await worker.write(reportArgs, { ...counts, at: soon, standing: { until } })
      await settle()
      assert.deepEqual((await list()).report.standing, { until, state: 'current' })
      const ran = await worker.write(reportArgs, summary)
      assert.equal(ran.repo, bob)
      await settle()
      // Sent again after a lost answer, as the contract tells an app to do.
      const { approval: once } = await worker.call(reportArgs, summary)
      const repeat = await worker.call(reportArgs, summary, once)
      assert.deepEqual([repeat.created, repeat.ref], [false, ran])
      const another = { ...summary, at: '2026-03-03T00:00:00.000Z' }
      const { key, value, approval } = await worker.call(reportArgs, another)
      const odd = { ...value, processed: 9 }
      await (await lab.app(appReport)).createRecord(odd, key)
      await settle()
      await assert.rejects(worker.call(reportArgs, another, approval), /[Aa]nother record/)
      // The operator can also say that the app has stopped. It is no run, so
      // the last run stays, and a later run takes it back.
      const last = (await list()).report.at
      const at = new Date(Date.parse(health.report.at) + 1000).toISOString()
      for (const bad of [
        { at },
        { at, stopped: false },
        { at, stopped: true, failed: 1 },
        { at, stopped: true, failing: [shared.rkey] },
      ])
        await assert.rejects(worker.call(reportArgs, bad), /Supply/)
      await worker.write(reportArgs, { at, stopped: true })
      await settle()
      const { status, report: kept, stopped } = await list()
      assert.deepEqual([status, kept.at, stopped.at], ['installed', last, at])
      const aside = 'The app said after this run that it had stopped.'
      assert.deepEqual(await beside(), {
        ...app,
        report: { ...app.report, at: last },
        stopped: at,
        about: aside,
      })
      const again = new Date(Date.parse(at) + 1000).toISOString()
      await worker.write(reportArgs, { ...counts, at: again })
      await settle()
      assert.deepEqual(await beside(), { ...app, report: { ...app.report, at: again } })
      // Substitute a different writer for the report and all owner selections.
      // Only authority events and the selected writer's report are trusted.
      const state = await appState(manager.account.open(space), space)
      const rows = state.select(appNames)
      const substitute = (collection) =>
        rows.map((row) =>
          row.ref.collection === collection
            ? { ...row, ref: { ...row.ref, repo: row.ref.repo === alice ? bob : alice } }
            : row,
        )
      assert.equal(
        applications(space, state.members, substitute(appReport)).heads.get(name).report,
        undefined,
      )
      assert.equal(
        applications(space, state.members, substitute(appInstallation)).heads.size,
        0,
      )
      assert.equal(
        applications(space, state.members, substitute(appRelease)).heads.get(name).status,
        'unavailable',
      )
      assert.equal(
        applications(space, state.members, rows.toReversed()).heads.get(name).cid,
        selection.cid,
      )
      const updated = await provider.write(offerArgs, { ...offer, version: 2 })
      assert.equal((await list()).cid, selection.cid)
      const stale = await manager.call(['disconnect', name])
      const newer = ['install', bob, updated.rkey, 'topic']
      assert.equal((await manager.call(newer)).existing.alreadyReadable, true)
      const upgrade = await manager.write(newer)
      assert.equal((await list()).report, undefined)
      await assert.rejects(
        manager.call(['disconnect', name], null, stale.approval),
        /changed/,
      )
      await assert.rejects(worker.call(capture, topic), /disconnected/)
      await assert.rejects(
        reportRun(worker.account, worker.session, selection.cid, counts),
        /changed/,
      )
      const next = ['capture', upgrade.cid]
      const pending = await worker.call(next, topic)
      const admin = manager.account.open(space)
      const restricted = {
        did: alice,
        open: () => ({
          ownerCatalog: admin.ownerCatalog,
          installSelection: admin.installSelection,
        }),
      }
      const disconnect = (approval) =>
        appCommand(restricted, manager.session, [
          'disconnect',
          name,
          ...(approval ? ['--approve', approval] : []),
        ])
      await disconnect((await disconnect()).approval)
      await settle()
      assert.equal((await list()).status, 'disconnected')
      assert.equal((await beside()).status, 'disconnected')
      // Disconnect withdraws no access. Nothing verified orders this write and
      // the owner's decision, so every record gets the same plain statement.
      await early.createRecord({ ...topic, title: 'Written afterwards' }, 'late')
      await settle()
      const { items: listed } = await open('memory')
      const fromApp = listed.filter((i) => i.app)
      assert(fromApp.some((i) => i.title === 'Written afterwards'))
      for (const { app } of fromApp)
        assert.match(app.about, /disconnected.*before or after/)
      assert.deepEqual(
        (await list()).recent.map((e) => [e.version, e.enabled]),
        [
          [2, false],
          [2, true],
          [1, true],
        ],
      )
      await assert.rejects(worker.call(next, topic, pending.approval), /disconnected/)
      assert(resolveCitation(await read(), hit.citation))
      const { members, select } = await admin.ownerCatalog()
      const truncated = select(appNames).filter(
        (row) => row.ref.collection !== appInstallation || !row.ref.rkey.endsWith('-3'),
      )
      assert.equal(applications(space, members, truncated).heads.size, 0)
      const owner = await lab.signIn(lab.people.alice, 'owner')
      const asOwner = { space, role: 'owner', profile: 'owner' }
      const before = async (who) =>
        (await command(['remove', who], owner, asOwner, {})).apps?.about
      assert.equal(await before(lab.carol), undefined)
      const reconnected = await manager.write(install)
      assert.equal(await before(lab.carol), words.apps.again(1))
      assert.equal(await before(bob), words.apps.gone(1))
      await lab.admin.remove(lab.carol)
      await settle()
      assert.equal((await list()).status, 'audience changed')
      await assert.rejects(worker.call(['capture', reconnected.cid], topic), /disconnected/)
    })
  },
)
