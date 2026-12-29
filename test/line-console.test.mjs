// What becomes of a read on the console that waits for its turn, and of one that others
// come between.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { Agent, request } from 'node:http'
import { setTimeout as pause } from 'node:timers/promises'
import { identity } from '../src/model.mjs'
import { due, turn } from '../src/turns.mjs'
import { createLine } from '../web/line.mjs'
import { createConsole, tooBusy } from '../web/server.mjs'

const [mira, jonas, carol] = ['mira', 'jonas', 'carol'].map(
  (n) => `did:web:${n}.example.org`,
)
const spaceOf = (name) => `at:space/${mira}/at.droidspace.project/${name}`
const cid = 'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a'
const type = (name) => 'at.droidspace.project.' + name
const createdAt = '2026-05-01T12:00:00.000Z'
async function work(ms) {
  for (let left = ms; left > 0; left -= 2) {
    const from = performance.now()
    while (performance.now() - from < 2);
    if (due()) await turn()
  }
}
async function until(ok) {
  for (let i = 0; i < 2000 && !ok(); i++) await pause(2)
  assert(ok(), String(ok))
}
function history(space, count) {
  const thread = { space, repo: mira, collection: type('thread'), rkey: 't' }
  const row = (name, rkey, value) => ({
    ...{ repo: mira, collection: type(name), rkey },
    value: { $type: type(name), createdAt, ...value },
  })
  const name = space.split('/').at(-1)
  return [
    row('thread', 't', { title: name }),
    ...Array.from({ length: count }, (_, i) =>
      row('message', 'm' + String(i).padStart(5, '0'), {
        ...{ thread, kind: 'exchange', speaker: 'user' },
        text: `${name} says ${i}`,
      }),
    ),
  ]
}
async function start(t, { limits, sizes = {} } = {}) {
  const now = { ms: 0 }
  const line = createLine({ busy: tooBusy, ordinary: 20, lapse: 5000, ...limits })
  const members = [
    { did: mira, read: true, write: true },
    { did: jonas, read: true, write: false },
    { did: carol, read: true, write: false },
  ]
  // What the Space's server says when it is asked once more.
  const access = { ok: true, asked: 0 }
  const reads = { started: 0, ended: 0 }
  const account = (did) => ({
    did,
    close: async () => {},
    open(space) {
      const read = async () => {
        reads.started++
        try {
          await work(60)
        } finally {
          reads.ended++
        }
        const records = history(space, sizes[space] ?? 3)
        const revisions = new Map(records.map((r) => [identity({ ...r, space }), cid]))
        return {
          ...{ result: { snapshot: { space, records }, revisions }, members },
          ...{ additional: [], invalid: 0 },
          recheck: async () => {
            access.asked++
            await pause(1)
            if (!access.ok) throw Error('Denied')
          },
        }
      }
      return {
        members: async () => members,
        snapshotWithMembers: read,
        snapshotWithCollections: read,
      }
    },
  })
  const demo = { alice: account(mira), bob: account(jonas), carol: account(carol) }
  const app = createConsole({
    demo: { ...demo, processAll: async () => {} },
    clock: () => now.ms,
    line,
  })
  t.after(() => app.shutdown())
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const origin = 'http://127.0.0.1:' + app.server.address().port
  async function browser(did, name = 'garden') {
    const agent = new Agent()
    let cookie, csrf
    function send(path, body) {
      const req = request(origin + path, {
        agent,
        method: body ? 'POST' : 'GET',
        headers: {
          ...(cookie && { cookie }),
          ...(body && { origin, 'content-type': 'application/json', 'x-csrf-token': csrf }),
        },
      })
      const answer = (async () => {
        const [res] = await once(req, 'response')
        cookie = res.headers['set-cookie']?.[0].split(';')[0] ?? cookie
        return { status: res.statusCode, text: (await res.toArray()).join('') }
      })()
      answer.catch(() => {})
      req.end(body && JSON.stringify(body))
      return { answer, close: () => req.destroy() }
    }
    const state = async () =>
      (csrf = JSON.parse((await send('/api/state').answer).text).csrf)
    await state()
    const login = { service: did, target: spaceOf(name), role: 'reader' }
    assert.equal((await send('/api/login', login).answer).status, 200)
    await state()
    return { send, open: () => send('/api/history', {}) }
  }
  // Somebody else's large read, until told.
  async function occupy() {
    let inside, end
    const done = line.run({ person: 'somebody' }, async () => {
      await work(60)
      inside = true
      await new Promise((resolve) => (end = resolve))
    })
    await until(() => inside)
    return () => (end(), done)
  }
  return { access, browser, line, now, occupy, reads }
}
const says = ({ text }) => (text.match(/\w+ says \d+/g) ?? []).length

