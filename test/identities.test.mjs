// Who an account is depends on servers that anybody can run. None of them may hold up
// more than the lookup itself, and that only for so long.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

// A process of its own, because a question that is still open keeps one running. Its
// name server and the web server of the writer's domain are silent, or answer.
const script = (module, how) => `
import dns from 'node:dns'
import { createSocket } from 'node:dgram'
const did = 'did:plc:' + 'a'.repeat(24)
const handle = 'writer.slow-dns.com'
const asked = []
const udp = createSocket('udp4')
udp.on('message', (query, from) => {
  const type = query.readUInt16BE(query.length - 4 - (query.readUInt16BE(10) ? 11 : 0))
  asked.push(type)
  const first = !asked.slice(0, -1).includes(type)
  if (${JSON.stringify(how)} === 'loses' ? first : ${JSON.stringify(how)} !== 'answers') return
  // The question again, with one TXT answer or none.
  const end = 12 + ('_atproto.' + handle).length + 2 + 4
  const text = Buffer.from('did=' + did)
  const [head, answer] = [Buffer.from(query.subarray(0, 12)), Buffer.alloc(13)]
  head.writeUInt16BE(0x8180, 2)
  head.writeUInt16BE(1, 6)
  head.writeUInt16BE(0, 10)
  answer.writeUInt16BE(0xc00c, 0)
  answer.writeUInt16BE(16, 2)
  answer.writeUInt16BE(1, 4)
  answer.writeUInt16BE(text.length + 1, 10)
  answer[12] = text.length
  if (type === 16)
    udp.send(Buffer.concat([head, query.subarray(12, end), answer, text]), from.port, from.address)
})
await new Promise((done) => udp.bind(0, '127.0.0.1', done))
udp.unref()
dns.setServers(['127.0.0.1:' + udp.address().port])
// The directory answers. Everything else goes out as usual.
const { fetch } = globalThis
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.hostname === handle && ${JSON.stringify(how)} === 'web')
    return new Response(did)
  if (url.hostname !== 'plc.directory') return fetch(input, init)
  const context = ['https://www.w3.org/ns/did/v1']
  const document = { '@context': context, id: did, alsoKnownAs: ['at://' + handle] }
  return Response.json(document, { headers: { 'content-type': 'application/did+ld+json' } })
}
const { createOAuth } = await import(${JSON.stringify(module)})
const { resolve } = createOAuth('https://droidspace.at')
const started = performance.now()
const outcome = await resolve(did).then((found) => found.handle, () => 'none')
const answered = performance.now() - started
process.on('exit', () => {
  const ended = performance.now() - started
  console.log(JSON.stringify({ outcome, answered, ended, asked }))
})
`
async function look(how) {
  const module = new URL('../web/oauth.mjs', import.meta.url).href
  const args = ['--input-type=module', '-e', script(module, how)]
  const { stdout } = await promisify(execFile)(process.execPath, args, { timeout: 60000 })
  return JSON.parse(stdout)
}

test('a lost question is asked once more', async () => {
  const lost = await look('loses')
  assert.equal(lost.outcome, 'writer.slow-dns.com', JSON.stringify(lost))
  assert.equal(lost.asked.filter((type) => type === 16).length, 2)
  assert(lost.ended < 3500, JSON.stringify(lost))
})
test('a silent name server holds up a name only until the limit, and nothing after it', async () => {
  const [silent, answers, web] = await Promise.all(['silent', 'answers', 'web'].map(look))
  assert.equal(answers.outcome, 'writer.slow-dns.com')
  assert(answers.ended < 3000, JSON.stringify(answers))
  // The web server of the domain can verify it as well.
  assert.equal(web.outcome, 'writer.slow-dns.com')
  assert(web.ended < 5000, JSON.stringify(web))
  assert(silent.asked.includes(16), 'it was asked')
  // Its address too, for the other way to verify a handle.
  assert(silent.asked.includes(1))
  // Everything but the handle is known, which is enough to sign in with an ID.
  assert.equal(silent.outcome, 'handle.invalid')
  assert(silent.answered < 5000, JSON.stringify(silent))
  assert(silent.ended < 5500, JSON.stringify(silent))
})
