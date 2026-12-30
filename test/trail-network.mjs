// Synthetic loopback clients. Each grant has its own client ID, in-memory
// session store and PKCE flow. Never pass real credentials to this fixture.
import './loopback.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { createDidResolver } from '@atproto-labs/did-resolver'
import {
  NodeOAuthClient,
  buildAtprotoLoopbackClientMetadata,
} from '@atproto/oauth-client-node'
import { SpaceClient } from '@atproto/lex-space'
import { fromAgent } from '../src/transport.mjs'
import { loginTarget, profileTarget, verifyGrant } from '../src/profile.mjs'
import { project } from '../src/wire.mjs'
import { consent } from './consent.mjs'

function store() {
  const values = new Map()
  return {
    async set(key, value) {
      values.set(key, value)
    },
    async get(key) {
      return values.get(key)
    },
    async del(key) {
      values.delete(key)
    },
  }
}

async function account(pds, handle) {
  const password = randomUUID()
  const { data } = await pds.getAgent().com.atproto.server.createAccount({
    handle,
    password,
    email: handle + '@example.invalid',
  })
  return { did: data.did, handle, password, service: pds.url }
}

// These accounts are new, so Bob has to agree before Bob can share. Without `agrees`, Bob
// hasn't, and nothing by Bob is in the Space.
export async function withProject(run, key = 'reconnect', { agrees = true } = {}) {
  const net = await TestNetworkNoAppView.create({ extraPdses: 2 })
  try {
    const plcDirectoryUrl = net.plc.url
    const didResolver = createDidResolver({ plcDirectoryUrl })
    const ids = new Set()
    async function enroll({ did, handle, password, service }, scope, fetch = undefined) {
      const redirect = 'http://127.0.0.1:8080/' + randomUUID()
      const clientMetadata = buildAtprotoLoopbackClientMetadata({
        scope,
        redirect_uris: [redirect],
      })
      assert(!ids.has(clientMetadata.client_id))
      ids.add(clientMetadata.client_id)
      const client = new NodeOAuthClient({
        clientMetadata,
        stateStore: store(),
        sessionStore: store(),
        plcDirectoryUrl,
        allowHttp: true,
        requestLock: async (_, fn) => fn(),
        ...(fetch && { fetch }),
      })
      const url = await client.authorize(service, { scope })
      assert.equal(url.origin, new URL(service).origin)
      const reply = await consent(url, handle, password, scope)
      assert.equal(reply.origin, url.origin)
      assert.equal(reply.searchParams.get('redirect_uri'), redirect)
      const params = new URLSearchParams()
      for (const name of ['code', 'iss', 'state'])
        params.set(name, reply.searchParams.get(name))
      const { session } = await client.callback(params)
      assert.equal(session.did, did)
      await verifyGrant(session, {}, scope)
      return session
    }
    const alice = await account(net.pds, 'trailalice.test')
    const bob = await account(net.extraPdses[0], 'trailbob.test2')
    const carol = await account(net.extraPdses[1], 'trailcarol.test3')
    const native = await enroll(alice, loginTarget(key, 'owner').scope)
    const owner = fromAgent(native, { didResolver })
    const space = await owner.create(key)
    const admin = owner.open(space)
    await admin.grant(bob.did, 'writer')
    await admin.grant(carol.did, 'reader')
    await net.processAll()
    if (agrees) {
      const { scope } = profileTarget(space, 'agreement')
      await fromAgent(await enroll(bob, scope), { didResolver })
        .open(space)
        .agree()
      await net.processAll()
    }
    const reader = await enroll(carol, loginTarget(space, 'reader').scope)
    const raw = (agent) => SpaceClient.openSpace(project, space, { agent, didResolver })
    async function app(collection, actions = ['create'], person = bob) {
      const grant = new URLSearchParams({
        authority: alice.did,
        skey: key,
        collection,
      })
      grant.append('action', 'read')
      for (const action of actions) grant.append('action', action)
      return raw(await enroll(person, 'atproto space:' + project.spaceType + '?' + grant))
    }
    return await run({
      plc: plcDirectoryUrl,
      space,
      admin,
      alice: alice.did,
      bob: bob.did,
      carol: carol.did,
      app,
      catalogAccount: async (role, asOwner = role === 'curator') =>
        fromAgent(await enroll(asOwner ? alice : bob, profileTarget(space, role).scope), {
          didResolver,
        }),
      linearWriter: async () =>
        fromAgent(await enroll(bob, profileTarget(space, 'linear').scope), { didResolver }),
      slackWriter: async () =>
        fromAgent(await enroll(bob, profileTarget(space, 'slack').scope), { didResolver }),
      notionWriter: async () =>
        fromAgent(await enroll(bob, profileTarget(space, 'notion').scope), { didResolver }),
      native: raw(native),
      reader: raw(reader),
      open: (cache) => fromAgent(reader, { didResolver }).open(space, cache),
      settle: () => net.processAll(),
      people: { alice, bob, carol },
      // `wrap` can lose or break an answer between this account and its own server.
      // `fetch` is for the servers of others, and `own` for the signed-in session.
      // `target` is for another Space than the one here, and `scope` for an older sign-in.
      signIn: async (
        person,
        role,
        wrap = (agent) => agent,
        { fetch, own, target = space, scope = profileTarget(target, role).scope } = {},
      ) =>
        fromAgent(wrap(await enroll(person, scope, own)), {
          didResolver,
          ...(fetch && { fetch }),
        }),
    })
  } finally {
    await net.close()
  }
}
