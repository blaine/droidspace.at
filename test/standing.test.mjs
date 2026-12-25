// An app may say that it still shares by itself, until when to expect its next
// report, and from which project. A reader never takes that for more than it is.
import test from 'node:test'
import assert from 'node:assert/strict'
import { appCommand } from '../src/app-command.mjs'
import { offerKey, reportKey, validReport } from '../src/apps.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { memory } from '../src/memory.mjs'
import {
  collection,
  conversation,
  issue,
  limitedSpace,
  mapping,
  secret,
} from './limited.mjs'

const owner = 'did:web:project.example.org'
const [bob, carol] = ['did:web:bob.example.org', 'did:web:carol.example.org']
const space = `at:space/${owner}/at.droidspace.project/lab`
const at = '2026-01-02T00:00:00.000Z'
const hours = (n) => new Date(Date.parse(at) + n * 3600000).toISOString()
const naming = { ...conversation, id: 'naming', namesSource: true }
const quiet = { ...conversation, id: 'quiet' }
const base = {
  $type: 'at.droidspace.app.report',
  space,
  installation: 'bafyreigq4zsipbk5w3uqkbmh2w2633c7tcgwpwz5vcqxzfwqygw2jxa7ey',
  at,
  processed: 3,
  failed: 0,
  remaining: 0,
}
const standing = { until: hours(48), source: 'Ferry stops' }
async function installed(t, choice, now = hours(1)) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) })
  const s = limitedSpace(space, owner, [bob, carol])
  s.offered = await s.offer(await s.lens(bob, mapping()), [naming, quiet])
  await s.install(s.offered, choice)
  await s.record(bob, issue({ reviews: [] }), 'known')
  const account = { did: carol, open: () => s.project }
  const session = { identifier: carol, space, role: 'reader' }
  // Everything that a reader is given about the app, which has to agree.
  s.told = async () => {
    const listed = await appCommand(account, session, ['list'])
    const read = await memory(s.project, space)
    const found = await memoryCommand(s.project, space, ['search', 'breaker'], [])
    const [{ report, note }] = listed.installations
    assert.deepEqual(read.apps[0].report?.standing, report?.standing)
    assert.equal(read.apps[0].note, note)
    assert(!('standing' in (found.matches[0].app.report ?? {})))
    return { report, note, all: JSON.stringify([listed, read, found]) }
  }
  return s
}

test('a report may say how long to wait for the next one', () => {
  const says = (change) => validReport({ ...base, standing: { ...standing, ...change } })
  assert(says({}) && says({ source: undefined }) && says({ until: hours(14 * 24) }))
  for (const bad of [
    { until: undefined },
    { until: at },
    { until: hours(-1) },
    { until: hours(14 * 24 + 1) },
    { until: '2026-01-03' },
    { source: '' },
    { source: ' padded ' },
    { source: 'two\nlines' },
    { source: 'x'.repeat(201) },
    { source: 7 },
  ])
    assert.equal(says(bad), false, JSON.stringify(bad))
  assert.equal(validReport({ ...base, processed: 0, stopped: true, standing }), false)
  // The key covers it, in whatever order a store returns the parts.
  const key = reportKey({ ...base, standing })
  assert.notEqual(key, reportKey(base))
  assert.notEqual(key, reportKey({ ...base, standing: { until: hours(48) } }))
  const { until, source } = standing
  assert.equal(key, reportKey({ ...base, standing: { source, until } }))
})

test('a choice names the project only if it says so', async (t) => {
  const s = await installed(t, 'naming')
  await s.report(bob, { failed: 0, standing })
  const shown = { until: standing.until, state: 'current' }
  assert.deepEqual((await s.told()).report.standing, { ...shown, source: 'Ferry stops' })
  // A narrower choice is a new installation. The app reports the name anyway.
  await s.install(s.offered, 'quiet')
  assert.doesNotMatch((await s.told()).all, /Ferry/)
  await s.report(bob, { failed: 0, standing })
  const { report, all } = await s.told()
  assert.deepEqual(report.standing, { ...shown, heldBack: ['source'] })
  assert.doesNotMatch(all, /Ferry/)
})

