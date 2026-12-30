// A search service for one Space: exact words, in memory. It gets the documents from the command
// `droidspace documents`, and answers whoever proves that they may read the Space.
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { IdResolver, MemoryCache } from '@atproto/identity'
import { parseSpaceToken, verifyCredentialSig, verifySpaceToken } from '@atproto/space'
import { wordIndex } from './words.mjs'

const path = '/xrpc/at.droidspace.search.find'
const longestQuery = 512
const maxBody = 8 * 1024
const oldest = 600

class Refused extends Error {
  constructor(status, error) {
    super(error)
    this.status = status
  }
}
const refuse = (status, error) => {
  throw new Refused(status, error)
}

/**
 * Whether these headers prove that somebody may read the Space. The Space's own server gave the
 * credential to them, and they made out this request to this service.
 */
export async function admit(headers, { space, service }, keyOf, now = Date.now) {
  const denied = () => refuse(401, 'AuthenticationRequired')
  const [scheme, token, more] = (headers.authorization ?? '').split(' ')
  if (scheme !== 'Atproto-Space-Credential' || !token || more !== undefined) denied()
  if (headers['atproto-space-audience'] !== service) denied()
  try {
    // Before any key is looked up. The check below takes a credential from anybody who signs
    // one for this Space with a key of their own.
    const { payload } = parseSpaceToken('credential', token)
    const owner = space.split('/')[1]
    if (payload.iss !== owner) denied()
    if (now() / 1000 - payload.iat > oldest) denied()
    await verifySpaceToken('credential', token, { sub: space, getSigningKey: keyOf })
    await verifyCredentialSig(headers, payload.cnf.kid)
  } catch {
    denied()
  }
}

async function bodyOf(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > maxBody) refuse(413, 'PayloadTooLarge')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
    )
  } catch {
    refuse(400, 'InvalidRequest')
  }
}

/** `keyOf(did, refresh)` gives the signing key of the Space's owner. */
export function searchService({ space, service, index, keyOf }) {
  async function answer(request) {
    if (request.url !== path) refuse(404, 'NotFound')
    if (request.method !== 'POST') refuse(405, 'InvalidRequest')
    await admit(request.headers, { space, service }, keyOf)
    const { space: asked, query, limit = 20 } = (await bodyOf(request)) ?? {}
    if (asked !== space) refuse(400, 'InvalidRequest')
    if (typeof query !== 'string' || !query.trim() || query.length > longestQuery)
      refuse(400, 'InvalidRequest')
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) refuse(400, 'InvalidRequest')
    return index.find(query, limit) ?? refuse(503, 'NoCurrentList')
  }
  const server = createServer(async (request, response) => {
    const [status, body] = await answer(request).then(
      (found) => [200, found],
      // Never say more, and never write down what somebody asked.
      (error) =>
        error instanceof Refused
          ? [error.status, { error: error.message }]
          : [500, { error: 'InternalServerError' }],
    )
    response.writeHead(status, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      ...(!request.complete && { connection: 'close' }),
    })
    response.end(JSON.stringify(body))
  })
  server.requestTimeout = 10_000
  server.headersTimeout = 5_000
  return server
}

// Exits with 6 if the account can't read the Space any more. After any other failure nobody
// knows, so the copy stays for a day at most.
export const gone = 6
const run = ([file, ...args]) =>
  new Promise((resolve, reject) =>
    execFile(file, args, { maxBuffer: 2 ** 28, timeout: 120_000 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    ),
  )
/** Gets the list once, and says in one word how that went. */
export async function refresh(index, { space, command }, list = run) {
  const at = Date.now()
  let found
  try {
    found = JSON.parse(await list([...command, 'documents']))
    if (found.space !== space || !Array.isArray(found.documents)) throw Error('Not a list')
  } catch (error) {
    if (error.code !== gone) return 'failed'
    index.forget()
    return 'gone'
  }
  index.take(found, at)
  return found.complete ? 'complete' : 'incomplete'
}

if (import.meta.main) {
  const [file] = process.argv.slice(2)
  if (!file) {
    console.error('Usage: node service.mjs SETTINGS.json')
    process.exit(2)
  }
  const settings = JSON.parse(await readFile(file, 'utf8'))
  const { space, service, port, host = '127.0.0.1', minutes = 3, plc } = settings
  const index = wordIndex()
  // The only account that is ever looked up is the Space's owner.
  const { did } = new IdResolver({
    ...{ timeout: 5000, didCache: new MemoryCache() },
    // Only for a practice Space. Its directory is on this computer, which isn't reached otherwise.
    ...(plc && { plcUrl: plc, fetch }),
  })
  const keyOf = (owner, refresh) => did.resolveAtprotoKey(owner, refresh)
  const again = async () => {
    const result = await refresh(index, settings)
    console.log(new Date().toISOString(), result, index.size, 'records')
    setTimeout(again, minutes * 60_000)
  }
  await again()
  searchService({ space, service, index, keyOf }).listen(port, host, () =>
    console.log('Listening on', host + ':' + port),
  )
}
