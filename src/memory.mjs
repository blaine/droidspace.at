// Each read owns its projection. Never accept an identity, authority, record
// revision or executable mapper from an application payload.
import { SpaceRef } from '@atproto/syntax'
import { accessChanged, appHealth, applications, appNames, hold, limits } from './apps.mjs'
import { frozen } from './cache.mjs'
import { catalog } from './catalog.mjs'
import { visitSources } from './sources.mjs'
import { linearConnector } from './linear.mjs'
import { notionConnector } from './notion.mjs'
import { slackConnector } from './slack.mjs'
import { recordId, unnamedSpeaker } from './collaboration.mjs'
import { UsageError } from './refusal.mjs'
import {
  cutCitation,
  around,
  besideLimit,
  citing,
  excerpt,
  fewerNotice,
  filesFirst,
  firstOfEach,
  fold,
  isOld,
  laterMessages,
  leadsNotice,
  namesWriter,
  nothingFound,
  opening,
  room,
  searchFor,
  sharing,
  showing,
  showingFrom,
  shownAbove,
  titled,
  titleOnly,
  unnamed,
  wordCount,
  wordHits,
  wordIndex,
  wordRows,
} from './recall.mjs'
import { sayWhatFollows, threadOf } from './conversation.mjs'
import { instant } from './lenses.mjs'
import {
  formerWriters,
  incomplete,
  inconclusive,
  keptWriters,
  outOfReach,
  withLocal,
} from './left-out.mjs'
import { allFollowups, searchNote } from './signpost.mjs'
import { kindHint } from './kinds.mjs'
import { atOnce, due, inTurns, turn } from './turns.mjs'
import { builtinLens, cite, edges, identity, isCut, ref, whole } from './model.mjs'
import { collectionsFor, namespace } from './namespace.mjs'

const builtins = [linearConnector, notionConnector, slackConnector]
const pinned = (location, revision) => ({ ...location, cid: revision })
const unavailable = 'unavailable-or-changed'
const flags = { untrusted: true, automaticSharing: false }
export const citationPattern = /^dsc1_[0-9a-f]{64}$/

export function resolveCitation(data, citation) {
  if (typeof citation !== 'string' || !citationPattern.test(citation)) return null
  for (const resource of data.resources) {
    if (resource.ref.space !== data.space) continue
    const passage = resource.passages.find((p) => p.citation === citation)
    if (passage && cite(resource.ref, resource.lens, passage) === citation)
      return { resource, passage }
  }
  return null
}

function nativeResource(row, location, byTarget, revisions, collections) {
  const { value: v, collection } = row
  const [thread, message] = collections
  const isMessage = collection === message
  const kind = collection === thread ? 'thread' : isMessage ? v.kind : 'gitLink'
  const text = v.title ?? v.text ?? [v.repository, v.oid].join(' ')
  const relations = []
  // The transport has already verified revision-pinned citations and reply
  // edges. A thread membership edge describes the current grouping.
  const link = ({ kind, target }) =>
    relations.push(
      isCut(target)
        ? { kind, target: pinned(whole(target)), changed: true }
        : { kind, target: pinned(target, revisions.get(identity(target))) },
    )
  if (v.thread) link({ kind: 'thread', target: v.thread })
  edges(v).forEach(link)
  const id = recordId(location)
  return {
    source: 'droidspace',
    kind,
    title: v.title ?? titled(text),
    speaker: v.speaker,
    createdAt: v.createdAt,
    ref: location,
    lens: builtinLens('droidspace'),
    losses: [],
    ...(isMessage && { messageId: id, gitLinkIds: byTarget.get(identity(location)) ?? [] }),
    passages: [{ field: kind, anchor: id, text }],
    relations,
  }
}

// The one passage that names the item at its source, if the mapping has one.
export function sourceItem({ passages }) {
  const [source, ...rest] = passages.filter((p) => p.field === 'source')
  return rest.length ? undefined : source
}
// Observations share a writer, collection and source anchor. Another writer's
// record is never a sibling, and an unclear order is reported, not guessed.
export function itemKey(item) {
  const source = sourceItem(item)
  return source && JSON.stringify([item.ref.repo, item.ref.collection, source.anchor])
}
export function order(resources) {
  const groups = new Map()
  for (const item of resources) {
    const key = itemKey(item)
    if (!key) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({ item, at: instant(item.revision) })
  }
  for (const group of groups.values()) {
    const total = group.length
    const latest = group.reduce((max, { at }) => (at > max ? at : max), '')
    const newest = group.filter(({ at }) => at === latest).map(({ item }) => item)
    const unordered = group.filter(({ at }) => !at).length
    const newer = newest
      .slice(0, 5)
      .map(({ id, ref, revision }) => ({ id, cid: ref.cid, revision }))
    for (const { item, at } of group) {
      const reason = !item.revision ? 'missing' : !at ? 'malformed' : 'tie'
      item.observation =
        total === 1
          ? { status: 'only', total }
          : at && at < latest
            ? { status: 'superseded', total, newer }
            : at && newest.length === 1
              ? { status: 'latest', total, ...(unordered && { unordered }) }
              : { status: 'unordered', total, reason }
    }
  }
}

// The copies before this one, the latest first. The list of records leaves them out.
export function olderCopies(item, resources) {
  const key = itemKey(item)
  const at = key && instant(item.revision)
  if (!at) return []
  return resources
    .filter((r) => isOld(r) && itemKey(r) === key && instant(r.revision) < at)
    .sort((a, b) => (instant(a.revision) > instant(b.revision) ? -1 : 1))
    .map(({ id, ref, revision }) => ({ id, cid: ref.cid, revision }))
}

// Messages that cite a message at its current revision.
function follow(resources, message) {
  const native = resources.filter((r) => r.ref.collection === message)
  const cites = ({ relations }) =>
    relations.filter((e) => e.kind === 'cites' && e.status === 'linked').map((e) => e.id)
  const cited = citing(native, cites)
  for (const item of native) {
    const later = cited.get(item.id)
    if (!later.length) continue
    item.followups = {
      total: later.length,
      items: later.slice(0, 5).map(({ id, ref, kind }) => ({ id, cid: ref.cid, kind })),
    }
  }
}

