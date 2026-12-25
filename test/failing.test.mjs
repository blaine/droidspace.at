// A run says which shared records it couldn't refresh. It names them by key, and
// a reader sees what the owner's choice shows of them.
import test from 'node:test'
import assert from 'node:assert/strict'
import { appCommand } from '../src/app-command.mjs'
import { reportKey, validReport } from '../src/apps.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { memory } from '../src/memory.mjs'
import { recordId } from '../src/model.mjs'
import {
  conversation,
  everything,
  issue,
  limitedSpace,
  mapping,
  secret,
} from './limited.mjs'

const owner = 'did:web:project.example.org'
const [bob, carol] = ['did:web:bob.example.org', 'did:web:carol.example.org']
const space = `at:space/${owner}/at.droidspace.project/lab`
const base = {
  $type: 'at.droidspace.app.report',
  space,
  installation: 'bafyreigq4zsipbk5w3uqkbmh2w2633c7tcgwpwz5vcqxzfwqygw2jxa7ey',
  at: '2026-01-02T00:00:00.000Z',
  processed: 3,
  failed: 2,
  remaining: 0,
}
async function installed() {
  const s = limitedSpace(space, owner, [bob, carol])
  const offer = await s.offer(await s.lens(bob, mapping()), [conversation, everything])
  await s.install(offer, 'conversation')
  const account = { did: carol, open: () => s.project }
  const session = { identifier: carol, space, role: 'reader' }
  // The owner's list and the status in project memory have to agree.
  s.reported = async () => {
    const [{ report }] = (await appCommand(account, session, ['list'])).installations
    const [app] = (await memory(s.project, space)).apps
    assert.deepEqual(app.report.failing, report.failing)
    assert.equal(app.report.failed, report.failed)
    return report
  }
  return s
}

test('a report may name records, and keeps its key without', () => {
  assert.equal(
    reportKey(base),
    '613e54f29d522f455bf1bce4000785c737453dabf1b097b52b45c0d4d20b0f48',
  )
  const keys = (n) => Array.from({ length: n }, (_, i) => 'k' + String(i).padStart(2, '0'))
  const named = { ...base, failed: 40, failing: keys(20) }
  assert(validReport(base) && validReport(named))
  assert.notEqual(reportKey(named), reportKey({ ...base, failed: 40 }))
  assert.notEqual(reportKey(named), reportKey({ ...named, failing: keys(19) }))
  const stopped = { ...base, processed: 0, failed: 0, stopped: true }
  assert(validReport(stopped))
  for (const bad of [
    { ...named, failing: [] },
    { ...named, failing: keys(21) },
    { ...named, failing: ['a', 'a'] },
    { ...named, failing: ['b', 'a'] },
    { ...named, failing: ['a b'] },
    { ...named, failing: ['..'] },
    { ...named, failing: [1] },
    { ...named, failing: 'a' },
    { ...base, failed: 1, failing: keys(2) },
    { ...stopped, failing: ['a'] },
  ])
    assert.equal(validReport(bad), false, JSON.stringify(bad.failing))
})

test('a named failure reaches the owner, and only counts beside a result', async () => {
  const s = await installed()
  const { ref } = await s.record(bob, issue(), 'known')
  await s.report(bob, { failed: 4, failing: ['known', 'withdrawn'] })
  const report = await s.reported()
  const entry = { id: recordId(ref), title: 'Turbine stops at night' }
  assert.deepEqual(report.failing, [entry])
  assert.equal(report.failed, 4)
  const { matches } = await memoryCommand(s.project, space, ['search', 'breaker'], [])
  assert.equal(matches[0].app.report.failed, 4)
  assert(!('failing' in matches[0].app.report))
  // It stays with the last run after a disconnect.
  await s.disconnect()
  assert.deepEqual((await s.reported()).failing, [entry])
})

test('a key of another writer, collection or unreadable record gives nothing', async () => {
  const s = await installed()
  await s.record(carol, issue(), 'hers')
  await s.record(bob, issue({ format: 2 }), 'unreadable')
  const [lens] = s.select(['at.droidspace.lens.release'])
  const failing = ['hers', 'unreadable', ...(lens ? [lens.ref.rkey] : [])].sort()
  await s.report(bob, { failed: 5, failing })
  const report = await s.reported()
  assert(!('failing' in report))
  assert.equal(report.failed, 5)
  // Nor can another writer name anything for the app.
  await s.report(carol, { at: '2026-01-03T00:00:00.000Z', failing: ['hers'] })
  assert.equal((await s.reported()).at, base.at)
})

test('a named failure shows no title that the choice holds back', async () => {
  const s = await installed()
  await s.record(bob, issue({ title: secret }), 'titled')
  await s.report(bob, { failing: ['titled'] })
  const { failing } = await s.reported()
  assert.match(failing[0].title, /owner's choice holds .* back/)
  assert.doesNotMatch(JSON.stringify(failing), /quagmire|falsified/i)
})
