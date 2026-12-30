// How long everybody on a console waits while somebody opens a large Space, and what the
// console does in that time. Nothing leaves this machine, and all data is invented. A
// pretend account server, the console and its visitors are processes of their own, so that
// only the console's work delays the console.
// Usage: node scripts/measure-console.mjs [CHECKOUT] [--cases=small,review,large,apps]
// Compare two versions with the path of another checkout: the digests have to be the same.
// `small`, `review` and `large` run by default. `crowd`, `rush` and `over` take up to a
// minute or more each, `apps` is for changes to what apps share, and `pages` for changes to
// how an open page checks its access, so name those.
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { Agent, createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { performance, PerformanceObserver } from 'node:perf_hooks'
import { setTimeout as pause } from 'node:timers/promises'
import { gunzipSync } from 'node:zlib'

const role = process.env.MEASURE_ROLE
const names = ['mira', 'jonas', 'carol']
const [mira, jonas, carol] = names.map((n) => `did:web:${n}.example.org`)
const spaceOf = (name) => `at:space/${mira}/at.droidspace.project/${name}`
const ticket = 'org.example.bench.ticket'
// `messages` for each of two writers, each with about `length` characters. The largest nearly
// has the 64 MiB that a view may hold. Over that, the console reads everything a second time
// and leaves out what apps shared.
const spaces = {
  small: { messages: 150, length: 400 },
  review: { messages: 5000, length: 1000 },
  large: { messages: 11000, length: 1000 },
  over: { messages: 12500, length: 1000 },
  // Ten records of apps for each message.
  apps: { messages: 1000, length: 1000, records: 10 },
}
const cases = {
  small: { space: 'small' },
  review: { space: 'review' },
  large: { space: 'large' },
  over: { space: 'over' },
  apps: { space: 'apps' },
  // Three people who each open it three times.
  crowd: { space: 'review', people: 3, times: 3 },
  // Five at the same moment. One read may take a minute, then the console gives up.
  rush: { space: 'large', people: 5 },
  // Five open pages that check their access at the same moment, as each does every 30 seconds.
  pages: { space: 'large', people: 5, checks: 5 },
}

// Records as they stand in an archive, the same at every run.
async function archives({ messages, length, records }, space) {
  const { serializeRecord, RepoCommit, writeRepoStar } = await import('@atproto/space')
  const words =
    'the pump waits a minute and logs skipped watering on bench four because its sensor reads dry soil after rain while nobody checks valves timers or seedlings'.split(
      ' ',
    )
  let seed = 7
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n
  const say = (size) => {
    let text = ''
    while (text.length < size) text += words[next(words.length)] + next(10) + ' '
    return text.trim()
  }
  const type = (name) => 'at.droidspace.project.' + name
  const at = (i) => new Date(Date.UTC(2026, 0, 1) + i * 61_000).toISOString()
  const key = (i) => String(i).padStart(7, '0')
  const found = new Map()
  for (const repo of [mira, jonas]) {
    const rows = []
    const add = async (collection, rkey, value) => {
      const row = await serializeRecord(collection, rkey, { $type: collection, ...value })
      rows.push(row)
      return { space, repo, collection, rkey, cid: row.cid.toString() }
    }
    if (repo === mira) {
      await add('com.atproto.space.policy', 'self', {
        policy: {
          $type: 'com.atproto.memberspace.policy',
          ...{ publicRead: false, publicWrite: false },
          ...{ publishMembers: true, publishPolicy: true },
        },
      })
      for (const did of [jonas, carol])
        await add('com.atproto.memberspace.member', did, {
          read: true,
          write: did === jonas,
        })
    }
    let thread
    let before = []
    for (let i = 0; i < messages; i++) {
      const createdAt = at(i)
      if (i % 20 === 0) {
        const { cid, ...ref } = await add(type('thread'), key(i), {
          title: say(40),
          createdAt,
        })
        thread = ref
        before = []
      }
      const last = before.at(-1)
      const link = await add(type('message'), key(i), {
        ...{ thread, createdAt, kind: 'exchange', text: say(length) },
        speaker: i % 2 ? 'assistant' : 'user',
        ...(last && { replyTo: last }),
        ...(i % 5 === 4 && { citations: [before[0]] }),
      })
      before.push(link)
      // One record of an app for every ten messages, or more, and it points at one of them.
      for (let n = 0; n < (records ?? Number(i % 10 === 0)); n++)
        await add(ticket, key(i) + (n || ''), {
          ...{ schema: 1, id: 'T-' + repo.slice(8, 12) + i + '-' + n, by: 'somebody' },
          ...{ title: say(40), body: say(length), links: [{ target: link }] },
        })
    }
    rows.sort((a, b) =>
      a.collection + '/' + a.rkey < b.collection + '/' + b.rkey ? -1 : 1,
    )
    const commit = RepoCommit.fromRecords(rows).toCommit({
      repo,
      space,
      rev: '3mwcj3b6uak2f',
    })
    const parts = []
    for await (const part of writeRepoStar(commit, rows)) parts.push(part)
    found.set(repo, { commit, body: Buffer.concat(parts) })
  }
  return found
}
// The part of an account server that a read asks for, with real archives and checksums.
async function host() {
  const { P256Keypair } = await import('@atproto/crypto')
  const { lexToJson } = await import('@atproto/lex-json')
  const lib = await import('@atproto/space')
  const { createCommitMacHeaders, createSpaceCredential, decapsulate } = lib
  const { parseMacRequest, COMMIT_MAC_PROFILE } = lib
  const known = new Map()
  for (const name of process.argv.slice(2))
    known.set(spaceOf(name), await archives(spaces[name], spaceOf(name)))
  const keys = new Map()
  for (const did of [mira, jonas, carol]) keys.set(did, await P256Keypair.create())
  const answers = {
    getDelegationToken: () => ({ token: 'invented' }),
    authorizeSpaceSync: async (_, { space, credentialKey }) => ({
      credential: await createSpaceCredential({
        ...{ iss: mira, sub: space, keyId: credentialKey, keypair: keys.get(mira) },
      }),
    }),
    listWriters: (query) => ({
      repos: [...known.get(query.get('space'))].map(([repo, { commit }]) => ({
        $type: 'com.atproto.space.defs#repoWrite',
        ...{ repo, repoRev: commit.rev, data: commit.data, spaceRev: commit.rev },
      })),
    }),
    getLatestCommit: (query) => ({
      commit: known.get(query.get('space')).get(query.get('repo')).commit,
    }),
    listRecords: () => ({ records: [] }),
    // Nothing ever changes here. The console doesn't ask this, but whoever keeps a copy does.
    listRepoOps: (query) => ({
      ops: [],
      commit: known.get(query.get('space')).get(query.get('repo')).commit,
    }),
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://host')
    const method = url.pathname.split('.').at(-1)
    const query = url.searchParams
    const input = (await req.toArray()).join('')
    const repo = query.get('repo')
    const state = repo && known.get(query.get('space'))?.get(repo)
    const wanted = parseMacRequest(req.headers['accept-signature'], COMMIT_MAC_PROFILE)
    if (wanted && state) {
      const sharedSecret = decapsulate(keys.get(repo), wanted.keyShare)
      const { headers } = createCommitMacHeaders(state.commit, { ...wanted, sharedSecret })
      for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
    }
    if (method === 'getRepo') {
      res.writeHead(200, { 'content-type': 'application/vnd.dasl.star' })
      return res.end(state.body)
    }
    if (!answers[method]) return res.writeHead(501).end()
    const body = await answers[method](query, input && JSON.parse(input))
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(lexToJson(body)))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  process.send({
    port,
    sizes: [...known].map(([space, repos]) => {
      const bytes = [...repos.values()].reduce((sum, { body }) => sum + body.length, 0)
      return [space.split('/').at(-1), bytes]
    }),
    docs: [...keys].map(([id, key]) => ({
      '@context': ['https://www.w3.org/ns/did/v1'],
      id,
      verificationMethod: [
        {
          ...{ id: id + '#atproto_kem', type: 'Multikey', controller: id },
          publicKeyMultibase: key.did().slice('did:key:'.length),
        },
      ],
      service: [
        {
          ...{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer' },
          serviceEndpoint: 'http://127.0.0.1:' + port,
        },
      ],
    })),
  })
}

// The console itself, with the pretend server in place of the network.
async function serve() {
  const root = process.argv[2]
  const { createConsole } = await import(join(root, 'web/server.mjs'))
  const { fromAgent } = await import(join(root, 'src/transport.mjs'))
  const [{ port, docs }] = await once(process, 'message')
  const didResolver = { resolve: async (did) => docs.find((d) => d.id === did) }
  const account = (did) => {
    const fetchHandler = (path, init) => fetch('http://127.0.0.1:' + port + path, init)
    const api = fromAgent({ did, fetchHandler }, { fetch: globalThis.fetch, didResolver })
    return { ...api, close: async () => {} }
  }
  const [alice, bob, guest] = [mira, jonas, carol].map(account)
  const app = createConsole({
    demo: { alice, bob, carol: guest, processAll: async () => {} },
    lensFile: process.env.MEASURE_LENSES,
  })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const { Session } = await import('node:inspector/promises')
  const session = new Session()
  session.connect()
  let pause = 0
  new PerformanceObserver((list) => {
    for (const { duration } of list.getEntries()) pause = Math.max(pause, duration)
  }).observe({ entryTypes: ['gc'] })
  process.on('message', async (what) => {
    if (what === 'profile') {
      await session.post('Profiler.enable')
      await session.post('Profiler.setSamplingInterval', { interval: 1000 })
      await session.post('Profiler.start')
      process.send({})
    }
    if (what === 'steps') {
      const { profile } = await session.post('Profiler.stop')
      process.send(steps(profile))
    }
    if (what === 'memory') {
      const { maxRSS, userCPUTime, systemCPUTime } = process.resourceUsage()
      process.send({
        peak: maxRSS / 1024,
        cpu: (userCPUTime + systemCPUTime) / 1000,
        pause,
      })
      pause = 0
    }
  })
  process.send({ port: app.server.address().port })
}
// Which step the console was in at each sample: the innermost function that names one.
function steps({ nodes, samples, timeDeltas }) {
  const rules = [
    [/^LtHash|^expand$|^blake3$/, 'archive: set hash of the records'],
    [
      /^verifyStarRecords$|^readPairs$|^readFrame$|^readByte$|^read$/,
      'archive: read, decode, CIDs',
    ],
    [/^complete$|^recordBytes$/, 'archive: count the bytes'],
    [/^allRecords$/, 'records: compare with the schema'],
    [/^reconstruct$/, 'reconstruct'],
    [/^readProject$|^unusable$/, 'records: copy and check the links'],
    [/^snapshotWithCollections$/, 'records of apps: compare and copy'],
    [
      /^load$|^visitSources$|^citedInText$|^memoryAndState$/,
      'memory: resources, citations, links',
    ],
    [/^browserHistory$/, 'items for the page'],
    [/^inTwo$/, 'JSON.stringify'],
    [/^partlyZipped$/, 'compression, outside of its own thread'],
    [/^\(garbage collector\)$/, 'garbage collection'],
    [/^\(idle\)$/, 'idle'],
  ]
  const byId = new Map(nodes.map((node) => [node.id, node]))
  for (const node of nodes)
    for (const child of node.children ?? []) byId.get(child).parent = node
  const step = (node) => {
    const from = node.callFrame
    const url = from.url
    if (/lthash|blake/.test(url)) return rules[0][1]
    const rule = rules.find(([name]) => name.test(from.functionName))
    if (rule?.[1] === 'reconstruct') {
      for (let up = node.parent; up; up = up.parent)
        if (up.callFrame.functionName === 'browserHistory')
          return 'reconstruct, a second time for the page'
      return 'reconstruct, for the snapshot'
    }
    if (rule) return rule[1]
    return node.parent ? step(node.parent) : 'the rest, such as receiving the archives'
  }
  const total = {}
  samples.forEach((id, i) => {
    const name = step(byId.get(id))
    total[name] = (total[name] ?? 0) + timeDeltas[i] / 1000
  })
  delete total.idle
  return total
}

// A browser that is signed in, or a visitor who isn't.
function browser(port) {
  const agent = new Agent({ keepAlive: true })
  const origin = 'http://127.0.0.1:' + port
  let cookie, csrf
  // Whoever answers nobody for longer than a connection may be idle closes it, just when the
  // next question arrives. A browser asks again on a new one, so this does too.
  let dropped = 0
  async function send(...args) {
    try {
      return await sendOnce(...args)
    } catch (error) {
      if (error.code !== 'ECONNRESET') throw error
      dropped++
      return send(...args)
    }
  }
  async function sendOnce(path, body) {
    const req = request(origin + path, {
      agent,
      method: body ? 'POST' : 'GET',
      headers: {
        'accept-encoding': 'gzip',
        ...(cookie && { cookie }),
        ...(body && { origin, 'content-type': 'application/json', 'x-csrf-token': csrf }),
      },
    })
    req.end(body && JSON.stringify(body))
    const [res] = await once(req, 'response')
    cookie = res.headers['set-cookie']?.[0].split(';')[0] ?? cookie
    const raw = Buffer.concat(await res.toArray())
    const zipped = res.headers['content-encoding'] === 'gzip'
    return { status: res.statusCode, raw, text: () => (zipped ? gunzipSync(raw) : raw) }
  }
  async function signIn(space) {
    const state = async () => (csrf = JSON.parse((await send('/api/state')).text()).csrf)
    await state()
    const { status } = await send('/api/login', {
      ...{ service: carol, target: spaceOf(space), role: 'reader' },
    })
    if (status !== 200) throw Error('No sign-in: ' + status)
    await state()
  }
  async function open() {
    const start = performance.now()
    const answer = await send('/api/history', {})
    return { ms: performance.now() - start, answer }
  }
  async function check() {
    const start = performance.now()
    const { status } = await send('/api/access', {})
    if (status !== 200) throw Error('No access: ' + status)
    return performance.now() - start
  }
  return { send, signIn, open, check, close: () => agent.destroy(), dropped: () => dropped }
}
// This takes a while, so it waits until nobody's time counts anymore.
function look({ ms, answer }) {
  const text = answer.text()
  if (answer.status !== 200) return { ms, failed: answer.status + ' ' + text }
  const digest = createHash('sha256').update(text).digest('hex').slice(0, 16)
  const { shared, memory } = JSON.parse(text.subarray(0, text.indexOf('\n')))
  const lacks = memory.incomplete && JSON.stringify(memory.incomplete)
  return {
    ms,
    digest,
    lacks,
    twice: !shared,
    unpacked: text.length,
    sent: answer.raw.length,
  }
}
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]
const round = Math.round

async function measure() {
  const args = process.argv.slice(2)
  const option = args.find((a) => a.startsWith('--cases='))?.split('=')[1]
  const root = resolve(
    args.find((a) => !a.startsWith('--')) ?? join(import.meta.dirname, '..'),
  )
  const chosen = option?.split(',') ?? ['small', 'review', 'large']
  const dir = await mkdtemp(join(tmpdir(), 'measure-console-'))
  const running = []
  const start = (what, given = [], env = {}) => {
    const child = fork(import.meta.filename, given, {
      env: { ...process.env, MEASURE_ROLE: what, ...env },
    })
    running.push(child)
    // Without it, everybody else would wait forever.
    child.once('exit', (code) => {
      if (!code) return
      console.error(what + ' ended with ' + code)
      for (const other of running) other.kill()
      rmSync(dir, { recursive: true, force: true })
      process.exit(1)
    })
    return child
  }
  const ask = async (child, what) => {
    child.send(what)
    return (await once(child, 'message'))[0]
  }
  try {
    const lens = {
      ...{ collection: ticket, version: 1, when: { path: 'schema', equals: 1 } },
      ...{ kind: 'ticket', title: 'title', actor: 'by', losses: ['None.'] },
      passages: [{ field: 'body', anchor: 'id', text: 'body', authorId: 'by' }],
      relations: [{ kind: 'cites', each: 'links', target: 'target' }],
    }
    const lenses = join(dir, 'lenses.json')
    await writeFile(lenses, JSON.stringify({ version: 1, lenses: [lens] }))
    const needed = [...new Set(['small', ...chosen.map((c) => cases[c].space)])]
    const [network] = await once(start('host', needed), 'message')
    const sizes = new Map(network.sizes)
    for (const name of chosen) {
      const { space, people = 1, times = 1, checks } = cases[name]
      const app = start('console', [root], { MEASURE_LENSES: lenses })
      const { port } = await ask(app, network)
      const visitor = browser(port)
      const neighbour = browser(port)
      const readers = Array.from({ length: people }, () => browser(port))
      await neighbour.signIn('small')
      for (const reader of readers) await reader.signIn(space)
      // The console runs faster once it has done something a few times.
      const alone = []
      for (let i = 0; i < 12; i++) alone.push((await neighbour.open()).ms)
      const before = await ask(app, 'memory')
      let done = false
      const waits = []
      const looks = async () => {
        while (!done) {
          const from = performance.now()
          await visitor.send('/build.json')
          waits.push(performance.now() - from)
          await pause(5)
        }
      }
      const finish = async () => {
        for (const one of [visitor, neighbour, ...readers]) one.close()
        app.kill()
        await once(app, 'exit')
      }
      const visits = () =>
        `  a visitor waits at most ${waits.slice(0, 3).map(round).join(', ')} ms, ` +
        `over 200 ms: ${waits.filter((w) => w > 200).length} of ${waits.length}, connections lost: ${visitor.dropped()}`
      if (checks) {
        const all = async () => {
          const times = []
          for (let i = 0; i < checks; i++)
            times.push(...(await Promise.all(readers.map((reader) => reader.check()))))
          return times
        }
        // The first one after a page has opened.
        for (const reader of readers) await reader.check()
        // A visitor would count as work, so they come after that.
        const { cpu } = await ask(app, 'memory')
        const times = await all()
        const work = (await ask(app, 'memory')).cpu - cpu
        const looking = looks()
        await all()
        done = true
        await looking
        waits.sort((a, b) => b - a)
        console.log(
          `\n${name}: ${people} open pages that check at the same time\n` +
            `  one check ${round(middle(times))} ms, at most ${round(Math.max(...times))} ms, ` +
            `work for each ${round(work / times.length)} ms\n${visits()}`,
        )
        await finish()
        continue
      }
      const beside = []
      const opens = async () => {
        while (!done) {
          const { ms } = await neighbour.open()
          if (!done) beside.push(ms)
          await pause(50)
        }
      }
      // Without a neighbour's reads, because they would count as the console's steps too.
      if (people === 1) await ask(app, 'profile')
      const others = [looks(), ...(people > 1 ? [opens()] : [])]
      await pause(100)
      const from = performance.now()
      const reads = await Promise.all(
        readers.map(async (reader) => {
          const own = []
          for (let i = 0; i < times; i++) own.push(await reader.open())
          return own
        }),
      )
      const whole = performance.now() - from
      done = true
      await Promise.all(others)
      const found = people === 1 ? await ask(app, 'steps') : null
      const { peak, pause: longest } = await ask(app, 'memory')
      const seen = reads.flat().map(look)
      const [all, failed] = [false, true].map((f) => seen.filter((r) => !!r.failed === f))
      for (const { ms, failed: why } of failed)
        console.log(`\n${name}: failed after ${round(ms)} ms: ${why}`)
      if (!all.length) throw Error('Nobody could open it')
      waits.sort((a, b) => b - a)
      const { unpacked, sent, twice } = all[0]
      const mb = (bytes) => (bytes / 1e6).toFixed(1) + ' MB'
      console.log(
        `\n${name}: ${2 * spaces[space].messages} messages, archives ${mb(sizes.get(space))}, ` +
          `answer ${mb(unpacked)}, sent as ${mb(sent)}, digest ${[...new Set(all.map((r) => r.digest))]}`,
      )
      const part = all.filter((r) => r.lacks)
      if (part.length)
        console.log(`  incomplete: ${part.length} of ${all.length}, ${part[0].lacks}`)
      console.log(
        `  one read ${round(middle(all.map((r) => r.ms)))} ms${twice ? ', and it read everything twice' : ''}` +
          (all.length > 1 ? `, all ${all.length} in ${round(whole)} ms` : ''),
      )
      console.log(visits())
      console.log(
        `  a small Space opens in ${middle(alone).toFixed(1)} ms alone` +
          (beside.length
            ? `, and beside this in ${round(middle(beside))} ms, at most ${round(Math.max(...beside))} ms`
            : ''),
      )
      console.log(
        `  memory of the process at most ${round(peak)} MB, before ${round(before.peak)} MB, longest garbage collection ${round(longest)} ms`,
      )
      if (found) {
        const total = Object.values(found).reduce((a, b) => a + b, 0)
        for (const [step, ms] of Object.entries(found).sort(([, a], [, b]) => b - a))
          if (ms > total / 200)
            console.log(
              `  ${String(round(ms)).padStart(6)} ms  ${String(round((100 * ms) / total)).padStart(2)} %  ${step}`,
            )
      }
      await finish()
    }
  } finally {
    for (const child of running) child.kill()
    rmSync(dir, { recursive: true, force: true })
  }
}

if (role === 'host') await host()
else if (role === 'console') await serve()
else await measure()
