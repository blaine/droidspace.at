// The page on which anybody agrees that what they shared can stay readable, and takes that
// back. It uses one sign-in for one of the two, and has to work for whoever lost access.
import './loopback.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { agreementText, leads, notAsked, untilAgreed } from '../src/agreement.mjs'
import { ownerWords, withChange } from '../src/coming-back.mjs'
import { profileTarget } from '../src/profile.mjs'
import { hasNoAccess } from '../src/transport.mjs'
import { directory } from '../web/directory.mjs'
import { comesBackWords } from '../web/ui/agreement.js'
import { createOAuth } from '../web/oauth.mjs'
import { alice, bob, denied, service, space, world } from './one-account.mjs'
import { start } from './web-browser.mjs'

const origin = 'https://console.example.org'
const page = '/#agreement=' + encodeURIComponent(space)
const both = ['agreement', 'withdraw:agreement']

test('each action has exactly its own permission, and other roles have none here', async (t) => {
  const oauth = createOAuth(origin)
  t.after(() => oauth.close())
  const metadata = (target, role) => {
    const id = Buffer.from(JSON.stringify([target, role])).toString('base64url')
    return oauth.metadata(new URL(origin + '/oauth/client/' + id + '.json'))
  }
  const start = `atproto space:at.droidspace.project?authority=${encodeURIComponent(alice)}&skey=garden`
  const own = start + '&collection=at.droidspace.project.agreement&action=read&action='
  assert.equal(metadata(space, 'agreement').scope, own + 'create')
  assert.equal(metadata(space, 'withdraw:agreement').scope, own + 'delete')
  for (const role of both)
    assert.equal(metadata(space, role).scope, profileTarget(space, role).scope)
  // The others ask for what they always did. A server knows them by exactly this.
  const members =
    '&action=read&collection=com.atproto.space.policy&collection=com.atproto.memberspace.member'
  for (const role of ['reader', 'writer'])
    assert.equal(metadata(space, role).scope, start + members)
  assert.equal(
    metadata('garden', 'owner').scope,
    'atproto space:at.droidspace.project?authority=self&skey=garden&manage=create&manage=update' +
      members,
  )
  for (const role of [
    ...['withdraw:reports', 'withdraw:at.droidspace.project.message', 'handoff', 'linear'],
    ...['publisher', 'curator', 'provider', 'manager', 'agreement2'],
  ])
    assert.equal(metadata(space, role), null, role)
  const legacy = space.replace('at.droidspace.project', 'app.getbb.project')
  for (const role of both) assert.equal(metadata(legacy, role), null)
})

test('the invented server refuses as a real one does', async () => {
  assert(hasNoAccess(await denied()))
  // Bob's own server doesn't know who may read there.
  assert(!hasNoAccess(await denied('own')))
})

async function setUp(t, { console: options = {}, oauth = {} } = {}) {
  let now = Date.parse('2026-12-29T10:00:00Z')
  const w = world()
  const grants = []
  const browser = await start(t, {
    ...{ origin, services: [service], clock: () => now },
    oauth: {
      metadata: () => null,
      async begin({ target, role }) {
        const grant = { target, role, closed: 0 }
        grants.push(grant)
        return {
          url: service + '/authorize',
          finish: async (params) => {
            if (params.has('error')) throw Error('cancelled')
            return {
              ...{ agent: { did: grant.did ?? bob }, identifier: grant.did ?? bob },
              ...{ space: role === 'owner' ? space.replace(alice, bob) : target, role },
              ...grant.answer,
              async close() {
                grant.closed++
                if (grant.stays) throw Error('server is down')
              },
            }
          },
        }
      },
      ...oauth,
    },
    open: async ({ agent }) => ({
      did: agent.did,
      open: () => w.project,
      close: async () => {},
    }),
    ...options,
  })
  async function signIn(client, role, details = {}) {
    await client.state()
    await client.ok('login', { service, role, target: space, ...details })
    const { headers } = await client.visit('/oauth/callback?code=x')
    assert.equal(headers.location, page)
    return (await client.state()).agreement
  }
  const ask = (client, action, more = {}) =>
    client.visit('/api/agreement', { action, space, ...more })
  const read = (client) => client.ok('agreement', { action: 'read', space })
  const later = (minutes) => (now += minutes * 60000)
  return { ...w, browser, grants, signIn, ask, read, later }
}

