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
    requireRoom() {},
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

test('the preview says that a turn key is taken, or that the exchange is already there', async () => {
  const { act, api, state } = fixture()
  const at = { repo: did, collection: collections[1] }
  const values = {
    ':q': { text: draft.prompt, speaker: 'user' },
    ':r': { text: draft.reply, speaker: 'assistant' },
  }
  const common = {
    $type: collections[1],
    kind: 'exchange',
    createdAt: '2026-01-01T00:00:00Z',
  }
  const inThread = { ...common, thread: { space, ...thread } }
  const said = Object.entries(values).map(([end, value]) => ({
    ...{ ...at, rkey: 'first' + end },
    value: {
      ...{ ...inThread, ...value },
      ...(end === ':r' && { replyTo: { space, ...at, rkey: 'first:q' } }),
    },
  }))
  const nothing = await act()
  assert.doesNotMatch(nothing.notice, /already/)
  let there = said
  api.snapshot = async () => {
    const { snapshot, revisions } = state()
    for (const row of there) revisions.set(identity({ ...row, space }), 'cid-' + row.rkey)
    return { snapshot: { space, records: [...snapshot.records, ...there] }, revisions }
  }
  api.publish = async () => assert.fail('Nothing is new')
  // The same exchange.
  const again = await act()
  assert.match(again.notice, /already shared.*writes nothing/)
  assert.equal((await act(again.approval)).created, false)
  // Other words under this key, also if only half of an exchange has it.
  const other = { ...draft, reply: 'Another answer.' }
  for (const rows of [said, said.slice(0, 1), said.slice(1)]) {
    there = rows
    for (const token of [undefined, nothing.approval])
      await assert.rejects(act(token, other), (error) => {
        assert(error instanceof UsageError)
        assert.match(
          error.message,
          /^Turn key already used for another exchange\. .*new turn key/,
        )
        assert.doesNotMatch(error.message, /Evidence|Another/)
        return true
      })
  }
  // The key is used while the command runs. The write looks again.
  there = []
  const { approval } = await act()
  const { snapshot } = api
  let reads = 0
  api.snapshot = async () => {
    if (++reads === 2) there = said.slice(0, 1)
    return snapshot()
  }
  await assert.rejects(act(approval), /Turn key already used/)
  assert.equal(reads, 2)
  api.snapshot = snapshot
  // A record of this account that the Space leaves out holds its key too.
  const [{ value, ...left }] = said
  there = []
  const before = api.snapshot
  api.snapshot = async () => ({
    ...(await before()),
    omitted: 1,
    excluded: [{ ...left, reason: 'invalid' }],
  })
  await assert.rejects(act(), /is left out of this Space because it is malformed/)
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
    'withdraw:reports',
    'agreement',
    'withdraw:agreement',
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

test('a program gets the reason of a refusal apart from all other output', async (t) => {
  const { spawnSync } = await import('node:child_process')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const home = mkdtempSync(join(tmpdir(), 'ds-reason-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const bin = join(import.meta.dirname, '../bin/droidspace.mjs')
  // As Node does by itself, for example about a missing file in NODE_EXTRA_CA_CERTS.
  const warn = '--import=data:text/javascript,process.emitWarning("/private/none.pem")'
  const run = (args, input = '') =>
    spawnSync(process.execPath, [warn, bin, ...args], {
      env: { HOME: home, PATH: home },
      input,
      encoding: 'utf8',
    })
  for (const [args, input, reason] of [
    [['--profile', '../x', 'whoami'], '', 'Invalid profile name'],
    [['lenses', 'preview'], '{', 'Invalid JSON input.'],
    [['lenses', 'preview'], 'x'.repeat(131073), 'Input exceeds 128 KiB.'],
  ]) {
    const { status, stdout, stderr } = run(args, input)
    assert.equal(status, 2)
    assert.equal(stdout, JSON.stringify({ refused: reason }) + '\n')
    // A person still reads it where all errors are.
    assert(stderr.includes('none.pem') && stderr.includes(reason + '\n'), stderr)
  }
  // Neither a manual, nor a failure that names no reason, nor one that may pass.
  for (const [code, args, input] of [
    [2, ['login']],
    [2, ['apps']],
    [2, ['lenses', 'preview'], Buffer.from([0xff])],
    [1, ['github', 'inspect', 'https://github.com/o/r/issues/1']],
  ]) {
    const { status, stdout, stderr } = run(args, input)
    assert.deepEqual([status, stdout], [code, ''], args.join(' '))
    assert(stderr.includes('none.pem') && stderr.length > 100)
  }
})

test('only a refusal has a reason for a program', async () => {
  const { exitCode, refused } = await import('../src/dispatch.mjs')
  const { coded, retryable, UsageError } = await import('../src/refusal.mjs')
  const why = () => new UsageError('Because.')
  assert.deepEqual(refused(why()), { refused: 'Because.' })
  for (const error of [
    retryable(why()),
    coded(3, why()),
    coded(4, why()),
    new Error('private words'),
    new UsageError('Commands\n  one'),
  ])
    assert.equal(refused(error), undefined, String(exitCode(error)))
})
