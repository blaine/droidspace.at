// Measure project reads and contended publishing on the local test network.
// Synthetic data only. Usage: node scripts/bench-sync.mjs [records-per-writer]
import { SpaceClient } from '@atproto/lex-space'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

const size = Number(process.argv[2] ?? 2000)
const traffic = { requests: 0, bytes: 0, archives: 0 }
const send = globalThis.fetch
const reads =
  /space\.(getRepo|getLatestCommit|listRepoOps|listWriters|getRecord|authorizeSpaceSync|getDelegationToken)\b/
globalThis.fetch = async (input, init) => {
  const response = await send(input, init)
  const method = reads.exec(String(input?.url ?? input))?.[1]
  if (method) {
    traffic.requests++
    if (method === 'getRepo') traffic.archives++
    traffic.bytes += (await response.clone().arrayBuffer()).byteLength
  }
  return response
}
const { network } = await import('../test/network.mjs')
const { bindProject } = await import('../src/client.mjs')
const { projectFor, collections } = await import('../src/wire.mjs')
const { snapshotCache } = await import('../src/cache.mjs').catch(() => ({}))
const { historyVault } = await import('../src/vault.mjs').catch(() => ({}))
const root = mkdtempSync(join(tmpdir(), 'droidspace-bench-'))
const vault = () =>
  historyVault?.({ directory: () => join(root, 'data'), keys: () => join(root, 'keys') })
const kept = vault()
let cache = snapshotCache?.({ vault: kept })

async function measure(label, run, times = 1) {
  Object.assign(traffic, { requests: 0, bytes: 0, archives: 0 })
  const cpu = process.cpuUsage()
  const start = performance.now()
  for (let i = 0; i < times; i++) await run(i)
  const { user } = process.cpuUsage(cpu)
  console.log(
    JSON.stringify({
      label,
      ms: Math.round((performance.now() - start) / times),
      // The test servers share this process, so this includes their work.
      cpuMs: Math.round(user / 1000 / times),
      requests: traffic.requests / times,
      archives: traffic.archives / times,
      kB: Math.round(traffic.bytes / times / 1024),
    }),
  )
}
const { alice, bob, carol, processAll, close } = await network()
try {
  const space = await alice.create('bench')
  await processAll()
  const owner = bindProject(alice, space)
  for (const [who, role] of [[bob, 'writer'], [carol, 'reader']]) await owner.grant(who.did, role)
  await processAll()
  const [threads, messages] = collections
  const text = 'Synthetic conversation text for measuring a project read. '.repeat(10)
  for (const { did: repo, agent } of [alice, bob]) {
    const client = SpaceClient.openSpace(projectFor('at.droidspace.project'), space, { agent })
    const createdAt = '2026-01-01T00:00:00.000Z'
    const thread = { space, repo, collection: threads, rkey: 'seed' }
    for (let at = 0; at < size; at += 200)
      await client.applyWrites((op) => [
        ...(at ? [] : [op.create({ $type: threads, title: 'Seed', createdAt }, { rkey: 'seed' })]),
        ...Array.from({ length: Math.min(199, size - at) }, (_, i) =>
          op.create(
            { $type: messages, thread, createdAt, kind: 'exchange', speaker: 'user', text: text + (at + i) },
            { rkey: 'seed-' + (at + i) },
          ),
        ),
      ])
  }
  await processAll()
  // One bb refresh opens a new client, checks the roster and reads history.
  const refresh = async () => {
    const reader = bindProject(carol, space, cache)
    await reader.members()
    return reader.history()
  }
  const exchange = (key) => ({
    threadKey: 'live', turnKey: key, title: 'Live', prompt: 'Q ' + key, reply: 'A ' + key,
  })
  const yes = () => true
  await measure('first refresh', refresh)
  await measure('refresh, nothing changed', refresh, 4)
  await owner.append(exchange('one'), yes)
  await measure('refresh after one exchange', refresh)
  await kept?.settled()
  // New memory, as after bb restarts.
  cache = snapshotCache?.({ vault: vault() })
  await measure('first refresh after a restart', refresh)
  const writer = bindProject(bob, space, cache)
  await measure('publish one exchange', () => writer.append(exchange('two'), yes))

  // The owner keeps sharing while a teammate shares five exchanges.
  const live = SpaceClient.openSpace(projectFor('at.droidspace.project'), space, { agent: alice.agent })
  let done = false, lost = 0, ownerWrites = 0
  const noise = (async () => {
    while (!done) {
      await live.createRecord(
        { $type: threads, title: 'Owner ' + ownerWrites++, createdAt: '2026-01-01T00:00:00.000Z' },
      )
      await new Promise((r) => setTimeout(r, 700))
    }
  })()
  await measure('publish while the owner writes every 0.7s', (i) =>
    writer.append(exchange('busy-' + i), yes).catch(() => lost++), 5)
  done = true
  await noise
  console.log(JSON.stringify({ lostExchanges: lost, of: 5, ownerWrites, recordsPerWriter: size }))
} finally {
  await close()
  rmSync(root, { recursive: true, force: true })
}
