import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { allow, due, turn } from '../src/turns.mjs'
import { createLine } from '../src/line.mjs'

class Busy extends Error {}
const lineOf = (options) =>
  createLine({
    ordinary: 30,
    lapse: 100,
    longest: 2000,
    whole: 5000,
    busy: () => new Busy(),
    ...options,
  })
// Work for `ms` that gives way like a large read.
async function work(ms, steps, name) {
  let left = ms
  while (left > 0) {
    const from = performance.now()
    while (performance.now() - from < 2);
    left -= 2
    steps?.push(name)
    if (due()) await turn()
  }
}
const until = async (ok) => {
  for (let i = 0; i < 400 && !ok(); i++) await pause(5)
  assert(ok(), String(ok))
}
// A read that has its place, and keeps it until told.
function hold(line, person = 'holder') {
  const held = { on: true, in: false }
  held.done = line.run({ person }, async () => {
    await work(80)
    held.in = true
    while (held.on) await work(4)
  })
  held.end = () => ((held.on = false), held.done)
  return held
}

test('a small read never waits, and large ones work one after the other', async () => {
  // On a busy machine each of the small one's five steps can count as 20 ms.
  const line = lineOf({ ordinary: 150 })
  const order = []
  let small = false
  const large = (name) =>
    line.run({ person: name }, async () => {
      await work(400, order, name)
      // It has the place until the small one is through, or for a second if that waits.
      for (let i = 0; i < 250 && !small; i++) await work(4)
      order.push(name + ' done')
    })
  const both = [large('a'), large('b')]
  await until(() => line.waiting)
  await line.run({ person: 'c' }, () => work(10))
  order.push('small done')
  small = true
  await Promise.all(both)
  const end = order.findIndex((what) => what.endsWith(' done') && what !== 'small done')
  assert(order.indexOf('small done') < end, 'the small one got through')
  // Once the first is done, the other one still has most of its work to do.
  const rest = order.slice(end).filter((name) => name === 'a' || name === 'b').length
  assert(rest > 60, String(rest))
})

test('with no work of its own before, a read is in line before it begins', async () => {
  const line = lineOf({ ordinary: 0 })
  const begun = []
  const read = (person) => line.run({ person }, () => (begun.push(person), work(40)))
  const all = [read('a'), read('b')]
  // Where nobody is in front, not even a round of the event loop passes.
  await null
  assert.deepEqual(begun, ['a'])
  await all[0]
  await all[1]
  assert.deepEqual(begun, ['a', 'b'])
  // Whoever hangs still makes room.
  const never = Promise.withResolvers()
  const hangs = line.run({ person: 'c' }, () => never.promise)
  await read('d')
  never.resolve()
  await hangs
})

test('how much is free can be said for one read alone', async () => {
  // Whoever is known to be small doesn't wait where the others do from their first step.
  const line = lineOf({ ordinary: 0 })
  const first = hold(line)
  await until(() => first.in)
  const waits = line.run({ person: 'b' }, () => work(10))
  await line.run({ person: 'c', ordinary: 500 }, async (place) => {
    await work(20)
    assert.equal(place.large, false)
  })
  assert.equal(line.waiting, 1)
  // One that has grown waits as soon as it has used that up.
  let done = false
  const grown = line.run({ person: 'd', ordinary: 20 }, () => work(60))
  grown.then(() => (done = true))
  await until(() => line.waiting === 2)
  assert.equal(done, false)
  await first.end()
  await Promise.all([waits, grown])
})

