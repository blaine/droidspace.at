// What a view of a Space leaves out, and why. One bad record or silent writer
// must not stop anyone else, so a write asks only about what it needs. Nothing
// here repeats what a record says. Reasons are these fixed words.
import { identity, recordId, ref } from './model.mjs'
import { time } from './limit.mjs'
import { retryable, UsageError } from './refusal.mjs'

const records = {
  invalid: 'it is malformed',
  'cross-thread': 'it replies across conversations',
}
const writers = {
  'too-many-requests': 'a server got too many requests and answers no more for now',
  unavailable: 'their server cannot be read now',
  'too-large': 'their records exceed the size limit',
  // Only ever the reader's own account.
  unlisted: "the Space's server doesn't list it as a writer",
}
// What helps. More records than fit won't fit later either.
function again(reason, rows, can, most = () => Infinity) {
  if (reason === 'too-large')
    return ' Trying again does not help. Whoever shared them can run droidspace withdraw list to see what takes the room, and take back what nobody needs.'
  if (reason === 'unavailable') return ' Try again later.'
  if (reason === 'unlisted')
    return ' Its records still exist. Try again later. If that does not help, a new message from this account gets it listed again, with all of them.'
  const times = rows.map((row) => Math.min(row.retryAfter ?? 0, most(row)))
  return ` In ${time(Math.max(...times))}, the same request can ${can}.`
}
// Former writers whose records the owner kept readable, and whom nobody can read now. Their
// servers may be gone for good, so nobody waits for them, and keptWriters speaks of them
// instead of incomplete. Whoever may write again can answer, and stays there. So does the
// reading account, which needs the reason and the time to take back what it shared.
export function silentWriters(result) {
  const { unread = [], writing = [], own } = result?.kept ?? {}
  return unread.filter((repo) => repo !== own && !writing.includes(repo))
}
/**
 * Whether a read lacks anything that a later one may have. Ask this, and never `omitted`
 * alone, before concluding that something isn't there. Takes a read, a view or an answer.
 */
export const lacks = (view) =>
  !!(view?.omitted || view?.keptWriters?.unread || silentWriters(view).length)
// What an answer names as left out for now.
function leftNow(result) {
  const silent = new Set(silentWriters(result))
  return (result?.excluded ?? []).filter((row) => row.collection || !silent.has(row.repo))
}
const idOf = ({ snapshot }, row) => recordId(ref(snapshot.space, row))

// For display. Whole writers come first, then records one writer at a time, so
// that a flood from one cannot hide the others.
export function leftOut(result, limit = 20) {
  const seen = new Map()
  return leftNow(result)
    .map((row) => {
      const turn = row.collection ? (seen.get(row.repo) ?? 0) + 1 : 0
      seen.set(row.repo, turn)
      return { row, turn }
    })
    .sort((a, b) => a.turn - b.turn)
    .slice(0, limit)
    .map(({ row }) => {
      const { reason, ...location } = row
      return { ...location, ...(row.collection && { id: idOf(result, row) }), reason }
    })
}
// One writer's server can ask for a day. Nobody else has to wait that long, because the
// answer still has the rest, so `about` says an hour at most. `retryAfter` is what it said.
const longestWait = 3600
// First what to do now. A model that read only when to ask again waited, and answered nothing.
const goOn = ' Answer now with what is here, and say what may be missing.'
const listed =
  ' unmapped lists the kinds of records that get their rules for reading from there.'
