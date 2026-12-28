import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { withProject } from './trail-network.mjs'

const addresses = () =>
  process
    ._getActiveHandles()
    .filter((h) => typeof h.address === 'function' && typeof h.listen === 'function')
    .map((h) => h.address())
    .filter((a) => typeof a === 'object' && a)

test('no synthetic server accepts connections from another machine', async () => {
  const forms = [[0], ['0'], [0, () => {}], [{ port: 0 }], [], [() => {}], [0, undefined]]
  for (const args of forms) {
    const server = createServer().listen(...args)
    await new Promise((ready) =>
      server.listening ? ready() : server.on('listening', ready),
    )
    assert.equal(server.address().address, '127.0.0.1', JSON.stringify(args))
    await new Promise((closed) => server.close(closed))
  }
  await withProject(async () => {
    const open = addresses()
    assert(open.length >= 4, 'three account servers and a directory')
    assert.deepEqual([...new Set(open.map((a) => a.address))], ['127.0.0.1'])
  })
})

// A process with one account server. It ends as its input says, without closing the server.
const server = `
import './loopback.mjs'
import { readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { TestNetworkNoAppView } from '@atproto/dev-env'
await TestNetworkNoAppView.create()
console.log(JSON.stringify([tmpdir(), readdirSync(tmpdir())]))
process.stdin.once('data', (end) => {
  if (String(end) === 'fail') throw Error('synthetic failure')
  process.exit()
})
`
test('a run removes the folders of its servers however it ends, and no others', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'folders-'))
  const running = []
  t.after(() => {
    for (const { child } of running) child.kill('SIGKILL')
    rmSync(root, { recursive: true, force: true })
  })
  // Named as the library names its folders. It could be another checkout's.
  mkdirSync(join(root, 'abcdefgh23456'))
  const { NODE_TEST_CONTEXT, ...env } = { ...process.env, TMPDIR: root }
  const start = async (end) => {
    const args = ['--input-type=module', '-e', server]
    const stdio = ['pipe', 'pipe', 'ignore']
    const child = spawn(process.execPath, args, { cwd: import.meta.dirname, env, stdio })
    const run = { child, end }
    running.push(run)
    const [line] = await once(child.stdout.setEncoding('utf8'), 'data')
    ;[run.folder, run.made] = JSON.parse(line)
    assert.equal(dirname(run.folder), root, 'a folder of its own')
    assert.equal(run.made.length, 2, 'for data, and for blobs')
    return run
  }
  const ends = ['exit', 'fail', 'SIGINT', 'SIGTERM', 'SIGHUP', 'SIGKILL']
  const runs = await Promise.all(ends.map(start))
  while (runs.length) {
    const { child, end, folder } = runs.shift()
    const closed = once(child, 'close')
    if (end.startsWith('SIG')) child.kill(end)
    else child.stdin.write(end)
    const [code, signal] = await closed
    assert.deepEqual(
      [code, signal],
      { exit: [0, null], fail: [1, null] }[end] ?? [null, end],
    )
    // After a signal, the folder goes shortly after the process.
    const gone = () => !readdirSync(root).some((name) => join(root, name) === folder)
    for (let i = 0; i < 100 && !gone(); i++) await sleep(100)
    assert(gone(), 'left behind after ' + end)
    for (const other of runs) assert.deepEqual(readdirSync(other.folder), other.made)
  }
  assert.deepEqual(readdirSync(root), ['abcdefgh23456'])
})

test('everything that starts a test server loads the guard first', () => {
  const root = join(import.meta.dirname, '..')
  const users = ['bin', 'mcp', 'scripts', 'src', 'starter/test', 'test', 'web']
    .flatMap((dir) => readdirSync(join(root, dir)).map((name) => join(dir, name)))
    .filter((path) => path.endsWith('.mjs') && path !== 'test/loopback.test.mjs')
    .filter((path) => readFileSync(join(root, path), 'utf8').includes("'@atproto/dev-env'"))
  assert(users.includes('test/network.mjs'))
  for (const path of users) {
    const [first] = readFileSync(join(root, path), 'utf8').match(/^import .*$/m)
    assert.equal(first, "import './loopback.mjs'", path)
  }
})
