// The whole life of this app in a practice Space. All data is synthetic. The app
// runs as its own process and reaches Droidspace only through its command.
// Usage: node test/practice.mjs DROIDSPACE_CHECKOUT
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import document from '../lens.json' with { type: 'json' }
import { presets } from '../src/record.mjs'
import * as source from '../src/source.mjs'
import { folder } from '../src/store.mjs'
import { example } from './example.mjs'

const [checkout] = process.argv.slice(2)
assert(checkout && isAbsolute(checkout), 'Give the absolute path of a Droidspace checkout.')
const { collection } = document.lenses[0]
// Gives this process a temporary folder that goes with it, also after an interrupt.
await import(pathToFileURL(join(checkout, 'test/loopback.mjs')))
const base = mkdtempSync(join(tmpdir(), 'app-practice-'))
const dir = join(base, 'space')
const world = example(base)
const script = join(checkout, 'scripts/practice.mjs')
const server = spawn(process.execPath, [script, dir, '10'], { stdio: 'inherit' })
const closed = new Promise((done) => server.on('close', done))

// Passes a command on. If the file "interrupt" exists, the next record arrives,
// but the app is killed before it can learn that. If "drop" exists, it never arrives.
const command = join(base, 'droidspace')
const shim = `#!/usr/bin/env node
const { spawnSync } = require('node:child_process')
const { existsSync, rmSync } = require('node:fs')
const args = process.argv.slice(2)
const write = args.includes('capture') && args.includes('--approve')
const drop = ${JSON.stringify(join(base, 'drop'))}
if (write && existsSync(drop)) {
  rmSync(drop)
  process.exit(1)
}
const { status } = spawnSync(${JSON.stringify(join(dir, 'droidspace'))}, args, { stdio: 'inherit' })
const flag = ${JSON.stringify(join(base, 'interrupt'))}
if (write && existsSync(flag)) {
  rmSync(flag)
  process.kill(process.ppid, 'SIGKILL')
}
process.exitCode = status ?? 1
`
writeFileSync(command, shim, { mode: 0o700 })

const env = { PATH: process.env.PATH, HOME: base, DROIDSPACE_CLI: command }
const start = (file, args, input = '') =>
  new Promise((done) => {
    const child = spawn(file, args, { env })
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d))
    child.stderr.setEncoding('utf8').on('data', (d) => (err += d))
    child.stdin.end(input)
    child.on('close', (code) => done({ code, out, err }))
  })
const json = ({ code, out, err }) => {
  assert.equal(code, 0, err + out)
  return JSON.parse(out)
}
const bin = join(import.meta.dirname, '..', 'bin.mjs')
const app = (profile, ...args) =>
  start(process.execPath, [bin, '--profile', profile, ...args])
const cli = (profile, ...args) => start(command, ['--profile', profile, ...args])
// A person reviews here. This script stands in for that person.
async function approved(run, ...args) {
  const { approval } = json(await run(...args))
  return json(await run(...args, '--approve', approval))
}
const worker = async (...args) => json(await app('worker', ...args))
const ask = async (words) => json(await cli('reader', 'evidence', words)).matches
// With the copies that a newer one replaced.
const total = async () => json(await cli('reader', 'memory', '--all')).total

