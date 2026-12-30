import { appCommand } from '../src/app-command.mjs'
import { agreementPage } from '../src/agreement.mjs'
import { namespace } from '../src/namespace.mjs'
import { change, isAgreementRole, standing } from './agreement.mjs'
import { IntegrationError } from './integrations.mjs'
import { identityService, publicOrigin } from './oauth.mjs'
import { links } from './link.mjs'
import { handoff } from './handoff.mjs'
import { createLine } from '../src/line.mjs'
import { createRelay } from './relay.mjs'
import { acceptsGzip, partlyZipped, zipper } from './zip.mjs'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { setTimeout as pause } from 'node:timers/promises'
import { normalizeAndEnsureValidHandle, SpaceRef } from '@atproto/syntax'
import { recordId } from '../src/collaboration.mjs'
import { limitReached } from '../src/agent-text.mjs'
import { cannotTell, HiddenReturns } from '../src/coming-back.mjs'
import { cannotShare, forPeople, incomplete, lacks, leftOut } from '../src/left-out.mjs'
import { tooMany } from '../src/limit.mjs'
import { SpaceStopped } from '../src/room.mjs'
import { builtinLens, identity, reconstructInTurns, ref } from '../src/model.mjs'
import { command } from '../src/commands.mjs'
import { memory, memoryAndState, quoteMemory } from '../src/memory.mjs'
import { loadLenses } from '../src/lenses.mjs'
import { running } from './build.mjs'
import { loginTarget, mayKeep, profileTarget, targetSpace } from '../src/profile.mjs'
import { connect } from '../src/transport.mjs'
import { due, turn } from '../src/turns.mjs'

