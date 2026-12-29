// All records of one kind, for somebody who asks for every issue or every decision. A search
// ranks passages, so it shows some of them and says nothing of their state.
import { isOld, opening } from './recall.mjs'
import { outOfReach, sharedOnlyBy } from './left-out.mjs'
import { UnknownKind } from './refusal.mjs'
import { inKind } from './signpost.mjs'

// Without an app and without a record of it, each of these is still a kind.
const own =
  'thread question answer exchange decision alternative observation gitLink'.split(' ')

const fold = (text) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
// News is no plural of new.
const single = (name) =>
  name.endsWith('news') ? name : name.replace(/ies$/, 'y').replace(/(?<=..)s$/, '')
// A name can end in s without being a plural, such as status or address. So it stands for
// itself first.
const formsOf = (name) => [
  ...new Set([name, single(name), name.replace(/(?<=..s)es$/, '')]),
]

// The words of a name such as githubPullRequest, and every run of them.
function within(kind) {
  const words = kind.split(/(?<=[a-z0-9])(?=[A-Z])|[_-]+/).map(fold)
  return words.flatMap((_, i) =>
    words.slice(i).map((_, n) => words.slice(i, i + n + 1).join('')),
  )
}
/** The kinds that a name means: the one that is called so, or else those with its words. */
export function kindsNamed(name, kinds) {
  const forms = fold(name) ? formsOf(fold(name)) : []
  for (const word of forms) {
    const same = kinds.filter((kind) => fold(kind) === word)
    if (same.length) return same
  }
  return kinds.filter((kind) => within(kind).some((word) => forms.includes(word)))
}
// Agents ask for conversations, which we call threads. An app's kind of that name comes first,
// and one that only has the word in it stands beside ours.
function kindsToList(name, kinds) {
  const isTalk = (text) => single(fold(text)) === 'conversation'
  const named = kindsNamed(name, kinds)
  if (!isTalk(name)) return named.length ? named : kindsNamed(name, own)
  const same = kinds.filter(isTalk)
  return same.length ? same : [...named, 'thread']
}
// How many current records there are of each kind, also of one that a mapping could read.
function counted({ resources }, mappings) {
  const counts = new Map(mappings.map(({ kind }) => [kind, 0]))
  for (const r of resources)
    if (r.kind && !isOld(r)) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1)
  return new Map([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))
}
const listed = (kinds) =>
  kinds.length === 1
    ? 'the kind ' + kinds[0]
    : `the kinds ${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}`

const asking = new Set('all current every give list overview show state status'.split(' '))
/** A search for nothing but a kind finds some passages or none. Say how to list that kind. */
export function kindHint(terms, view, mappings) {
  const words = terms.filter((term) => !asking.has(term)).join(' ')
  const counts = counted(view, mappings)
  const kinds = kindsNamed(words, [...counts.keys()]).filter((kind) => counts.get(kind))
  if (!kinds.length) return
  const total = kinds.reduce((sum, kind) => sum + counts.get(kind), 0)
  const known = (word) => kindsNamed(word, kinds).length === kinds.length
  const name = kinds.length === 1 ? kinds[0] : formsOf(fold(words)).findLast(known)
  const count = total === 1 ? 'is 1 record' : `are ${total} records`
  return `There ${count} of ${listed(kinds)}. ${inKind(name)}`
}

const short = (text) => (text.length > 160 ? text.slice(0, 160).toWellFormed() + '…' : text)

// How many records are in each state, the most common first.
function tally(rows) {
  const counts = new Map()
  for (const state of rows.flatMap((r) => [
    ...new Set(statesOf(r).map((p) => short(p.text))),
  ]))
    counts.set(state, (counts.get(state) ?? 0) + 1)
  const states = [...counts].sort(([, a], [, b]) => b - a)
  const more = states.length - 20
  return {
    states: Object.fromEntries(states.slice(0, 20)),
    ...(more > 0 && { otherStates: more }),
  }
}
// A state is only what the mapping calls one. Nothing here reads it from other words. Of an
// older copy, a list doesn't say it: these are words too, and somebody may have changed them.
const statesOf = (r) => (isOld(r) ? [] : r.passages.filter((p) => p.field === 'state'))
const canSay = (kind, rows, mappings) =>
  mappings.some((m) => m.kind === kind && m.fields.includes('state')) ||
  rows.some((r) => r.kind === kind && statesOf(r).length)
function stateless(kind, rows, mappings) {
  if (canSay(kind, rows, mappings)) {
    const without = rows.filter((r) => !isOld(r) && !statesOf(r).length).length
    return (
      without &&
      `${without} of these records of the kind ${kind} don't say their state, or the owner's choice holds it back, as heldBack then says.`
    )
  }
  if (mappings.some((m) => m.kind === kind))
    return `The app's mapping for ${kind} names no state, so this list has none.`
  return rows[0]?.source === 'droidspace'
    ? `Conversations, messages and Git links have no state, so this list has none for ${kind}.`
    : `The built-in connector for ${kind} shared no state, so this list has none.`
}

