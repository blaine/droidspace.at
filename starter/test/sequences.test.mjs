// What people and the network can do between two steps of this app, at random: an edit, a
// withdrawal, a deletion, a comeback, a lost answer, a late request, a stop. After each step
// the same rules have to hold:
//
// 1. Whatever somebody withdrew is never shared again, unless a person shares it by hand.
// 2. No report says that nothing waits or fails while an item is missing in the Space.
// 3. An ordinary lost connection asks nobody.
// 4. A version that is left in the Space of such an item is named with its command.
// 5. Nothing is called withdrawn that nobody withdrew.
//
// The seed is fixed, so a run repeats. For a longer one:
//   SEQUENCES=5000 SEED=7 node --test test/sequences.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { hash } from '../src/check.mjs'
import { collection } from '../src/manager.mjs'
import { fingerprint, observe } from '../src/observe.mjs'
import { example } from './example.mjs'
import { cid, fixture, itemOf } from './manager.mjs'

const count = Number(process.env.SEQUENCES ?? 250)
const seed = Number(process.env.SEED ?? 1)

// Small, and the same on every computer.
function random(start) {
  let a = start >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
  return { next, pick: (list) => list[Math.floor(next() * list.length)] }
}

async function sequence(t, { next, pick }) {
  const f = await fixture(t)
  const { selector, item } = f.world
  let state = { version: 1 }
  let steps = Infinity
  const step = () => {
    if (--steps < 0) throw Error('stopped')
  }
  f.store = {
    load: () => structuredClone(state),
    save: (value) => (step(), (state = structuredClone(value)), step()),
    remove: () => (state = { version: 1 }),
    exclusive: (run) => run(),
  }
  // Some have an older Droidspace.
  f.forgetful = next() < 0.2
  let plain = !f.forgetful
  const trace = f.forgetful ? ['an older Droidspace'] : []
  const broken = []
  let there = true
  let taken = false
  let ever = false
  const own = () => f.of(item)
  const { withdraw } = f
  f.withdraw = (id, stays) => {
    const before = own().length
    withdraw(id, stays)
    if (id !== item || own().length === before) return
    plain = false
    // Older versions that go alone are no withdrawal.
    if (!stays) taken = ever = true
  }
  const { call } = f
  f.call = async (args, value) => {
    step()
    const mine = value && args[1] === 'capture' && itemOf(value) === item
    const write = mine && args.includes('--approve')
    // A late one was sent before the withdrawal, so nobody shares it again.
    if (write && taken && !own().some((r) => hash(r) === hash(value)))
      broken.push('rule 1: sent after a withdrawal')
    const out = await call(args, value)
    step()
    return out
  }
  const act = {
    edit: () => there && f.world.edit(),
    quietEdit: () => there && f.world.quietEdit(),
    withdraw: () => f.withdraw(item),
    withdrawOlder: () => own().length && f.withdraw(item, [own().at(-1)]),
    remove: () => there && (f.world.remove(), (there = false)),
    back: () => (example(f.dir), (there = true)),
    land: () => f.land(),
    soon: () => f.wait(1 / 60),
    // No request is on its way for longer than ten minutes.
    later: () => (f.land(), f.wait(1)),
    // Another version of Droidspace is installed.
    swap: () => ((f.forgetful = !f.forgetful), (plain = false)),
    cut: () => ((f.cut = f.log.length), (plain = false)),
  }
  async function run(name, how = {}) {
    trace.push([name, ...Object.entries(how).map((e) => e.join('='))].join(' '))
    steps = how.stop ?? Infinity
    if (how.stop) plain = false
    f.fail = ({ op, value, write }) => {
      if (op === 'history' && how.deaf) return 'down'
      if (op !== 'capture' || itemOf(value) !== item) return
      if (write) return how.write
      // So the run learns what became of the last write, and sends nothing.
      if (how.refused) return 'refused'
    }
    let done
    try {
      if (name === 'reconnect') {
        await f.run('disconnect')
        await f.connect()
      } else if (name === 'share') {
        const args = ['share', selector, cid, item]
        const { approval } = await f.run(...args)
        // A person has decided, also if the app stops before it sends anything.
        taken = false
        done = await f.run(...args, '--approve', approval)
      } else done = await f.run(...name.split(' '))
    } catch (e) {
      trace.push('  -> ' + e.message.slice(0, 90))
    }
    steps = Infinity
    f.fail = () => {}
    if (!state.grant) await f.connect()
    return done
  }
  async function check(done, clean) {
    const { withdrawn, undecided } = await f.run('status')
    const its = (rows) => rows.find((r) => r.id === item)
    const open = its(undecided)
    const row = open ?? its(withdrawn)
    if (row && plain) broken.push('rule 3: ' + row.reason)
    if (its(withdrawn) && !ever) broken.push('rule 5: ' + row.reason)
    if (!clean || !done) return
    const { failed, remaining, stopped } = f.reports.at(-1) ?? {}
    const quiet = f.reports.length && !stopped && !failed && !remaining
    if (row) {
      const at = [f.head.space, f.head.publisher, collection]
      const named = (r) => row.reason.includes(hash(JSON.stringify([...at, hash(r)])))
      if (own().length && !own().some(named)) broken.push('rule 4: ' + row.reason)
      if (open && quiet) broken.push('rule 2: a decision is open')
    } else if (quiet && there && !taken) {
      const opened = await f.source.open(selector)
      const now = await observe(f.source, opened, item, f.world.preset)
      const [last] = own().sort((a, b) => (a.revision > b.revision ? -1 : 1))
      if (!last || fingerprint(last) !== fingerprint(now)) broken.push('rule 2: old text')
    }
  }
  await f.connect()
  // Each one begins with a lost answer, to a first version or to a later one.
  if (next() < 0.6) await run('sync')
  act.edit()
  trace.push('edit')
  await run('sync', { write: pick(['lost', 'late', 'late', 'down']) })
  const events =
    'edit quietEdit quietEdit back withdraw withdraw withdrawOlder remove land land soon later later cut cut swap'
  for (let i = 0; i < 9 && !broken.length; i++) {
    if (next() < 0.55) {
      const name = pick(events.split(' '))
      trace.push(name)
      act[name]()
      continue
    }
    const how = {}
    if (next() < 0.5) how.write = pick(['lost', 'lost', 'late', 'down', 'crossed', 'limit'])
    if (next() < 0.2) how.deaf = true
    if (next() < 0.2) how.refused = true
    if (next() < 0.15) how.stop = 1 + Math.floor(next() * 40)
    const name = pick(['sync', 'sync', 'sync', 'sync --full', 'share', 'reconnect'])
    const done = await run(name, how)
    await check(done, name.startsWith('sync') && !Object.keys(how).length)
  }
  // Then nothing happens any more, and everything has to come right.
  for (let i = 0; i < 3 && !broken.length; i++) {
    act.later()
    await check(await run('sync'), true)
  }
  return broken.length ? [broken[0], ...trace].join('\n    ') : undefined
}

test(`${count} random sequences from seed ${seed}`, async (t) => {
  const found = []
  for (let n = 0; n < count; n++) {
    const text = await sequence(t, random(seed * 1000003 + n))
    if (text) found.push(text)
  }
  const shortest = found.sort((a, b) => a.length - b.length).slice(0, 3)
  assert.equal(found.length, 0, `${found.length} of ${count}\n${shortest.join('\n')}`)
})
