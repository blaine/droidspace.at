import type { BbPluginApi } from '@get-bb/plugin-sdk'
import { createHash } from 'node:crypto'
import { collectionsFor } from '../src/namespace.mjs'
import { model } from './mirror-model.ts'

const providerId = 'droidspace-mirror'
export function registerMirror(bb: BbPluginApi) {
  const transfers = new Map<
    string,
    { projectId: string; prompt: string; reply: string; done: (ok: boolean) => void }
  >()
  bb.events.on('thread.idle', ({ thread, lastAssistantText }) => {
    const active = transfers.get(thread.id)
    if (active) active.done(lastAssistantText === active.reply)
  })
  bb.providers?.register({
    completedTurnDisplay: 'flat',
    deriveProviderOptions({ threadId, projectId }) {
      const pending = transfers.get(threadId)
      return pending?.projectId === projectId
        ? { exchange: { prompt: pending.prompt, reply: pending.reply } }
        : { exchange: null }
    },
    id: providerId,
    displayName: 'Droidspace reader',
    icon: 'Eye',
    strings: {
      signInHint: 'Connect in Droidspace.',
      expiredHint: 'Reconnect in Droidspace.',
      installUrl: 'https://droidspace.at',
      brandPrefix: 'Droidspace ',
      planModeCopy: 'Read only.',
      iconTint: { light: '#27694b', dark: '#91d7ad' },
    },
    composerActions: [],
    maintenance: { health: true, usage: false, installation: false },
    capabilities: {
      supportsServiceTier: false,
      supportsNativeUserQuestion: false,
      fork: 'none',
      supportsManualCompaction: false,
      supportsThreadArchive: false,
      supportsThreadRename: false,
      permissionModes: ['auto'],
      reasoningLevels: ['low'],
    },
    reasoningLevels: [{ id: 'low', label: 'Read only' }],
    models: { fallback: [model] },
  })
  return async function replay(
    id: string,
    projectId: string,
    mirror: string,
    pairs: Pair[],
    current: () => boolean,
    imported = () => {},
  ) {
    const { threads } = bb.sdk
    const { kv } = bb.storage
    let count = 0
    for (const pair of pairs) {
      const key = 'timeline:' + id + ':' + mirror + ':' + pair.id
      const receipt = await kv.get<string>(key)
      if (receipt === 'delivered') continue
      if (receipt) return 'interrupted' as const
      if (count >= 8) return 'more' as const
      const t = await threads.get({ threadId: id })
      if (
        !current() ||
        t.projectId !== projectId ||
        t.providerId !== providerId ||
        t.originPluginId !== 'droidspace' ||
        t.visibility === 'hidden' ||
        t.archivedAt ||
        t.deletedAt
      )
        throw Error()
      if (t.status !== 'idle') return 'busy' as const
      // Reserve before dispatch. An uncertain delivery must not be replayed automatically.
      await kv.set(key, 'pending')
      let finish!: (ok: boolean) => void
      const finished = new Promise<boolean>((resolve) => {
        finish = resolve
      })
      transfers.set(id, {
        projectId,
        prompt: pair.prompt,
        reply: pair.reply,
        done: finish,
      })
      const timer = setTimeout(() => finish(false), 7000)
      try {
        if (!current()) {
          await kv.delete(key)
          throw Error()
        }
        await threads.send({
          threadId: id,
          mode: 'start',
          input: [{ type: 'text', text: pair.prompt, mentions: [] }],
        })
        if (!(await finished)) return 'interrupted' as const
        await kv.set(key, 'delivered')
        imported()
        count++
      } finally {
        clearTimeout(timer)
        transfers.delete(id)
      }
    }
    return 'ready' as const
  }
}

type Pair = { id: string; prompt: string; reply: string }
type Threads = BbPluginApi['sdk']['threads']
type Account = { space: string; did: string }
type Ref = { repo: string; collection: string; rkey: string }
type Snapshot = { space: string; records: Ref[] }
type Local = {
  projectId: string
  id: string
  archived: boolean
  native?: boolean
  repliesOnly?: boolean
}

