// The owner takes away write access in the console, and chooses there what becomes of the
// records. The servers are invented. test/removal-page.test.mjs has the page itself.
import './loopback.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { ownerWords } from '../src/coming-back.mjs'
import { bob, dan, earlier, eve, fay, hide, lab, list, owner } from './removing.mjs'
import { scope, space } from './removing.mjs'
import { everything, mapping } from './limited.mjs'
import { UsageError } from '../src/refusal.mjs'
import { start } from './web-browser.mjs'

const origin = 'https://console.example.org'
const service = 'https://pds.example.org'

async function signedIn(t, { granted = scope, ...options } = {}) {
  const s = await lab(options)
  let now = Date.parse('2026-12-29T10:00:00Z')
  const auth = { agent: { did: owner }, identifier: owner, space, role: 'owner' }
  const browser = await start(t, {
    ...{ origin, services: [service], clock: () => now },
    oauth: {
      metadata: () => null,
      begin: async () => ({
        url: service + '/authorize',
        finish: async () => ({ ...auth, scope: granted, close: async () => {} }),
      }),
      resolve: async (name) => {
        const handle = name.replace('did:web:', '')
        return { did: 'did:web:' + handle, handle }
      },
    },
    open: async () => ({
      ...s.account,
      resolve: async (did) => did,
      close: async () => {},
    }),
  })
  const client = browser()
  await client.state()
  await client.ok('login', { service, role: 'owner', target: space })
  await client.visit('/oauth/callback?code=x')
  await client.state()
  const preview = (member, access) => client.ok('preview', { member, access })
  const confirm = (approval) => client.visit('/api/confirm', { approval })
  return { ...s, s, client, preview, confirm }
}
const there = (s) => s.world.members.some((m) => m.did === bob && m.write)

test('one review has both choices, each with an approval of its own', async (t) => {
  const { s, client, preview, confirm } = await signedIn(t)
  const review = await preview(bob, 'none')
  assert.equal(review.stays.otherwise, 'The record disappears for everybody, you too.')
  // Nothing about commands, and nothing for agents.
  assert.deepEqual([review.stays.instead, review.rule], [undefined, undefined])
  assert.equal(review.hides.final, "You can't undo this yourself.")
  assert.notEqual(review.approval, review.approvalToHide)
  assert.equal(s.reads, 1)

  // Any other approval uses up the review.
  assert.equal((await confirm('0'.repeat(64))).status, 409)
  assert.equal((await confirm(review.approval)).status, 409)
  assert(there(s))
  s.log.length = 0
  await preview(bob, 'none')
  const kept = await confirm(review.approval)
  assert.deepEqual(kept.data, {
    about: 'This account can no longer share here. What it shared stays readable.',
  })
  assert.deepEqual(s.log.slice(-3), ['part', 'list', 'remove ' + bob])
  assert.equal((await confirm(review.approval)).status, 409)

  // Afterwards the owner sees it in the list, and hides it.
  const state = await client.state()
  assert.deepEqual(state.former, [
    { did: bob, records: 'readable' },
    { did: fay, records: 'hidden' },
  ])
  assert.equal(state.handles[bob], '@bob.example')
  // The page learns nothing about the sign-in.
  assert.equal(state.account.scope, undefined)
  const later = await preview(bob, 'hide')
  assert.deepEqual([later.op, later.hides.final], ['hide', "You can't undo this yourself."])
  const { data } = await confirm(later.approval)
  assert.match(data.about, /^Hidden\. Open pages may show it a little longer\./)
  assert.equal((await client.state()).former[0].records, 'hidden')
  const again = await client.visit('/api/preview', { member: bob, access: 'hide' })
  assert.deepEqual([again.status, /kept readable here/.test(again.data.error)], [409, true])
})

