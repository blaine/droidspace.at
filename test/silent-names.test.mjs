// Servers whose names nobody can look up, as after somebody has given up their domain. The
// name server here is the test's own, and no name leaves this computer.
import test from 'node:test'
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import dns from 'node:dns'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { connect } from '../src/transport.mjs'

test('a silent name holds up no other one, and nothing after the connection is closed', async (t) => {
  // It says that names with "none" don't exist, and nothing at all about others.
  const server = dgram.createSocket('udp4')
  t.after(() => server.close())
  const asked = new Set()
  server.on('message', (query, { port, address }) => {
    const [name] = /(gone|none)-\d/.exec(query.toString('latin1'))
    asked.add(name)
    server.emit('asked')
    if (name.startsWith('gone')) return
    const answer = Buffer.from(query)
    answer.writeUInt16BE(0x8183, 2)
    server.send(answer, port, address)
  })
  server.bind(0, '127.0.0.1')
  await once(server, 'listening')
  const { Resolver } = dns.promises
  t.after(() => (dns.promises.Resolver = Resolver))
  dns.promises.Resolver = class extends Resolver {
    constructor(options) {
      super(options)
      this.setServers(['127.0.0.1:' + server.address().port])
    }
  }
  const fetchHandler = async () => Response.json({ token: 'synthetic' })
  const api = await connect({ agent: { did: 'did:web:ann.practice.org', fetchHandler } })
  const time = async (name) => {
    const from = performance.now()
    const space = `at:space/did:web:${name}.practice.org/at.droidspace.project/lab`
    await assert.rejects(api.open(space).snapshot())
    return performance.now() - from
  }
  const silent = Array.from({ length: 9 }, (_, i) => time('gone-' + i))
  while (asked.size < 9) await once(server, 'asked')
  assert((await time('none-1')) < 1000)
  assert(asked.has('none-1'))
  // A command only ends once nothing is open any more.
  await api.close()
  for (const ms of await Promise.all(silent)) assert(ms < 2000, String(ms))
  // Otherwise it asks once more after two seconds, and the process waits for that.
  let more = 0
  server.on('asked', () => more++)
  await delay(2300)
  assert.equal(more, 0)
})
