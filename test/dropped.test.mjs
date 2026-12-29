// A connection can end before its answer arrives. A read asks once more. A write looks
// first whether it was made. It is sent again only if the log of the account's server shows
// that it never was, because somebody can also have withdrawn it in the meantime.
import test from 'node:test'
import assert from 'node:assert/strict'
import { SpaceClient } from '@atproto/lex-space'
import { createDidResolver } from '@atproto-labs/did-resolver'
import { project as native } from '../src/wire.mjs'
import { collectionsFor, appReport } from '../src/namespace.mjs'
import { reportSchema, reportKey } from '../src/apps.mjs'
import { exitCode, explain } from '../src/dispatch.mjs'
import { fromAgent } from '../src/transport.mjs'
import { network } from './network.mjs'

const real = globalThis.fetch
const gone = () =>
  Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(Error('other side closed'), { code: 'UND_ERR_SOCKET' }),
  })
const nameOf = (input) => new URL(input.url ?? input).pathname.split('.').at(-1)
let log = []
let fault = async (name, send) => send()
globalThis.fetch = (input, init) => {
  const name = nameOf(input)
  log.push(name)
  return fault(name, () => real(input, init), log.length)
}
const sent = (name) => log.filter((n) => n === name).length
async function during(change, run) {
  log = []
  fault = change
  try {
    return await run()
  } finally {
    fault = async (name, send) => send()
  }
}

