// What an answer tells an agent to do next has to exist where the agent is. Over MCP and in
// bb there are tools and no commands. In a test, agents tried whatever a name suggested.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { helpFor, manual } from '../src/dispatch.mjs'
import { builtinLens, cite, recordId } from '../src/model.mjs'
import { SpaceStopped } from '../src/room.mjs'
import { forTools } from '../src/signpost.mjs'
import { lookups } from '../plugin/lookup.ts'
import { everything, issue, limitedSpace, mapping } from '../test/limited.mjs'
import { serve } from './server.mjs'

const owner = 'did:web:owner.example'
const bob = 'did:web:bob.example'
const space = 'at:space/' + owner + '/at.droidspace.project/lab'

// Six later messages cite one decision, and an app has shared an issue.
async function world() {
  const w = limitedSpace(space, owner, [bob])
  await w.install(await w.offer(await w.lens(bob, mapping()), [everything]), everything.id)
  const { ref } = await w.record(bob, issue({ id: 'DEMO-42' }))
  const { at: thread } = await w.say(owner, 'plan', { title: 'Night plans' })
  const text = 'Replace the old breaker.'
  const { at, id } = await w.say(owner, 'one', { thread, kind: 'decision', text })
  const cid = (await w.project.snapshotWithCollections([], () => [])).result.revisions
  const target = { ...at, cid: [...cid.values()].at(-1) }
  const passage = { field: 'decision', anchor: id, text }
  const citation = cite(target, builtinLens('droidspace'), passage)
  let last
  for (const [n, day] of [11, 12, 13, 14, 15, 16].entries())
    last = await w.say(owner, 'later' + n, {
      ...{ thread, kind: 'observation', citations: [at] },
      text: `Breaker, look ${n}. Rests on ${citation}`,
      createdAt: `2026-01-${day}T00:00:00.000Z`,
    })
  const state = {}
  const read = async (schemas, discover = () => []) => {
    if (state.stopped) throw new SpaceStopped(owner, true)
    const found = await w.project.snapshotWithCollections(schemas, discover)
    return { ...found, result: { ...found.result, ...state.result } }
  }
  const project = {
    ...w.project,
    snapshotWithCollections: read,
    snapshot: async () => (await read([])).result,
    members: async () => w.members,
  }
  const account = { did: owner, open: () => project, close() {} }
  const ids = { thread: recordId(thread), message: id, issue: recordId(ref), last: last.id }
  return { account, state, citation, ids }
}

async function overMcp(t, { account }) {
  const [ours, theirs] = InMemoryTransport.createLinkedPair()
  const flags = ['--profile', 'test', '--space', space]
  await serve(
    flags,
    async () => ({ profile: 'test', identifier: owner, space, role: 'reader' }),
    async () => account,
    theirs,
  )
  const client = new Client({ name: 'test', version: '1' })
  t.after(() => client.close())
  await client.connect(ours)
  const { tools } = await client.listTools()
  return {
    names: tools.map((tool) => tool.name),
    said: [client.getInstructions(), ...tools.map((tool) => JSON.stringify(tool))],
    call: async (name, args) =>
      (await client.callTool({ name, arguments: args })).content[0].text,
  }
}
async function inBb({ account }) {
  const tools = {}
  const kept = new Map()
  const kv = {
    get: async (key) => kept.get(key),
    set: async (key, value) => kept.set(key, value),
    list: async () => [...kept.keys()],
  }
  const bb = {
    storage: { kv },
    agents: { registerTool: (tool) => (tools[tool.name] = tool) },
    sdk: {
      projects: { get: async () => ({}) },
      threads: { get: async () => ({ id: 't', projectId: 'garden', deletedAt: null }) },
    },
  }
  const roster = [{ did: owner, read: true, write: true }]
  const target = { connectionId: 'one', space, did: owner }
  const { enable } = lookups(
    bb,
    (read) => read(account, roster),
    async () => true,
    () => () => true,
    async () => undefined,
    () => {},
  )
  await enable('garden', target, [owner])
  const at = { projectId: 'garden', threadId: 't', signal: new AbortController().signal }
  return {
    names: Object.keys(tools),
    // These give the names from the shared text a meaning, so they aren't checked for them.
    said: [],
    call: async (name, args) => {
      const found = await tools[name].execute(tools[name].parameters.parse(args), at)
      return typeof found === 'string' ? found : found.content[0].text
    },
  }
}