test('silence is overdue, and a clock that disagrees is unclear', async (t) => {
  const s = await installed(t, 'naming')
  await s.report(bob, { failed: 0, standing })
  const state = async (now) => {
    t.mock.timers.setTime(Date.parse(now))
    return (await s.told()).report.standing.state
  }
  assert.equal(await state(hours(47)), 'current')
  assert.equal(await state(hours(48)), 'overdue')
  assert.equal(await state(hours(24 * 365)), 'overdue')
  // A few minutes between two clocks are normal.
  assert.equal(await state(hours(-0.05)), 'current')
  assert.equal(await state(hours(-1)), 'unclear')
})

test('nothing makes an app that stopped or was disconnected look active', async (t) => {
  const s = await installed(t, 'naming')
  await s.report(bob, { failed: 0, standing })
  const stop = { processed: 0, failed: 0, remaining: 0, stopped: true }
  await s.report(bob, { ...stop, at: hours(0.5) })
  assert(!('standing' in (await s.told()).report))
  // A later run takes the stop back.
  await s.report(bob, { failed: 0, at: hours(0.6), standing })
  assert.equal((await s.told()).report.standing.state, 'current')
  // Someone joined, so the app has to be reviewed again before it can share.
  s.members.push({ did: 'did:web:dan.example.org', read: true, write: false })
  assert(!('standing' in (await s.told()).report))
  s.members.pop()
  await s.disconnect()
  const { report } = await s.told()
  assert.equal(report.ended, true)
  assert(!('standing' in report))
})

test('a report with an unknown part counts, and says so without showing it', async (t) => {
  const s = await installed(t, 'naming')
  await s.report(bob, { failed: 0 })
  assert(!('note' in (await s.told())) || (await s.told()).note === undefined)
  for (const [n, extra] of [
    { [secret.split(' ')[0]]: { text: secret } },
    { standing: { ...standing, more: secret } },
  ].entries()) {
    await s.report(bob, { failed: 0, processed: 9, at: hours(0.1 * (n + 1)), ...extra })
    const { report, note, all } = await s.told()
    assert.equal(report.processed, 9)
    assert.equal(report.at, hours(0.1 * (n + 1)))
    assert.match(note, /part that this version .*can't show/)
    assert.doesNotMatch(all, /quagmire|falsified/i)
  }
  // It is no way around the rules for the parts that are known.
  const future = { ...base, future: 1 }
  assert(validReport(future))
  assert.notEqual(reportKey(future), reportKey(base))
  for (const bad of [
    { failed: -1 },
    { failing: ['b', 'a'] },
    { standing: { until: at } },
    { at: 'today' },
  ])
    assert.equal(validReport({ ...future, ...bad }), false)
  // An unknown part of an offer could be a limit, so that offer is refused.
  const { value } = s.offered
  assert.equal(offerKey({ ...value, future: 1 }), null)
  assert.equal(offerKey({ ...value, choices: [{ ...quiet, future: 1 }] }), null)
  for (const namesSource of [false, 'yes', undefined])
    assert.equal(offerKey({ ...value, choices: [{ ...quiet, namesSource }] }), null)
})

test('an app sends it with a run, and a name only if the choice lets it', async (t) => {
  const s = await installed(t, 'naming')
  const account = { did: bob, open: () => s.project }
  const send = async (summary) => {
    const list = await appCommand(account, { ...session, role: 'reader' }, ['list'])
    const [{ cid }] = list.installations
    const input = async () => JSON.stringify(summary)
    return appCommand(account, session, ['report', cid], input)
  }
  const session = { identifier: bob, space, role: 'worker:' + collection }
  const run = { at, processed: 3, failed: 0, remaining: 0 }
  // The operator sees every word of it before it is sent.
  assert.deepEqual((await send({ ...run, standing })).value.standing, standing)
  const { until } = standing
  for (const bad of [
    { until: at },
    { until: hours(15 * 24) },
    { source: 'Ferry stops' },
    { until, source: '' },
    { until, more: 'x' },
    null,
    'yes',
  ])
    await assert.rejects(send({ ...run, standing: bad }), /Invalid report.*standing/)
  await assert.rejects(send({ at, stopped: true, standing }), /Supply/)

  await s.install(s.offered, 'quiet')
  await assert.rejects(send({ ...run, standing }), (error) => {
    assert.match(error.message, /choice doesn't let the app name its source/)
    assert.doesNotMatch(error.message, /Ferry/)
    return true
  })
  assert.deepEqual((await send({ ...run, standing: { until } })).value.standing, { until })
})