// For every answer that lacks whole writers, because what it doesn't find may be theirs.
// A bad record is no reason to try again, so `omitted` only counts those.
export function incomplete(result, limit = 5) {
  const rows = leftNow(result).filter((row) => !row.collection)
  if (!rows.length) return {}
  // The reader's own records are worth the whole wait.
  const most = (row) => (row.repo === result.ownLimit ? Infinity : longestWait)
  const about = Object.keys(writers)
    .map((reason) => [reason, rows.filter((row) => row.reason === reason)])
    .filter(([, found]) => found.length)
    .map(([reason, found]) => {
      const count =
        reason === 'unlisted'
          ? 'this account'
          : found.length === 1
            ? '1 writer'
            : found.length + ' writers'
      const now = reason === 'too-many-requests' ? goOn : ''
      const why = writers[reason] + '.' + now + again(reason, found, 'show more', most)
      return `Everything by ${count} is missing here, because ${why}`
    })
    .join(' ')
  const { unmapped = [] } = result
  const more = {
    ...(rows.length > limit && { total: rows.length }),
    ...(unmapped.length && { unmapped }),
  }
  const mapping = unmapped.length
    ? listed + " Those can't be read now either, whoever shared them."
    : ''
  return {
    incomplete: { about: about + mapping, writers: rows.slice(0, limit), ...more },
  }
}
// The console shows it to somebody who asked nothing and has nothing to answer.
export const forPeople = ({ incomplete: told, ...view }) => ({
  ...view,
  ...(told && { incomplete: { ...told, about: told.about.replace(goOn, '') } }),
})
// A local mapping reads its kind without the project's. It can't bring back words that
// the choice for an app holds back.
function kindsWith({ unmapped = [], limited = [], ...rest }, lenses) {
  const local = new Set(lenses.map((lens) => lens.collection.toLowerCase()))
  const reads = (kind) => local.has(kind.toLowerCase())
  const kinds = [...unmapped.filter((kind) => !reads(kind)), ...limited.filter(reads)]
  return {
    ...rest,
    ...(kinds.length && { unmapped: kinds.sort() }),
    ...(limited.length && { limited }),
  }
}
/** The same read for somebody with these local mappings. Doing it twice changes nothing. */
export const withLocal = (result, lenses) => ({
  ...kindsWith(result, lenses),
  ...(result.former && { former: kindsWith(result.former, lenses) }),
  ...(result.kept && { kept: kindsWith(result.kept, lenses) }),
})
/** An account whose reads know the local mappings, for the answers that don't use them. */
export function knowingLocal(account, load) {
  const told = async (result) => {
    const parts = [result, result?.former, result?.kept]
    const named = parts.some((r) => r?.unmapped || r?.limited)
    // Whoever has a broken file can still read messages. What needs the file says so.
    return named ? withLocal(result, await load().catch(() => [])) : result
  }
  const open = (...at) => {
    const project = account.open(...at)
    return {
      ...project,
      snapshot: async (...args) => await told(await project.snapshot(...args)),
      async snapshotWithCollections(...args) {
        const found = await project.snapshotWithCollections(...args)
        return { ...found, result: await told(found.result) }
      },
    }
  }
  return { ...account, open }
}
const enumerated = (names) =>
  names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.at(-1) : names[0]
