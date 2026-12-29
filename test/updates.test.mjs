import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { consoleRequest, quickUpdates } from '../src/updates.mjs'
import { bindProject } from '../src/client.mjs'
import { snapshotCache } from '../src/cache.mjs'
import { createConsole } from '../web/server.mjs'
import { network } from './network.mjs'

const A = 'https://a.example.org'
const B = 'https://b.example.org'
const second = 1000
const minute = 60 * second
const space = (name) => 'at:space/did:web:alice.example.org/at.droidspace.project/' + name
const row = (key, console = A) => ({ key, console, space: space(key) })
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve))
}

// Time only moves in advance(). The console answers only when the test says so.
async function start(t, rows, { check = async () => {} } = {}) {
  let now = 1_700_000_000_000
  let sleepers = []
  let tokens = 0
  const sleeps = []
  const waits = []
  const issued = []
  const checks = []
  const controller = new AbortController()
  const on = {}
  function sleep(ms, signal) {
    sleeps.push(ms)
    return new Promise((resolve) => {
      const sleeper = { at: now + ms, resolve }
      sleepers.push(sleeper)
      signal.addEventListener('abort', resolve)
    })
  }
  function request(url, body, signal) {
    if (url.endsWith('/notify/token')) {
      const token = 'token-' + ++tokens
      issued.push({ url, ...body, token })
      return on.token ? on.token(token) : Promise.resolve({ token })
    }
    return new Promise((resolve, reject) => {
      const wait = { url, ...body, open: true }
      const settle = (fn) => (value) => {
        wait.open = false
        fn(value)
        return flush()
      }
      wait.answer = settle(resolve)
      wait.fail = settle(() => reject(Error('offline')))
      wait.changed = (...changed) => wait.answer({ changed, expired: [] })
      waits.push(wait)
      signal.addEventListener(
        'abort',
        settle(() => reject(signal.reason)),
      )
    })
  }
  const updates = quickUpdates({
    list: async () => rows.slice(),
    check: async (key) => {
      checks.push({ key, at: now })
      const registration = updates.registration(key)
      if (registration.current()) registration[on.refuse ? 'refused' : 'confirmed']()
      await check(key)
    },
    request,
    clock: () => now,
    sleep,
  })
  const done = updates.run(controller.signal)
  t.after(() => (controller.abort(), done))
  await flush()
  return {
    updates,
    waits,
    issued,
    checks,
    sleeps,
    on,
    controller,
    done,
    now: () => now,
    // Set the clock, as a person or NTP would. Running timers are not affected.
    step(ms) {
      now += ms
      for (const sleeper of sleepers) sleeper.at += ms
    },
    open: () => waits.filter((w) => w.open),
    last: () => waits.at(-1),
    long: () => sleeps.filter((ms) => ms >= 3 * second),
    async advance(ms) {
      const target = now + ms
      for (;;) {
        const next = sleepers.sort((a, b) => a.at - b.at)[0]
        if (!next || next.at > target) break
        sleepers = sleepers.slice(1)
        now = Math.max(now, next.at)
        next.resolve()
        await flush()
      }
      now = target
      await flush()
    },
    // Let the wait run its full time without news.
    async quiet() {
      const wait = waits.at(-1)
      await this.advance(wait.hold * second)
      await wait.changed()
    },
  }
}
// After the initial change, which every first wait reports.
async function settled(t, rows, options) {
  const h = await start(t, rows, options)
  await h.last().changed(...rows.map((_, i) => [i, 100]))
  await h.advance(5 * second)
  h.checks.length = 0
  return h
}

test('a change starts one check, and a burst is combined', async (t) => {
  const h = await settled(t, [row('garden')])
  for (let i = 1; i <= 5; i++) {
    await h.last().changed([0, 100 + i])
    if (i < 5) await h.advance(250)
  }
  assert.equal(h.checks.length, 1)
  await h.advance(10 * second)
  assert.equal(h.checks.length, 2)
  assert.ok(h.checks[1].at - h.checks[0].at >= 2000)
  assert.deepEqual(h.last().tokens, [['token-1', 105]])
})

