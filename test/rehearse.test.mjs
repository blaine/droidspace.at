import test from 'node:test'
import assert from 'node:assert/strict'
import {
  unlinkSync,
  readFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { snapshot, digest, verify, reviewed } from '../scripts/rehearse.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'source-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

test('all tracked code is on the reviewed release list', (t) => {
  let tracked
  try {
    const cwd = join(import.meta.dirname, '..')
    const options = { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    tracked = execFileSync('git', ['ls-files', '-z'], options).split('\0').filter(Boolean)
  } catch {
    return t.skip('A release copy has no Git history.')
  }
  assert.deepEqual(
    tracked.filter((path) => !path.startsWith('docs/') && !reviewed.has(path)),
    [],
  )
})
test('source identity includes paths and contents but excludes build output', (t) => {
  const root = fixture(t)
  writeFileSync(join(root, 'LICENSE'), 'one')
  writeFileSync(join(root, 'README.md'), 'two')
  const files = snapshot(root)
  mkdirSync(join(root, 'node_modules'))
  writeFileSync(join(root, 'node_modules', 'ignored'), 'ignored')
  assert.equal(digest(snapshot(root)), digest(new Map([...files].reverse())))
  writeFileSync(join(root, 'README.md'), 'three')
  assert.notEqual(digest(files), digest(snapshot(root)))
  assert.throws(() => snapshot(root, [], true), /Unreviewed/)
})

test('unexpected deployment files, links and binary content fail closed', (t) => {
  const root = fixture(t)
  const path = join(root, 'README.md')
  for (const name of ['.env', 'deploy.json', 'private.mjs', '.npmrc', 'history.db']) {
    const file = join(root, name)
    writeFileSync(file, 'example')
    assert.throws(() => snapshot(root), /Unreviewed/)
    rmSync(file)
  }
  symlinkSync(root, join(root, 'src'))
  assert.throws(() => snapshot(root), /Unreviewed|Unsafe/)
  unlinkSync(join(root, 'src'))
  writeFileSync(path, Buffer.from([0xff]))
  assert.throws(() => snapshot(root), /Binary/)
  linkSync(path, join(root, 'LICENSE'))
  assert.throws(() => snapshot(root), /Unsafe/)
})

test('only the relative CLI link is allowed', (t) => {
  const root = fixture(t)
  mkdirSync(join(root, 'bin'))
  const path = join(root, 'bin/droidspace')
  symlinkSync('../README.md', path)
  assert.throws(() => snapshot(root), /CLI link/)
  unlinkSync(path)
  symlinkSync('droidspace.mjs', path)
  assert.equal(snapshot(root).get('bin/droidspace').mode, 'link')
})

test('privacy errors identify reviewed file without printing matched content', (t) => {
  const root = fixture(t)
  for (const secret of [
    'did:plc:' + 'a'.repeat(24),
    'ghp_' + 'x'.repeat(32),
    '/Users/' + 'fixture/profile',
    'https://test:' + 'password@example.org',
    '-----BEGIN ' + 'PRIVATE KEY-----',
    'thr_' + 'a'.repeat(10),
    'Fake-Operator',
  ]) {
    writeFileSync(join(root, 'README.md'), secret)
    for (const native of [false, true])
      assert.throws(() => snapshot(root, ['fake-operator'], native), {
        message: 'Privacy review required in README.md',
      })
  }
})

test('source metadata binds license, private manifests, registry locks and provisional IDs', () => {
  const files = new Map(
    [
      'LICENSE',
      'package.json',
      'package-lock.json',
      'mcp/package.json',
      'mcp/package-lock.json',
      'plugin/package.json',
      'plugin/package-lock.json',
      ...['defs', 'space', 'thread', 'gitLink', 'message'].map(
        (name) => 'src/' + name + '.json',
      ),
    ].map((path) => [path, { data: readFileSync(join(import.meta.dirname, '..', path)) }]),
  )
  assert.ok(verify(files))
  for (const [path, change] of [
    ['LICENSE', () => 'changed'],
    ['package.json', (s) => s.replace('"private": true', '"private": false')],
    ['plugin/package.json', (s) => s.replace('Apache-2.0', 'MIT')],
    ['package-lock.json', (s) => s.replace('registry.npmjs.org', 'example.invalid')],
    ['src/space.json', (s) => s.replace('at.droidspace.project', 'org.example.project')],
  ]) {
    const copy = new Map(files)
    copy.set(path, { data: Buffer.from(change(files.get(path).data.toString())) })
    assert.throws(() => verify(copy), /Review/)
  }
})

test('native source repeats exactly and rejects stale checksums', async (t) => {
  const { packageNative } = await import('../plugin/package-native.mjs')
  const root = fixture(t)
  function generate(name) {
    const out = join(root, name)
    const version = packageNative(out)
    const files = snapshot(out, [], true)
    assert.equal(verify(files, true), version)
    return files
  }
  const files = generate('first')
  assert.equal(digest(files), digest(generate('second')))
  files.delete('README.md')
  assert.throws(() => verify(files, true), /native inventory/)
})
