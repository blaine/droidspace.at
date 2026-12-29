// The console's page of the agreement on real servers, with invented accounts: somebody agrees,
// shares, takes it back, agrees again, is removed, and hides everything.
import './loopback.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { createDidResolver } from '@atproto-labs/did-resolver'
import { PasswordSession } from '@atproto/lex-password-session'
import { leads } from '../src/agreement.mjs'
import { bindProject } from '../src/client.mjs'
import { agreement } from '../src/namespace.mjs'
import { fromAgent } from '../src/transport.mjs'
import { createOAuth } from '../web/oauth.mjs'
import { consent } from './consent.mjs'
import { start } from './web-browser.mjs'

const origin = 'https://console.example.org'
const service = 'https://pds.example.org'

test(
  'on real servers, from the first agreement to after a removal',
  { timeout: 120000 },
  async (t) => {
    const net = await TestNetworkNoAppView.create({ extraPdses: 1 })
    t.after(() => net.close())
    const opts = { allowHttp: true, plcDirectoryUrl: net.plc.url }
    const didResolver = createDidResolver(opts)
    const real = createOAuth(origin, opts)
    t.after(() => real.close())
    const [pds] = net.extraPdses
    const password = randomUUID()
    async function register(server, handle) {
      const agent = server.getAgent()
      const account = { handle, password, email: handle + '@example.invalid' }
      await agent.com.atproto.server.createAccount(account)
      const session = await PasswordSession.login({
        ...{ service: server.url, identifier: handle, password },
      })
      return fromAgent(session, { didResolver })
    }
    const owner = await register(net.pds, 'gardenowner.test')
    const writer = await register(pds, 'gardenwriter.test2')
    const place = await owner.create('garden')
    const admin = owner.open(place)
    await admin.grant(writer.did, 'writer')
    await net.processAll()

    const agents = []
    let losing
    const browser = await start(t, {
      ...{ origin, services: [service] },
      oauth: {
        ...real,
        resolve: async (did) => ({ did, handle: 'gardenwriter.test2' }),
        begin: (fields) => real.begin({ ...fields, service: pds.url }),
      },
      open: async ({ agent }) => {
        agents.push(agent)
        const wrapped = {
          did: agent.did,
          async fetchHandler(path, init) {
            if (losing === 'all') throw Error('offline')
            const answer = await agent.fetchHandler(path, init)
            if (!losing || !path.includes('space.applyWrites')) return answer
            losing = 'all'
            throw Error('The answer got lost')
          },
        }
        return { ...fromAgent(wrapped, { didResolver }), close: async () => {} }
      },
    })
    let info
    const manager = pds.ctx.oauthProvider.clientManager
    t.mock.method(manager.metadataGetter, 'get', async (uri) => {
      info = (await browser().visit(new URL(uri).pathname)).data
      return manager.validateClientMetadata(uri, info)
    })
    const act = async (role, change, then) => {
      const client = browser()
      await client.state()
      const { url } = await client.ok('login', { service, role, target: place })
      const reply = await consent(new URL(url), 'gardenwriter.test2', password, info.scope)
      const params = new URLSearchParams()
      for (const key of ['code', 'state', 'iss'])
        params.set(key, reply.searchParams.get(key))
      const { headers } = await client.visit('/oauth/callback?' + params)
      assert.equal(headers.location, '/#agreement=' + encodeURIComponent(place))
      await client.state()
      const body = { action: 'read', space: place }
      const found = await client.ok('agreement', body)
      if (then) return then(client, body, found)
      if (!change) return found
      const { approval } = found
      const done = await client.ok('agreement', { ...body, action: 'confirm', approval })
      assert.equal(done.signedOut, true)
      // The person's own server refuses this sign-in from now on.
      await assert.rejects(agents.at(-1).getTokenInfo(false))
      return { found, done }
    }
    const own = writer.open(place)
    const draft = {
      threadKey: 'beds',
      turnKey: 'one',
      title: 'Beds',
      prompt: 'A',
      reply: 'B',
    }
    const share = (turnKey) =>
      bindProject(writer, place).append({ ...draft, turnKey }, () => true)
    await assert.rejects(share('one'), /first has to agree/)

    const first = await act('agreement', true)
    assert.deepEqual([first.found.state, first.found.lead], ['needed', leads.agree(0)])
    assert.equal(first.done.state, 'agreed')
    await share('one')
    await net.processAll()

    const back = await act('withdraw:agreement', true)
    assert.match(
      back.found.notice[0].text,
      /^If you take it back, nothing disappears now\./,
    )
    assert.equal(back.done.state, 'withdrawn')
    await assert.rejects(share('two'), /first has to agree/)
    // The answer gets lost after the server has done it, and the connection with it.
    for (const [role, state] of [
      ['agreement', 'agreed'],
      ['withdraw:agreement', 'needed'],
    ]) {
      const lost = await act(role, false, async (client, body, { approval }) => {
        losing = 'answer'
        const failed = await client.visit('/api/agreement', {
          ...{ ...body, action: 'confirm', approval },
        })
        assert.equal(losing, 'all')
        losing = undefined
        assert.equal(failed.status, 409)
        assert.match(
          failed.data.error,
          /didn’t confirm this\. The page shows what it says now/,
        )
        return client.ok('agreement', body)
      })
      assert.deepEqual([lost.state, lost.signedOut], [state, true])
    }
    const again = await act('agreement', true)
    assert.equal(again.found.asked, true)

    await admin.remove(writer.did)
    await net.processAll()
    assert.deepEqual(
      [await act('agreement')].map(({ state, sharing }) => [state, sharing]),
      [['agreed', false]],
    )
    const gone = await act('withdraw:agreement', true)
    assert.match(
      gone.found.notice[0].text,
      /^If you do this, everything you shared here will be hidden from everyone\./,
    )
    assert.match(gone.done.notice, /everything you shared here is hidden from everyone\./)
    assert.equal((await own.ownAgreement()).state, 'needed')
    const keys = []
    for await (const { ref } of own.ownPages()) keys.push(ref.collection)
    assert.equal(keys.filter((name) => name !== agreement).length, 3)
  },
)