// What the record says of who wrote a passage: a label that an app gave its own text, and
// a person's name. Both are claims, and never stand in for the ID.
function creditFrom(passages) {
  const rows = new Map(
    passages.filter(namesWriter).map((p) => [JSON.stringify([p.field, p.anchor]), p]),
  )
  const short = (row) => {
    const text = row.text.replace(/\s+/g, ' ').trim()
    const { text: start, clipped } = excerpt(text, [], 100)
    return clipped ? start + '…' : start
  }
  return (passage) => {
    const { authorId, anchor } = passage
    if (!authorId || namesWriter(passage)) return {}
    const find = (field, id) => rows.get(JSON.stringify([field, id]))
    const label = find('authorLabel', anchor)
    // One name for all that a person wrote, or for this passage alone.
    const name = find('authorName', authorId) ?? find('authorName', anchor)
    return {
      ...(label && label.authorId === authorId && { authorLabel: short(label) }),
      ...(name && { authorName: short(name) }),
    }
  }
}
export const writer = ({ authorId, authorLabel, authorName }) => ({
  ...(authorId && { authorId }),
  ...(authorLabel && { authorLabel }),
  ...(authorName && { authorName }),
})
// When the source says that it was written and last changed. A message has one time.
export const dated = ({ createdAt, updatedAt }) => ({
  ...(createdAt && { createdAt }),
  ...(updatedAt && { updatedAt }),
})

// Every projection of a read is held to the same limits.
function collector(space) {
  const resources = []
  const index = new Map()
  let bytes = 0,
    passages = 0
  function add(resource) {
    const id = recordId(resource.ref)
    if (index.has(id) || resource.ref.space !== space || !resource.ref.cid)
      throw Error('Invalid resource identity')
    const keys = new Set(resource.passages.map((p) => JSON.stringify([p.field, p.anchor])))
    if (keys.size !== resource.passages.length) return false
    resource.id = id
    const credit = creditFrom(resource.passages)
    resource.passages = resource.passages.map((p) => ({
      ...p,
      ...credit(p),
      citation: cite(resource.ref, resource.lens, p),
    }))
    passages += resource.passages.length
    bytes += Buffer.byteLength(JSON.stringify(resource))
    if (bytes > 64 * 1024 * 1024 || passages > 100000)
      throw Error('Project memory exceeds read limits')
    resources.push(resource)
    index.set(id, resource)
    return true
  }
  return { resources, index, add, size: () => bytes }
}
export function projected({ ref: location, value }, lens, space, limited) {
  const mapped =
    lens &&
    location.space === space &&
    value.$type === location.collection &&
    lens.project(value)
  if (!mapped) return null
  const { version, digest } = lens
  // Before anything counts, indexes or links the record.
  const { item, held } = hold(mapped, lens, value, limited(location))
  // Whoever the record names for the item, such as the person who opened an
  // issue. Others can have written its passages, so don't let it pass for them.
  const { actor, ...rest } = item
  const resource = {
    ...rest,
    ...(actor && { itemActor: actor }),
    source: location.collection,
    ref: location,
    lens: {
      version,
      digest,
      origin: lens.origin ?? 'local',
      ...(lens.publisher && { publisher: lens.publisher }),
    },
  }
  return { resource, held }
}
// Someone may cite what the owner's choice holds back. That leads to the record and
// the reason, never to the words.
function withheld(rows) {
  const found = new Map()
  for (const { resource, held } of rows)
    for (const { choice, ...passage } of held)
      found.set(cite(resource.ref, resource.lens, passage), {
        resource,
        heldBack: { fields: [passage.field], choice },
      })
  return found
}

