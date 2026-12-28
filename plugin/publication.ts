import { publicationOperation } from '../src/transport.mjs'
import { collectionsFor } from '../src/namespace.mjs'
import type { BbPluginApi } from '@get-bb/plugin-sdk'
import { createHash } from 'node:crypto'
import { checkedText } from './excerpt.ts'
import { filterKinds, type FilterKind } from './filter-policy.ts'
import { isSkipReason, lasting, type SkipReason } from './skip-reason.ts'

// Only call after excerpt and sharing approval, with the section's filter already
// applied. Never accept a Thread or reply.
export function sharedTitle(approvedPrompt: string): string {
  const fallback = 'Shared conversation'
  try {
    checkedText(approvedPrompt)
  } catch {
    return fallback
  }
  const line = approvedPrompt.trim().split(/[\r\n\u2028\u2029]/, 1)[0]
  // Allow relative paths, code marks and scoped packages. Mentions, markup,
  // links and identifiers still get the fallback.
  const plain = line.replace(/(?<![\w@/])@[a-z0-9][\w.-]*\/[\w.-]+/gi, '')
  if (/[\p{C}<>@\\{}=]|:\/\/|\b(?:did|https?|file):/iu.test(plain) || !/\p{L}/u.test(line))
    return fallback
  const title = line.replace(/\s+/gu, ' ')
  let result = ''
  for (const { segment } of new Intl.Segmenter().segment(title)) {
    if (result.length + segment.length > 80)
      return result.trimEnd() ? result.trimEnd() + '…' : fallback
    result += segment
  }
  return result
}

export type PublicationScope = {
  did: string
  space: string
  projectId: string
  sectionId: string
}
export type PublicationState = 'skipped' | 'unconfirmed' | 'published' | 'verified'
const stages = [
  'turn',
  'eligibility',
  'access',
  'binding',
  'append',
  'consent',
  'write',
  'receipt',
] as const
export type FailureStage = (typeof stages)[number]
// Only persist known categories. A PDS may echo submitted records in any field.
const codes = new Set([
  'InvalidRequest',
  'InvalidRecord',
  'InvalidToken',
  'ExpiredToken',
  'AuthenticationRequired',
  'AuthRequired',
  'InsufficientScope',
  'Forbidden',
  'SpaceNotFound',
  'RecordNotFound',
  'RecordAlreadyExists',
  'InvalidSwap',
  'RateLimitExceeded',
  'MethodNotImplemented',
  'InternalServerError',
  'UpstreamFailure',
  'InvalidResponse',
  'XrpcFetchError',
  'XrpcResponseValidationError',
  'TimeoutError',
  'AbortError',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'ProjectChanged',
  'Unknown',
])
type Failure = { operation?: 'confirm' | 'applyWrites'; code: string; status?: number }
function sanitize({ operation, code, status }: Failure): Failure {
  return {
    ...(operation === 'confirm' || operation === 'applyWrites' ? { operation } : {}),
    code: codes.has(code) ? code : 'Unknown',
    ...(typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= 100 &&
    status <= 599
      ? { status }
      : {}),
  }
}
function failure(error: unknown): Failure {
  const e = error as {
    status?: number
    response?: { status?: number }
    error?: string
    name?: string
    code?: string
    message?: string
    cause?: { code?: string }
  }
  const operation = publicationOperation(error)
  const code =
    operation === 'confirm' &&
    e?.message === 'Project changed during sync. Refresh and retry.'
      ? 'ProjectChanged'
      : [e?.cause?.code, e?.code, e?.name, e?.error].find((c) => c && codes.has(c))
  return sanitize({
    operation,
    code: code ?? 'Unknown',
    status: e?.status ?? e?.response?.status,
  })
}
export type PublicationReceipt = {
  // Why an exchange was skipped. Absent on receipts from earlier versions.
  reason?: SkipReason
  // How many earlier exchanges of the conversation this counts, all skipped for that reason.
  more?: number
  // Which categories the filter removed before sending. Never the text.
  removed?: FilterKind[]
  failure?: Failure
  failedAt?: FailureStage
  turnKey: string
  state: PublicationState
  updatedAt: number
}
type Stored = PublicationReceipt & { scope: string }
type KV = Pick<BbPluginApi['storage']['kv'], 'get' | 'set'>
const key = 'publication:receipts:v1'
export const receiptLimit = 100
const turnPattern = /^group_[a-f0-9]{32}:\d{16}$/
const sameThread = (row: { turnKey: string }, turn: string) =>
  row.turnKey.split(':')[0] === turn.split(':')[0]
