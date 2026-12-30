// The server keeps what it read in memory for a while. Every call still asks for access first.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { bindProject } from '../src/client.mjs'
import { ProfileError } from '../src/profile.mjs'
import { network } from '../test/network.mjs'
import { serve } from './server.mjs'

const real = globalThis.fetch
let archives = 0
globalThis.fetch = (input, init) => {
  if (/space\.getRepo\b/.test(String(input?.url ?? input))) archives++
  return real(input, init)
}

test(
  'only what changed is read again, and only with access',
  { timeout: 720000 },
  async (t) => {
    const net = await network(t)
    const { alice, carol, processAll } = net
    const space = await alice.create('kept')
    await processAll()
    const owner = bindProject(alice, space)
    await owner.grant(carol.did, 'reader')
    const share = async (key, reply) => {
      const draft = { threadKey: 'plan', turnKey: key, title: 'Marigolds', prompt: 'Pay?' }
      await owner.append({ ...draft, reply }, () => true)
      await processAll()
    }
    await share('one', 'The nursery was paid in marigold seed.')

    let signedIn = true
    const [ours, theirs] = InMemoryTransport.createLinkedPair()
    await serve(
      ['--profile', 'test', '--space', space],
      async (profile) => {
        if (!signedIn) throw new ProfileError('Sign in again.')
        return { profile, space, identifier: carol.did, role: 'reader', agent: carol }
      },
      async ({ agent }) => ({ ...agent, close() {} }),
      theirs,
    )
    const client = new Client({ name: 'test', version: '1' })
    t.after(() => client.close())
    await client.connect(ours)
    // The answer, and how many archives it took.
    const search = async (query = 'nursery marigold seed') => {
      archives = 0
      const { isError, content } = await client.callTool({
        name: 'search',
        arguments: { query },
      })
      return { isError, text: content[0].text, archives }
    }
    const first = await search()
    assert.match(first.text, /paid in marigold seed/)
    assert.equal(first.archives, 1)
    assert.deepEqual(await search(), { ...first, archives: 0 })

    await share('two', 'The nursery got more marigold seed on Friday.')
    const next = await search()
    assert.match(next.text, /on Friday/)
    assert.equal(next.archives, 0)

    // Whoever signed out left nothing here.
    signedIn = false
    const out = await search()
    assert.equal(out.isError, true)
    assert.doesNotMatch(out.text, /nursery/)
    signedIn = true
    assert.deepEqual(await search(), { ...next, archives: 1 })

    await owner.remove(carol.did)
    await processAll()
    const removed = await search()
    assert.equal(removed.isError, true)
    assert.match(removed.text, /Space owner/)
    assert.doesNotMatch(removed.text, /nursery/)
  },
)