const isCommand = (name) => {
  try {
    return !!helpFor([name, '--help'])
  } catch {
    return false
  }
}
// Every name that a hint can use: those of all tools and of all commands.
const commands = [...manual.matchAll(/^  ([a-z][a-z-]*)(?= |$)/gm)].map(([, name]) => name)
// A command may stand there if the text also says who can run it, because this agent can't.
const bySomebody =
  /(?:can run|to run|name the command|manager sign-in:|command line, not with these tools, run) $/
// Undefined, or the first hint for something that isn't there.
function lost(text, names, known) {
  for (const { 0: all, 1: name, index } of text.matchAll(/\bdroidspace ([a-z][a-z-]*)/g))
    if (!isCommand(name) || !bySomebody.test(text.slice(0, index))) return all
  for (const { 0: all, 1: name } of text.matchAll(
    /\b(?:[Uu]se|[Rr]un|[Tt]ry)(?: the)?(?: tool| command)? ([a-z][a-z_-]*)\b/g,
  ))
    if (known.has(name) && !names.includes(name)) return all
  return (
    /\b(?:the|a) tool (?!and\b)(\w+)/
      .exec(text)
      ?.slice(1)
      .find((n) => !names.includes(n)) ??
    /(?<![\w-])--[a-z]+/.exec(text.replace(/droidspace [a-z-]+(?: --[a-z]+)*/g, ''))?.[0] ??
    /read it from a file/.exec(text)?.[0]
  )
}