function scopeKey({ did, space, projectId, sectionId }: PublicationScope) {
  const parts = [did, space, projectId, sectionId]
  if (!parts.every((s) => typeof s === 'string' && s.trim()))
    throw Error('Missing publication scope')
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}
function receipt(row: Stored): PublicationReceipt {
  const { turnKey, state, updatedAt } = row
  const kinds = Array.isArray(row.removed) ? row.removed : []
  const removed = filterKinds.filter((kind) => kinds.includes(kind))
  if (
    typeof turnKey !== 'string' ||
    !turnPattern.test(turnKey) ||
    !['skipped', 'unconfirmed', 'published', 'verified'].includes(state) ||
    !Number.isSafeInteger(updatedAt) ||
    updatedAt < 0
  )
    throw Error('Invalid publication receipt')
  return {
    turnKey,
    state,
    updatedAt,
    ...(state !== 'skipped' && removed.length ? { removed } : {}),
    ...(state === 'skipped' && isSkipReason(row.reason) ? { reason: row.reason } : {}),
    ...(state === 'skipped' && Number.isSafeInteger(row.more) && row.more! > 0
      ? { more: row.more }
      : {}),
    ...(row.failure ? { failure: sanitize(row.failure) } : {}),
    ...(row.failedAt && stages.includes(row.failedAt) ? { failedAt: row.failedAt } : {}),
  }
}

type Reference = { space: string; repo: string; collection: string; rkey: string }
export type PublicationSnapshot = {
  discovery?: { listed: boolean; readable: boolean; threadFound: boolean; pairs: boolean[] }
  space: string
  records: readonly (Omit<Reference, 'space'> & {
    value: {
      thread?: Reference
      replyTo?: Reference
      kind?: string
      speaker?: string
      text?: string
    }
  })[]
}
export type ApprovedPair = { prompt: string; reply: string }

// Requires the authorized, revision-checked snapshot returned by client.history().
function matches(
  b: PublicationScope,
  turn: string,
  pair: ApprovedPair,
  snapshot: PublicationSnapshot,
) {
  if (snapshot.space !== b.space) return false
  const [threads, messages] = collectionsFor(b.space)
  const thread = turn.split(':')[0]
  const is = (ref: Reference | undefined, collection: string, rkey: string) =>
    ref?.space === b.space &&
    ref.repo === b.did &&
    ref.collection === collection &&
    ref.rkey === rkey
  function one(collection: string, rkey: string) {
    const rows = snapshot.records.filter(
      (row) => row.repo === b.did && row.collection === collection && row.rkey === rkey,
    )
    return rows.length === 1 ? rows[0].value : undefined
  }
  const q = one(messages, turn + ':q')
  const r = one(messages, turn + ':r')
  return (
    !!one(threads, thread) &&
    q?.kind === 'exchange' &&
    r?.kind === 'exchange' &&
    q.speaker === 'user' &&
    r.speaker === 'assistant' &&
    q.text === pair.prompt &&
    r.text === pair.reply &&
    is(q.thread, threads, thread) &&
    is(r.thread, threads, thread) &&
    !q.replyTo &&
    is(r.replyTo, messages, turn + ':q')
  )
}