// The record identity and CID come from snapshotWithCollections. Mapping
// foreign records deliberately bypasses Droidspace's connector envelope.
// Applications choose their own record keys, shapes and author fields.
// `early` gets the members, and the proof of access for a service, as soon as they are there.
// If nothing changed since the last read, the form that this makes can come from there. The
// read itself, and with it the check of who may read, is the same.
async function load(project, space, lenses = [], early) {
  let registry = catalog(space, [], lenses)
  const collections = collectionsFor(space)
  let appRows = []
  const takesApps = SpaceRef.parse(space).spaceType === namespace
  const { resources, index, add: collect, size } = collector(space)
  let invalid = 0
  const add = (resource) => {
    if (!collect(resource)) invalid++
  }
  // The proof stays apart, because the kept form holds everything that it shares a scope with.
  const { present, ...scan } = await visitSources(
    project,
    space,
    builtins,
    (adapter, keys, item) => {
      const { ref, mode, messageId, target, status, gitLinkIds } = item
      const { title, revision, losses } = adapter.describe(item)
      const passages = [...adapter.passages(item)]
      add({
        source: adapter.name,
        kind: adapter.name,
        title,
        revision,
        ref,
        mode,
        keys,
        origin: adapter.origin(item),
        messageId,
        target,
        status,
        gitLinkIds,
        lens: builtinLens(adapter.name),
        losses:
          mode === 'reference'
            ? ['Reference only. Source content was not captured.']
            : losses,
        passages,
        relations: [{ kind: 'cites', target }],
      })
    },
    lenses,
    (select) => {
      appRows = select(appNames)
      registry = catalog(space, appRows, lenses)
      return registry.active.map((l) => l.schema)
    },
    // Besides the read, only the local mappings decide what the form looks like.
    'memory ' + JSON.stringify(lenses.map((l) => [l.collection, l.version, l.digest])),
  )
  if (scan.made) {
    if (early) await early(scan.members, present)
    return scan.made()
  }
  const descriptors = new Map([...lenses, ...registry.active].map((l) => [l.collection, l]))
  const { result, byTarget, foreign, members } = scan
  if (early) await early(members, present)
  let omitted = scan.omitted
  for (const row of result.snapshot.records) {
    if (due()) await turn()
    const location = ref(space, row)
    const cid = result.revisions.get(identity(location))
    if (!cid) {
      omitted++
      continue
    }
    add(nativeResource(row, pinned(location, cid), byTarget, result.revisions, collections))
  }
  // Older project types have no apps.
  const kept = result.kept?.accounts ?? []
  // Whether an app still shares by itself depends on the time, so this is never kept.
  const appsNow = () =>
    takesApps && appRows.length && applications(space, members, appRows, kept)
  const appsThen = appsNow()
  const limited = appsThen ? limits(appsThen) : () => []
  const holding = []
  for (const row of foreign) {
    if (due()) await turn()
    const found = projected(row, descriptors.get(row.ref.collection), space, limited)
    if (!found) omitted++
    else {
      add(found.resource)
      if (found.held.length) holding.push(found)
    }
  }
  let heldBack
  const withheldNow = () => (heldBack ??= withheld(holding))
  const held = (citation) => withheldNow().get(citation)
  // Only show an addressable edge if both endpoints are visible in this
  // snapshot. Never probe the network to resolve a missing or foreign pin.
  // `thereNow` is another revision than the one that the edge names.
  function connect(item) {
    item.relations = item.relations.map(({ kind, target, changed }) => {
      const other = target.space === space && index.get(recordId(target))
      if (!other) return { kind, status: unavailable, ...(changed && { changed }) }
      if (target.cid !== other.ref.cid)
        return { kind, status: unavailable, changed: true, thereNow: other.id }
      return { kind, status: 'linked', id: other.id, cid: other.ref.cid }
    })
    // Only genuine native messages can supply decision context. A
    // relationship to a survey, thread or commit is still navigable.
    if (descriptors.has(item.ref.collection) && item.relations.length) {
      const message = item.relations
        .filter((edge) => edge.status === 'linked')
        .map((edge) => index.get(edge.id))
        .find((other) => other.ref.collection === collections[1])
      item.status = item.relations.every((edge) => edge.status === 'linked')
        ? 'linked'
        : unavailable
      if (message) {
        item.messageId = message.id
        item.gitLinkIds = message.gitLinkIds
      }
    }
  }
  for (const resource of resources) {
    if (due()) await turn()
    connect(resource)
  }
  if (due()) await turn()
  resources.sort((a, b) => a.id.localeCompare(b.id))
  if (due()) await turn()
  order(resources)
  if (due()) await turn()
  follow(resources, collections[1])
  if (due()) await turn()
  // A citation binds the mapping it was made with. Look for that mapping among
  // the active publisher's releases that the owner selected before. Only an exact
  // passage of the exact record can match, and only a citation that someone
  // already holds leads here. Search and browsing never offer these projections.
  function* earlierReads() {
    for (const active of registry.active) {
      const { collection, publisher, digest } = active
      const writes = members.some((m) => m.did === publisher && m.write)
      if (!writes && !kept.includes(publisher)) continue
      const rows = foreign.filter((row) => row.ref.collection === collection)
      const others = registry.selected
        .get(collection.toLowerCase())
        .filter((r) => r.publisher === publisher && r.digest !== digest)
        .slice(0, 16)
      for (const { lens } of others) {
        // Any number of records, so whoever reads them can give way in between.
        const read = function* () {
          const past = collector(space)
          const by = { ...lens, publisher, origin: 'project' }
          const read = []
          for (const row of rows) {
            yield
            const found = projected(row, by, space, limited)
            if (found && past.add(found.resource)) read.push(found)
          }
          return { past, behind: withheld(read) }
        }
        yield { active, lens, read }
      }
    }
  }
  const earlier = (citations) => atOnce(lookingBack(citations))
  function* lookingBack(citations) {
    const found = new Map()
    for (const { active, lens, read } of earlierReads()) {
      const wanted = citations.filter((c) => !found.has(c))
      if (!wanted.length) return found
      const { collection, publisher, version, digest } = active
      const { past, behind } = yield* read()
      yield
      const hits = wanted
        .map((c) => [
          c,
          resolveCitation({ space, resources: past.resources }, c) ?? behind.get(c),
        ])
        .filter(([, hit]) => hit)
      if (!hits.length) continue
      // Compare them with copies of what the current mapping reads, so that
      // looking back changes nothing. Records that only the earlier one can
      // read still count as observations.
      const now = resources
        .filter((r) => r.ref.collection === collection)
        .map((r) => ({ ...r }))
      yield
      order([...now, ...past.resources.filter((r) => !index.has(r.id))])
      const observed = new Map(now.map((r) => [r.id, r.observation]))
      for (const resource of new Set(hits.map(([, hit]) => hit.resource))) {
        connect(resource)
        const observation = observed.get(resource.id)
        if (observation) resource.observation = observation
      }
      const { version: from, digest: used } = lens
      const current = { version, digest }
      const earlierMapping = { version: from, digest: used, publisher, current }
      for (const [citation, hit] of hits) found.set(citation, { ...hit, earlierMapping })
    }
    return found
  }
  // What stands for a whole citation without being one. A start counts only if nothing else
  // fits of all that a whole citation can open here: what is shown, what is held back, and
  // what an earlier mapping read. A writer can make a citation that starts like another, so
  // that may stop a start from opening, and never lead it elsewhere.
  function complete(names, view) {
    const stands = new Map()
    const cut = new Map()
    for (const name of new Set(names)) {
      const fits = cutCitation(name)
      const record = citationPattern.test(name) && index.get(name.slice(5))
      if (fits) cut.set(name, { fits, found: new Set() })
      else if (record) {
        const [only, more] = record.passages
        const one = only && !more && !record.heldBack
        stands.set(name, { record, ...(one && { citation: only.citation }) })
      }
    }
    if (!cut.size) return stands
    const look = (citation) => {
      for (const { fits, found } of cut.values()) if (fits(citation)) found.add(citation)
    }
    const lookIn = (read, behind) => {
      for (const { passages } of read) for (const { citation } of passages) look(citation)
      for (const citation of behind.keys()) look(citation)
    }
    lookIn(resources, withheldNow())
    for (const { read } of earlierReads()) {
      const { past, behind } = atOnce(read())
      lookIn(past.resources, behind)
    }
    for (const [name, { found }] of cut) {
      const [citation, another] = found
      if (another) stands.set(name, { problem: 'several' })
      else if (view.incomplete || view.keptWriters)
        stands.set(name, { problem: 'unproven' })
      else stands.set(name, citation ? { citation } : { problem: 'none' })
    }
    return stands
  }
  const omissions = omitted + invalid
  const known = withLocal(result, lenses)
  const viewOf = (apps) => ({
    space,
    ...flags,
    resources,
    catalog: registry.view,
    apps: apps
      ? appHealth(apps, (row) => {
          const item = index.get(recordId({ space, ...row }))
          return item && unnamed(item, (id) => index.get(id))
        })
      : [],
    omitted: omissions,
    ...incomplete(known),
    ...formerWriters(known),
    // What it shows can't be known yet, so tellingKept() says the rest beside an answer.
    ...keptWriters(known),
  })
  // What messages cite in their text of what apps share. A citation belongs to one
  // version of a record and of its mapping, so this looks wherever `quote` does.
  const citedInText = () => atOnce(citedByMessages())
  const citedInTurns = () => inTurns(citedByMessages())
  function* citedByMessages() {
    const rows = resources
      .filter((r) => r.source === 'droidspace' && r.messageId)
      .flatMap((r) =>
        cited(r.passages[0].text)
          .slice(0, citedLimit)
          .map((citation) => ({ message: r.id, citation })),
      )
    const hits = new Map(rows.map(({ citation }) => [citation, null]))
    if (!hits.size) return []
    for (const resource of resources) {
      yield
      for (const { citation } of resource.passages)
        if (hits.has(citation)) hits.set(citation, { resource })
    }
    for (const [citation, hit] of hits) if (!hit) hits.set(citation, held(citation))
    const rest = [...hits].filter(([, hit]) => !hit).map(([citation]) => citation)
    if (rest.length) for (const [c, hit] of yield* lookingBack(rest)) hits.set(c, hit)
    yield
    return rows.flatMap(({ message, citation }) => {
      const { resource, heldBack } = hits.get(citation) ?? {}
      if (!resource?.id || resource.source === 'droidspace') return []
      const now = index.get(resource.id) ?? resource
      return [{ message, citation, resource: now, ...(heldBack && { heldBack }) }]
    })
  }
  // What each mapping calls its records, and the parts that it can show.
  const mappings = [...descriptors.values()].map(({ kind, fields }) => ({ kind, fields }))
  const lookBack = (citations) => inTurns(lookingBack(citations))
  const texts = { citedInText, citedInTurns }
  const rest = { earlier, lookBack, held, state: known, ...texts, mappings }
  // What each answer gets of its own.
  const answer = (apps = appsNow()) => {
    const view = viewOf(apps)
    return { ...rest, view, complete: (names) => complete(names, view) }
  }
  if (scan.keep) {
    for (const resource of resources) {
      if (due()) await turn()
      frozen(resource)
    }
    frozen([resources, registry.view, mappings, known])
    scan.keep(() => answer(), size())
  }
  return answer(appsThen)
}
export const memory = async (...args) => (await load(...args)).view
// The same read as messages and as resources, for a command that needs both.
export async function memoryAndState(...args) {
  const read = await load(...args)
  const { view, state, citedInText, citedInTurns, mappings } = read
  const { held, earlier, complete } = read
  // IDs stay as they are, and so does a citation of nothing here. `stands` has what was
  // given in place of a whole citation.
  const idsOf = (names) => {
    const stands = complete(names)
    const whole = (name) => stands.get(name)?.citation ?? name
    const hits = new Map()
    for (const c of names.map(whole).filter((name) => citationPattern.test(name)))
      hits.set(c, resolveCitation(view, c) ?? held(c))
    const rest = [...hits.keys()].filter((c) => !hits.get(c))
    if (rest.length) for (const [c, hit] of earlier(rest)) hits.set(c, hit)
    const idOf = (name) =>
      stands.get(name)?.record?.id ?? hits.get(whole(name))?.resource.id ?? name
    return { ids: [...new Set(names.map(idOf))], stands }
  }
  return { view, state, cited: citedInText, citedInTurns, mappings, idsOf }
}
// An agent's display may cut a long result, so what a reader needs first goes
// first: the outcome, then the best record's citation and words.
const startWith = (names, object) => ({
  ...Object.fromEntries(
    names
      .split(' ')
      .filter((name) => name in object)
      .map((name) => [name, object[name]]),
  ),
  ...object,
})
// A status of its own. The passage is neither gone nor broken.
const heldBackNotice =
  "The owner's choice for this app holds this passage back, so its words are not shown. The citation is of this record at this revision. If the app's present mapping can't read a record this old, nobody can tell whether the choice allows it, so it is held back too. Only the owner can change the choice."