export function identity(account: Account, r: Ref) {
  return createHash('sha256')
    .update(JSON.stringify([account.did, account.space, r.repo, r.collection, r.rkey]))
    .digest('hex')
}

export async function mirrorIndex(threads: Threads, projectId?: string) {
  const index = new Map<string, Local[]>()
  for (const archived of [false, true]) {
    for (let offset = 0; ; offset += 100) {
      const page = await threads.list({
        originPluginId: 'droidspace',
        projectId,
        archived,
        includeHidden: true,
        limit: 100,
        offset,
      })
      const eligible = page.filter(
        (t) =>
          t.providerId === providerId &&
          t.originPluginId === 'droidspace' &&
          !t.deletedAt &&
          t.visibility !== 'hidden' &&
          (!projectId || t.projectId === projectId),
      )
      if (eligible.length) {
        const entries = await threads.experimental_listPluginMetadata({
          threadIds: eligible.map((t) => t.id),
        })
        for (const { threadId, metadata } of entries.threads) {
          const t = eligible.find((row) => row.id === threadId)
          if (!t || typeof metadata.mirror !== 'string') continue
          const list = index.get(metadata.mirror) ?? []
          list.push({
            projectId: t.projectId,
            id: t.id,
            archived,
            native: metadata.native === true,
            ...(metadata.repliesOnly === true && { repliesOnly: true }),
          })
          index.set(metadata.mirror, list)
        }
      }
      if (page.length < 100) break
    }
  }
  return index
}

export function resolveMirrors(
  index: Awaited<ReturnType<typeof mirrorIndex>>,
  account: Account,
  snapshot: Snapshot,
) {
  if (snapshot.space !== account.space) return []
  const [collection] = collectionsFor(account.space)
  return snapshot.records.flatMap((r) => {
    if (r.collection !== collection) return []
    const target = { space: account.space, repo: r.repo, collection, rkey: r.rkey }
    return (index.get(identity(account, r)) ?? [])
      .filter((local) => r.repo !== account.did || local.repliesOnly)
      .map((local) => ({ ...local, target }))
  })
}

// Called inside the server's serialized, freshly authorized connection.
export async function addMirror(
  threads: Threads,
  account: Account,
  snapshot: Snapshot,
  input: { projectId: string; repo: string; rkey: string; title: string; watch?: boolean },
  current: () => Promise<boolean>,
) {
  const { projectId, repo, rkey, title } = input
  const [collection] = collectionsFor(account.space)
  if (
    snapshot.space !== account.space ||
    (repo === account.did &&
      (!input.watch ||
        !watchNotices(account, { repo, rkey, collection }, snapshot.records).length)) ||
    !snapshot.records.some(
      (r) => r.collection === collection && r.repo === repo && r.rkey === rkey,
    )
  )
    throw Error('Conversation unavailable')
  const mirror = identity(account, { repo, rkey, collection })
  const index = await mirrorIndex(threads, projectId)
  if (!(await current())) throw Error('Connection changed')
  const existing = index.get(mirror)?.[0]
  if (existing) return { id: existing.id, archived: existing.archived, created: false }
  const row = await threads.spawn({
    projectId,
    providerId,
    model: model.id,
    reasoningLevel: 'low',
    permissionMode: 'auto',
    environment: { type: 'project-default' },
    title: 'Shared · ' + title,
    prompt: 'Open shared conversation',
    pluginMetadata: {
      mirror,
      native: true,
      ...(repo === account.did && { repliesOnly: true }),
    },
  })
  return { id: row.id, created: true, archived: false }
}