test('a change during a slow check is checked afterwards, without delaying other Spaces', async (t) => {
  let finish
  const h = await settled(t, [row('garden'), row('orchard')], {
    check: (key) =>
      new Promise((resolve) =>
        key === 'garden' && finish !== undefined ? (finish = resolve) : resolve(),
      ),
  })
  finish = null
  await h.last().changed([0, 101])
  await h.advance(5 * second)
  await h.last().changed([0, 102], [1, 101])
  assert.deepEqual(
    h.checks.map((c) => c.key),
    ['garden', 'orchard'],
  )
  finish()
  await flush()
  assert.deepEqual(
    h.checks.map((c) => c.key),
    ['garden', 'orchard', 'garden'],
  )
})

test('Spaces share one request per console', async (t) => {
  const h = await start(t, [row('one'), row('two'), row('three'), row('four', B)])
  assert.deepEqual(h.waits.map((w) => [w.url, w.tokens.length, w.hold]).sort(), [
    [A + '/notify/wait', 3, 25],
    [B + '/notify/wait', 1, 25],
  ])
  assert.deepEqual(
    h.issued.map((i) => [i.url, i.space]),
    [
      [A + '/notify/token', space('one')],
      [B + '/notify/token', space('four')],
      [A + '/notify/token', space('two')],
      [A + '/notify/token', space('three')],
    ],
  )
})

test('one console being down does not affect another', async (t) => {
  const h = await start(t, [row('one'), row('two', B)])
  await h.waits[0].fail()
  await h.waits[1].changed([0, 7])
  assert.deepEqual(
    h.checks.map((c) => c.key),
    ['two'],
  )
})

test('a request covers at most 16 Spaces and the others keep the minute check', async (t) => {
  const h = await start(
    t,
    Array.from({ length: 18 }, (_, i) => row('space-' + i)),
  )
  assert.equal(h.last().tokens.length, 16)
  assert.equal(h.updates.relaxed('space-17'), false)
  assert.equal(h.updates.registration('space-17')?.current(), undefined)
})

test('a restarted console gets a new registration', async (t) => {
  const h = await settled(t, [row('garden')])
  await h.last().changed([0, 101])
  await h.advance(5 * second)
  assert.equal(h.updates.relaxed('garden'), true)
  h.checks.length = 0
  const old = h.updates.registration('garden')
  const before = old.current()
  assert.deepEqual(before, { endpoint: A, token: 'token-1' })
  await h.last().answer({ changed: [], expired: [0] })
  await h.advance(second)
  assert.equal(h.updates.relaxed('garden'), false)
  assert.equal(h.updates.registration('garden').current().token, 'token-2')
  // A read that began before the restart says nothing about the new token.
  old.confirmed()
  assert.deepEqual(h.last().tokens, [['token-2', 0]])
  assert.equal(h.checks.length, 0)
  await h.last().changed([0, 9])
  assert.equal(h.checks.length, 1)
  assert.equal(h.updates.relaxed('garden'), false)
})

test('minute checks relax only after a real notification', async (t) => {
  const h = await start(t, [row('garden')])
  const relaxed = () => h.updates.relaxed('garden')
  assert.equal(relaxed(), false)
  await h.last().changed([0, 100])
  await h.advance(5 * second)
  assert.equal(h.checks.length, 1)
  assert.equal(relaxed(), false)
  let revision = 100
  const prove = async () => {
    await h.last().changed([0, ++revision])
    await h.advance(5 * second)
    assert.equal(relaxed(), true)
  }
  await prove()
  h.updates.missed('garden')
  assert.equal(relaxed(), false)
  await prove()
  await h.last().fail()
  assert.equal(relaxed(), false)
  await h.advance(10 * second)
  await prove()
  await h.advance(50 * minute)
  assert.equal(relaxed(), false)
  assert.equal(h.updates.relaxed('unknown'), false)
})

test('a failed check returns to minute checks', async (t) => {
  let fail = false
  const h = await settled(t, [row('garden')], {
    check: async () => {
      if (fail) throw Error('offline')
    },
  })
  await h.last().changed([0, 101])
  await h.advance(5 * second)
  assert.equal(h.updates.relaxed('garden'), true)
  fail = true
  await h.last().changed([0, 102])
  await h.advance(5 * second)
  assert.equal(h.updates.relaxed('garden'), false)
  assert.ok(h.last().open, 'keeps waiting')
})

