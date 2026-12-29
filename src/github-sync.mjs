// An explicit standing grant for one repository, importer, audience and mapping.
// Only metadata fingerprints and progress are saved. The Space holds the text.
import { randomUUID } from 'node:crypto'
import { UsageError } from './commands.mjs'
import { afterWrite, unproven } from './refusal.mjs'
import { hash } from './catalog.mjs'
import { KeyFound } from './secrets.mjs'
import { capturePolicy, catalogCommand } from './catalog-command.mjs'
import { capture, date, help, id, lens, request, target } from './github.mjs'

const scope = [
  ['issues', 'issues', 'Issue'],
  ['pullRequests', 'pull', 'PullRequest'],
  ['discussions', 'discussions', 'Discussion'],
]
const changed =
  'GitHub source, profile, audience or mapping changed. Review github status, disconnect and connect again.'
const incomplete =
  'Incomplete or changing GitHub inventory. No sync started. Check permissions and retry.'
const stopped = 'GitHub connection removed or replaced. Check github status.'
const limit = 20
const digest = /^[a-f0-9]{64}$/
function check(ok, message = incomplete) {
  if (!ok) throw new UsageError(message)
}

function identity(result, name) {
  const repo = result?.data?.repository,
    viewer = result?.data?.viewer
  check(
    !result?.errors && repo && viewer && typeof viewer.login === 'string' && viewer.login,
  )
  check(
    typeof repo.nameWithOwner === 'string' &&
      repo.nameWithOwner.toLowerCase() === name.toLowerCase() &&
      ['PUBLIC', 'PRIVATE', 'INTERNAL'].includes(repo.visibility),
    changed,
  )
  return {
    repository: repo.nameWithOwner,
    repositoryId: id(repo.id),
    visibility: repo.visibility,
    viewerId: id(viewer.id),
    viewer: viewer.login,
  }
}

// Walk stable creation order. A global updatedAt cursor can skip equal times,
// edits moving between pages, or a failed thread followed by a successful one.
export async function inventory(read, name, expected) {
  const { owner, repo } = target(name, true)
  const items = new Map()
  const counts = {}
  let source = expected
  for (const [field, path, type] of scope) {
    const query = `query Inventory($owner:String!, $repo:String!, $cursor:String) {
      viewer { id login }
      repository(owner:$owner, name:$repo) {
        id nameWithOwner visibility
        ${field}(first:100, after:$cursor, orderBy:{field:CREATED_AT,direction:ASC}) {
          totalCount pageInfo { hasNextPage endCursor }
          nodes { id number updatedAt comments { totalCount } }
        }
      }
    }`
    let cursor = null,
      count = 0
    const cursors = new Set()
    do {
      const result = await read(query, { owner, repo, cursor })
      const actual = identity(result, name)
      source ??= actual
      check(hash(source) === hash(actual), changed)
      const page = result.data.repository[field]
      check(Number.isSafeInteger(page?.totalCount) && page.totalCount >= 0)
      check(
        page.totalCount <= 10000,
        'GitHub sync supports up to 10,000 conversations per category.',
      )
      counts[field] ??= page.totalCount
      check(
        counts[field] === page.totalCount &&
          Array.isArray(page.nodes) &&
          page.nodes.length <= 100,
      )
      for (const node of page.nodes) {
        check(
          Number.isSafeInteger(node?.number) &&
            node.number > 0 &&
            Number.isSafeInteger(node.comments?.totalCount) &&
            node.comments.totalCount >= 0,
        )
        const sourceId = 'github.com/' + type + '/' + id(node.id)
        const key = hash(sourceId)
        const stamp = hash([node.number, date(node.updatedAt), node.comments.totalCount])
        check(!items.has(key))
        items.set(key, {
          key,
          stamp,
          sourceId,
          updatedAt: node.updatedAt,
          target: { owner, repo, path, number: node.number },
          url: 'https://github.com/' + source.repository + '/' + path + '/' + node.number,
        })
      }
      count += page.nodes.length
      check(
        count <= page.totalCount && page.pageInfo?.hasNextPage === count < page.totalCount,
      )
      if (count === page.totalCount) break
      cursor = page.pageInfo.endCursor
      check(
        typeof cursor === 'string' &&
          cursor &&
          page.nodes.length &&
          !cursors.has(cursor) &&
          cursors.size < 100,
      )
      cursors.add(cursor)
    } while (true)
  }
  return { source, counts, items }
}

