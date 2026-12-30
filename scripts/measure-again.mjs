// What a second search in a Space costs, as the MCP server and the bb plugin do it, with
// invented data. A pretend account server runs in a process of its own, so that only the
// reader's work counts.
// Usage: node scripts/measure-again.mjs [CHECKOUT] [--space=small|review|large]
// Compare two versions with the path of another checkout: the digests have to be the same.
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

const args = process.argv.slice(2)
const name = args.find((a) => a.startsWith('--space='))?.slice(8) ?? 'large'
const root = resolve(args.find((a) => !a.startsWith('--')) ?? '.')
const load = (file) => import(join(root, file))
const [{ fromAgent }, { snapshotCache }, { memoryCommand }] = await Promise.all(
  ['src/transport.mjs', 'src/cache.mjs', 'src/evidence.mjs'].map(load),
)
const reader = 'did:web:carol.example.org'
const space = `at:space/did:web:mira.example.org/at.droidspace.project/${name}`
const host = fork(join(import.meta.dirname, 'measure-console.mjs'), [name], {
  env: { ...process.env, MEASURE_ROLE: 'host' },
})
try {
  const [{ port, docs, sizes }] = await once(host, 'message')
  console.log(`${name}: archives of ${(sizes[0][1] / 1e6).toFixed(1)} MB`)
  let requests = 0
  const fetch = (url, init) => (requests++, globalThis.fetch(url, init))
  const didResolver = { resolve: async (did) => docs.find((d) => d.id === did) }
  const account = fromAgent(
    {
      did: reader,
      fetchHandler: (path, init) => fetch('http://127.0.0.1:' + port + path, init),
    },
    { fetch, didResolver },
  )
  const memory = () => {
    globalThis.gc?.()
    return Math.round(process.memoryUsage().heapUsed / 1e6) + ' MB'
  }
  const empty = memory()
  // Without a cache, as the command line does it, and with one.
  for (const cache of [undefined, snapshotCache()]) {
    console.log(cache ? 'with what is kept' : 'keeping nothing')
    for (const words of ['pump sensor', 'pump sensor', 'dry soil', 'bench four'].slice(
      0,
      cache ? 4 : 2,
    )) {
      requests = 0
      const [from, cpu] = [performance.now(), process.cpuUsage()]
      const answer = await memoryCommand(
        account.open(space, cache),
        space,
        ['search', words],
        [],
      )
      const { user, system } = process.cpuUsage(cpu)
      const digest = createHash('sha256').update(JSON.stringify(answer)).digest('hex')
      const ms = [performance.now() - from, (user + system) / 1000].map(Math.round)
      const row = [`${ms[0]} ms`, `work ${ms[1]} ms`, `${requests} requests`]
      console.log(' ', words.padEnd(12), ...row, digest.slice(0, 12), 'then', memory())
    }
  }
  const peak = Math.round(process.resourceUsage().maxRSS / 1024)
  console.log(`memory before ${empty}, peak of the process ${peak} MB`)
} finally {
  host.kill()
}