export async function quoteMemory(project, space, lenses, citation) {
  const { view, held, lookBack } = await load(project, space, lenses)
  const hit = resolveCitation(view, citation) ?? held(citation)
  return quoted(view, hit ?? (await lookBack([citation])).get(citation))
}
/** Any number of citations from one read. */
export async function quotesMemory(project, space, lenses) {
  const read = await load(project, space, lenses)
  const { view, citedInText } = read
  // The rest of the read, for whoever needs more than the words of a citation.
  const seen = { view, cited: citedInText }
  const { complete } = read
  // Every look at the earlier mappings reads every record with each of them, so whoever
  // opens several says so first, and one look serves them all.
  const past = new Map()
  const present = (citation) => resolveCitation(view, citation) ?? read.held(citation)
  const expect = (citations) => {
    const rest = citations.filter((c) => !past.has(c) && !present(c))
    if (!rest.length) return
    const found = read.earlier(rest)
    for (const c of rest) past.set(c, found.get(c))
  }
  const find = (citation) => {
    expect([citation])
    return quoted(view, present(citation) ?? past.get(citation))
  }
  return Object.assign(find, { expect, seen, complete })
}
function quoted(view, hit) {
  const { resources, apps, ...meta } = view
  if (!hit) return { view }
  const { passages, ...rest } = hit.resource
  const resource = { ...rest, ...appBeside(apps)(rest.ref) }
  const { earlierMapping, heldBack } = hit
  const context = { ...meta, resource, ...(earlierMapping && { earlierMapping }) }
  if (heldBack) {
    const status = { status: 'held-back', about: heldBackNotice, heldBack }
    return { resources, hit: { untrusted: true, ...status, ...context } }
  }
  // The words come first, for whoever prints only the start to check a citation.
  const passage = startWith(
    'text speaker authorId authorLabel authorName author sharedBy citation createdAt updatedAt',
    {
      ...dated(rest),
      ...hit.passage,
      ...(rest.speaker && { speaker: rest.speaker }),
      ...unsigned(rest, hit.passage),
    },
  )
  return { resources, hit: { untrusted: true, passage, ...context } }
}