// What people call the records of our own apps.
const called = {
  'at.droidspace.linear.issue': 'issues from Linear',
  'at.droidspace.github.conversation': 'pull requests or issues from GitHub',
}
/** The records of these kinds, as people call them. */
export function recordsOf(kinds) {
  const names = kinds.map((kind) => called[kind] ?? kind)
  if (kinds.every((kind) => called[kind])) return enumerated(names)
  const some = enumerated(names.slice(0, 3))
  return kinds.length === 1
    ? `records of the kind ${some}`
    : `records of ${kinds.length} kinds, ${kinds.length > 3 ? 'such as ' : ''}${some}`
}
/** That there are no records of these kinds, up to the verb, which has two forms. */
export function noneOf(kinds, are, arent) {
  const names = kinds.map((kind) => called[kind] ?? kind)
  if (kinds.every((kind) => called[kind])) return `No ${names.join(' and no ')} ${are}`
  const some = enumerated(names.slice(0, 3))
  return kinds.length === 1
    ? `Records of the kind ${some} ${arent}`
    : `Records of ${kinds.length} kinds, ${kinds.length > 3 ? 'such as ' : ''}${some}, ${arent}`
}
// Whether there were any such records isn't known.
function unreadable(kinds, one) {
  if (!kinds.length) return ''
  const who = one
    ? 'that account'
    : `one ${kinds.length > 1 ? 'or more ' : ''}of these accounts`
  return ` ${noneOf(kinds, 'can', "can't")} be read here either, whoever shared them, because the rules for reading them came from ${who}.`
}
// For every answer about what was shared. Whoever lost write access is hidden from
// everyone, and another try changes nothing. Whether an account had taken its records back
// before isn't known here. Only the owner's reads name the accounts.
export function formerWriters(result, limit = 5) {
  const { total, accounts, own, unmapped = [] } = result?.former ?? {}
  if (!total) return {}
  const one = total === 1
  const who = one ? '1 account that' : total + ' accounts that'
  const [mine, among] = [
    " It is the account you're reading with.",
    " The account you're reading with is one of them.",
  ]
  const you = own ? (one ? mine : among) : ''
  const about = `${who} shared here lost write access.${you} Nothing ${one ? 'it' : 'they'} shared is shown, so a later correction may be missing.${unreadable(unmapped, one)}`
  const more = {
    ...(unmapped.length && { unmapped }),
    ...(accounts && { accounts: accounts.slice(0, limit) }),
  }
  return { formerWriters: { total, about, ...more } }
}
// Where an answer has the records that it shows. A record can hold anything, also something
// that looks like one of ours, so nothing else is looked at.
const holding = new Set(
  [
    'matches partials leads contexts items item resource record records linked citedBy',
    'relations replies decision decisions alternatives question followups latest citedMatches',
    'source evidence history commits links threads citations conversations questions',
    'commit goesOn last older thread latestMessage gitLinks unresolvedQuestions',
    'unansweredQuestions changes overlapLeads possibleStaleAssumptions first other suggested',
  ]
    .join(' ')
    .split(' '),
)
// Rows that don't say who shared them, because one account shared them all.
const allBy = new WeakMap()
export const sharedOnlyBy = (rows, did) => (allBy.set(rows, did), rows)
function sharing(answer, accounts) {
  const found = new Set()
  const visit = (value) => {
    if (accounts.has(allBy.get(value))) found.add(allBy.get(value))
    if (Array.isArray(value)) return value.forEach(visit)
    if (!value || typeof value !== 'object') return
    for (const did of [value.sharedBy, value.ref?.repo, value.writer, value.repo])
      if (accounts.has(did)) found.add(did)
    for (const [key, child] of Object.entries(value)) if (holding.has(key)) visit(child)
  }
  visit(answer)
  return [...found].sort()
}
// Those of whom something is shown, and who can no longer share.
export function cannotShare(result) {
  const { accounts = [], writing = [] } = result?.kept ?? {}
  return accounts.filter((repo) => !writing.includes(repo))
}
/**
 * Beside records of accounts that lost write access, if the owner kept them readable, and
 * whenever such an account can't be read now. `answer` is what is shown. Without it, this
 * says only what can't be read. Nothing is said of who chose this, or why.
 */
