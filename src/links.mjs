// From a decision, conversation, commit or app record to what other apps share
// about it. Only links and full commit IDs in the records count, never a guess
// from similar words.
import { runAction } from './collaboration.mjs'
import { tellingKept } from './left-out.mjs'
import {
  appBeside,
  aside,
  dated,
  itemKey,
  memoryAndState,
  unsigned,
  writer,
} from './memory.mjs'
import { isOld, namesWriter, unnamed } from './recall.mjs'

export const linkActions = ['related', 'commits', 'threads-for']
const native = (item) => item.source === 'droidspace'
const linkedIds = (item, kind) =>
  item.relations
    .filter((e) => e.status === 'linked' && (!kind || e.kind === kind))
    .map((e) => e.id)
const fullOid = /(?<![0-9a-f])(?:[0-9a-f]{64}|[0-9a-f]{40})(?![0-9a-f])/g
const oidsIn = (text) => text.match(fullOid) ?? []
const isOid = (text) => oidsIn(text)[0] === text
const gitLinksOf = ({ resources }) =>
  resources.filter((r) => r.kind === 'gitLink' && native(r))
const oidOf = (link) => link.passages[0].text.split(' ').at(-1)
// What people wrote. The title and the source are on the record itself, and a bare
// ID, date or address says nothing alone.
const bare = (p) =>
  isOid(p.text) || namesWriter(p) || (!p.authorId && /^[\x21-\x7e]+$/.test(p.text))
const mostlyId = ({ text }) => !!oidsIn(text).length && text.split(/\s+/).length <= 4
const telling = ({ title, passages }) =>
  passages.filter(
    (p) => !['title', 'source'].includes(p.field) && p.text !== title && !bare(p),
  )

// The messages and commits that lead from one record to others. `first` are the
// ones that it names itself.
export function linksOf(view, item) {
  const gitLinks = gitLinksOf(view)
  if (!native(item)) {
    const first = linkedIds(item)
    const own = new Set(item.passages.map((p) => p.text).filter(isOid))
    const about = gitLinks.filter(
      (g) => own.has(oidOf(g)) || linkedIds(g, 'cites').some((id) => first.includes(id)),
    )
    return {
      self: item,
      first,
      ids: new Set([...first, ...about.flatMap((g) => linkedIds(g, 'cites'))]),
      oids: new Set([...own, ...about.map(oidOf)]),
      gitLinks: about.filter((g) => own.has(oidOf(g))).map((g) => g.id),
    }
  }
  if (item.kind === 'gitLink') return commitLinks(view, [item])
  const within =
    item.kind === 'thread'
      ? view.resources.filter((r) => native(r) && linkedIds(r, 'thread').includes(item.id))
      : []
  const ids = new Set([item.id, ...within.map((r) => r.id)])
  const about = gitLinks.filter(
    (g) => ids.has(g.id) || linkedIds(g, 'cites').some((id) => ids.has(id)),
  )
  const beside = concludes(item) ? linkedIds(item, 'cites') : []
  return { first: [item.id], ids, beside, oids: new Set(about.map(oidOf)) }
}
// A commit leads to the messages that its Git links cite, and to their threads.
function commitLinks(view, links, oids = links.map(oidOf)) {
  const first = links.flatMap((g) => [g.id, ...linkedIds(g, 'cites')])
  const homes = new Set(links.flatMap((g) => linkedIds(g, 'thread')))
  const within = view.resources.filter(
    (r) => native(r) && linkedIds(r, 'thread').some((id) => homes.has(id)),
  )
  const ids = new Set([...first, ...homes, ...within.map((r) => r.id)])
  return { first, ids, oids: new Set(oids) }
}

