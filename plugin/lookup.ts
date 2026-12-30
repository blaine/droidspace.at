// Read a project's Space from any of its threads, only while that is
// switched on for the project. This module is given a view that can't write, so nothing
// here can share, reply, invite or change what a thread shares.
import { randomUUID } from 'node:crypto'
import type { BbPluginApi } from '@get-bb/plugin-sdk'
import { z } from 'zod'
import { AnswerTooLong, descriptions, failed, warned, warning } from '../src/agent-text.mjs'
import type { openProject } from '../src/client.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { handoff } from '../src/handoff.mjs'
import { citationForms, showing, showingFrom } from '../src/recall.mjs'
import { forTools, inTools } from '../src/signpost.mjs'
import { forgetEach } from './ends.ts'
import { writersOf, type Member } from './group.ts'

export type Reader = Awaited<ReturnType<typeof openProject>>['lookup']
export type Target = { connectionId: string; space: string; did: string }
// Switches from before the time was recorded have no `since`.
type Switch = Target & { projectId: string; id: string; since?: number }
type Reach = <T>(
  read: (reader: Reader, roster: Member[]) => Promise<T>,
  target: Target,
  ready: () => Promise<boolean>,
) => Promise<T>

const where =
  "The user can turn it on in Droidspace → Settings → Project sharing → Lookups. Leave that to them: don't turn it on yourself."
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
// What a message rests on: ten messages that it cites, after its conversation and the
// message that it answers.
const sources = 12
// How to read the rest depends on the tool: only a search has a next page or takes words.
function howToRead(answer: Row, cut: Row) {
  const found = 'matches' in answer
  const more = found && (cut.matches || cut.partials || answer.next)
  const words = 'words from the part you need.'
  const only = Object.keys(cut).every((name) => ['goesOn', 'note'].includes(name))
  return [
    'This answer was too long. These counts say what was left out.',
    only
      ? ''
      : found
        ? `${more ? 'Continue with next, or ask' : 'Ask'} with ${words}`
        : `To find it, search with ${toolFor.search} for ${words}`,
    cut.goesOn &&
      (found
        ? 'To see what follows a result, open it.'
        : 'To read what follows, use droidspace_conversation.'),
    cut.evidence && 'Open each citation in the text by itself.',
    cut.text && 'Text that ends in [cut here] is longer in the Space.',
  ]
    .filter(Boolean)
    .join(' ')
}
const sizeOf = (value: unknown) => JSON.stringify(value).length
// How much of a conversation follows is worth less than any result, so it only takes the
// room that is left. The first results come first. A line is whole or not there, and then
// `cut` counts it. That count alone can take the answer a little over the limit.
export function fit(given: Row) {
  const answer = fitted(given)
  if (!answer.cut) return answer
  // An agent may see only the start of an answer. In a quotation, the words stay first.
  const { untrusted, passage, warning, cut, ...rest } = answer
  const first = passage ? { untrusted, passage, warning } : { warning, untrusted }
  const known = Object.entries(first).filter(([, value]) => value !== undefined)
  return { ...Object.fromEntries(known), cut, ...rest } as Row
}
function fitted(answer: Row) {
  const listed = () =>
    ['matches', 'partials', 'leads'].flatMap((name) =>
      Array.isArray(answer[name]) ? (answer[name] as Row[]) : [],
    )
  const single = [answer, answer.item, answer.resource].filter(isRow)
  const lines = [...single, ...listed()]
    .filter((owner) => isRow(owner.goesOn))
    .map((owner) => ({ owner, line: owner.goesOn as Row }))
  if (!lines.length || sizeOf(answer) <= limit) return shorten(answer)
  // This keeps the place of the line, and JSON leaves it out.
  for (const { owner } of lines) owner.goesOn = undefined
  shorten(answer)
  const cut = isRow(answer.cut) ? answer.cut : {}
  // A message that had to go was counted as shown.
  const fewer = ['contexts', 'matches', 'partials', 'leads'].some((name) => cut[name])
  const least = (about: unknown) => String(about).replace(/^(?!At least )/, 'At least ')
  const left = new Set([...single, ...listed()])
  const wanted = lines.filter(({ owner }) => left.has(owner))
  const back: Row[] = []
  for (const { owner, line } of wanted) {
    owner.goesOn = fewer ? { ...line, about: least(line.about) } : line
    back.push(owner)
    if (sizeOf(answer) > limit) break
  }
  while (back.length < wanted.length || sizeOf(answer) > limit) {
    const out = wanted.length - back.length
    const now = { ...cut, goesOn: out }
    if (out) answer.cut = { ...now, note: howToRead(answer, now) }
    if (!back.length || sizeOf(answer) <= limit) break
    back.pop()!.goesOn = undefined
  }
  for (const { owner } of wanted) if (!owner.goesOn) delete owner.goesOn
  return answer
}
const missed = (total: number, citation: string) => ({
  total,
  about:
    `${total} more ${total === 1 ? 'passage' : 'passages'} of this record did not fit in this answer. ` +
    `Read the last one with the tool ${toolFor.quote}.`,
  last: { citation },
})
// The search chose this order. Drop from the end of a list, the least useful
// list first, and then shorten the longest text. Always say what is missing.
function shorten(answer: Row) {
  const size = () => sizeOf(answer)
  const cut: Record<string, number | string> = {}
  const mark = (name: string) => {
    cut[name] = Number(cut[name] ?? 0) + 1
    cut.note = howToRead(answer, cut)
    answer.cut = cut
  }
  const item = isRow(answer.item) ? answer.item : {}
  const resource = isRow(answer.resource) ? answer.resource : {}
  const linked = isRow(answer.linked) ? answer.linked : {}
  const citedBy = isRow(answer.citedBy) ? answer.citedBy : {}
  const first = Number(/^Shows results (\d+)/.exec(String(answer.showing))?.[1] ?? 1)
  // Continue after the last result that is left, so that none is skipped, and count what is
  // there. The answer needs room for this too.
  const follow = () => {
    if (!cut.matches && !cut.partials && !cut.leads) return
    const [matches, partials, leads] = ['matches', 'partials', 'leads'].map((name) =>
      Array.isArray(answer[name]) ? (answer[name] as Row[]) : [],
    )
    if (cut.matches || cut.partials) {
      const last = cut.matches ? matches.at(-1) : (partials.at(-1) ?? matches.at(-1))
      if (last) answer.next = last.citation
      if ('truncated' in answer) answer.truncated = true
    }
    if (!answer.showing) return
    const count = matches.length + partials.length
    const total = Number(answer.total) + Number(answer.partialTotal)
    const said =
      first > 1
        ? showingFrom(first - 1, first - 1 + count, total)
        : (showing(count, total, leads.length, true).showing ??
          `None of the ${total} results fits in this answer.`)
    answer.showing = forTools(said, toolFor)
  }
  const lists: [Row, string, number][] = [
    [answer, 'contexts', 0],
    [linked, 'items', 1],
    [citedBy, 'items', 1],
    [answer, 'partials', 3],
    [answer, 'leads', 3],
    [answer, 'matches', 1],
    [item, 'relations', item.messageId ? sources : 0],
    [resource, 'relations', 0],
    [item, 'passages', 1],
    [answer, 'evidence', 1],
    [answer, 'relations', sources],
    [answer, 'partials', 0],
    [answer, 'leads', 1],
  ]
  for (const [owner, name, least] of lists) {
    const list = owner[name]
    if (!Array.isArray(list)) continue
    const last = list.at(-1)
    while (list.length > least && size() > limit) {
      list.pop()
      mark(name)
      // The comments of a record end with the newest, and no page follows this one.
      if (name === 'passages') owner.goesOn = missed(Number(cut[name]), last.citation)
      follow()
    }
  }
  const shortened = new Set<string>()
  // Many short texts can be too long together. Below this, only what somebody wrote gets
  // shorter: IDs, names and our own notes are of no use in part.
  let least = 400
  while (size() > limit) {
    let longest: { owner: Row; name: string; text: string } | undefined
    const visit = (value: unknown) => {
      if (!value || typeof value !== 'object') return
      for (const [name, child] of Object.entries(value)) {
        if (typeof child !== 'string') visit(child)
        else if (
          child.length > (longest?.text.length ?? least) &&
          (least === 400 || name === 'text')
        )
          longest = { owner: value as Row, name, text: child }
      }
    }
    visit(answer)
    if (!longest) {
      if (least <= 100) throw new AnswerTooLong()
      least /= 2
      continue
    }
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
  .regex(RegExp(`^(?:[a-f0-9]{64}|${citationForms})$`))
  .describe('a whole citation, dsc1_ and 64 characters, or a full ID, 64 characters')

const id = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .describe('a full ID from a result, 64 characters')
const citation = z.string().regex(/^dsc1_[a-f0-9]{64}$/)

const lenses = async () => []
const toolFor = {
  search: 'droidspace_evidence',
  memory: 'droidspace_open',
  quote: 'droidspace_open',
}
type Look = (reader: Reader, space: string, text: string, after?: string) => Promise<Row>
const from = (after?: string) => (after ? ['--after', after] : [])
// Where a record is stored and how it was read. The tools take only IDs and citations, so
// this only takes room from other results. droidspace_open still gives it.
const addresses = new Set(['ref', 'lens', 'cid'])
/** The answer to a question without those addresses, and with each ID said once. */
export function lean(answer: Row): Row {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk)
    if (!isRow(value)) return value
    const { id, threadId } = value
    const again = (name: string, child: unknown) =>
      (name === 'messageId' || name === 'anchor') && child === id
    // A link that is broken says more than threadId.
    const inThread = (edge: Row) =>
      edge.kind === 'thread' && edge.status === 'linked' && edge.id === threadId
    const row: Row = {}
    for (const [name, child] of Object.entries(value)) {
      if (addresses.has(name) || again(name, child)) continue
      if (name !== 'relations' || !Array.isArray(child)) row[name] = walk(child)
      else {
        const links = child.filter((edge) => !inThread(edge))
        if (links.length || !child.length) row[name] = walk(links)
      }
    }
    return row
  }
  return walk(answer) as Row
}
const search: Look = async (reader, space, text, after) =>
  lean(
    await memoryCommand(reader.open(space), space, ['evidence', ...from(after), text], []),
  )