const token = () => randomBytes(32).toString('hex')
const minute = 60_000
const built = running()
class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
// It must not sound as if a server were down or something were missing.
export function tooBusy() {
  const words =
    'This console is busy, so it stopped opening this Space. Try again in a few minutes.'
  return Object.assign(new RequestError(503, words), { busy: true })
}
const expired = () => new RequestError(401, 'Session expired. Refresh the page.')
// Neither says anything about access, and a refresh would get the same answer. Only waiting
// helps with a busy server, and only the owner can help if a Space has stopped.
function noRefresh(error, next = '') {
  if (error instanceof SpaceStopped) return new RequestError(503, error.message)
  const limited = tooMany(error)
  return limited && new RequestError(503, limitReached(limited) + next)
}
// A change of access that didn't go as planned has words for a page. `did` is whom they call
// "this account".
function forPage(error, did) {
  if (!error.page) return undefined
  const failed = Object.assign(new RequestError(409, error.page), { about: did })
  // Its records can still be hidden, with a review of its own.
  return error.state === 'older' ? Object.assign(failed, { hide: did }) : failed
}
function requireThat(ok, status = 400, message = 'Check the supplied values.') {
  if (!ok) throw new RequestError(status, message)
}
function exact(data, ...keys) {
  requireThat(
    data &&
      Object.keys(data).length === keys.length &&
      keys.every(
        (key) =>
          typeof data[key] === 'string' && data[key].length && data[key].length <= 2048,
      ),
  )
}
function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}
// The JSON of a long list, piece by piece.
async function inPieces(list) {
  const pieces = ['[']
  for (let at = 0; at < list.length; at += 200) {
    if (due()) await turn()
    pieces.push((at ? ',' : '') + JSON.stringify(list.slice(at, at + 200)).slice(1, -1))
  }
  return [...pieces, ']']
}
// One read in two lines: what a page needs at once, and the rest. On a slow line, nobody
// has to wait for all of it. With `zip`, the messages are compressed, and nothing else: how
// well a text compresses tells what stands beside it, and anybody who comments where an
// app reads can choose a part of the rest.
async function inTwo({ items, ...first }, { resources, ...rest }, zip) {
  const start = JSON.stringify(first).slice(0, -1) + ',"items":'
  const parts = [
    { text: [start] },
    { text: await inPieces(items), zip },
    { text: ['}\n'] },
    {
      text: [
        '{"resources":',
        ...(await inPieces(resources)),
        ',' + JSON.stringify(rest).slice(1) + '\n',
      ],
    },
  ]
  const [head, messages, end, last] = zip
    ? await partlyZipped(parts)
    : parts.map(({ text }) => text.join(''))
  return (res) => {
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      Vary: 'Accept-Encoding',
      // A proxy that compressed it as a whole would mix what is kept apart here.
      'Cache-Control': 'no-store, no-transform',
      ...(zip && { 'Content-Encoding': 'gzip' }),
    })
    for (const part of [head, messages, end]) res.write(part)
    res.end(last)
  }
}
function redirect(res, path) {
  res.writeHead(303, { location: path })
  res.end()
}
async function input(req) {
  requireThat(req.headers['content-type']?.split(';')[0] === 'application/json', 415)
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    requireThat(size <= 8192, 413)
    chunks.push(chunk)
  }
  try {
    const data = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
    )
    requireThat(data && typeof data === 'object' && !Array.isArray(data))
    return data
  } catch {
    throw new RequestError(400, 'Expected a JSON object.')
  }
}
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/sources.js', ['sources.js', 'text/javascript']],
  ['/sources.css', ['sources.css', 'text/css']],
  ['/explorer.js', ['explorer.js', 'text/javascript']],
  ['/explorer.css', ['explorer.css', 'text/css']],
  ['/history.js', ['history.js', 'text/javascript']],
  ['/removal.js', ['removal.js', 'text/javascript']],
  ['/agreement.js', ['agreement.js', 'text/javascript']],
  ['/landscape.js', ['../../src/landscape.mjs', 'text/javascript']],
  ['/src/explore.mjs', ['../../src/explore.mjs', 'text/javascript']],
  ['/src/recall.mjs', ['../../src/recall.mjs', 'text/javascript']],
  ['/history.css', ['history.css', 'text/css']],
  ['/pair/connect', ['connect.html', 'text/html']],
  ['/connect.js', ['connect.js', 'text/javascript']],
  ['/app.js', ['app.js', 'text/javascript']],
])
// The same for everyone, so each is compressed only once.
const zipFile = zipper()
// Every address that the console answers, and what kind of answer that is. `handle` knows no
// others. One that ends with a slash stands for everything below it.
const operations = [
  ...['transfer', 'select', 'join', 'invitation', 'accept', 'continue', 'history', 'quote'],
  ...['sources', 'integrations', 'access', 'agreement', 'login', 'logout', 'switch'],
  ...['create', 'preview', 'confirm'],
]
export const routes = new Map([
  ...['/build.json', ...files.keys()].map((path) => [path, 'page']),
  ['/oauth/client/', 'sign-in'],
  ['/oauth/callback', 'callback'],
  // For somebody's browser on the way back to bb, and for bb itself.
  ...['client/', 'callback', 'done', 'failed'].map((to) => ['/pair/' + to, 'way back']),
  ...['start', 'collect', 'claim', 'register', 'poll'].map((to) => [
    '/pair/' + to,
    'pairing',
  ]),
  // Called by bb servers and by the servers that host Spaces, never by a page.
  ['/notify/token', 'notification'],
  ['/notify/wait', 'notification'],
  ['/xrpc/com.atproto.space.confirmRegistration', 'notification'],
  ['/xrpc/com.atproto.space.notifySpaceUpdate', 'notification'],
  ['/api/state', 'state'],
  ...operations.map((name) => ['/api/' + name, 'operation']),
])
const kindOf = (path) =>
  routes.get(path) ?? routes.get(/^\/(?:oauth|pair)\/client\//.exec(path)?.[0])
function canonicalSpace(space) {
  try {
    return typeof space === 'string' && SpaceRef.parse(space).toString() === space
  } catch {
    return false
  }
}

// This review belongs to one authenticated browser session and its exact
// guest role. A change of actor, Space or membership invalidates it.
function guestAudience(config, members) {
  const { space, identifier, role } = config
  const self = members.find((m) => m.did === identifier)
  if (
    identifier === space.split('/')[1] ||
    !self?.read ||
    self.write !== (role === 'writer')
  )
    return null
  return JSON.stringify([
    space,
    identifier,
    role,
    members.map((m) => [m.did, m.read, m.write]).sort(),
  ])
}

// Whose records may be in an answer: everybody who can write, and the former writers whose
// records the same read shows. Anybody else's would mean that something is wrong.
const authorsIn = (members, { kept }) =>
  new Set([...members.filter((m) => m.write).map((m) => m.did), ...(kept?.accounts ?? [])])

// Project only validated records. Resolve references within this single read,
// using the same Space-scoped IDs and revision pins as the CLI.
async function browserHistory(view, space, members, resources) {
  const made = new Map(resources.map((r) => [r.id, r]))
  const { snapshot, revisions, omitted = 0 } = view
  requireThat(snapshot.space === space, 502, 'Unexpected Space.')
  const { records, gaps } = await reconstructInTurns(snapshot)
  const authors = authorsIn(members, view)
  const ids = new Map()
  for (const row of records) {
    if (due()) await turn()
    const target = ref(space, row)
    ids.set(identity(target), recordId(target))
  }
  const resolve = (target) => ids.get(identity(target)) ?? null
  // Only what messages say. inTwo() compresses this together, so nothing that an app shared
  // may stand in it, not even a title or a count beside a message.
  const items = []
  for (const row of records) {
    if (due()) await turn()
    const target = ref(space, row)
    const changed = made
      .get(recordId(target))
      ?.relations.filter((edge) => edge.changed)
      .map(({ status, ...edge }) => edge)
    const revision = revisions.get(identity(target))
    requireThat(
      authors.has(row.repo) && typeof revision === 'string' && revision.length,
      502,
      'Cannot verify history.',
    )
    const {
      title,
      createdAt,
      thread,
      replyTo,
      citations,
      kind,
      speaker,
      text,
      to,
      repository,
      oid,
    } = row.value
    items.push({
      id: resolve(target),
      ref: target,
      revision,
      createdAt,
      kind: thread ? (kind ?? 'gitLink') : 'thread',
      text: text ?? title,
      speaker,
      to,
      repository,
      oid,
      threadId: thread && resolve(thread),
      replyToId: replyTo && resolve(replyTo),
      citationIds: (citations ?? []).map(resolve),
      ...(changed?.length && { changedSources: changed }),
      // With these, the page makes the same resource of it as src/memory.mjs.
      citation: made.get(resolve(target))?.passages[0].citation,
      followups: made.get(resolve(target))?.followups,
    })
  }
  return {
    untrusted: true,
    items,
    omitted,
    ...forPeople(incomplete(view)),
    leftOut: leftOut(view),
    gaps: gaps.length,
  }
}

// What apps and linked sources keep in the Space. They are not messages, so
// history only counts them and says where they can be read.
function sharedRecords({ resources, apps }) {
  const rows = new Map()
  for (const { source, kind, ref } of resources) {
    if (source === 'droidspace') continue
    const { repo, collection } = ref
    const key = JSON.stringify([repo, collection, kind])
    const name = apps.find((a) => a.collection === collection)?.name ?? source
    if (!rows.has(key)) rows.set(key, { name, repo, collection, kind, total: 0 })
    rows.get(key).total++
  }
  return [...rows.values()]
}
// An app may share records and never report a run. Count what is readable, and
// leave the count out if a record that was left out could be one of them.
function countShared(view, installations) {
  const { resources } = view
  return installations.map((app) => {
    if (app.report) return app
    const records = resources.filter(
      ({ ref }) => ref.repo === app.publisher && ref.collection === app.collection,
    ).length
    return records || !lacks(view) ? { ...app, records } : app
  })
}

// The demo is deliberately a separate entry point. Never infer a public origin
// from request headers or accept privileged setup options over HTTP.
export function createConsole({
  origin,
  oauth,
  services = [],
  federated = false,
  demo,
  open = connect,
  integrations,
  lensFile = process.env.DROIDSPACE_LENSES,
  clock = Date.now,
  recent,
  maxSessions = 128,
  relay = demo ? null : createRelay({ clock }),
  line = createLine({ busy: tooBusy }),
}) {
  const hosted = !demo
  if (
    hosted &&
    (!oauth ||
      typeof federated !== 'boolean' ||
      (federated ? typeof oauth.resolve !== 'function' : !services.length) ||
      new URL(origin).origin !== origin ||
      !origin.startsWith('https://'))
  )
    throw Error('Configure the HTTPS console origin, OAuth and trusted PDS origins')
  for (const service of services) {
    if (!publicOrigin(service)) throw Error('Expected HTTPS PDS origins')
  }
  if (demo && (origin || oauth)) throw Error('Demo must run on loopback only')
  const demoUsers =
    demo &&
    ['Alice', 'Bob', 'Carol'].map((name) => ({ name, did: demo[name.toLowerCase()].did }))
  async function verifyService(did, service, handle) {
    if (!publicOrigin(service)) throw Error('Invalid service')
    await oauth.verifyPublic?.(service)
    if (!handle && services.includes(service) && !federated && !oauth.verifyPublic) return
    const identity = await oauth.resolve(handle ?? did)
    if (identity.did !== did || identityService(identity, handle ?? did) !== service)
      throw Error('Account server changed')
  }
  const pair = hosted ? links(origin, clock, verifyService) : null
  const sessions = new Map()
  // An expired authorization cannot be resumed. Keep just the original
  // setup choices for a late return in the same browser, with a short grace period.
  const lateSetups = new Map()
  function failedLogin(res, choices) {
    redirect(res, '/?failed=1' + (choices ? '#' + new URLSearchParams(choices) : ''))
  }
  const name = hosted ? '__Host-droidspace' : 'droidspace-demo'
  // Opening the page costs no memory. An anonymous cookie carries its own expiry
  // and is authenticated by this process. Only a started sign-in takes a place.
  const guestKey = randomBytes(32)
  const sign = (purpose, value) =>
    createHmac('sha256', guestKey).update(purpose).update(value).digest('hex')
  function guest(id) {
    const [, body, until, mac] =
      /^(([0-9a-z]{1,10})\.[0-9a-f]{64})\.([0-9a-f]{64})$/.exec(id ?? '') ?? []
    if (!body || !timingSafeEqual(Buffer.from(mac), Buffer.from(sign('id:', body)))) return
    const s = { id, guest: true, csrf: sign('csrf:', id), until: parseInt(until, 36) }
    return s.until > clock() ? s : undefined
  }
  function welcome(res) {
    const body = Math.floor(clock() + 5 * minute).toString(36) + '.' + token()
    const id = body + '.' + sign('id:', body)
    setCookie(res, id)
    return guest(id)
  }
  // Unfinished sign-ins never take places from people already signed in.
  function reserve(anonymous) {
    let used = 0
    for (const s of sessions.values()) if (!!s.guest === anonymous) used++
    requireThat(used < maxSessions, 503, 'Too many active sessions. Try again later.')
  }
  function admit(s) {
    if (sessions.get(s.id) === s) return
    requireThat(!sessions.has(s.id), 409, 'Another sign-in is in progress. Try again.')
    reserve(true)
    sessions.set(s.id, s)
  }
  function setCookie(res, id, lifetime = '') {
    res.setHeader(
      'Set-Cookie',
      name +
        '=' +
        id +
        '; HttpOnly; Path=/; SameSite=Lax' +
        (hosted ? '; Secure' : '') +
        lifetime,
    )
  }
  function issue(res, s) {
    reserve(false)
    s.id = token()
    let lifetime = ''
    if (recent && s.principal) {
      s.expires ??= clock() + 30 * 24 * 60 * minute
      s.until = Math.min(s.until, s.expires)
      recent.persist(s.id, s.principal, s.expires, clock())
      lifetime = '; Max-Age=' + Math.ceil((s.expires - clock()) / 1000)
    }
    s.csrf = token()
    sessions.set(s.id, s)
    setCookie(res, s.id, lifetime)
    return s
  }
  const grantKey = (service, space, role) => JSON.stringify([service, space, role])
  // Its reads end at once, and free their places.
  function end(s) {
    sessions.delete(s.id)
    s.closed = true
    s.seen = undefined
    s.ended?.abort(expired())
  }
  // The sign-in for the page of the agreement. It is beside whatever else is open, so that
  // nothing but that page can use it.
  async function endAgreement(s) {
    const open = s.agreement
    s.agreement = null
    await open?.close()
  }
  // The same if nobody waits for it. An open sign-in ends by itself at its own server, too.
  const forgetAgreement = (s) => void endAgreement(s).catch(() => {})
  async function drop(s) {
    end(s)
    s.pending = null
    s.review = null
    const results = await Promise.allSettled([
      s.close?.(),
      endAgreement(s),
      ...Array.from(s.parked?.values() ?? [], (grant) => grant.close()),
    ])
    if (results.some((r) => r.status === 'rejected')) throw Error('Sign-out failed')
  }
  function sweep() {
    pair?.sweep()
    for (const [id, item] of lateSetups) if (item.until <= clock()) lateSetups.delete(id)
    for (const s of sessions.values()) {
      if (!s.busy)
        for (const [key, grant] of s.parked ?? []) {
          if (grant.until <= clock()) {
            s.parked.delete(key)
            void grant.close().catch(() => {})
          }
        }
      if (s.pending?.until <= clock()) {
        const { choices, until } = s.pending
        if (choices && until + 10 * minute > clock() && lateSetups.size < maxSessions)
          lateSetups.set(s.id, { choices, until: until + 10 * minute })
        s.pending = null
      }
      if (s.sourceReview?.until <= clock()) s.sourceReview = null
      if (s.agreement?.until <= clock() && !s.busy) forgetAgreement(s)
      if (s.until <= clock() && !s.busy) void drop(s).catch(() => {})
    }
  }
  const timer = setInterval(sweep, minute).unref()
  const syncTimer = integrations && setInterval(() => integrations.tick(), minute).unref()
  function attach(s, res, account, config, close) {
    recent?.revoke(s.id)
    sessions.delete(s.id)
    return issue(res, {
      principal: config.identifier,
      parked: s.parked,
      account,
      config,
      close,
      until: clock() + 30 * minute,
    })
  }
  // Without anything else open, the session has no principal, so nothing of it is kept.
  function openAgreement(s, res, open) {
    const until = clock() + 10 * minute
    if (s.principal) s.agreement = { ...open, until: Math.min(until, s.until) }
    else {
      sessions.delete(s.id)
      issue(res, { agreement: { ...open, until }, until })
    }
  }
  async function callback(s, url, res) {
    const pending = s.pending
    s.pending = null
    try {
      requireThat(pending && pending.until > clock())
      const auth = await pending.finish(url.searchParams)
      try {
        requireThat(!pending.did || pending.did === auth.identifier)
        requireThat(!s.principal || s.principal === auth.identifier)
        requireThat(!auth.agent || auth.agent.did === auth.identifier)
        if (pending.invited || pending.agreement)
          requireThat(auth.space === pending.space && auth.role === pending.role)
        await verifyService(auth.identifier, pending.service, pending.handle)
      } catch {
        await auth.close()
        throw Error('Unexpected account')
      }
      if (recent && auth.role === 'directory') {
        await auth.close()
        requireThat(auth.identifier && clock() < pending.until && !s.closed)
        sessions.delete(s.id)
        issue(res, { principal: auth.identifier, until: clock() + 30 * minute })
        return redirect(res, '/')
      }
      let account
      try {
        account = await open({ agent: auth.agent })
        requireThat(account.did === auth.identifier && clock() < pending.until)
        const { identifier, space, role, scope } = auth
        const close = async () => {
          try {
            await auth.close()
          } finally {
            await account.close()
          }
        }
        if (pending.agreement) {
          const { service } = pending
          openAgreement(s, res, { account, identifier, space, role, service, close })
          return redirect(res, agreementPage('', space))
        }
        const active = attach(s, res, account, { identifier, space, role, scope }, close)
        active.service = pending.service
        active.invited = !!pending.invited
        active.issuer = auth.issuer
        active.authorizeEndpoint = auth.authorizeEndpoint
        active.profile = 'bb-' + token().slice(0, 12)
      } catch (error) {
        await Promise.allSettled([account?.close(), auth.close()])
        throw error
      }
      redirect(res, '/')
    } catch {
      // Never echo provider callback data or carry over the account.
      failedLogin(res, pending?.choices)
    }
  }
  async function notification(path, data, res, signal) {
    if (path === '/notify/wait') {
      const { tokens, hold } = data
      requireThat(
        Array.isArray(tokens) &&
          tokens.length > 0 &&
          tokens.length <= 16 &&
          tokens.every(
            (row) =>
              Array.isArray(row) &&
              row.length === 2 &&
              typeof row[0] === 'string' &&
              Number.isSafeInteger(row[1]) &&
              row[1] >= 0,
          ) &&
          Number.isInteger(hold) &&
          hold >= 1 &&
          hold <= 25,
      )
      let result
      try {
        result = relay.wait(tokens, hold * 1000, signal)
      } catch (error) {
        throw new RequestError(error.status, error.message)
      }
      const answer = await result
      // A kept-alive connection would delay shutdown.
      if (!server.listening) res.setHeader('Connection', 'close')
      return json(res, answer)
    }
    const { space, token, challenge, update } = data
    requireThat(canonicalSpace(space))
    if (path === '/notify/token') return json(res, { token: relay.token(space) })
    requireThat(relay.matches(token, space))
    if (path === '/xrpc/com.atproto.space.confirmRegistration') {
      requireThat(typeof challenge === 'string' && challenge.length <= 512)
      return json(res, { challenge })
    }
    // What changed and who wrote it are not used. bb reads the Space itself.
    requireThat(update && typeof update === 'object')
    const active = relay.changed(token)
    // This only says that the registration already lapsed. Refusing it lets the
    // Space's server forget the registration if no bb is waiting any more.
    const lapsed =
      update.$type === 'com.atproto.space.notifySpaceUpdate#registrationExpired'
    requireThat(active || !lapsed)
    res.writeHead(200)
    res.end()
  }
  async function handle(req, res) {
    const expected = origin ?? 'http://127.0.0.1:' + server.address().port
    const host = new URL(expected).host
    requireThat(
      req.headers.host === host && req.url.startsWith('/') && !req.url.startsWith('//'),
      400,
    )
    const url = new URL(req.url, expected)
    requireThat(url.origin === expected)
    const path = url.pathname
    const kind = kindOf(path)
    // Below /pair/, an unknown address gets the same refusal as a request that expired.
    requireThat(kind || (pair && path.startsWith('/pair/')), 404, 'Unknown route.')
    // Node omits the body for HEAD. Only fixed public pages accept it, because
    // the state and callback routes change sessions.
    const read = req.method === 'GET' || req.method === 'HEAD'
    if (read && path === '/build.json') return json(res, built)
    if (read && kind === 'page') {
      const [file, mime] = files.get(path)
      if (path === '/pair/connect') {
        requireThat(hosted && !url.search, 404)
        res.setHeader('Cross-Origin-Opener-Policy', 'unsafe-none')
      }
      const page = await readFile(new URL('./ui/' + file, import.meta.url))
      res.setHeader('Content-Type', mime + '; charset=utf-8')
      res.setHeader('Vary', 'Accept-Encoding')
      if (!acceptsGzip(req.headers['accept-encoding'])) return res.end(page)
      const zipped = await zipFile(path, page)
      res.setHeader('Content-Encoding', 'gzip')
      return res.end(zipped)
    }
    if (read && hosted && kind === 'sign-in') {
      const metadata = oauth.metadata(url)
      requireThat(metadata, 404)
      return json(res, metadata)
    }
    if (relay && req.method === 'POST' && kind === 'notification') {
      requireThat(
        !req.headers.origin &&
          !req.headers.cookie &&
          !req.headers['sec-fetch-site'] &&
          !url.search,
        403,
      )
      // bb and the Space's server can both leave before they are answered.
      const left = new AbortController()
      res.on('close', () => left.abort())
      return notification(path, await input(req), res, left.signal)
    }
    if (pair && path.startsWith('/pair/')) {
      const back = kind === 'way back'
      if (read && back && path.startsWith('/pair/client/')) {
        const metadata = pair.metadata(url)
        requireThat(metadata, 404)
        return json(res, metadata)
      }
      if (back && req.method === 'GET' && path === '/pair/callback') {
        let ok = false
        try {
          ok = pair.callback(url.searchParams) && !url.searchParams.has('error')
        } catch {}
        return redirect(res, ok ? '/pair/done' : '/pair/failed')
      }
      if (read && back && ['/pair/done', '/pair/failed'].includes(path)) {
        const done = path === '/pair/done'
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        return res.end(`<!doctype html><html lang="en"><meta charset="utf-8">
          <meta name="viewport" content="width=device-width,initial-scale=1">
          <title>Droidspace · bb</title><link rel="stylesheet" href="/style.css">
          <main class="project pairing"><section class="card"><div class="eyebrow">Droidspace · bb</div>
          <h1>${done ? 'Return to bb' : 'Start again in bb'}</h1>
          <p>${done ? 'Open the Droidspace panel to check your sign-in and review the readers before connecting.' : 'This request expired or could not be verified. Open Droidspace and choose a Space again.'}</p>
          <p>You can close this tab. Your sharing settings haven’t changed.</p></section></main></html>`)
      }
      requireThat(
        req.method === 'POST' &&
          !req.headers.origin &&
          !req.headers.cookie &&
          !req.headers['sec-fetch-site'] &&
          !url.search,
        403,
      )
      const data = await input(req)
      try {
        requireThat(kind === 'pairing')
        if (path === '/pair/start') {
          exact(data, 'handle')
          const handle = normalizeAndEnsureValidHandle(data.handle.replace(/^@/, ''))
          requireThat(publicOrigin('https://' + handle))
          const identity = await oauth.resolve(handle)
          const service = identityService(identity, handle)
          requireThat(federated || services.includes(service))
          await verifyService(identity.did, service, handle)
          const { issuer } = await oauth.discover(service)
          requireThat(publicOrigin(issuer))
          return json(res, {
            identifier: identity.did,
            service,
            issuer,
            secret: pair.start(issuer),
          })
        }
        if (path === '/pair/collect') {
          exact(data, 'proof')
          return json(res, await pair.collect(data.proof))
        }
        if (path === '/pair/claim') {
          exact(data, 'code')
          return json(res, await pair.claim(data.code))
        }
        if (path === '/pair/register' && 'requestUri' in data) {
          exact(data, 'secret', 'state', 'requestUri')
          const { requestUri, ...credentials } = data
          return json(res, pair.register(credentials, requestUri))
        }
        exact(data, 'secret', 'state')
        if (path === '/pair/register') return json(res, pair.register(data))
        if (path === '/pair/poll') return json(res, pair.poll(data))
      } catch {}
      throw new RequestError(400, 'Invalid or expired setup request.')
    }
    const cb = hosted && kind === 'callback' && req.method === 'GET'
    const state = kind === 'state' && req.method === 'GET'
    requireThat(
      cb || state || (req.method === 'POST' && kind === 'operation'),
      404,
      'Unknown route.',
    )
    if (!cb)
      requireThat(
        !req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin',
        403,
      )
    sweep()
    const id = req.headers.cookie
      ?.split(/; */)
      .find((c) => c.startsWith(name + '='))
      ?.slice(name.length + 1)
    let s = sessions.get(id) ?? guest(id)
    if (cb && !s?.pending) {
      const late = lateSetups.get(id)
      lateSetups.delete(id)
      return failedLogin(res, late?.choices)
    }
    if (!s && state) {
      const saved = recent && /^[a-f0-9]{64}$/.test(id) && recent.restore(id, clock())
      s = saved ? issue(res, { ...saved, until: clock() + 30 * minute }) : welcome(res)
      if (saved) recent.revoke(id)
    }
    requireThat(s && s.until > clock(), 401, 'Session expired. Refresh the page.')
    const principal = s.principal
    requireThat(!s.busy, 409, 'Another operation is in progress. Refresh and try again.')
    const browsing = ['/api/history', '/api/quote', '/api/access'].includes(path)
    // The page repeats this read by itself, so it must not make any other request
    // fail, least of all the access check of an open history.
    const listing = path === '/api/sources'
    // A slow read must never prevent sign-out. Discard results if the
    // session is retired while the PDS requests are outstanding.
    let ended
    if (browsing) {
      // Whoever reloads the page has just left a read, which ends in a moment.
      if (s.reading && path === '/api/history')
        await Promise.race([s.reading, pause(1000, null, { ref: false })])
      requireThat(!s.reading, 409, 'History is already loading.')
      s.reading = new Promise((resolve) => (ended = resolve))
    } else if (listing) {
      requireThat((s.lists ?? 0) < 3, 409, 'The sources are already loading.')
      s.lists = (s.lists ?? 0) + 1
    } else s.busy = true
    // A large read waits for its turn, unless its reader leaves.
    const inLine = (check, work, person = principal) => {
      const gone = new AbortController()
      const left = () => gone.abort(new RequestError(499, 'The page was closed.'))
      if (res.closed) left()
      res.once('close', left)
      s.ended ??= new AbortController()
      const signal = AbortSignal.any([gone.signal, s.ended.signal])
      return line.run({ person, signal, check }, work)
    }
    // Without an answer, a page shows the ID. Never more than twelve at once.
    async function handlesOf(dids, look = () => {}) {
      const handles = {}
      const ask = async (did) => {
        try {
          const identity = await oauth.resolve(did)
          look(did, identity)
          if (identity.did === did && identity.handle !== 'handle.invalid')
            handles[did] = '@' + identity.handle
        } catch {}
      }
      await Promise.all([...dids].slice(0, 12).map(ask))
      return handles
    }
    try {
      if (cb) return await callback(s, url, res)
      const { config, account } = s
      let outcome = {}
      const act = (...args) => command(args, account, config)
      // The owner sees who can no longer share, and chooses what becomes of their records.
      const owning = (...args) => command(args, account, config, { keeping: true })
      if (state) {
        const { scope, ...shown } = config ?? {}
        const info = {
          csrf: s.csrf,
          mode: hosted ? 'hosted' : 'demo',
          account: config ? shown : null,
          directory: Boolean(recent),
          federated,
          members: null,
          demoUsers,
          services: hosted ? services : undefined,
        }
        if (s.agreement) {
          const { space, role, identifier, until } = s.agreement
          info.agreement = { space, role, identifier, expiresInMs: until - clock() }
        }
        if (recent && !account) {
          info.identity = principal ?? null
          let current
          if (principal && federated) {
            try {
              const service = identityService(await oauth.resolve(principal), principal)
              await oauth.verifyPublic?.(service)
              current = service
            } catch {}
          }
          info.spaces = principal
            ? recent
                .list(principal)
                .filter((row) =>
                  federated
                    ? current && row.service === current
                    : services.includes(row.service),
                )
            : []
        }
        if (account) {
          s.missing = false
          s.audienceReview = null
          if (s.invited) info.invitation = 'unavailable'
          try {
            if (hosted) await verifyService(principal, s.service)
            const { members, former, formerIncomplete } = await owning('members')
            info.members = members
            if (former) Object.assign(info, { former, formerIncomplete })
            if (s.invited) {
              const stamp = guestAudience(config, info.members)
              if (!stamp || stamp !== s.accepted) {
                s.accepted = null
                if (stamp) {
                  info.invitation = 'review'
                  info.approval = token()
                  s.audienceReview = {
                    stamp,
                    approval: info.approval,
                    until: clock() + 2 * minute,
                  }
                } else info.invitation = 'mismatch'
              } else delete info.invitation
            }
            if (hosted && !info.invitation) {
              info.handoff = handoff(config, info.members, s.service, s.profile)
              info.setupLink = pair.issue(s, info.handoff)
              if (recent && info.handoff) recent.remember(principal, config, s.service)
            }
          } catch (err) {
            s.accepted = null
            s.seen = undefined
            info.missing = s.missing =
              config.role === 'owner' &&
              config.identifier === config.space.split('/')[1] &&
              err?.error === 'SpaceNotFound'
            s.reauthorize = !info.missing
            info.problem =
              noRefresh(err)?.message ??
              'Cannot verify access. Check the project, your membership and PDS availability.'
          }
        }
        const self = principal ?? s.agreement?.identifier
        if (hosted && self && oauth.resolve) {
          const people = new Set([
            self,
            ...(info.members ?? []).map((m) => m.did),
            ...(info.former ?? []).map((m) => m.did),
            ...(info.spaces ?? []).map((row) => row.space.split('/')[1]),
          ])
          info.handles = await handlesOf(people, (did, identity) => {
            if (did !== principal || account || !recent || !identity.didDoc) return
            const endpoint = identityService(identity, did)
            if (federated || services.includes(endpoint)) info.pairService = endpoint
          })
        }
        requireThat(s.until > clock(), 401, 'Session expired. Refresh the page.')
        return json(res, { ...info, expiresInMs: s.until - clock() })
      }
      requireThat(
        req.headers.origin === expected && req.headers['x-csrf-token'] === s.csrf,
        403,
        'Refresh the page and try again.',
      )
      const data = await input(req)
      requireThat(s.until > clock(), 401, 'Session expired. Refresh the page.')
      if (path === '/api/accept') {
        exact(data, 'approval')
        const review = s.audienceReview
        s.audienceReview = null
        requireThat(
          s.invited && review?.approval === data.approval && review.until > clock(),
          409,
          'Refresh to review access again.',
        )
        await verifyService(principal, s.service)
        const members = (await act('members')).members
        requireThat(
          guestAudience(config, members) === review.stamp &&
            review.until > clock() &&
            s.until > clock() &&
            !s.closed,
          409,
          'The audience changed. Refresh to review access again.',
        )
        s.accepted = review.stamp
        return json(res, {})
      }
      if (path === '/api/invitation') {
        exact(data, 'space', 'role')
        requireThat(hosted && ['reader', 'writer'].includes(data.role))
        loginTarget(data.space, data.role)
        const owner = data.space.split('/')[1]
        const identity = await oauth.resolve(owner)
        requireThat(
          identity.did === owner && identity.handle && identity.handle !== 'handle.invalid',
        )
        return json(res, { handle: '@' + identity.handle })
      }
      // A bookmark selects the requested scope only. No project data or
      // dashboard token is returned. bb checks the grant and live roster.
      if (path === '/api/select' || path === '/api/join') {
        exact(data, 'space', 'role', 'service', 'host', 'challenge', 'identifier')
        requireThat(
          pair &&
            recent &&
            !account &&
            principal &&
            principal === data.identifier &&
            !url.search,
          403,
        )
        const { space, role, service, challenge, host } = data
        requireThat((federated || services.includes(service)) && publicOrigin(service), 403)
        if (path === '/api/join') {
          // Invitations are untrusted scope suggestions, never a membership grant.
          requireThat(
            ['reader', 'writer'].includes(role) && space.split('/')[1] !== principal,
            403,
          )
        } else
          requireThat(
            recent
              .list(principal)
              .some(
                (row) =>
                  row.space === space && row.role === role && row.service === service,
              ),
            403,
          )
        const access = role === 'owner' ? 'writer' : role
        loginTarget(space, access)
        await verifyService(principal, service)
        const endpoints = await oauth.discover(service)
        requireThat(!s.closed && s.until > clock(), 401)
        const link = pair.issue(
          s,
          {
            access,
            invited: path === '/api/join',
            connection: {
              space,
              identifier: principal,
              profile: 'bb-' + token().slice(0, 12),
            },
          },
          service,
          endpoints,
        )
        pair.transfer(s, new URL(link).hash.slice(4), challenge, host)
        return json(res, {})
      }
      if (path === '/api/continue') {
        exact(data, 'challenge')
        requireThat(
          pair && principal && (!account || principal === account.did) && !url.search,
          403,
        )
        return json(res, pair.continueLogin(s, data.challenge))
      }
      if (path === '/api/transfer') {
        exact(data, 'code', 'challenge', 'host')
        requireThat(account && pair && principal === account.did && !url.search, 403)
        try {
          pair.transfer(s, data.code, data.challenge, data.host)
        } catch {
          throw new RequestError(409, 'Setup expired. Restart in bb.')
        }
        return json(res, {})
      }
      if (browsing) {
        if (path === '/api/quote') {
          exact(data, 'citation')
          requireThat(/^dsc1_[0-9a-f]{64}$/.test(data.citation), 400)
        } else exact(data)
        requireThat(!url.search)
        requireThat(
          account && config && principal === account.did && config.identifier === principal,
          403,
          'Open a project first.',
        )
        const checkSession = () =>
          requireThat(
            sessions.get(id) === s &&
              !s.closed &&
              s.until > clock() &&
              account.did === principal,
            401,
            'Session expired. Refresh the page.',
          )
        checkSession()
        const { space } = config
        let seen
        const answer = async (place) => {
          let result, send, last
          seen = undefined
          try {
            if (hosted) await verifyService(principal, s.service)
            const opened = account.open(space)
            // For a person who sees what is missing. Without this, a limit on their own
            // records would hide everyone else's too.
            const partial = { partial: true }
            const project = {
              members: opened.members,
              snapshotWithMembers: async () =>
                (last = await opened.snapshotWithMembers(partial)),
              snapshotWithCollections: async (schemas, discover) =>
                (last = await opened.snapshotWithCollections(schemas, discover, partial)),
            }
            // The next check of an open page only asks whether the owner's commit is still
            // the one of the last check. Every other read looks at everything itself.
            const before = path === '/api/access' ? s.seen : undefined
            const keep = (now) => (seen = now)
            const members = (await project.members({ last: before, keep })).map(
              ({ did, read, write }) => ({ did, read, write }),
            )
            requireThat(members.some((m) => m.did === principal && m.read === true))
            const audience = s.invited && guestAudience(config, members)
            if (s.invited && (!s.accepted || s.accepted !== audience)) {
              s.accepted = null
              // Without an audience, this is not the account that was invited.
              requireThat(audience, 403, 'Cannot verify project access.')
              throw new RequestError(
                409,
                'Refresh the page and review the audience before opening history.',
              )
            }
            checkSession()
            // The members stay the same if the owner hides what a former writer shared, but
            // an open page must close then too. Every other read has its own notes.
            const noted = (look) => look?.notes && { notes: look.notes }
            result = { reader: principal, space, members, ...noted(seen) }
            if (path === '/api/quote' || path === '/api/history') {
              // The records, what is made of them and the audience must be of the same read.
              // The access check above may have seen an earlier revision. No client
              // parameter can choose a Space, lens file or source URL.
              const roster = (list) =>
                JSON.stringify(list.map((m) => [m.did, m.read, m.write]).sort())
              let allRead = false
              const checkRead = (verified) => {
                // Whoever has left must not change what this session has accepted since.
                place.check()
                checkSession()
                // Whoever can write messages has read them all, so their size is no news.
                allRead = verified.every((m) => !m.write || m.read)
                const reviewed =
                  !s.invited ||
                  (s.accepted && s.accepted === guestAudience(config, verified))
                if (!reviewed) s.accepted = null
                requireThat(
                  reviewed,
                  403,
                  'Review the current audience before opening history.',
                )
                requireThat(
                  roster(verified) === roster(members),
                  403,
                  'Audience changed. Refresh the project before opening it.',
                )
                requireThat(verified.some((m) => m.did === principal && m.read))
              }
              // It took a while, so ask the Space's server once more, right before the answer.
              const checkAgain = async () => {
                if (!place.large) return
                await last.recheck()
                checkRead(last.members)
              }
              if (path === '/api/quote') {
                const lenses = lensFile ? await loadLenses(lensFile) : []
                // The tab resolves every other citation from its own snapshot. Say
                // only what that can't: the owner's choice holds this passage back.
                const checked = {
                  async snapshotWithCollections(...args) {
                    const read = await project.snapshotWithCollections(...args)
                    checkRead(read.members)
                    return read
                  },
                }
                const { hit, view } = await quoteMemory(
                  checked,
                  space,
                  lenses,
                  data.citation,
                )
                const { heldBack, resource } = hit ?? {}
                result.found = heldBack ? { id: resource.id, heldBack } : null
                if (view) {
                  const { incomplete, keptWriters } = view
                  Object.assign(result, forPeople({ incomplete, keptWriters }))
                }
                delete result.notes
                Object.assign(result, noted(last))
                checkSession()
                await checkAgain()
                return (res) => json(res, result)
              }
              let read,
                shared = null
              try {
                const lenses = lensFile ? await loadLenses(lensFile) : []
                read = await memoryAndState(project, space, lenses, checkRead)
                if (due()) await turn()
                shared = sharedRecords(read.view)
              } catch (error) {
                // Messages stay readable if the apps' records are too large or
                // cannot be mapped. The page then says that a search lacks them.
                place.check()
                checkSession()
                // The same read again would only meet the same limit.
                if (error instanceof RequestError || noRefresh(error)) throw error
                const { result, members } = await project.snapshotWithMembers()
                const messages = { result, members, additional: [], invalid: 0 }
                const only = { snapshotWithCollections: async () => messages }
                read = await memoryAndState(only, space, [], checkRead)
              }
              const { view, citedInTurns, state } = read
              const authors = authorsIn(members, state)
              requireThat(view.resources.every((r) => authors.has(r.ref.repo)))
              const { resources, catalog, apps, ...memory } = view
              if (due()) await turn()
              const pairs = (await citedInTurns()).map((c) => ({
                message: c.message,
                resource: c.resource.id,
              }))
              if (due()) await turn()
              const left = cannotShare(state).filter((did) =>
                resources.some((r) => r.ref.repo === did),
              )
              // Only the owner's list of members has these names, so they come with the records.
              const handles =
                left.length && hosted && oauth.resolve ? await handlesOf(left) : undefined
              place.check()
              checkSession()
              delete result.notes
              Object.assign(
                result,
                noted(last),
                await browserHistory(state, space, members, resources),
                {
                  shared,
                  handles,
                  lens: builtinLens('droidspace'),
                  memory: {
                    ...forPeople(memory),
                    ...(left.length && { cannotShare: left }),
                  },
                },
              )
              const more = {
                resources: resources.filter((r) => r.source !== 'droidspace'),
                cited: pairs,
                catalog,
                apps,
              }
              const zip = allRead && acceptsGzip(req.headers['accept-encoding'])
              send = await inTwo(result, more, zip)
              await checkAgain()
            }
          } catch (error) {
            place?.check()
            checkSession()
            if (s.invited) s.accepted = null
            if (error instanceof RequestError && [403, 409].includes(error.status))
              throw error
            const review = ' After that, refresh the page and review the audience again.'
            const busy = noRefresh(error, s.invited ? review : '')
            if (busy) throw busy
            if (result)
              throw new RequestError(502, 'History unavailable. Refresh to check access.')
            throw new RequestError(
              403,
              'Cannot verify project access. Refresh to check access.',
            )
          }
          return send ?? ((res) => json(res, result))
        }
        // An open page checks its access again and again, and closes if that takes long.
        const send =
          path === '/api/access' ? await answer() : await inLine(checkSession, answer)
        checkSession()
        s.seen = seen
        return send(res)
      }
      if (path === '/api/switch') {
        exact(data)
        requireThat(recent && account && principal)
        recent.revoke(s.id)
        forgetAgreement(s)
        end(s)
        const parked = s.parked ?? new Map()
        if (s.reauthorize || parked.size >= 8) await s.close().catch(() => {})
        else
          parked.set(grantKey(s.service, s.config.space, s.config.role), {
            issuer: s.issuer,
            authorizeEndpoint: s.authorizeEndpoint,
            config: s.config,
            account: s.account,
            profile: s.profile,
            close: s.close,
            until: s.until,
          })
        issue(res, { principal, parked, expires: s.expires, until: clock() + 30 * minute })
        return json(res, {})
      }
      if (path === '/api/logout') {
        exact(data)
        lateSetups.delete(s.id)
        recent?.revoke(s.id)
        res.setHeader(
          'Set-Cookie',
          name +
            '=; Max-Age=0; HttpOnly; Path=/; SameSite=Lax' +
            (hosted ? '; Secure' : ''),
        )
        try {
          await drop(s)
        } catch {
          throw new RequestError(
            502,
            'Local session closed. Check authorization at your PDS.',
          )
        }
        return json(res, {})
      }
      if (path === '/api/login') {
        lateSetups.delete(s.id)
        const invited = data.intent === 'invitation'
        exact(data, 'role', 'target', 'service', ...(invited ? ['intent'] : []))
        const { role, target } = data
        const agreement = isAgreementRole(role)
        requireThat(!account || agreement, 409, 'Sign out before switching accounts.')
        if (invited) requireThat(hosted && ['writer', 'reader'].includes(role))
        let service = data.service
        let did = principal,
          handle
        try {
          if (agreement) profileTarget(target, role)
          else if (!(recent && !principal && role === 'directory' && target === 'self'))
            loginTarget(target, role)
        } catch {
          throw new RequestError(400, 'Check the project key, Space URI and role.')
        }
        if (demo) {
          const user = demoUsers.find((u) => u.did === service)
          requireThat(user)
          const space = role === 'owner' ? targetSpace({ target, role }, user.did) : target
          if (agreement) {
            const { did: identifier } = user
            requireThat(
              !principal || principal === identifier,
              400,
              'Sign out before switching accounts.',
            )
            const account = demo[user.name.toLowerCase()]
            await endAgreement(s)
            openAgreement(s, res, {
              account,
              identifier,
              space,
              role,
              close: async () => {},
            })
            return json(res, { url: '/' })
          }
          attach(s, res, demo[user.name.toLowerCase()], {
            identifier: user.did,
            space,
            role,
            scope: profileTarget(target, role).scope,
          })
          return json(res, { url: '/' })
        }
        if (s.guest) admit(s)
        s.pending = null
        await endAgreement(s).catch(() => {})
        const space =
          principal && role === 'owner' ? targetSpace({ target, role }, principal) : target
        // A bookmark is a selector only. Re-establish its binding to this
        // browser's principal before trying even an existing parked grant.
        const saved =
          federated &&
          principal &&
          publicOrigin(service) &&
          recent
            ?.list(principal)
            .some(
              (row) => row.service === service && row.role === role && row.space === space,
            )
        if (saved || (principal && services.includes(service))) {
          try {
            await verifyService(principal, service)
          } catch {
            throw new RequestError(
              400,
              'Account server changed or unavailable. Sign in again with your handle.',
            )
          }
        } else if (!services.includes(service)) {
          try {
            handle = normalizeAndEnsureValidHandle(service.replace(/^@/, ''))
            if (!publicOrigin('https://' + handle)) throw Error()
            const identity = await oauth.resolve(handle)
            service = identityService(identity, handle)
            did = identity.did
          } catch {
            throw new RequestError(
              400,
              'Cannot verify the handle or its public HTTPS PDS. Enter a handle such as @you.example.org.',
            )
          }
          requireThat(
            federated || services.includes(service),
            400,
            'This console restricts sign-in to configured servers. Ask the operator to support your PDS.',
          )
          requireThat(
            !principal || did === principal,
            400,
            'Sign out before switching accounts.',
          )
        }
        if (principal && s.parked) {
          const key = grantKey(service, space, role)
          const grant = s.parked.get(key)
          if (grant && grant.until > clock() && grant.config.identifier === principal) {
            s.parked.delete(key)
            try {
              const { members } = await command(['members'], grant.account, grant.config)
              requireThat(members.some((m) => m.did === principal && m.read))
              const active = attach(s, res, grant.account, grant.config, grant.close)
              Object.assign(active, {
                invited,
                service,
                issuer: grant.issuer,
                authorizeEndpoint: grant.authorizeEndpoint,
                profile: grant.profile,
                until: grant.until,
              })
              return json(res, { url: '/' })
            } catch {
              await grant.close().catch(() => {})
            }
          }
        }
        let login
        try {
          login = await oauth.begin({ service, target, role, did })
        } catch {
          throw new RequestError(
            400,
            'Cannot start sign-in. Check PDS availability and support for AT Protocol OAuth and Spaces.',
          )
        }
        const { url: location, finish } = login
        const until = clock() + 3 * minute
        if (!principal) s.until = until
        s.pending = {
          finish,
          service,
          did,
          handle,
          invited,
          agreement,
          space: target,
          role,
          choices: invited
            ? { space: target, role }
            : agreement
              ? { [role === 'agreement' ? 'agreement' : 'take-back']: target }
              : role === 'owner' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(target)
                ? { create: target }
                : null,
          until: Math.min(until, s.until),
        }
        return json(res, { url: String(location), service })
      }
      if (path === '/api/agreement') {
        const { action, space } = data
        exact(data, 'action', 'space', ...(action === 'confirm' ? ['approval'] : []))
        requireThat(['read', 'confirm', 'leave'].includes(action) && !url.search)
        const open = s.agreement
        const check = () =>
          requireThat(
            open && s.agreement === open && !s.closed && open.until > clock(),
            410,
            'This sign-in has ended, and nothing was changed. Sign in again.',
          )
        check()
        const { account, identifier, role } = open
        requireThat(open.space === space && account.did === identifier, 403)
        const { review } = open
        open.review = null
        // One sign-in is for one action. If the server doesn't confirm that it is over, the
        // page says so. Without another open project, the session ends with it.
        const signedOut = async () => {
          if (!principal) end(s)
          return endAgreement(s).then(
            () => ({ signedOut: true }),
            () => ({ signedOut: false }),
          )
        }
        if (action === 'leave') return json(res, await signedOut())
        if (hosted) await verifyService(identifier, open.service)
        check()
        const project = account.open(space)
        const who = { did: identifier, space, role }
        if (action === 'read') {
          const work = () => standing(project, who)
          const found = await inLine(check, work, identifier).catch((error) => {
            if (error instanceof HiddenReturns) throw new RequestError(409, cannotTell)
            throw noRefresh(error) ?? error
          })
          check()
          const { approval } = found
          if (!approval) return json(res, { ...found, ...(await signedOut()) })
          open.review = approval
          return json(res, found)
        }
        requireThat(
          review && review === data.approval,
          409,
          'Nothing was changed. Read this again before you decide.',
        )
        const done = await change(project, who, review)
        requireThat(
          done,
          409,
          'Something changed in the meantime, so nothing was done. Read this again before you decide.',
        )
        requireThat(
          !done.unsure,
          409,
          'Your account’s server didn’t confirm this. The page shows what it says now.',
        )
        await demo?.processAll()
        return json(res, { ...done, ...(await signedOut()) })
      }
      requireThat(config?.role === 'owner', 403, 'Sign in as the project owner.')
      if (listing || path === '/api/integrations') {
        const { space } = config
        const guard = () =>
          requireThat(
            sessions.get(id) === s && !s.closed && s.until > clock(),
            401,
            'Sign in again.',
          )
        guard()
        requireThat(
          !url.search &&
            data.space === space &&
            principal === space.split('/')[1] &&
            account?.did === principal &&
            config.identifier === principal &&
            !s.invited,
          403,
        )
        if (hosted) await verifyService(principal, s.service)
        const members = (await act('members')).members
        requireThat(
          members.some((m) => m.did === principal && m.read && m.write),
          403,
        )
        guard()
        const { action } = data
        requireThat(listing === (action === 'list'))
        let result
        if (action === 'list') {
          exact(data, 'action', 'space')
          result = integrations ? await integrations.list(space) : { sources: [] }
          if (SpaceRef.parse(space).spaceType === namespace)
            await inLine(guard, async () => {
              result.apps = await appCommand(account, config, ['list']).catch((error) => {
                throw noRefresh(error) ?? error
              })
              if (result.apps.installations.some((app) => !app.report)) {
                // The list is complete without the count.
                const view = await Promise.resolve(lensFile ? loadLenses(lensFile) : [])
                  .then((lenses) => memory(account.open(space), space, lenses))
                  .catch(() => null)
                guard()
                if (view)
                  result.apps.installations = countShared(view, result.apps.installations)
              }
              result.canManage = integrations?.canManage?.(space) === true
            })
        } else {
          requireThat(integrations, 409, 'No sources configured.')
          if (action === 'preview' || action === 'install' || action === 'stopApp') {
            s.sourceReview = null
            let args
            if (action === 'install') {
              exact(data, 'action', 'space', 'publisher', 'key', 'choice')
              args = ['install', data.publisher, data.key, data.choice]
            } else if (action === 'stopApp') {
              exact(data, 'action', 'space', 'collection')
              args = ['disconnect', data.collection]
            } else exact(data, 'action', 'space', 'kind', 'item', 'mode', 'message')
            const { approval, ...review } = args
              ? await integrations.manage(space, args, null, guard)
              : await integrations.change(space, data, null, guard)
            guard()
            const key = token()
            s.sourceReview = {
              key,
              space,
              approval,
              choice: data,
              args,
              until: clock() + 2 * minute,
            }
            result = { ...review, key }
          } else if (action === 'confirm') {
            exact(data, 'action', 'space', 'key')
            const saved = s.sourceReview
            s.sourceReview = null
            const valid = () => {
              guard()
              requireThat(
                saved &&
                  saved.space === space &&
                  saved.key === data.key &&
                  saved.until > clock(),
                409,
                'Review this source again.',
              )
            }
            valid()
            result = saved.args
              ? await integrations.manage(space, saved.args, saved.approval, valid)
              : await integrations.change(space, saved.choice, saved.approval, valid)
            await demo?.processAll()
          } else {
            exact(data, 'action', 'space', 'connection')
            requireThat(action === 'sync' || action === 'disconnect')
            result = await integrations.control(space, action, data.connection)
          }
        }
        guard()
        return json(res, result)
      }
      if (path === '/api/create') {
        exact(data, 'space')
        requireThat(
          data.space === config.space,
          409,
          'Project changed. Refresh before creating.',
        )
        requireThat(s.missing, 409, 'Refresh to verify this Space before creating it.')
        s.missing = false
        if (hosted) await verifyService(principal, s.service)
        let absent = false
        try {
          await act('members')
        } catch (error) {
          absent = error?.error === 'SpaceNotFound'
        }
        requireThat(
          absent && !s.closed && s.until > clock(),
          409,
          'Could not confirm that this Space is missing. Refresh before creating it.',
        )
        await act('create')
      } else if (path === '/api/preview') {
        s.review = null
        exact(data, 'member', 'access')
        requireThat(['writer', 'reader', 'none', 'hide'].includes(data.access))
        let did
        try {
          did = await account.resolve(data.member)
        } catch {
          throw new RequestError(400, 'Cannot resolve that account. Check the handle.')
        }
        requireThat(did !== account.did, 400, 'The owner always has access.')
        const { access } = data
        requireThat(
          access !== 'hide' || mayKeep(config),
          409,
          "Nothing was hidden, because your sign-in can't change what stays readable. Sign out, sign in again, and then hide it.",
        )
        const args =
          access === 'none'
            ? ['remove', did]
            : access === 'hide'
              ? ['hide', did]
              : ['grant', did, access]
        const options = { whole: true, keeping: true, choosing: true }
        const preview = await command(args, account, config, options).catch((error) => {
          throw forPage(error, did) ?? error
        })
        // Somebody else has hidden it since the page was opened.
        requireThat(preview.preview, 409, preview.about)
        const approvals = [preview.approval, preview.approvalToHide].filter(Boolean)
        s.review = { approvals, args, until: clock() + 10 * minute }
        let handle
        if (hosted && oauth.resolve) {
          try {
            const identity = await oauth.resolve(did)
            if (identity.did === did && identity.handle !== 'handle.invalid')
              handle = '@' + identity.handle
          } catch {}
          if (
            (!handle && !['none', 'hide'].includes(data.access)) ||
            (!data.member.startsWith('did:') &&
              handle !== '@' + data.member.replace(/^@/, '').toLowerCase())
          ) {
            s.review = null
            throw new RequestError(
              409,
              'Cannot verify the account handle. Try again later.',
            )
          }
        }
        s.review.handle = handle
        return json(res, { ...preview, handle })
      } else {
        exact(data, 'approval')
        const review = s.review
        s.review = null
        requireThat(
          review?.approvals.includes(data.approval),
          409,
          'Review the change again.',
        )
        requireThat(
          review.until > clock(),
          409,
          'Nothing was changed. This review was open for too long. Open it again.',
        )
        const [operation, did, role] = review.args
        try {
          if (review.handle) {
            const verified = await oauth.resolve(review.handle.slice(1))
            requireThat(
              verified.did === did &&
                '@' + verified.handle === review.handle &&
                review.until > clock(),
            )
          }
          const { about } = await owning(...review.args, '--approve', data.approval)
          outcome = { ...(about && { about }) }
          // Otherwise the command has looked itself.
          if (operation === 'grant' && !about) {
            await demo?.processAll()
            const member = (await act('members')).members.find((m) => m.did === did)
            requireThat(member?.read && member.write === (role === 'writer'))
          }
        } catch (error) {
          throw (
            forPage(error, did) ??
            new RequestError(
              409,
              'Could not confirm this change. Refresh the roster and review again.',
            )
          )
        }
      }
      await demo?.processAll()
      return json(res, outcome)
    } catch (error) {
      s.seen = undefined
      throw error
    } finally {
      if (browsing) {
        s.reading = null
        ended()
      } else if (listing) s.lists--
      else s.busy = false
      if (s.guest && !s.pending && sessions.get(s.id) === s) sessions.delete(s.id)
    }
  }
  const server = createServer(
    { requestTimeout: 15000, headersTimeout: 10000 },
    (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://public.api.bsky.app; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      )
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
      if (hosted) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
      handle(req, res).catch((caught) => {
        if (res.headersSent) return res.destroy()
        const error = caught instanceof SpaceStopped ? noRefresh(caught) : caught
        if (error instanceof IntegrationError)
          return json(res, { error: error.message }, 409)
        if (error instanceof RequestError) {
          const { message, busy, about, hide, status } = error
          const more = {
            ...(busy && { busy }),
            ...(about && { about }),
            ...(hide && { hide }),
          }
          return json(res, { error: message, ...more }, status)
        }
        json(
          res,
          {
            error:
              'Request unsuccessful. Check project access, sign-in and PDS availability.',
          },
          502,
        )
      })
    },
  )
  return {
    server,
    async shutdown() {
      clearInterval(timer)
      clearInterval(syncTimer)
      relay?.close()
      await new Promise((resolve) => server.close(resolve))
      await integrations?.close()
      await Promise.allSettled([...sessions.values()].map(drop))
    },
  }
}
