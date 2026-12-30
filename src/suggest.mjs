// Asks one search service for the addresses of records, and shows what the Space has there. A
// service only suggests: it can't change our own results, and none of its words is shown. A file
// of this computer names the service, and nothing in a Space can.
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { isValidDid, SpaceRef } from '@atproto/syntax'
import { findings } from './filter.mjs'
import { lacks } from './left-out.mjs'
import { dated, unsigned, writer } from './memory.mjs'
import { recordId } from './model.mjs'
import { around, fold, isOld, namesWriter, opening, searchFor } from './recall.mjs'
import { isCitation, isId } from './signpost.mjs'
import { UsageError } from './refusal.mjs'

export const findPath = '/xrpc/at.droidspace.search.find'
const maxFile = 8 * 1024
const maxAnswer = 64 * 1024
// As many as it is asked for, and as many as are shown. Some are ours already or out of date.
const wanted = 20
const shownAtMost = 5

const local = ({ protocol, hostname }) =>
  protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
function check(ok) {
  if (!ok) throw Error('Invalid search service')
}
/** What a file has to say about the service. */
export function serviceIn(json) {
  const { version, space, service, url, name, ...rest } = JSON.parse(json)
  check(version === 1 && !Object.keys(rest).length)
  check(typeof space === 'string' && SpaceRef.parse(space).toString() === space)
  check(typeof service === 'string' && isValidDid(service))
  const address = new URL(url)
  check(address.origin === url && (address.protocol === 'https:' || local(address)))
  check(typeof name === 'string' && name.trim() === name)
  check(/^[^\p{C}\p{Zl}\p{Zp}]{1,64}$/u.test(name))
  return { space, service, url, name }
}
async function load(path) {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  const file = await open(path, flags)
  try {
    const stat = await file.stat()
    check(stat.isFile() && stat.size <= maxFile)
    const buffer = Buffer.alloc(maxFile + 1)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    check(bytesRead === stat.size)
    return serviceIn(
      new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead)),
    )
  } finally {
    await file.close()
  }
}

const address = /(?:^|[^\p{L}\p{N}])(?:at:(?:\/\/|space\/)|https?:\/\/|did:[a-z]+:)\S/iu
const named = /dsc1_|(?<![\p{L}\p{N}])[0-9a-f]{64}(?![\p{L}\p{N}])/iu
/**
 * Why this question stays here. Undefined if it may be sent, and '' if there is no question:
 * somebody pasted what names a record.
 */
export function staysHere(query) {
  const text = query.trim()
  if (!/\s/.test(text) && (isId(text) || isCitation(text) || address.test(text))) return ''
  if (findings(text).some(({ kind }) => kind === 'secret'))
    return 'it has something in it that looks like a password or a key'
  if (named.test(text) || address.test(text))
    return 'it has a citation, an ID or an address in it'
}

// Not with fetch: it can forget the time limit while it reads an answer, as soon as Node collects
// its garbage. Then a slow service would hold up our own results. This follows no redirect.
async function answerOf({ url }, headers, question, signal) {
  const body = JSON.stringify(question)
  const response = await new Promise((resolve, reject) => {
    const send = url.startsWith('https:') ? https.request : http.request
    const request = send(url + findPath, {
      ...{ method: 'POST', signal, agent: false },
      headers: {
        ...headers,
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      },
    })
    request.on('response', resolve).on('error', reject)
    // Without a listener for it, Node ends a change of the protocol without an error.
    request.on('close', () => reject(Error('No answer')))
    request.end(body)
  })
  try {
    check(response.statusCode === 200)
    const chunks = []
    let size = 0
    for await (const chunk of response) {
      size += chunk.length
      check(size <= maxAnswer)
      chunks.push(chunk)
    }
    const { hits } = JSON.parse(Buffer.concat(chunks).toString())
    check(Array.isArray(hits))
    return hits.slice(0, wanted)
  } finally {
    response.destroy()
  }
}

