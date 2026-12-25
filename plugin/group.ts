import {
  publicationReceipts,
  sharedTitle,
  type PublicationSnapshot,
  type FailureStage,
} from './publication.ts'
import type { BbPluginApi } from '@get-bb/plugin-sdk'
import { createHash, randomUUID } from 'node:crypto'
import { collectionsFor } from '../src/namespace.mjs'
import { excerpt } from './excerpt.ts'
import {
  defaultPolicy,
  listKinds,
  readPolicy,
  type FilterPolicy,
} from './filter-policy.ts'
import { refusal } from '../src/refusal.mjs'
import { SkipError, skipNote, type SkipReason } from './skip-reason.ts'

type Thread = Awaited<ReturnType<BbPluginApi['sdk']['threads']['get']>>
export type Member = { did: string; read: boolean; write: boolean }
export type Destination = {
  connectionId?: string
  space: string
  did: string
  readers: string[]
  writers?: string[]
  writer: boolean
}
export const writersOf = (roster: Member[]) =>
  roster
    .filter((m) => m.write)
    .map((m) => m.did)
    .sort()
export function destination(space: string, did: string, roster: Member[]): Destination {
  const readers = roster
    .filter((m) => m.read)
    .map((m) => m.did)
    .sort()
  if (!readers.includes(did)) throw refusal(Error('Read access lost'))
  return {
    space,
    did,
    readers,
    writers: writersOf(roster),
    writer: roster.some((m) => m.did === did && m.write),
  }
}
type Binding = Destination & {
  projectId: string
  sectionId: string
  name: string
  anyProject?: boolean
  policy?: FilterPolicy
  started: number
}
export type Client = Destination & {
  history?: (probe?: {
    threadKey: string
    turnKeys: string[]
  }) => Promise<PublicationSnapshot>
  append: (
    draft: {
      threadKey: string
      turnKey: string
      title: string
      prompt: string
      reply: string
      promptCreatedAt?: number
      replyCreatedAt?: number
    },
    allowed: (roster: Member[]) => Promise<boolean>,
  ) => Promise<unknown>
}
const key = (id: string) => 'share:' + id
type Source = Pick<Binding, 'projectId' | 'sectionId' | 'space' | 'did'>
export const sharedKey = (b: Source, id: string) =>
  'group_' +
  createHash('sha256')
    .update(JSON.stringify([b.space, b.sectionId, b.did, b.projectId, id]))
    .digest('hex')
    .slice(0, 32)
const visible = (t: Thread) =>
  t.providerId !== 'droidspace-mirror' &&
  t.visibility === 'visible' &&
  t.archivedAt === null &&
  t.deletedAt === null
const same = (b: Destination, c: Destination) =>
  (!b.connectionId || b.connectionId === c.connectionId) &&
  b.did === c.did &&
  b.space === c.space &&
  b.writer &&
  c.writer &&
  JSON.stringify(b.readers) === JSON.stringify(c.readers)
