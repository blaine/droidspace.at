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
import { accountId, endings, forgetEach, type Why } from './ends.ts'
import { excerpt } from './excerpt.ts'
import {
  defaultPolicy,
  listKinds,
  looserThan,
  readPolicy,
  strictest,
  type FilterPolicy,
} from './filter-policy.ts'
import { AgreementNeeded } from '../src/agreement.mjs'
import { HiddenReturns } from '../src/coming-back.mjs'
import { mayHaveWritten, NotApproved, refusal } from '../src/refusal.mjs'
import { OwnerFull, SpaceStopped, WriterFull } from '../src/room.mjs'
import {
  byPerson,
  isLoss,
  lasting,
  SkipError,
  skipNote,
  unmissed,
  type SkipReason,
} from './skip-reason.ts'

// How much of a message somebody needs to know it again.
const shortly = (text: string) => {
  const all = [...new Intl.Segmenter().segment(text.replace(/\s+/g, ' ').trim())]
  const start = all.slice(0, 40).map(({ segment }) => segment)
  return start.join('') + (all.length > 40 ? '…' : '')
}
// The last messages that a thread tells about.
const lastMessages = 10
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
// What a read of the Space found.
type Standing = Destination & {
  needsAgreement?: boolean
  returning?: string
  // Whether it couldn't find out one of these two.
  unsure?: boolean
}
// What still waits for a person once the readers are confirmed.
export const nexts = ['nothing', 'something', 'unknown'] as const
export type Next = (typeof nexts)[number]
// A project on the card that asks who can read now. `started` is as the card had it.
export type Asked = { projectId: string; sectionId: string; started: number }
export type ReadersAnswer =
  // The ID of the change, if there was one.
  | { state: 'confirmed'; id?: string; saved: string[]; failed: string[]; next: Next }
  | { state: 'changed' | 'unsaved' }
type SectionProblem = 'section-renamed' | 'section-deleted'
export const pauses = [
  'section-renamed',
  'section-deleted',
  'readers',
  'writer',
  'agreement',
  'returning',
] as const
export type Pause = (typeof pauses)[number]
// One change after which more is shared than before. By the ID, a panel knows its own.
type Widened = { id: string; at: number }
// `from` has only the kinds that it made looser, and what they were before.
type Loosened = Widened & { from: Partial<FilterPolicy> }
// Who was new in the list that a person confirmed.
type Joined = Widened & { readers: string[] }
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
  // When a person last confirmed `readers` after a change of them, and whom they let in.
  confirmed?: Widened
  joined?: Joined[]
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
  // Whether the account has to agree before anything it shares here can be sent.
  needsAgreement: () => Promise<boolean>
  // Whether the next write would make hidden records of this account readable again. By the
  // ID, a confirmation counts for this return only.
  returning: () => Promise<{ state: string; id?: string } | undefined>
  // Only after a person has read the text and agreed. Refuses if the sign-in can't save it.
  agree: (options?: { returns?: string }) => Promise<unknown>
  // Refuses without an agreement, and never writes one. Refuses too if hidden records would
  // come back, unless `returns` has the ID of exactly this return.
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
    options?: { returns?: string },
  ) => Promise<unknown>
}
type Account = Pick<Destination, 'space' | 'did'>
const sameAccount = (b: Account, c: Account) => b.did === c.did && b.space === c.space
// The return that a person has confirmed. It counts for the account in the whole Space.
const confirmedKey = ({ space, did }: Account) =>
  'returns:' +
  createHash('sha256')
    .update(JSON.stringify([space, did]))
    .digest('hex')
    .slice(0, 32)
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
// A section that is off, in which a message was stopped or skipped, so that its thread can still
// say so.
type Stopped = Source & { at: number }
const stoppedKey = (sectionId: string) => 'stopped:' + sectionId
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
const sameConnection = (b: Destination, c: Destination) =>
  (!b.connectionId || b.connectionId === c.connectionId) &&
  b.did === c.did &&
  b.space === c.space
const sameReaders = (b: Pick<Destination, 'readers'>, c: Pick<Destination, 'readers'>) =>
  JSON.stringify(b.readers) === JSON.stringify(c.readers)
const same = (b: Destination, c: Destination) =>
  sameConnection(b, c) && b.writer && c.writer && sameReaders(b, c)
// Only for two that aren't the same. If a person can confirm the readers, it says so.
const differs = (b: Destination, c: Destination) =>
  sameConnection(b, c) && b.writer && c.writer
    ? new SkipError('readers', 'Readers changed')
    : Error()