test('whoever leaves is gone at once, and the next one gets in', async () => {
  const line = lineOf()
  const first = hold(line)
  await until(() => first.in)
  const leaving = new AbortController()
  const gone = Error('left')
  let worked = 0
  const second = line.run({ person: 'b', signal: leaving.signal }, async () => {
    await work(60)
    worked++
  })
  let third
  const after = line.run({ person: 'c' }, () => work(60)).then(() => (third = true))
  await until(() => line.waiting === 2)
  leaving.abort(gone)
  await assert.rejects(second, (error) => error === gone)
  assert.equal(line.waiting, 1)
  await first.end()
  await after
  assert.equal(third, true)
  assert.equal(worked, 0)
  // The one who has the place can leave too.
  const leave = new AbortController()
  const holding = line.run({ person: 'd', signal: leave.signal }, () => work(100000))
  const last = line.run({ person: 'e' }, () => work(60))
  await until(() => line.waiting === 1)
  leave.abort(gone)
  await assert.rejects(holding, (error) => error === gone)
  await last
  assert.equal(line.waiting, 0)
})

test('someone who has left before it starts gets nothing', async () => {
  const line = lineOf()
  const signal = AbortSignal.abort(Error('left'))
  await assert.rejects(
    line.run({ person: 'a', signal }, () => assert.fail('started')),
    /left/,
  )
})

test('a read that fails frees its place', async () => {
  const line = lineOf()
  for (const fail of [
    async () => {
      await work(60)
      throw Error('failed')
    },
    () => {
      throw Error('failed')
    },
  ]) {
    const failing = line.run({ person: 'a' }, fail)
    const next = line.run({ person: 'b' }, () => work(60))
    await assert.rejects(failing, /failed/)
    await next
  }
  assert.equal(line.waiting, 0)
})

test('one that hangs, or waits for a server, keeps nobody out', async () => {
  const line = lineOf()
  let answer
  const server = new Promise((resolve) => (answer = resolve))
  const order = []
  const slow = line.run({ person: 'a' }, async () => {
    await work(60)
    await server
    await work(60)
    order.push('slow')
  })
  await line.run({ person: 'b' }, () => work(60)).then(() => order.push('other'))
  answer()
  await slow
  assert.deepEqual(order, ['other', 'slow'])
})

// A server that answers again and again, each time with a little work, until `ended`.
async function slowly(ended, steps) {
  await work(60)
  for (let i = 0; i < 50 && !ended(); i++) {
    await pause(80)
    await work(12)
    steps?.push(i)
  }
}
test('a place is for work, so one whose server is slow makes room', async () => {
  const line = lineOf({ lapse: 300, longest: 10000, whole: 10000 })
  let done = false
  const steps = []
  const slow = line.run({ person: 'a' }, () => slowly(() => done, steps))
  await until(() => steps.length > 1)
  await line.run({ person: 'b' }, () => work(100))
  done = true
  await slow
  assert(steps.length < 25, String(steps.length))
})

test('two slow ones neither keep a third out nor pass the place on at every step', async () => {
  let entered = 0
  const check = () => entered++
  const line = lineOf({ lapse: 300, longest: 10000, whole: 10000 })
  let done = false
  const steps = []
  const slow = ['a', 'b'].map((person) =>
    line.run({ person, check }, () => slowly(() => done, steps)),
  )
  await until(() => line.waiting)
  await line.run({ person: 'c' }, () => work(100))
  assert(steps.length < 50, String(steps.length))
  await until(() => steps.length > 50)
  done = true
  await Promise.all(slow)
  assert(entered < steps.length / 3, `${entered} times in ${steps.length} steps`)
})

test('a large read with a quick server keeps its place until it is done', async () => {
  const line = lineOf({ lapse: 100 })
  const order = []
  const first = line.run({ person: 'a' }, async () => {
    for (let i = 0; i < 40; i++) {
      await work(20, order, 'a')
      await pause(5)
    }
  })
  await until(() => order.length > 30)
  await Promise.all([first, line.run({ person: 'b' }, () => work(100, order, 'b'))])
  // Before it has to wait, the other one has had its first steps.
  const between = order.slice(0, order.lastIndexOf('a')).filter((name) => name === 'b')
  assert(between.length < 25, String(between.length))
})