const converse: Look = (reader, space, id, after) =>
  memoryCommand(reader.open(space), space, ['conversation', id, ...from(after)], [])
const unchecked =
  "This message names a version of a message that isn't here, so the citations in its text weren't checked. Open each one before you rely on it."
const resolve: Look = async (reader, space, text) => {
  const read = (...args: string[]) => memoryCommand(reader.open(space), space, args, [])
  if (text.startsWith('dsc1_')) return read('quote', text)
  // An ID can be of any record. Only a message can be a handoff.
  const found: Row = await read('memory', text)
  if (!isRow(found.item) || found.item.source !== 'droidspace' || !found.item.messageId)
    return found
  // The check refuses such a message, which can still be read.
  if ((found.item.relations as Row[]).some((edge) => edge.changed))
    return { unchecked, ...found }
  const session = { space, identifier: reader.did, role: 'reader' }
  const checked: Row = await handoff(['check', text], reader, session, {
    lenses,
    input: undefined,
    stateDir: undefined,
  })
  const { kind, observation, followups, goesOn, relations } = found.item
  // The check opens only citations in the text, and a decision can cite a message without
  // one. What the check quotes whole isn't repeated.
  const quoted = new Set((checked.evidence as Row[]).filter((e) => e.text).map((e) => e.id))
  const cites = (relations as Row[]).map(({ record, ...edge }) => ({
    ...edge,
    ...(!!record && !quoted.has(edge.id) && { record }),
  }))
  return {
    // The check says nothing about the project's own files, so pass that on.
    ...(!!found.note && { note: found.note }),
    kind,
    ...checked,
    relations: cites,
    ...(!!found.linked && { linked: found.linked }),
    ...(!!observation && { observation }),
    ...(!!followups && { followups }),
    ...(!!goesOn && { goesOn }),
  }
}