// What each citation opens, from one read. One that doesn't open is missing. `stands` has
// what each other name stands for, such as a citation that is cut short.
export async function openCitations(project, space, lenses, given, cut = []) {
  const { view, earlier, held, complete } = await load(project, space, lenses)
  const stands = complete([...given, ...cut])
  const more = [...stands.values()].map(({ citation }) => citation).filter(Boolean)
  const citations = [...new Set([...given, ...more])]
  const found = new Map()
  const take = (citation, hit) =>
    hit &&
    found.set(
      citation,
      hit.heldBack ? { heldBack: hit.heldBack } : { text: hit.passage.text },
    )
  for (const c of citations) take(c, resolveCitation(view, c) ?? held(c))
  for (const [c, hit] of earlier(citations.filter((c) => !found.has(c)))) take(c, hit)
  const { omitted, incomplete, formerWriters, keptWriters } = view
  return { found, stands, omitted, incomplete, formerWriters, keptWriters }
}

// An app's record is a copy. The account that shared it is known, and the person
// who wrote a passage is known only if the record names them there.
export function unsigned({ source, itemActor, speaker, ref }, { authorId }) {
  const author =
    source === 'droidspace'
      ? speaker !== undefined && unnamedSpeaker
      : !authorId &&
        (itemActor
          ? 'Not recorded for this passage. itemActor is who the record names for the whole item.'
          : 'Not recorded. The account in sharedBy shared this copy and may not have written it.')
  return { ...(author && { author }), sharedBy: ref.repo }
}
// A passage listed beside a hit, or under a record.
export function aside(passage, words = opening(passage.text)) {
  const { field, anchor, citation, authorId } = passage
  const by = authorId ? writer(passage) : { author: 'Not recorded.' }
  const { text, clipped } = words
  return { text, ...by, ...dated(passage), citation, field, anchor, clipped }
}
const citations = /\bdsc1_[0-9a-f]{64}\b/g
export const cited = (text) => [...new Set(text.match(citations) ?? [])]
export const citedLimit = 16
// A message that cites an old observation looks current by itself. Say so on
// every message that a search returns, with the newer records.
const hitOrder = (hit) =>
  startWith(
    `citation text ${hit.clipped ? 'clipped ' : ''}authorId authorLabel authorName author createdAt updatedAt speaker sharedBy question followups replies goesOn observation supersededCitations citedMatches title kind field clipped found missing`,
    {
      ...hit,
      ...(hit.replies && {
        replies: {
          ...hit.replies,
          items: hit.replies.items.map(hitOrder),
          ...(hit.replies.decision && { decision: hitOrder(hit.replies.decision) }),
        },
      }),
      ...(hit.decisions && { decisions: hit.decisions.map(hitOrder) }),
      ...(hit.citedMatches && { citedMatches: hit.citedMatches.map(hitOrder) }),
      ...(hit.followups?.items && {
        followups: { ...hit.followups, items: hit.followups.items.map(hitOrder) },
      }),
      ...(hit.followups?.latest && {
        followups: { ...hit.followups, latest: hitOrder(hit.followups.latest) },
      }),
    },
  )
/**
 * `ask` sends the question to a search service, see suggest.mjs. What it gives back adds the
 * suggestions, and never throws. Only the first page has them.
 */
export async function searchMemory(project, space, lenses, query, after, ask) {
  let suggest
  const early =
    ask && !after && ((_, present) => void (suggest = ask({ space, query, present })))
  const { found, view, complete } = await searched(...[project, space, lenses], query, {
    ...{ after, early },
  })
  const { matches, partials, leads = [] } = found
  sayWhatFollows(found, [...matches, ...partials, ...leads], view)
  const wholeOf = (cut) => complete([cut]).get(cut)?.citation
  const note = searchNote(query, found, wholeOf)
  if (note) found.note = note
  if (suggest) (await suggest)?.(found, view, offers.get(found))
  for (const list of ['matches', 'partials', 'leads'])
    if (found[list]) found[list] = found[list].map(hitOrder)
  return startWith(
    'outcome incomplete formerWriters total partialTotal truncated omitted untrusted showing next note matches partials leads contexts',
    found,
  )
}
async function searched(project, space, lenses, query, { after, early }) {
  checkQuery(query)
  const read = await load(project, space, lenses, early)
  const { view, earlier, held, complete, mappings } = read
  const found = queryMemory(view, query, after)
  const hint = kindHint(found.terms, view, mappings)
  if (hint) found.note = [found.note, hint].filter(Boolean).join(' ')
  const { matches, partials, leads = [], contexts } = found
  // Nobody should take what is left of a record for the whole.
  const limited = new Map(view.resources.map((r) => [r.id, r.heldBack]))
  for (const hit of [...matches, ...partials, ...leads])
    if (limited.get(hit.id)) hit.heldBack = limited.get(hit.id)
  const beside = leads.flatMap((lead) => [lead, ...(lead.decisions ?? [])])
  const messages = [...matches, ...partials, ...contexts, ...beside].filter(
    (hit) => hit?.source === 'droidspace' && hit.messageId,
  )
  const replies = [...matches, ...partials].flatMap(({ replies: r }) =>
    r ? [...r.items, r.decision].filter(Boolean) : [],
  )
  // Those with a citation. The others only repeat words, or give an ID.
  const later = messages
    .flatMap((hit) => hit.followups?.items ?? [])
    .filter((item) => item.citation)
  for (const { followups } of [...replies, ...later])
    if (followups?.latest?.citation) later.push(followups.latest)
  const results = [...messages, ...replies]
  const shown = [...results, ...later]
  const texts = new Map(view.resources.map((r) => [r.id, r.passages[0]?.text]))
  const named = (hit) => cited(texts.get(hit.id)).slice(0, citedLimit)
  const wanted = new Set(shown.flatMap(named))
  if (!wanted.size) return { found, view, complete }
  const sources = new Map()
  for (const item of view.resources)
    for (const { citation } of item.passages)
      if (wanted.has(citation)) sources.set(citation, item)
  for (const c of wanted) if (held(c)) sources.set(c, held(c).resource)
  // This reads the records again with each earlier mapping. Anybody can cite a decision, so
  // what a later message cites is no reason for that, or each search for it would be slow.
  const worth = new Set(results.flatMap(named))
  const past = earlier([...worth].filter((c) => !sources.has(c)))
  for (const [citation, { resource }] of past) sources.set(citation, resource)
  for (const hit of shown) {
    const old = named(hit).filter(
      (c) => sources.get(c)?.observation?.status === 'superseded',
    )
    if (!old.length) continue
    // Beside a result, `total` and one of them have to do, or the results get too long.
    const items = old.slice(0, later.includes(hit) ? 1 : 5).map((citation) => {
      const { id, ref, observation } = sources.get(citation)
      return { citation, id, cid: ref.cid, newer: observation.newer }
    })
    hit.supersededCitations = { total: old.length, items }
  }
  addCited(found, sources, named, view.resources, query)
  return { found, view, complete }
}
// A message that repeats a question ranks above the records it cites, and can
// push them out of the results. Show each of those with the first such message.
function addCited({ matches, partials }, sources, named, resources, query) {
  const search = searchFor(query)
  const near = wordHits(search, wordsIn(resources), { each: true }).filter(
    (hit) => hit.near,
  )
  const close = new Set(near.map((hit) => hit.item.id))
  const hits = [...matches, ...partials]
  const listed = new Set(hits.map((hit) => hit.id))
  const byId = new Map(resources.map((r) => [r.id, r]))
  for (const hit of hits) {
    if (hit.source !== 'droidspace') continue
    const rows = []
    for (const citation of named(hit)) {
      const item = sources.get(citation)
      if (!item || listed.has(item.id) || rows.length === 5) continue
      const newer = isOld(item) ? item.observation.newer.map((n) => n.id) : []
      if (newer.some((n) => listed.has(n))) continue
      const seen = unnamed(item, (n) => byId.get(n))
      const { id, ref, title, passages } = seen
      const passage = passages.find((p) => p.citation === citation)
      // The owner's choice holds it back, or the newest version doesn't say it any more.
      if (!passage) continue
      const worded = (newer.length ? [passage] : passages).filter((p) => !namesWriter(p))
      const matched =
        [item.id, ...newer].some((n) => close.has(n)) ||
        worded.some((p) => search.matches(fold(p.text)))
      if (!matched) continue
      listed.add(id)
      rows.push({
        citation,
        ...writer(passage),
        ...dated(item),
        ...dated(passage),
        ...unsigned(seen, passage),
        title,
        id,
        ref,
        ...opening(passage.text),
      })
    }
    if (rows.length) hit.citedMatches = rows
  }
}