// Report a category, never an error's own text. It may quote the exchange.
function skipReason(error: unknown, stage: FailureStage): SkipReason | undefined {
  if (error instanceof SkipError) return error.reason
  if (stage === 'turn') return 'incomplete'
  if (stage === 'access') return 'access'
}
export function groups(
  bb: BbPluginApi,
  connect: (fn: (client: Client) => Promise<void>, target: Destination) => Promise<void>,
  changed: () => void,
) {
  const { threads, threadSections } = bb.sdk
  const kv = bb.storage.kv
  const receipts = publicationReceipts(kv)
  const read = (projectId: string) => kv.get<Binding>(key(projectId))
  const notes = new Map<string, string>()
  let disposed = false
  let epoch = 0
  let resetting = false
  const generations = new Map<string, number>()
  const stopped = new Set<string>()
  function guard(projectId: string) {
    const generation = generations.get(projectId)
    const revision = epoch
    return () =>
      !disposed &&
      !resetting &&
      epoch === revision &&
      generations.get(projectId) === generation
  }
  let writes = Promise.resolve()
  const pending = new Map<
    string,
    {
      projectId: string
      updatedAt: number
      request: Promise<number | undefined>
      current: () => boolean
      run: Promise<{ binding: Binding; request: number; promptCreatedAt: number } | undefined>
    }
  >()
  bb.onDispose(() => {
    disposed = true
    pending.clear()
  })
  async function valid(b: Binding) {
    const sectionExists = (await threadSections.list()).some(
      (s) => s.id === b.sectionId && s.name === b.name,
    )
    const current = await read(b.projectId)
    return (
      !disposed &&
      !!current &&
      same(current, b) &&
      current.started === b.started &&
      current.anyProject === b.anyProject &&
      current.sectionId === b.sectionId &&
      sectionExists &&
      !stopped.has(b.projectId) &&
      !resetting &&
      !disposed
    )
  }
  // Only explicit placement crosses projects. An unsectioned child still
  // stops at its own project boundary, even if its parent shares elsewhere.
  async function nearest(thread: Thread) {
    const projectId = thread.projectId
    const seen = new Set<string>()
    while (visible(thread) && thread.projectId === projectId && !seen.has(thread.id)) {
      if (thread.sectionId) return thread.sectionId
      if (!thread.parentThreadId) return
      seen.add(thread.id)
      thread = await threads.get({ threadId: thread.parentThreadId })
    }
  }
  async function belongs(thread: Thread, b: Binding) {
    return (
      (thread.projectId === b.projectId || b.anyProject === true) &&
      (await nearest(thread)) === b.sectionId
    )
  }
  async function latestRequest(thread: Thread) {
    const [latest] = await threads.events.list({
      threadId: thread.id,
      types: ['client/turn/requested', 'turn/completed'],
      order: 'desc',
      limit: 1,
    })
    if (latest?.type !== 'client/turn/requested' || latest.createdAt > thread.updatedAt)
      return
    return latest
  }
  async function sectionBinding(thread: Thread) {
    const section = await nearest(thread)
    if (!section) return
    let binding = await read(thread.projectId)
    if (binding?.sectionId !== section) {
      binding = undefined
      for (const id of await kv.list('share:')) {
        const candidate = await kv.get<Binding>(id)
        if (candidate?.sectionId !== section || id !== key(candidate.projectId)) continue
        if (binding || candidate.anyProject !== true) return
        binding = candidate
      }
    }
    return binding
  }
  async function start(thread: Thread, current: () => boolean, request: number) {
    const binding = await sectionBinding(thread)
    if (!binding || !(await valid(binding))) return
    const selected = binding
    const latest = await latestRequest(thread)
    if (latest?.seq !== request || !(latest.createdAt > binding.started)) return
    if (!current()) return
    // A prompt started while access was paused must stay private, even
    // if the original audience is restored before the reply completes.
    await connect(async (client) => {
      if (!current() || !same(selected, client)) throw Error()
    }, binding)
    return { binding, request: latest.seq, promptCreatedAt: latest.createdAt }
  }
  bb.events.on('thread.active', ({ thread }) => {
    const previous = pending.get(thread.id)
    if (previous && previous.updatedAt > thread.updatedAt) return
    pending.delete(thread.id)
    if (thread.providerId === 'droidspace-mirror') return
    const current = guard(thread.projectId)
    // Keep a denied request pinned through moves until idle or a new request.
    const eligible =
      visible(thread) && !!(thread.sectionId || thread.parentThreadId) && current()
    // Pin the request before any section or storage awaits. Still require
    // it to be open when checking access. A duplicate cannot renew consent.
    const request = latestRequest(thread).then((row) => row?.seq)
    pending.set(thread.id, {
      projectId: thread.projectId,
      current,
      updatedAt: thread.updatedAt,
      request: request.catch(() => undefined),
      run: request
        .then(async (seq) => {
          if (!eligible || !seq || !current()) return
          if (previous) {
            const prior = await previous.request
            if (!prior || prior > seq) return
            if (prior === seq) {
              const original = await previous.run
              if (
                original &&
                previous.current() &&
                previous.projectId === thread.projectId &&
                (await belongs(thread, original.binding))
              )
                return original
              return
            }
          }
          return start(thread, current, seq)
        })
        .catch(() => {
          if (current()) {
            notes.set(
              thread.projectId,
              skipNote('access'),
            )
            changed()
          }
          return undefined
        }),
    })
  })
  for (const event of ['thread.archived', 'thread.deleted', 'thread.failed'] as const)
    bb.events.on(event, ({ thread }) => {
      pending.delete(thread.id)
    })
  async function latestCompletion(threadId: string) {
    const [end] = await threads.events.list({
      threadId,
      types: ['turn/completed', 'client/turn/requested', 'turn/started'],
      order: 'desc',
      limit: 1,
    })
    return end
  }
  bb.events.on('thread.idle', ({ thread, lastAssistantText }) => {
    const run = pending.get(thread.id)
    if (run && run.updatedAt > thread.updatedAt) return
    pending.delete(thread.id)
    if (thread.providerId === 'droidspace-mirror') return
    if (!run) return
    // Snapshot at idle, before unrelated writes can advance the event log.
    // Handle rejection immediately even if this write waits in the queue.
    const completion = latestCompletion(thread.id).catch(() => undefined)
    let noteProject = thread.projectId
    let stage: FailureStage = 'turn'
    let sending = false
    let recordFailure: ((error: unknown) => Promise<unknown>) | undefined
    writes = writes
      .then(async () => {
        const active = await run.run
        if (!active || !run.current() || !(await belongs(thread, active.binding))) return
        const { binding: b, request } = active
        noteProject = b.projectId
        const threadId = thread.id
        const source = {
          projectId: thread.projectId,
          sectionId: b.sectionId,
          space: b.space,
          did: b.did,
        }
        if (thread.projectId !== b.projectId) {
          await kv.set('source:' + sharedKey(source, ''), source)
        }
        const threadKey = sharedKey(source, threadId)
        const turnKey = threadKey + ':' + String(request).padStart(16, '0')
        recordFailure = (error) =>
          receipts.skip(b, turnKey, stage, skipReason(error, stage))
        if (!lastAssistantText) throw Error()
        const end = await completion
        if (
          end?.type !== 'turn/completed' ||
          end.seq <= request ||
          end.createdAt > thread.updatedAt ||
          end.data.status !== 'completed' ||
          end.scope.kind !== 'turn'
        )
          throw Error()
        // A missed transition must not pair this start with a later turn,
        // even when both replies have identical text.
        const [boundary] = await threads.events.list({
          threadId,
          afterSeq: request,
          types: ['turn/completed', 'client/turn/requested'],
          order: 'asc',
          limit: 1,
        })
        if (boundary?.type !== 'turn/completed' || boundary.seq !== end.seq) throw Error()
        const [accepted] = await threads.events.list({
          threadId,
          afterSeq: request,
          beforeSeq: end.seq,
          types: ['turn/input/accepted'],
          order: 'asc',
          limit: 1,
        })
        if (
          accepted?.type !== 'turn/input/accepted' ||
          accepted.scope.kind !== 'turn' ||
          accepted.scope.turnId !== end.scope.turnId
        )
          throw Error()
        let beforeSeq = end.seq,
          seq = 0
        let replyCreatedAt: number | undefined
        while (!seq) {
          const batch = await threads.events.list({
            threadId,
            beforeSeq,
            afterSeq: accepted.seq,
            types: ['item/completed'],
            order: 'desc',
            limit: 100,
          })
          if (!batch.length) throw Error()
          for (const event of batch) {
            if (
              event.type === 'item/completed' &&
              event.scope.kind === 'turn' &&
              event.scope.turnId === end.scope.turnId &&
              event.data.item.type === 'agentMessage'
            ) {
              seq = event.seq
              replyCreatedAt = event.createdAt
              break
            }
          }
          beforeSeq = batch.at(-1)!.seq
        }
        stage = 'eligibility'
        const { removed, ...pair } = await excerpt(bb, threadId, request, seq, {
          policy: readPolicy(b.policy),
          shown: lastAssistantText,
        })
        stage = 'access'
        await connect(async (client) => {
          if (!same(b, client)) throw Error()
          const allowed = async (roster: Member[]) => {
            stage = 'consent'
            if (
              !same(b, {
                ...destination(client.space, client.did, roster),
                connectionId: client.connectionId,
              })
            )
              return false
            const current = await threads.get({ threadId })
            const approved =
              current.id === threadId &&
              current.status === 'idle' &&
              (await belongs(current, b)) &&
              (await valid(b)) &&
              run.current()
            if (approved) stage = 'write'
            return approved
          }
          if (!(await valid(b)) || !run.current()) throw Error()
          if (!(await receipts.begin(b, turnKey, removed))) throw Error()
          sending = true
          stage = 'binding'
          recordFailure = (error) => receipts.failed(b, turnKey, stage, error)
          if (!run.current() || !(await valid(b))) throw Error()
          stage = 'append'
          await client.append(
            {
              ...pair,
              promptCreatedAt: active.promptCreatedAt,
              replyCreatedAt,
              threadKey,
              turnKey,
              title: sharedTitle(pair.prompt),
            },
            allowed,
          )
          stage = 'receipt'
          await receipts.published(b, turnKey)
          if (client.history && run.current()) {
            try {
              await receipts.verify(b, turnKey, pair, await client.history())
            } catch {
              /* Leave as published until manually checked. */
            }
          }
        }, b)
        if (!run.current()) return
        notes.set(
          b.projectId,
          'Last exchange published.' +
            (removed.length ? ' Removed: ' + listKinds(removed) + '.' : ''),
        )
        changed()
      })
      .catch(async (error) => {
        if (!run.current()) return
        await recordFailure?.(error).catch(() => false)
        if (!run.current()) return
        notes.set(
          noteProject,
          sending
            ? 'Last exchange unconfirmed. Check history before sending it again.'
            : skipNote(skipReason(error, stage)),
        )
        changed()
      })
    return writes
  })
  let edit = Promise.resolve()
  function serialize(fn: () => Promise<void>) {
    const next = edit.then(fn)
    edit = next.catch(() => {})
    return next
  }
  function amend(
    projectId: string,
    sectionId: string,
    account: Destination,
    change: Pick<Binding, 'anyProject' | 'policy'>,
  ) {
    return serialize(async () => {
      const b = await read(projectId)
      if (!b || b.sectionId !== sectionId || !same(b, account) || !(await valid(b)))
        throw Error()
      await connect(async (client) => {
        if (!same(b, client) || !(await valid(b))) throw Error()
        // A turn already in progress must never gain a new destination
        // or publish under settings its owner has replaced.
        await kv.set(key(projectId), {
          ...b,
          ...change,
          started: Math.max(Date.now(), b.started + 1),
        })
        notes.delete(projectId)
        changed()
      }, b)
    })
  }
  return {
    // The Space that new exchanges of a thread are set to go to. A binding that
    // is only paused still counts, because sharing resumes with access.
    async publishesTo(threadId: string) {
      return (await sectionBinding(await threads.get({ threadId })))?.space
    },
    async inspect(
      projectId: string,
      threadId: string,
      remote: boolean,
      signal?: AbortSignal,
      preflight?: (binding: Binding) => Promise<{ status: string }>,
    ) {
      const current = guard(projectId)
      if (!(await kv.list('share:')).length) return { sharing: 'off' }
      const initial = await threads.get({ threadId })
      const b =
        initial?.id === threadId && initial.projectId === projectId
          ? await sectionBinding(initial)
          : undefined
      if (!b) return { sharing: (await read(projectId)) ? 'outside-section' : 'off' }
      const inSection = async () => {
        const thread = await threads.get({ threadId })
        return (
          thread?.id === threadId &&
          thread.projectId === projectId &&
          (await belongs(thread, b))
        )
      }
      if (!(await inSection())) return { sharing: 'outside-section' }
      const check = async () => {
        if (!(await valid(b)) || !(await inSection()) || !current() || signal?.aborted)
          throw Error()
      }
      await check()
      if (preflight) {
        const result = await preflight(b)
        await check()
        return { status: result.status }
      }
      const key = sharedKey({ ...b, projectId }, threadId)
      const recent = (await receipts.list(b))
        .filter((row) => row.turnKey.startsWith(key + ':'))
        .slice(0, 10)
      const local = recent.map(({ state, updatedAt, failedAt, failure, reason, removed }) => ({
        failure,
        removed,
        ...(state === 'skipped' && { reason, explanation: skipNote(reason) }),
        state,
        updatedAt,
        failedAt,
      }))
      if (!remote) {
        await check()
        return { sharing: 'configured', filter: readPolicy(b.policy), recent: local }
      }
      let result: object = { access: 'unavailable' }
      await connect(async (client) => {
        await check()
        if (!same(b, client) || !client.history) {
          result = { access: 'unverified' }
          return
        }
        const snapshot = await client.history({
          threadKey: key,
          turnKeys: recent.map((row) => row.turnKey),
        })
        const discovery = snapshot.discovery
        if (snapshot.space !== b.space) throw Error()
        const [threads, messages] = collectionsFor(b.space)
        const own = snapshot.records.filter((r) => r.repo === b.did)
        const linked = own.some((r) => r.collection === threads && r.rkey === key)
        const turns = new Set(
          own
            .filter(
              ({ collection, value: v }) =>
                collection === messages &&
                v.kind === 'exchange' &&
                v.thread?.space === b.space &&
                v.thread.repo === b.did &&
                v.thread.collection === threads &&
                v.thread.rkey === key,
            )
            .map((r) => r.rkey),
        )
        result = {
          access: 'writer',
          readers: client.readers.length,
          linked,
          ...(discovery && {
            writerListed: discovery.listed === true,
            ownRepoReadable: discovery.readable === true,
            ...(discovery.readable && { ownThreadFound: discovery.threadFound === true }),
          }),
          recent: recent.map(({ turnKey }, i) => ({
            ...local[i],
            ...(discovery?.readable && { ownPairFound: discovery.pairs[i] === true }),
            promptFound: turns.has(turnKey + ':q'),
            replyFound: turns.has(turnKey + ':r'),
          })),
        }
      }, b)
      await check()
      return result
    },
    async enable(
      projectId: string,
      destination: Destination,
      policy: FilterPolicy = defaultPolicy,
    ) {
      const current = guard(projectId)
      return serialize(async () => {
        if (!current() || (await read(projectId))) throw Error()
        await connect(async (client) => {
          if (!same(destination, client) || !current()) throw Error()
          const project = await bb.sdk.projects.get({ projectId })
          const section = await threadSections.create({
            name:
              'Shared · ' + project.name.slice(0, 32) + ' · ' + randomUUID().slice(0, 6),
          })
          if (!current()) throw Error()
          const source = {
            projectId,
            sectionId: section.id,
            space: client.space,
            did: client.did,
          }
          // Read-only matching material survives consent removal. Never
          // consult these keys in the publishing path.
          await kv.set('source:' + sharedKey(source, ''), source)
          if (!current()) throw Error()
          await kv.set(key(projectId), {
            ...source,
            connectionId: client.connectionId,
            name: section.name,
            readers: client.readers,
            writer: true,
            policy: readPolicy(policy),
            started: Date.now(),
          })
          if (!current()) throw Error()
          stopped.delete(projectId)
          notes.delete(projectId)
          changed()
        }, destination)
      })
    },
    scope(projectId: string, sectionId: string, account: Destination, anyProject: boolean) {
      return amend(projectId, sectionId, account, { anyProject })
    },
    filter(
      projectId: string,
      sectionId: string,
      account: Destination,
      policy: FilterPolicy,
    ) {
      return amend(projectId, sectionId, account, { policy: readPolicy(policy) })
    },
    stop(projectId: string, sectionId?: string) {
      // Invalidate before waiting for storage or an in-flight edit.
      generations.set(projectId, (generations.get(projectId) ?? 0) + 1)
      stopped.add(projectId)
      for (const [id, pendingRun] of pending)
        if (pendingRun.projectId === projectId) pending.delete(id)
      return serialize(async () => {
        if (sectionId && (await read(projectId))?.sectionId !== sectionId) {
          stopped.delete(projectId)
          throw Error()
        }
        await kv.delete(key(projectId))
        notes.delete(projectId)
        changed()
      })
    },
    reset(keep: (b: Destination) => boolean | Promise<boolean> = () => false) {
      const revision = ++epoch
      resetting = true
      pending.clear()
      return serialize(async () => {
        for (const id of await kv.list('share:')) {
          const binding = await kv.get<Binding>(id)
          if (!binding || !(await keep(binding))) await kv.delete(id)
        }
        if (revision === epoch) resetting = false
        notes.clear()
        changed()
      })
    },
    async sources(client: Destination) {
      const result: Source[] = []
      for (const id of await kv.list('source:')) {
        const b = await kv.get<Source>(id)
        if (b && b.did === client.did && b.space === client.space) result.push(b)
      }
      return result
    },
    async list(client?: Destination) {
      const result = []
      for (const id of await kv.list('share:')) {
        const b = await kv.get<Binding>(id)
        if (b && id === key(b.projectId))
          result.push({
            space: b.space,
            did: b.did,
            projectId: b.projectId,
            sectionId: b.sectionId,
            name: b.name,
            anyProject: b.anyProject === true,
            policy: readPolicy(b.policy),
            enabled: !!client && same(b, client) && (await valid(b)),
            note: notes.get(b.projectId) ?? '',
            recent:
              client && client.did === b.did && client.space === b.space
                ? (await receipts.list(b).catch(() => [])).slice(0, 5)
                : [],
          })
      }
      return result
    },
  }
}