const fingerprint = (state) =>
  hash([state.grant, state.connection, state.checkpoint, state.cursor, state.lastRun])
function save(store, state) {
  store.save({ ...state, checksum: fingerprint(state) })
}
function load(store) {
  const state = store.load()
  if (state)
    check(
      state.grant?.version === 1 && state.checksum === fingerprint(state),
      'Invalid GitHub sync state. Disconnect and review a new connection.',
    )
  return state
}
function status(state) {
  if (!state) return { connected: false }
  const { grant, checkpoint, lastRun } = state
  return {
    connected: true,
    ...grant,
    tracked: checkpoint.length,
    imported: checkpoint.filter((row) => row[2]).length,
    lastRun,
    notice: 'Saved consent only. Run github sync --dry-run to check current access.',
  }
}

export async function localGithub(args, store) {
  check(args.length === 1 && ['status', 'disconnect'].includes(args[0]), help)
  if (args[0] === 'status') return status(load(store))
  return store.lock(() => {
    store.remove()
    return {
      connected: false,
      notice: 'Future sync stopped. Existing Space copies remain.',
    }
  })
}

function sessionKey(session) {
  check(
    typeof session.profileId === 'string' && session.profileId,
    'Sign in with a named GitHub source profile.',
  )
  return hash(session.profileId)
}
async function connect(args, account, session, store, read) {
  const [, name, ...options] = args
  const includeExisting = options[0] === '--include-existing'
  if (includeExisting) options.shift()
  check(
    name &&
      (!options.length ||
        (options.length === 2 && options[0] === '--approve' && digest.test(options[1]))),
    help,
  )
  target(name, true)
  check(
    !load(store),
    'Already connected. Review github status and disconnect before replacing it.',
  )
  const profilePin = sessionKey(session)
  const { source, counts, items } = await unproven(() => inventory(read, name))
  const policy = await capturePolicy(account, session, lens.collection)
  check(
    policy.installation.digest === lens.digest,
    'Enable the bundled GitHub lens before connecting.',
  )
  const grant = { version: 1, profilePin, source, policy, includeExisting }
  const preview = {
    ...grant,
    automaticSharing: true,
    categories: scope.map(([, , type]) => type),
    counts,
    notice:
      'Sync publishes full newly visible and changed conversations, including earlier text and comments, without further review. All Space readers can keep copies. GitHub edits and deletions never erase them.',
    initial: includeExisting
      ? 'Include all existing conversations on sync.'
      : 'Skip current conversations until changed.',
  }
  const checkpoint = includeExisting
    ? []
    : [...items.values()].map(({ key, stamp }) => [key, stamp, false]).sort()
  const approval = hash([preview, checkpoint])
  if (!options.length) return { ...preview, preview: true, approval }
  check(
    approval === options[1],
    'Repository or project changed. Review github connect again.',
  )
  return store.lock(() => {
    check(!load(store), 'Already connected.')
    const state = {
      grant,
      connection: randomUUID(),
      checkpoint,
      cursor: null,
      lastRun: null,
    }
    save(store, state)
    return status(state)
  })
}

