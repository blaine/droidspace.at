import './loopback.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { authorize, publish, verify, scope } from '../scripts/lexicons.mjs'
import { consent } from './consent.mjs'

test(
  'create only five public schemas and resolve both authorities with signed records',
  { timeout: 30000 },
  async (t) => {
    const net = await TestNetworkNoAppView.create()
    t.after(() => net.close())
    const handle = 'dslex.test',
      password = randomUUID()
    const {
      data: { did },
    } = await net.pds
      .getAgent()
      .com.atproto.server.createAccount({
        handle,
        password,
        email: handle + '@example.invalid',
      })
    const options = { plcDirectoryUrl: net.plc.url, allowHttp: true }
    await assert.rejects(publish({ did: 'other' }, did), /Unexpected publisher/)
    await authorize(
      did,
      async (origin) => {
        const response = await fetch(origin, { redirect: 'manual' })
        const result = await consent(
          new URL(response.headers.get('location')),
          handle,
          password,
          scope,
        )
        const redirect = new URL(result.searchParams.get('redirect_uri'))
        assert.equal(redirect.origin, origin)
        for (const k of ['code', 'iss', 'state'])
          redirect.searchParams.set(k, result.searchParams.get(k))
        assert.equal((await fetch(redirect)).status, 200)
      },
      options,
    )
    const hosts = new Set()
    await verify(did, true, {
      ...options,
      hooks: {
        onResolveAuthority({ nsid }) {
          hosts.add(nsid.authority)
          return did
        },
      },
    })
    assert.deepEqual([...hosts], ['droidspace.at', 'project.droidspace.at'])
  },
)