test('before write access, the owner reads what becomes readable again', async (t) => {
  const { s, preview, confirm } = await signedIn(t)
  // On the command line, and in the console. Fay was removed, and nothing was kept.
  const both = async (did) => {
    const args = ['grant', did, 'writer']
    const [one, other] = [await s.run(...args), await preview(did, 'writer')]
    assert.deepEqual([one.comesBack, one.approval], [other.comesBack, other.approval])
    return one
  }
  const { hidden, unknown } = ownerWords
  const first = await both(fay)
  assert.deepEqual(first.comesBack, { about: hidden })
  // It is only said. The approval is the one that it always was.
  const { active } = s
  s.active = undefined
  const later = await both(fay)
  assert.deepEqual([later.comesBack, later.approval], [{ about: unknown }, first.approval])
  s.active = active
  for (const did of ['did:web:new.example', eve, bob])
    assert.equal((await both(did)).comesBack, undefined, did)
  // Kept readable, so nothing changes for readers. And then hidden after all.
  await list(s, fay)
  assert.equal((await both(fay)).comesBack, undefined)
  hide(s, fay)
  assert.deepEqual((await both(fay)).comesBack, { about: hidden })
  assert.equal((await s.run('grant', fay, 'reader')).comesBack, undefined)
  await preview(fay, 'writer')
  assert.equal((await confirm(first.approval)).status, 200)
  assert(s.world.members.some((m) => m.did === fay && m.write))
})
test('hiding is the other half of the same review', async (t) => {
  const { s, preview, confirm } = await signedIn(t)
  const { approvalToHide } = await preview(bob, 'reader')
  s.log.length = 0
  const { data } = await confirm(approvalToHide)
  assert.match(data.about, /what it shared is hidden\./)
  // This asks nothing of the account's server.
  assert.deepEqual(s.log, ['hide', 'reader ' + bob])
})

