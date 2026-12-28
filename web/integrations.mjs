// Browser input selects from an operator's per-Space inventory. Credentials,
// profile names and arbitrary source URLs are never request parameters.
import { appCommand } from '../src/app-command.mjs'
import { SpaceRef } from '@atproto/syntax'
import { connectorState, profileFile, restore } from '../src/profile.mjs'
import { connect } from '../src/transport.mjs'
import { githubSync, localGithub } from '../src/github-sync.mjs'
import { lens, target } from '../src/github.mjs'
import { namespace } from '../src/namespace.mjs'
import { linear } from '../src/linear.mjs'
import { notion } from '../src/notion.mjs'
import { slack } from '../src/slack.mjs'
import { UsageError } from '../src/commands.mjs'
import { noRoom } from '../src/room.mjs'

export class IntegrationError extends Error {}
// Another review doesn't help with either, and each says what does.
function ownersRoom(error) {
  if (noRoom(error)) throw new IntegrationError(error.message)
}
const commands = { linear, notion, slack }
const roles = {
  manager: 'manager',
  github: 'source:' + lens.collection,
  linear: 'linear',
  slack: 'slack',
  notion: 'notion',
}
function requireValid(ok, message = 'Check integration settings for this Space.') {
  if (!ok) throw new IntegrationError(message)
}
async function open(profile) {
  const session = await restore(profile)
  return { session, account: await connect({ agent: session.agent }) }
}
const stateFor = (profile) => connectorState(profileFile(profile) + '.dashboard-sync')

