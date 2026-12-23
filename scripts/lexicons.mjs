// One-time operator tool. No Space credentials, transcript data or persisted OAuth grants.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { cidForLex } from '@atproto/lex-cbor'
import { LexResolver } from '@atproto/lex-resolver'
import { NSID } from '@atproto/syntax'
import {
  NodeOAuthClient,
  buildAtprotoLoopbackClientMetadata,
} from '@atproto/oauth-client-node'

const collection = 'com.atproto.lexicon.schema'
export const scope = 'atproto repo:' + collection + '?action=create'
const records = ['space', 'defs', 'thread', 'message', 'gitLink'].map((file) => {
  const schema = JSON.parse(
    readFileSync(new URL('../src/' + file + '.json', import.meta.url), 'utf8'),
  )
  if (
    schema.id !== 'at.droidspace.project' + (file === 'space' ? '' : '.' + file) ||
    schema.lexicon !== 1 ||
    '$type' in schema
  )
    throw Error('Unexpected schema')
  return { $type: collection, ...schema }
})
function assertPublisher(did) {
  if (!/^did:plc:[a-z2-7]{24}$/.test(did)) throw Error('Expected a publisher PLC DID')
}
export async function verify(did, discovery = true, options = {}) {
  assertPublisher(did)
  const resolver = new LexResolver(options)
  for (const record of records) {
    const id = NSID.from(record.id)
    if (discovery && (await resolver.resolve(id)) !== did)
      throw Error('Wrong authority for ' + record.id)
    const { cid } = await resolver.fetch(did, id, {
      noCache: true,
      signal: AbortSignal.timeout(20000),
    })
    if (cid.toString() !== (await cidForLex(record)).toString())
      throw Error('Schema differs: ' + record.id)
  }
}
export async function publish(session, did) {
  assertPublisher(did)
  if (session.did !== did) throw Error('Unexpected publisher')
  const info = await session.getTokenInfo(false)
  if (!info.scope.split(' ').includes(scope.split(' ')[1]))
    throw Error('Missing create grant')
  const writes = records.map((value) => ({
    $type: 'com.atproto.repo.applyWrites#create',
    collection,
    rkey: value.id,
    value,
  }))
  const response = await session.fetchHandler('/xrpc/com.atproto.repo.applyWrites', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ repo: did, writes }),
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok)
    throw Error('Could not create schemas. Check the repository before retrying.')
  await response.body?.cancel()
}
function memory() {
  const m = new Map()
  return {
    has: (k) => m.has(k),
    async get(k) {
      return m.get(k)
    },
    async set(k, v) {
      m.set(k, v)
    },
    async del(k) {
      m.delete(k)
    },
  }
}
export async function authorize(did, show, options = {}) {
  assertPublisher(did)
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const deadline = AbortSignal.timeout(180000)
  try {
    const stateStore = memory()
    const client = new NodeOAuthClient({
      ...options,
      clientMetadata: buildAtprotoLoopbackClientMetadata({
        scope,
        redirect_uris: [origin + '/callback'],
      }),
      stateStore,
      sessionStore: memory(),
      requestLock: (_, fn) => fn(),
    })
    const url = await client.authorize(did, { scope, signal: deadline })
    const params = await new Promise((resolve, reject) => {
      deadline.addEventListener('abort', () => reject(Error('Approval timed out')), {
        once: true,
      })
      server.on('request', (req, res) => {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Referrer-Policy', 'no-referrer')
        if (req.method !== 'GET' || req.headers.host !== new URL(origin).host)
          return res.writeHead(400).end()
        if (req.url === '/') return res.writeHead(303, { location: url.href }).end()
        if (!req.url.startsWith('/callback?')) return res.writeHead(404).end()
        const query = new URLSearchParams(req.url.slice('/callback?'.length))
        if (!stateStore.has(query.get('state'))) return res.writeHead(400).end()
        res.end('Return to the terminal to check publication.')
        resolve(query)
      })
      Promise.resolve(show(origin)).catch(reject)
    })
    const { session } = await client.callback(params)
    try {
      await publish(session, did)
    } finally {
      await session.signOut()
    }
  } finally {
    server.close()
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, did, ...extra] = process.argv.slice(2)
  if (!['publish', 'check', 'discover'].includes(action) || extra.length)
    throw Error('Expected publish|check|discover DID')
  try {
    if (action === 'publish') {
      console.log(
        'Create public Lexicons under',
        did,
        records.map((r) => r.id),
      )
      await authorize(did, (origin) => console.log('Open locally to approve:', origin))
    }
    await verify(did, action === 'discover')
    console.log(
      'Verified all five signed schema records' +
        (action === 'discover' ? ' and DNS authorities' : ''),
    )
  } catch {
    console.error(
      'Could not verify publication. Check the account and records before retrying.',
    )
    process.exitCode = 1
  }
}
