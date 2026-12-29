import './loopback.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { PasswordSession } from '@atproto/lex-password-session'
import { createDidResolver } from '@atproto-labs/did-resolver'
import { SpaceNotifications } from '../node_modules/@atproto/pds/dist/space-notifications.js'
import { fromAgent } from '../src/transport.mjs'
import { bindProject } from '../src/client.mjs'
import { beginRepair } from '../src/repair.mjs'
import { consent } from './consent.mjs'

test('one OAuth notification restores discovery without another record write', async (t) => {
  const net = await TestNetworkNoAppView.create({ extraPdses: 1 })
  t.after(() => net.close())
  const oauth = { allowHttp: true, plcDirectoryUrl: net.plc.url }
  const didResolver = createDidResolver(oauth)
  async function account(pds, handle) {
    const password = randomUUID()
    await pds
      .getAgent()
      .com.atproto.server.createAccount({
        handle,
        password,
        email: handle + '@example.invalid',
      })
    const session = await PasswordSession.login({
      service: pds.url,
      identifier: handle,
      password,
    })
    return { ...fromAgent(session, { didResolver }), handle, password }
  }
  const a = await account(net.pds, 'alice.test'),
    b = await account(net.extraPdses[0], 'bob.test2')
  const space = await a.create('repair')
  await net.processAll()
  const owner = a.open(space),
    writer = bindProject(b, space)
  await owner.grant(b.did, 'writer')
  await net.processAll()
  const original = SpaceNotifications.prototype.deliver
  t.mock.method(SpaceNotifications.prototype, 'deliver', async function (ref, update) {
    if (update.repo === b.did) throw Error('offline')
    return original.call(this, ref, update)
  })
  await b.open(space).agree()
  await writer.append(
    { threadKey: 'test', turnKey: 'first', title: 'Test', prompt: 'q', reply: 'a' },
    () => true,
  )
  const signal = AbortSignal.timeout(60000)
  assert.equal((await owner.snapshot()).snapshot.records.length, 0)
  const preview = await writer.registration(signal)
  assert.equal(preview.state, 'missing')
  let posts = 0
  async function authorize() {
    const repair = await beginRepair(preview, signal, {
      oauth,
      resolve: () => net.pds.url,
      send: (url, init) => {
        posts++
        assert.equal(init.redirect, 'error')
        assert.deepEqual(Object.keys(JSON.parse(init.body)), [
          'space',
          'repo',
          'repoRev',
          'data',
        ])
        return fetch(url, init)
      },
    })
    const scope =
      'atproto rpc:com.atproto.space.notifyRepoUpdate?aud=' + a.did + '%23atproto_pds'
    const inter = await consent(new URL(repair.url), b.handle, b.password, scope)
    const callback = new URL(inter.searchParams.get('redirect_uri'))
    for (const k of ['iss', 'state', 'code'])
      callback.searchParams.set(k, inter.searchParams.get(k))
    return (registration) => repair.finish(callback.href, registration, () => true, signal)
  }
  const stale = await authorize()
  assert.equal(await stale(async () => ({ ...preview, repoRev: 'changed' })), 'changed')
  assert.equal(posts, 0)
  const run = await authorize()
  assert.equal(await run(writer.registration), 'verified')
  await assert.rejects(run(writer.registration))
  assert.equal(posts, 1)
  assert.equal((await owner.snapshot()).snapshot.records.length, 3)
  assert.equal((await writer.registration(signal)).state, 'listed')
})
