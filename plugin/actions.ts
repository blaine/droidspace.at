import { collectionsFor } from '../src/namespace.mjs'
import { z } from 'zod'
import { recordId, runAction } from '../src/collaboration.mjs'
import { checkedText } from './excerpt.ts'
import type { openProject } from '../src/client.mjs'

const token = z.string().min(1).max(2048)
const did = token.regex(/^did:[^\s]+$/)
const base = {
  me: did,
  target: z.strictObject({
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
  }),
}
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
])

type Project = Awaited<ReturnType<typeof openProject>>

// Keep only review identifiers, never drafts. The CLI checks the digest
// against a fresh snapshot and roster again at confirmation time.
export function conversationActions() {
  const pending = new Map<string, number>()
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
    const state = await project.state()
    const api = {
      ...project,
      state: async () => state,
      publish: (rows: unknown[], allow: (...args: unknown[]) => Promise<boolean>) =>
        project.publish(
          rows,
          async (...args: unknown[]) => (await allow(...args)) && (await current()),
        ),
    }
    const read = async () => runAction(['read', id], api)
    if (r.action === 'read') {
      const result = await read()
      if (!(await current())) throw Error()
      return result
    }
    if (!writer || (r.action === 'ask' && r.to === r.me)) throw Error()
    const text = checkedText(r.text)
    const key = (approval: string) => JSON.stringify([connection, id, approval])
    const args = ['reply', id]
    if (r.action === 'ask') {
      const result = await read()
      if (!('item' in result) || !result.item) throw Error()
      const source = result.item
      const thread =
        source.kind === 'thread' ? id : 'threadId' in source ? source.threadId : null
      if (!thread) throw Error()
      args.splice(0, 2, 'ask', thread, r.to)
      if (r.target.collection === collectionsFor(project.space)[1]) args.push(id)
    }
    if (r.approval) {
      const review = key(r.approval)
      const until = pending.get(review)
      pending.delete(review)
      if (!until || until <= Date.now()) throw Error()
      args.push('--approve', r.approval)
    }
    const result = await runAction(args, api, { input: async () => text })
    if (!(await current())) throw Error()
    if ('approval' in result && result.approval) {
      if (pending.size >= 128) pending.delete(pending.keys().next().value!)
      pending.set(key(result.approval), Date.now() + 300000)
    }
    return result
  }
}
