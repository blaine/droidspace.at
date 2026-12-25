// From a decision, conversation, commit or app record to what other apps share
// about it. Only links and full commit IDs in the records count, never a guess
// from similar words.
import { runAction } from './collaboration.mjs'
import { appBeside, aside, memoryAndState, unsigned } from './memory.mjs'
import { isOld } from './recall.mjs'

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
const bare = (p) => isOid(p.text) || (!p.authorId && /^[\x21-\x7e]+$/.test(p.text))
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
  return { first: [item.id], ids, oids: new Set(about.map(oidOf)) }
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

const shown = 5
/** What apps share about a commit in one repository. */
export function linkedToCommit(view, repository, oid) {
  const named = gitLinksOf(view).filter(
    (g) => g.passages[0].text === repository + ' ' + oid,
  )
  return linkedTo(view, commitLinks(view, named, [oid]))
}
export function linkedTo(view, { self, first, ids, oids }) {
  const appOf = appBeside(view.apps)
  const twins = new Set(
    [self?.id, ...(self?.observation?.newer ?? []).map((n) => n.id)].filter(Boolean),
  )
  const found = []
  for (const item of view.resources) {
    if (native(item) || twins.has(item.id)) continue
    if (item.observation?.newer?.some((n) => n.id === self?.id)) continue
    const edges = linkedIds(item)
    const cites = edges.find((id) => first.includes(id)) ?? edges.find((id) => ids.has(id))
    const commit = item.passages.flatMap((p) => oidsIn(p.text)).find((oid) => oids.has(oid))
    if (!cites && !commit) continue
    const rank = first.includes(cites) ? 0 : commit ? 1 : 2
    found.push({
      item,
      rank,
      through: { ...(cites && { cites }), ...(commit && { commit }) },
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
      const { id, ref, source, kind, title, itemActor, revision, observation, passages } =
        item
      const { heldBack } = item
      const chosen = choose(item)
      return {
        title,
        // The owner's choice can hold back every passage.
        ...(passages.length && {
          citation: passages[0].citation,
          ...unsigned(item, passages[0]),
        }),
        ...(itemActor && { itemActor }),
        through,
        passages: chosen.map(aside),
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

export async function followLinks(args, account, space, lenses) {
  const [op, first, oid] = args
  const { view, state } = await memoryAndState(account.open(space), space, lenses)
  const act = (...action) =>
    runAction(action, { did: account.did, space, state: async () => state })
  // Whatever the state holds, the view holds too. act refuses any other ID.
  const item = op !== 'threads-for' && view.resources.find((r) => r.id === first)
  if (op === 'related' && args.length === 2 && item && !native(item)) {
    const links = linksOf(view, item)
    const ids = [...new Set([...links.first, ...links.gitLinks])]
    const items = await Promise.all(ids.map(async (id) => (await act('read', id)).item))
    return { ...flags(view), linked: linkedTo(view, links), items }
  }
  const { items, ...meta } = await act(...args)
  const linked =
    op === 'threads-for'
      ? linkedToCommit(view, first, oid)
      : linkedTo(view, linksOf(view, item))
  return { ...meta, ...flags(view), linked, items }
}
const flags = ({ space, omitted }) => ({
  untrusted: true,
  automaticSharing: false,
  space,
  ...(omitted && { omitted }),
})
