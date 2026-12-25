import assert from 'node:assert/strict'
import test from 'node:test'
import { command, UsageError } from '../src/commands.mjs'
import { identity } from '../src/model.mjs'
import { collections } from '../src/wire.mjs'

const did = 'did:web:author.example.org'
const space = 'at:space/' + did + '/at.droidspace.project/example'
const thread = { repo: did, collection: collections[0], rkey: 'example' }
const key = identity({ ...thread, space })
const existing = {
  ...thread,
  value: { $type: collections[0], title: 'Example', createdAt: '2026-01-01T00:00:00.000Z' },
}
const draft = { title: 'Example', prompt: 'Why?', reply: 'Evidence.' }
const audience = [{ did, read: true, write: true }]

function fixture() {
  let revision = 'initial'
  const state = () => ({
    snapshot: { space, records: revision ? [existing] : [] },
    revisions: new Map(revision ? [[key, revision]] : []),
  })
  const api = {
    members: async () => audience,
    snapshot: async () => state(),
    async publish(rows, allowed) {
      assert.equal(rows.length, 2)
      if (!(await allowed(audience, state()))) throw Error('Publication was not approved')
    },
  }
  const act = (token, value = draft) =>
    command(
      ['share', 'example', 'first', ...(token ? ['--approve', token] : [])],
      { did, open: () => api },
      { role: 'owner', space },
      { input: async () => JSON.stringify(value) },
    )
  return { act, api, state, change: (next) => (revision = next) }
}

test('manual sharing binds the exact thread revision and draft to approval', async () => {
  const { act, change } = fixture()
  const { approval } = await act()
  await assert.rejects(act(approval, { ...draft, reply: 'Other' }), UsageError)
  assert.equal((await act(approval)).created, true)
  change('replaced')
  await assert.rejects(act(approval), UsageError)
  change(null)
  const create = await act()
  change('initial')
  await assert.rejects(act(create.approval), UsageError)
})

test('a concurrent thread revision between preview, append and dispatch blocks publication', async () => {
  for (const at of [2, 3]) {
    const { act, api, change, state } = fixture()
    const { approval } = await act()
    let reads = 0
    api.snapshot = async () => {
      const before = state()
      if (++reads === at - 1) change('replaced')
      return before
    }
    await assert.rejects(act(approval), /Thread changed|not approved/)
  }
})

test('help and usage name every role, and need no profile', async (t) => {
  const { execFile } = await import('node:child_process')
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { profileTarget } = await import('../src/profile.mjs')
  const home = await mkdtemp(join(tmpdir(), 'ds-usage-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const bin = join(import.meta.dirname, '../bin/droidspace.mjs')
  const run = (...args) =>
    new Promise((resolve) =>
      execFile(process.execPath, [bin, ...args], { env: { HOME: home } }, (_, out, err) =>
        resolve(out + err),
      ),
    )
  const roles = [
    'reader',
    'writer',
    'handoff',
    'linear',
    'notion',
    'slack',
    'publisher',
    'curator',
    'source:COLLECTION',
    'provider',
    'manager',
    'worker:COLLECTION',
    'withdraw:COLLECTION',
  ]
  const [help, login, wrong] = await Promise.all([
    run('help'),
    run('login'),
    run('login', 'https://pds.example.org', space, 'admin'),
  ])
  for (const role of roles) {
    assert(profileTarget(space, role.replace('COLLECTION', 'org.example.note')).scope)
    for (const text of [help, login, wrong]) assert(text.includes(role), role + '\n' + text)
  }
  for (const args of [['apps'], ['apps', 'help'], ['apps', 'unknown']])
    assert.match(await run(...args), /^Space apps[^]*apps install WRITER_DID/)
  for (const args of [['catalog'], ['catalog', '--help']])
    assert.match(await run(...args), /^Portable lenses[^]*catalog enable/)
  assert.match(await run('apps', 'list'), /Profile or file missing/)
  assert.match(await run('constructor'), /Profile or file missing/)
})

test('the command exits 2 for a refusal and 1 for an outage', async (t) => {
  const { spawnSync } = await import('node:child_process')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const home = mkdtempSync(join(tmpdir(), 'ds-exit-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const bin = join(import.meta.dirname, '../bin/droidspace.mjs')
  for (const [code, args, input, text] of [
    [0, ['help'], '', /^$/],
    [2, ['apps', 'list'], '', /Profile or file missing/],
    [2, ['--profile', '../x', 'whoami'], '', /Invalid profile name/],
    [2, ['login'], '', /login HTTPS_PDS/],
    [2, ['lenses', 'preview'], '{', /^Invalid JSON input/],
    [2, ['lenses', 'preview'], Buffer.from([0xff]), /^Request failed/],
    [2, ['lenses', 'preview'], 'x'.repeat(131073), /exceeds 128 KiB/],
    // Nothing listens there, and there is no GitHub CLI on this path.
    [1, ['login', 'https://localhost:9', space, 'reader'], '', /^Request failed/],
    [1, ['github', 'inspect', 'https://github.com/o/r/issues/1'], '', /Install GitHub CLI/],
  ]) {
    const run = spawnSync(process.execPath, [bin, ...args], {
      env: { HOME: home, PATH: home },
      input,
      encoding: 'utf8',
    })
    assert.match(run.stderr, text, args.join(' '))
    assert.equal(run.status, code, args.join(' '))
  }
})
