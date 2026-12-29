import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick, setTimeout as pause } from 'node:timers/promises'
import { memory, memoryAndState } from '../src/memory.mjs'
import { allow, due, pace, turn } from '../src/turns.mjs'
import { everything, issue, limitedSpace, mapping } from './limited.mjs'

const spin = (ms) => {
  const end = performance.now() + ms
  while (performance.now() < end);
}
// Work for `ms` that gives way like a large read.
async function work(ms, steps = []) {
  const end = performance.now() + ms
  while (performance.now() < end) {
    spin(1)
    if (due()) await turn()
    steps.push(performance.now())
  }
}

test('long work lets others in every few milliseconds', async () => {
  let done = false
  const waits = []
  const visitor = (async () => {
    while (!done) {
      const from = performance.now()
      await tick()
      waits.push(performance.now() - from)
    }
  })()
  await work(300)
  done = true
  await visitor
  assert(waits.length > 10, String(waits.length))
  waits.sort((a, b) => a - b)
  assert(waits[Math.floor(waits.length / 2)] < 30, String(waits))
})

test('several at once take turns, one step at a time', async () => {
  // Each of five steps in one round of the event loop would add up for everybody else.
  let rounds = 0
  let done = false
  const count = (async () => {
    while (!done) {
      await tick()
      rounds++
    }
  })()
  const from = performance.now()
  await Promise.all(Array.from({ length: 5 }, () => work(200)))
  const lasted = performance.now() - from
  done = true
  await count
  assert(lasted / rounds < 30, `${lasted} ms in ${rounds} rounds`)
})

test('a time limit for a server ends while nothing else happens', async () => {
  const from = performance.now()
  const signal = allow(80)
  assert.equal(signal.aborted, false)
  await pause(200)
  assert.equal(signal.aborted, true)
  assert.equal(signal.reason.name, 'TimeoutError')
  assert(performance.now() - from >= 80)
})

test('time in which this process was busy is not held against a server', async () => {
  const signal = allow(100)
  // Whatever came in meanwhile can only be read after this.
  spin(300)
  await tick()
  await tick()
  await pause(20)
  assert.equal(signal.aborted, false)
  // It still ends, and doesn't start anew.
  await pause(400)
  assert.equal(signal.aborted, true)
})

test('looking a citation up in earlier mappings gives way, and finds the same', async () => {
  const owner = 'did:web:project.example.org'
  const bob = 'did:web:bob.example.org'
  const space = `at:space/${owner}/at.droidspace.project/lab`
  const s = limitedSpace(space, owner, [bob])
  const install = async (version) =>
    s.install(
      await s.offer(await s.lens(bob, mapping({ version })), [everything]),
      everything.id,
    )
  await install(1)
  await s.record(bob, issue(), 'first')
  const { resources } = await memory(s.project, space)
  const old = resources[0].passages[0].citation
  for (let version = 2; version < 6; version++) await install(version)
  for (let n = 0; n < 1500; n++) await s.record(bob, issue(), 'k' + n)
  const { at: thread } = await s.say(owner, 'plan', { title: 'Night plans' })
  // One that an earlier mapping has, and one that nobody has.
  const text = `See ${old} and dsc1_${'0'.repeat(64)}.`
  await s.say(owner, 'one', { thread, kind: 'observation', text })
  const read = await memoryAndState(s.project, space, [])
  let from = performance.now()
  const expected = read.cited()
  const once = performance.now() - from
  assert.equal(expected.length, 1)
  assert.equal(expected[0].citation, old)
  assert(once > 100, `Too little to tell: ${once} ms`)
  const waits = []
  let done = false
  const visitor = (async () => {
    while (!done) {
      from = performance.now()
      await tick()
      waits.push(performance.now() - from)
    }
  })()
  try {
    assert.deepEqual(await read.citedInTurns(), expected)
  } finally {
    done = true
    await visitor
  }
  assert(Math.max(...waits) < once / 2, `${Math.max(...waits)} of ${once} ms`)
})

test('a time limit also ends where nobody counts the idle time', async (t) => {
  // Not every runtime that the bb plugin may run in does.
  const none = { idle: 0, active: 0, utilization: 0 }
  t.mock.method(performance, 'eventLoopUtilization', () => none)
  const signal = allow(80)
  await pause(200)
  assert.equal(signal.aborted, true)
})

test('a time limit also ends in a process that is never idle', async () => {
  const signal = allow(50)
  const from = performance.now()
  while (!signal.aborted && performance.now() - from < 1000) {
    spin(5)
    await tick()
  }
  const lasted = performance.now() - from
  assert.equal(signal.aborted, true)
  assert.equal(signal.reason.name, 'TimeoutError')
  assert(lasted > 100 && lasted < 600, String(lasted))
})

test('several who work on one thing stay as far along as each other', async () => {
  const pausing = pace()
  const at = [0, 0, 0]
  let [apart, pauses] = [0, 0]
  await Promise.all(
    at.map(async (_, i) => {
      for (let n = 0; n < 40; n++) {
        await null
        const giving = pausing()
        if (giving) {
          pauses++
          await giving
        }
        spin(1)
        at[i]++
        apart = Math.max(apart, Math.max(...at) - Math.min(...at))
      }
    }),
  )
  assert(pauses > 10, String(pauses))
  assert(apart <= 2, String(apart))
})