test('somebody agrees, and is signed out again', async (t) => {
  const { at, calls, browser, grants, signIn, ask, read } = await setUp(t)
  at.items = 12
  const client = browser()
  const open = await signIn(client, 'agreement')
  const { expiresInMs, ...rest } = open
  assert.deepEqual(rest, { space, role: 'agreement', identifier: bob })
  assert.equal(expiresInMs, 600000)
  assert.deepEqual(
    grants.map(({ target, role }) => [target, role]),
    [[space, 'agreement']],
  )
  const preview = await read(client)
  assert.deepEqual(
    [preview.state, preview.sharing, preview.lead, preview.text],
    ['before', true, leads.agree(12), agreementText],
  )
  assert.equal(preview.about, untilAgreed({ state: 'before' }))
  assert(!JSON.stringify(preview).includes('Private words'))
  assert(!JSON.stringify(preview).includes(alice.slice(8)) || preview.space === undefined)
  // Nothing without the approval of this preview.
  assert.equal((await ask(client, 'confirm')).status, 400)
  assert.equal((await ask(client, 'confirm', { approval: '0'.repeat(64) })).status, 409)
  // That used it up, so it has to be read again.
  const { approval } = preview
  assert.equal((await ask(client, 'confirm', { approval })).status, 409)
  assert.deepEqual(calls, [])
  await read(client)
  const { data: done } = await ask(client, 'confirm', { approval })
  assert.deepEqual(done, {
    ...{ state: 'agreed', sharing: true, signedOut: true },
    ...{ lead: 'You agreed to this on 28 December 2026:', text: agreementText },
  })
  assert.deepEqual([calls, grants[0].closed], [['agree'], 1])
  // The sign-in and the session are gone.
  assert.equal((await ask(client, 'confirm', { approval })).status, 401)
  const after = await client.state()
  assert.deepEqual([after.account, after.agreement], [null, undefined])
})

