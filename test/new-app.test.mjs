// A new app from the starter, first on its own and then against a practice
// Space. It runs as separate processes and never imports this checkout.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SpaceClient } from '@atproto/lex-space'
import { dispatch, exitCode, explain, refused } from '../src/dispatch.mjs'
import { run } from '../starter/src/app.mjs'
import { collection } from '../starter/src/manager.mjs'
import { failure } from '../starter/src/port.mjs'
import * as source from '../starter/src/source.mjs'
import { openStore } from '../starter/src/store.mjs'
import { example } from '../starter/test/example.mjs'
import { network } from './network.mjs'

const root = join(import.meta.dirname, '..')
function start(args, cwd = root) {
  // npm runs scripts in the checkout and keeps the caller's folder here. A test
  // started by a test would report to the outer runner instead of its output.
  const { NODE_TEST_CONTEXT, ...env } = { ...process.env, INIT_CWD: cwd }
  return new Promise((done) => {
    const child = spawn(process.execPath, args, { cwd, env })
    let out = ''
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d))
    child.stderr.setEncoding('utf8').on('data', (d) => (out += d))
    child.stdin.end()
    child.on('close', (code) => done({ code, out }))
  })
}
const create = (dir, cwd) => start([join(root, 'scripts/new-app.mjs'), dir], cwd)
function temporary(t) {
  const base = mkdtempSync(join(tmpdir(), 'new-app-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  return base
}

test('a new app passes its own tests and then runs in a practice Space', async (t) => {
  const app = join(temporary(t), 'orchard-notes')
  const made = await create(app)
  assert.equal(made.code, 0, made.out)
  const { name, dependencies } = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'))
  assert.deepEqual([name, dependencies], ['orchard-notes', undefined])
  assert(existsSync(join(app, 'LICENSE')))
  const hidden = readdirSync(app).filter((name) => name.startsWith('.'))
  assert.deepEqual(hidden, ['.gitignore'])
  const own = await start(['--test', 'test/*.test.mjs'], app)
  assert.equal(own.code, 0, own.out)
  assert.match(own.out, /pass [1-9]/)

  const lived = await start(['test/practice.mjs', root], app)
  assert.equal(lived.code, 0, lived.out)
  assert.deepEqual(
    lived.out.split('\n').filter((line) => line.startsWith('ok ')),
    [
      'ok offer, install and share one item linked to a message',
      'ok the first sync is found and cited by a reader',
      'ok a repeat finds nothing new',
      'ok an edited item supersedes its first observation',
      'ok an interrupted write that arrived is confirmed and not repeated',
      'ok lost state is rebuilt from the Space',
      'ok a reader sees that the operator stopped the app',
      'ok a new connection takes the stop back',
      'ok a withdrawn item stays away, also after a new connection',
      'ok sharing that item by hand brings it back',
      'ok an item that is gone is still missed after a new connection',
      'ok a record that never arrived is shared after a while',
      'ok a first record without an answer is not shared again once withdrawn',
      'ok an app that the owner disconnected shares nothing',
    ],
  )
})

// The real manager in this process, because a practice Space has no way to make
// one person's server silent.
test('a silent writer holds back only the item that links to them', async (t) => {
  const net = await network()
  t.after(net.close)
  const { alice, bob, carol, processAll } = net
  const space = await alice.create('garden')
  await processAll()
  const base = temporary(t)
  const as = (account, role) => async (args, value) => {
    const session = { role, space, identifier: account.did, profile: 'test' }
    const context = {
      input: async () => JSON.stringify(value),
      lenses: async () => [],
      stateDir: join(base, 'manager'),
    }
    try {
      const result = await dispatch(args, account, session, context)
      if (args.includes('--approve')) await processAll()
      return JSON.parse(JSON.stringify(result))
    } catch (e) {
      throw failure(exitCode(e), JSON.stringify(refused(e)), explain(e))
    }
  }
  const world = example(base)
  const store = openStore('worker', base)
  const now = () => new Date().toISOString()
  const app =
    (role) =>
    (...args) =>
      run(args, { call: as(bob, role), store, source, now })
  const provider = app('provider')
  const worker = app('worker:' + collection)
  const manager = as(alice, 'manager')
  const reader = as(alice, 'reader')
  const approved = async (ask, args, ...more) =>
    ask(...more, ...args, '--approve', (await ask(...more, ...args)).approval)
  const direct =
    (call, value) =>
    (...args) =>
      call(args, value)

  for (const { did } of [bob, carol])
    await approved(direct(as(alice, 'owner')), ['grant', did, 'writer'])
  for (const account of [bob, carol]) await account.open(space).agree()
  await processAll()
  const said = { title: 'A talk', prompt: 'Is it?', reply: 'It is.' }
  const talk = direct(as(carol, 'writer'), said)
  const { answerId } = await approved(talk, ['share', 'talk', 'one'])
  await approved(provider, ['publish'])
  const { ref } = await approved(provider, ['offer', world.selector])
  const install = ['apps', 'install', bob.did, ref.rkey, world.preset]
  await approved(direct(manager), install)
  const { cid } = (await manager(['apps', 'list'])).installations[0]
  const shared = [world.selector, cid, world.item]
  await approved(worker, ['share', ...shared, '--message', answerId])
  await approved(worker, ['connect', world.selector, cid])

  let silent
  const { getRepo } = SpaceClient.prototype
  t.mock.method(SpaceClient.prototype, 'getRepo', async function (options) {
    if (options.repo === silent) throw Error('no answer')
    return getRepo.call(this, options)
  })
  world.edit()
  // First the app has only the Space to learn the link from, then it knows it.
  const lost = [{ repo: carol.did, reason: 'unavailable' }]
  const links = async () => {
    const { items } = await reader(['memory', '--all'])
    const own = items.filter((i) => i.ref.repo === bob.did && i.sourceAnchor === world.item)
    const each = own.map(async ({ id }) => (await reader(['memory', id])).item.relations)
    return (await Promise.all(each)).map((r) => r.map(({ status, id }) => [status, id]))
  }
  const link = [['linked', answerId]]
  for (const [others, copies] of [
    [world.count - 1, 2],
    [0, 3],
  ]) {
    silent = carol.did
    const first = await worker('sync')
    assert.equal(first.receipts.length, others)
    assert.deepEqual([first.failed, first.unreadable], [[], lost])
    assert.deepEqual([first.held.length, first.held[0].id], [1, world.item])
    assert(first.held[0].reason.includes(carol.did), first.held[0].reason)
    await assert.rejects(worker('share', ...shared), new RegExp(carol.did))
    const { report } = (await manager(['apps', 'list'])).installations[0]
    assert.deepEqual([report.failed, report.remaining], [0, 1])
    silent = undefined
    const second = await worker('sync')
    assert.deepEqual([second.receipts.length, second.held, second.unreadable], [1, [], []])
    assert.deepEqual(await links(), Array(copies).fill(link))
    world.quietEdit()
  }
  // The offer is in the app's own repository.
  silent = bob.did
  await assert.rejects(worker('sync'), new RegExp(bob.did + '.*Try again later'))
  silent = undefined
  assert.equal((await worker('sync')).receipts.length, 1)
  assert.equal((await worker('sync')).receipts.length, 0)
})

test('no file of the starter imports from outside it', () => {
  const starter = join(root, 'starter')
  for (const name of readdirSync(starter, { recursive: true })) {
    if (!name.endsWith('.mjs')) continue
    const text = readFileSync(join(starter, name), 'utf8')
    const depth = name.split('/').length - 1
    for (const [, from] of text.matchAll(/^(?:import|export|\}).* from '([^']+)'/gm))
      assert(
        from.startsWith('node:') ||
          (from.startsWith('.') && from.split('../').length - 1 <= depth),
        name + ' imports ' + from,
      )
  }
})

test('a folder with content or an unusable name is left alone', async (t) => {
  const base = temporary(t)
  writeFileSync(join(base, 'mine'), 'keep')
  assert.equal((await create(base)).code, 1)
  const bad = await create(join(base, 'Not A Name'))
  assert.equal(bad.code, 1)
  assert.match(bad.out, /lowercase/)
  assert.deepEqual(readdirSync(base), ['mine'])
  assert.equal((await create('here', base)).code, 0)
  assert(existsSync(join(base, 'here', 'bin.mjs')))
})