// The state of the app behind a record, from the same snapshot. Another
// writer's record in the same collection did not come from that app.
export function appBeside(apps = []) {
  // The record and the owner's decision are in different repositories, and no
  // verified field orders them. State the decision and leave the order open.
  const wording = (status, stopped) =>
    [
      stopped && 'The app said after this run that it had stopped.',
      status === 'disconnected' &&
        'The app is disconnected. This record can be from before or after that.',
      // Short, because it stands beside every record. The list of apps says what to do.
      status === 'audience changed' &&
        accessChanged + ', so this record can become out of date.',
    ]
      .filter(Boolean)
      .join(' ')
  // A list of what failed would repeat beside every result and push others out.
  const counts = ({ failing, standing, ...report }) => report
  const found = new Map(
    apps.map(({ publisher, collection, name, status, report: run, stopped, note }) => [
      publisher + '/' + collection,
      {
        app: {
          name,
          status,
          report: run && counts(run),
          ...(stopped && { stopped }),
          ...(note && { note }),
          ...(wording(status, stopped) && { about: wording(status, stopped) }),
        },
      },
    ]),
  )
  return ({ repo, collection }) => found.get(repo + '/' + collection)
}

// The words of a view, read once however often it is searched. Not those of older versions,
// because somebody may have taken them out on purpose. Only an ID or a citation opens those.
const indexes = new WeakMap()
const itemOf = (r) => {
  const anchor = sourceItem(r)?.anchor
  return anchor ? r.ref.repo + ' ' + r.source + ' ' + anchor : r.id
}
function wordsIn(resources) {
  if (!indexes.has(resources))
    indexes.set(
      resources,
      wordIndex(
        wordRows(
          resources.filter((r) => !isOld(r)),
          itemOf,
        ),
      ),
    )
  return indexes.get(resources)
}
// Records to read that share too few of the words. A conversation gives one lead, and
// what was decided there, because the answer is often in that.
function nearest(hits, resources, shown, room) {
  const rows = wordsIn(resources).seen.map(({ row }) => row)
  const groups = new Set(rows.filter((r) => shown.has(r.item.id)).map((r) => r.group))
  const others = hits.filter((h) => !h.near && !groups.has(h.row.group))
  const leads = firstOfEach(others, Math.min(besideLimit, room))
  const threads = new Set(leads.map((lead) => lead.row.group))
  const decided = new Map()
  for (const r of resources) {
    if (!['decision', 'alternative'].includes(r.kind) || !threads.has(threadOf(r))) continue
    decided.set(threadOf(r), [...(decided.get(threadOf(r)) ?? []), r])
  }
  return leads.map((lead) => ({
    ...lead,
    decisions: (decided.get(lead.row.group) ?? [])
      .filter((r) => r !== lead.item)
      .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1))
      .slice(0, 2),
  }))
}

// The replies to each of these messages, the latest first. Their times are what their
// writers claim. Only a message can be one, whatever an app calls its relations.
function repliesTo(ids, resources, message) {
  const found = new Map([...ids].map((id) => [id, []]))
  for (const r of resources) {
    if (r.ref.collection !== message) continue
    const edge = r.relations.find((e) => e.kind === 'replyTo' && e.status === 'linked')
    found.get(edge?.id)?.push(r)
  }
  for (const rows of found.values())
    rows.sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? -1 : 1,
    )
  return found
}

