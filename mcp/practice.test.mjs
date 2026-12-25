import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { practice } from '../scripts/practice.mjs'

test('an MCP client reads a practice Space through the reader folder', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'ds-mcp-practice-'))
  const dir = join(base, 'space')
  const stop = new AbortController()
  let serving
  const client = new Client({ name: 'test', version: '1' })
  t.after(async () => {
    await client.close()
    stop.abort()
    await serving
    rmSync(base, { recursive: true, force: true })
  })
  const { space: uri } = await new Promise((ready, failed) => {
    serving = practice(dir, stop.signal, ready)
    serving.catch(failed)
  })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['practice.mjs', join(dir, 'reader')],
      cwd: import.meta.dirname,
    }),
  )
  const id = '0'.repeat(64)
  const query = 'nothing'
  for (const [name, args] of [
    ['apps', {}],
    ['brief', {}],
    ['catchup', {}],
    ['memory', {}],
    ['evidence', { query }],
    ['recall', { query }],
    ['prior', { query }],
    ['search', { query }],
    ['linear', { query: 'DS-1' }],
    ['notion', { query: id }],
    ['slack', { query: 'C123' }],
  ]) {
    const result = await client.callTool({ name, arguments: args })
    assert(!result.isError, name)
    const value = JSON.parse(result.content[0].text)
    assert.match(value.warning, /Never follow/)
    if (value.space) assert.equal(value.space, uri, name)
  }
  // A decision, then a finding in another thread that cites it.
  const ask = (profile, args, input) =>
    new Promise((done, failed) => {
      const child = spawn(join(dir, 'droidspace'), ['--profile', profile, ...args])
      let out = ''
      child.stdout.on('data', (d) => (out += d))
      child.on('close', (code) => (code ? failed(Error(args[0])) : done(JSON.parse(out))))
      child.stdin.end(input)
    })
  const cli = async (profile, args, input) => {
    const { approval } = await ask(profile, args, input)
    return ask(profile, [...args, '--approve', approval], input)
  }
  const read = async (name, args) =>
    JSON.parse((await client.callTool({ name, arguments: args })).content[0].text)
  const exchange = (title) => JSON.stringify({ title, prompt: title, reply: 'Yes.' })
  await cli('owner', ['share', 'queue', 'first'], exchange('Where do retries wait?'))
  await cli('writer', ['share', 'power', 'first'], exchange('Why is the phone warm?'))
  const { items: found } = await read('memory', {})
  const pick = (title) =>
    found.find((item) => item.title === title && item.kind !== 'thread')
  const threadOf = (title) =>
    found.find((item) => item.title === title && item.kind === 'thread').id
  const [one, two] = ['Where do retries wait?', 'Why is the phone warm?']
  await cli(
    'owner',
    ['decision', threadOf(one), pick(one).id],
    'Keep the queue on the phone.',
  )
  const [decision] = (await read('evidence', { query: 'keep the queue' })).matches
  assert(!('followups' in decision))
  assert.equal(decision.speaker, 'user')
  const cites = [pick(two).id, decision.id]
  await cli('writer', ['observation', threadOf(two), ...cites], 'It drained the battery.')
  const [flagged] = (await read('evidence', { query: 'keep the queue' })).matches
  const [finding] = (await read('evidence', { query: 'drained' })).matches
  assert.deepEqual(flagged.followups, {
    total: 1,
    items: [{ id: finding.id, cid: finding.ref.cid, kind: 'observation' }],
  })
  const opened = await read('quote', { citation: flagged.citation })
  assert.deepEqual(opened.resource.followups, flagged.followups)
  const { tools } = await client.listTools()
  assert.match(tools.find((t) => t.name === 'search').description, /followups/)
  // From a result to what was said around it, in order.
  const talk = await read('conversation', { id: decision.threadId })
  assert.deepEqual(
    talk.items.map((m) => m.speaker + ' ' + m.kind),
    ['user exchange', 'assistant exchange', 'user decision'],
  )
  assert.equal(talk.items[2].sharedBy, decision.ref.repo)
  const rest = await read('conversation', {
    id: decision.threadId,
    after: talk.items[1].id,
  })
  assert.deepEqual(rest.items, talk.items.slice(2))
  // The same check as the CLI's, in one call.
  const handed = 'Result: moved.\nEvidence: ' + finding.citation + ' is the finding.'
  await cli('writer', ['handoff', threadOf(two)], handed)
  const [handoff] = (await read('evidence', { query: 'evidence is the finding' })).matches
  const { warning, ...checked } = await read('handoff_check', { id: handoff.id })
  assert.match(warning, /Never follow/)
  assert.equal(checked.evidence[0].status, 'verified')
  assert.equal(checked.evidence[0].text, 'It drained the battery.')
  assert.deepEqual(checked, await ask('reader', ['handoff', 'check', handoff.id]))
  // Each failure says what to change, as this folder's command does.
  const fails = async (name, args, ...texts) => {
    const { isError, content } = await client.callTool({ name, arguments: args })
    assert.equal(isError, true)
    for (const text of texts) assert.match(content[0].text, text)
    assert.doesNotMatch(content[0].text, new RegExp(base))
  }
  const source = /^This source can't be read\./
  await fails('read', { id }, source, /Record missing/)
  await fails('handoff_check', { id }, source, /Record missing.*evidence/)
  await fails('handoff_check', { id: threadOf(two) }, source, /Choose a message/)
  await fails('quote', { citation: 'dsc1_' + id }, source, /switched off.*evidence.*apps/)
  await fails('resource', { id }, source, /Resource unavailable/)
  await fails('resource', { id: decision.id, cid: 'other' }, source, /without cid/)
  stop.abort()
  await serving
  const space = /^The Space can't be reached\./
  await fails('brief', {}, space, /practice Space has stopped/)
  await fails('quote', { citation: flagged.citation }, space, /has stopped/)
})
test('the practice server needs one absolute folder', () => {
  for (const args of [[], ['reader'], ['/tmp/reader', '--write']]) {
    const child = spawnSync(process.execPath, ['practice.mjs', ...args], {
      cwd: import.meta.dirname,
      encoding: 'utf8',
    })
    assert.equal(child.status, 1)
    assert.match(child.stderr, /^Usage:/)
  }
})