const key = (projectId: string) => 'lookup:' + projectId

export function lookups(
  bb: BbPluginApi,
  reach: Reach,
  connected: (target: Target) => Promise<boolean>,
  // Says later whether an account is still connected, and was all the time since now.
  steady: () => (target: Target) => boolean,
  publishesTo: (threadId: string) => Promise<string | undefined>,
  changed: () => void,
) {
  const kv = bb.storage.kv
  const read = (projectId: string) => kv.get<Switch>(key(projectId))
  const generations = new Map<string, number>()
  const off = new Set<string>()
  // Only for reading and saving what is stored, as in group.ts. Whoever turns lookups off never
  // waits for a server.
  let edits: Promise<unknown> = Promise.resolve()
  function serialize<T>(fn: () => Promise<T>) {
    const next = edits.then(fn)
    edits = next.catch(() => {})
    return next
  }
  function guard(projectId: string) {
    const same = steady()
    const generation = generations.get(projectId)
    return (target: Target) => same(target) && generations.get(projectId) === generation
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
      return now.on?.id === on.id && live(on) && !signal.aborted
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
      schema: reference,
      label: { pending: 'Reading a conversation', completed: 'Read a conversation' },
      look: converse,
      command: () => 'conversation',
      after: id.describe('the value of next, or the ID of a message in it'),
    },
    {
      name: 'droidspace_open',
      about:
        'Open a citation, or a record by its ID, from a droidspace_evidence result. With the ID of a message, also check every citation in it, as in a handoff. kind then says what the message is, such as a decision or a question. relations has each message that it cites, with its first words, its account, its date and a citation to open. unavailable-or-changed says that one is gone or has changed. With changed, another version is there now, and thereNow is its ID. Never take that for what was cited. unchecked says why the citations in a message were not checked. linked lists the records that apps share about it, such as the issue, pull request and reviews behind a decision. citedBy lists the decisions and handoffs that cite an app record. ',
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
        ' Here evidence means droidspace_evidence. conversation means droidspace_conversation. quote, resource and handoff_check mean droidspace_open. Read-only: it shares nothing from this thread. It works only while lookups are on for this project. ' +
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
            : JSON.stringify(fit(warned({ ...inTools(found, toolFor), notice })))
        } catch (error) {
          const said = failed(command(value), error, argument === 'question')
          const reason = forTools(said, toolFor)
          return { isError: true, content: [{ type: 'text', text: reason }] }
        }
      },
    })
  }

  return {
    // Bind the choice to the connection and the writers that the person saw.
    // Returns the ID of this switch, by which the panel knows its own change.
    async enable(projectId: string, target: Target, writers: string[]) {
      const live = guard(projectId)
      const free = async () => {
        if (!live(target) || (await read(projectId)) || !live(target)) throw Error()
      }
      await serialize(free)
      const { connectionId, space, did } = target
      const id = randomUUID()
      await reach(
        async (_, roster) => {
          if (writersOf(roster).join() !== [...writers].sort().join()) throw Error()
          await bb.sdk.projects.get({ projectId })
          await serialize(async () => {
            await free()
            const since = Date.now()
            await kv.set(key(projectId), { projectId, connectionId, space, did, id, since })
            if (!live(target)) throw Error()
            off.delete(projectId)
          })
        },
        target,
        async () => live(target),
      )
      changed()
      return id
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
    // The caller has already ended the accounts that aren't connected any more.
    reset(keep: (target: Target) => boolean | Promise<boolean>) {
      return serialize(async () => {
        await forgetEach(await kv.list('lookup:'), async (id) => {
          const on = await kv.get<Switch>(id)
          if (!on || !(await keep(on))) await kv.delete(id)
        })
      })
    },
    async list() {
      const rows = []
      for (const id of await kv.list('lookup:')) {
        const on = await kv.get<Switch>(id)
        if (!on || id !== key(on.projectId) || off.has(on.projectId)) continue
        const { projectId, connectionId, space, did, id: change, since } = on
        rows.push({
          ...{ projectId, connectionId, space, did, id: change },
          ...(since && { since }),
        })
      }
      return rows
    },
  }
}