/** `rows` are all records in the order of the pages. `appOf` gives the app behind one. */
export function listKind(view, mappings, name, options) {
  const { rows, all, after, atOnce, appOf, titleOf } = options
  const { untrusted, automaticSharing, space } = view
  const { omitted, incomplete, formerWriters, keptWriters } = view
  const flags = { untrusted, automaticSharing, space }
  const lacks = {
    ...(omitted && { omitted }),
    ...(incomplete && { incomplete }),
    ...(formerWriters && { formerWriters }),
  }
  const why = [incomplete && 'incomplete', keptWriters?.unread && 'keptWriters']
  const telling = why.filter(Boolean)
  const now = telling.length
    ? ` Some can be missing, and ${telling.join(' and ')} ${telling.length > 1 ? 'say' : 'says'} why.`
    : omitted
      ? ` This read leaves out ${omitted === 1 ? '1 record' : omitted + ' records'}, which can be of this kind.`
      : ''
  const missing =
    now +
    (formerWriters
      ? " Some can be hidden because an account lost write access, and formerWriters says more. Repeating this won't bring those back."
      : '')
  const counts = counted(view, mappings)
  const kinds = kindsToList(name, [...counts.keys()])
  if (!kinds.length) {
    const there = [...counts].map(([kind, count]) => `${kind} (${count})`).join(', ')
    const instead = there
      ? `That says nothing about what is shared. These kinds exist, with the number of current records: ${there}. Repeat this with one of them.`
      : 'This read found no records of any kind.'
    // Of what this read lacks, outOfReach says the rest.
    throw outOfReach(
      new UnknownKind(
        `Nothing was listed, because there is no kind called ${JSON.stringify(name)} here. ${instead}${telling.length ? '' : now}`,
      ),
      view,
    )
  }
  const every = rows.filter((r) => kinds.includes(r.kind))
  const chosen = every.filter((r) => all || !isOld(r))
  const from = after ? rows.findIndex((r) => r.id === after) + 1 : 0
  const rest = rows.slice(from).filter((r) => chosen.includes(r))
  const page = rest.slice(0, atOnce)
  const truncated = rest.length > page.length
  const withState = new Set(kinds.filter((kind) => canSay(kind, chosen, mappings)))
  const accounts = new Set(chosen.map((r) => r.ref.repo))
  const apps = new Map(
    chosen.map((r) => [r.ref.repo + '/' + r.ref.collection, appOf(r.ref)?.app]),
  )
  const about = kinds
    .map((kind) =>
      stateless(
        kind,
        chosen.filter((r) => r.kind === kind),
        mappings,
      ),
    )
    .filter(Boolean)
  const what = `${all ? '' : 'current '}${chosen.length === 1 ? 'record' : 'records'} of ${listed(kinds)}`
  const count =
    page.length === chosen.length
      ? 'all ' + page.length
      : `${page.length} of ${chosen.length}`
  const older = all ? 0 : every.length - chosen.length
  const items = page
    .map((r) => ({ ...r, title: titleOf(r) ?? '' }))
    .sort((a, b) => a.title.localeCompare(b.title, 'en', { numeric: true }))
    .map((r) => {
      const {
        id,
        kind,
        title,
        ref,
        revision,
        createdAt,
        observation,
        followups,
        heldBack,
        messageId,
        passages,
      } = r
      const said = statesOf(r).map((p) => p.text)
      const states = said.slice(0, 5).map(short)
      // The title of a message is its first words.
      const named = messageId ? opening(passages[0].text) : { text: short(title) }
      const cut = [title, ...said].some((text) => text.length > 160)
      const clipped = named.clipped ?? (said.length > 5 || cut)
      const unclear = observation && !['only', 'latest'].includes(observation.status)
      return {
        title: named.text,
        ...(withState.has(kind) &&
          !isOld(r) && {
            state: states.length > 1 ? states : (states[0] ?? null),
          }),
        ...(clipped && { clipped }),
        citation: passages[0]?.citation ?? null,
        id,
        ...(kinds.length > 1 && { kind }),
        ...(revision !== undefined && { revision }),
        ...(createdAt && { createdAt }),
        ...(accounts.size > 1 && { sharedBy: ref.repo }),
        ...(unclear && { observation }),
        ...(followups && { followups: { total: followups.total } }),
        ...(heldBack && { heldBack }),
      }
    })
  return {
    showing: `${chosen.length ? `Shows ${count} ${what}` : `There is no ${all ? '' : 'current '}record of ${listed(kinds)}`}.${truncated ? ' For more, repeat this with the value of next as after.' : ''}${missing} What was not shared here is not in the list.`,
    total: chosen.length,
    truncated,
    ...(truncated && { next: page.at(-1).id }),
    ...lacks,
    ...(withState.size && tally(chosen)),
    ...(about.length && { withoutState: about.join(' ') }),
    ...(older && {
      superseded: {
        total: older,
        about:
          'Older copies, each replaced by a newer one. To list them too, repeat with all.',
      },
    }),
    items: accounts.size === 1 ? sharedOnlyBy(items, [...accounts][0]) : items,
    ...([...apps.values()].some(Boolean) && { apps: [...apps.values()].filter(Boolean) }),
    ...flags,
  }
}