// Those of them who can still read.
const stillIn = (joined: Joined[] = [], readers: string[]) =>
  joined
    .map((row) => ({ ...row, readers: row.readers.filter((did) => readers.includes(did)) }))
    .filter((row) => row.readers.length)
type Asking = Extract<
  Awaited<ReturnType<BbPluginApi['sdk']['threads']['events']['list']>>[number],
  { type: 'client/turn/requested' }
>
// Whether no person wrote it. If bb leaves out one of these, somebody may have.
const unwritten = ({ data }: Asking) =>
  data.initiator === 'agent' ||
  data.initiator === 'system' ||
  data.originPluginId === 'automations' ||
  !!data.senderThreadId ||
  (data.systemMessageKind ?? 'unlabeled') !== 'unlabeled'
// bb gives a group the sender of its first message. So a person may have written another one in
// a group that begins with an automation's. That only decides what counts as a loss.
const mixed = ({ data }: Asking) =>
  data.originPluginId === 'automations' && (data.inputGroups?.length ?? 0) > 1
// Report a category, never an error's own text. It may quote the exchange.
function skipReason(error: unknown, stage: FailureStage): SkipReason | undefined {
  if (error instanceof SkipError) return error.reason
  if (error instanceof OwnerFull) return 'owner-full'
  if (error instanceof WriterFull) return 'writer-full'
  if (error instanceof SpaceStopped) return 'stopped'
  if (error instanceof AgreementNeeded) return 'agreement'
  if (error instanceof HiddenReturns)
    return error.returning.state === 'hidden' ? 'returning' : 'access'
  if (stage === 'turn') return 'incomplete'
  if (stage === 'access') return 'access'
}
export function groups(
  bb: BbPluginApi,
  connect: (
    fn: (client: Client) => Promise<void>,
    target: Pick<Destination, 'connectionId' | 'space' | 'did'>,
  ) => Promise<void>,
  changed: () => void,
  dropped: () => void = changed,
  // Which accounts are no longer connected. Whoever ends one names it here before `reset`.
  ends = endings(),
) {
  const { threads, threadSections } = bb.sdk
  const kv = bb.storage.kv
  const receipts = publicationReceipts(kv)
  const read = (projectId: string) => kv.get<Binding>(key(projectId))
  const notes = new Map<string, string>()
  let disposed = false
  // The projects in which somebody has stopped sharing.
  const stops = endings()
  const stopped = new Set<string>()
  // Sections that are off since this began, by their ID. A message can have begun before that
  // and only now ask where it belongs.
  const gone = new Map<string, Binding>()
  type Place = Account & { projectId: string }
  // Remembers how it is now. Later it says whether what began now may go on: until the place is
  // known, only whether somebody has stopped sharing in its own project.
  function guard(projectId: string) {
    const [stop, end] = [stops.watch(), ends.watch()]
    // Why it may not, if a person ended it.
    const why = (b: Place): SkipReason | undefined => {
      const reason = (why: Why | undefined, gone: SkipReason) =>
        why && (why === 'gone' ? gone : 'access')
      return (
        reason(stop(b.projectId), 'sharing-stopped') ??
        reason(end(accountId(b)), 'disconnected')
      )
    }
    const current = (b?: Place) => !disposed && !(b ? why(b) : stop(projectId))
    return Object.assign(current, { why })
  }
  type Current = ReturnType<typeof guard>
  // The messages of a thread go out in order, also if it moves to another section. The queue
  // of each Space puts the requests there in order.
  const writes = new Map<string, Promise<void>>()
  const pending = new Map<
    string,
    {
      projectId: string
      updatedAt: number
      request: Promise<number | undefined>
      current: Current
      run: Promise<
        | {
            binding: Binding
            request: number
            promptCreatedAt: number
            // Why it is never shared, if that is known before there is an answer.
            skip?: SkipReason
          }
        | undefined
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
      ends.open(accountId(b)) &&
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
    reason === 'access' || reason === 'stopped' || reason === 'readers'
      ? dropped()
      : changed()
  // Say it, or whoever wrote believes that it was shared.
  async function sectionSkips(
    b: Binding,
    thread: Thread,
    request: number,
    reason: SectionProblem,
    skip?: SkipReason,
  ) {
    const { turnKey } = keysOf(sourceOf(thread, b), thread.id, request)
    const receipt = skip === 'automatic' ? skip : reason
    await receipts.skip(b, turnKey, 'access', receipt).catch(() => false)
    notes.set(b.projectId, skipNote(reason))
    changed()
  }
  // If the section is off by now, nobody would know without this that it has receipts.
  async function telling(
    b: Binding,
    reason: SkipReason | undefined,
    receipt: Promise<unknown>,
  ) {
    const on = byPerson(reason) ? undefined : await read(b.projectId).catch(() => undefined)
    if (on?.sectionId !== b.sectionId) await saveStopped(b)
    return receipt
  }
  async function saveStopped({ projectId, sectionId, space, did }: Binding) {
    const row: Stopped = { projectId, sectionId, space, did, at: Date.now() }
    await kv.set(stoppedKey(sectionId), row).catch(() => {})
  }
  // For a section that was just turned off. What stayed here before that is still told.
  async function keepLosses(b: Binding) {
    if ((await receipts.list(b).catch(() => [])).some(isLoss)) await saveStopped(b)
  }
  async function stoppedSections() {
    const rows: Stopped[] = []
    for (const id of await kv.list('stopped:')) {
      const row = await kv.get<Stopped>(id)
      if (row && row.at > Date.now() - toldFor) rows.push(row)
      else if (row) await kv.delete(id)
    }
    return rows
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
  // What was asked before bb tried it again, if that is still there.
  async function original(threadId: string, request: Asking) {
    let first: Asking | undefined = request
    while (first?.data.retryOfRequestId) {
      const id: string = first.data.retryOfRequestId
      const before = await threads.events.list({
        threadId,
        beforeSeq: first.seq,
        types: ['client/turn/requested'],
        order: 'desc',
        limit: 100,
      })
      first = before.find(
        (row): row is Asking =>
          row.type === 'client/turn/requested' && row.data.requestId === id,
      )
    }
    return first
  }
  // Known from the request alone, whatever becomes of the answer.
  async function never(thread: Thread, request: Asking) {
    const first = await original(thread.id, request)
    if (first && unwritten(first))
      return mixed(first) ? ('grouped' as const) : ('automatic' as const)
    return first === request ? undefined : ('retried' as const)
  }
  // Which messages of a thread are gone because somebody edited one. bb deletes everything from
  // that one on, and notes which numbers that was. It never uses a number again.
  async function edits(threadId: string) {
    const rows = await threads.events.list({
      threadId,
      types: ['system/operation'],
      order: 'desc',
      limit: 100,
    })
    const gone = rows.flatMap((row) =>
      row.type === 'system/operation' && row.data.operation === 'edit_message'
        ? [row.data.metadata]
        : [],
    )
    return (request: number) =>
      gone.some(
        (cut) =>
          request >= Number(cut?.cutoffSequence) && request <= Number(cut?.oldMaxSequence),
      )
  }
  // The request and what ended it, or an error that says why they are gone.
  async function exchange(threadId: string, request: number) {
    const [first, second] = await threads.events.list({
      threadId,
      afterSeq: request - 1,
      types: ['client/turn/requested', 'turn/completed'],
      order: 'asc',
      limit: 2,
    })
    if (first?.seq === request) return second
    const edited = (await edits(threadId))(request)
    throw new SkipError(edited ? 'edited' : 'thread-changed', 'The message is gone')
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
  // The section of a message that began before sharing ended there, and only now asks.
  async function endedBinding(thread: Thread, current: Current) {
    const b = gone.get((await nearest(thread)) ?? '')
    const inside = b && (thread.projectId === b.projectId || b.anyProject === true)
    return inside && current.why(b) ? b : undefined
  }
  async function start(thread: Thread, current: Current, request: number) {
    const binding =
      (await sectionBinding(thread)) ??
      (await endedBinding(thread, current)) ??
      (await deletedSection(thread))
    if (!binding) return
    const ready = await valid(binding)
    const problem = ready ? undefined : await sectionProblem(binding)
    const selected = binding
    const latest = await latestRequest(thread)
    if (latest?.seq !== request || !(latest.createdAt > binding.started)) return
    const skip = await never(thread, latest)
    if (disposed) return
    const asked = { binding, request: latest.seq, promptCreatedAt: latest.createdAt }
    // It isn't shared any more, but what is wrong with it from the start says more. The thread
    // hears of both once there is an answer.
    const unshared = (reason: SkipReason) => ({ ...asked, skip: skip ?? reason })
    const ended = current.why(binding)
    if (ended) return unshared(ended)
    if (problem) {
      await sectionSkips(binding, thread, request, problem, skip)
      return
    }
    if (!ready)
      return unshared(stopped.has(binding.projectId) ? 'sharing-stopped' : 'access')
    // A prompt started while access was paused must stay private, even
    // if the original audience is restored before the reply completes. The same
    // goes for one from before the account agreed.
    let late: SkipReason | undefined
    await connect(async (client) => {
      if (!current(selected)) throw Error()
      if (!same(selected, client)) throw differs(selected, client)
      if (await client.needsAgreement()) throw new AgreementNeeded(client.space)
      const back = await client.returning()
      if (!back) return
      if (!back.id) throw Error()
      if (await waits(client, back.id))
        throw new SkipError('returning', 'Hidden records would come back')
    }, binding).catch(async (error) => {
      late = current.why(binding)
      if (late) return
      if (!disposed) {
        const { turnKey } = keysOf(sourceOf(thread, binding), thread.id, request)
        const reason = skip === 'automatic' ? skip : skipReason(error, 'access')
        await receipts.skip(binding, turnKey, 'access', reason).catch(() => false)
      }
      throw error
    })
    return late ? unshared(late) : { ...asked, skip }
  }
  bb.events.on('thread.active', ({ thread }) => {
    const previous = pending.get(thread.id)
    if (previous && previous.updatedAt > thread.updatedAt) return
    pending.delete(thread.id)
    if (thread.providerId === 'droidspace-mirror') return
    const current = guard(thread.projectId)
    // Keep a denied request pinned through moves until idle or a new request.
    // Without a section, all it can get is a note that its section was deleted.
    const eligible = visible(thread) && !disposed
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
          if (!eligible || !seq || disposed) return
          if (previous) {
            const prior = await previous.request
            if (!prior || prior > seq) return
            if (prior === seq) {
              const original = await previous.run
              if (!original) return
              const { binding, skip } = original
              const ended = previous.current.why(binding)
              if (ended) return { ...original, skip: skip ?? ended }
              const stays =
                previous.projectId === thread.projectId && (await belongs(thread, binding))
              // Moving it back doesn't renew what it had.
              return stays ? original : { ...original, skip: skip ?? 'thread-changed' }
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
  // The next message can be running already.
  async function latestCompletion(threadId: string) {
    const [end] = await threads.events.list({
      threadId,
      types: ['turn/completed'],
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
    // Why the write may not happen, if it asked and got a no.
    let why: SkipReason | undefined
    const reasonOf = (error: unknown) => {
      const found =
        error instanceof NotApproved ? (why ?? 'access') : skipReason(error, stage)
      return !found || found === 'access' ? (ended() ?? found) : found
    }
    let recordFailure: ((error: unknown) => Promise<unknown>) | undefined
    // Why it was stopped, if a person did that while it was on its way.
    let ended = (): SkipReason | undefined => undefined
    const written = (writes.get(thread.id) ?? Promise.resolve())
      .then(async () => {
        const active = await run.run
        if (!active || disposed) return
        const { binding: b, request } = active
        ended = () => run.current.why(b)
        let reason = active.skip ?? ended()
        if (!ended() && !(await belongs(thread, b))) {
          if (!(await nearest(thread)) && (await sectionProblem(b)) === 'section-deleted')
            return sectionSkips(b, thread, request, 'section-deleted', active.skip)
          reason ??= 'thread-changed'
        }
        noteProject = b.projectId
        const threadId = thread.id
        const source = sourceOf(thread, b)
        if (!reason && thread.projectId !== b.projectId) {
          await kv.set('source:' + sharedKey(source, ''), source)
        }
        const { threadKey, turnKey } = keysOf(source, threadId, request)
        recordFailure = (error) => {
          const reason = reasonOf(error)
          return telling(b, reason, receipts.skip(b, turnKey, stage, reason))
        }
        const end = await completion
        if (reason) {
          // It's never shared. But a person may have added a message while the agent answered
          // it, and that one is lost.
          const added =
            reason === 'automatic'
              ? await threads.events.list({
                  threadId,
                  afterSeq: request,
                  ...(end && { beforeSeq: end.seq }),
                  types: ['client/turn/requested'],
                  order: 'asc',
                  limit: 100,
                })
              : []
          const person = added.some(
            (row) =>
              row.type === 'client/turn/requested' && (!unwritten(row) || mixed(row)),
          )
          if (reason === 'automatic' && person) reason = ended() ?? 'incomplete'
          if (reason !== active.skip) stage = 'access'
          throw new SkipError(reason, 'It is never shared')
        }
        if (!lastAssistantText) throw Error()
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
        const boundary = await exchange(threadId, request)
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
        }).catch(async (error) => {
          // An edit in between has its own reason.
          await exchange(threadId, request)
          throw error
        })
        stage = 'access'
        await connect(async (client) => {
          const on = () => run.current(b)
          if (!same(b, client)) throw differs(b, client)
          // Throws why not. The next message can be running already, so this asks for the
          // exchange itself and not whether the thread is idle.
          const check = async (roster: Member[]) => {
            const now = {
              ...destination(client.space, client.did, roster),
              connectionId: client.connectionId,
            }
            if (!same(b, now)) throw differs(b, now)
            const moved = () => new SkipError('thread-changed', 'Thread changed')
            const current = await threads.get({ threadId })
            if (current.id !== threadId) throw moved()
            const here = await belongs(current, b)
            if (!here || !(await valid(b))) {
              const problem = await sectionProblem(b)
              if (problem) throw new SkipError(problem, 'Section changed')
              throw here ? Error() : moved()
            }
            const last = await exchange(threadId, request)
            if (last?.type !== 'turn/completed' || last.seq !== end.seq) throw moved()
            if (!on()) throw Error()
          }
          const allowed = async (roster: Member[]) => {
            stage = 'consent'
            why = undefined
            try {
              await check(roster)
            } catch (error) {
              why = skipReason(error, 'access')
              return false
            }
            stage = 'write'
            return true
          }
          if (!on()) throw Error()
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
            const reason = reasonOf(error)
            // Refused before anything was sent, although it was fine just before.
            const held =
              lasting(reason) ||
              error instanceof HiddenReturns ||
              error instanceof NotApproved
            sending = !held || mayHaveWritten(error)
            return sending
              ? receipts.failed(b, turnKey, stage, error)
              : telling(b, reason, receipts.refused(b, turnKey, stage, reason!))
          }
          if (!on() || !(await valid(b))) {
            why = await sectionProblem(b).catch(() => undefined)
            throw new NotApproved()
          }
          stage = 'append'
          const returns = await kv.get<string>(confirmedKey(b))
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
            ...(returns ? [{ returns }] : []),
          )
          stage = 'receipt'
          await receipts.published(b, turnKey)
          if (client.history && on()) {
            try {
              await receipts.verify(b, turnKey, pair, await client.history())
            } catch {
              /* Leave as published until manually checked. */
            }
          }
        }, b)
        if (!run.current(b)) return
        const { lost, later } = await receipts
          .around(b, turnKey, await edits(threadId).catch(() => undefined))
          .catch(() => ({ lost: 0, later: undefined }))
        const skipped = lost > 1 ? `the ${lost} before it were` : 'the one before it was'
        notes.set(
          b.projectId,
          // This success must not hide it.
          later
            ? skipNote(later.reason, later.more)
            : (lost
                ? `Last exchange published, but ${skipped} skipped and won’t be sent later.`
                : 'Last exchange published.') +
                (removed.length ? ' Removed: ' + listKinds(removed) + '.' : ''),
        )
        changed()
      })
      .catch(async (error) => {
        if (disposed) return
        await recordFailure?.(error).catch(() => false)
        const reason = reasonOf(error)
        if (byPerson(reason)) return changed()
        // This doesn't take the place of what somebody might miss.
        if (!unmissed(reason))
          notes.set(
            noteProject,
            sending
              ? 'Last exchange unconfirmed. Check history before sending it again.'
              : skipNote(reason),
          )
        news(reason)
      })
      .finally(() => {
        if (writes.get(thread.id) === written) writes.delete(thread.id)
      })
    writes.set(thread.id, written)
    return written
  })
  // Why nothing is shared now although sharing is on. Without a client, only what
  // bb itself knows. If it is none of these, the panel says that it can't tell.
  async function pause(b: Binding, client?: Standing): Promise<{ paused?: Pause }> {
    const problem = await sectionProblem(b).catch(() => undefined)
    if (problem) return { paused: problem }
    if (!client || client.did !== b.did || client.space !== b.space) return {}
    if (!client.writer) return { paused: 'writer' }
    if (!sameReaders(b, client)) return { paused: 'readers' }
    if (client.needsAgreement) return { paused: 'agreement' }
    const { returning } = client
    return returning && (await waits(client, returning)) ? { paused: 'returning' } : {}
  }
  // Whether nobody has confirmed yet that this comes back.
  async function waits(account: Account, returning: string) {
    return (await kv.get<string>(confirmedKey(account))) !== returning
  }
  // `pause` gives only the first reason. This says whether another follows the readers.
  async function next(client: Account & Omit<Standing, keyof Destination>) {
    const { needsAgreement, returning, unsure } = client
    if (needsAgreement || (returning && (await waits(client, returning))))
      return 'something' as const
    return unsure ? ('unknown' as const) : ('nothing' as const)
  }
  // The same from the account's own server, for the answer to a confirmation.
  async function nextOf(client: Client) {
    const unknown = { unsure: true }
    const [agreement, back] = await Promise.all([
      client.needsAgreement().then(
        (needsAgreement) => ({ needsAgreement }),
        () => unknown,
      ),
      client.returning().then(
        (found) => (found && !found.id ? unknown : { returning: found?.id }),
        () => unknown,
      ),
    ])
    return next({ space: client.space, did: client.did, ...agreement, ...back })
  }
  const forget = ({ space, did }: Account) => kv.delete(confirmedKey({ space, did }))
  // Whoever turns on sharing later is asked again.
  async function forgetUnused(b: Account) {
    for (const id of await kv.list('share:')) {
      const other = await kv.get<Binding>(id)
      if (other && sameAccount(other, b)) return
    }
    await forget(b)
  }
  // Whoever wrote a message before a decision was told that it stays here.
  // Returns whether sharing is on anywhere for the account.
  async function fromNow(account: Account) {
    let on = false
    for (const id of await kv.list('share:')) {
      const b = await kv.get<Binding>(id)
      if (!b || !sameAccount(b, account)) continue
      await kv.set(id, { ...b, started: Math.max(Date.now(), b.started + 1) })
      on ||= !stopped.has(b.projectId) && ends.open(accountId(b))
    }
    return on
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
  async function remember(b: Binding) {
    const { since, projectId, sectionId, space, did } = b
    if (!since) return keepLosses(b)
    const source = { projectId, sectionId, space, did }
    const rows = (await receipts.list(source)).map(({ turnKey, state }) => ({
      turnKey,
      state,
    }))
    const whole = await receipts.whole(since)
    const row: Ended = { ...source, since, until: Date.now(), receipts: rows, whole }
    await kv.set(endedKey(sectionId), row)
  }
  // Only for reading and saving what is stored. Ask a server before, and check again in here.
  // Whoever waits for one in here holds up everybody, above all who stops sharing. And whoever
  // calls this in here waits for ever.
  let edit: Promise<unknown> = Promise.resolve()
  function serialize<T>(fn: () => Promise<T>) {
    const next = edit.then(fn)
    edit = next.catch(() => {})
    return next
  }
  // Returns the ID of the change if more is shared after it than before.
  async function amend(
    projectId: string,
    sectionId: string,
    account: Destination,
    // From what is stored, which can be newer than what the panel shows.
    change: (b: Binding) => Pick<Binding, 'anyProject' | 'policy'>,
  ): Promise<string | true> {
    const saved = async () => {
      const b = await read(projectId)
      if (!b || b.sectionId !== sectionId || !same(b, account) || !(await valid(b)))
        throw Error()
      return b
    }
    // A panel that shows something old needn't wait for the server to hear that.
    const before = await serialize(saved)
    let id: string | undefined
    await connect(
      (client) =>
        serialize(async () => {
          const b = await saved()
          if (!same(b, client)) throw Error()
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
        }),
      before,
    )
    return id ?? true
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
        if (!(await valid(b)) || !(await inSection()) || !current(b) || signal?.aborted)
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
    // Somebody has read what stays readable, and agrees. That counts for the account in the
    // whole Space, so sharing goes on in all its projects there. `returns` is what they were
    // told that it makes readable again.
    async agree(
      account: Pick<Destination, 'connectionId' | 'space' | 'did'>,
      returns?: string,
    ) {
      let agreed = false
      await connect(async (client) => {
        if (client.did !== account.did || client.space !== account.space) throw Error()
        if (!client.writer) throw Error()
        if (!(await client.needsAgreement())) return
        // Stopped while the server was asked, so nobody waits for this any more.
        if (!(await serialize(() => fromNow(client)))) throw Error()
        await client.agree({ returns })
        agreed = true
      }, account).catch((error) => {
        // It is there, whatever happens while the connection closes.
        if (!agreed) throw error
      })
      changed()
    },
    // Somebody has read that what they shared before becomes readable again. This writes
    // nothing to the Space, so the next exchange brings it back. It counts for this return
    // only, for all projects of the account there, until it loses its access.
    async confirm(
      account: Pick<Destination, 'connectionId' | 'space' | 'did'>,
      returns: string,
    ) {
      let confirmed = false
      await connect(async (client) => {
        if (!sameAccount(client, account) || !client.writer) throw Error()
        if (await client.needsAgreement()) throw new AgreementNeeded(client.space)
        const back = await client.returning()
        // Over meanwhile, so sharing goes on anyway.
        if (back) {
          if (!back.id || back.id !== returns) throw Error()
          if (await waits(client, returns)) {
            await serialize(async () => {
              // Stopped meanwhile, so whoever turns it on again is asked again.
              if (!(await fromNow(client))) throw Error()
              await kv.set(confirmedKey(client), returns)
            })
          }
        }
        confirmed = true
      }, account).catch((error) => {
        if (!confirmed) throw error
      })
      changed()
    },
    // Somebody has read who can read the Space now, and lets sharing go on with exactly these
    // in the projects that they were shown. This only changes entries that are still there, and
    // `started` moves along, so nothing from the pause or from before it goes out later.
    async readers(
      account: Pick<Destination, 'connectionId' | 'space' | 'did'>,
      readers: string[],
      projects: Asked[],
    ) {
      const asked = projects.map((p) => ({ ...p, current: guard(p.projectId) }))
      let answer: ReadersAnswer | undefined
      await connect(async (client) => {
        if (!sameAccount(client, account) || !client.writer) throw Error()
        if (!sameReaders({ readers: [...readers].sort() }, client)) {
          answer = { state: 'changed' }
          return
        }
        const next = await nextOf(client)
        const saved: string[] = []
        const failed: string[] = []
        const [id, at] = [randomUUID(), Date.now()]
        const save = async () => {
          let changes = false
          for (const { projectId, sectionId, started, current } of asked) {
            const b = await read(projectId)
            const on = () => !!b && current(b) && !stopped.has(projectId)
            // Stopped since, or turned on again somewhere else. Nobody needs to hear of it.
            if (!b || !on() || b.sectionId !== sectionId || !sameConnection(b, client))
              continue
            const problem = await sectionProblem(b).catch(() => true)
            // A second press must not drop a message in progress.
            if (!problem && sameReaders(b, client)) {
              saved.push(projectId)
              continue
            }
            const added = client.readers.filter((did) => !b.readers.includes(did))
            const joined = [...(b.joined ?? []), { id, at, readers: added }]
            const changed = {
              ...{ readers: client.readers, confirmed: { id, at } },
              joined: stillIn(joined, client.readers),
              started: Math.max(Date.now(), b.started + 1),
            }
            try {
              if (problem || b.started !== started) throw Error()
              if (!on()) continue
              await kv.set(key(projectId), { ...b, ...changed })
              if (!on()) continue
              notes.delete(projectId)
              saved.push(projectId)
              changes = true
            } catch {
              failed.push(projectId)
            }
          }
          return changes
        }
        const changes = await serialize(save)
        answer = { state: 'confirmed', ...(changes && { id }), saved, failed, next }
      }, account).catch((error) => {
        // It is there, whatever happens while the connection closes.
        if (!answer) throw error
      })
      changed()
      return answer!
    },
    waits,
    forget,
    // Returns the ID of the new section, by which the panel knows its own change. `agrees`
    // says that whoever turns it on has read what stays readable, and agrees to it.
    async enable(
      projectId: string,
      destination: Destination,
      policy: FilterPolicy = defaultPolicy,
      agrees = false,
      returns?: string,
    ) {
      let guarded: Current | undefined
      const current = () => !!guarded?.({ projectId, ...destination })
      // Another window, or somebody who stopped, may have been quicker.
      const free = async () => {
        if (!current() || (await read(projectId)) || !current()) throw Error()
      }
      // Not earlier, because sharing that is being stopped right now can be turned on again.
      await serialize(() => {
        guarded = guard(projectId)
        return free()
      })
      let id = ''
      await connect(async (client) => {
        if (!same(destination, client) || !current()) throw Error()
        const project = await bb.sdk.projects.get({ projectId })
        // Nobody sees a preview of what is shared later, so this comes first. Without it,
        // sharing stays off.
        if (await client.needsAgreement()) {
          if (!agrees) throw new AgreementNeeded(client.space)
          // Nobody agrees for a project that then doesn't share there.
          await free()
          await client.agree({ returns })
        }
        await serialize(async () => {
          await free()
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
          // If somebody stopped meanwhile, they delete it as soon as this has ended.
          if (!current()) throw Error()
          stopped.delete(projectId)
          notes.delete(projectId)
          id = section.id
          changed()
        })
      }, destination)
      return id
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
      const release = stops.end([projectId])
      stopped.add(projectId)
      const end = async () => {
        const b = await read(projectId)
        if (sectionId && b?.sectionId !== sectionId) {
          stopped.delete(projectId)
          throw Error()
        }
        if (b) gone.set(b.sectionId, b)
        await kv.delete(key(projectId))
        // Stopping never fails for want of this.
        if (b) await remember(b).catch(() => {})
        if (b) await forgetUnused(b).catch(() => {})
        notes.delete(projectId)
        changed()
      }
      return serialize(() =>
        end().then(
          () => release(),
          (error) => {
            // It is still on, or nobody knows.
            release('changed')
            throw error
          },
        ),
      )
    },
    // Turns sharing off for each account that isn't connected any more. Without `keep`, that is
    // all of them, and otherwise the caller has named them in `ends`.
    reset(keep?: (b: Destination) => boolean | Promise<boolean>) {
      const release = keep ? undefined : ends.end()
      return serialize(async () => {
        await forgetEach(await kv.list('share:'), async (id) => {
          const b = await kv.get<Binding>(id)
          if (b && (await keep?.(b))) return
          if (b) gone.set(b.sectionId, b)
          await kv.delete(id)
          if (!b) return
          notes.delete(b.projectId)
          await keepLosses(b)
        })
        release?.()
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
    // Which of the last messages weren't shared. The texts come from the thread itself, and
    // no receipt has them.
    async unshared(threadId: string, texts = false) {
      const thread = await threads.get({ threadId })
      const { projectId } = thread
      const sections: Source[] = [...(await endedSections()), ...(await stoppedSections())]
      for (const id of await kv.list('share:')) {
        const b = await kv.get<Binding>(id)
        if (b) sections.push(b)
      }
      const keys = sections.map((b) => sharedKey({ ...b, projectId }, threadId))
      const all = await receipts.of(new Set(keys))
      const replaced = await edits(threadId).catch(() => () => false)
      // Whoever moved it out of the section long ago needs no list of what stayed here.
      const since = (await sectionBinding(thread)) ? 0 : Date.now() - toldFor
      const written = all
        .filter((row) => !unmissed(row.reason) && row.updatedAt > since)
        // One receipt can count more than the message that was edited.
        .map((row) => ({
          ...row,
          count: (row.more ?? 0) + (replaced(row.request) ? 0 : 1),
        }))
        .filter((row) => row.count)
      const rows: {
        reason?: SkipReason
        count: number
        skippedAt: number
        request: number
      }[] = []
      let before: (typeof written)[number] | undefined
      for (const row of written.slice(0, lastMessages)) {
        const { reason, count, updatedAt: skippedAt, request } = row
        if (isLoss(row)) {
          if (before && isLoss(before) && before.reason === reason)
            rows.at(-1)!.count += count
          // bb refuses an answer in which a field is undefined.
          else rows.push({ ...(reason && { reason }), count, skippedAt, request })
        }
        before = row
      }
      // Somebody may have edited it since, or bb doesn't show it.
      async function inThread(request: number, reason?: SkipReason) {
        const [asked] = await threads.events.list({
          threadId,
          afterSeq: request - 1,
          types: ['client/turn/requested'],
          order: 'asc',
          limit: 1,
        })
        if (asked?.type !== 'client/turn/requested' || asked.seq !== request) return {}
        const words = async ({ seq, createdAt: at }: Asking) => {
          const { message } = await threads.message({ threadId, seq })
          const text = message.kind === 'conversation' ? shortly(message.text) : ''
          return text ? { at, text } : { at }
        }
        if (reason !== 'retried') return words(asked)
        // bb wrote that one, to go on after a failure. The person's is the first.
        const first = await original(threadId, asked).catch(() => undefined)
        const theirs = first && (await words(first).catch(() => undefined))
        return theirs ?? { at: asked.createdAt }
      }
      return {
        automatic: all.some((row) => row.reason === 'automatic'),
        rows: await Promise.all(
          rows.map(async ({ request, ...row }) => ({
            ...row,
            ...(texts && (await inThread(request, row.reason).catch(() => ({})))),
          })),
        ),
      }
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
    async list(client?: Standing) {
      const result = []
      // The ID of a return can stay the same if nothing was written in between.
      if (client && !client.writer) await forget(client)
      for (const id of await kv.list('share:')) {
        const b = await kv.get<Binding>(id)
        if (!b || id !== key(b.projectId)) continue
        const paused = await pause(b, client)
        const joined = stillIn(b.joined, b.readers)
        const asks =
          client && paused.paused === 'readers' && sameConnection(b, client)
            ? {
                started: b.started,
                added: client.readers.filter((did) => !b.readers.includes(did)),
                gone: b.readers.filter((did) => !client.readers.includes(did)),
                next: await next(client),
              }
            : undefined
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
          enabled: !!client && !paused.paused && same(b, client) && (await valid(b)),
          ...paused,
          ...(asks && { asks }),
          ...(b.confirmed && { confirmed: b.confirmed }),
          ...(joined.length && { joined }),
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
