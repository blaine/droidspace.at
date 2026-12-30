import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cidForLex } from '@atproto/lex-cbor'
import { snapshotCache } from '../src/cache.mjs'
import { historyVault } from '../src/vault.mjs'

const key = 'account and Space'
const repo = 'did:web:writer.example'
const owner = 'did:web:owner.example'
const both = new Set([repo, owner])
async function state(rev, text = 'A private sentence') {
  const record = { $type: 'at.droidspace.project.thread', title: text, link: await cidForLex({ a: 1 }) }
  const row = { collection: record.$type, rkey: 't', record, bytes: 90, cid: await cidForLex(record) }
  const commit = { ver: 1, repo, space: 'space', rev, data: new Uint8Array(32).fill(7) }
  return { commit, bytes: 90, rows: new Map([[row.collection + '/t', row]]) }
}
function fixture(t, options) {
  const root = mkdtempSync(join(tmpdir(), 'droidspace-vault-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const open = (name = 'data', more = options) =>
    historyVault({ directory: () => join(root, name), keys: () => join(root, 'keys'), ...more })
  const files = (dir, base = join(root, dir)) =>
    readdirSync(base, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name))
  return { root, open, files }
}

test('stored history round-trips and reveals nothing without its key', async (t) => {
  const { open, files, root } = fixture(t)
  const vault = open()
  const value = await state('1')
  await vault.save(key, new Map([[repo, value]]), both)
  const [file] = files('data')
  const sealed = readFileSync(file)
  for (const secret of ['private sentence', 'droidspace', 'writer.example'])
    assert.ok(!sealed.includes(secret) && !file.slice(root.length).includes(secret))
  for (const path of [...files('data'), ...files('keys')])
    assert.equal(statSync(path).mode & 0o777, 0o600)
  const loaded = await open().load(key, repo)
  assert.equal(loaded.commit.rev, '1')
  assert.deepEqual(Buffer.from(loaded.commit.data), Buffer.from(value.commit.data))
  const [row] = loaded.rows.values()
  assert.ok(row.cid.equals(value.rows.values().next().value.cid))
  assert.equal(row.record.title, 'A private sentence')
  // Bound to one account, Space and writer.
  assert.equal(await open().load('another', repo), undefined)
  assert.equal(await open().load(key, owner), undefined)
  rmSync(join(root, 'keys'), { recursive: true })
  assert.equal(await open().load(key, repo), undefined)
})

test('it says how much is kept, and the cache knows it without having read it', async (t) => {
  const { open, files } = fixture(t)
  const vault = open()
  assert.equal(await vault.size(key), 0)
  const value = await state('1', 'x'.repeat(5000))
  await vault.save(key, new Map([[repo, value]]), both)
  const kept = files('data').reduce((sum, file) => sum + statSync(file).size, 0)
  assert.ok(kept > 0)
  assert.equal(await vault.size(key), kept)
  assert.equal(await vault.size('another account'), 0)
  const cache = snapshotCache({ vault: open() })
  assert.equal(await cache.weight(key), kept)
  assert.equal(await cache.weight('another account'), 0)
  cache.set(key, { repos: new Map([[repo, value]]) }, both, cache.generation())
  assert.ok((await cache.weight(key)) >= 90, 'what it holds in memory counts first')
  assert.equal(await snapshotCache({}).weight(key), 0)
  vault.forget(key)
  await vault.save(key, new Map(), both)
  assert.equal(await vault.size(key), 0)
})

test('a damaged copy is deleted and a readable key file is refused', async (t) => {
  const { open, files } = fixture(t)
  await open().save(key, new Map([[repo, await state('1')]]), both)
  const [file] = files('data')
  const bytes = readFileSync(file)
  const [secret] = files('keys')
  chmodSync(secret, 0o644)
  assert.equal(await open().load(key, repo), undefined)
  chmodSync(secret, 0o600)
  assert.ok(await open().load(key, repo))
  bytes[40] ^= 1
  writeFileSync(file, bytes)
  assert.equal(await open().load(key, repo), undefined)
  assert.deepEqual(files('data'), [])
})

test('forgetting cancels waiting saves and removes the key', async (t) => {
  const { open, files } = fixture(t)
  const vault = open()
  void vault.save(key, new Map([[repo, await state('1')]]), both)
  void vault.save(key, new Map([[owner, await state('1')]]), both)
  await vault.forget(key)
  assert.deepEqual([...files('data'), ...files('keys')], [])
})

test('writes are spaced out, and a writer who lost access is deleted at once', async (t) => {
  const { open } = fixture(t)
  const vault = open()
  await vault.save(key, new Map([[repo, await state('1')], [owner, await state('1')]]), both)
  await vault.save(key, new Map([[repo, await state('2')]]), both)
  assert.equal((await open().load(key, repo)).commit.rev, '1')
  await vault.save(key, new Map(), new Set([owner]))
  assert.equal(await open().load(key, repo), undefined)
  assert.ok(await open().load(key, owner))
})

test('cleanup keeps connected history, drops the rest and ignores other servers', async (t) => {
  const { open, files } = fixture(t)
  const vault = open()
  const other = open('other-server')
  const value = new Map([[repo, await state('1')]])
  for (const id of ['connected', 'removed', 'unused']) await vault.save(id, value, both)
  await other.save('removed', value, both)
  const stale = files('keys').filter((f) => statSync(f).isFile())
  assert.equal(stale.length, 4)
  const { createHash } = await import('node:crypto')
  const unused = createHash('sha256').update('unused').digest('hex')
  const old = Date.now() / 1000 - 31 * 24 * 3600
  utimesSync(stale.find((f) => f.includes(unused)), old, old)
  // A new process, so it relies on the files alone.
  await open().retain(['connected', 'unused'])
  assert.ok(await open().load('connected', repo))
  assert.equal(await open().load('removed', repo), undefined)
  assert.equal(await open().load('unused', repo), undefined)
  assert.ok(await open('other-server').load('removed', repo))
})

test('without a usable directory everything is skipped quietly', async () => {
  const vault = historyVault({
    directory: () => {
      throw TypeError('not supported by this host')
    },
    keys: () => assert.fail('no key may be created'),
  })
  await vault.save(key, new Map([[repo, await state('1')]]), both)
  assert.equal(await vault.load(key, repo), undefined)
  await vault.retain([])
  await vault.forget(key)
})
