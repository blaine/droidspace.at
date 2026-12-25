// Read a project's Space from any of its threads, only while a person has
// switched that on. This module is given a view that can't write, so nothing
// here can share, reply, invite or change what a thread shares.
import { randomUUID } from 'node:crypto'
import type { BbPluginApi } from '@get-bb/plugin-sdk'
import { z } from 'zod'
import { descriptions, failed, warned, warning } from '../src/agent-text.mjs'
import type { openProject } from '../src/client.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { handoff } from '../src/handoff.mjs'
import { writersOf, type Member } from './group.ts'

export type Reader = Awaited<ReturnType<typeof openProject>>['lookup']
export type Target = { connectionId: string; space: string; did: string }
type Switch = Target & { projectId: string; id: string }
type Reach = <T>(
  read: (reader: Reader, roster: Member[]) => Promise<T>,
  target: Target,
  ready: () => Promise<boolean>,
) => Promise<T>

const where =
  "Anyone who uses this bb server can turn it on in Droidspace → Settings → Project sharing → Lookups. An agent can't."
const never =
  'Looking things up in a Space is off for this project. Nothing was read, and no request was made to the Space. ' +
  where
const stopped =
  'Looking things up in a Space is now off for this project, so this call returns nothing. ' +
  where
const outside = 'This thread is not in this project, so this call returns nothing.'
const elsewhere =
  "This thread shares to a different Space than the one this project looks things up in. Its replies would reach that Space's readers, so this call returns nothing."
const notice =
  'Read-only. This lookup sent nothing from this thread to the Space, and did not change what this thread shares.'

// Leave room for the rest of a conversation in an agent's context.
const limit = 24000
type Row = Record<string, unknown>
const isRow = (value: unknown): value is Row =>
  !!value && typeof value === 'object' && !Array.isArray(value)
// The search chose this order. Drop from the end of a list, the least useful
// list first, and then shorten the longest text. Always say what is missing.
export function fit(answer: Row) {
  const size = () => JSON.stringify(answer).length
  const cut: Record<string, number | string> = {}
  const mark = (name: string) => {
    cut[name] = Number(cut[name] ?? 0) + 1
    cut.note =
      'This answer was too long. These counts say what was left out. Ask with words from the part you need, or continue with next. Text that ends in [cut here] is longer in the Space.'
    answer.cut = cut
  }
  const item = isRow(answer.item) ? answer.item : {}
  const resource = isRow(answer.resource) ? answer.resource : {}
  const linked = isRow(answer.linked) ? answer.linked : {}
  const lists: [Row, string, number][] = [
    [answer, 'contexts', 0],
    [linked, 'items', 1],
    [answer, 'partials', 3],
    [answer, 'leads', 3],
    [answer, 'matches', 1],
    [item, 'relations', 0],
    [resource, 'relations', 0],
    [item, 'passages', 1],
    [answer, 'evidence', 1],
    [answer, 'partials', 0],
    [answer, 'leads', 1],
  ]
  for (const [owner, name, least] of lists) {
    const list = owner[name]
    if (!Array.isArray(list)) continue
    while (list.length > least && size() > limit) {
      list.pop()
      mark(name)
    }
  }
  // Continue after the last result that is left, so that none is skipped.
  if (cut.matches || cut.partials) {
    const rows = [answer.matches, answer.partials].map((l) => (Array.isArray(l) ? l : []))
    const last = cut.matches ? rows[0].at(-1) : (rows[1].at(-1) ?? rows[0].at(-1))
    if (last) answer.next = last.citation
  }
  const shortened = new Set<string>()
  while (size() > limit) {
    let longest: { owner: Row; name: string; text: string } | undefined
    const visit = (value: unknown) => {
      if (!value || typeof value !== 'object') return
      for (const [name, child] of Object.entries(value)) {
        if (typeof child !== 'string') visit(child)
        else if (child.length > (longest?.text.length ?? 400))
          longest = { owner: value as Row, name, text: child }
      }
    }
    visit(answer)
    if (!longest) throw Error('Answer too large')
    const { owner, name, text } = longest
    // Never leave half of a character.
    const half = text.slice(0, Math.floor(text.length / 2)).replace(/[\uD800-\uDBFF]$/, '')
    const kept = half + ' [cut here]'
    owner[name] = kept
    // Halving the same text again is still one shortened text.
    if (!shortened.delete(text)) mark('text')
    shortened.add(kept)
  }
  return answer
}