// One quotation of each kind before a second of any, and what somebody is known
// to have written before the rest. So a review shows beside a long description.
function choose(item, limit = 5) {
  const rows = telling(item).sort(
    (a, b) => !a.authorId - !b.authorId || b.text.length - a.text.length,
  )
  const one = rows.filter((p) => rows.find((q) => q.field === p.field) === p)
  const chosen = [...one, ...rows.filter((p) => !one.includes(p))].slice(0, limit)
  // A verdict on a commit is easy to take for the sentence that explains it.
  return chosen.sort((a, b) => mostlyId(a) - mostlyId(b))
}
// What a linked record is, without opening it. A message has no title of its own.
export function glimpse(item, words) {
  const { kind, title, speaker, observation, heldBack } = item
  const [first] = native(item) ? item.passages : [...choose(item, 1), ...item.passages]
  const { text, clipped, citation } = first ? aside(first, words?.(first.text)) : {}
  return {
    kind,
    ...(!native(item) && { title }),
    ...(first && {
      text,
      clipped,
      ...(speaker && { speaker }),
      ...writer(first),
      ...dated(item),
      ...dated(first),
    }),
    ...(first && { ...unsigned(item, first), citation }),
    ...(isOld(item) && { observation }),
    ...(heldBack && { heldBack }),
  }
}

const shown = 5
/** What apps share about a commit in one repository. */
export function linkedToCommit(view, repository, oid, texts) {
  const named = gitLinksOf(view).filter(
    (g) => g.passages[0].text === repository + ' ' + oid,
  )
  return linkedTo(view, commitLinks(view, named, [oid]), texts)
}
/** `texts` is what messages cite in their text, as memoryAndState finds it. */
export function linkedTo(view, { self, first, ids, oids, beside = [] }, texts = []) {
  const appOf = appBeside(view.apps)
  const byId = new Map(view.resources.map((r) => [r.id, r]))
  const twins = new Set(
    [self?.id, ...(self?.observation?.newer ?? []).map((n) => n.id)].filter(Boolean),
  )
  const found = []
  // The most direct citation of each record. The message itself comes first.
  const place = (id) =>
    first.includes(id) ? 0 : beside.includes(id) ? 1 : ids.has(id) ? 2 : 3
  const quoted = new Map()
  for (const text of texts) {
    const best = quoted.get(text.resource.id)
    if (place(text.message) < (best ? place(best.message) : 3))
      quoted.set(text.resource.id, text)
  }
  // One that only an earlier mapping can read is not among the resources.
  const all = new Set([...view.resources, ...[...quoted.values()].map((t) => t.resource)])
  for (const item of all) {
    if (native(item) || twins.has(item.id)) continue
    if (item.observation?.newer?.some((n) => n.id === self?.id)) continue
    const edges = linkedIds(item)
    const cites = edges.find((id) => first.includes(id)) ?? edges.find((id) => ids.has(id))
    const commit = item.passages.flatMap((p) => oidsIn(p.text)).find((oid) => oids.has(oid))
    const text = quoted.get(item.id)
    if (!cites && !commit && !text) continue
    const named = text && place(text.message)
    const rank = first.includes(cites) || named === 0 ? 0 : commit || named === 1 ? 1 : 2
    found.push({
      item,
      rank,
      through: {
        ...(cites && { cites }),
        ...(commit && { commit }),
        ...(text && { citation: text.citation, in: text.message }),
        ...(text?.heldBack && { heldBack: text.heldBack }),
      },
    })
  }
  // An old observation adds nothing beside the one that replaced it.
  const listed = new Set(found.map(({ item }) => item.id))
  const rows = found
    .filter(({ item }) => !item.observation?.newer?.some((n) => listed.has(n.id)))
    .sort(
      (a, b) =>
        isOld(a.item) - isOld(b.item) ||
        a.rank - b.rank ||
        (a.item.id < b.item.id ? -1 : 1),
    )
  return {
    total: rows.length,
    ...(rows.length > shown && {
      note: `Shows ${shown} of ${rows.length}. Search for others with words from the topic.`,
    }),
    items: rows.slice(0, shown).map(({ item, through }) => {
      const { passages } = item
      // Whoever opened the other record didn't ask for the words of an older version.
      const shows = unnamed(item, (n) => byId.get(n))
      const { id, ref, source, kind, title, itemActor } = shows
      const { revision, observation, heldBack } = shows
      const chosen = choose(shows)
      return {
        title,
        // The owner's choice can hold back every passage.
        ...(passages.length && {
          citation: passages[0].citation,
          ...unsigned(shows, passages[0]),
        }),
        ...(itemActor && { itemActor }),
        through,
        passages: chosen.map((p) => aside(p)),
        morePassages: telling(item).length - chosen.length,
        kind,
        source,
        id,
        ref,
        ...(revision !== undefined && { revision }),
        ...(observation && { observation }),
        ...(heldBack && { heldBack }),
        ...appOf(ref),
      }
    }),
  }
}