test('a refusal leaves the registration out for ten minutes', async (t) => {
  const h = await start(t, [row('garden')])
  h.on.refuse = true
  await h.last().changed([0, 100])
  const current = () => h.updates.registration('garden').current()
  assert.equal(h.checks.length, 1)
  assert.equal(current(), undefined)
  await h.last().changed([0, 101])
  await h.advance(9 * minute)
  assert.equal(current(), undefined)
  assert.equal(h.updates.relaxed('garden'), false)
  h.on.refuse = false
  h.checks.length = 0
  await h.advance(2 * minute)
  assert.equal(current().token, 'token-1')
  // Nothing else might read this Space, so the loop itself registers again.
  await h.last().changed()
  assert.equal(h.checks.length, 1)
})

test('failures back off', async (t) => {
  const h = await start(t, [row('garden')])
  for (let i = 0; i < 6; i++) {
    await h.last().fail()
    await h.advance(90 * second)
  }
  const near = (list, expected) => {
    assert.equal(list.length, expected.length)
    for (const [i, ms] of list.entries())
      assert.ok(Math.abs(ms - expected[i] * second) <= expected[i] * 200, ms + ' ' + i)
  }
  near(h.long(), [5, 10, 20, 40, 60, 60])
  await h.quiet()
  await h.last().fail()
  near(h.long().slice(6), [5])
  // Without a token there is nothing to wait for.
  await h.advance(10 * second)
  await h.last().changed([0, 100])
  await h.advance(5 * second)
  h.on.token = () => Promise.reject(Error('offline'))
  await h.last().answer({ changed: [], expired: [0] })
  await h.advance(4 * second)
  assert.equal(h.open().length, 0)
  near(h.long().slice(7), [5])
})

test('cut-off waits get shorter, and only for a day', async (t) => {
  const h = await start(t, [row('garden')])
  const holds = []
  for (let i = 0; i < 5; i++) {
    holds.push(h.last().hold)
    await h.advance(10 * second)
    await h.last().fail()
    await h.advance(90 * second)
  }
  assert.deepEqual(holds, [25, 12, 6, 5, 5])
  await h.quiet()
  assert.equal(h.last().hold, 5)
  await h.advance(24 * 60 * minute)
  await h.last().changed()
  assert.equal(h.last().hold, 25)
  // A console that is down at once says nothing about the length of a wait.
  await h.last().fail()
  await h.advance(90 * second)
  assert.equal(h.last().hold, 25)
})

test('a valid answer that comes early never shortens later waits', async (t) => {
  const h = await settled(t, [row('garden')])
  // A console that restarts first answers everyone who waits with nothing.
  for (let i = 0; i < 3; i++) {
    const before = h.long().length
    await h.advance(10 * second)
    await h.last().changed()
    assert.equal(h.long().length, before + 1, 'still backs off')
    while (!h.open().length) await h.advance(second)
    assert.equal(h.last().hold, 25)
    await h.last().changed([0, 200 + i])
    await h.advance(5 * second)
  }
})

test('a clock that is set back delays nothing and proves nothing', async (t) => {
  const h = await settled(t, [row('garden')])
  await h.last().changed([0, 101])
  await h.advance(5 * second)
  assert.equal(h.updates.relaxed('garden'), true)
  h.step(-180 * minute)
  assert.equal(h.updates.relaxed('garden'), false)
  h.checks.length = 0
  await h.last().changed([0, 102])
  assert.ok(Math.max(...h.sleeps) <= 72 * second, 'never sleeps for hours')
  assert.equal(h.checks.length, 1)
  // A refusal and a shortened wait don't last longer either.
  const registration = h.updates.registration('garden')
  registration.current()
  registration.refused()
  assert.equal(h.updates.registration('garden').current(), undefined)
  h.step(-180 * minute)
  assert.ok(h.updates.registration('garden').current())
  await h.last().changed([0, 103])
  await h.advance(5 * second)
  await h.last().fail()
  while (!h.open().length) await h.advance(second)
  assert.equal(h.last().hold, 12)
  h.step(-180 * minute)
  await h.last().changed([0, 104])
  await h.advance(second)
  assert.equal(h.last().hold, 25)
})

test('a marker that was replaced on the console is no proof of a notification', async (t) => {
  const h = await settled(t, [row('garden')])
  // The console dropped its marker, so the new number has nothing to do with the old.
  for (const revision of [1_500_000_000, 40]) {
    h.checks.length = 0
    await h.last().changed([0, revision])
    await h.advance(5 * second)
    assert.equal(h.checks.length, 1)
    assert.equal(h.updates.relaxed('garden'), false)
  }
  await h.last().changed([0, 41])
  await h.advance(5 * second)
  assert.equal(h.updates.relaxed('garden'), true)
})