test('no answer names a tool or a command that is not there', async (t) => {
  const w = await world()
  const mcp = await overMcp(t, w)
  const bb = await inBb(w)
  const known = new Set([...commands, ...mcp.names, ...bb.names])
  const { citation, ids } = w
  const none = '0'.repeat(64)
  const [noId, noCitation] = [{ id: none }, 'dsc1_' + none]
  const overview = [
    ...['apps', 'brief', 'catchup', 'memory'].map((name) => [name, {}]),
    ...['recall', 'prior'].map((name) => [name, { query: 'breaker' }]),
  ]
  const searches = [
    'breaker',
    'issues',
    'zeppelin',
    'why does the old lamp trip',
    citation,
    'What does ' + citation + ' say?',
    'dsc1_12ab',
    'see ' + ids.issue,
    ids.issue.slice(0, 12),
  ]
  const asked = async (surface) => {
    const calls =
      surface === mcp
        ? [
            ...overview,
            ...searches.flatMap((query) => [
              ['search', { query }],
              ['recall', { query }],
              ['prior', { query }],
            ]),
            ...['slack', 'notion', 'linear'].flatMap((name) =>
              ['DEMO-42', ids.message].map((query) => [name, { query }]),
            ),
            ['search', { query: 'breaker', after: noCitation }],
            ['memory', { kind: 'issue' }],
            ['memory', { kind: 'zeppelin' }],
            ['memory', { all: true }],
            ['memory', { after: none }],
            ...Object.values(ids).flatMap((id) => [
              ...['resource', 'read', 'conversation', 'handoff_check'].map((name) => [
                name,
                { id },
              ]),
              ['conversation', { id: ids.thread, after: id }],
              ['conversation', { id: ids.issue, after: id }],
            ]),
            ['conversation', { id: ids.thread, after: none }],
            ['resource', { ids: [ids.message, none] }],
            ['resource', { ids: [none, ids.issue.replace(/^./, '0')] }],
            ['resource', { id: ids.message, cid: 'other' }],
            ['quote', { citation }],
            ['quote', { citations: [citation, noCitation] }],
            ['quote', { citation: noCitation }],
            ...['resource', 'read', 'conversation', 'handoff_check'].map((n) => [n, noId]),
            ['notion_quote', { ...noId, anchor: '0'.repeat(32) }],
          ]
        : [
            ...searches.map((question) => ['droidspace_evidence', { question }]),
            ['droidspace_evidence', { question: 'breaker', after: noCitation }],
            ...[...Object.values(ids), none, citation, noCitation].flatMap((id) => [
              ['droidspace_open', { reference: id }],
              ['droidspace_conversation', { id }],
            ]),
            ['droidspace_conversation', { id: ids.thread, after: none }],
          ]
    return Promise.all(
      calls.map(async ([name, args]) => ({
        from: name + ' ' + JSON.stringify(args),
        text: await surface.call(name, args),
      })),
    )
  }
  const seen = { mcp: [], bb: [] }
  for (const result of [
    {},
    // Whole writers are missing.
    { excluded: [{ repo: bob, reason: 'too-large' }], omitted: 1 },
    { excluded: [{ repo: bob, reason: 'unavailable' }], omitted: 1 },
  ]) {
    w.state.result = result
    seen.mcp.push(...(await asked(mcp)))
    seen.bb.push(...(await asked(bb)))
  }
  w.state.stopped = true
  seen.mcp.push(...(await asked(mcp)))
  seen.bb.push(...(await asked(bb)))
  const wrong = [
    ...mcp.said.map((text) => ({ from: 'a description', text })),
    ...seen.mcp,
  ].map((row) => ['MCP', row, lost(row.text, mcp.names, known)])
  wrong.push(...seen.bb.map((row) => ['bb', row, lost(row.text, bb.names, known)]))
  // Each hint once, with the first answer that has it.
  const found = new Map()
  for (const [where, { from }, hint] of wrong.toReversed())
    if (hint) found.set(`${hint}, ${where}`, from)
  assert.deepEqual(Object.fromEntries(found), {})
  // The answers did have hints, or this would prove nothing.
  const all = (rows) => rows.map((row) => row.text).join('\n')
  for (const words of [
    /with the tool quote/,
    /with the tool resource/,
    /use the tool memory with the kind issue/,
    /Shows the words of the latest 3 of 6\. .*the tool search/,
    /Shows the latest 5 of 6\. .*the tool search/,
    /Repeat the search without after\./,
    /1 later message of this conversation .* give the ID of this message as id and as after/,
    /Repeat it without after\./,
    /not with these tools, run droidspace withdraw list/,
  ])
    assert.match(all(seen.mcp), words)
  for (const words of [
    /with the tool droidspace_open/,
    /Shows the latest 5 of 6\. .*the tool droidspace_evidence/,
    /Use droidspace_evidence to find a current/,
    /1 later message of this conversation .* give the ID of this message as id and as after/,
    /not with these tools, run droidspace withdraw list/,
  ])
    assert.match(all(seen.bb), words)
  // What it says finds the later messages that the answer didn't list.
  Object.assign(w.state, { stopped: false, result: {} })
  const read = async (name, args) => JSON.parse(await mcp.call(name, args))
  const { followups } = (await read('resource', { id: ids.message })).item
  assert.deepEqual([followups.total, followups.items.length], [6, 5])
  const { matches } = await read('search', { query: citation })
  assert.equal(matches.filter((hit) => hit.kind === 'observation').length, 6)
})

const command = /(?<![.\w])droidspace (?:--profile \S+ )?([a-z][a-z-]*)/g
// The answers above can't have every hint, so this looks at the source of all of them.
const commandsOnly =
  /^(?:agree|before-removal|catalog-command|commands|dispatch|join|named|show-again|why|withdraw|withdraw-agreement|withdraw-reports)\.mjs$/
