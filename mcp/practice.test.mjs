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
  const [{ text, citation, ...later }] = flagged.followups.items
  assert.deepEqual(
    [flagged.followups.total, later.id, later.cid, later.kind, text, citation],
    [1, finding.id, finding.ref.cid, 'observation', finding.text, finding.citation],
  )
  const opened = await read('quote', { citation: flagged.citation })
  const [{ record, ...item }] = opened.resource.followups.items
  assert.deepEqual(item, { id: later.id, cid: later.cid, kind: later.kind })
  assert.equal(record.text, 'It drained the battery.')
  // Cut short, or made of an ID.
  for (const wrong of [flagged.citation.slice(0, 20), 'dsc1_' + flagged.id]) {
    const { passage, corrected } = await read('quote', { citation: wrong })
    assert.equal(passage.citation, flagged.citation)
    assert.deepEqual(corrected.citations, { [wrong]: flagged.citation })
  }
  const unfit = { name: 'quote', arguments: { citation: 'dsc1_00000000' } }
  assert.match(
    (await client.callTool(unfit)).content[0].text,
    /^Fix the request\. "dsc1_00000000" is cut short/,
  )
  // Every decision, and how a search leads there.
  const decisions = await read('memory', { kind: 'decisions' })
  assert.deepEqual(
    [decisions.total, decisions.items.map((i) => i.citation)],
    [1, [decision.citation]],
  )
  // An unknown kind is no answer that somebody could take for an empty list.
  assert.deepEqual(
    await read('memory', { kind: 'conversations' }),
    await read('memory', { kind: 'thread' }),
  )
  const unknown = await client.callTool({ name: 'memory', arguments: { kind: 'zeppelin' } })
  assert.equal(unknown.isError, true)
  assert.match(
    unknown.content[0].text,
    /^Fix the request\. Nothing was listed, .* "zeppelin" here\. .*decision \(1\).* Repeat this with one of them\.$/,
  )
  const { note } = await read('search', { query: 'list all decisions' })
  assert.match(
    note,
    /1 record of the kind decision\. .* the tool memory with the kind decision\.$/,
  )
  const { tools } = await client.listTools()
  assert.match(tools.find((t) => t.name === 'search').description, /followups/)
  // From a result to what was said around it, in order.
  const talk = await read('conversation', { id: decision.threadId })
  assert.deepEqual(
    talk.items.map((m) => m.speaker + ' ' + m.kind),
    ['user exchange', 'assistant exchange', 'user decision'],
  )
  assert.equal(talk.items[2].sharedBy, decision.ref.repo)
  for (const said of [decision, ...talk.items])
    assert.match(said.author, /^Not recorded\. speaker is only a role/)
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
  await fails('handoff_check', { id }, source, /Record missing.*Use search/)
  await fails('handoff_check', { id: threadOf(two) }, source, /Choose a message/)
  await fails('quote', { citation: 'dsc1_' + id }, source, /switched off.*Use search.*apps/)
  await fails('resource', { id }, source, /Resource unavailable/)
  const say = /If your text depends on it, say that you couldn't read it\./
  await fails('resource', { id }, say)
  await fails('quote', { citation: 'dsc1_' + id }, say)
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