// One store per plugin instance. Serialize whole read/modify/write operations.
export function publicationReceipts(kv: KV) {
  let tail = Promise.resolve()
  function serialize<T>(fn: () => Promise<T>) {
    const result = tail.then(fn)
    tail = result.then(
      () => {},
      () => {},
    )
    return result
  }
  async function read(): Promise<Stored[]> {
    const rows = await kv.get<Stored[]>(key)
    if (rows == null) return []
    if (!Array.isArray(rows) || rows.length > receiptLimit)
      throw Error('Invalid receipt history')
    return rows.map((row) => {
      if (typeof row?.scope !== 'string' || !/^[a-f0-9]{64}$/.test(row.scope))
        throw Error('Invalid receipt scope')
      return { scope: row.scope, ...receipt(row) }
    })
  }
  function change(
    b: PublicationScope,
    turnKey: string,
    state: PublicationState,
    failedAt?: FailureStage,
    reason?: SkipReason,
    removed?: FilterKind[],
    refused = false,
  ) {
    const scope = scopeKey(b)
    const updatedAt = Date.now()
    const next = receipt({ scope, turnKey, state, failedAt, reason, removed, updatedAt })
    return serialize(async () => {
      const rows = await read()
      const index = rows.findIndex((row) => row.scope === scope && row.turnKey === turnKey)
      const prior = rows[index]?.state
      if (state === 'skipped' || state === 'unconfirmed') {
        if (prior && !(refused && prior === 'unconfirmed')) return false
        if (prior) rows.splice(index, 1)
        // Count these in one receipt, or they would push out what was published.
        const latest = rows.findIndex(
          (row) => row.scope === scope && sameThread(row, turnKey),
        )
        if (state === 'skipped' && lasting(reason) && rows[latest]?.reason === reason) {
          const [counted] = rows.splice(latest, 1)
          next.more = (counted.more ?? 0) + 1
        }
      } else {
        if (prior !== 'unconfirmed' && !(prior === 'published' && state === 'verified'))
          return false
        const [previous] = rows.splice(index, 1)
        if (previous.removed) next.removed = previous.removed
      }
      await kv.set(key, [{ scope, ...next }, ...rows].slice(0, receiptLimit))
      return true
    })
  }
  return {
    list(b: PublicationScope) {
      const scope = scopeKey(b)
      return serialize(async () =>
        (await read()).filter((row) => row.scope === scope).map(receipt),
      )
    },
    // Whether every receipt since then is still here. All sections share the limit,
    // and the oldest go first.
    whole: (since: number) =>
      serialize(async () => {
        const rows = await read()
        return rows.length < receiptLimit || rows.at(-1)!.updatedAt < since
      }),
    skip: (b: PublicationScope, turn: string, stage?: FailureStage, reason?: SkipReason) =>
      change(b, turn, 'skipped', stage, reason),
    // The write refused it before anything was sent, although it had begun.
    refused: (b: PublicationScope, turn: string, stage: FailureStage, reason: SkipReason) =>
      change(b, turn, 'skipped', stage, reason, undefined, true),
    // How many exchanges of the conversation were skipped for want of room, just before this.
    lost(b: PublicationScope, turn: string) {
      const scope = scopeKey(b)
      return serialize(async () => {
        const rows = (await read()).filter(
          (row) => row.scope === scope && sameThread(row, turn) && row.turnKey < turn,
        )
        let count = 0
        for (const { state, reason, more = 0 } of rows) {
          if (state !== 'skipped' || !lasting(reason)) break
          count += 1 + more
        }
        return count
      })
    },
    failed(b: PublicationScope, turn: string, stage: FailureStage, error: unknown) {
      const scope = scopeKey(b)
      return serialize(async () => {
        const rows = await read()
        const row = rows.find((r) => r.scope === scope && r.turnKey === turn)
        if (row?.state === 'unconfirmed') {
          row.failedAt = stage
          row.failure = failure(error)
          await kv.set(key, rows)
        }
      })
    },
    begin: (b: PublicationScope, turn: string, removed?: FilterKind[]) =>
      change(b, turn, 'unconfirmed', undefined, undefined, removed),
    published: (b: PublicationScope, turn: string) => change(b, turn, 'published'),
    async verify(
      b: PublicationScope,
      turn: string,
      pair: ApprovedPair,
      snapshot: PublicationSnapshot,
    ) {
      if (!matches(b, turn, pair, snapshot)) return false
      return change(b, turn, 'verified')
    },
  }
}

// Panel guidance only. No receipt grants permission to send.
export function publicationRecovery(
  state: PublicationState,
): 'check-history' | 'new-exchange' | 'none' {
  switch (state) {
    case 'published':
    case 'unconfirmed':
      return 'check-history'
    case 'skipped':
      return 'new-exchange'
    default:
      return 'none'
  }
}
