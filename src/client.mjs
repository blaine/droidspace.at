import { cidForLex } from '@atproto/lex-cbor'
import { connect } from './transport.mjs'
import { canPublish, mayAgree, restore } from './profile.mjs'
import { collectionsFor } from './namespace.mjs'
import { identity, recordId, reconstruct, ref } from './model.mjs'
import {
  cannotShare,
  formerWriters,
  keptWriters,
  requireKey,
  silentWriters,
} from './left-out.mjs'
import { UsageError } from './refusal.mjs'

const maxTimestamp = Date.parse('9999-12-31T23:59:59.999Z')

/**
 * Where a Space's server should report changes. `current` is asked for each
 * credential. The server then either accepts it or bb continues without it.
 * @typedef {{ current(): { endpoint: string, token: string } | undefined,
 *   confirmed(): void, refused(): void }} Registration
 */

/**
 * Whether this account already shared this very exchange under its keys. Anything else
 * that has one of them is refused. A preview asks this too, and `append` asks it again.
 * @param {{ threadKey: string, turnKey: string, prompt: string, reply: string }} exchange
 */
export function alreadyShared(view, { space, repo }, exchange) {
  const { threadKey, turnKey, prompt, reply } = exchange
  const [threads, messages] = collectionsFor(space)
  const thread = { space, repo, collection: threads, rkey: threadKey }
  const question = { space, repo, collection: messages, rkey: turnKey + ':q' }
  const response = { ...question, rkey: turnKey + ':r' }
  // A record of ours that is left out still holds its key.
  for (const own of [thread, question, response])
    requireKey(view, { id: recordId(own), repo })
  const under = (target) =>
    view.snapshot.records.find((row) => identity(ref(space, row)) === identity(target))
      ?.value
  const [prior, answer] = [under(question), under(response)]
  if (!prior && !answer) return false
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
    return true
  throw new UsageError(
    'Turn key already used for another exchange. Nothing was shared. Choose a new turn key.',
  )
}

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
  const state = (options = undefined) => api.snapshot(undefined, options)
  return {
    did: repo,
    space,
    state,
    members: api.members,
    registration: api.registration,
    publish: api.publish,
    requireRoom: api.requireRoom,
    ownAgreement: api.ownAgreement,
    agree: api.agree,
    grant: api.grant,
    remove: api.remove,
    standing: api.standing,
    membersAnd: api.membersAnd,
    ownerCatalog: api.ownerCatalog,
    returning: api.returning,
    keepable: api.keepable,
    store: api.store,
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
          async snapshotWithCollections(schemas, discover = undefined, options = {}) {
            const { making } = options
            const more = making === undefined ? [] : [{ making }]
            // It can't prove to anybody else that this account may read either.
            const { present, ...read } = await api.snapshotWithCollections(
              schemas,
              discover,
              ...more,
            )
            return read
          },
        })
      },
    }),
    /** @param {{threadKey: string, turnKeys: string[]}} [probe] */
    async history(probe = undefined) {
      const result = await api.snapshot(probe)
      const { snapshot, omitted, excluded = [], discovery } = result
      // Those who can answer later. Reading again soon doesn't get this account listed.
      const lasting = excluded.some((row) => !row.collection && row.reason === 'unlisted')
      // Nor does it bring back a former writer, whose server may be gone for good. Whoever
      // may write again can answer, and is still missing.
      const former = silentWriters(result).length
      const unavailable = (result.unavailable ?? 0) - (lasting ? 1 : 0) - former
      // Its own records can be missing also when that lasts, so nobody may take them for none.
      const ownMissing = excluded.some((row) => !row.collection && row.repo === repo)
      const there = new Set(snapshot.records.map((row) => row.repo))
      const left = cannotShare(result).filter((did) => there.has(did))
      return {
        ...snapshot,
        ...(omitted && { omitted }),
        ...(unavailable && { unavailable }),
        ...(ownMissing && { ownMissing }),
        ...formerWriters(result),
        // Without an answer to look at, this says only what can't be read.
        ...keptWriters(result),
        ...(left.length && { cannotShare: left }),
        agreement: result.agreement,
        ...(result.returning && { returning: result.returning }),
        ...(discovery && { discovery }),
      }
    },
    /**
     * @param {{ threadKey: string, turnKey: string, title: string, prompt: string,
     *   reply: string, promptCreatedAt?: number, replyCreatedAt?: number,
     *   expectedThreadRevision?: string | null }} draft Both times are epoch milliseconds.
     * @param {(members: any[]) => boolean | Promise<boolean>} allowed
     * @param {{ agrees?: boolean, returns?: string }} [options]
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
      { agrees = false, returns = undefined } = {},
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
      const view = await state({ own: true })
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
      if (alreadyShared(view, { space, repo }, { threadKey, turnKey, prompt, reply }))
        return { created: false, thread, question, response }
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
      const permitted = (members, projected) => {
        if (index.has(identity(thread)) && !unchanged(projected.revisions)) return false
        return allowed(members)
      }
      await api.publish(rows, permitted, { agrees, returns })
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
      // Whether this sign-in can save that the person agrees to what stays readable.
      mayAgree: mayAgree(session),
      canManage:
        session.role === 'owner' && config.identifier === config.space.split('/')[1],
    }
  } catch (error) {
    await connection.close()
    throw error
  }
}
