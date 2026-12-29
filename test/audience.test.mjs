// The owner approves an app for the people who can read the Space then. After any change of
// them the app shares nothing until the owner reviews it again. Whoever sees that has to
// learn what it means and who can do something about it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { words } from '../src/before-removal.mjs'
import { command } from '../src/commands.mjs'
import { dispatch } from '../src/dispatch.mjs'
import { memory } from '../src/memory.mjs'
import { appInstallation } from '../src/namespace.mjs'
import { everything, issue, limitedSpace, mapping } from './limited.mjs'

const owner = 'did:web:project.example.org'
const [bob, carol] = ['did:web:bob.example.org', 'did:web:carol.example.org']
const space = `at:space/${owner}/at.droidspace.project/lab`

// A Space whose owner can ask for the members too.
function withoutApps() {
  const s = limitedSpace(space, owner, [bob])
  s.project.members = async () => s.members
  s.project.membersAnd = async () => ({ members: s.members })
  s.project.snapshot = async () =>
    (await s.project.snapshotWithCollections([], () => [])).result
  return s
}
async function lab() {
  const s = withoutApps()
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

// What the owner sees before a change of access, in the command and on the page.
const before = (s, page) => async (args) => {
  const account = { did: owner, open: () => s.project }
  const session = { identifier: owner, space, role: 'owner' }
  const { apps, notice } = await command(args, account, session, { choosing: page })
  // What it says of the apps stands on its own.
  assert.doesNotMatch(notice, /\bapps?\b|operator|review/i)
  return apps?.about
}
const changes = [
  ['grant', carol, 'reader'],
  ['grant', carol, 'writer'],
  ['grant', bob, 'reader'],
  ['remove', bob],
]

test('without an app that a change stops, the owner reads nothing about apps', async () => {
  const none = withoutApps()
  for (const args of changes) assert.equal(await before(none)(args), undefined)
  // One that the owner disconnected.
  const s = await lab()
  await s.disconnect()
  for (const args of changes) assert.equal(await before(s)(args), undefined)
  // The same access as before stops nothing, and starts one again that a change stopped.
  const back = await lab()
  assert.equal(await before(back)(['grant', bob, 'writer']), undefined)
  back.members.push({ did: carol, read: true, write: false })
  assert.equal(await before(back)(['remove', carol]), undefined)
  assert.match(
    await before(back)(['remove', bob]),
    /^This account runs an app in this Space/,
  )
  // One whose account could not share before this change either.
  back.members.find((m) => m.did === bob).write = false
  assert.equal(await before(back)(['remove', carol]), undefined)
})

test('before a change, the owner learns what they have to do for an app', async () => {
  const s = await lab()
  for (const args of changes.slice(0, 2)) {
    const [page, line] = [await before(s, true)(args), await before(s)(args)]
    const start =
      /^After this change, an app in this Space can't share anything new until you review it again: /
    const end =
      /\. The same happens whenever you add or remove somebody or change their access\. If you do more of that right now, review the app once after the last change\.$/
    for (const about of [page, line])
      for (const part of [start, end]) assert.match(about, part)
    assert.match(page, /: open Manage sources and choose “Review again…”\. The/)
    assert.match(line, /: droidspace apps list gives the command\. The/)
  }
  // Nobody can review it again without the account that it runs from.
  for (const args of changes.slice(2)) {
    const [page, line] = [await before(s, true)(args), await before(s)(args)]
    for (const about of [page, line]) {
      assert.match(about, /^This account runs an app in this Space\. After this change/)
      assert.match(about, /, the app can't share anything new\./)
      assert.match(about, /the same app has to be offered and run from another account/)
      assert.doesNotMatch(about, /until you review/)
    }
    assert.match(
      page,
      /Install it from that offer under Manage sources, if .* you confirm this change\.$/,
    )
    assert.match(
      line,
      /Install it from that offer with droidspace apps install, if .* you approve this change\.$/,
    )
  }
})

test('a writer who cannot be read hides no app, and what is unknown is said', async () => {
  const s = await lab()
  // Bob's offer and mapping don't arrive. The owner's own records name the app.
  const { ownerCatalog } = s.project
  s.project.ownerCatalog = async () => {
    const { members, select } = await ownerCatalog()
    const own = (names) => select(names).filter((row) => row.ref.repo === owner)
    return { members, select: own }
  }
  assert.match(await before(s)(['remove', bob]), /^This account runs an app in this Space/)
  assert.match(await before(s)(['grant', carol, 'reader']), /until you review it again/)
  const unsure = /^We can't check now whether there are apps in this Space\. If there are, /
  // A selection that nobody can follow may be an app.
  const row = s.rows.find(({ ref }) => ref.collection === appInstallation)
  s.remove(row)
  for (const args of changes) assert.match(await before(s)(args), unsure)
  s.project.ownerCatalog = async () => {
    throw Error('No answer')
  }
  assert.match(
    await before(s)(['remove', bob]),
    /look with droidspace apps list whether you have/,
  )
  assert.match(
    await before(s, true)(['remove', bob]),
    /look under Manage sources whether you have/,
  )
})

test('several apps are counted, and those of the account stand apart', async () => {
  const s = await lab()
  // Another two run from the owner's account.
  for (const kind of ['org.example.forum.topic', 'org.example.chat.note']) {
    const other = limitedSpace(space, owner, [bob], kind)
    const lens = await other.lens(owner, mapping({ collection: kind }))
    await other.install(await other.offer(lens, [everything]), everything.id)
    s.rows.push(...other.rows)
  }
  // The account's own come first, and the others are counted without them.
  const [gone, again, ...rest] = (await before(s, true)(['remove', bob])).split('\n\n')
  assert.deepEqual(rest, [])
  assert.match(gone, /^This account runs an app in this Space\./)
  assert.match(again, /^After this change, 2 other apps .* until you review each of them/)
  assert.match(
    again,
    /“Review again…” for each\. .* review the apps once after the last change\.$/,
  )
  const all = await before(s)(['grant', carol, 'reader'])
  assert.match(all, /^After this change, 3 apps in .* gives the command for each\. /)
  assert.match(
    words.apps.gone(2, 'page'),
    /^This account runs 2 apps .* from those offers under/,
  )
  assert.match(words.apps.again(1, true, 'page'), /^After this change, another app in this/)
  // bb can't review an app, and names the page that can.
  assert.match(
    words.apps.again(1, false, 'bb'),
    /: open Manage sources in the web console and/,
  )
  assert.match(
    words.apps.unknown('bb'),
    /look under Manage sources in the web console whether/,
  )
})

test('an account that gets its write access back brings an app that needs a review', async () => {
  for (const access of [{ read: true, write: false }, undefined]) {
    const s = await lab()
    // Bob lost write access, or all access. Then nothing else changed, or Carol joined.
    s.members.splice(1, 1, ...(access ? [{ did: bob, ...access }] : []))
    assert.equal(await before(s)(['grant', bob, 'writer']), undefined)
    s.members.push({ did: carol, read: true, write: false })
    assert.equal(await before(s)(['grant', bob, 'writer']), words.apps.again(1))
    assert.equal(
      await before(s, true)(['grant', bob, 'writer']),
      words.apps.again(1, false, 'page'),
    )
    // Without that, there is nothing to review, and this change takes nothing away.
    assert.equal(await before(s)(['remove', carol]), undefined)
  }
})

test('an app that somebody else took over before the removal is reviewed again', async () => {
  const s = await lab()
  assert.match(await before(s)(['remove', bob]), /^This account runs an app/)
  // The same kind of records, now from the owner's own offer.
  await s.install(
    await s.offer(await s.lens(owner, mapping()), [everything]),
    everything.id,
  )
  assert.equal(await before(s)(['remove', bob]), words.apps.again(1))
})

test('an app goes with the account that it runs from', async () => {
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
