// The owner approves an app for the people who can read the Space then. After any change of
// them the app shares nothing until the owner reviews it again. Whoever sees that has to
// learn what it means and who can do something about it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { command } from '../src/commands.mjs'
import { dispatch } from '../src/dispatch.mjs'
import { memory } from '../src/memory.mjs'
import { everything, issue, limitedSpace, mapping } from './limited.mjs'

const owner = 'did:web:project.example.org'
const [bob, carol] = ['did:web:bob.example.org', 'did:web:carol.example.org']
const space = `at:space/${owner}/at.droidspace.project/lab`

async function lab() {
  const s = limitedSpace(space, owner, [bob])
  const offered = await s.offer(await s.lens(bob, mapping()), [everything])
  await s.install(offered, everything.id)
  await s.record(bob, issue())
  const as = (did, role) => (args) =>
    dispatch(
      args,
      { did, open: () => s.project },
      { identifier: did, space, role },
      { lenses: async () => [] },
    )
  const read = as(bob, 'reader')
  const told = async () => ({
    listed: (await read(['apps', 'list'])).installations[0],
    inMemory: (await memory(s.project, space)).apps[0],
    beside: (await read(['search', 'breaker'])).matches[0].app,
  })
  return { ...s, offered, told, manage: as(owner, 'manager') }
}

test('an app that a change of access stops says so, and who can start it again', async () => {
  const s = await lab()
  for (const { status, about } of Object.values(await s.told()))
    assert.deepEqual([status, about], ['installed', undefined])

  s.members.push({ did: carol, read: true, write: false })
  const { listed, inMemory, beside } = await s.told()
  for (const { status, about } of [listed, inMemory, beside]) {
    assert.equal(status, 'audience changed')
    assert.match(about, /access.*changed after the owner approved this app/i)
    assert.match(about, /can share nothing new until the owner reviews it again/)
  }
  // It stands beside every record, so it is short.
  assert(beside.about.length < 200)
  assert.match(beside.about, /this record/)
  assert.equal(inMemory.about, listed.about)
  assert.match(listed.about, /automatic sharing.*again/i)
  const [, args] = /with a manager sign-in: droidspace ([^\n]+)$/.exec(listed.about)
  const review = await s.manage(args.split(' '))
  assert.equal(review.preview, true)
  assert.equal(review.value.choice, everything.id)

  // The same people as before need no review, and a review makes the change good.
  const added = s.members.pop()
  assert.equal((await s.told()).listed.status, 'installed')
  s.members.push(added)
  await s.install(s.offered, everything.id)
  assert.equal((await s.told()).listed.about, undefined)
})

test('the owner learns it before they change anybody’s access', async () => {
  const members = [
    { did: owner, read: true, write: true },
    { did: bob, read: true, write: true },
  ]
  const result = { snapshot: { space, records: [] }, revisions: new Map() }
  const project = { snapshot: async () => result, members: async () => members }
  const account = { did: owner, open: () => project }
  const session = { identifier: owner, space, role: 'owner' }
  for (const args of [
    ['grant', carol, 'reader'],
    ['remove', bob],
  ]) {
    const { notice } = await command(args, account, session, {})
    assert.match(notice, /no app can share anything new until you review it again/i)
    assert.match(notice, /droidspace apps list/)
    // An app goes with its operator. There is nothing left to review.
    assert.match(notice, /operator can no longer write can't be reviewed/)
    assert.match(notice, /operator's write access back, or another operator/)
  }
  const s = await lab()
  for (const gone of [
    () => (s.members.find((m) => m.did === bob).write = false),
    () => s.members.splice(1),
  ]) {
    gone()
    const session = { identifier: owner, space, role: 'reader' }
    const account = { did: owner, open: () => s.project }
    const listed = await dispatch(['apps', 'list'], account, session, {})
    assert.equal(listed.installations[0].status, 'unavailable')
  }
})