export const question = z
  .string()
  .min(1)
  .max(512)
  .regex(/\S/)
  .describe('text of 1 to 512 characters')
export const reference = z
  .string()
  .regex(/^(?:dsc1_)?[a-f0-9]{64}$/)
  .describe('a whole citation, dsc1_ and 64 characters, or a full ID, 64 characters')

const id = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .describe('a full ID from a result, 64 characters')
const citation = z.string().regex(/^dsc1_[a-f0-9]{64}$/)

const lenses = async () => []
type Look = (reader: Reader, space: string, text: string, after?: string) => Promise<Row>
const from = (after?: string) => (after ? ['--after', after] : [])
const search: Look = (reader, space, text, after) =>
  memoryCommand(reader.open(space), space, ['evidence', ...from(after), text], [])
const converse: Look = (reader, space, id, after) =>
  memoryCommand(reader.open(space), space, ['conversation', id, ...from(after)], [])
const resolve: Look = async (reader, space, text) => {
  const read = (...args: string[]) => memoryCommand(reader.open(space), space, args, [])
  if (text.startsWith('dsc1_')) return read('quote', text)
  // An ID can be of any record. Only a message can be a handoff.
  const found: Row = await read('memory', text)
  if (!isRow(found.item) || found.item.source !== 'droidspace' || !found.item.messageId)
    return found
  const session = { space, identifier: reader.did, role: 'reader' }
  const checked: Row = await handoff(['check', text], reader, session, {
    lenses,
    input: undefined,
    stateDir: undefined,
  })
  const { observation, followups } = found.item
  return {
    ...checked,
    ...(!!found.linked && { linked: found.linked }),
    ...(!!observation && { observation }),
    ...(!!followups && { followups }),
  }
}

const key = (projectId: string) => 'lookup:' + projectId