test('waiting has an end of its own, and so has a read', async () => {
  const line = lineOf({ longest: 150 })
  const first = hold(line)
  await until(() => first.in)
  const from = performance.now()
  await assert.rejects(
    line.run({ person: 'b' }, () => work(100)),
    Busy,
  )
  const lasted = performance.now() - from
  assert(lasted > 150 && lasted < 1000, String(lasted))
  assert.equal(line.waiting, 0)
  await first.end()
  // Even one that never comes back.
  const whole = lineOf({ whole: 100 })
  await assert.rejects(
    whole.run({ person: 'b' }, () => new Promise(() => {})),
    Busy,
  )
})

test('a person has one place, however many reads they start', async () => {
  const line = lineOf()
  const first = hold(line)
  await until(() => first.in)
  const order = []
  const read = (person) =>
    line.run({ person }, () => work(60)).then(() => order.push(person))
  const all = []
  for (const person of ['many', 'many', 'many', 'one', 'two']) {
    const before = line.waiting
    all.push(read(person))
    await until(() => line.waiting === before + 1)
  }
  await first.end()
  await Promise.all(all)
  assert.deepEqual(order, ['many', 'one', 'two', 'many', 'many'])
})

test('it asks again whether somebody may go on after they waited', async () => {
  const line = lineOf()
  const first = hold(line)
  await until(() => first.in)
  let allowed = true
  const check = () => {
    if (!allowed) throw Error('signed out')
  }
  let done = false
  const second = line.run({ person: 'b', check }, async () => {
    // As in a read that takes any failure of one part for a silent server.
    await work(60).catch(() => {})
    await work(60).catch(() => {})
    done = true
  })
  second.catch(() => {})
  const third = line.run({ person: 'c' }, () => work(60))
  await until(() => line.waiting === 2)
  allowed = false
  await first.end()
  await assert.rejects(second, /signed out/)
  await third
  await pause(50)
  assert.equal(done, true, 'only its result is dropped')
})

test('time in line is not held against a server', async () => {
  const line = lineOf({ lapse: 5000 })
  let inside = false
  // It has the place, and then this process has nothing to do.
  const first = line.run({ person: 'a' }, async () => {
    await work(60)
    inside = true
    await pause(500)
  })
  await until(() => inside)
  await line.run({ person: 'b' }, async (place) => {
    const limit = allow(200)
    await work(60)
    assert.equal(place.large, true)
    assert.equal(limit.aborted, false)
    // Now a server really takes too long.
    await pause(500)
    assert.equal(limit.aborted, true)
  })
  await first
  await line.run({ person: 'c' }, (place) => assert.equal(place.large, false))
})

// Counts as gone once Node has collected its garbage.
async function isGone(held) {
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc')
  for (let i = 0; held.deref() && i < 20; i++) {
    await pause(20)
    collect()
  }
  return !held.deref()
}

test('what a read gave does not stay in memory because of its time limits', async () => {
  const line = lineOf({})
  let made
  await line.run({ person: 'a' }, async () => {
    // A limit for a server goes on after the read, and knows the read that set it.
    allow(60000)
    const all = { records: Array(1000).fill('invented') }
    made = new WeakRef(all)
    return all
  })
  assert(await isGone(made))
})

test('nor does what it worked with, because of a connection that stays open', async (t) => {
  const line = lineOf({})
  // Made outside, so that all it knows is the read in which it began.
  let open
  const connect = () => (open = setInterval(() => {}, 60000))
  t.after(() => clearInterval(open))
  // As the bb plugin does it: both know the opened Space, and that remembers its last read.
  function read() {
    const space = { last: { records: Array(1000).fill('invented') } }
    const done = line.run({ person: 'a', check: () => assert(space.last) }, async () => {
      connect()
      return space.last.records.length
    })
    return { held: new WeakRef(space), done }
  }
  const { held, done } = read()
  assert.equal(await done, 1000)
  assert(await isGone(held))
})