async function sync(args, account, session, store, read, watch) {
  check(
    args.length === 1 ||
      (args.length === 2 && ['--refresh', '--dry-run'].includes(args[1])),
    help,
  )
  const state = load(store)
  check(state, 'Use github connect OWNER/REPO first.')
  const { grant, connection } = state
  if (watch) {
    watch.connection ??= connection
    check(watch.connection === connection, stopped)
  }
  const { policy, source } = grant
  check(
    grant.profilePin === sessionKey(session) && policy.installation.digest === lens.digest,
    changed,
  )
  check(
    hash(await capturePolicy(account, session, lens.collection)) === hash(policy),
    changed,
  )
  const { items, counts } = await unproven(() => inventory(read, source.repository, source))
  const checkpoint = new Map(state.checkpoint.map((row) => [row[0], row]))
  // Missing upstream objects never authorize deletion. Preserve old stamps
  // across temporary loss of visibility, including the skipped baseline.
  if (args[1] === '--refresh') {
    for (const row of checkpoint.values()) if (row[2]) row[1] = null
  }
  const pending = [...items.values()].filter(
    ({ key, stamp }) => checkpoint.get(key)?.[1] !== stamp,
  )
  const start = Math.max(
    0,
    pending.findIndex((item) => item.key === state.cursor),
  )
  const batch = [...pending.slice(start), ...pending.slice(0, start)].slice(0, limit)
  const report = {
    repository: source.repository,
    space: policy.space,
    writer: policy.writer,
    counts,
    pending: pending.length,
    remaining: pending.length - batch.length,
  }
  if (args[1] === '--dry-run')
    return { ...report, dryRun: true, next: batch.map((item) => item.url) }
  const receipts = [],
    failed = []
  async function commit(run) {
    return store.lock(async () => {
      check(load(store)?.connection === connection, stopped)
      await run()
      state.checkpoint = [...checkpoint.values()]
      save(store, state)
    })
  }
  if (args[1] === '--refresh') await commit(() => {})
  const boundRead = async (query, variables) => {
    const result = await read(query, variables)
    check(hash(identity(result, source.repository)) === hash(source), changed)
    return result
  }
  // From here an earlier item may already be in the Space.
  const share = async (item) => {
    let record
    try {
      record = await capture(boundRead, item.target)
      check(
        record.sourceId === item.sourceId && record.updatedAt === item.updatedAt,
        'Conversation changed. Retry sync.',
      )
    } catch (error) {
      if (!(error instanceof UsageError) || error.message === changed) throw error
      failed.push({ url: item.url, reason: error.message })
      return
    }
    const review = (args) =>
      catalogCommand(account, session, args, () => JSON.stringify(record))
    const preview = await review(['capture']).catch((error) => {
      if (!(error instanceof KeyFound)) throw error
      failed.push({ url: item.url, reason: error.message })
    })
    if (!preview) return
    const { space, writer, audience, installation } = preview
    check(hash({ space, writer, audience, installation }) === hash(policy), changed)
    await commit(async () => {
      const result = await review(['capture', '--approve', preview.approval])
      checkpoint.set(item.key, [item.key, item.stamp, true])
      receipts.push({ url: item.url, created: result.created, ref: result.ref })
    })
  }
  for (const item of batch) await afterWrite(() => share(item))
  const finish = () => {
    state.cursor =
      pending.length > batch.length
        ? pending[(start + batch.length) % pending.length].key
        : null
    state.lastRun = {
      at: new Date().toISOString(),
      processed: receipts.length,
      failed: failed.length,
      remaining: report.remaining,
    }
  }
  await afterWrite(() => commit(finish))
  return { ...report, receipts, failed }
}

export async function githubSync(args, account, session, { store, read = request, watch }) {
  check(
    account?.did === session?.identifier && session?.role === 'source:' + lens.collection,
    'Use the source:at.droidspace.source.github profile.',
  )
  if (args[0] === 'connect') return connect(args, account, session, store, read)
  check(args[0] === 'sync', help)
  return store.singleRun(() => sync(args, account, session, store, read, watch))
}

/**
 * One pass after the other. While only the person can do something, such as confirming what
 * becomes readable again, it tries again after each wait, so it goes on by itself after that.
 * `refuse` gets each reason once. Every other failure ends it.
 */
export async function watching(pass, { wait, report, refuse }) {
  let told
  for (;;) {
    try {
      report(await pass())
      told = undefined
    } catch (error) {
      if (!error?.needs) throw error
      if (error.message !== told) refuse(error)
      told = error.message
    }
    await wait()
  }
}