test('a read that waited is there as soon as it is its turn, after another look at access', async (t) => {
  const { access, browser, line, occupy } = await start(t)
  const release = await occupy()
  const { open } = await browser(jonas)
  const read = open()
  await until(() => line.waiting === 1)
  assert.equal(access.asked, 0)
  await release()
  const answer = await read.answer
  assert.equal(answer.status, 200, answer.text)
  assert.equal(says(answer), 3)
  assert.equal(access.asked, 1)
})

test('whoever loses access while they wait gets nothing', async (t) => {
  const { access, browser, line, occupy } = await start(t)
  const release = await occupy()
  const { open } = await browser(jonas)
  const read = open()
  await until(() => line.waiting === 1)
  access.ok = false
  await release()
  const answer = await read.answer
  assert.equal(answer.status, 502)
  assert.match(answer.text, /Refresh to check access/)
  assert.equal(says(answer), 0)
})

test('whoever signs out while they wait gets nothing, and their place is free at once', async (t) => {
  const { browser, line, occupy } = await start(t)
  const release = await occupy()
  const { open, send } = await browser(jonas)
  const read = open()
  await until(() => line.waiting === 1)
  assert.equal((await send('/api/logout', {}).answer).status, 200)
  const answer = await read.answer
  assert.equal(answer.status, 401)
  assert.equal(says(answer), 0)
  assert.equal(line.waiting, 0)
  await release()
})

test('a session that ends while its read waits gets nothing', async (t) => {
  const { browser, line, now, occupy } = await start(t)
  const release = await occupy()
  const { open } = await browser(jonas)
  const read = open()
  await until(() => line.waiting === 1)
  now.ms += 31 * 60_000
  await release()
  const answer = await read.answer
  assert.equal(answer.status, 401)
  assert.equal(says(answer), 0)
})

test('whoever closes the page leaves the line at once', async (t) => {
  const { browser, line, occupy, reads } = await start(t)
  const release = await occupy()
  const { open } = await browser(jonas)
  const read = open()
  await until(() => line.waiting === 1)
  read.close()
  await until(() => line.waiting === 0)
  await until(() => reads.ended === reads.started)
  // And they can come back at once.
  await release()
  const again = await open().answer
  assert.equal(again.status, 200, again.text)
})

test('someone who reloads again and again has one place at most', async (t) => {
  const { browser, line, occupy } = await start(t)
  const release = await occupy()
  const { open } = await browser(jonas)
  const other = await browser(carol)
  let last
  let most = 0
  for (let i = 0; i < 6; i++) {
    last?.close()
    last = open()
    await until(() => line.waiting >= 1)
    most = Math.max(most, line.waiting)
    await pause(10)
  }
  const theirs = other.open()
  await until(() => line.waiting === 2)
  assert.equal(most, 1)
  await release()
  for (const { status, text } of await Promise.all([last.answer, theirs.answer]))
    assert.equal(status, 200, text)
})

test('after a long wait, it says that the console is busy, and nothing else', async (t) => {
  const { browser, occupy } = await start(t, { limits: { longest: 100 } })
  const release = await occupy()
  const { open } = await browser(jonas)
  const answer = await open().answer
  assert.equal(answer.status, 503)
  const { error, busy } = JSON.parse(answer.text)
  assert.equal(busy, true)
  assert.match(error, /console is busy.*Try again/)
  assert.doesNotMatch(error, /server|unavailable|nothing|missing|access/i)
  await release()
  // Nothing of it is left behind.
  assert.equal((await open().answer).status, 200)
})

test('the check of an open page never waits in line', async (t) => {
  const { browser, line, occupy } = await start(t)
  const release = await occupy()
  const { send } = await browser(jonas)
  const answer = await send('/api/access', {}).answer
  assert.equal(answer.status, 200, answer.text)
  assert.equal(line.waiting, 0)
  await release()
})