test('a check that is due is dropped with its Space', async (t) => {
  const rows = [row('garden'), row('orchard')]
  const h = await settled(t, rows)
  await h.last().changed([0, 101])
  await h.advance(500)
  // Due two seconds after the first check. The Space is gone by then.
  await h.last().changed([0, 102])
  rows.shift()
  await h.advance(10 * second)
  assert.deepEqual(h.last().tokens, [['token-2', 100]])
  assert.equal(h.checks.length, 1)
})

test('odd answers count as failures', async (t) => {
  const h = await start(t, [row('garden')])
  for (const answer of [
    'changed',
    null,
    {},
    { changed: [[1, 5]], expired: [] },
    { changed: [[-1, 5]], expired: [] },
    { changed: [[0, 1.5]], expired: [] },
    { changed: [[0, '5']], expired: [] },
    { changed: [[0]], expired: [] },
    { changed: [], expired: [1] },
    { changed: [], expired: ['0'] },
    // Issued a moment ago, or nothing new long before the wait was over.
    { changed: [], expired: [0] },
    { changed: [], expired: [] },
  ]) {
    const before = h.long().length
    await h.last().answer(answer)
    assert.equal(h.long().length, before + 1, JSON.stringify(answer))
    assert.equal(h.open().length, 0)
    while (!h.open().length) await h.advance(second)
  }
  assert.equal(h.checks.length, 0)
})

test('an invalid token is never used', async (t) => {
  // The Space's server would refuse the whole request for the last ones.
  for (const token of [
    undefined,
    5,
    '',
    'x'.repeat(513),
    'é'.repeat(512),
    '\ud800',
    'a\nb',
  ]) {
    const h = await settled(t, [row('garden')])
    h.on.token = async () => ({ token })
    const { length } = h.waits
    await h.last().answer({ changed: [], expired: [0] })
    await h.advance(second)
    assert.equal(h.waits.length, length)
    assert.equal(h.updates.registration('garden').current(), undefined)
  }
})

test('a registration never gets old', async (t) => {
  const h = await settled(t, [row('garden')])
  const from = h.now()
  while (h.now() - from < 90 * minute) await h.quiet()
  const times = [from, ...h.checks.map((c) => c.at)]
  assert.ok(h.checks.length >= 3 && h.checks.length <= 4)
  for (const [i, at] of times.slice(1).entries()) assert.ok(at - times[i] <= 30 * minute)
})

test('a Space that is no longer listed is dropped', async (t) => {
  const rows = [row('garden'), row('orchard')]
  const h = await settled(t, rows)
  const registration = h.updates.registration('garden')
  rows.shift()
  await h.last().changed([0, 101], [1, 101])
  await h.advance(second)
  assert.deepEqual(h.last().tokens, [['token-2', 101]])
  assert.equal(h.updates.registration('garden'), undefined)
  assert.equal(registration.current(), undefined)
  rows.push(row('meadow', B))
  await h.quiet()
  assert.ok(
    h.open().some((w) => w.url.startsWith(B)),
    'a new console is followed',
  )
  rows.length = 0
  for (const wait of h.open()) await wait.changed([0, 500])
  await h.advance(second)
  assert.equal(h.open().length, 0)
})

test('stopping ends the open request and starts no check', async (t) => {
  const h = await settled(t, [row('garden')])
  await h.last().changed([0, 101])
  await h.advance(second)
  // This change waits for the two seconds between checks.
  await h.last().changed([0, 102])
  await h.advance(500)
  assert.equal(h.checks.length, 1)
  assert.equal(h.open().length, 1)
  h.controller.abort()
  await h.done
  assert.equal(h.open().length, 0)
  const { length } = h.waits
  await h.advance(10 * minute)
  assert.equal(h.checks.length, 1)
  assert.equal(h.waits.length, length)
  assert.equal(h.updates.registration('garden'), undefined)
  assert.equal(h.updates.relaxed('garden'), false)
})