test('without a choice there is one page and one approval, with the reason', async (t) => {
  const { s, preview } = await signedIn(t)
  for (const reason of ['no-agreement', 'unreadable', 'too-large']) {
    s.reason = reason
    const { stays, hides, approvalToHide } = await preview(bob, 'none')
    assert.deepEqual([stays, approvalToHide], [undefined, undefined])
    assert.equal(typeof hides.why, 'string')
    assert.equal(
      hides.ask,
      reason === 'no-agreement'
        ? 'Send them this link. There they can read what they would agree to, and sign in to agree. After that, review this change again.'
        : undefined,
    )
  }
  const old = await signedIn(t, { granted: earlier })
  const { hides } = await old.preview(bob, 'none')
  assert.match(hides.why, /^Your sign-in can't store/)
  assert(!JSON.stringify(hides).includes('droidspace'))
  // The console is where they are, so it doesn't send them there.
  await list(old.s)
  const listed = await old.preview(bob, 'none')
  assert.deepEqual(listed.hides, {
    why: "Some of what this account shared was kept readable earlier, and your sign-in can't change that. So it can still be readable after this change. To hide it too, sign out and sign in again first.",
  })
  // Hiding needs the new sign-in too, and the page says so.
  assert.equal((await old.confirm(listed.approval)).data.hide, bob)
  const later = await old.client.visit('/api/preview', { member: bob, access: 'hide' })
  assert.deepEqual(
    [later.status, later.data.error],
    [
      // Not 403, which ends the page.
      409,
      "Nothing was hidden, because your sign-in can't change what stays readable. Sign out, sign in again, and then hide it.",
    ],
  )
  // Nothing to choose, and exactly the page of before.
  const none = await s.run('remove', dan)
  const { stays, hides: empty, change } = await preview(dan, 'none')
  assert.deepEqual([stays, empty, change], [undefined, none.hides, none.change])
  for (const [member, access] of [
    [eve, 'none'],
    [bob, 'writer'],
    [eve, 'reader'],
  ]) {
    const review = await preview(member, access)
    assert.deepEqual([review.hides, review.stays], [undefined, undefined])
  }
})

test('the page says what came of a change, and never names a command', async (t) => {
  const { s, client, preview, confirm } = await signedIn(t)
  const failing = async (prepare, member = bob, access = 'none', which = 'approval') => {
    Object.assign(s, { fails: [], lost: [], reason: undefined })
    const review = await preview(member, access)
    await prepare()
    const { status, data } = await confirm(review[which])
    assert.equal(status, 409)
    assert.doesNotMatch(data.error, /droidspace|--/)
    return data
  }
  const said = async (text, ...args) => {
    const { error, about, hide } = await failing(...args)
    assert.match(error, text)
    // So the page can say who "this account" is.
    assert.equal(about, bob)
    assert.equal(hide, undefined)
    assert(there(s))
  }
  await said(/couldn't store .* choose “Hide everything”, but/, () => (s.fails = ['store']))
  await said(/server doesn't answer now\. .* choose “Hide/, () => (s.reason = 'unreadable'))
  await said(/has taken back its agreement/, () => (s.reason = 'no-agreement'))
  await said(/can still share here, and nothing/, () => (s.fails = ['take']))
  await said(
    /^We couldn't check .* Look at the members/,
    () => (s.fails = ['take', 'members']),
  )

  // Bob is gone, an older list applies, and the page offers to hide it.
  await list(s)
  const left = await failing(
    () => (s.fails = ['store', 'store']),
    bob,
    'none',
    'approvalToHide',
  )
  assert.match(left.error, /some of what it shared can still be readable\. Hide it now\.$/)
  assert.equal(left.hide, bob)
  assert(!there(s))
  assert.equal((await client.state()).former.find((f) => f.did === bob).records, 'readable')
  const open = await failing(() => (s.fails = ['store']), bob, 'hide')
  assert.match(open.error, /^We couldn't hide what this account shared/)
})

test('hiding later says so if the account can share here again', async (t) => {
  const { s, client, preview, confirm } = await signedIn(t)
  const { approval } = await preview(bob, 'none')
  await confirm(approval)
  const listed = async () => (await client.state()).former.some((f) => f.did === bob)
  assert(await listed())
  const review = await preview(bob, 'hide')
  await s.project.grant(bob, 'writer')
  s.log.length = 0
  // Either while the review is open, or before it opens.
  for (const { status, data } of [
    await confirm(review.approval),
    await client.visit('/api/preview', { member: bob, access: 'hide' }),
  ]) {
    assert.equal(status, 409)
    assert.deepEqual(data, {
      error:
        'Nothing was changed. This account can share here again. To hide what it shared, choose “Remove” or “Make reader” under Members, and then “Hide everything”.',
      about: bob,
    })
  }
  assert.deepEqual(s.log, [])
  assert(!(await listed()))
})

test('the page gets no message that was not written for it', async (t) => {
  const { s, client, preview, confirm } = await signedIn(t)
  // As a command or a server would say it.
  const fail = async () => {
    throw new UsageError('Repeat droidspace members. The server said: internal detail')
  }
  const { members } = s.project
  s.project.members = fail
  const refused = await client.visit('/api/preview', { member: eve, access: 'writer' })
  assert.equal(refused.status, 502)
  assert.deepEqual(refused.data, {
    error: 'Request unsuccessful. Check project access, sign-in and PDS availability.',
  })
  Object.assign(s.project, { members, grant: fail })
  const { approval } = await preview(eve, 'writer')
  const { status, data } = await confirm(approval)
  assert.equal(status, 409)
  assert.deepEqual(data, {
    error: 'Could not confirm this change. Refresh the roster and review again.',
  })
})

test('only the owner learns who can no longer share', async (t) => {
  const { s, client } = await signedIn(t)
  assert.deepEqual((await client.state()).former, [{ did: fay, records: 'hidden' }])
  // Without the list of who has shared, the members still come.
  s.active = undefined
  const state = await client.state()
  assert.equal(state.members.length, 4)
  assert.match(state.formerIncomplete, /may be missing/)
  s.session.role = 'reader'
  s.account.did = dan
  assert.equal((await s.run('members')).former, undefined)
})

test('a reader learns who can no longer share, and never who chose that', async (t) => {
  const s = await lab()
  const auth = { agent: { did: eve }, identifier: eve, space, role: 'reader' }
  const kept = { accounts: [bob], unread: [] }
  const read = s.account.open().snapshotWithCollections
  const project = {
    ...s.account.open(),
    async snapshotWithCollections(...args) {
      const { result, ...found } = await read(...args)
      const { space, records } = result.snapshot
      const there = records.filter(({ repo }) => !kept.unread.includes(repo))
      return {
        ...{ ...found, additional: [] },
        result: { ...result, snapshot: { space, records: there }, kept: { ...kept } },
      }
    },
  }
  s.world.members.splice(1, 1)
  // The page looks up at most twelve members, and Bob is none.
  for (let i = 0; i < 15; i++)
    s.world.members.push({ did: `did:web:r${i}.example`, read: true, write: false })
  let known = true
  let asked
  const browser = await start(t, {
    ...{ origin, services: [service] },
    oauth: {
      metadata: () => null,
      begin: async () => ({
        url: service + '/authorize',
        finish: async () => ({ ...auth, scope: '', close: async () => {} }),
      }),
      resolve: async (did) => {
        await asked?.(did)
        if (!known) throw Error('No answer')
        return { did, handle: did.replace('did:web:', '') }
      },
    },
    open: async () => ({
      ...{ did: eve, open: () => project, resolve: async (did) => did },
      close: async () => {},
    }),
  })
  const client = browser()
  await client.state()
  await client.ok('login', { service, role: 'reader', target: space })
  await client.visit('/oauth/callback?code=x')
  assert(!(bob in (await client.state()).handles))
  const { memory, items, handles } = await client.ok('history', {})
  assert.deepEqual(handles, { [bob]: '@bob.example' })
  known = false
  const nameless = await client.ok('history', {})
  assert.deepEqual([nameless.memory.cannotShare, nameless.handles], [[bob], {}])
  assert.deepEqual([...new Set(items.map((i) => i.ref.repo))].sort(), [bob, owner])
  assert.deepEqual([memory.cannotShare, memory.keptWriters], [[bob], undefined])

  // With write access again, Bob can share.
  kept.writing = [bob]
  const again = await client.ok('history', {})
  assert(again.items.some((i) => i.ref.repo === bob))
  assert(!('cannotShare' in again.memory) && !('handles' in again))
  delete kept.writing

  // Whoever signs out while the names are looked up gets nothing.
  const guest = browser()
  await guest.state()
  await guest.ok('login', { service, role: 'reader', target: space })
  await guest.visit('/oauth/callback?code=x')
  await guest.state()
  const [looking, answered] = [Promise.withResolvers(), Promise.withResolvers()]
  asked = () => (looking.resolve(), answered.promise)
  const late = guest.visit('/api/history', {})
  await looking.promise
  await guest.ok('logout', {})
  answered.resolve()
  const { status, raw } = await late
  assert.equal(status, 401, raw)
  assert(!raw.includes(bob))
  asked = undefined

  // Only their number, because nobody can tell what they shared.
  Object.assign(kept, { accounts: [], unread: [bob] })
  const { memory: silent, incomplete, ...more } = await client.ok('history', {})
  assert(!('handles' in more))
  assert.deepEqual([silent.keptWriters.total, silent.keptWriters.unread], [0, 1])
  assert.deepEqual([silent.cannotShare, incomplete], [undefined, undefined])
  const { found, keptWriters } = await client.ok('quote', {
    citation: 'dsc1_' + '0'.repeat(64),
  })
  assert.deepEqual([found, keptWriters], [null, silent.keptWriters])
})

test('a count of an app’s records isn’t certain while a former writer can’t be read', async (t) => {
  const { s, client } = await signedIn(t)
  const { world } = s
  const lens = await world.lens(dan, mapping())
  await world.install(await world.offer(lens, [everything]), everything.id)
  const counted = async () => {
    const { apps } = await client.ok('sources', { action: 'list', space })
    return apps.installations.map((app) => app.records)
  }
  assert.deepEqual(await counted(), [0])
  const read = s.project.snapshotWithCollections
  s.project.snapshotWithCollections = async (...args) => {
    const { result, ...found } = await read(...args)
    return { ...found, result: { ...result, kept: { accounts: [], unread: [bob] } } }
  }
  assert.deepEqual(await counted(), [undefined])
})
