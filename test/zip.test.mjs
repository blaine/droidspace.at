import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createConsole } from '../web/server.mjs'
import { acceptsGzip, partlyZipped, zipper } from '../web/zip.mjs'
import { whole } from './two-lines.mjs'

test('only a client that accepts gzip gets it', () => {
  for (const yes of [
    'gzip',
    'gzip, deflate, br',
    'br;q=1.0, GZIP;q=0.8',
    'deflate , gzip ; q=1',
  ])
    assert.equal(acceptsGzip(yes), true, yes)
  // Without a word about gzip, plain text is right for everyone.
  for (const no of [
    undefined,
    '',
    '*',
    'identity',
    'br',
    'x-gzipped',
    'gzip;q=0',
    'br, gzip; q=0.000',
  ])
    assert.equal(acceptsGzip(no), false, String(no))
})
test('a file is compressed once, and again only after it changed', async () => {
  let runs = 0
  const zip = zipper((body) => {
    runs++
    return zipper.compress(body)
  })
  const [one, two] = [Buffer.from('first'), Buffer.from('second')]
  // Two requests can come before the first one is through.
  const same = await Promise.all([zip('/app.js', one), zip('/app.js', Buffer.from(one))])
  await zip('/app.js', one)
  assert.equal(runs, 1)
  for (const zipped of same) assert.equal(gunzipSync(zipped).toString(), 'first')
  assert.equal(gunzipSync(await zip('/app.js', two)).toString(), 'second')
  assert.equal(gunzipSync(await zip('/style.css', one)).toString(), 'first')
  assert.equal(runs, 3)
})
test('a failed compression is not kept', async () => {
  let fail = true
  const zip = zipper(async (body) => {
    if (fail) throw Error('no memory')
    return body
  })
  const body = Buffer.from('text')
  await assert.rejects(zip('/app.js', body), /no memory/)
  fail = false
  assert.equal(await zip('/app.js', body), body)
})

const plain = (text) => ({ text })
const zipped = (text) => ({ text, zip: true })
const words = 'The pump waits a minute, and logs the skipped watering on bench four. '
test('only what is marked is compressed, and the rest grows by exactly its length', async () => {
  const secret = zipped(words.repeat(300))
  // The size says nothing about a text that is not compressed: not whether it repeats
  // itself, and not whether it repeats the part that is.
  for (const length of [0, 1, 65535, 65536, 200000]) {
    const texts = [
      'a'.repeat(length),
      words.repeat(Math.ceil(length / words.length)).slice(0, length),
      Array.from({ length }, (_, i) => String.fromCharCode(33 + ((i * i) % 89))).join(''),
    ]
    const sizes = new Set()
    for (const text of texts) {
      const parts = await partlyZipped([plain(text), secret, plain(text)])
      const all = Buffer.concat(parts)
      assert.equal(gunzipSync(all).toString(), text + secret.text + text)
      assert(all.includes(text.slice(0, 60000)), 'stands there as it is')
      sizes.add(all.length)
    }
    assert.equal(sizes.size, 1, String(length))
  }
  const [head, body] = await partlyZipped([plain('x'), secret])
  assert(body.length < secret.text.length / 20)
  // What stands beside it changes nothing in the compressed part.
  const [, other] = await partlyZipped([plain(words.repeat(9)), secret, plain(words)])
  assert(body.subarray(0, 100).equals(other.subarray(0, 100)))
  assert(head.length < 40)
})
test('text of every kind comes through, and each part can be read as soon as it is there', async () => {
  const texts = [
    plain('{"a":"ä€😀'),
    zipped('Übung 🌱 '.repeat(5000)),
    plain('"}\n'),
    zipped(''),
  ]
  const parts = await partlyZipped(texts)
  assert.equal(parts.length, texts.length)
  assert.equal(
    gunzipSync(Buffer.concat(parts)).toString(),
    texts.map((p) => p.text).join(''),
  )
  const { createGunzip } = await import('node:zlib')
  const gunzip = createGunzip()
  let seen = ''
  gunzip.setEncoding('utf8').on('data', (d) => (seen += d))
  gunzip.write(parts[0])
  gunzip.write(parts[1])
  while (seen.length < texts[0].text.length + texts[1].text.length)
    await once(gunzip, 'data')
  assert.equal(seen, texts[0].text + texts[1].text)
  gunzip.destroy()
})