// howToAgree() in agreement.mjs, for a refusal of `share` and other commands. Tools only read,
// and bb shows its own words with a page or these commands.
const howToAgree = /^\s*`droidspace --profile agree login HTTPS_PDS X agreement, and then /
const manualOrOpen = /Each result of droidspace|'To open an? \w+, use droidspace/
test('every command in the source exists, and tools get another hint or who can run it', () => {
  const src = new URL('../src/', import.meta.url)
  const names = { search: 'search', memory: 'resource', browse: 'memory', quote: 'quote' }
  let seen = 0
  for (const file of readdirSync(src).filter((name) => name.endsWith('.mjs')))
    for (const line of readFileSync(new URL(file, src), 'utf8').split('\n')) {
      if (/^\s*(?:\/\/|\/?\*)/.test(line)) continue
      const text = line.replace(/\$\{[^}]*\}/g, 'X')
      const from = file + ': ' + line.trim()
      for (const [, name] of text.matchAll(command)) {
        seen++
        assert(isCommand(name), from)
      }
      if (commandsOnly.test(file) || manualOrOpen.test(text)) continue
      if (file === 'agreement.mjs' && howToAgree.test(text)) continue
      // The pattern that finds a hint is none.
      if (text.includes('\\w+ lists all')) continue
      const told = forTools(text, names)
      for (const { index } of told.matchAll(command))
        assert(bySomebody.test(told.slice(0, index)), from)
    }
  assert(seen > 20, String(seen))
})

// Bob can't share any more, and the issue is Bob's. Several tools copy named fields, so each
// one is asked.
test('every tool says whose records it shows if they can no longer share', async (t) => {
  const w = await world()
  const { call, names } = await overMcp(t, w)
  const { citation, ids } = w
  const of = { query: 'turbine' }
  const { citation: his } = JSON.parse(await call('search', of)).matches[0]
  const cited = { query: 'breaker look' }
  const theirs = [
    ['search', of],
    ['evidence', of],
    ['memory', {}],
    ['memory', { kind: 'issue' }],
    ['resource', { id: ids.issue }],
    ['resource', { ids: [ids.issue, ids.message] }],
    ['quote', { citation: his }],
    ['quote', { citations: [his, citation] }],
  ]
  const none = [
    ['search', cited],
    ['quote', { citation }],
    ['conversation', { id: ids.message }],
    ['brief', {}],
    ['catchup', {}],
    ['recall', cited],
    ['prior', cited],
    ['read', { id: ids.message }],
    ['handoff_check', { id: ids.last }],
    ['slack', { query: 'C1' }],
    ['notion', { query: 'a'.repeat(32) }],
    ['linear', { query: 'DEMO-42' }],
  ]
  const asked = new Set([...theirs, ...none].map(([name]) => name))
  // apps only lists offers, and nobody quotes a page here.
  assert.deepEqual(
    names.filter((name) => !asked.has(name)),
    ['apps', 'notion_quote'],
  )
  const told = async ([name, args]) => {
    const text = await call(name, args)
    assert.match(text, /^\{/, name)
    const { keptWriters } = JSON.parse(text)
    return keptWriters && [keptWriters.accounts, keptWriters.unread]
  }
  for (const [kept, shown, other] of [
    [undefined, undefined, undefined],
    [{ accounts: [bob], unread: [] }, [[bob], 0], undefined],
    [{ accounts: [bob], unread: ['did:web:dan.example'] }, [[bob], 1], [undefined, 1]],
  ]) {
    w.state.result = { kept, gaps: [] }
    for (const one of theirs) assert.deepEqual(await told(one), shown, one[0])
    for (const one of none) assert.deepEqual(await told(one), other, one[0])
  }
  assert.doesNotMatch(await call('apps', {}), /keptWriters/)
  const lost = await call('resource', { id: '0'.repeat(64) })
  assert.match(lost, /^This source can't be read\..*what it shared can't be read now/)
})