test('whoever would bring hidden records back reads that first', async (t) => {
  const { at, calls, browser, signIn, ask, read } = await setUp(t)
  for (const [role, agreed] of [
    ['agreement', false],
    ['withdraw:agreement', true],
  ]) {
    const returning = { state: 'hidden', id: 'a'.repeat(32) }
    Object.assign(at, { agreed, asked: true, items: 3, returning })
    calls.length = 0
    const client = browser()
    await signIn(client, role)
    const { comesBack, approval } = await read(client)
    assert.equal(comesBack, withChange)
    // Removed and back once more since the page was opened, so this is another return.
    at.returning = { state: 'hidden', id: 'b'.repeat(32) }
    assert.equal((await ask(client, 'confirm', { approval })).status, 409)
    assert.deepEqual(calls, [])
    // Without an answer about it, nothing can be decided.
    at.returning = { state: 'unknown' }
    const unknown = await ask(client, 'read')
    assert.notEqual(unknown.status, 200)
    assert.match(unknown.data.error, /can't check now.*Try again later/)
    at.returning = { state: 'hidden', id: 'b'.repeat(32) }
    const again = await read(client)
    assert.equal((await ask(client, 'confirm', { approval: again.approval })).status, 200)
    assert.equal(calls.length, 1)
    // Whoever isn't hidden reads nothing of it.
    Object.assign(at, { agreed, returning: undefined })
    const other = browser()
    await signIn(other, role)
    const usual = await read(other)
    assert.equal(usual.comesBack, undefined)
    assert.match(usual.approval, /^[0-9a-f]{64}$/)
  }
})
test('what happens stands out, and then comes what somebody can do', () => {
  const el = (...parts) => parts
  const says = (text, end, next) => {
    const [[, strong, lead], [, plain, rest]] = comesBackWords(text, el)
    assert.deepEqual([strong, plain], ['agreement-lead', ''])
    assert.equal(lead + ' ' + rest, text)
    assert(lead.endsWith(end), lead)
    assert(rest.startsWith(next), rest)
  }
  says(withChange, 'everyone who can read the Space.', 'To prevent that,')
  says(ownerWords.hidden, 'also what you hid on purpose.', "You can't prevent that")
  says(ownerWords.unknown, 'shares or changes something here.', 'Try again later')
})
test('somebody without access takes it back', async (t) => {
  const { at, calls, browser, grants, signIn, ask, read } = await setUp(t)
  Object.assign(at, { member: 'none', agreed: true, asked: true, items: 3 })
  const client = browser()
  await signIn(client, 'withdraw:agreement')
  const preview = await read(client)
  assert.deepEqual([preview.state, preview.sharing], ['agreed', false])
  assert.match(
    preview.notice[0].text,
    /^If you do this, everything you shared here will be hidden from everyone\./,
  )
  assert.deepEqual(
    preview.notice.filter(({ strong }) => strong).map(({ text }) => text),
    ["You can't undo this yourself."],
  )
  const { data: done } = await ask(client, 'confirm', { approval: preview.approval })
  assert.equal(done.state, 'withdrawn')
  assert.equal(done.signedOut, true)
  assert.match(
    done.notice,
    /^Your agreement is gone, and everything you shared here is hidden/,
  )
  assert.deepEqual(calls, ['withdraw at.droidspace.project.agreement after-removal'])
  assert.equal(grants[0].closed, 1)
})

test('whoever got access back after the review reads another one first', async (t) => {
  const { at, calls, browser, signIn, ask, read } = await setUp(t)
  Object.assign(at, { member: 'none', agreed: true })
  const client = browser()
  await signIn(client, 'withdraw:agreement')
  const { approval } = await read(client)
  at.member = 'writer'
  const refused = await ask(client, 'confirm', { approval })
  assert.equal(refused.status, 409)
  assert.match(refused.data.error, /nothing was done/)
  assert.deepEqual(calls, [])
  const again = await read(client)
  assert.match(again.notice[0].text, /^If you take it back, nothing disappears now\./)
  assert.notEqual(again.approval, approval)
})

test('a sign-in with nothing to do here ends at once, and says where the account stands', async (t) => {
  for (const [role, now, expected] of [
    ['agreement', { agreed: true }, { state: 'agreed', sharing: true }],
    ['agreement', { agreed: true, member: 'none' }, { state: 'agreed', sharing: false }],
    ['agreement', { items: 2, member: 'none' }, { state: 'before', sharing: false }],
    ['agreement', { items: 2, member: 'reader' }, { state: 'before', sharing: false }],
    ['agreement', { member: 'none' }, { state: 'needed', sharing: false, asked: false }],
    [
      'withdraw:agreement',
      { asked: true },
      {
        ...{ state: 'needed', sharing: true, asked: true },
        about: untilAgreed({ state: 'needed', asked: true }),
      },
    ],
    [
      ...['withdraw:agreement', { items: 2 }],
      { state: 'before', sharing: true, about: untilAgreed({ state: 'before' }) },
    ],
    [
      'withdraw:agreement',
      { asked: true, member: 'none' },
      { state: 'needed', sharing: false },
    ],
  ]) {
    const { at, calls, browser, grants, signIn, ask, read } = await setUp(t)
    Object.assign(at, now)
    const client = browser()
    await signIn(client, role)
    const found = await read(client)
    const name = role + ' ' + JSON.stringify(now)
    // Whoever can't share here gets no words about sharing.
    assert.equal(found.about, expected.about, name)
    for (const [key, value] of Object.entries(expected))
      assert.equal(found[key], value, name)
    assert.equal(found.approval, undefined, name)
    assert.equal(found.signedOut, true, name)
    assert.equal(grants[0].closed, 1, name)
    assert.equal((await ask(client, 'read')).status, 401, name)
    assert.deepEqual(calls, [], name)
  }
})

test('the owner of a Space is told that nobody asks them', async (t) => {
  const { project, browser, signIn, read } = await setUp(t)
  project.ownAgreement = async () => ({ state: 'not-asked' })
  for (const role of both) {
    const client = browser()
    await signIn(client, role)
    const { state, about } = await read(client)
    assert.deepEqual([state, about], ['not-asked', notAsked])
  }
})

test('this sign-in opens nothing else, and no other one can do this', async (t) => {
  const recent = directory(':memory:')
  t.after(() => recent.close())
  const { at, calls, browser, grants, signIn, ask, read } = await setUp(t, {
    console: { recent },
  })
  const client = browser()
  await signIn(client, 'agreement')
  const state = await client.state()
  assert.deepEqual([state.account, state.identity, state.spaces], [null, null, []])
  assert.equal(state.members, null)
  assert.equal((await client.visit('/api/history', {})).status, 403)
  assert.equal(
    (await client.visit('/api/quote', { citation: 'dsc1_' + '0'.repeat(64) })).status,
    403,
  )
  assert.equal(
    (await client.visit('/api/preview', { member: bob, access: 'none' })).status,
    403,
  )
  // Nothing of it is kept, so another process of this console knows nothing of it.
  assert.deepEqual(recent.list(bob), [])

  // Only this page, in this session, for this Space.
  const { approval } = await read(client)
  const body = { action: 'confirm', space, approval }
  for (const headers of [
    { origin: 'https://other.example' },
    { 'x-csrf-token': 'bad' },
    { 'sec-fetch-site': 'cross-site' },
  ])
    assert.equal((await client.visit('/api/agreement', body, headers)).status, 403)
  const other = browser()
  await other.state()
  assert.equal((await other.visit('/api/agreement', body)).status, 410)
  const elsewhere = { ...body, space: space + '2' }
  assert.equal((await client.visit('/api/agreement', elsewhere)).status, 403)
  assert.equal((await client.visit('/api/agreement', { ...body, role: 'x' })).status, 400)
  assert.equal((await ask(client, 'delete')).status, 400)
  assert.deepEqual(calls, [])

  // Another sign-in, as a writer with everything a writer can do, has no such page.
  at.agreed = true
  const writer = browser()
  await writer.state()
  await writer.ok('login', { service, role: 'writer', target: space, intent: 'invitation' })
  assert.equal((await writer.visit('/oauth/callback?code=x')).headers.location, '/')
  await writer.state()
  assert.equal((await ask(writer, 'read')).status, 410)
  assert.equal(grants.at(-1).role, 'writer')
})

test('an open project stays open, and only for the same account', async (t) => {
  const recent = directory(':memory:')
  t.after(() => recent.close())
  const { browser, grants, signIn, ask, read } = await setUp(t, { console: { recent } })
  const client = browser()
  await client.state()
  await client.ok('login', { service, role: 'writer', target: space, intent: 'invitation' })
  await client.visit('/oauth/callback?code=x')
  const before = (await client.state()).account
  assert.equal(before.role, 'writer')
  await signIn(client, 'agreement')
  const both = await client.state()
  assert.deepEqual([both.account, both.agreement.role], [before, 'agreement'])
  const { approval } = await read(client)
  assert.equal((await ask(client, 'confirm', { approval })).status, 200)
  const after = await client.state()
  assert.deepEqual([after.account, after.agreement], [before, undefined])
  assert.deepEqual(
    grants.map(({ closed }) => closed),
    [0, 1],
  )
  // Somebody else's sign-in ends here, and what was open stays.
  await client.ok('login', { service, role: 'agreement', target: space })
  grants.at(-1).did = 'did:web:mallory.example.org'
  const wrong = await client.visit('/oauth/callback?code=x')
  assert.equal(wrong.headers.location, '/?failed=1' + page.slice(1))
  assert.equal(grants.at(-1).closed, 1)
  assert.deepEqual((await client.state()).account, before)
  // So does somebody who goes back to the list of Spaces.
  await signIn(client, 'agreement')
  await client.ok('switch', {})
  assert.equal(grants.at(-1).closed, 1)
  assert.equal((await client.state()).agreement, undefined)
  // Whoever signs out ends both.
  await signIn(client, 'withdraw:agreement')
  await client.ok('logout', {})
  assert.deepEqual([grants[0].closed, grants.at(-1).closed], [1, 1])
})

test('a sign-in for something else than was asked ends, and the page stays the same', async (t) => {
  const { browser, grants } = await setUp(t)
  const client = browser()
  for (const answer of [
    { role: 'writer' },
    { role: 'withdraw:agreement' },
    { space: space + '2' },
    { agent: { did: alice } },
  ]) {
    await client.state()
    await client.ok('login', { service, role: 'agreement', target: space })
    grants.at(-1).answer = answer
    const { headers } = await client.visit('/oauth/callback?code=x')
    assert.equal(headers.location, '/?failed=1' + page.slice(1))
    assert.equal(grants.at(-1).closed, 1)
    assert.equal((await client.state()).agreement, undefined)
  }
  // Whoever cancels comes back to what they had chosen, also if that was late.
  for (const [role, chosen] of [
    ['agreement', page],
    ['withdraw:agreement', page.replace('agreement', 'take-back')],
  ]) {
    await client.ok('login', { service, role, target: space })
    const { headers } = await client.visit('/oauth/callback?error=access_denied')
    assert.equal(headers.location, '/?failed=1' + chosen.slice(1))
  }
  for (const target of ['garden', space.replace('at.droidspace', 'app.getbb')])
    assert.equal(
      (await client.visit('/api/login', { service, role: 'agreement', target })).status,
      400,
    )
})

test('a page that stays open is signed out after ten minutes', async (t) => {
  const { calls, browser, grants, signIn, ask, read, later } = await setUp(t)
  const client = browser()
  await signIn(client, 'agreement')
  later(6)
  const { approval } = await read(client)
  later(3)
  assert.equal((await client.state()).agreement.expiresInMs, 60000)
  later(2)
  assert.equal((await ask(client, 'confirm', { approval })).status, 401)
  assert.deepEqual([calls, grants[0].closed], [[], 1])

  // The same beside an open project, which stays.
  const recent = directory(':memory:')
  t.after(() => recent.close())
  const w = await setUp(t, { console: { recent } })
  const member = w.browser()
  await member.state()
  await member.ok('login', { service, role: 'writer', target: space, intent: 'invitation' })
  await member.visit('/oauth/callback?code=x')
  await w.signIn(member, 'agreement')
  w.later(11)
  assert.equal((await w.ask(member, 'read')).status, 410)
  assert.equal((await member.state()).account.role, 'writer')
  assert.deepEqual(
    w.grants.map(({ closed }) => closed),
    [0, 1],
  )
})

test('leaving changes nothing, and a new sign-in replaces the one before', async (t) => {
  const { calls, browser, grants, signIn, ask } = await setUp(t)
  const client = browser()
  await signIn(client, 'agreement')
  await signIn(client, 'withdraw:agreement')
  assert.deepEqual(
    grants.map(({ closed }) => closed),
    [1, 0],
  )
  assert.deepEqual((await ask(client, 'leave')).data, { signedOut: true })
  assert.equal(grants[1].closed, 1)
  // A server that doesn't answer leaves the sign-in there, and the page says so.
  await signIn(client, 'agreement')
  grants[2].stays = true
  assert.deepEqual((await ask(client, 'leave')).data, { signedOut: false })
  assert.equal((await client.state()).agreement, undefined)
  assert.deepEqual(calls, [])
})

test('if the server never confirms, the page asks it again', async (t) => {
  const { at, calls, project, browser, grants, signIn, ask, read } = await setUp(t)
  const { afterSending } = await import('../src/refusal.mjs')
  const client = browser()
  await signIn(client, 'agreement')
  const { approval } = await read(client)
  const agree = project.agree
  // As transport.mjs marks an answer that got lost.
  project.agree = async () => {
    await agree()
    throw afterSending(Error('The answer got lost'))
  }
  const lost = await ask(client, 'confirm', { approval })
  assert([409, 502].includes(lost.status))
  assert(!lost.raw.includes('got lost'))
  assert.equal(grants[0].closed, 0)
  const now = await read(client)
  assert.deepEqual([now.state, now.signedOut], ['agreed', true])
  assert.deepEqual([calls, at.agreed], [['agree'], true])
})
