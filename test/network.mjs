import './loopback.mjs'
import { randomUUID } from 'node:crypto'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { PasswordSession } from '@atproto/lex-password-session'
import { createDidResolver } from '@atproto-labs/did-resolver'
import { fromAgent } from '../src/transport.mjs'

export async function network() {
  const net = await TestNetworkNoAppView.create({ extraPdses: 2 })
  const didResolver = createDidResolver({ plcDirectoryUrl: net.plc.url })
  async function register(pds, handle) {
    const password = randomUUID()
    await pds.getAgent().com.atproto.server.createAccount({
      handle,
      password,
      email: handle + '@example.invalid',
    })
    const session = await PasswordSession.login({
      service: pds.url,
      identifier: handle,
      password,
    })
    return { ...fromAgent(session, { didResolver }), agent: session }
  }
  try {
    const alice = await register(net.pds, 'dsalice.test')
    const bob = await register(net.extraPdses[0], 'dsbob.test2')
    const carol = await register(net.extraPdses[1], 'dscarol.test3')
    return {
      alice,
      bob,
      carol,
      plc: net.plc.url,
      close: () => net.close(),
      processAll: () => net.processAll(),
    }
  } catch (e) {
    await net.close()
    throw e
  }
}
