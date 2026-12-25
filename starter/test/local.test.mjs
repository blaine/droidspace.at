// Where the app touches this machine: its private state and the command.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { port } from '../src/port.mjs'
import { folder, openStore } from '../src/store.mjs'
import { fixture } from './manager.mjs'

const temporary = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'app-local-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('state is private, replaced whole and refused when damaged', (t) => {
  const home = temporary(t)
  const store = openStore('worker', home)
  assert.deepEqual(store.load(), { version: 1 })
  store.save({ version: 1, run: 1 })
  assert.deepEqual(store.load(), { version: 1, run: 1 })
  const file = join(home, folder, 'worker.json')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(readdirSync(join(home, folder)), ['worker.json'])
  chmodSync(file, 0o644)
  assert.throws(() => store.load(), /private/)
  chmodSync(file, 0o600)
  writeFileSync(file, '{')
  assert.throws(() => store.load(), /Damaged/)
  assert.throws(() => openStore('../x', home).load(), /--profile/)
})

test('a damaged state file can still be disconnected', async (t) => {
  const f = await fixture(t)
  f.store.save({ version: 1 })
  writeFileSync(join(f.dir, folder, 'worker.json'), '{')
  assert.match((await f.run('disconnect')).warning, /will not see/)
  assert.equal((await f.run('status')).connected, false)
})

test('one run at a time, and a lock left by a dead process is replaced', async (t) => {
  const home = temporary(t)
  const store = openStore('worker', home)
  await store.exclusive(() =>
    assert.rejects(
      store.exclusive(() => {}),
      /Another run/,
    ),
  )
  const { pid } = spawnSync(process.execPath, ['-e', ''])
  writeFileSync(join(home, folder, 'worker.json.lock'), String(pid))
  assert.equal(await store.exclusive(() => 'ran'), 'ran')
  assert.deepEqual(readdirSync(join(home, folder)), [])
})

test('the port sends JSON, hides the environment and reads the exit code', async (t) => {
  const file = join(temporary(t), 'fake manager')
  writeFileSync(
    file,
    `#!/usr/bin/env node
const input = require('node:fs').readFileSync(0, 'utf8')
const args = process.argv.slice(2)
if (args[2] === 'fail') {
  console.error('Because.\\u001b[2J')
  process.exit(Number(args[3]))
}
if (args[2] === 'garbled') console.log('{')
else console.log(JSON.stringify({ args, input, secret: process.env.SOURCE_TOKEN ?? null }))
`,
    { mode: 0o700 },
  )
  const env = { PATH: process.env.PATH, DROIDSPACE_CLI: file, SOURCE_TOKEN: 'private' }
  const call = port('worker', env)
  const value = { text: '$HOME; echo "quoted"' }
  assert.deepEqual(await call(['apps', 'list'], value), {
    args: ['--profile', 'worker', 'apps', 'list'],
    input: JSON.stringify(value),
    secret: null,
  })
  const failure = (...args) => call(args).then(assert.fail, (e) => e)
  const refused = await failure('fail', '2')
  assert.deepEqual([refused.refused, refused.message], [true, 'Because. [2J'])
  const unknown = await failure('fail', '1')
  assert.deepEqual([unknown.refused, unknown.withdrawn], [false, false])
  const gone = await failure('fail', '3')
  assert.deepEqual([gone.refused, gone.withdrawn, gone.left], [false, true, false])
  const left = await failure('fail', '4')
  assert.deepEqual([left.refused, left.withdrawn, left.left], [false, true, true])
  assert.equal((await failure('garbled')).refused, false)
  const missing = port('worker', { ...env, DROIDSPACE_CLI: file + '-none' })
  await assert.rejects(missing(['whoami']), /DROIDSPACE_CLI/)
  assert.throws(() => port('worker', { DROIDSPACE_CLI: 'relative' }), /absolute/)
  await assert.rejects(port(undefined, env)(['whoami']), /--profile/)
})

test('the command line has help, an offline status and a failing exit code', (t) => {
  const bin = join(import.meta.dirname, '..', 'bin.mjs')
  const env = { HOME: temporary(t), PATH: '/nonexistent' }
  const app = (...args) =>
    spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', env })
  assert.match(app().stdout, /connect SOURCE INSTALLATION/)
  assert.equal(JSON.parse(app('--profile', 'worker', 'status').stdout).connected, false)
  const wrong = app('--profile', 'worker', 'sync')
  assert.equal(wrong.status, 1)
  assert.match(wrong.stderr, /Use connect/)
})