test('one dropped connection stops no command', { timeout: 180000 }, async (t) => {
  const net = await network()
  t.after(async () => {
    globalThis.fetch = real
    await net.close()
  })
  const { alice, bob, carol } = net
  const space = await alice.create('dropped')
  for (const { did } of [bob, carol]) await alice.open(space).grant(did, 'writer')
  await net.processAll()
  const [threads] = collectionsFor(space)
  let count = 0
  const row = () => {
    const title = 'Thread ' + ++count
    const value = { $type: threads, title, createdAt: '2026-12-01T12:00:00.000Z' }
    return { repo: bob.did, collection: threads, rkey: 'thread-' + count, value }
  }
  const project = () => bob.open(space)
  // With its own directory, so that the first read below still has to look up Bob.
  const didResolver = createDidResolver({ plcDirectoryUrl: net.plc })
  const apart = fromAgent(bob.agent, { didResolver }).open(space)
  await apart.agree()
  await carol.open(space).agree()
  await apart.publish([row()])
  await net.processAll()
  const titles = async () =>
    (await project().snapshot()).snapshot.records.map((r) => r.value.title)

  await during(fault, () => project().snapshot())
  const steps = [...log]
  for (const [i, name] of steps.entries()) {
    // The local directory of accounts has its own client.
    if (name.startsWith('/')) continue
    const drop = async (_, send, n) => {
      if (n === i + 1) throw gone()
      return send()
    }
    const { unavailable, snapshot } = await during(drop, () => project().snapshot())
    assert.deepEqual([unavailable, snapshot.records.length], [undefined, 1], name)
    assert(log.length <= steps.length + 2, name)
  }
  // Once more, and no longer.
  const never = async (name, send) => {
    if (name === 'getLatestCommit') throw gone()
    return send()
  }
  await assert.rejects(during(never, () => project().snapshot()))
  assert.equal(sent('getLatestCommit'), 2)

  const at = new Date().toISOString()
  const report = () => ({
    ...{
      $type: appReport,
      space,
      installation: 'bafyreigq4zsipbk5w3uqkbmh2w2633c7tcgwpwz5vcqxzfwqygw2jxa7ey',
      at,
    },
    ...{ processed: ++count, failed: 0, remaining: 0 },
  })
  const writes = [
    [
      ...['applyWrites', row],
      ({ collection, rkey }) => [collection, rkey],
      (value = row()) => project().publish([value]),
    ],
    [
      ...['createRecord', report],
      (value) => [appReport, reportKey(value)],
      (value = report()) =>
        project().createAdditional(reportSchema, reportKey(value), value, async () => true),
    ],
  ]
  const raw = SpaceClient.openSpace(native, space, {
    agent: bob.agent,
    didResolver,
  })
  for (const [write, make, place, run] of writes) {
    // It arrived, and only the answer was lost.
    let faults = 1
    const lose = async (name, send) => {
      const answer = await send()
      if (name === write && faults-- > 0) throw gone()
      return answer
    }
    await during(lose, () => run())
    assert.deepEqual([sent(write), sent('getRecord')], [1, 1], write)
    // It never arrived.
    faults = 1
    const drop = async (name, send) => {
      if (name === write && faults-- > 0) throw gone()
      return send()
    }
    await during(drop, () => run())
    assert.deepEqual([sent(write), sent('getRecord')], [2, 1], write)
    // It arrived, and was withdrawn before anybody looked.
    faults = 1
    const value = make()
    const [name, rkey] = place(value)
    const withdrawn = async (called, send) => {
      const answer = await send()
      if (called !== write || faults-- <= 0) return answer
      await raw.deleteRecord(name, rkey)
      throw gone()
    }
    await assert.rejects(
      during(withdrawn, () => run(value)),
      (e) => exitCode(e) === 1,
    )
    assert.equal(sent(write), 1, write)
    const missing = (e) => e.error === 'RecordNotFound'
    await assert.rejects(raw.getRecord(name, rkey, { repo: bob.did }), missing)
    // Someone who shares it again on purpose can, also if that answer is lost.
    faults = 1
    await during(drop, () => run(value))
    assert.equal(sent(write), 2, write)
    await raw.deleteRecord(name, rkey)
    // The log can't tell: it can't be read, or it no longer goes back that far.
    const cut = async (send) => {
      const answer = await send()
      const { ops, ...rest } = await answer.json()
      return Response.json({ ...rest, ops: ops.slice(1) }, { headers: answer.headers })
    }
    const silences = [
      async () => {
        throw gone()
      },
      cut,
      async () => Response.json({ error: 'MethodNotImplemented' }, { status: 501 }),
    ]
    for (const silence of silences) {
      faults = 1
      const unsure = async (name, send) => {
        if (name === 'listRepoOps') return silence(send)
        return drop(name, send)
      }
      await assert.rejects(
        during(unsure, () => run()),
        (e) => exitCode(e) === 1,
      )
      assert.equal(sent(write), 1, write)
    }
    // Nobody can look, so nobody may repeat it.
    faults = 1
    const blind = async (name, send) => {
      if (name === 'getRecord') throw gone()
      return lose(name, send)
    }
    await assert.rejects(during(blind, () => run()))
    assert.equal(sent(write), 1, write)
    // The server refused it, which is an answer.
    const refuse = async (name, send) =>
      name === write
        ? Response.json({ error: 'InvalidRequest', message: 'No' }, { status: 400 })
        : send()
    await assert.rejects(during(refuse, () => run()))
    assert.deepEqual([sent(write), sent('getRecord')], [1, 0], write)
    // So is a limit, and then nothing was written. After a lost request, a limit says
    // nothing about that one, which can still arrive.
    const busy = () => Response.json({ error: 'RateLimitExceeded' }, { status: 429 })
    const failure = async (change) => {
      const error = await during(change, () => run()).then(assert.fail, (e) => e)
      return [exitCode(error), /Nothing was written/.test(explain(error)), sent(write)]
    }
    const limited = async (name, send) => (name === write ? busy() : send())
    assert.deepEqual(await failure(limited), [5, true, 1], write)
    faults = 1
    const late = async (name, send) => {
      if (name === write && faults-- > 0) throw gone()
      return limited(name, send)
    }
    assert.deepEqual(await failure(late), [1, false, 2], write)
  }
  await net.processAll()
  // Whoever has never written here has no log yet, which proves the same.
  const title = 'Thread of a new writer'
  const value = { $type: threads, title, createdAt: '2026-12-01T12:00:00.000Z' }
  const first = { repo: carol.did, collection: threads, rkey: 'first', value }
  let faults = 1
  const drop = async (name, send) => {
    if (name === 'applyWrites' && faults-- > 0) throw gone()
    return send()
  }
  await during(drop, () => carol.open(space).publish([first]))
  assert.deepEqual([sent('applyWrites'), sent('listRepoOps')], [2, 1])
  await net.processAll()
  const all = await titles()
  assert.equal(new Set(all).size, all.length)
  assert.equal(all.length, 5)
})