try {
  const ready = join(dir, 'ready')
  while (!existsSync(ready) && server.exitCode === null)
    await new Promise((done) => setTimeout(done, 100))
  assert(existsSync(ready), 'The practice Space did not start.')
  const { space, people } = JSON.parse(readFileSync(join(dir, 'practice.json'), 'utf8'))
  const { alice, bob } = people

  json(await cli('offers', 'login', bob.pds, space, 'provider'))
  json(await cli('worker', 'login', bob.pds, space, 'worker:' + collection))
  json(await cli('manager', 'login', alice.pds, space, 'manager'))
  await approved(app, 'offers', 'publish')
  const { ref } = await approved(app, 'offers', 'offer', world.selector)
  await approved(cli, 'manager', 'apps', 'install', ref.repo, ref.rkey, world.preset)
  const { installations } = json(await cli('manager', 'apps', 'list'))
  const { cid, limit } = installations.find((i) => i.collection === collection)
  const { fields } = presets.find((p) => p.id === world.preset)
  assert.deepEqual(limit, { fields }, 'Droidspace holds the app to the choice')
  const connect = () => approved(app, 'worker', 'connect', world.selector, cid)

  // One item by hand, linked to what someone said about it.
  const said = JSON.stringify({ title: 'A talk', prompt: 'Is it?', reply: 'It is.' })
  const talk = (...args) =>
    start(command, ['--profile', 'writer', 'share', 'talk', 'one', ...args], said)
  const { answerId } = await approved(talk)
  const others = await total()
  const records = async () => (await total()) - others
  const linked = [world.selector, cid, world.item, '--message', answerId]
  const shared = await approved(app, 'worker', 'share', ...linked)
  assert.equal(shared.created, true)
  const context = async (words) => {
    const { id } = (await ask(words))[0]
    const { relations } = json(await cli('reader', 'memory', id)).item
    return relations.map((r) => [r.status, r.id])
  }
  assert.deepEqual(await context(world.words), [['linked', answerId]])
  console.log('ok offer, install and share one item linked to a message')

  assert.equal((await connect()).connected, true)
  assert.equal(await records(), 1, 'consent alone shares nothing')
  const first = await worker('sync')
  // What another member reads about the app itself.
  const about = async () => {
    const { installations } = json(await cli('reader', 'apps', 'list'))
    return installations.find((i) => i.collection === collection)
  }
  const { name } = await source.open(world.selector)
  const { namesSource } = presets.find((p) => p.id === world.preset)
  const told = async () => {
    const { report } = await about()
    const { until, ...claim } = report.standing
    const known = namesSource ? { source: name } : {}
    assert.deepEqual(claim, { state: 'current', ...known })
    assert.equal(Date.parse(until) - Date.parse(report.at), 48 * 3600000)
    return until
  }
  const until = await told()
  assert.deepEqual([first.receipts.length, first.unchanged], [world.count - 1, 1])
  const [found] = await ask(world.words)
  const quoted = json(await cli('reader', 'quote', found.citation))
  assert(quoted.passage.text.includes(world.words))
  assert.deepEqual([found.ref.repo, found.app.status], [bob.did, 'installed'])
  console.log('ok the first sync is found and cited by a reader')

  assert.deepEqual((await worker('sync')).receipts, [])
  assert.equal(await records(), world.count)
  assert.equal(await told(), until, 'a quiet run soon after reports nothing')
  // As if the last report were a day old.
  const file = join(base, folder, 'worker.json')
  const state = JSON.parse(readFileSync(file, 'utf8'))
  for (const [key, time] of Object.entries(state.told))
    state.told[key] = new Date(Date.parse(time) - 24 * 3600000).toISOString()
  writeFileSync(file, JSON.stringify(state))
  assert.deepEqual((await worker('sync')).receipts, [])
  assert((await told()) > until, 'a quiet run a day later says that sharing goes on')
  console.log('ok a repeat finds nothing new')

  world.edit()
  assert.equal((await worker('sync')).receipts.length, 1)
  const [edited] = await ask(world.edited)
  assert.equal(edited.observation.status, 'latest')
  assert.deepEqual(await context(world.edited), [['linked', answerId]])
  const earlier = json(await cli('reader', 'quote', found.citation)).resource
  assert.equal(earlier.observation.status, 'superseded')
  console.log('ok an edited item supersedes its first observation')

  world.quietEdit()
  writeFileSync(join(base, 'interrupt'), '')
  assert.equal((await app('worker', 'sync')).code, null, 'the app was killed')
  assert.deepEqual((await worker('status')).unconfirmed, [world.item])
  const again = await worker('sync')
  assert.deepEqual([again.receipts, again.unchanged], [[], 1])
  assert.deepEqual((await worker('status')).unconfirmed, [])
  assert.equal(await records(), world.count + 2)
  console.log('ok an interrupted write that arrived is confirmed and not repeated')

  rmSync(join(base, folder, 'worker.json'))
  await connect()
  const { receipts, unchanged } = await worker('sync')
  assert.deepEqual([receipts, unchanged], [[], world.count])
  assert.equal(await records(), world.count + 2)
  console.log('ok lost state is rebuilt from the Space')

  const health = async () => (await ask(world.edited))[0].app
  const before = await health()
  assert.equal((await worker('disconnect')).stopReported, true)
  const stopped = await health()
  assert(stopped.stopped > before.report.at)
  assert.equal((await about()).report.standing, undefined)
  console.log('ok a reader sees that the operator stopped the app')

  await connect()
  await worker('sync')
  const resumed = await health()
  assert.equal(resumed.stopped, undefined)
  assert(resumed.report.at > stopped.stopped)
  console.log('ok a new connection takes the stop back')

  // The writer takes the item back with a sign-in of their own, not the app's.
  json(await cli('take-back', 'login', bob.pds, space, 'withdraw:' + collection))
  const { id } = (await ask(world.edited))[0]
  const taken = await approved(cli, 'take-back', 'withdraw', id)
  assert.equal(taken.status, 'withdrawn')
  world.quietEdit()
  const alone = async () => {
    const { receipts, failed } = await worker('sync', '--full')
    assert.deepEqual([receipts, failed], [[], []])
    const listed = (await worker('status')).withdrawn.map((row) => row.id)
    assert.deepEqual(listed, [world.item])
    assert.equal(await records(), world.count - 1)
    assert.deepEqual(await ask(world.edited), [])
  }
  await alone()
  await worker('disconnect')
  await connect()
  await alone()
  console.log('ok a withdrawn item stays away, also after a new connection')

  const expected = await told()
  const restored = await approved(app, 'worker', 'share', world.selector, cid, world.item)
  assert.equal(restored.created, true)
  assert.equal(await told(), expected, 'only a run says when to expect the next one')
  assert.deepEqual((await worker('sync')).receipts, [])
  assert.deepEqual((await worker('status')).withdrawn, [])
  assert.equal(await records(), world.count)
  console.log('ok sharing that item by hand brings it back')

  world.remove()
  assert.deepEqual((await worker('sync')).unavailable, [world.item])
  await worker('disconnect')
  await connect()
  assert.deepEqual((await worker('sync')).unavailable, [world.item])
  assert.equal((await health()).report.failed, 1)
  const [{ report }] = json(await cli('reader', 'apps', 'list')).installations
  const latest = (await ask(world.edited))[0]
  assert.deepEqual(
    report.failing.map((row) => row.id),
    [latest.id],
    'the owner sees which one',
  )
  console.log('ok an item that is gone is still missed after a new connection')

  // The first record of an item never arrives. For ten minutes it still could.
  world.grow(world.count + 1)
  writeFileSync(join(base, 'drop'), '')
  const run = async () => JSON.parse((await app('worker', 'sync')).out)
  const [{ id: missing }] = (await run()).failed
  assert.deepEqual(
    (await run()).held.map((row) => row.id),
    [missing],
  )
  // As if that were ten minutes ago.
  const later = JSON.parse(readFileSync(file, 'utf8'))
  for (const rows of Object.values(later.shared))
    if (rows[missing]?.sent)
      rows[missing].sent.at = new Date(Date.now() - 600000).toISOString()
  writeFileSync(file, JSON.stringify(later))
  assert.deepEqual(
    (await run()).receipts.map((row) => [row.id, row.created]),
    [[missing, true]],
  )
  console.log('ok a record that never arrived is shared after a while')

  // The app is killed after its first record of an item. Before it can look, the
  // writer takes that record back.
  world.grow(world.count + 2)
  writeFileSync(join(base, 'interrupt'), '')
  assert.equal((await app('worker', 'sync')).code, null, 'the app was killed')
  const [unsure] = (await worker('status')).unconfirmed
  const { items } = json(await cli('reader', 'memory'))
  const arrived = items.find((row) => row.sourceAnchor === unsure)
  await approved(cli, 'take-back', 'withdraw', arrived.id)
  assert.deepEqual((await worker('sync')).receipts, [])
  const [row] = (await worker('status')).withdrawn
  assert.equal(row.id, unsure)
  assert.match(row.reason, /^Somebody withdrew this item\.$/)
  console.log('ok a first record without an answer is not shared again once withdrawn')

  // The owner takes write access from Bob's account and gives it back. The Space's
  // server then doesn't list the account until it writes something new.
  await approved(cli, 'owner', 'grant', bob.did, 'reader')
  await approved(cli, 'owner', 'grant', bob.did, 'writer')
  world.grow(world.count + 3)
  const unlisted = await app('worker', 'sync')
  assert.equal(unlisted.code, 1)
  assert.match(
    unlisted.err,
    /sign in as writer .* droidspace share\. An existing conversation will do/,
  )
  const news = JSON.stringify({ title: 'A talk', prompt: 'Listed?', reply: 'Yes.' })
  const greet = (...args) =>
    start(command, ['--profile', 'writer', 'share', 'talk', 'two', ...args], news)
  await approved(greet)
  const back = await worker('sync')
  assert.deepEqual([back.receipts.length, back.unreadable], [1, []])
  const all = await records()

  await approved(cli, 'manager', 'apps', 'disconnect', collection)
  const refused = await app('worker', 'sync')
  assert.equal(refused.code, 1)
  assert.match(refused.err, /changed/)
  assert.match((await worker('disconnect')).notice, /owner had already/)
  assert.equal(await records(), all)
  console.log('ok an app that the owner disconnected shares nothing')
} finally {
  server.kill()
  await closed
  rmSync(base, { recursive: true, force: true })
}
