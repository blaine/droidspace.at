import { collectionsFor } from '../src/namespace.mjs'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { AgreementNeeded } from '../src/agreement.mjs'
import { withShare } from '../src/coming-back.mjs'
import { recordId, runAction } from '../src/collaboration.mjs'
import { identity, ref } from '../src/model.mjs'
import { cameLater } from '../src/recall.mjs'
import { formerWriters, silentWriters } from '../src/left-out.mjs'
import { isRefusal, mayHaveWritten, NoCitation } from '../src/refusal.mjs'
import { noRoom } from '../src/room.mjs'
import { checkedText } from './excerpt.ts'
import { SkipError } from './skip-reason.ts'
import type { openProject } from '../src/client.mjs'

const token = z.string().min(1).max(2048)
const did = token.regex(/^did:[^\s]+$/)
const place = z.strictObject({
  space: token,
  repo: did,
  collection: z.enum([
    'at.droidspace.project.thread',
    'at.droidspace.project.message',
    'at.droidspace.project.gitLink',
    'app.getbb.project.thread',
    'app.getbb.project.message',
    'app.getbb.project.gitLink',
  ]),
  rkey: token,
})
const base = { me: did, target: place }
const draft = {
  ...base,
  text: z.string().min(1).max(16384),
  approval: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
}
export const request = z.discriminatedUnion('action', [
  z.strictObject({ ...base, action: z.literal('read') }),
  z.strictObject({ ...draft, action: z.literal('ask'), to: did }),
  z.strictObject({ ...draft, action: z.literal('reply') }),
  z.strictObject({
    ...{ ...draft, action: z.literal('decision') },
    // What it cites. The target only says where the form is, and it can be left out here.
    citations: z.array(place).min(1).max(10).optional(),
  }),
])

type Project = Awaited<ReturnType<typeof openProject>>

const stops = {
  changed: 'Something changed since your preview. Nothing was shared.',
  later: 'A later message arrived since your preview. Nothing was shared.',
  expired: 'This preview is too old. Nothing was shared.',
  secret: 'This looks like a password or key. Nothing was shared.',
  // The limits of checkedText.
  'too-long':
    'This is too long. The limit is 4,096 characters and 16,384 bytes. Nothing was shared.',
  'cut-citation':
    'A citation in your text is cut short. Take it out, or put in the whole one, with 64 characters after dsc1_. Nothing was shared.',
  unchecked: 'The Space could not be checked. Nothing was shared.',
}
// Only while it is certain that this request has sent nothing. Any other error leaves open
// whether something was shared.
export class Stopped extends Error {
  readonly reason: keyof typeof stops
  constructor(reason: keyof typeof stops) {
    super(stops[reason])
    this.reason = reason
  }
}

type Row = { repo: string; collection: string; rkey: string; value: any }
type View = {
  snapshot: { records: Row[] }
  revisions: Map<string, string>
  excluded?: { repo: string; collection?: string }[]
}
// What the preview of a decision showed of the messages after its sources.
type Seen = { mentions: string[]; missing: string[] }
// The panel gets only so many, and the number of all.
const listed = 50
function later(space: string, view: View, sources: object[], without: Row[] = []) {
  const own = new Set(without.map((row) => recordId(ref(space, row))))
  const rows = view.snapshot.records
    .map((row) => ({ ...ref(space, row), value: row.value }))
    .filter((row) => !own.has(recordId(row)))
  const found = cameLater(rows, sources, recordId)
  if (!found) return
  const { cited, mentions, direct, next } = found
  const titles = new Map(rows.map((row) => [recordId(row), row.value.title]))
  // A bad record isn't a writer whose messages are missing. Whoever can no longer share has
  // written nothing since, and keptWriters says if what they shared can't be read.
  const silent = new Set(silentWriters(view))
  const missing = (view.excluded ?? [])
    .filter((r) => !r.collection && !silent.has(r.repo))
    .map((r) => r.repo)
  const seen: Seen = {
    mentions: mentions.map(
      (row: Row & { space: string }) => recordId(row) + view.revisions.get(identity(row)),
    ),
    missing,
  }
  return {
    seen,
    cited: cited.map((row: Row & { space: string }) => recordId(row)),
    thread: recordId(cited[0].value.thread),
    later: {
      total: mentions.length,
      through: mentions.length > direct,
      items: mentions.slice(0, listed).map(({ value, ...at }: Row) => ({
        ref: at,
        createdAt: value.createdAt,
        text: value.text,
        title: titles.get(recordId(value.thread)),
      })),
      missing: missing.length > 0,
    },
    ...(next.length && {
      goesOn: {
        total: next.length,
        last: next.at(-1).value.createdAt,
        next: ref(space, next[0]),
      },
    }),
  }
}
// A writer who can't be read now may have shared something that nobody here sees. So that
// is a change, unless the preview said already that messages can be missing.
export function difference(before: Seen, now?: Seen) {
  // One writer can share very many of them.
  const shown = new Set(before.mentions)
  if (now?.mentions.some((id) => !shown.has(id))) return 'later'
  const same =
    now?.mentions.length === before.mentions.length &&
    now.missing.every((repo) => before.missing.includes(repo))
  return same ? undefined : 'changed'
}