export function lookups(
  bb: BbPluginApi,
  reach: Reach,
  connected: (target: Target) => Promise<boolean>,
  // Says later whether the connections are still the ones there are now.
  steady: () => () => boolean,
  publishesTo: (threadId: string) => Promise<string | undefined>,
  changed: () => void,
) {
  const kv = bb.storage.kv
  const read = (projectId: string) => kv.get<Switch>(key(projectId))
  const generations = new Map<string, number>()
  const off = new Set<string>()
  let epoch = 0
  let resetting = false
  let edits: Promise<unknown> = Promise.resolve()
  function serialize<T>(fn: () => Promise<T>) {
    const next = edits.then(fn)
    edits = next.catch(() => {})
    return next
  }
  function guard(projectId: string) {
    const same = steady()
    const generation = generations.get(projectId)
    return () => same() && !resetting && generations.get(projectId) === generation
  }
  // Every condition of a lookup, from local state only.
  async function permitted(projectId: string, threadId: string) {
    const on = await read(projectId)
    if (!on || off.has(projectId) || !(await connected(on))) return { refused: never }
    const thread = await bb.sdk.threads.get({ threadId }).catch(() => undefined)
    if (thread?.id !== threadId || thread.projectId !== projectId || thread.deletedAt)
      return { refused: outside }
    const shares = await publishesTo(threadId)
    if (shares && shares !== on.space) return { refused: elsewhere }
    return { on }
  }

  async function run(
    projectId: string,
    threadId: string,
    signal: AbortSignal,
    look: Look,
    text: string,
    after?: string,
  ): Promise<Row | string> {
    const live = guard(projectId)
    const { on, refused } = await permitted(projectId, threadId)
    if (!on) return refused
    let late: string | undefined
    const still = async () => {
      const now = await permitted(projectId, threadId)
      late = now.refused === never ? stopped : now.refused
      return now.on?.id === on.id && live() && !signal.aborted
    }
    let found: Row
    try {
      found = await reach((reader) => look(reader, on.space, text, after), on, still)
    } catch (error) {
      // What changed explains the failure better than the failure does.
      await still()
      if (late) return late
      throw error
    }
    if (await still()) return found
    if (late) return late
    throw Error('Changed during the call')
  }

  const tools = [
    {
      name: 'droidspace_evidence',
      about:
        "Search this project's Space, or ask it a question, from any thread of the project. ",
      text: descriptions.evidence,
      argument: 'question',
      schema: question,
      label: { pending: 'Looking in the Space', completed: 'Looked in the Space' },
      look: search,
      command: () => 'evidence',
      after: citation.describe('the value of next from the same question'),
    },
    {
      name: 'droidspace_conversation',
      about: 'Read what was said before and after a droidspace_evidence result. ',
      text: descriptions.conversation,
      argument: 'id',
      schema: id,
      label: { pending: 'Reading a conversation', completed: 'Read a conversation' },
      look: converse,
      command: () => 'conversation',
      after: id.describe('the value of next, or the ID of a message in it'),
    },
    {
      name: 'droidspace_open',
      about:
        'Open a citation, or a record by its ID, from a droidspace_evidence result. With the ID of a message, also check every citation in it, as in a handoff. linked lists the records that apps share about it, such as the issue, pull request and reviews behind a decision. ',
      text: descriptions.quote + ' ' + descriptions.handoff_check,
      argument: 'reference',
      schema: reference,
      label: { pending: 'Opening a citation', completed: 'Opened a citation' },
      look: resolve,
      command: (text: string) => (text.startsWith('dsc1_') ? 'open_citation' : 'open_id'),
    },
  ]
  for (const tool of tools) {
    const { name, about, text, argument, schema, label, look, command, after } = tool
    bb.agents.registerTool({
      name,
      description:
        about +
        text +
        ' Here evidence means droidspace_evidence. conversation means droidspace_conversation. quote, resource and handoff_check mean droidspace_open. Read-only: it shares nothing from this thread. It works only if a person turned lookups on for this project. ' +
        warning,
      presentation: { label },
      parameters: z.strictObject({
        [argument]: schema,
        ...(after && { after: after.optional() }),
      }),
      async execute(input, { projectId, threadId, signal }) {
        const value = (input as Record<string, string>)[argument]
        try {
          const found = await run(
            projectId,
            threadId,
            signal,
            look,
            value,
            input.after as string | undefined,
          )
          return typeof found === 'string'
            ? found
            : JSON.stringify(fit(warned({ ...found, notice })))
        } catch (error) {
          const reason = failed(command(value), error, argument === 'question')
          return { isError: true, content: [{ type: 'text', text: reason }] }
        }
      },
    })
  }

  return {
    // Bind the choice to the connection and the writers that the person saw.
    enable(projectId: string, target: Target, writers: string[]) {
      const live = guard(projectId)
      return serialize(async () => {
        if (await read(projectId)) throw Error()
        const { connectionId, space, did } = target
        await reach(
          async (_, roster) => {
            if (writersOf(roster).join() !== [...writers].sort().join()) throw Error()
            await bb.sdk.projects.get({ projectId })
            if (!live()) throw Error()
            const id = randomUUID()
            await kv.set(key(projectId), { projectId, connectionId, space, did, id })
            if (!live()) throw Error()
            off.delete(projectId)
          },
          target,
          async () => live(),
        )
        changed()
      })
    },
    disable(projectId: string) {
      // Stop running calls before waiting for storage.
      generations.set(projectId, (generations.get(projectId) ?? 0) + 1)
      off.add(projectId)
      return serialize(async () => {
        await kv.delete(key(projectId))
        changed()
      })
    },
    reset(keep: (target: Target) => boolean | Promise<boolean>) {
      const revision = ++epoch
      resetting = true
      return serialize(async () => {
        for (const id of await kv.list('lookup:')) {
          const on = await kv.get<Switch>(id)
          if (!on || !(await keep(on))) await kv.delete(id)
        }
        if (revision === epoch) resetting = false
      })
    },
    async list() {
      const rows = []
      for (const id of await kv.list('lookup:')) {
        const on = await kv.get<Switch>(id)
        if (!on || id !== key(on.projectId) || off.has(on.projectId)) continue
        const { projectId, connectionId, space, did } = on
        rows.push({ projectId, connectionId, space, did })
      }
      return rows
    },
  }
}
