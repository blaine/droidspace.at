import { cidForLex } from '@atproto/lex-cbor'
import { connect } from './transport.mjs'
import { canPublish, restore } from './profile.mjs'
import { collectionsFor } from './namespace.mjs'
import { identity, recordId, reconstruct, ref } from './model.mjs'
import { absent } from './left-out.mjs'
import { UsageError } from './refusal.mjs'

const maxTimestamp = Date.parse('9999-12-31T23:59:59.999Z')

/**
 * Where a Space's server should report changes. `current` is asked for each
 * credential. The server then either accepts it or bb continues without it.
 * @typedef {{ current(): { endpoint: string, token: string } | undefined,
 *   confirmed(): void, refused(): void }} Registration
 */

// A trusted binding is chosen locally. No remote record supplies a bb thread ID.
/** @param {Registration} [registration] */
export function bindProject(
  connection,
  space,
  cache = undefined,
  registration = undefined,
) {
  const [threads, messages] = collectionsFor(space)
  const repo = connection.did
  const api = connection.open(space, cache, registration)
  const state = () => api.snapshot()
  return {
    did: repo,
    space,
    state,
    members: api.members,
    registration: api.registration,
    publish: api.publish,
    grant: api.grant,
    remove: api.remove,
    close: () => connection.close?.(),
    // For lookups from a thread that shares nothing. It has no way to write, and
    // takes no probe, which would name a local thread.
    lookup: Object.freeze({
      did: repo,
      /** @param {string} target */
      open(target) {
        if (target !== space) throw Error('Unexpected Space')
        return Object.freeze({
          snapshot: () => api.snapshot(),
          snapshotWithCollections: (schemas, discover = undefined) =>
            api.snapshotWithCollections(schemas, discover),
        })
      },
    }),
    /** @param {{threadKey: string, turnKeys: string[]}} [probe] */
    async history(probe = undefined) {
      const { snapshot, omitted, unavailable, discovery } = await api.snapshot(probe)
      return {
        ...snapshot,
        ...(omitted && { omitted }),
        ...(unavailable && { unavailable }),
        ...(discovery && { discovery }),
      }
    },
    /**
     * @param {{ threadKey: string, turnKey: string, title: string, prompt: string,
     *   reply: string, promptCreatedAt?: number, replyCreatedAt?: number,
     *   expectedThreadRevision?: string | null }} draft Both times are epoch milliseconds.
     */
    async append(
      {
        threadKey,
        turnKey,
        title,
        prompt,
        reply,
        promptCreatedAt,
        replyCreatedAt,
        expectedThreadRevision = undefined,
      },
      allowed,
    ) {
      if (typeof allowed !== 'function') throw Error('Explicit sharing approval required')
      if (typeof turnKey !== 'string' || turnKey.length > 500)
        throw Error('Invalid turn key')
      const timed = promptCreatedAt !== undefined || replyCreatedAt !== undefined
      if (
        timed &&
        (![promptCreatedAt, replyCreatedAt].every(
          (ms) => Number.isSafeInteger(ms) && ms >= 0 && ms <= maxTimestamp,
        ) ||
          replyCreatedAt < promptCreatedAt)
      )
        throw Error('Invalid exchange timestamps')
      const view = await state()
      const { snapshot, revisions } = view
      const index = new Map(
        snapshot.records.map((row) => [identity(ref(space, row)), row.value]),
      )
      const thread = { space, repo, collection: threads, rkey: threadKey }
      const unchanged = (map) =>
        expectedThreadRevision === undefined ||
        (map.get(identity(thread)) ?? null) === expectedThreadRevision
      if (!unchanged(revisions)) throw Error('Thread changed since preview')
      const question = { space, repo, collection: messages, rkey: turnKey + ':q' }
      const response = { ...question, rkey: turnKey + ':r' }
      // A record of ours that is left out still holds its key.
      for (const own of [thread, question, response]) {
        const reason = absent(view, { id: recordId(own), repo })
        if (reason) throw reason
      }
      const prior = index.get(identity(question)),
        answer = index.get(identity(response))
      if (prior || answer) {
        if (
          prior?.text === prompt &&
          answer?.text === reply &&
          prior?.speaker === 'user' &&
          answer?.speaker === 'assistant' &&
          identity(prior.thread) === identity(thread) &&
          identity(answer.thread) === identity(thread) &&
          answer.replyTo &&
          identity(answer.replyTo) === identity(question)
        )
          return { created: false, thread, question, response }
        throw new UsageError('Turn key already used for another exchange')
      }
      const createdAt = new Date(timed ? promptCreatedAt : Date.now()).toISOString()
      const rows = []
      if (!index.has(identity(thread)))
        rows.push({
          repo,
          collection: threads,
          rkey: threadKey,
          value: { $type: threads, title, createdAt },
        })
      const common = { $type: messages, thread, createdAt, kind: 'exchange' }
      const user = { ...common, speaker: 'user', text: prompt }
      const assistant = {
        ...common,
        createdAt: timed ? new Date(replyCreatedAt).toISOString() : createdAt,
        speaker: 'assistant',
        text: reply,
        replyTo: question,
      }
      rows.push(
        { repo, collection: messages, rkey: question.rkey, value: user },
        { repo, collection: messages, rkey: response.rkey, value: assistant },
      )
      reconstruct({ space, records: [...snapshot.records, ...rows] })
      assistant.replyTo = { ...question, cid: (await cidForLex(user)).toString() }
      await api.publish(rows, (members, projected) => {
        if (index.has(identity(thread)) && !unchanged(projected.revisions)) return false
        return allowed(members)
      })
      return { created: true, thread, question, response }
    },
  }
}

/**
 * @param {{ profile: string, identifier: string, space: string }} config
 * @param {{ cache?: ReturnType<typeof import('./cache.mjs').snapshotCache>,
 *   registration?: Registration }} [options]
 */
export async function openProject(config, { cache, registration } = {}) {
  const session = await restore(config.profile)
  if (session.identifier !== config.identifier || session.space !== config.space)
    throw Error('OAuth profile does not match the local account and Space binding')
  const publishes = canPublish(session.role)
  const connection = await connect({ agent: session.agent })
  try {
    return {
      ...bindProject(connection, config.space, cache, registration),
      canPublish: publishes,
      canManage:
        session.role === 'owner' && config.identifier === config.space.split('/')[1],
    }
  } catch (error) {
    await connection.close()
    throw error
  }
}