// Keep only review identifiers, never drafts. The CLI checks the digest
// against a fresh snapshot and roster again at confirmation time.
export function conversationActions() {
  // `returns` is which return of hidden records the preview told of.
  type Pending = { until: number; approval: string; seen?: Seen; returns?: string }
  const pending = new Map<string, Pending>()
  return async (
    raw: unknown,
    project: Project,
    writer: boolean,
    connection: string,
    current: () => Promise<boolean>,
  ) => {
    const r = request.parse(raw)
    if (project.space !== r.target.space || project.did !== r.me || !(await current()))
      throw Error()
    const id = recordId(r.target)
    const key = (approval: string) => JSON.stringify([connection, id, approval])
    const approval = r.action === 'read' ? undefined : r.approval
    const review = approval ? pending.get(key(approval)) : undefined
    if (approval) {
      // Nobody can say what became of one that was used before, or came from elsewhere.
      if (!review) throw Error()
      pending.delete(key(approval))
      if (review.until <= Date.now()) throw new Stopped('expired')
    }
    const sources = r.action === 'decision' ? (r.citations ?? [r.target]) : []
    // Set by the last check before the write.
    let sent = false
    let stopped: keyof typeof stops | undefined
    try {
      return await perform()
    } catch (error) {
      if (
        error instanceof SkipError &&
        (error.reason === 'secret' || error.reason === 'too-long')
      )
        throw new Stopped(error.reason)
      if (error instanceof NoCitation) throw new Stopped('cut-citation')
      // Every attempt asks for this before it sends anything. If this sign-in can save the
      // agreement, the next preview shows the text. Another one needs the page for that.
      if (error instanceof AgreementNeeded)
        throw approval && project.mayAgree ? new Stopped('changed') : error
      if (!approval || sent || mayHaveWritten(error) || noRoom(error)) throw error
      throw new Stopped(stopped ?? (isRefusal(error) ? 'changed' : 'unchecked'))
    }
    async function perform() {
      const state = await project.state()
      const api = {
        ...project,
        state: async () => state,
        publish: (
          rows: Row[],
          allow: (roster: unknown, view: View) => Promise<boolean>,
          options: { agrees: boolean },
        ) => {
          // A second attempt means that the one before was not sent.
          const allowed = async (roster: unknown, view: View) => {
            sent = false
            stopped = undefined
            if (review?.seen)
              stopped = difference(
                review.seen,
                later(project.space, view, sources, rows)?.seen,
              )
            if (!stopped && !((await allow(roster, view)) && (await current())))
              stopped = 'changed'
            return (sent = !stopped)
          }
          const returns = review?.returns
          return project.publish(rows, allowed, { ...options, returns })
        },
      }
      const read = async () => runAction(['read', id], api)
      if (r.action === 'read') {
        const result = await read()
        if (!(await current())) throw Error()
        return result
      }
      if (!writer || (r.action === 'ask' && r.to === r.me)) throw Error()
      const text = checkedText(r.text)
      // Hidden records of this account that this share makes readable again. The write
      // refuses unless the preview said so, also if it is only true since then.
      const returns = state.returning?.id
      if (state.returning && !returns) throw new Stopped('unchecked')
      const [, message] = collectionsFor(project.space)
      const deciding = r.action === 'decision'
      const after = deciding ? later(project.space, state, sources) : undefined
      const args = ['reply', id]
      if (deciding) {
        if (review?.seen) stopped = difference(review.seen, after?.seen)
        // Each one is there, once, and all are messages of the same conversation. They go
        // in its order, or the same choice made in another order would be a second record.
        if (stopped || !after || after.cited.length !== sources.length) throw Error()
        args.splice(0, 2, 'decision', after.thread, ...after.cited)
      } else if (r.action === 'ask') {
        const result = await read()
        if (!('item' in result) || !result.item) throw Error()
        const source = result.item
        const thread =
          source.kind === 'thread' ? id : 'threadId' in source ? source.threadId : null
        if (!thread) throw Error()
        args.splice(0, 2, 'ask', thread, r.to)
        if (r.target.collection === message) args.push(id)
      }
      if (review) args.push('--approve', review.approval)
      const { mayAgree } = project
      const result = await runAction(args, api, { input: async () => text, mayAgree })
      if (!(await current())) throw Error()
      if (!('approval' in result) || !result.approval) return result
      // The key of the record comes from what it says, its source and its readers. So a
      // repeat finds it, although the record itself is a later message then. What came
      // after the source counts here only.
      const { seen, later: mentions, goesOn } = after ?? {}
      const more = [...(seen ? [seen] : []), ...(returns ? [{ returns }] : [])]
      const token = more.length
        ? createHash('sha256')
            .update(JSON.stringify([result.approval, ...more]))
            .digest('hex')
        : result.approval
      if (pending.size >= 128) pending.delete(pending.keys().next().value!)
      pending.set(key(token), {
        ...{ until: Date.now() + 300000, approval: result.approval },
        ...(seen && { seen }),
        ...(returns && { returns }),
      })
      // They may have corrected the source, and nobody gets to see that. It lasts, so it
      // doesn't void anything.
      const { formerWriters: gone } = deciding ? formerWriters(state) : {}
      return {
        ...result,
        ...(mentions && { later: mentions }),
        ...(goesOn && { goesOn }),
        ...(returns && { comesBack: { about: withShare } }),
        ...(gone && { formerWriters: { total: gone.total, about: gone.about } }),
        approval: token,
      }
    }
  }
}
