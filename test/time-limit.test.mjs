// A time limit counts until an answer is read, also after Node has collected its garbage. With
// Node's own fetch it didn't, so a server that stopped halfway held a read up far beyond the limit.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { getEventListeners } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { bounded, lasting, safeFetch } from '../src/bounded.mjs'
import { linear } from '../src/linear.mjs'
import { notion } from '../src/notion.mjs'
import { slack } from '../src/slack.mjs'
import { fromAgent } from '../src/transport.mjs'
import { allow } from '../src/turns.mjs'

setFlagsFromString('--expose-gc')
const collect = runInNewContext('gc')
const did = 'did:plc:' + 'a'.repeat(24)
const space = `at:space/${did}/at.droidspace.project/garden`

// It sends its headers and half an answer, and nothing after that.
async function halfway(t, half = '{"half":') {
  const closed = []
  const server = createServer((request, response) => {
    request.resume()
    response.writeHead(200, { 'content-type': 'application/json' }).write(half)
    response.on('close', () => closed.push(request.url))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return { url: 'http://127.0.0.1:' + server.address().port, closed }
}
// Says what is wrong if a connection stays open.
async function closes(closed, count) {
  const until = Date.now() + 20_000
  while (closed.length < count && Date.now() < until)
    await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(closed.length, count, 'connections that were closed')
}
// Several at once, because Node doesn't lose every limit.
async function ends(read, name) {
  const collecting = [300, 500, 700].map((ms) => setTimeout(collect, ms))
  const reads = Array.from({ length: 15 }, () =>
    read().then(
      () => 'an answer',
      () => 'ended',
    ),
  )
  const hung = new Promise((resolve) => setTimeout(resolve, 20_000, 'hung').unref())
  for (const one of reads) assert.equal(await Promise.race([one, hung]), 'ended', name)
  collecting.forEach(clearTimeout)
}

test('a server that stops halfway holds nobody up', { concurrency: false }, async (t) => {
  const { url, closed } = await halfway(t)
  // The same code with shorter limits.
  const { timeout } = AbortSignal
  t.mock.method(AbortSignal, 'timeout', (ms) =>
    timeout.call(AbortSignal, Math.min(ms, 1000)),
  )
  const init = (signal) => ({ method: 'POST', body: '{}', redirect: 'error', signal })
  const authorization = 'DPoP synthetic'
  const safe = safeFetch({ ssrfProtection: false })
  const brief = safeFetch({ ssrfProtection: false, timeout: 1000 })
  const copying = bounded((input, more) => fetch(input, { ...more, redirect: 'error' }))
  const guarded = bounded(safe)
  const elsewhere = (_, init) => fetch(url, init)
  const notionPage = 'https://www.notion.so/x-' + '1'.repeat(32)
  const message = 'https://demo.slack.com/archives/C0DEMO/p1796126400000001'
  const inspect = (command, source, key) =>
    command(['inspect', source], {}, {}, { env: { [key]: 'x' }, fetch: elsewhere })
  // As the sign-in library does it: a request of its own carries our signal.
  const agent = {
    did,
    fetchHandler: (path, init) => {
      const request = new Request(url + path, init)
      request.headers.set('authorization', authorization)
      return bounded(fetch)(request)
    },
  }
  const service = [
    { id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: url },
  ]
  const didResolver = { resolve: async () => ({ id: did, service }) }
  const project = fromAgent(agent, { fetch: guarded, didResolver }).open(space)
  for (const [name, read] of Object.entries({
    'by chunks': async () => {
      const { body } = await lasting(fetch)(url, init(AbortSignal.timeout(1000)))
      for await (const _ of body);
    },
    'a document': async () => (await guarded(url, init(AbortSignal.timeout(1000)))).json(),
    'with our credential': async () => {
      const own = { ...init(allow(1000)), headers: { authorization } }
      return (await guarded(url, own)).arrayBuffer()
    },
    'a request with our signal': async () =>
      (await lasting(fetch)(new Request(url, init(allow(1000))))).arrayBuffer(),
    'the same, with an undefined one beside it': async () =>
      (
        await lasting(fetch)(new Request(url, init(allow(1000))), { signal: undefined })
      ).arrayBuffer(),
    'a request that is copied on its way': async () =>
      (
        await copying(
          new Request(url, { ...init(allow(1000)), headers: { authorization } }),
        )
      ).arrayBuffer(),
    'only the limit of the library': async () =>
      (await brief(url, { redirect: 'error' })).arrayBuffer(),
    'a whole read of a Space': () => project.snapshot(),
    Linear: () => inspect(linear, 'AB-1', 'LINEAR_API_KEY'),
    Notion: () => inspect(notion, notionPage, 'NOTION_TOKEN'),
    Slack: () => inspect(slack, message, 'SLACK_TOKEN'),
  }))
    await t.test(name, async () => {
      closed.length = 0
      await ends(read, name)
      // Nothing stays open either.
      await closes(closed, 15)
    })
})

test('an answer that nobody reads keeps no connection', async (t) => {
  const { url, closed } = await halfway(t, 'x'.repeat(300_000))
  const answers = await Promise.all(
    Array.from({ length: 10 }, () =>
      lasting(fetch)(url, { signal: AbortSignal.timeout(500) }),
    ),
  )
  await closes(closed, 10)
  // Nobody took the first part either.
  assert(answers.every(({ bodyUsed }) => !bodyUsed))
})

test('a slow answer arrives whole', async (t) => {
  const parts = Array.from({ length: 12 }, (_, i) => String(i).repeat(50_000))
  const server = createServer(async (_, response) => {
    for (const part of parts) {
      response.write(part)
      collect()
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    response.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const { signal } = new AbortController()
  const read = async () => (await lasting(fetch)(url, { signal })).text()
  for (const text of await Promise.all(Array.from({ length: 5 }, read)))
    assert(text === parts.join(''))
})

test('what goes wrong at the server arrives as itself, and no listener stays', async () => {
  // A caller's signal can live as long as bb does.
  const { signal } = new AbortController()
  const listeners = () => getEventListeners(signal, 'abort').length
  const answer = (source) =>
    lasting(async () => new Response(new ReadableStream(source)))('', { signal })
  const broken = await answer({ pull: (stream) => stream.error(Error('Broken')) })
  assert.equal(listeners(), 1)
  await assert.rejects(broken.text(), /Broken/)
  assert.equal(listeners(), 0)
  const done = await answer({
    start(stream) {
      stream.enqueue(new TextEncoder().encode('all'))
      stream.close()
    },
  })
  assert.equal(await done.text(), 'all')
  assert.equal(listeners(), 0)
  let cancelled
  const unread = await answer({ cancel: (reason) => void (cancelled = reason) })
  assert.equal(listeners(), 1)
  await unread.body.cancel('Not needed')
  assert.deepEqual([listeners(), cancelled], [0, 'Not needed'])
  // The limit can also be over before the answer is here.
  const over = AbortSignal.abort(Error('Over'))
  const late = await lasting(async () => new Response('x'))('', { signal: over })
  await assert.rejects(late.text(), /Over/)
})

test('the answer is the same otherwise', async (t) => {
  const server = createServer((request, response) => {
    if (request.url === '/moved') return response.writeHead(302, { location: '/' }).end()
    if (request.url === '/empty') return response.writeHead(204).end()
    response.writeHead(418, 'Teapot', { 'x-kind': 'tea' }).end('Darjeeling')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const { signal } = new AbortController()
  const answer = await lasting(fetch)(url + '/moved', { signal })
  assert.deepEqual(
    [answer.status, answer.statusText, answer.ok, answer.headers.get('x-kind')],
    [418, 'Teapot', false, 'tea'],
  )
  assert.deepEqual([answer.url, answer.redirected, answer.type], [url + '/', true, 'basic'])
  assert(answer instanceof Response)
  assert.equal(await answer.clone().text(), 'Darjeeling')
  assert.equal(await answer.text(), 'Darjeeling')
  assert.equal((await lasting(fetch)(url + '/empty', { signal })).body, null)
  // Without a limit there is nothing to do.
  const plain = await fetch(url)
  assert.equal(await lasting(async () => plain)(url), plain)
  await plain.body.cancel()
  // The reader learns why.
  const over = new AbortController()
  const reading = (await lasting(fetch)(url, { signal: over.signal })).body.getReader()
  over.abort(Error('Enough'))
  await assert.rejects(async () => {
    while (!(await reading.read()).done);
  }, /Enough/)
})

test('every request of ours keeps its limit', () => {
  const root = join(import.meta.dirname, '..')
  const files = ['src', 'web', 'plugin'].flatMap((dir) =>
    readdirSync(join(root, dir))
      .filter((name) => /\.(mjs|ts)$/.test(name) && !/\.test\./.test(name))
      .map((name) => join(dir, name)),
  )
  const ask = /[sS]afeFetch\(|globalThis\.fetch|\bawait fetch\(/
  const those = files.filter((file) => ask.test(readFileSync(join(root, file), 'utf8')))
  assert(those.length > 5)
  for (const file of those)
    assert.match(
      readFileSync(join(root, file), 'utf8'),
      /\b(?:bounded|lasting|safeFetch)\(/,
      file,
    )
  // The one place that puts the limit inside the library.
  const direct = (file) => /createSafeFetch\(/.test(readFileSync(join(root, file), 'utf8'))
  assert.deepEqual(files.filter(direct), [join('src', 'bounded.mjs')])
})