// Another message beside a result.
function saying(message, words) {
  const { id, kind, speaker, passages } = message
  const { anchor, field, ...said } = aside(passages[0], words)
  return { ...said, ...dated(message), speaker, ...unsigned(message, {}), id, kind }
}
// What was said last after a message, and how many more there are.
export function lastWord(message, index, beside = new Set()) {
  const { after, last, more } = laterMessages(message, index, beside)
  const hidden = after.filter((r) => !beside.has(r.id))
  const others = hidden.length - (last ? 1 : 0)
  const count = (more ? 'At least ' : '') + others
  const which = others === 1 ? 'later message is' : 'later messages are'
  const missing =
    others > 0
      ? `${count} more ${which} not shown here.`
      : more && 'More later messages can be missing here.'
  const about = missing && missing + ' Open this message to find them.'
  return { ...(last && { last }), ...(about && { about }) }
}
// The latest decision that cites one of these replies. Without it, a question whose reply
// was agreed to looks open.
function agreed(replies, index) {
  const found = replies
    .flatMap((r) => r.followups?.items ?? [])
    .filter((item) => item.kind === 'decision')
    .map((item) => index.get(item.id))
  return found.reduce((a, b) => (a && !(b.createdAt > a.createdAt) ? a : b), undefined)
}
const wordsOf = 3
// A bare ID is easy to pass over, and then an old decision seems to hold. So the latest
// messages that cite a result say what they say, and so do a reply to it and the decision
// about a reply. The answer gives the whole words and the origin of each message once.
const roomInAll = 3 * room
function quoteBeside(shown, index) {
  const full = new Set(shown.filter((hit) => hit.citation).map((hit) => hit.id))
  const above = new Set()
  let left = roomInAll
  const known = (id) => full.has(id) || !full.add(id)
  for (const hit of shown) {
    if (!hit.followups && !hit.replies) continue
    const share = sharing(Math.min(room, left))
    const { total, items = [] } = hit.followups ?? {}
    const { decision, items: replies = [] } = hit.replies ?? {}
    const here = [...items.slice(0, wordsOf).map((item) => item.id), ...replies, decision]
    const beside = new Set([hit.id, ...here])
    const words = (message) => {
      const { text } = message.passages[0]
      if (above.has(message.id)) return opening(text, 160, shownAbove)
      const shown = share(text)
      if (!shown.clipped) {
        above.add(message.id)
        left -= text.length
      }
      return shown
    }
    // What was said last about a message has the room before the message.
    const say = (id) => {
      const message = index.get(id)
      if (!message.followups) return saying(message, words(message))
      const { last, about } = lastWord(message, index, beside)
      const followups = { total: message.followups.total, ...(about && { about }) }
      if (last) {
        beside.add(last.id)
        const { text, clipped, ...origin } = saying(last, words(last))
        const { kind } = origin
        const more = known(last.id) ? { id: last.id, kind } : origin
        followups.latest = { text, clipped, ...more }
      }
      return { ...saying(message, words(message)), followups }
    }
    const later = (item) => {
      const { text, clipped, followups, ...origin } = say(item.id)
      const more = { ...(!known(item.id) && origin), ...(followups && { followups }) }
      return { text, clipped, ...more, ...item }
    }
    // The first of each has the room before the others.
    const [last] = items.slice(0, 1).map(later)
    if (decision) hit.replies.decision = say(decision)
    if (hit.replies) hit.replies.items = replies.map(say)
    if (!last) continue
    const quoted = [last, ...items.slice(1, wordsOf).map(later), ...items.slice(wordsOf)]
    const about =
      total > wordsOf &&
      `Shows the words of the latest ${wordsOf} of ${total}. Open the others too.` +
        (total > items.length ? ' ' + allFollowups(hit.id) : '')
    hit.followups = { total, ...(about && { about }), items: quoted }
  }
}

