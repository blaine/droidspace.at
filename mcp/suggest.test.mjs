// The tools ask a search service only if the setting names one, and nothing else changes.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { conversation, issue, limitedSpace, mapping } from '../test/limited.mjs'
import { serve } from './server.mjs'

const owner = 'did:web:owner.example'
const space = 'at:space/' + owner + '/at.droidspace.project/lab'

test('without the setting every answer is the same to the byte, and with it one is asked', async (t) => {
  const s = limitedSpace(space, owner, [])
  const lens = await s.lens(owner, mapping())
  await s.install(await s.offer(lens, [conversation]), conversation.id)
  const { repo, collection, rkey, cid } = (await s.record(owner, issue())).ref
  const read = s.project.snapshotWithCollections
  const present = async (audience) => ({ 'atproto-space-audience': audience })
  const project = {
    ...s.project,
    snapshotWithCollections: async (...args) => ({ ...(await read(...args)), present }),
  }
  const asked = []
  const service = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    asked.push(JSON.parse(body))
    response.end(JSON.stringify({ hits: [{ repo, collection, rkey, cid }] }))
  })
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve))
  const folder = await mkdtemp(join(tmpdir(), 'suggest-mcp-'))
  const client = new Client({ name: 'test', version: '1' })
  t.after(async () => {
    delete process.env.DROIDSPACE_SEARCH
    await client.close()
    service.closeAllConnections()
    service.close()
    await rm(folder, { recursive: true })
  })
  const [ours, theirs] = InMemoryTransport.createLinkedPair()
  await serve(
    ['--profile', 'test', '--space', space],
    async () => ({ profile: 'test', identifier: owner, space, role: 'reader' }),
    async () => ({ did: owner, open: () => project, close() {} }),
    theirs,
  )
  await client.connect(ours)
  const call = async (name, args) => {
    const { content, isError } = await client.callTool({ name, arguments: args })
    assert(!isError, name + ': ' + content[0].text)
    return content[0].text
  }
  const everything = async () => ({
    tools: await client.listTools(),
    search: await call('search', { query: 'breaker trips' }),
    evidence: await call('evidence', { query: 'nightly outage' }),
    memory: await call('memory', {}),
  })

  assert.equal(process.env.DROIDSPACE_SEARCH, undefined)
  const before = await everything()
  assert.deepEqual(asked, [])

  const file = join(folder, 'search.json')
  const url = 'http://127.0.0.1:' + service.address().port
  const setting = { version: 1, space, service: 'did:web:search.example.org', url }
  await writeFile(file, JSON.stringify({ ...setting, name: 'Team search' }))
  process.env.DROIDSPACE_SEARCH = file
  const { search, evidence, ...others } = await everything()
  // Only questions are asked, and no description of a tool changes.
  assert.deepEqual(others, { tools: before.tools, memory: before.memory })
  assert.deepEqual(
    asked.map(({ query }) => query),
    ['breaker trips', 'nightly outage'],
  )
  // What only the service finds comes last, and says where it is from.
  const { suggested, ...own } = JSON.parse(evidence)
  assert.equal(JSON.stringify(own), JSON.stringify(JSON.parse(before.evidence)))
  assert.match(suggested.about, /^Team search suggests these, .* nobody checked/)
  assert.deepEqual(
    suggested.items.map(({ ref }) => ref.rkey),
    [rkey],
  )
  // What both find is marked at the result.
  assert.equal(JSON.parse(search).matches[0].alsoFoundBy, 'Team search')
  delete process.env.DROIDSPACE_SEARCH
  assert.deepEqual(await everything(), before)
})