export function keptWriters(result, answer, limit = 5) {
  const { unmapped = [] } = result?.kept ?? {}
  const gone = new Set(cannotShare(result))
  const shown = answer && gone.size ? sharing(answer, gone) : []
  const unread = silentWriters(result).length
  if (!shown.length && !unread) return {}
  const [one, single] = [shown.length === 1, unread === 1]
  const about = [
    shown.length &&
      `${one ? '1 account' : shown.length + ' accounts'} whose records are shown here can no longer share. ${one ? 'It' : 'They'} can't correct them any more, but others can.`,
    unread &&
      `${single ? '1 account' : unread + ' accounts'} that shared here no longer can, and what ${single ? 'it' : 'they'} shared can't be read now. So a later correction may be missing. Another try later can help.${unreadable(unmapped, single)}`,
  ]
  const more = {
    ...(shown.length && { accounts: shown.slice(0, limit) }),
    ...(unread && unmapped.length && { unmapped }),
  }
  const told = { total: shown.length, about: about.filter(Boolean).join(' '), unread }
  return { keptWriters: { ...told, ...more } }
}
// It stands where the other notices are, and never below what it is about.
const above = ['formerWriters', 'incomplete', 'outcome', 'omitted', 'space', 'untrusted']
const below = ['matches', 'items', 'item', 'resource', 'decisions', 'audience', 'next']
/** The finished answer with that notice, if it needs one. */
export function withKept(answer, result) {
  const { keptWriters: before, ...rest } = answer
  const { keptWriters: told } = keptWriters(result, rest)
  if (!told) return before ? rest : answer
  const entries = Object.entries(rest)
  const at = (names) => entries.findIndex(([key]) => names.includes(key))
  const after = at([above.find((key) => key in rest)]) + 1
  const first = at(below)
  entries.splice(first < 0 ? after : Math.min(after, first), 0, ['keptWriters', told])
  return Object.fromEntries(entries)
}
/** The same for whoever only has the project. `lenses` are the local mappings, if any. */
export async function tellingKept(project, run, lenses = []) {
  let last
  const seen = (result) => ((last = result), result)
  const watched = {
    ...project,
    snapshot: async (...args) => seen(await project.snapshot(...args)),
    async snapshotWithCollections(...args) {
      const found = await project.snapshotWithCollections(...args)
      seen(found.result)
      return found
    },
  }
  const answer = await run(watched)
  return last?.kept ? withKept(answer, withLocal(last, lenses)) : answer
}
// Beside an answer that found nothing.
export const inconclusive = (view, note) =>
  view.incomplete || view.keptWriters?.unread
    ? `This read was incomplete, so what you look for may still be there. ${note}`
    : note

// For an error. It has only words, so it counts what an answer lists. Nothing is here to
// answer with, and what somebody wants to share may need what is missing.
function inWords({ about, unmapped = [] }) {
  const { length } = unmapped
  const kinds =
    length === 1 ? '1 kind of records gets its' : length + ' kinds of records get their'
  return about.replace(goOn, '').replace(listed, ` ${kinds} rules for reading from there.`)
}

// For something that is not in a view. If the view lacks anything, it may only be out
// of reach for now. That comes first, or a reader takes it for missing.
const explained = new WeakSet()
export const saysWhy = (error) => explained.has(error)
export function outOfReach(error, view) {
  // It may be by someone whose records nobody gets any more. Another try won't help.
  const { formerWriters: gone } = view.former ? formerWriters(view) : view
  if (gone) error.message += ' ' + gone.about
  const { keptWriters: silent } = view.kept ? keptWriters(view) : view
  if (silent?.unread) {
    error.message += ' ' + silent.about
    explained.add(error)
  }
  if (!lacks(view)) return error
  const { incomplete: reason } = view.excluded ? incomplete(view) : view
  if (reason) {
    error.message = `${inWords(reason)} That can include what you asked for. Otherwise: ${error.message}`
    explained.add(error)
  }
  return retryable(error)
}
// What was approved covers records that this read may lack. Then it can't tell whether
// anything changed.
export function incomparable(error, result) {
  const { incomplete: reason } = incomplete(result)
  const { keptWriters: silent } = keptWriters(result)
  if (!reason && !silent) return error
  const why = [reason && inWords(reason), silent?.about].filter(Boolean).join(' ')
  const now = new UsageError(
    `This read was incomplete, so it can't be compared with what was approved. ${why} If that doesn't help, run it without --approve for a new preview.`,
  )
  explained.add(now)
  return retryable(now)
}
// For a preview. Never part of an approval, or anyone could void a review by
// adding a bad record.
export const omission = (result) => ({
  ...(result?.omitted && {
    omitted: result.omitted,
    omittedNotice:
      'Some records or writers are left out of this view. Run droidspace brief with a reader, writer or owner login to list them.',
    ...incomplete(result),
  }),
  ...keptWriters(result),
})