const parts = ['repo', 'collection', 'rkey', 'cid']
const isHit = (hit) => parts.every((part) => typeof hit?.[part] === 'string')
// The records at these addresses, as the read has them. Anything else that a service says is
// dropped: another Space, another revision, a copy that a newer one replaced, or a record of
// which the owner's choice shows nothing.
function present(hits, { space, resources }) {
  const byId = new Map(resources.map((item) => [item.id, item]))
  const found = new Set()
  for (const hit of hits) {
    if (!isHit(hit)) continue
    const { repo, collection, rkey, cid } = hit
    const item = byId.get(recordId({ space, repo, collection, rkey }))
    if (item?.ref.cid === cid && !isOld(item) && item.passages.some(readable))
      found.add(item)
  }
  return [...found]
}
const readable = (passage) => !namesWriter(passage)
// The passage that shares the most words with the question. The service doesn't say which one
// it means.
function show(item, query) {
  const { phrase, terms, find } = searchFor(query)
  const rows = item.passages.filter(readable)
  const words = rows.map(({ text }) => find(fold(text)).length)
  const passage = rows[words.indexOf(Math.max(...words))]
  const shared = Math.max(...words) > 0
  const { id, kind, title, source, messageId, ref, heldBack } = item
  return {
    citation: passage.citation,
    ...(shared
      ? around(passage.text, [phrase, ...terms], 360)
      : opening(passage.text, 360)),
    ...writer(passage),
    ...dated(item),
    ...dated(passage),
    ...unsigned(item, passage),
    ...{ id, kind, source, field: passage.field },
    ...(!messageId && { title }),
    ...{ ref, ...(heldBack && { heldBack }) },
  }
}

const only = (by, about) => (found) => void (found.suggested = { by, about })
/**
 * `ask` for a search. It never fails, and gives back a function that adds the suggestions to
 * the answer, or undefined if there is nothing to say. Nothing is read from the file or sent
 * unless DROIDSPACE_SEARCH names one.
 */
export const suggesting = (path = process.env.DROIDSPACE_SEARCH, patience = 2000) =>
  path === undefined ? undefined : (question) => ask(path, question, patience)
async function ask(path, { space, query, present: prove }, patience) {
  let setting
  try {
    setting = await load(path)
  } catch {
    return (found) =>
      void (found.suggested = {
        about:
          "No search service was asked, because the file named in DROIDSPACE_SEARCH is missing or isn't valid. That doesn't change what the search here found.",
      })
  }
  const { name, service } = setting
  // It serves another Space, so it isn't this one's business.
  if (setting.space !== space) return
  const why = staysHere(query)
  if (why === '') return
  if (why) return only(name, `The question wasn't sent to ${name}, because ${why}.`)
  // For the proof and the answer together. Usually the read has the proof already.
  const signal = AbortSignal.timeout(patience)
  const late = new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason)),
  )
  late.catch(() => {})
  let headers
  try {
    headers = await Promise.race([prove(service), late])
  } catch (error) {
    const reason =
      error instanceof UsageError
        ? error.message
        : 'there was no proof to show it that you may read this Space.'
    return only(name, `${name} wasn't asked, because ${reason}`)
  }
  try {
    const question = { space, query, limit: wanted }
    const hits = await answerOf(setting, headers, question, signal)
    return (found, view, ours) => add(found, { hits, name, query, view, ours })
  } catch {
    return only(
      name,
      signal.aborted
        ? `${name} didn't answer within ${patience / 1000} seconds, so its suggestions are missing.`
        : `${name} gave no usable answer, so its suggestions are missing.`,
    )
  }
}
function add(found, { hits, name, query, view, ours }) {
  const items = present(hits, view)
  const known = new Set(items.map(({ id }) => id))
  for (const hit of [...found.matches, ...found.partials])
    if (known.has(hit.id)) hit.alsoFoundBy = name
  const others = items.filter(({ id }) => !ours.has(id)).slice(0, shownAtMost)
  // A read that lacks somebody's records can't tell. The service may have them rightly.
  const outdated =
    !lacks(view) && items.length * 2 < hits.length
      ? ` Most of what it answered isn't in the Space as it is now, so its copy may be out of date.`
      : ''
  const about = others.length
    ? `${name} suggests these, and the search here didn't find them. Their text comes from the Space, not from ${name}, and nobody checked whether they answer the question.`
    : `${name} suggests nothing else.`
  found.suggested = {
    ...{ by: name, about: about + outdated },
    ...(others.length && { items: others.map((item) => show(item, query)) }),
  }
}
