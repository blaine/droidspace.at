import {
  publicationReceipts,
  sharedTitle,
  type PublicationSnapshot,
  type FailureStage,
  type PublicationReceipt,
} from './publication.ts'
import type { BbPluginApi } from '@get-bb/plugin-sdk'
import { createHash, randomUUID } from 'node:crypto'
import { collectionsFor } from '../src/namespace.mjs'
import { excerpt } from './excerpt.ts'
import {
  defaultPolicy,
  listKinds,
  looserThan,
  readPolicy,
  strictest,
  type FilterPolicy,
} from './filter-policy.ts'
import { mayHaveWritten, refusal } from '../src/refusal.mjs'
import { OwnerFull, SpaceStopped, WriterFull } from '../src/room.mjs'
import { lasting, SkipError, skipNote, type SkipReason } from './skip-reason.ts'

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
type SectionProblem = 'section-renamed' | 'section-deleted'
export const pauses = ['section-renamed', 'section-deleted', 'readers', 'writer'] as const
export type Pause = (typeof pauses)[number]
// One change after which more is shared than before. By the ID, a panel knows its own.
type Widened = { id: string; at: number }
// `from` has only the kinds that it made looser, and what they were before.
type Loosened = Widened & { from: Partial<FilterPolicy> }
type Binding = Destination & {
  projectId: string
  sectionId: string
  name: string
  anyProject?: boolean
  policy?: FilterPolicy
  // When sharing was turned on. Unlike `started`, no edit moves it. Sections
  // from before it was recorded have none.
  since?: number
  // Since when threads of other projects share too, and which changes of the filter
  // still let more through. Older versions keep both and don't look at them, so
  // `widened` says what still holds.
  opened?: Widened
  loosened?: Loosened[]
  // Exchanges from before this moment are never shared. Every edit moves it.
  started: number
}
export type Client = Destination & {
  history?: (probe?: {
    threadKey: string
    turnKeys: string[]
  }) => Promise<PublicationSnapshot>
  // Refuses if the account owns the Space and has no room for these.
  requireRoom: (rows: { collection: string; rkey: string; value: object }[]) => void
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
// For the links and times of an exchange, and for what is written until it is sent.
const spare = ' '.repeat(8192)
function widened(b: Binding): Pick<Binding, 'opened' | 'loosened'> {
  const policy = readPolicy(b.policy)
  const loosened = (b.loosened ?? [])
    .map((change) => ({ ...change, from: looserThan(change.from, policy) }))
    .filter(({ from }) => Object.keys(from).length)
  return {
    ...(b.anyProject && b.opened && { opened: b.opened }),
    ...(loosened.length && { loosened }),
  }
}
type Source = Pick<Binding, 'projectId' | 'sectionId' | 'space' | 'did'>
// A section that was on. What was shared stays in the Space, so it is told for a while.
type Ended = Source & {
  since: number
  until: number
  // The receipts at the end, because later ones of other sections push them out.
  receipts: Pick<PublicationReceipt, 'turnKey' | 'state'>[]
  // Whether these are all.
  whole: boolean
}
const endedKey = (sectionId: string) => 'ended:' + sectionId
const toldFor = 14 * 24 * 60 * 60_000
export const sharedKey = (b: Source, id: string) =>
  'group_' +
  createHash('sha256')
    .update(JSON.stringify([b.space, b.sectionId, b.did, b.projectId, id]))
    .digest('hex')
    .slice(0, 32)
const sourceOf = (thread: Thread, { sectionId, space, did }: Binding): Source => ({
  projectId: thread.projectId,
  sectionId,
  space,
  did,
})
function keysOf(source: Source, threadId: string, request: number) {
  const threadKey = sharedKey(source, threadId)
  return { threadKey, turnKey: threadKey + ':' + String(request).padStart(16, '0') }
}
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
  if (error instanceof OwnerFull) return 'owner-full'
  if (error instanceof WriterFull) return 'writer-full'
  if (error instanceof SpaceStopped) return 'stopped'
  if (stage === 'turn') return 'incomplete'
  if (stage === 'access') return 'access'
}
export function groups(
  bb: BbPluginApi,
  connect: (fn: (client: Client) => Promise<void>, target: Destination) => Promise<void>,
  changed: () => void,
  dropped: () => void = changed,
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
      run: Promise<
        { binding: Binding; request: number; promptCreatedAt: number } | undefined
      >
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
  // bb takes the threads out of a section that is deleted.
  async function sectionProblem(b: Binding): Promise<SectionProblem | undefined> {
    const section = (await threadSections.list()).find((s) => s.id === b.sectionId)
    if (!section) return 'section-deleted'
    return section.name === b.name ? undefined : 'section-renamed'
  }
  // bb may be the first to learn here that access is different. Then nothing that panels
  // still show may stay.
  const news = (reason?: string) =>
    reason === 'access' || reason === 'stopped' ? dropped() : changed()
  // Say it, or whoever wrote believes that it was shared.
  async function sectionSkips(
    b: Binding,
    thread: Thread,
    request: number,
    reason: SectionProblem,
  ) {
    const { turnKey } = keysOf(sourceOf(thread, b), thread.id, request)
    await receipts.skip(b, turnKey, 'access', reason).catch(() => false)
    notes.set(b.projectId, skipNote(reason))
    changed()
  }
  // Nothing says any more which threads were in a deleted section. One that tried
  // to share before was, unless somebody has put it in another section since.
  async function deletedSection(thread: Thread) {
    if (!visible(thread) || (await nearest(thread))) return
    for (const id of await kv.list('share:')) {
      const b = await kv.get<Binding>(id)
      if (!b || id !== key(b.projectId)) continue
      if ((await sectionProblem(b)) !== 'section-deleted') continue
      const { threadKey } = keysOf(sourceOf(thread, b), thread.id, 0)
      if ((await receipts.list(b)).some((row) => row.turnKey.startsWith(threadKey + ':')))
        return b
    }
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
    const binding = (await sectionBinding(thread)) ?? (await deletedSection(thread))
    if (!binding) return
    const ready = await valid(binding)
    const problem = ready ? undefined : await sectionProblem(binding)
    if (!ready && !problem) return
    const selected = binding
    const latest = await latestRequest(thread)
    if (latest?.seq !== request || !(latest.createdAt > binding.started)) return
    if (!current()) return
    if (problem) {
      if (!stopped.has(binding.projectId))
        await sectionSkips(binding, thread, request, problem)
      return
    }
    // A prompt started while access was paused must stay private, even
    // if the original audience is restored before the reply completes.
    await connect(async (client) => {
      if (!current() || !same(selected, client)) throw Error()
    }, binding).catch(async (error) => {
      if (current()) {
        const { turnKey } = keysOf(sourceOf(thread, binding), thread.id, request)
        const reason = skipReason(error, 'access')
        await receipts.skip(binding, turnKey, 'access', reason).catch(() => false)
      }
      throw error
    })
    return { binding, request: latest.seq, promptCreatedAt: latest.createdAt }
  }
  bb.events.on('thread.active', ({ thread }) => {
    const previous = pending.get(thread.id)
    if (previous && previous.updatedAt > thread.updatedAt) return
    pending.delete(thread.id)
    if (thread.providerId === 'droidspace-mirror') return
    const current = guard(thread.projectId)
    // Keep a denied request pinned through moves until idle or a new request.
    // Without a section, all it can get is a note that its section was deleted.
    const eligible = visible(thread) && current()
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
        .catch((error) => {
          if (current()) {
            const reason = skipReason(error, 'access')
            notes.set(thread.projectId, skipNote(reason))
            news(reason)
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
        if (!active || !run.current()) return
        const { binding: b, request } = active
        if (!(await belongs(thread, b))) {
          if (!(await nearest(thread)) && (await sectionProblem(b)) === 'section-deleted')
            await sectionSkips(b, thread, request, 'section-deleted')
          return
        }
        noteProject = b.projectId
        const threadId = thread.id
        const source = sourceOf(thread, b)
        if (thread.projectId !== b.projectId) {
          await kv.set('source:' + sharedKey(source, ''), source)
        }
        const { threadKey, turnKey } = keysOf(source, threadId, request)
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
          if (!run.current()) throw Error()
          if (!(await valid(b))) {
            const problem = await sectionProblem(b)
            throw problem ? new SkipError(problem, 'Section changed') : Error()
          }
          const title = sharedTitle(pair.prompt)
          // Before the receipt says that this may have been sent. The write checks again.
          const rows = [{ title, spare }, { text: pair.prompt }, { text: pair.reply }]
          client.requireRoom(
            rows.map((value) => ({ collection: 'message', rkey: turnKey, value })),
          )
          if (!(await receipts.begin(b, turnKey, removed))) throw Error()
          sending = true
          stage = 'binding'
          recordFailure = async (error) => {
            const reason = skipReason(error, stage)
            // Refused before anything was sent, although there was room just before.
            sending = !lasting(reason) || mayHaveWritten(error)
            return sending
              ? receipts.failed(b, turnKey, stage, error)
              : receipts.refused(b, turnKey, stage, reason!)
          }
          if (!run.current() || !(await valid(b))) throw Error()
          stage = 'append'
          await client.append(
            {
              ...pair,
              promptCreatedAt: active.promptCreatedAt,
              replyCreatedAt,
              threadKey,
              turnKey,
              title,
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
        const lost = await receipts.lost(b, turnKey).catch(() => 0)
        const skipped = lost > 1 ? `the ${lost} before it were` : 'the one before it was'
        notes.set(
          b.projectId,
          (lost
            ? `Last exchange published, but ${skipped} skipped and won’t be sent later.`
            : 'Last exchange published.') +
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
        news(stage === 'consent' ? 'access' : skipReason(error, stage))
      })
    return writes
  })
  // Why nothing is shared now although sharing is on. Without a client, only what
  // bb itself knows. If it is none of these, the panel says that it can't tell.
  async function pause(b: Binding, client?: Destination): Promise<{ paused?: Pause }> {
    const problem = await sectionProblem(b).catch(() => undefined)
    if (problem) return { paused: problem }
    if (!client || client.did !== b.did || client.space !== b.space) return {}
    if (!client.writer) return { paused: 'writer' }
    if (JSON.stringify(b.readers) !== JSON.stringify(client.readers))
      return { paused: 'readers' }
    return {}
  }
  async function endedSections() {
    const rows: Ended[] = []
    for (const id of await kv.list('ended:')) {
      const row = await kv.get<Ended>(id)
      if (row && row.until > Date.now() - toldFor) rows.push(row)
      else if (row) await kv.delete(id)
    }
    return rows
  }
  // A write in progress can still finish, so nothing is counted yet.
  async function remember({ since, projectId, sectionId, space, did }: Binding) {
    if (!since) return
    const source = { projectId, sectionId, space, did }
    const rows = (await receipts.list(source)).map(({ turnKey, state }) => ({
      turnKey,
      state,
    }))
    const whole = await receipts.whole(since)
    const row: Ended = { ...source, since, until: Date.now(), receipts: rows, whole }
    await kv.set(endedKey(sectionId), row)
  }
  let edit: Promise<unknown> = Promise.resolve()
  function serialize<T>(fn: () => Promise<T>) {
    const next = edit.then(fn)
    edit = next.catch(() => {})
    return next
  }
  // Returns the ID of the change if more is shared after it than before.
  function amend(
    projectId: string,
    sectionId: string,
    account: Destination,
    // From what is stored, which can be newer than what the panel shows.
    change: (b: Binding) => Pick<Binding, 'anyProject' | 'policy'>,
  ) {
    return serialize(async (): Promise<string | true> => {
      let id: string | undefined
      const b = await read(projectId)
      if (!b || b.sectionId !== sectionId || !same(b, account) || !(await valid(b)))
        throw Error()
      await connect(async (client) => {
        if (!same(b, client) || !(await valid(b))) throw Error()
        const { opened, loosened = [], ...rest } = b
        const now = { id: randomUUID(), at: Date.now() }
        const next: Binding = {
          ...rest,
          ...change(b),
          // A turn already in progress must never gain a new destination
          // or publish under settings its owner has replaced.
          started: Math.max(now.at, b.started + 1),
        }
        const opens = !b.anyProject && !!next.anyProject
        const from = looserThan(readPolicy(b.policy), readPolicy(next.policy))
        const loosens = Object.keys(from).length > 0
        const news = widened({
          ...next,
          opened: opens ? now : opened,
          loosened: loosens ? [...loosened, { ...now, from }] : loosened,
        })
        await kv.set(key(projectId), { ...next, ...news })
        if (opens || loosens) id = now.id
        notes.delete(projectId)
        changed()
      }, b)
      return id ?? true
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
      const local = recent.map(
        ({ state, updatedAt, failedAt, failure, reason, more, removed }) => ({
          failure,
          removed,
          ...(state === 'skipped' && { reason, more, explanation: skipNote(reason, more) }),
          state,
          updatedAt,
          failedAt,
        }),
      )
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
    // Returns the ID of the new section, by which the panel knows its own change.
    async enable(
      projectId: string,
      destination: Destination,
      policy: FilterPolicy = defaultPolicy,
    ) {
      const current = guard(projectId)
      return serialize(async () => {
        if (!current() || (await read(projectId))) throw Error()
        let id = ''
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
          const now = Date.now()
          await kv.set(key(projectId), {
            ...source,
            connectionId: client.connectionId,
            name: section.name,
            readers: client.readers,
            writer: true,
            policy: readPolicy(policy),
            since: now,
            started: now,
          })
          if (!current()) throw Error()
          stopped.delete(projectId)
          notes.delete(projectId)
          id = section.id
          changed()
        }, destination)
        return id
      })
    },
    scope(projectId: string, sectionId: string, account: Destination, anyProject: boolean) {
      return amend(projectId, sectionId, account, () => ({ anyProject }))
    },
    filter(
      projectId: string,
      sectionId: string,
      account: Destination,
      policy: Partial<FilterPolicy>,
      tighten?: boolean,
    ) {
      return amend(projectId, sectionId, account, (b) => {
        const now = readPolicy(b.policy)
        const next = tighten ? strictest([now, policy]) : policy
        return { policy: readPolicy({ ...now, ...next }) }
      })
    },
    stop(projectId: string, sectionId?: string) {
      // Invalidate before waiting for storage or an in-flight edit.
      generations.set(projectId, (generations.get(projectId) ?? 0) + 1)
      stopped.add(projectId)
      for (const [id, pendingRun] of pending)
        if (pendingRun.projectId === projectId) pending.delete(id)
      return serialize(async () => {
        const b = await read(projectId)
        if (sectionId && b?.sectionId !== sectionId) {
          stopped.delete(projectId)
          throw Error()
        }
        await kv.delete(key(projectId))
        // Stopping never fails for want of this.
        if (b) await remember(b).catch(() => {})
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
    // What was on in the last 14 days and may have shared something.
    async ended() {
      const result = []
      for (const { receipts: before, whole, ...section } of await endedSections()) {
        const now = await receipts.list(section)
        const seen = new Set(now.map((row) => row.turnKey))
        const sent = [...now, ...before.filter((row) => !seen.has(row.turnKey))].filter(
          (row) => row.state !== 'skipped',
        )
        if (!sent.length && whole) continue
        const confirmed = sent.filter((row) => row.state !== 'unconfirmed')
        result.push({
          ...section,
          confirmed: confirmed.length > 0,
          ...(whole && confirmed.length === sent.length && { count: sent.length }),
          ...(sent.length && { last: (confirmed[0] ?? sent[0]).turnKey }),
        })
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
            ...(b.since && { since: b.since }),
            ...widened(b),
            policy: readPolicy(b.policy),
            enabled: !!client && same(b, client) && (await valid(b)),
            ...(await pause(b, client)),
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