export function integrations(
  settings,
  { login = open, state = stateFor, read, options = {}, clock = Date.now } = {},
) {
  requireValid(Array.isArray(settings) && settings.length <= 128)
  const spaces = new Map(),
    profiles = new Set()
  for (const { space, kind, profile, items } of settings) {
    const ref = SpaceRef.parse(space)
    requireValid(
      ref.spaceType === namespace &&
        ref.toString() === space &&
        typeof kind === 'string' &&
        Object.hasOwn(roles, kind),
    )
    requireValid(
      typeof profile === 'string' &&
        /^[a-zA-Z0-9_-]{1,48}$/.test(profile) &&
        !profiles.has(profile),
    )
    profiles.add(profile)
    requireValid(
      kind === 'manager'
        ? items === undefined
        : Array.isArray(items) &&
            items.length &&
            items.length <= 100 &&
            items.every(
              (x) => typeof x === 'string' && x.trim() === x && x && x.length <= 2048,
            ),
    )
    if (!spaces.has(space)) spaces.set(space, new Map())
    const entries = spaces.get(space)
    requireValid(!entries.has(kind))
    const entry = { kind, profile, space, items }
    if (kind === 'github') {
      for (const item of items) target(item, true)
      entry.store = state(profile)
    }
    entries.set(kind, entry)
  }
  const active = new Set()
  let closed = false
  async function use(entry, fn) {
    const { session, account } = await login(entry.profile)
    try {
      requireValid(
        session.space === entry.space &&
          session.role === roles[entry.kind] &&
          session.identifier === account.did,
      )
      return await fn(account, session)
    } finally {
      await account.close?.()
    }
  }
  function binding(entry) {
    const saved = entry.store.load()
    if (!saved) return null
    requireValid(saved.grant.policy.space === entry.space)
    return saved
  }
  const allowed = (e, repo) =>
    e.items.some((name) => name.toLowerCase() === repo.toLowerCase())
  function schedule(e, connection) {
    requireValid(
      !closed && !e.job && binding(e)?.connection === connection,
      'Sync is running or the connection changed. Refresh sources.',
    )
    const job = use(e, async (account, session) => {
      const saved = binding(e)
      requireValid(
        saved?.connection === connection && allowed(e, saved.grant.source.repository),
      )
      return githubSync(['sync'], account, session, {
        store: e.store,
        read,
        watch: { connection },
      })
    })
      .then(
        () => {
          e.error = null
        },
        () => {
          e.error = connection
        },
      )
      .finally(() => {
        active.delete(job)
        e.job = null
      })
    active.add(job)
    e.job = job
  }
  async function list(space) {
    const sources = []
    for (const entry of spaces.get(space)?.values() ?? []) {
      const { kind, items } = entry
      if (kind === 'manager') continue
      const view = { kind, items }
      if (kind === 'github') {
        const saved = binding(entry)
        if (saved) {
          const { source, policy, includeExisting } = saved.grant
          const { imported, lastRun } = await localGithub(['status'], entry.store)
          view.sync = {
            repository: source.repository,
            visibility: source.visibility,
            connection: saved.connection,
            writer: policy.writer,
            includeExisting,
            imported,
            lastRun,
            health: entry.job
              ? 'running'
              : entry.error === saved.connection || !allowed(entry, source.repository)
                ? 'paused'
                : !lastRun
                  ? 'waiting'
                  : lastRun.failed
                    ? 'partial'
                    : clock() - Date.parse(lastRun.at) > 11 * 60000
                      ? 'stale'
                      : 'current',
          }
        }
      }
      sources.push(view)
    }
    return { sources }
  }
  async function change(space, choice, approval, check) {
    const { kind, item, mode, message } = choice
    const e = spaces.get(space)?.get(kind)
    requireValid(e && e.items.includes(item))
    const gh = kind === 'github'
    requireValid(
      gh
        ? ['future', 'all'].includes(mode) && message === 'none'
        : /^[a-f0-9]{64}$/.test(message) &&
            (['reference', 'capture'].includes(mode) ||
              (mode === 'expanded' && kind !== 'notion')),
    )
    const args = gh
      ? ['connect', item, ...(mode === 'all' ? ['--include-existing'] : [])]
      : [
          mode === 'reference' ? 'reference' : 'capture',
          item,
          message,
          ...(mode === 'expanded' ? [kind === 'linear' ? '--comments' : '--thread'] : []),
        ]
    if (approval) args.push('--approve', approval)
    return use(e, async (account, session) => {
      check()
      try {
        if (gh) {
          const result = await githubSync(args, account, session, { store: e.store, read })
          if (approval) {
            const saved = binding(e)
            schedule(e, saved.connection)
            return { connected: true }
          }
          const { source, counts, policy, notice, initial } = result
          return {
            approval: result.approval,
            source,
            counts,
            writer: policy.writer,
            readers: policy.audience.filter((a) => a[1]).map((a) => a[0]),
            notice,
            initial,
          }
        }
        const result = await commands[kind](args, account, session, options[kind])
        if (approval) return { created: result.created }
        return {
          approval: result.approval,
          writer: result.did,
          readers: result.audience.filter((a) => a.read).map((a) => a.did),
          notice: result.notice,
          value: result.value,
          localMessage: result.localMessage,
        }
      } catch (error) {
        ownersRoom(error)
        if (error instanceof UsageError)
          throw new IntegrationError(
            gh
              ? 'Check the GitHub login, installed lens, repository and audience. Review again.'
              : 'Check the source, message and audience. Review again.',
          )
        throw error
      }
    })
  }
  return {
    canManage: (space) => spaces.get(space)?.has('manager') === true,
    async manage(space, args, approval, guard) {
      const entry = spaces.get(space)?.get('manager')
      requireValid(entry, 'Ask the operator to configure app management.')
      return use(entry, async (account, session) => {
        requireValid(account.did === SpaceRef.parse(space).spaceDid)
        guard()
        try {
          return await appCommand(
            account,
            session,
            approval ? [...args, '--approve', approval] : args,
            null,
            guard,
          )
        } catch (error) {
          ownersRoom(error)
          if (error instanceof UsageError)
            throw new IntegrationError(
              'Check the app, settings and audience. Refresh sources and review again.',
            )
          throw error
        }
      })
    },
    list,
    change,
    async control(space, action, connection) {
      const e = spaces.get(space)?.get('github')
      requireValid(
        e && connection && binding(e)?.connection === connection,
        'Connection changed. Refresh sources.',
      )
      if (action === 'sync') schedule(e, connection)
      else {
        requireValid(action === 'disconnect')
        await e.store.lock(() => {
          requireValid(binding(e)?.connection === connection)
          e.store.remove()
        })
      }
      return {}
    },
    tick() {
      for (const entries of spaces.values()) {
        const e = entries.get('github')
        if (!e || e.job || closed) continue
        try {
          const saved = binding(e)
          if (
            saved &&
            e.error !== saved.connection &&
            allowed(e, saved.grant.source.repository) &&
            (!saved.lastRun || clock() - Date.parse(saved.lastRun.at) >= 300000)
          )
            schedule(e, saved.connection)
        } catch {
          /* Never schedule an unreadable or mismatched binding. */
        }
      }
    },
    async close() {
      closed = true
      await Promise.allSettled([...active])
    },
  }
}