test('requests to a console accept only HTTPS and small JSON answers', async (t) => {
  let answer
  const sent = []
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    sent.push(new Request(input, init))
    return answer()
  })
  const { request, close } = consoleRequest()
  t.after(close)
  const signal = new AbortController().signal
  const post = () =>
    request('https://console.invalid/notify/token', { space: space('garden') }, signal)
  const json = (body, init) => () =>
    new Response(body, { headers: { 'content-type': 'application/json' }, ...init })
  answer = json('{"token":"x"}')
  assert.deepEqual(await post(), { token: 'x' })
  assert.equal(sent[0].method, 'POST')
  assert.equal(sent[0].redirect, 'error')
  for (const next of [
    json('{"token":"x"}', { status: 503 }),
    json('{'),
    json(JSON.stringify({ token: 'x'.repeat(20000) })),
    () => new Response('{"token":"x"}', { headers: { 'content-type': 'text/html' } }),
  ]) {
    answer = next
    await assert.rejects(post())
  }
  const { length } = sent
  await assert.rejects(request('http://console.invalid/notify/token', {}, signal))
  assert.equal(sent.length, length)
})

test(
  'a teammate’s message arrives within a second of being sent',
  { timeout: 60000 },
  async (t) => {
    const net = await network()
    t.after(net.close)
    const { alice, bob, carol } = net
    const where = await alice.create('quick')
    await net.processAll()
    const owner = bindProject(alice, where)
    await owner.grant(bob.did, 'writer')
    await owner.grant(carol.did, 'reader')
    await net.processAll()
    await bob.open(where).agree()
    await net.processAll()

    const port = await new Promise((resolve) => {
      const probe = createServer().listen(0, '127.0.0.1', () => {
        const { port } = probe.address()
        probe.close(() => resolve(port))
      })
    })
    // The console checks the Host header. TLS ends in front of it.
    const app = createConsole({
      origin: 'https://localhost:' + port,
      services: ['https://pds.example.org'],
      oauth: { metadata: () => null },
    })
    app.server.listen(port, '127.0.0.1')
    await once(app.server, 'listening')
    let stopped
    const stop = () => (stopped ??= app.shutdown())
    t.after(stop)

    const cache = snapshotCache()
    const seen = new Map()
    let confirmed = 0
    const read = async (key) => {
      const registration = updates.registration(key)
      // The bb plugin also reads the roster first, on the same connection.
      const project = bindProject(carol, where, cache, registration)
      await project.members()
      const { records } = await project.history()
      if (updates.registration(key)?.current()) confirmed++
      for (const { value } of records)
        if (value.text && !seen.has(value.text)) seen.set(value.text, performance.now())
    }
    const updates = quickUpdates({
      list: async () => [
        { key: 'quick', console: 'http://localhost:' + port, space: where },
      ],
      check: read,
      request: async (url, body, signal) => {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal,
        })
        assert.equal(res.status, 200)
        return res.json()
      },
    })
    const controller = new AbortController()
    const done = updates.run(controller.signal)
    t.after(() => (controller.abort(), done))
    const until = async (ready) => {
      const deadline = Date.now() + 10000
      while (!ready()) {
        assert.ok(Date.now() < deadline, 'timed out')
        await delay(5)
      }
    }
    await until(() => confirmed)
    const writer = bindProject(bob, where)
    const times = []
    const plain = []
    for (let i = 0; i < 3; i++) {
      // A second change within two seconds is deliberately combined.
      await delay(2100)
      let sent
      await writer.append(
        {
          threadKey: 'thread',
          turnKey: 'turn-' + i,
          title: 'Thread',
          prompt: 'Question ' + i,
          reply: 'Answer ' + i,
        },
        () => ((sent = performance.now()), true),
      )
      await until(() => seen.has('Answer ' + i))
      times.push(Math.round(seen.get('Answer ' + i) - sent))
      // The same read with nothing to wait for, as a measure of this machine.
      const from = performance.now()
      await read('plain')
      plain.push(Math.round(performance.now() - from))
    }
    t.diagnostic(
      'ms from approval to read: ' +
        times.join(', ') +
        '. A plain read: ' +
        plain.join(', '),
    )
    // A busy machine slows every step. Delivery is about two plain reads, so
    // allow five there. A wait added to delivery still fails.
    const limit = Math.max(1000, 5 * Math.max(...plain))
    for (const ms of times) assert.ok(ms < limit, times.join() + ' over ' + limit)
    assert.equal(updates.relaxed('quick'), true)

    await stop()
    await until(() => !updates.relaxed('quick'))
    await writer.append(
      {
        threadKey: 'thread',
        turnKey: 'later',
        title: 'Thread',
        prompt: 'Question later',
        reply: 'Answer later',
      },
      () => true,
    )
    await net.processAll()
    await read('quick')
    assert.ok(seen.has('Answer later'))
  },
)
