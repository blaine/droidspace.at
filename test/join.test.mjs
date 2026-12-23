import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, symlink, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reviewJoin } from '../src/join.mjs'
test('checkout can propose one Space but never select account, role, PDS or start OAuth', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'join-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, '.droidspace')
  const target = 'at:space/did:web:team.invalid/at.droidspace.project/project'
  const service = 'https://login.invalid'
  const calls = []
  const run = (args, profile = 'test') =>
    reviewJoin(args, profile, dir, (x) => calls.push(x))
  await assert.rejects(run([]))
  for (const bad of [
    target + '\nwriter',
    target.replace('at.droidspace', 'evil.test'),
    'a'.repeat(3000),
  ]) {
    await writeFile(path, bad)
    await assert.rejects(run([]))
  }
  await writeFile(path, target + '\n')
  assert.equal((await run([])).target, target)
  const { approval } = await run([service])
  const args = [service, '--approve', approval]
  await assert.rejects(run(args, 'other'))
  await assert.rejects(run(['http://login.invalid']))
  await assert.rejects(run(['https://other.invalid', ...args.slice(1)]))
  await writeFile(path, target + '2')
  await assert.rejects(run(args))
  await unlink(path)
  await writeFile(path + '-real', target)
  await symlink(path + '-real', path)
  await assert.rejects(run(args))
  await unlink(path)
  await writeFile(path, target)
  assert.deepEqual(calls, [])
  await run(args)
  assert.deepEqual(calls, [{ profile: 'test', target, service, role: 'reader' }])
})