// Why this view lacks a record, if it was left out. The caller may know only
// its ID, or only its writer.
export function absent(result, { id, repo }) {
  const excluded = result?.excluded ?? []
  const row = id && excluded.find((e) => e.collection && idOf(result, e) === id)
  if (row)
    return new UsageError(
      `Record ${id} by ${row.repo} is left out of this Space because ${records[row.reason]}.`,
    )
  const writer = excluded.find((e) => !e.collection && e.repo === repo)
  if (writer) {
    const next = again(writer.reason, [writer], 'work')
    const error = new UsageError(
      `This needs a record by ${repo}, but ${writers[writer.reason]}.${next}`,
    )
    explained.add(error)
    return retryable(error)
  }
}
// A key made from a record's content has something else under it. It may be a record
// that this view leaves out. Never pass it for a repeat.
export const taken = (ref) =>
  new UsageError(
    `Another record of yours, ${recordId(ref)}, already has the key of this one. Nothing was written.`,
  )
export function requireWriter(result, repo) {
  const error = absent(result, { repo })
  if (error) throw error
}
// A former writer's offers and mappings stay readable, so that what they shared does. The
// owner can't choose them for anything new. Ask this before requireWriter(), which would
// say to try again later if that account's server is silent, and that never helps here.
const choosing = {
  app: [
    "This app can't be installed now, because the account that offered it",
    'Install the app from an offer by somebody else who can write. This offer',
  ],
  mapping: [
    "This mapping can't be chosen now, because the account that shared it",
    'Choose a mapping by somebody else who can write. This one',
  ],
}
export function requireActive(result, repo, what) {
  const { accounts = [], unread = [] } = result?.kept ?? {}
  if (!accounts.includes(repo) && !unread.includes(repo)) return
  const [refused, instead] = choosing[what]
  // Whether anything of an account that can't be read is still there isn't known.
  const before = accounts.includes(repo) ? ' What it shared before stays readable.' : ''
  throw new UsageError(
    `${refused} was removed or made a reader, and hasn't shared anything here since.${before} ${instead} works again only after that account shares something new here, and it needs write access for that.`,
  )
}
// Before a write that needs its account's records only to know whether a key is free.
// An unlisted account has to be able to write, because that gets it listed again. Its own
// server refuses a second record under the same key.
export function requireKey(result, at) {
  const unlisted = (e) => !e.collection && e.repo === at.repo && e.reason === 'unlisted'
  const error = !result?.excluded?.some(unlisted) && absent(result, at)
  if (error) throw error
}

// Every record that a new one refers to must be in the view at the revision
// that the writer reviewed. The new one must then be in the view itself.
export function requireUsable(result, rows) {
  const { space } = result.snapshot
  for (const { value } of rows)
    for (const target of [value.thread, value.replyTo, ...(value.citations ?? [])]) {
      if (!target) continue
      const id = recordId(target)
      const cid = result.revisions.get(identity(target))
      const name = id + ' by ' + target.repo
      if (!cid)
        throw (
          absent(result, { id, repo: target.repo }) ??
          retryable(new UsageError('A referenced project record is missing: ' + name))
        )
      if (target.cid && target.cid !== cid)
        throw new UsageError('A referenced record changed since its review: ' + name)
    }
  for (const row of rows)
    if (!result.revisions.has(identity(ref(space, row)))) {
      const lost = result.excluded.find(
        (e) => identity(ref(space, e)) === identity(ref(space, row)),
      )
      throw new UsageError('The Space would leave out this record: ' + lost.reason)
    }
}
