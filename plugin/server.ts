import {
  timelinePairs,
  identity,
  addMirror,
  mirrorIndex,
  registerMirror,
  mirrorWatches,
  watchUpdates,
  resolveMirrors,
} from './mirrors.ts'
import { accountId, endings } from './ends.ts'
import { collectionsFor, namespace } from '../src/namespace.mjs'
import { conversationActions, request, Stopped } from './actions.ts'
import { createHash, randomUUID } from 'node:crypto'
import { pairing, pairContract } from './pair.ts'
import { loginTarget, pairedConsole } from '../src/profile.mjs'
import { consoleRequest, quickUpdates } from '../src/updates.mjs'
import { invitations, invitation, result as invitationResult } from './invite.ts'
import { defineRpcContract, type BbPluginApi } from '@get-bb/plugin-sdk'
import { z } from 'zod'
import { beginRepair } from '../src/repair.mjs'
import { build } from '../src/build.mjs'
import { openProject } from '../src/client.mjs'
import { createLine } from '../src/line.mjs'
import { identityLookup } from '../src/identities.mjs'
import { cacheKey, snapshotCache } from '../src/cache.mjs'
import { historyVault } from '../src/vault.mjs'
import { AgreementNeeded, agreementPage, agreementText, terms } from '../src/agreement.mjs'
import { withChange } from '../src/coming-back.mjs'
import { isSilent } from '../src/limit.mjs'
import { isRefusal, mayHaveWritten } from '../src/refusal.mjs'
import { noRoom, SpaceStopped } from '../src/room.mjs'
import {
  groups,
  nexts,
  pauses,
  sharedKey,
  destination as scope,
  type Client,
  type Member,
} from './group.ts'
import { lookups, type Reader } from './lookup.ts'
const str = z.string().min(1)
const local = { projectId: str, id: str }
const destination = {
  connectionId: str.optional(),
  space: str,
  did: str,
  readers: z.array(str),
  writers: z.array(str).optional(),
  writer: z.boolean(),
}
const policy = z.strictObject({
  secret: z.enum(['redact', 'skip']),
  'private-address': z.enum(['share', 'redact', 'skip']),
  'local-path': z.enum(['share', 'redact', 'skip']),
})
const target = z.object({ connectionId: str, space: str, did: str })
const shortcut = z.object({ id: str, space: str, identifier: str })
// By account ID. A name that can't be looked up is empty, and the panel then shows the ID.
const handles = z.record(str, z.string())
const review = z.object({
  manage: z.boolean().optional(),
  token: str,
  readers: z.array(str),
  writer: z.boolean(),
  handles,
})
const widened = z.object({ id: str, at: z.number() })
const turnedOnGroups = z.array(
  z.object({
    projectId: str,
    space: str,
    did: str,
    name: str,
    sectionId: str,
    enabled: z.boolean(),
    anyProject: z.boolean().optional(),
    // When it was turned on, if that was recorded.
    since: z.number().optional(),
    // Changes after which more is shared than before, as long as that is so.
    opened: widened.optional(),
    loosened: z.array(widened.extend({ from: policy.partial() })).optional(),
    // Why nothing is shared now although it is on, if we know.
    paused: z.enum(pauses).optional(),
    // Only while it waits for somebody to confirm who can read now: who is new and who is no
    // longer there since the last time, and whether something else waits after that.
    asks: z
      .object({
        started: z.number(),
        added: z.array(str),
        gone: z.array(str),
        next: z.enum(nexts),
      })
      .optional(),
    // When a person last did that, and whom they let in who can still read.
    confirmed: widened.optional(),
    joined: z.array(widened.extend({ readers: z.array(str) })).optional(),
    note: z.string(),
    policy: policy.optional(),
    recent: z
      .array(
        z.object({
          state: str,
          updatedAt: z.number(),
          turnKey: str,
          reason: z.string().optional(),
          more: z.number().optional(),
          removed: z.array(z.string()).optional(),
        }),
      )
      .optional(),
  }),
)
// Projects whose agents may read a Space from any thread.
const turnedOnLookups = z.array(
  target.extend({ projectId: str, id: str, since: z.number().optional() }),
)
// Sections that were on lately and may have shared something.
const ended = z.array(
  z.object({
    projectId: str,
    sectionId: str,
    space: str,
    did: str,
    since: z.number(),
    until: z.number(),
    // Whether one message at least is known to have arrived.
    confirmed: z.boolean(),
    // How many, if that is certain.
    count: z.number().optional(),
    // The last one.
    last: str.optional(),
  }),
)
const onNow = z.object({
  groups: turnedOnGroups,
  lookups: turnedOnLookups,
  ended: ended.optional(),
  // Every connected Space, so that the panel can ask for each by itself.
  spaces: z
    .array(
      z.object({ target, takeBack: str.optional(), manage: z.literal(true).optional() }),
    )
    .optional(),
})
export type OnNow = z.infer<typeof onNow>
// The person read the text of these `terms`, and agrees. A page from before an update may
// have shown another text.
const agrees = z.literal(terms)
const view = z.object({
  canManage: z.boolean().optional(),
  saved: z.array(shortcut).optional(),
  target: target.optional(),
  handles: handles.optional(),
  status: z.enum(['connected', 'setup', 'unavailable']),
  // Why it is unavailable, if neither the account nor another try is the answer.
  problem: z.string().optional(),
  // Nothing was refused. A server didn't answer, or has a fault of its own.
  silent: z.literal(true).optional(),
  groups: turnedOnGroups,
  account: z.object(destination).nullable(),
  // Only while the account has to agree to what stays readable before it shares anything:
  // whether this sign-in can save that, and otherwise the page on which anybody can.
  agreement: z
    .object({
      ...{ terms: agrees, text: str, here: z.boolean(), page: str.optional() },
      // What else agreeing does, if it makes hidden records readable again.
      comesBack: z.object({ id: str, about: str }).optional(),
    })
    .optional(),
  // Only while sharing would make hidden records of this account readable again and nobody has
  // confirmed that: which return it is. Never beside `agreement`, which covers it.
  returning: str.optional(),
  // The page on which this account takes back what it agreed to. It is there without access
  // too, because whoever was removed needs it most.
  takeBack: str.optional(),
  lookups: turnedOnLookups.optional(),
  mirrors: z
    .array(
      z.object({
        ...local,
        archived: z.boolean(),
        native: z.boolean().optional(),
        watching: z.boolean().optional(),
        target: z.object({ space: str, repo: str, collection: str, rkey: str }),
      }),
    )
    .optional(),
  bindings: z.array(
    z.object({
      ...local,
      target: z.object({ space: str, repo: str, collection: str, rkey: str }),
    }),
  ),
  snapshot: z
    .object({
      space: str,
      omitted: z.number().optional(),
      // The Space answered, but without what this account shared there.
      ownMissing: z.boolean().optional(),
      formerWriters: z
        .object({ total: z.number(), about: z.string(), accounts: z.array(str).optional() })
        .optional(),
      // Those who can no longer share, although what they shared is still shown.
      cannotShare: z.array(str).optional(),
      keptWriters: z
        .object({ total: z.number(), about: z.string(), unread: z.number() })
        .optional(),
      records: z.array(z.json()),
    })
    .nullable(),
})
const output = view.extend({ spaces: z.array(view).optional() })
export type State = z.infer<typeof view>
// The ID of what was turned on or widened, so that the browser that asked can tell its own
// change from others. Always made here: with an ID of the caller's choice, a
// request could pass for a change that the browser already knows.
const turnedOn = z.union([z.boolean(), str])
export const contract = defineRpcContract({
  syncMirror: {
    input: z.strictObject({
      binding: target.strict(),
      id: str,
      projectId: str,
      upgrade: z.boolean(),
    }),
    output: z.enum(['busy', 'more', 'interrupted', 'ready', 'unavailable']),
  },
  stopWatching: {
    input: z.strictObject({ binding: target.strict(), ...local }),
    output: z.boolean(),
  },
  mirror: {
    input: z.strictObject({
      binding: target.strict(),
      projectId: str,
      repo: str,
      rkey: str,
      watch: z.boolean().optional(),
      title: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .regex(/^[^\p{Cc}\p{Cf}]+$/u),
      consent: z.literal(true),
    }),
    output: z.object({ id: str, created: z.boolean(), archived: z.boolean() }).nullable(),
  },
  conversation: {
    input: z.strictObject({ binding: target.strict(), request }),
    output: z.json(),
  },
  repair: {
    input: z.strictObject({
      binding: target.strict(),
      approval: z.strictObject({ id: str, callback: str.max(8192) }).optional(),
    }),
    output: z.object({
      status: str,
      url: str.optional(),
      id: str.optional(),
      readers: z.array(str).optional(),
    }),
  },
  pair: pairContract,
  invite: {
    input: z.strictObject({ binding: target.strict(), request: invitation }),
    output: invitationResult,
  },
  // Everything about one Space, or about all. An answer about all waits for the slowest.
  state: { input: target.pick({ connectionId: true }).strict().nullable(), output },
  // Which of a thread's last messages weren't shared, also from bb alone. Null for whoever
  // isn't a person's page.
  unshared: {
    input: z.strictObject({ threadId: str, texts: z.boolean() }),
    output: z
      .object({
        automatic: z.boolean(),
        rows: z.array(
          z.object({
            reason: str.optional(),
            count: z.number(),
            skippedAt: z.number(),
            at: z.number().optional(),
            text: str.optional(),
          }),
        ),
      })
      .nullable(),
  },
  // What is turned on, from bb's own storage. It never waits for a Space.
  sharing: { input: z.null(), output: onNow },
  disconnect: {
    input: target.extend({ remember: z.boolean().optional() }).strict(),
    output: z.boolean(),
  },
  reconnect: {
    input: z.discriminatedUnion('action', [
      z.strictObject({ action: z.literal('review'), id: str }),
      z.strictObject({ action: z.literal('confirm'), id: str, token: str }),
      z.strictObject({ action: z.literal('forget'), id: str }),
    ]),
    output: z.union([review, z.boolean()]),
  },
  enable: {
    input: z.strictObject({
      ...destination,
      projectId: str,
      consent: z.literal(true),
      agrees: agrees.optional(),
      returns: str.optional(),
    }),
    output: turnedOn,
  },
  // One agreement counts for all projects that share in this Space. `unsaved` only if that is
  // certain. The answer of the account's server can get lost after it has saved it.
  agree: {
    input: z.strictObject({ binding: target.strict(), agrees, returns: str.optional() }),
    output: z.enum(['agreed', 'unsaved', 'unknown']),
  },
  // One confirmation counts for all projects that share in this Space, and for this return.
  confirm: {
    input: z.strictObject({ binding: target.strict(), returns: str }),
    output: z.boolean(),
  },
  // Who can read the Space changed. `readers` is everybody that the card showed, and `projects`
  // each one that it named. The answer comes from the read that confirmed.
  confirmReaders: {
    input: z.strictObject({
      binding: target.strict(),
      readers: z.array(str),
      projects: z.array(
        z.strictObject({ projectId: str, sectionId: str, started: z.number() }),
      ),
    }),
    output: z.discriminatedUnion('state', [
      z.object({
        state: z.literal('confirmed'),
        id: str.optional(),
        saved: z.array(str),
        failed: z.array(str),
        next: z.enum(nexts),
      }),
      z.object({ state: z.literal('changed') }),
      z.object({ state: z.literal('unsaved') }),
    ]),
  },
  scope: {
    input: z.strictObject({
      ...destination,
      projectId: str,
      sectionId: str,
      anyProject: z.boolean(),
      consent: z.literal(true),
    }),
    output: turnedOn,
  },
  filter: {
    input: z.strictObject({
      ...destination,
      projectId: str,
      sectionId: str,
      // Only the kinds to change. The panel may not know what the others are by now.
      policy: policy.partial(),
      // Change none of them to something looser than it is.
      tighten: z.literal(true).optional(),
      consent: z.literal(true),
    }),
    output: turnedOn,
  },
  lookups: {
    input: z.discriminatedUnion('on', [
      z.strictObject({
        on: z.literal(true),
        projectId: str,
        target: target.strict(),
        writers: z.array(str),
        consent: z.literal(true),
      }),
      z.strictObject({ on: z.literal(false), projectId: str }),
    ]),
    output: turnedOn,
  },
  stop: {
    input: z.strictObject({ projectId: str, sectionId: str.optional() }),
    output: z.boolean(),
  },
})
const base = { identifier: str, space: str }
export function connection(secret: string) {
  return z
    .strictObject({
      ...base,
      profile: str.regex(/^[a-zA-Z0-9_-]{1,48}$/),
      manage: z.literal(true).optional(),
    })
    .parse(JSON.parse(secret))
}
type Config = ReturnType<typeof connection>
// Private project connection accepts the original object or an array of
// those objects. Adding a Space preserves existing opt-ins. Disconnect
// removes its opt-ins but keeps OAuth files and published copies.
export function connections(secret = ''): Config[] {
  if (!secret) return []
  const raw = JSON.parse(secret)
  const configs = (Array.isArray(raw) ? raw : [raw]).map((v) =>
    connection(JSON.stringify(v)),
  )
  for (const [i, c] of configs.entries())
    if (
      configs
        .slice(0, i)
        .some(
          (x) =>
            x.profile === c.profile ||
            (x.space === c.space && x.identifier === c.identifier),
        )
    )
      throw Error()
  return configs
}
const address = (c: Config) => ({
  space: c.space,
  did: c.identifier,
  connectionId: createHash('sha256')
    .update(JSON.stringify([c.profile, c.identifier, c.space]))
    .digest('hex'),
})
type Address = { space: string; did: string; connectionId?: string }
function matches(c: Config, b: Address) {
  return (
    c.identifier === b.did &&
    c.space === b.space &&
    (!b.connectionId || address(c).connectionId === b.connectionId)
  )
}
// A member, or somebody whose records stay although they can no longer share.
const known = (
  readers: string[],
  { cannotShare }: { cannotShare?: string[] },
  did: string,
) => readers.includes(did) || !!cannotShare?.includes(did)
type Session = Omit<Client, 'history'> & {
  invite?: (
    input: z.infer<typeof invitation>,
    signal: AbortSignal,
  ) => Promise<z.infer<typeof invitationResult>>
  registration: Awaited<ReturnType<typeof openProject>>['registration']
  mayAgree: boolean
  perform: (input: z.infer<typeof request>) => Promise<unknown>
  history: (probe?: Parameters<NonNullable<Client['history']>>[0]) => Promise<{
    space: string
    omitted?: number
    unavailable?: number
    ownMissing?: boolean
    agreement?: string
    returning?: { state: string; id?: string }
    formerWriters?: { total: number; about: string; accounts?: string[] }
    keptWriters?: { total: number; about: string; unread: number }
    cannotShare?: string[]
    records: any[]
  }>
  // Only if it was read in line, before anything else.
  snapshot?: History
  close?: () => Promise<void> | void
}
type History = Awaited<ReturnType<Session['history']>>
export default function plugin(bb: BbPluginApi) {
  register(bb, openProject)
}
export function register(
  bb: BbPluginApi,
  open: typeof openProject,
  resolveNames = true,
  pair = pairing,
  quick = { consoleRequest, pairedConsole },
) {
  const replay = registerMirror(bb)
  // Resolve only verified roster members, never identifiers from message text.
  const names = new Map<string, { name: string; until: number }>()
  async function labels(ids: string[]) {
    if (!resolveNames) return {}
    const people = [...new Set(ids)].slice(0, 24)
    const missing = people.filter((id) => (names.get(id)?.until ?? 0) <= Date.now())
    if (missing.length) {
      const resolve = identityLookup({ limit: 2500 })
      await Promise.all(
        missing.map(async (id) => {
          let name = ''
          try {
            const info = await resolve(id)
            if (info.did === id && info.handle !== 'handle.invalid')
              name = '@' + info.handle
          } catch {}
          names.set(id, { name, until: Date.now() + 60000 })
        }),
      )
    }
    return Object.fromEntries(people.map((id) => [id, names.get(id)?.name || '']))
  }
  const settings = bb.settings.define({
    connection: {
      type: 'string',
      label: 'Private project connection',
      description:
        'One JSON object with profile, identifier (DID) and space, or an array of these objects. Use Disconnect before removing a Space.',
      secret: true,
    },
    quickUpdates: {
      type: 'boolean',
      default: true,
      label: 'Quick updates',
      description:
        'Ask the console you signed in through to tell bb when a Space changes. It can see which Spaces are active and who writes, never the text. When off, bb checks every minute.',
    },
  })
  let disposed = false,
    epoch = 0
  let stateVersion = 0
  // Only if a connection, its readers or this account's access may be different now. Every
  // panel then drops at once what it shows, and with it the field that somebody types in.
  const changed = () => {
    stateVersion++
    if (!disposed) bb.realtime.publish('changed', {})
  }
  // For anything else that is new. Panels keep what they show until they have read it.
  const updated = () => {
    if (!disposed) bb.realtime.publish('updated', {})
  }
  const read = async () => connections((await settings.get()).connection)
  const perform = conversationActions()
  const invite = invitations()
  let editing = false
  // Which accounts have ended. `epoch` counts every change of the connections, and is only for
  // what may simply begin again: the panel, the minute check and what is being set up. Whatever
  // runs once for somebody asks here, for its own account.
  const ends = endings()
  const guard = () => {
    const ended = ends.watch()
    return (b: Address) => !disposed && !ended(accountId(b))
  }
  // What still runs, by Space. A server that hangs delays only its own.
  const queues = new Map<string, Promise<void>>()
  // Each read keeps a whole Space in memory. So where bb reads several by itself, for the panel
  // and the minute check, only one works at a time. Whoever waits for a server makes room for
  // the others. Nothing that shares waits here, because its time limits would run on.
  const minute = 60000
  const line = createLine({
    busy: () => Error('Reading took too long'),
    ordinary: 0,
    longest: 10 * minute,
    whole: 15 * minute,
  })
  // A Space that was small when it was last read is through before the others notice. So it
  // doesn't wait behind a large one, unless it turns out to need more than half a second.
  const small = 3 * 1024 * 1024
  // To check the members, the owner's whole archive is loaded. So that is in line too.
  const inLine = async (api: Opened, person: string, members: () => Promise<Member[]>) => {
    const revision = epoch
    const weight = await cache.weight(cacheKey(api.did, api.space))
    const ordinary = weight > 0 && weight <= small ? 500 : 0
    // Whoever disconnected or left meanwhile isn't read any more.
    const check = () => {
      if (disposed || revision !== epoch) throw Error()
    }
    return line.run({ person, check, ordinary }, async () => ({
      roster: await members(),
      snapshot: await api.history(),
    }))
  }
  // Keep verified history, encrypted on disk, so that a refresh or a restart only
  // downloads changes. Each read still needs fresh access from the authority.
  // bb deletes this directory with the plugin. Older hosts use memory only.
  const cache = snapshotCache({
    vault: historyVault({ directory: () => bb.storage.experimental_directory() }),
  })
  const keep = (configs: Config[]) =>
    void cache.retain(configs.map((c) => cacheKey(c.identifier, c.space)))
  // Also clears what an interrupted disconnect left behind.
  void read()
    .then((configs) => {
      if (!epoch && !disposed) keep(configs)
    })
    .catch(() => {})
  // The console a connection was paired with reports that its Space changed.
  // Reads always go to the Space itself, and work the same without the console.
  let consoles: ReturnType<typeof consoleRequest> | undefined
  const updates = quickUpdates({
    async list() {
      const { connection, quickUpdates: enabled } = await settings.get()
      if (disposed || enabled === false) return []
      return connections(connection).flatMap((c) => {
        const origin = quick.pairedConsole(c.profile)
        const { connectionId: key, space } = address(c)
        return origin ? [{ key, console: origin, space }] : []
      })
    },
    async check(id) {
      const revision = epoch
      const checked = await checkIncoming(id)
      if (!checked) {
        const config = (await read()).find((c) => address(c).connectionId === id)
        if (!config) return
        // Opening the connection also renews the registration.
        await connect(async () => {}, address(config))
      }
      if (revision === epoch) updated()
    },
    request: (...args) => {
      if (!consoles) throw Error()
      return consoles.request(...args)
    },
  })
  // Ends the open request, so that a removed Space is no longer asked about.
  let restart = () => {}
  bb.background?.service?.('quick-updates', {
    async start(signal) {
      const current = (consoles = quick.consoleRequest())
      try {
        while (!signal.aborted) {
          const turn = new AbortController()
          restart = () => turn.abort()
          await updates.run(AbortSignal.any([signal, turn.signal]))
        }
      } finally {
        await current.close()
      }
    },
  })
  type Opened = Awaited<ReturnType<typeof openProject>>
  type Use<T> = (
    api: Opened,
    roster: Member[],
    config: Config,
    current: () => boolean,
    snapshot?: History,
  ) => Promise<T>
  // The only way to a connected Space. One call at a time in each, while it stays connected.
  // Two accounts in the same one take turns too.
  // With `whole`, `use` also gets the history, and both were read in line.
  async function reach<T>(
    use: Use<T>,
    binding: Address,
    ready = async () => true,
    whole = false,
  ) {
    const connected = guard()
    const current = () => connected(binding)
    const { space } = binding
    const next = (queues.get(space) ?? Promise.resolve()).then(async () => {
      const config = (await read()).find((c) => matches(c, binding))
      if (!config || !(await ready()) || !current()) throw Error()
      const registration = updates.registration(address(config).connectionId)
      const account = { space: config.space, did: config.identifier }
      // Whoever confirmed that records come back did so for this time of access only.
      const lost = (error: unknown) =>
        isRefusal(error) ? sharing.forget(account).catch(() => {}) : undefined
      const api = await open(config, { cache, registration }).catch(async (error) => {
        await lost(error)
        throw error
      })
      try {
        if (!current()) throw Error()
        if (api.did !== config.identifier || api.space !== config.space) throw Error()
        const members = async () => {
          const roster: Member[] = await api.members().catch(async (error: unknown) => {
            await lost(error)
            throw error
          })
          // At once, because reading the history can still fail.
          if (!roster.some((m) => m.did === api.did && m.read && m.write))
            await sharing.forget(account).catch(() => {})
          return roster
        }
        const { roster, snapshot } = whole
          ? await inLine(api, address(config).connectionId, members)
          : { roster: await members(), snapshot: undefined }
        return await use(api, roster, config, current, snapshot)
      } finally {
        await api.close?.()
      }
    })
    const over = () => {
      if (queues.get(space) === ended) queues.delete(space)
    }
    const ended: Promise<void> = next.then(over, over)
    queues.set(space, ended)
    return next
  }
  function connect<T>(
    fn: (client: Session) => Promise<T>,
    binding: Address,
    whole = false,
  ) {
    const use: Use<T> = async (api, roster, config, current, snapshot) => {
      const access = scope(config.space, api.did, roster)
      // What was prepared before an end counts for nothing after it.
      const time = ends.count(accountId(binding)) + ':' + address(config).connectionId
      if ('canPublish' in api && api.canPublish === false) access.writer = false
      return fn({
        ...access,
        ...address(config),
        invite:
          config.manage && api.canManage
            ? (input, signal) =>
                invite(
                  input,
                  api,
                  roster,
                  time,
                  async () =>
                    (await read()).some((c) => matches(c, address(config))) &&
                    !signal.aborted &&
                    current(),
                )
            : undefined,
        perform: (input) =>
          perform(input, api, access.writer, time, async () => {
            const active = (await read()).some((c) => matches(c, address(config)))
            return active && current()
          }),
        registration: api.registration,
        history: (probe) => api.history(probe),
        requireRoom: api.requireRoom,
        mayAgree: api.mayAgree,
        needsAgreement: async () => (await api.ownAgreement()).state === 'needed',
        returning: () => api.returning(),
        agree: async (options) => {
          if (!api.mayAgree) throw new AgreementNeeded(config.space)
          if (!current()) throw Error()
          await api.agree(options)
        },
        append: (draft, allowed, options) =>
          api.append(
            draft,
            async (roster: Member[]) => {
              if (!(await read()).some((c) => matches(c, address(config)))) return false
              if (!(await allowed(roster))) return false
              return current()
            },
            options,
          ),
        snapshot,
      })
    }
    return reach(use, binding, undefined, whole)
  }
  // Reads the whole history first. For the panel and the minute check, see `line`.
  const connectAndRead = <T>(
    fn: (client: Session, snapshot: History) => Promise<T>,
    binding: Address,
  ) =>
    connect(
      async (client) => {
        if (!client.snapshot) throw Error()
        return fn(client, client.snapshot)
      },
      binding,
      true,
    )
  // Only index sign-ins intentionally left available on this server.
  // Never enumerate local CLI profiles or put OAuth credentials in bb.
  const kv = bb.storage.kv
  // Where to agree if a sign-in from before that can't save it. Never by connecting again,
  // because that would stop sharing for all projects.
  async function pageFor(binding: Address) {
    const config = (await read()).find((c) => matches(c, binding))
    const origin = config && quick.pairedConsole(config.profile)
    return origin && agreementPage(origin, binding.space)
  }
  // Nobody asks the owner, or anybody in a Space of an early version.
  function takeBackPage({ profile, space, identifier }: Config) {
    const [, owner, type] = space.split('/')
    if (owner === identifier || type !== namespace) return
    const origin = quick.pairedConsole(profile)
    return origin && agreementPage(origin, space, 'take-back')
  }
  const watches = mirrorWatches(kv)

  // A native reader turn becomes unread and follows bb's per-thread
  // notification preferences. The foreground reader uses the same serialized
  // connection and delivery receipts, so it can't import the same turn twice.
  // With an ID, check only that connection now. Otherwise this is the minute
  // check, which skips connections whose changes are announced by the console.
  // Returns whether anything was read.
  const complete = new Map<string, number>()
  // bb starts the minute check only once the last one has ended. So it doesn't wait for a
  // server that hangs, and leaves out that Space until its own check has ended.
  const checking = new Set<string>()
  const patience = 30000
  // Whether one failed after that. The next minute check reports it.
  let late = false
  async function checkIncoming(only?: string) {
    const revision = epoch,
      generation = watches.revision()
    const current = () =>
      !disposed && !editing && revision === epoch && generation === watches.revision()
    const active = await watches.list()
    if (!active.size || !current()) return false
    const index = await mirrorIndex(bb.sdk.threads)
    const eligible = new Set<string>()
    for (const [mirror, rows] of index)
      for (const row of rows) {
        const w = active.get(row.id)
        if (
          !row.archived &&
          row.native &&
          w?.mirror === mirror &&
          w.projectId === row.projectId
        )
          eligible.add(w.connectionId)
      }
    let failed = false,
      checked = false,
      over = false
    const fail = () => {
      if (over) late ||= current()
      else failed = true
    }
    async function check(binding: Address, id: string, last?: number) {
      if (!only) checking.add(id)
      let finished = true,
        imported = false
      try {
        await connectAndRead(async (api, snapshot) => {
          if (!current()) return
          // A writer's server did not answer, so something may still be missing.
          if (snapshot.unavailable) finished = false
          for (const row of resolveMirrors(index, api, snapshot)) {
            const w = active.get(row.id)
            if (!current()) return
            if (
              !w ||
              row.archived ||
              !row.native ||
              w.projectId !== row.projectId ||
              w.connectionId !== id ||
              w.mirror !== identity(api, row.target)
            )
              continue
            try {
              const baseline = new Set(w.baseline)
              const names = known(api.readers, snapshot, row.target.repo)
                ? await labels([row.target.repo])
                : {}
              const pairs = watchUpdates(
                api,
                row.target,
                snapshot.records,
                names[row.target.repo] || 'Collaborator',
              ).filter((pair) => !baseline.has(pair.id))
              if (!pairs.length || !current()) continue
              const result = await replay(
                row.id,
                row.projectId,
                w.mirror,
                pairs,
                current,
                () => (imported = true),
              )
              if (result !== 'ready') finished = false
              if (result === 'interrupted') fail()
            } catch {
              finished = false
              fail()
            }
          }
        }, binding)
        checked = true
      } catch {
        finished = false
        fail()
      }
      // An exchange left over from an earlier check had been announced.
      if (!only && imported && last !== undefined) updates.missed(id)
      if (finished && current()) complete.set(id, Date.now())
      else complete.delete(id)
      if (!only) checking.delete(id)
    }
    const all: Promise<void>[] = []
    for (const config of await read()) {
      const binding = address(config)
      const id = binding.connectionId
      if (!eligible.has(id) || !current() || (only && only !== id)) continue
      if (!only && checking.has(id)) continue
      const last = complete.get(id)
      // Slightly less than five minutes, because the schedule isn't exact. A
      // negative age means that the clock was set back.
      const age = last === undefined ? Infinity : Date.now() - last
      if (!only && updates.relaxed(id) && age >= 0 && age < 285000) continue
      all.push(check(binding, id, last))
    }
    if (only) await Promise.all(all)
    else {
      let timer: ReturnType<typeof setTimeout> | undefined
      const limit = new Promise((resolve) => (timer = setTimeout(resolve, patience)))
      await Promise.race([Promise.all(all), limit])
      clearTimeout(timer)
      over = true
      failed ||= late
      late = false
    }
    if (failed && current()) throw Error('Could not refresh some watched conversations')
    return checked
  }
  bb.background?.schedule('watch-incoming', '* * * * *', async () => {
    await forgetAgain()
    await checkIncoming()
  })
  const key = (id: string) => 'reconnect:' + id
  const approvals = new Map<string, { token: string; stamp: string; until: number }>()
  async function savedConfig(id: string) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw Error()
    const c = connection(JSON.stringify(await kv.get(key(id))))
    if (address(c).connectionId !== id) throw Error()
    return c
  }
  async function shortcuts(configs: Config[]) {
    const rows = []
    for (const k of await kv.list('reconnect:')) {
      const id = k.slice('reconnect:'.length)
      try {
        const c = await savedConfig(id)
        if (
          !configs.some(
            (x) =>
              matches(x, address(c)) ||
              x.profile === c.profile ||
              (x.identifier === c.identifier && x.space === c.space),
          )
        )
          rows.push({ id, identifier: c.identifier, space: c.space })
      } catch {}
    }
    return rows
  }
  const sharing = groups(bb, connect, updated, changed, ends)
  // A lookup gets the view that cannot write, and nothing else of a connection.
  function look<T>(
    use: (reader: Reader, roster: Member[]) => Promise<T>,
    target: Address,
    ready: () => Promise<boolean>,
  ) {
    return reach(
      async (api, roster, config) => {
        scope(config.space, api.did, roster)
        return use(api.lookup, roster)
      },
      target,
      ready,
    )
  }
  const reading = lookups(
    bb,
    look,
    async (target) => (await read()).some((c) => matches(c, target)),
    guard,
    sharing.publishesTo,
    updated,
  )
  async function prepareRepair(api: Session, signal: AbortSignal) {
    let stage = 'registration'
    try {
      const preview = await api.registration(signal)
      if (preview.state !== 'missing') return { status: preview.state }
      stage = 'oauth'
      const plan = await beginRepair(preview, signal)
      return { status: 'ready', plan, readers: preview.readers }
    } catch (error) {
      const code = error instanceof Error ? error.name : ''
      const category = [
        'TypeError',
        'AbortError',
        'TimeoutError',
        'OAuthResponseError',
        'XrpcResponseError',
        'XrpcFetchError',
        'SpaceRepoVerificationError',
      ].includes(code)
        ? code
        : 'error'
      return { status: stage + '-' + category }
    }
  }
  const diagnostics = [
    [
      'status',
      'Inspect the installed plugin build, local sharing and recent publication receipts for this thread only. No network access.',
    ],
    [
      'check',
      'Check the approved Space for this thread’s linked copy and recent record IDs. Read-only. Presence does not verify text.',
    ],
  ] as const
  async function inspect(
    remote: boolean,
    {
      projectId,
      threadId,
      signal,
    }: { projectId?: string; threadId?: string; signal?: AbortSignal },
  ) {
    // Local status also says which source is installed. No network access.
    const installed = remote ? {} : { build }
    if (!projectId || !threadId)
      return { error: 'Run inside a BB project thread.', ...installed }
    try {
      return {
        ...(await sharing.inspect(projectId, threadId, remote, signal)),
        ...installed,
      }
    } catch {
      return {
        ...installed,
        error:
          'Inspection unavailable. Check the current connection, audience and shared section.',
      }
    }
  }
  for (const [name, description] of diagnostics) {
    bb.agents.registerTool({
      name: 'droidspace_' + name,
      description,
      parameters: z.object({}).strict(),
      execute: async (_, ctx) => JSON.stringify(await inspect(name === 'check', ctx)),
    })
  }
  bb.cli.register({
    name: 'droidspace',
    summary: 'Inspect sharing for the current BB thread',
    commands: [
      ...diagnostics,
      ['check-repair', 'Test registration and OAuth setup without sending a notice.'],
    ].map(([name, summary]) => ({
      name,
      summary,
      usage: 'bb droidspace ' + name,
    })),
    async run(argv, ctx) {
      const [name] = argv
      if (name === 'check-repair' && argv.length === 1 && ctx.projectId && ctx.threadId) {
        try {
          const signal = ctx.signal
            ? AbortSignal.any([ctx.signal, AbortSignal.timeout(60000)])
            : AbortSignal.timeout(60000)
          const result = await sharing.inspect(
            ctx.projectId,
            ctx.threadId,
            true,
            signal,
            (binding) =>
              connect(async (api) => {
                if (
                  !api.writer ||
                  !binding.connectionId ||
                  api.readers.join() !== binding.readers.join()
                )
                  return { status: 'denied' }
                const { status } = await prepareRepair(api, signal)
                return { status }
              }, binding),
          )
          return { exitCode: 0, stdout: JSON.stringify(result) + '\n' }
        } catch {
          return { exitCode: 1, stderr: 'Repair preflight unavailable.\n' }
        }
      }
      if (argv.length !== 1 || !diagnostics.some(([n]) => name === n)) {
        const help = !argv.length || (argv.length === 1 && ['--help', '-h'].includes(name))
        const usage = 'bb droidspace status | check | check-repair\n'
        return help ? { exitCode: 0, stdout: usage } : { exitCode: 2, stderr: usage }
      }
      const result = await inspect(name === 'check', ctx)
      return { exitCode: 'error' in result ? 1 : 0, stdout: JSON.stringify(result) + '\n' }
    },
  })
  // `leaving` names the account that it disconnects. Everything about that one is refused from
  // here on until this is over, and the others go on.
  async function edit(transform: (configs: Config[]) => Config[], leaving?: Address) {
    if (disposed || editing) throw Error()
    editing = true
    const revision = ++epoch
    const release = ends.end(leaving ? [accountId(leaving)] : [])
    try {
      const before = await read()
      const next = transform(before)
      const connection = next.length
        ? JSON.stringify(next.length === 1 ? next[0] : next)
        : ''
      connections(connection)
      // An addition cannot revive orphaned consent. Revoke removals
      // before writing settings, even if the settings write later fails.
      await watches.retain(
        new Set(
          next
            .filter((c) => before.some((b) => matches(b, address(c))))
            .map((c) => address(c).connectionId),
        ),
      )
      const kept = (b: Address) =>
        before.some((c) => matches(c, b)) && next.some((c) => matches(c, b))
      await sharing.reset(kept)
      await reading.reset(kept)
      if (
        JSON.stringify(await read()) !== JSON.stringify(before) ||
        disposed ||
        revision !== epoch
      )
        throw Error()
      await settings.experimental_set({ connection: connection || null })
      release()
    } catch (error) {
      // It is still connected, although sharing there may be off.
      release('changed')
      throw error
    } finally {
      editing = false
      changed()
    }
  }
  const setup = pair(
    async (candidate) => {
      const configs = await read()
      return (
        !disposed &&
        !editing &&
        (!candidate ||
          !configs.some(
            (c) =>
              c.profile === candidate.profile ||
              matches(c, { space: candidate.space, did: candidate.identifier }),
          ))
      )
    },
    (value) => edit((configs) => [...configs, connection(value)]),
  )
  let repair:
    | {
        id: string
        connectionId: string
        until: number
        finish: Awaited<ReturnType<typeof beginRepair>>['finish']
      }
    | undefined
  bb.onDispose(() => {
    repair = undefined
    void setup.reset()
    epoch++
    disposed = true
    restart()
    cache.clear()
  })
  // What ended and may still be stored as turned on, by the function that opens it again. It stays
  // refused until the store has forgotten it.
  const held = new Map<() => void, (id: string) => boolean>()
  // Ends each account whose connection isn't there word for word as before, or all of them if
  // nobody can tell. Returns whether one of them is still connected, or again.
  function endMissing(next?: { connection?: string }, previous?: { connection?: string }) {
    try {
      if (!next) throw Error()
      const after = connections(next.connection)
      const before = connections(previous?.connection)
      const missing = before.filter(
        (old) => !after.some((c) => JSON.stringify(c) === JSON.stringify(old)),
      )
      const idOf = (c: Config) => accountId(address(c))
      const stays = (old: Config) => after.some((c) => matches(c, address(old)))
      // The store may never have forgotten what was turned on in one that is new here, or back.
      const added = after.filter((c) => !before.some((old) => matches(old, address(c))))
      const gone = [...missing.filter((c) => !stays(c)), ...added].map(idOf)
      held.set(ends.end(gone), (id) => gone.includes(id))
      held.set(ends.end(missing.filter(stays).map(idOf), 'changed'), () => false)
      return [...missing.filter(stays), ...added].length > 0
    } catch {
      held.set(ends.end(undefined, 'changed'), () => !!next)
      return true
    }
  }
  // Until both have forgotten them, nobody may use what was turned on there.
  async function forgetHeld(connected: () => Promise<Config[]>) {
    const waiting = [...held]
    const kept = async (b: Address) =>
      !waiting.some(([, ended]) => ended(accountId(b))) &&
      (await connected()).some((c) => matches(c, b))
    await Promise.all([sharing.reset(kept), reading.reset(kept)])
    for (const [release] of waiting) {
      release()
      held.delete(release)
    }
  }
  // For what the store couldn't forget. A panel hears of it only once it is done, or it would
  // drop every minute what somebody types.
  async function forgetAgain() {
    if (held.size && !disposed) await forgetHeld(read).then(updated, () => {})
  }
  // Nobody knows after a restart what the store still had to forget.
  held.set(ends.end([]), () => false)
  void forgetHeld(read).catch(() => {})
  settings.onChange((next, previous) => {
    restart()
    // Quick updates change nothing about the connections themselves.
    if (next && next.connection === previous?.connection) return
    repair = undefined
    void setup.reset()
    epoch++
    cache.clear()
    const here = endMissing(next, previous)
    changed()
    // Use the event snapshot so even a rapid remove/re-add revokes consent.
    const configs = (async () => {
      if (!next) return read()
      const before = connections(previous?.connection)
      return connections(next.connection).filter((c) =>
        before.some((old) => matches(old, address(c))),
      )
    })().catch(() => [])
    void configs.then(keep)
    void configs
      .then((rows) => watches.retain(new Set(rows.map((c) => address(c).connectionId))))
      .catch(changed)
    // Whoever asked it meanwhile got no answer.
    void forgetHeld(() => configs).then(() => here && updated(), changed)
  })
  bb.rpc.register(contract, {
    async unshared({ threadId, texts }, ctx) {
      if (ctx.experimental_caller.kind !== 'client') return null
      return sharing.unshared(threadId, texts).catch(() => null)
    },
    async syncMirror({ binding, id, projectId, upgrade }, ctx) {
      const connected = guard()
      const current = () => connected(binding) && !ctx.experimental_signal.aborted
      if (ctx.experimental_caller.kind !== 'client' || !current())
        return 'unavailable' as const
      try {
        return await connect(async (api) => {
          const snapshot = await api.history()
          const index = await mirrorIndex(bb.sdk.threads, projectId)
          const row = resolveMirrors(index, api, snapshot).find(
            (m) => m.id === id && !m.archived,
          )
          if (!row || !current()) throw Error()
          if (!row.native) {
            if (!upgrade) throw Error()
            const t = await bb.sdk.threads.get({ threadId: id })
            if (t.status !== 'idle' || t.providerId !== 'droidspace-mirror' || !current())
              return 'busy' as const
            await bb.sdk.threads.stop({ threadId: id })
            if (!current()) throw Error()
            await bb.sdk.threads.updatePluginMetadata({
              threadId: id,
              set: { native: true },
            })
            updated()
          }
          const names: Record<string, string> = known(
            api.readers,
            snapshot,
            row.target.repo,
          )
            ? await labels([row.target.repo])
            : {}
          const pairs =
            row.target.repo === api.did
              ? []
              : timelinePairs(
                  row.target,
                  snapshot.records,
                  names[row.target.repo] || 'Collaborator',
                )
          return replay(id, projectId, identity(api, row.target), pairs, current)
        }, binding)
      } catch {
        return 'unavailable' as const
      }
    },
    async stopWatching({ id, projectId, binding }, ctx) {
      if (ctx.experimental_caller.kind !== 'client' || ctx.experimental_signal.aborted)
        return false
      const w = await watches.read(id)
      if (!w || w.projectId !== projectId || w.connectionId !== binding.connectionId)
        return false
      await watches.stop(id)
      updated()
      return true
    },
    async mirror(input, ctx) {
      if (ctx.experimental_caller.kind !== 'client' || ctx.experimental_signal.aborted)
        return null
      const connected = guard()
      try {
        const result = await connect(async (api) => {
          const snapshot = await api.history()
          const current = async () =>
            (await read()).some((c) => matches(c, input.binding)) &&
            connected(input.binding) &&
            !ctx.experimental_signal.aborted
          const [collection] = collectionsFor(api.space)
          const ref = { repo: input.repo, collection, rkey: input.rkey }
          const baseline = input.watch
            ? watchUpdates(api, ref, snapshot.records, 'Collaborator').map(
                (pair) => pair.id,
              )
            : []
          const row = await addMirror(bb.sdk.threads, api, snapshot, input, current)
          if (input.watch && !row.archived) {
            if (!(await current())) throw Error()
            await watches.start(row.id, {
              projectId: input.projectId,
              connectionId: input.binding.connectionId,
              mirror: identity(api, ref),
              baseline,
            })
            if (!(await current())) {
              await watches.stop(row.id)
              throw Error()
            }
          }
          return row
        }, input.binding)
        if (result.created || input.watch) updated()
        return result
      } catch {
        return null
      }
    },
    async invite({ binding, request }, ctx) {
      const unavailable = { stage: 'unavailable' as const }
      if (ctx.experimental_caller.kind !== 'client' || ctx.experimental_signal.aborted)
        return unavailable
      try {
        const result = await connect(
          async (api) => api.invite?.(request, ctx.experimental_signal) ?? unavailable,
          binding,
        )
        if ('token' in request) changed()
        return result
      } catch {
        return unavailable
      }
    },
    async conversation({ binding, request }, ctx) {
      if (
        ctx.experimental_caller.kind !== 'client' ||
        ctx.experimental_signal.aborted ||
        request.me !== binding.did ||
        request.target.space !== binding.space
      )
        return null
      try {
        const result = await connect((api) => api.perform(request), binding)
        const json = z.json().parse(JSON.parse(JSON.stringify(result)))
        if (result && typeof result === 'object' && 'published' in result) updated()
        return json
      } catch (error) {
        if (error instanceof Stopped)
          return { refused: error.message, reason: error.reason }
        if (error instanceof AgreementNeeded) {
          const page = await pageFor(binding).catch(() => undefined)
          return {
            refused:
              'You haven’t agreed to what stays readable if you are removed or made a reader. Nothing was shared.',
            reason: 'agreement',
            ...(page && { page }),
          }
        }
        if (noRoom(error) && error instanceof Error && !mayHaveWritten(error))
          return { refused: error.message }
        return null
      }
    },
    async repair({ binding, approval }, ctx) {
      if (ctx.experimental_caller.kind !== 'client') return { status: 'denied' }
      const signal = AbortSignal.any([ctx.experimental_signal, AbortSignal.timeout(60000)])
      const revision = epoch
      const active = () => !signal.aborted && !disposed && !editing && epoch === revision
      try {
        return await connect(async (api) => {
          if (!active() || !api.writer) return { status: 'denied' }
          if (approval) {
            const job = repair
            if (
              !job ||
              job.id !== approval.id ||
              job.connectionId !== binding.connectionId ||
              job.until <= Date.now()
            )
              return { status: 'expired' }
            repair = undefined
            const status = await job.finish(
              approval.callback,
              api.registration,
              () => active() && Date.now() < job.until,
              signal,
            )
            if (status === 'verified' || status === 'listed') changed()
            return { status }
          }
          const result = await prepareRepair(api, signal)
          if (!result.plan) return { status: result.status }
          const { url, finish } = result.plan
          if (!active()) throw Error()
          const id = randomUUID()
          repair = {
            id,
            connectionId: binding.connectionId,
            until: Date.now() + 300000,
            finish,
          }
          setTimeout(() => {
            if (repair?.id === id) repair = undefined
          }, 300000).unref()
          return { status: 'approve', url, id, readers: result.readers }
        }, binding)
      } catch {
        return { status: approval ? 'unconfirmed' : 'unavailable' }
      }
    },
    async pair(input, ctx) {
      if (ctx.experimental_caller.kind !== 'client') return { stage: 'error' as const }
      if (input.action === 'describe') {
        loginTarget(input.space, 'reader')
        return {
          stage: 'waiting' as const,
          handles: await labels([input.space.split('/')[1]]),
        }
      }
      const result = await setup.run(input)
      const ids = [
        ...(result.readers ?? []),
        ...(result.details
          ? [result.details.identifier, result.details.space.split('/')[1]]
          : []),
      ]
      return { ...result, handles: await labels([...new Set(ids)]) }
    },
    async reconnect(input, ctx) {
      if (ctx.experimental_caller.kind !== 'client' || disposed || editing) return false
      const { id } = input
      const revision = epoch
      try {
        const c = await savedConfig(id)
        if (input.action === 'forget') {
          approvals.delete(id)
          await kv.delete(key(id))
          changed()
          return true
        }
        const previous = approvals.get(id)
        approvals.delete(id)
        if (
          input.action === 'confirm' &&
          (!previous || input.token !== previous.token || previous.until <= Date.now())
        )
          return false
        const api = await open(c)
        try {
          if (api.did !== c.identifier || api.space !== c.space) return false
          const { readers, writer } = scope(c.space, c.identifier, await api.members())
          const access = {
            readers,
            writer: writer && api.canPublish !== false,
            ...(api.canManage && { manage: true as const }),
          }
          const stamp = JSON.stringify(access)
          await savedConfig(id)
          if (disposed || editing || revision !== epoch || ctx.experimental_signal.aborted)
            return false
          if (input.action === 'review') {
            const token = randomUUID()
            const handles = await labels([...readers, c.identifier, c.space.split('/')[1]])
            if (
              disposed ||
              editing ||
              revision !== epoch ||
              ctx.experimental_signal.aborted
            )
              return false
            approvals.set(id, { stamp, token, until: Date.now() + 180000 })
            return { ...access, token, handles }
          }
          if (!previous || previous.stamp !== stamp || previous.until <= Date.now())
            return false
          const { manage, ...base } = c
          await edit((configs) => [
            ...configs,
            { ...base, ...(access.manage && { manage: access.manage }) },
          ])
          await kv.delete(key(id))
          return true
        } finally {
          await api.close?.()
        }
      } catch {
        return false
      }
    },
    async disconnect(input, ctx) {
      if (ctx.experimental_caller.kind !== 'client') return false
      try {
        const saved = (await read()).find((c) => matches(c, input))
        if (!input.connectionId || !saved) return false
        approvals.delete(input.connectionId)
        await kv.delete(key(input.connectionId))
        await edit((configs) => {
          if (!configs.some((c) => matches(c, input))) throw Error()
          return configs.filter((c) => !matches(c, input))
        }, input)
        if (input.remember) {
          await kv.set(key(input.connectionId), saved)
          changed()
        }
        return true
      } catch {
        return false
      }
    },
    async sharing(_, ctx) {
      if (ctx.experimental_caller.kind !== 'client') return { groups: [], lookups: [] }
      return {
        groups: await sharing.list(),
        lookups: await reading.list(),
        ended: await sharing.ended().catch(() => []),
        // Without the field if bb can't tell, because it refuses an answer with an undefined one.
        ...(await read().then(
          (configs) => ({
            spaces: configs.map((config) => {
              const takeBack = takeBackPage(config)
              return {
                target: address(config),
                ...(takeBack && { takeBack }),
                ...(config.manage && { manage: config.manage }),
              }
            }),
          }),
          () => ({}),
        )),
      }
    },
    async state(only, ctx): Promise<z.infer<typeof output>> {
      const empty = {
        account: null,
        snapshot: null,
        bindings: [],
        groups: [],
        lookups: await reading.list().catch(() => []),
        status: 'unavailable' as const,
      }
      if (ctx.experimental_caller.kind !== 'client') return { ...empty, lookups: [] }
      const revision = epoch
      const version = stateVersion
      try {
        const configs = await read()
        const saved = await shortcuts(configs)
        if (!configs.length)
          return { ...empty, saved, status: 'setup', groups: await sharing.list() }
        // A failed sidebar lookup must not block access to Space history.
        const mirrors = await mirrorIndex(bb.sdk.threads).catch(() => new Map())
        const watched = await watches.list()
        const look = async (config: Config): Promise<State> => {
          const target = address(config)
          const takeBack = takeBackPage(config)
          try {
            const read = await connectAndRead(async (api, history) => {
              const { agreement: found, returning, ...snapshot } = history
              if (snapshot.space !== api.space) throw Error()
              // Without an answer, the history stays readable, and turning on checks again.
              const needed =
                found === 'unknown'
                  ? await api.needsAgreement().catch(() => undefined)
                  : found === 'needed'
              const page = needed && !api.mayAgree ? await pageFor(target) : undefined
              const back =
                returning?.state === 'unknown'
                  ? await api.returning().catch(() => returning)
                  : returning
              const unsure = needed === undefined || (!!back && !back.id)
              return {
                snapshot,
                unsure,
                agreement:
                  needed && api.writer
                    ? {
                        ...{ terms, text: agreementText, here: api.mayAgree },
                        ...(page && { page }),
                        ...(back?.id && { comesBack: { id: back.id, about: withChange } }),
                      }
                    : undefined,
                returning: api.writer ? back?.id : undefined,
                canManage: !!api.invite,
                account: {
                  connectionId: target.connectionId,
                  space: api.space,
                  did: api.did,
                  readers: api.readers,
                  writers: api.writers,
                  writer: api.writer,
                },
              }
            }, target)
            const { snapshot, account, canManage, agreement, returning, unsure } = read
            const bindings: State['bindings'] = []
            const standing = { needsAgreement: !!agreement, returning, unsure }
            const enabled = await sharing.list({ ...account, ...standing })
            const waits =
              !agreement && returning && (await sharing.waits(account, returning))
            const [collection] = collectionsFor(account.space)
            const targets = new Set(
              snapshot.records
                .filter((r) => r.collection === collection && r.repo === account.did)
                .map((r) => r.rkey),
            )
            const sources = new Map<string, string[]>()
            if (targets.size) {
              for (const { projectId, sectionId } of await sharing.sources(account)) {
                const sections = sources.get(projectId) ?? []
                sections.push(sectionId)
                sources.set(projectId, sections)
              }
            }
            for (const [projectId, sections] of sources) {
              // Prefer the current section when a local thread has several copies.
              const current = enabled.find((g) => g.projectId === projectId)?.sectionId
              sections.sort((a, b) => Number(a === current) - Number(b === current))
              for (let offset = 0; ; offset += 100) {
                const page = await bb.sdk.threads.list({
                  projectId,
                  offset,
                  limit: 100,
                  signal: ctx.experimental_signal,
                })
                for (const t of page) {
                  if (t.visibility !== 'visible' || t.projectId !== projectId) continue
                  for (const sectionId of sections) {
                    const rkey = sharedKey({ projectId, sectionId, ...account }, t.id)
                    if (!targets.has(rkey)) continue
                    bindings.push({
                      id: t.id,
                      projectId,
                      target: {
                        space: account.space,
                        repo: account.did,
                        collection,
                        rkey,
                      },
                    })
                  }
                }
                if (page.length < 100) break
              }
            }
            if (ctx.experimental_signal.aborted || disposed || revision !== epoch)
              throw Error()
            // Apart from the members, so that neither takes the other's place.
            const [others, handled] = await Promise.all([
              labels(snapshot.cannotShare ?? []),
              labels([
                account.did,
                account.space.split('/')[1],
                ...account.readers,
                ...(account.writers ?? []),
                ...(snapshot.formerWriters?.accounts ?? []),
                ...enabled.flatMap((g) => g.asks?.gone ?? []),
              ]),
            ])
            const handles = { ...others, ...handled }
            if (ctx.experimental_signal.aborted || disposed || revision !== epoch)
              throw Error()
            return {
              ...(canManage && { canManage }),
              saved,
              target,
              handles,
              status: 'connected',
              account,
              ...(agreement && { agreement }),
              ...(waits && { returning }),
              ...(takeBack && { takeBack }),
              snapshot,
              mirrors: resolveMirrors(mirrors, account, snapshot).map((row) => {
                const w = watched.get(row.id)
                return w?.connectionId === target.connectionId &&
                  w.projectId === row.projectId &&
                  w.mirror === identity(account, row.target)
                  ? { ...row, watching: true }
                  : row
              }),
              bindings,
              groups: enabled,
              lookups: empty.lookups,
            }
          } catch (error) {
            const problem = error instanceof SpaceStopped ? { problem: error.message } : {}
            return {
              ...empty,
              ...problem,
              ...(isSilent(error) && { silent: true as const }),
              ...(takeBack && { takeBack }),
              saved,
              target,
              groups: await sharing.list(),
            }
          }
        }
        const asked = only
          ? configs.filter((c) => address(c).connectionId === only.connectionId)
          : configs
        const spaces = await Promise.all(asked.map(look))
        const groups = await sharing.list()
        if (JSON.stringify(await read()) !== JSON.stringify(configs)) return empty
        if (
          version !== stateVersion ||
          disposed ||
          editing ||
          revision !== epoch ||
          ctx.experimental_signal.aborted
        )
          return empty
        return spaces.length === 1 ? spaces[0] : { ...empty, spaces, groups }
      } catch {
        return { ...empty, groups: await sharing.list() }
      }
    },
    async enable(input, ctx) {
      if (ctx.experimental_caller.kind !== 'client') return false
      try {
        if (input.consent !== true || !ends.open(accountId(input))) return false
        const { projectId, agrees, returns, consent, ...account } = input
        const agreed = agrees === terms
        return await sharing.enable(projectId, account, undefined, agreed, returns)
      } catch {
        return false
      }
    },
    async agree({ binding, agrees, returns }, ctx) {
      if (ctx.experimental_caller.kind !== 'client' || ctx.experimental_signal.aborted)
        return 'unsaved'
      if (!ends.open(accountId(binding)) || agrees !== terms) return 'unsaved'
      try {
        await sharing.agree(binding, returns)
        return 'agreed'
      } catch (error) {
        return mayHaveWritten(error) ? 'unknown' : 'unsaved'
      }
    },
    async confirm({ binding, returns }, ctx) {
      if (ctx.experimental_caller.kind !== 'client' || ctx.experimental_signal.aborted)
        return false
      if (!ends.open(accountId(binding))) return false
      try {
        await sharing.confirm(binding, returns)
        return true
      } catch {
        // Perhaps it is another return by now, or an agreement is missing. The panel shows it.
        updated()
        return false
      }
    },
    async confirmReaders({ binding, readers, projects }, ctx) {
      const unsaved = { state: 'unsaved' as const }
      if (ctx.experimental_caller.kind !== 'client' || ctx.experimental_signal.aborted)
        return unsaved
      if (!ends.open(accountId(binding))) return unsaved
      try {
        return await sharing.readers(binding, readers, projects)
      } catch {
        // Perhaps this account can't write any more. The panel shows it.
        updated()
        return unsaved
      }
    },
    async scope(input, ctx) {
      if (ctx.experimental_caller.kind !== 'client' || input.consent !== true) return false
      if (!ends.open(accountId(input))) return false
      try {
        return await sharing.scope(
          input.projectId,
          input.sectionId,
          input,
          input.anyProject,
        )
      } catch {
        return false
      }
    },
    async filter(input, ctx) {
      if (ctx.experimental_caller.kind !== 'client' || input.consent !== true) return false
      if (!ends.open(accountId(input))) return false
      // Nothing to change must not look like a change that was saved.
      if (!Object.keys(input.policy).length) return false
      try {
        return await sharing.filter(
          input.projectId,
          input.sectionId,
          input,
          input.policy,
          input.tighten,
        )
      } catch {
        return false
      }
    },
    async lookups(input, ctx) {
      if (ctx.experimental_caller.kind !== 'client') return false
      try {
        if (!input.on) await reading.disable(input.projectId)
        else if (input.consent !== true || !ends.open(accountId(input.target))) return false
        else return await reading.enable(input.projectId, input.target, input.writers)
        return true
      } catch {
        return false
      }
    },
    async stop({ projectId, sectionId }, ctx) {
      if (ctx.experimental_caller.kind !== 'client') return false
      try {
        await sharing.stop(projectId, sectionId)
        return true
      } catch {
        return false
      }
    },
  })
}