const concluding = ['decision', 'alternative']
const concludes = (item) => native(item) && concluding.includes(item.kind)
const answering = [...concluding, 'observation']
/**
 * The decisions, alternatives and handoffs that cite any version of an app's record, or
 * that cite a message which does. It says that their writers cited it, and no more.
 */
export function citedBy(view, item, texts) {
  if (native(item)) return {}
  const key = itemKey(item)
  const about = texts.filter(
    ({ resource: r }) => r.id === item.id || (key && itemKey(r) === key),
  )
  if (!about.length) return {}
  const rows = view.resources.filter(native).flatMap((message) => {
    if (!answering.includes(message.kind)) return []
    const direct = about.find((t) => t.message === message.id)
    const cited = concludes(message) && !direct ? linkedIds(message, 'cites') : []
    const text = direct ?? about.find((t) => cited.includes(t.message))
    return text ? [{ message, text, direct }] : []
  })
  if (!rows.length) return {}
  rows.sort(
    ({ message: a }, { message: b }) =>
      answering.indexOf(a.kind) - answering.indexOf(b.kind) ||
      (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0) ||
      (a.id < b.id ? -1 : 1),
  )
  const items = rows.slice(0, shown).map(({ message, text, direct }) => {
    const { citation, resource, heldBack } = text
    return {
      id: message.id,
      ref: message.ref,
      ...glimpse(message),
      ...(!direct && { through: text.message }),
      cites: {
        citation,
        id: resource.id,
        ...(isOld(resource) && { observation: resource.observation }),
        ...(heldBack && { heldBack }),
      },
    }
  })
  const note = `Shows ${shown} of ${rows.length}, decisions first.`
  return {
    citedBy: { total: rows.length, ...(rows.length > shown && { note }), items },
  }
}

export const followLinks = (args, account, space, lenses) =>
  tellingKept(
    account.open(space),
    (project) => follow(args, account, project, space, lenses),
    lenses,
  )
async function follow(args, account, project, space, lenses) {
  const [op, first, oid] = args
  const { view, state, cited } = await memoryAndState(project, space, lenses)
  const texts = cited()
  const act = (...action) =>
    runAction(action, { did: account.did, space, state: async () => state })
  // Whatever the state holds, the view holds too. act refuses any other ID.
  const item = op !== 'threads-for' && view.resources.find((r) => r.id === first)
  if (op === 'related' && args.length === 2 && item && !native(item)) {
    const links = linksOf(view, item)
    const ids = [...new Set([...links.first, ...links.gitLinks])]
    const byId = new Map(view.resources.map((r) => [r.id, r]))
    // read has only conversations, and a record can link to another one of an app.
    const read = async (id) => {
      const other = byId.get(id)
      if (native(other)) return (await act('read', id)).item
      return { id, ref: other.ref, ...glimpse(unnamed(other, (n) => byId.get(n))) }
    }
    const items = await Promise.all(ids.map(read))
    const linked = linkedTo(view, links, texts)
    return { ...flags(view), ...citedBy(view, item, texts), linked, items }
  }
  const { items, ...meta } = await act(...args)
  const linked =
    op === 'threads-for'
      ? linkedToCommit(view, first, oid, texts)
      : linkedTo(view, linksOf(view, item), texts)
  return { ...meta, ...flags(view), linked, items }
}
const flags = ({ space, omitted, incomplete, formerWriters }) => ({
  untrusted: true,
  automaticSharing: false,
  space,
  ...(omitted && { omitted }),
  ...(incomplete && { incomplete }),
  ...(formerWriters && { formerWriters }),
})