const space = 'at:space/did:web:mira.example.org/at.droidspace.project/garden'
const [mira, jonas, carol] = ['mira', 'jonas', 'carol'].map(
  (n) => `did:web:${n}.example.org`,
)
const told = words.repeat(40)
const collection = 'org.example.bench.ticket'
const lens = {
  ...{ collection, version: 1, when: { path: 'schema', equals: 1 }, kind: 'ticket' },
  ...{ title: 'title', actor: 'by', losses: ['Attachments omitted.'] },
  passages: [{ field: 'body', anchor: 'id', text: 'body', authorId: 'by' }],
  relations: [{ kind: 'cites', each: 'links', target: 'target' }],
}
const [thread, message] = ['3kthread22222', '3kmessage2222']
const cid = 'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a'
// An app's record that points at the message and at its conversation.
const ticket = {
  ref: { space, repo: jonas, collection, rkey: 'one', cid },
  value: {
    ...{ $type: collection, schema: 1, id: 'T-1', by: 'zebra-writer' },
    ...{ title: 'Zebra ticket', body: 'zebra ' + words },
    links: [message, thread].map((rkey) => ({
      target: {
        ...{ space, repo: jonas, rkey, cid },
        collection: 'at.droidspace.project.' + (rkey === message ? 'message' : 'thread'),
      },
    })),
  },
}
// A console on an invented Space, with `members` as its roster at the read.
async function visitor(t, members, tickets = []) {
  const row = (rkey, type, value) => ({
    ...{ repo: jonas, collection: 'at.droidspace.project.' + type, rkey },
    value: {
      $type: 'at.droidspace.project.' + type,
      createdAt: '2026-05-01T12:00:00.000Z',
      ...value,
    },
  })
  const ref = (type, rkey) => ({
    ...{ space, repo: jonas, collection: 'at.droidspace.project.' + type, rkey },
  })
  const records = [
    row(thread, 'thread', { title: 'Watering' }),
    row(message, 'message', {
      thread: ref('thread', thread),
      kind: 'exchange',
      speaker: 'user',
      text: told,
    }),
  ]
  const { identity } = await import('../src/model.mjs')
  const revisions = new Map(records.map((r) => [identity({ ...r, space }), cid]))
  const read = { result: { snapshot: { space, records }, revisions }, members }
  const project = {
    ...{ did: carol, space, members: async () => members },
    snapshot: async () => read.result,
    snapshotWithMembers: async () => read,
    snapshotWithCollections: async () => ({ ...read, additional: tickets, invalid: 0 }),
  }
  const dir = await mkdtemp(join(tmpdir(), 'zip-'))
  const lensFile = join(dir, 'lenses.json')
  await writeFile(lensFile, JSON.stringify({ version: 1, lenses: [lens] }))
  const account = (did) => ({ did, open: () => project, close: async () => {} })
  const demo = { alice: account(mira), bob: account(jonas), carol: account(carol) }
  const app = createConsole({ demo: { ...demo, processAll: async () => {} }, lensFile })
  t.after(async () => {
    await app.shutdown()
    await rm(dir, { recursive: true })
  })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const { port } = app.server.address()
  let cookie, csrf
  async function send(path, body, more) {
    const origin = 'http://127.0.0.1:' + port
    const req = request(origin + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(cookie && { cookie }),
        ...(body && { origin, 'content-type': 'application/json', 'x-csrf-token': csrf }),
        ...more,
      },
    })
    req.end(body && JSON.stringify(body))
    const [res] = await once(req, 'response')
    cookie = res.headers['set-cookie']?.[0].split(';')[0] ?? cookie
    const chunks = await res.toArray()
    return { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }
  }
  const state = async () => (csrf = JSON.parse((await send('/api/state')).body).csrf)
  await state()
  const login = { service: carol, target: space, role: 'reader' }
  assert.equal((await send('/api/login', login)).status, 200)
  await state()
  return (accept) => send('/api/history', {}, accept && { 'accept-encoding': accept })
}
const may = (did, read, write) => ({ did, read, write })
const usual = [may(mira, true, true), may(jonas, true, true), may(carol, true, false)]
test('messages are compressed for a browser, and everything else in the answer is not', async (t) => {
  const history = await visitor(t, usual)
  const answer = await history('gzip, deflate, br')
  assert.equal(answer.status, 200, answer.body.toString())
  assert.equal(answer.headers['content-encoding'], 'gzip')
  assert.match(answer.headers['content-type'], /^application\/x-ndjson/)
  const text = gunzipSync(answer.body).toString()
  const data = whole(text)
  assert.equal(data.items.find((m) => m.threadId).text, told)
  assert(!answer.body.includes(words + words))
  // Whatever is no message stands there as it is.
  const { items, ...head } = JSON.parse(text.split('\n')[0])
  for (const part of [JSON.stringify(head).slice(1, -1), text.split('\n')[1]])
    assert(answer.body.includes(part), part.slice(0, 80))
  const plain = await history()
  assert.equal(plain.headers['content-encoding'], undefined)
  assert.deepEqual(whole(plain.body.toString()), data)
  for (const { headers } of [answer, plain]) {
    assert.equal(headers.vary, 'Accept-Encoding')
    // A proxy that compresses it as a whole would mix what is kept apart here.
    assert.equal(headers['cache-control'], 'no-store, no-transform')
  }
})
test('nothing is compressed if somebody can write but not read', async (t) => {
  const history = await visitor(t, [...usual, may('did:web:sam.example.org', false, true)])
  const answer = await history('gzip')
  assert.equal(answer.status, 200, answer.body.toString())
  assert.equal(answer.headers['content-encoding'], undefined)
  assert.equal(whole(answer.body.toString()).items.length, 2)
})
// The messages are the compressed part, so an app must not be able to change a byte of it.
test('nothing that an app shared stands among the messages', async (t) => {
  const [without, with_] = await Promise.all(
    [[], [ticket]].map(async (tickets) => {
      const answer = await (await visitor(t, usual, tickets))('gzip')
      assert.equal(answer.status, 200, answer.body.toString())
      return gunzipSync(answer.body).toString().split('\n').slice(0, 2).map(JSON.parse)
    }),
  )
  // The app's record is there, and is linked to the message.
  const [shared] = with_[1].resources
  assert.equal(shared.title, 'Zebra ticket')
  assert.deepEqual(
    shared.relations.map((r) => r.status),
    ['linked', 'linked'],
  )
  assert.equal(with_[0].shared.length, 1)
  assert.deepEqual(with_[0].items, without[0].items)
})