// Activity outside an imported prompt/reply pair gets a link back to the
// reader. Never send a turn to the user's own agent or quote a comment as
// an assistant response. Edits have the same record identity as the original.
function watchNotices(
  account: Account,
  target: Ref,
  records: Array<Ref & { value?: any }>,
) {
  const [, message, git] = collectionsFor(account.space)
  return records.flatMap((r) => {
    const t = r.value?.thread
    if (
      r.repo === account.did ||
      t?.space !== account.space ||
      t.repo !== target.repo ||
      t.rkey !== target.rkey ||
      t.collection !== target.collection ||
      (r.collection !== message && r.collection !== git) ||
      (r.repo === target.repo && r.value.kind === 'exchange')
    )
      return []
    const id = identity(account, r)
    return [
      {
        id,
        prompt: 'Droidspace activity',
        reply:
          r.collection === git
            ? 'New commit linked to this conversation. Open Droidspace to see it.'
            : 'New contribution to this conversation. Open Droidspace to read it.',
      },
    ]
  })
}

export function watchUpdates(
  account: Account,
  target: Ref,
  records: Array<Ref & { value: any }>,
  author: string,
) {
  return [
    ...(account.did === target.repo
      ? []
      : timelinePairs({ ...target, space: account.space }, records, author)),
    ...watchNotices(account, target, records),
  ]
}

// The private record is the permission to import in the background. The
// thread metadata is readable and writable by other plugins, so it is only
// an index. Store opaque identifiers, never transcripts, handles or tokens.
type Watch = { connectionId: string; projectId: string; mirror: string; baseline: string[] }
export function mirrorWatches(kv: BbPluginApi['storage']['kv']) {
  const key = (id: string) => 'watch:' + id
  let revision = 0
  const read = (id: string) => kv.get<Watch>(key(id))
  const list = async () => {
    const watches = new Map<string, Watch>()
    for (const k of await kv.list('watch:')) {
      const id = k.slice('watch:'.length)
      const w = await read(id)
      if (w) watches.set(id, w)
    }
    return watches
  }
  async function stop(id: string) {
    revision++
    await kv.delete(key(id))
  }
  return {
    list,
    read,
    stop,
    revision: () => revision,
    async start(id: string, watch: Watch) {
      const prev = await read(id)
      if (
        prev?.connectionId === watch.connectionId &&
        prev.projectId === watch.projectId &&
        prev.mirror === watch.mirror
      )
        return
      await kv.set(key(id), watch)
    },
    async retain(connections: Set<string>) {
      for (const [id, w] of await list())
        if (!connections.has(w.connectionId)) await stop(id)
    },
  }
}

// Only import complete exchanges. Comments, citations and decisions stay in the reader.
export function timelinePairs(
  target: Ref & { space: string },
  records: Array<Ref & { value: any }>,
  author: string,
) {
  const [, collection] = collectionsFor(target.space)
  const inert = (text: string) =>
    text.replace(/(`{3,}|~{3,})[ \t]*(?:ui|app)\b/gi, '$1text')
  const messages = records.filter((r) => {
    const t = r.value?.thread
    return (
      r.collection === collection &&
      r.repo === target.repo &&
      t?.space === target.space &&
      t.repo === target.repo &&
      t.collection === target.collection &&
      t.rkey === target.rkey &&
      r.value.kind === 'exchange' &&
      typeof r.value.text === 'string'
    )
  })
  const byKey = new Map(messages.map((m) => [m.rkey, m]))
  return messages
    .sort(
      (a, b) =>
        Date.parse(a.value.createdAt) - Date.parse(b.value.createdAt) ||
        a.rkey.localeCompare(b.rkey),
    )
    .flatMap((r) => {
      const ref = r.value.replyTo
      if (
        r.value.speaker !== 'assistant' ||
        ref?.repo !== target.repo ||
        ref.space !== target.space ||
        ref.collection !== collection
      )
        return []
      const q = byKey.get(ref.rkey)
      if (q?.value.speaker !== 'user') return []
      const prompt = author + ' · Shared prompt\n\n' + inert(q.value.text)
      // Shared UI and app fences must not become executable bb artifacts.
      const reply = inert(r.value.text)
      if (Buffer.byteLength(JSON.stringify({ exchange: { prompt, reply } })) > 63000)
        throw Error('Exchange exceeds provider limit')
      return [
        {
          id: createHash('sha256')
            .update(JSON.stringify([q.rkey, r.rkey]))
            .digest('hex'),
          prompt,
          reply,
        },
      ]
    })
}