const limit = 10
export function checkQuery(query) {
  if (typeof query !== 'string' || !query.trim() || query.length > 512)
    throw new UsageError('Search with 1 to 512 characters of text.')
}
// The IDs of all records that an answer has, also on its later pages.
const offers = new WeakMap()
export function queryMemory(view, query, after) {
  const { resources, omitted, space, apps } = view
  checkQuery(query)
  const appOf = appBeside(apps)
  const search = searchFor(query)
  const { phrase: needle, terms } = search
  const candidates = []
  const related = new Map()
  const hitFor = (item, passage, matchedBy, found) => ({
    ...item,
    citation: passage.citation,
    matchedBy,
    anchor: passage.anchor,
    field: passage.field,
    authorId: passage.authorId,
    ...writer(passage),
    ...dated(passage),
    ...unsigned(item, passage),
    ...around(passage.text, found),
    ...appOf(item.ref),
  })
  const rest = (passages, matches) => {
    const shared = (text) => search.find(text).length
    const others = titleOnly(passages, matches, shared)
    if (!others) return
    return {
      titleOnly: { others: others.slice(0, 5).map((p) => aside(p)), total: others.length },
    }
  }
  // Use a stable order independent of repository traversal order. Exact
  // anchor and ID hits take precedence over literal substring matches.
  const full = new Set()
  function offer(item, passage, passages, byId = false) {
    const { anchor, field, text } = passage
    const exact = byId || fold(anchor) === needle
    const normalized = fold(text)
    if (!exact && !search.matches(normalized)) return
    full.add(item.id)
    const rank = exact ? 0 : normalized === needle ? 1 : normalized.includes(needle) ? 2 : 3
    const key = JSON.stringify([rank, item.source, item.id, anchor, field])
    candidates.push({ key, item, passage, passages, exact })
  }
  const matched = ({ item, passage, passages, exact }) => ({
    ...hitFor(item, passage, exact ? 'id' : 'text', [needle, ...terms]),
    ...(!exact && passage.field === 'title' && rest(passages, search.matches)),
  })

  const native = new Map()
  const items = new Map()
  let searched = 0
  for (const resource of resources) {
    if (isOld(resource) && resource.id !== needle) continue
    const passages = resource.passages.filter((p) => !namesWriter(p))
    const {
      keys = [],
      source,
      id,
      ref,
      mode,
      origin,
      messageId,
      target,
      status,
      gitLinkIds,
      lens,
      kind,
      title,
      speaker,
      itemActor,
      revision,
      observation,
      followups,
      relations,
    } = resource
    const item = {
      source,
      id,
      ref,
      mode,
      origin,
      messageId,
      target,
      status,
      gitLinkIds,
      lens,
      kind,
      title,
      speaker,
      ...dated(resource),
      ...(threadOf(resource) && { threadId: threadOf(resource) }),
      itemActor,
      revision,
      ...(observation && { observation }),
      ...(followups && { followups }),
      // Only an opened record leads to what is there now, or it could pass for the source.
      relations: relations.map(({ thereNow, ...edge }) => edge),
    }
    items.set(resource, { item, passages })
    searched += passages.length
    if (source === 'droidspace' && messageId)
      native.set(id, { ...item, ...unsigned(item, {}), ...opening(passages[0].text, 360) })
    if (source !== 'droidspace') {
      for (const edge of relations) {
        if (edge.status !== 'linked') continue
        if (!related.has(edge.id)) related.set(edge.id, new Map())
        const links = related.get(edge.id)
        if (!links.has(source)) links.set(source, new Set())
        links.get(source).add(id)
      }
    }
    const byId = id === needle || keys.some((key) => fold(key) === needle)
    const exactAnchor = passages.some((p) => fold(p.anchor) === needle)
    for (const [i, passage] of passages.entries()) {
      offer(item, passage, passages, byId && !exactAnchor && i === 0)
    }
  }
  // Weak leads stay apart from matches. A few remain beside a match, because a
  // record that repeats the question would otherwise hide what it refers to.
  const words = wordHits(search, wordsIn(resources), { full })
  const near = words.filter((hit) => hit.near)
  const counted = wordCount(search)
  // What somebody asked, beside the reply to it.
  const asked = ({ question, replies }) =>
    question && {
      question: {
        id: question.id,
        ...aside(question.passages[0]),
        ...unsigned(question, {}),
        ...(replies > 1 && { replies }),
      },
    }
  const partial = ({ item, row, passage, found, elsewhere, missing }) => ({
    ...hitFor(items.get(item).item, passage, 'terms', found),
    ...asked(row),
    // Passages with fewer of the words don't answer more than the title does.
    ...rest(row.passages, (text) => counted(text) >= found.length),
    found,
    elsewhere: elsewhere.map(({ term, passage: { field, anchor, citation } }) => ({
      term,
      field,
      anchor,
      citation,
    })),
    missing,
  })
  // One order for every page. The first shows only a few leads beside matches.
  candidates.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const ranked = [...candidates, ...near]
  const total = candidates.length
  const partialTotal = ranked.length - total
  const start = after ? ranked.findIndex((r) => r.passage.citation === after) + 1 : 0
  if (after && !start)
    throw outOfReach(
      new UsageError(
        'That result is not in this search now. Repeat the search without --after.',
      ),
      {
        ...{ incomplete: view.incomplete, omitted: view.incomplete },
        keptWriters: view.keptWriters,
      },
    )
  const first = total ? Math.min(limit, candidates.length + besideLimit) : limit
  const page = ranked.slice(start, after ? start + limit : first)
  // Leads fill what is left of the first page, and are never among the results.
  const offered = after
    ? []
    : nearest(words, resources, new Set(page.map((r) => r.item.id)), first - page.length)
  const answers = repliesTo(
    new Set(page.map((r) => r.item.id)),
    resources,
    collectionsFor(space)[1],
  )
  const matches = page.filter((r) => r.key !== undefined).map(matched)
  const partials = page.filter((r) => r.key === undefined).map(partial)
  const hits = [...matches, ...partials]
  // The words can be in a question only, and then nothing else shows that it has an answer.
  const here = new Set(hits.map((hit) => hit.id))
  const index = new Map(resources.map((r) => [r.id, r]))
  for (const hit of hits) {
    const all = answers.get(hit.id)
    const others = all.filter((r) => !here.has(r.id))
    if (!others.length) continue
    const decision = agreed(others, index)?.id
    const beside = hit.followups?.items.slice(0, wordsOf) ?? []
    const named = here.has(decision) || beside.some((item) => item.id === decision)
    hit.replies = {
      ...{ total: all.length, items: [others[0].id] },
      ...(decision && !named && { decision }),
    }
  }
  const end = start + hits.length
  const beside = (r) => ({
    ...hitFor(items.get(r).item, r.passages[0], 'conversation', []),
    ...opening(r.passages[0].text, 360),
  })
  const leads = offered.map(({ item, row, passage, found, missing, decisions }) => ({
    ...hitFor(items.get(item).item, passage, 'words', found),
    ...asked(row),
    found: terms.filter((term) => !missing.includes(term)),
    ...(decisions.length && { decisions: decisions.map(beside) }),
  }))
  const said = leads.length
    ? hits.length
      ? fewerNotice
      : leadsNotice
    : hits.length
      ? ''
      : nothingFound
  // A command at the end of a note has to stay there, because people copy it from there.
  const about = [(hits.length || leads.length) && filesFirst, said]
    .filter(Boolean)
    .join(' ')
  const note = total ? about : inconclusive(view, about).trim()
  const contexts = []
  const seen = new Set()
  const listed = new Set([...hits, ...leads].map((hit) => hit.id))
  for (const hit of [...hits, ...leads]) {
    const { messageId, status } = hit
    if (
      status === 'unavailable-or-changed' ||
      seen.has(messageId) ||
      !native.has(messageId)
    )
      continue
    seen.add(messageId)
    const sources = []
    for (const [source, ids] of related.get(messageId) ?? [])
      sources.push({ source, ids: [...ids].sort().slice(0, 5), total: ids.size })
    sources.sort((a, b) => a.source.localeCompare(b.source))
    // Do not repeat a message that is already among the results.
    if (!listed.has(messageId)) contexts.push({ ...native.get(messageId), sources })
    else if (sources.length) contexts.push({ id: messageId, messageId, sources })
  }
  const beneath = leads.flatMap((lead) => [lead, ...(lead.decisions ?? [])])
  quoteBeside([...hits, ...beneath, ...contexts], index)
  const answer = {
    space,
    untrusted: true,
    automaticSharing: false,
    omitted,
    outcome: total ? 'match' : partialTotal ? 'partial' : 'none',
    ...(start
      ? { showing: showingFrom(start, end, ranked.length) }
      : showing(hits.length, ranked.length, leads.length, true)),
    ...(end < ranked.length && { next: hits.at(-1).citation }),
    ...(view.incomplete && { incomplete: view.incomplete }),
    ...(view.formerWriters && { formerWriters: view.formerWriters }),
    ...(note && { note }),
    ...(leads.length && { leads }),
    terms,
    searched: { resources: items.size, passages: searched },
    total,
    partialTotal,
    truncated: end < ranked.length,
    matches,
    partials,
    contexts,
  }
  offers.set(answer, new Set(ranked.map(({ item }) => item.id)))
  return answer
}