test('reads that give way to each other each get their own Space, whole', async (t) => {
  const sizes = { [spaceOf('garden')]: 1500, [spaceOf('kitchen')]: 900 }
  // None gets in line, so all of them work at the same time.
  const { browser } = await start(t, { limits: { ordinary: 1e6 }, sizes })
  const people = await Promise.all([
    browser(jonas),
    browser(carol),
    browser(jonas, 'kitchen'),
    browser(carol, 'kitchen'),
  ])
  const alone = []
  for (const { open } of people) alone.push(await open().answer)
  assert.equal(says(alone[0]), 1500)
  assert.equal(says(alone[2]), 900)
  assert(!alone[2].text.includes('garden says'))
  const together = await Promise.all(people.map(({ open }) => open().answer))
  assert.deepEqual(together, alone)
})

test('whoever signs out while their read gives way gets nothing', async (t) => {
  const { browser, reads } = await start(t, { sizes: { [spaceOf('garden')]: 1500 } })
  const { open, send } = await browser(jonas)
  const read = open()
  await until(() => reads.started === 1)
  assert.equal((await send('/api/logout', {}).answer).status, 200)
  const answer = await read.answer
  assert.equal(answer.status, 401)
  assert.equal(says(answer), 0)
})

test('a guest who left a read and came back keeps what they accepted since', async (t) => {
  const line = createLine({ busy: tooBusy, ordinary: 20, lapse: 5000 })
  const space = spaceOf('garden')
  const members = [
    { did: mira, read: true, write: true },
    { did: jonas, read: true, write: true },
  ]
  let ended = 0
  const read = async () => {
    try {
      await work(60)
    } finally {
      ended++
    }
    const records = history(space, 3)
    const revisions = new Map(records.map((r) => [identity({ ...r, space }), cid]))
    const result = { snapshot: { space, records }, revisions }
    return { result, members, additional: [], invalid: 0, recheck: async () => {} }
  }
  const service = 'https://pds.example.org'
  const origin = 'https://console.example.org'
  const finish = async () => ({
    ...{ agent: { did: jonas }, identifier: jonas, space, role: 'writer' },
    close: async () => {},
  })
  const app = createConsole({
    ...{ origin, services: [service], line },
    oauth: { begin: async () => ({ url: service, finish }) },
    open: async () => ({
      ...{ did: jonas, close: async () => {} },
      open: () => ({
        members: async () => members,
        snapshotWithMembers: read,
        snapshotWithCollections: read,
      }),
    }),
  })
  t.after(() => app.shutdown())
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  let cookie, csrf
  function send(path, body) {
    const req = request({
      ...{ host: '127.0.0.1', port: app.server.address().port, path, agent: false },
      method: body ? 'POST' : 'GET',
      headers: {
        host: new URL(origin).host,
        ...(cookie && { cookie }),
        ...(body && { origin, 'content-type': 'application/json', 'x-csrf-token': csrf }),
      },
    })
    const answer = (async () => {
      const [res] = await once(req, 'response')
      cookie = res.headers['set-cookie']?.[0].split(';')[0] ?? cookie
      const text = (await res.toArray()).join('')
      return { status: res.statusCode, text }
    })()
    answer.catch(() => {})
    req.end(body && JSON.stringify(body))
    return { answer, close: () => req.destroy() }
  }
  const state = async () => {
    const found = JSON.parse((await send('/api/state').answer).text)
    csrf = found.csrf
    return found
  }
  const accept = async () => {
    const { approval } = await state()
    assert.equal((await send('/api/accept', { approval }).answer).status, 200)
  }
  await state()
  const login = { role: 'writer', target: space, service, intent: 'invitation' }
  assert.equal((await send('/api/login', login).answer).status, 200)
  await send('/oauth/callback?code=test').answer
  await accept()
  let inside, release
  const other = line.run({ person: 'somebody' }, async () => {
    await work(60)
    inside = true
    await new Promise((resolve) => (release = resolve))
  })
  await until(() => inside)
  const old = send('/api/history', {})
  await until(() => line.waiting === 1)
  old.close()
  await until(() => ended === 1)
  release()
  await other
  const again = await send('/api/history', {}).answer
  assert.equal(again.status, 200, again.text)
})
