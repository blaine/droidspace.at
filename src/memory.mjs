// Each read owns its projection. Never accept an identity, authority, record
// revision or executable mapper from an application payload.
import { SpaceRef } from '@atproto/syntax'
import { appHealth, applications, appNames, hold, limits } from './apps.mjs'
import { catalog } from './catalog.mjs'
import { visitSources } from './sources.mjs'
import { linearConnector } from './linear.mjs'
import { notionConnector } from './notion.mjs'
import { slackConnector } from './slack.mjs'
import { recordId, unnamedSpeaker } from './collaboration.mjs'
import { UsageError } from './commands.mjs'
import {
  besideLimit,
  fold,
  isOld,
  leadsNotice,
  nothingFound,
  partialMatch,
  searchFor,
  showing,
  showingFrom,
  titleOnly,
  wordLeads,
} from './recall.mjs'
import { threadOf } from './conversation.mjs'
import { builtinLens, cite, identity, ref } from './model.mjs'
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
  const link = (kind, target) => {
    if (target)
      relations.push({ kind, target: pinned(target, revisions.get(identity(target))) })
  }
  link('thread', v.thread)
  link('replyTo', v.replyTo)
  for (const edge of v.citations ?? []) link('cites', edge)
  const id = recordId(location)
  return {
    source: 'droidspace',
    kind,
    title: v.title ?? text.slice(0, 140).toWellFormed(),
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

// A sortable form of a UTC timestamp, whatever its precision. Null if it is
// not one, including impossible dates that Date would roll over.
function instant(revision) {
  const [, seconds, fraction = ''] =
    /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(?:Z|\+00:00)$/.exec(revision) ?? []
  const time = seconds && Date.parse(seconds + 'Z')
  if (!time || new Date(time).toISOString().slice(0, 19) !== seconds) return null
  return seconds + '.' + fraction.replace(/0+$/, '')
}
// The one passage that names the item at its source, if the mapping has one.
export function sourceItem({ passages }) {
  const [source, ...rest] = passages.filter((p) => p.field === 'source')
  return rest.length ? undefined : source
}
// Observations share a writer, collection and source anchor. Another writer's
// record is never a sibling, and an unclear order is reported, not guessed.
function order(resources) {
  const groups = new Map()
  for (const item of resources) {
    const source = sourceItem(item)
    if (!source) continue
    const key = JSON.stringify([item.ref.repo, item.ref.collection, source.anchor])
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

const answering = ['decision', 'alternative', 'observation', 'answer']
// Messages that cite a message at its current revision. That is a fact, not a
// judgment that they correct it. Their times are what their writers claim.
function follow(resources, message) {
  const native = resources.filter((r) => r.ref.collection === message)
  const cited = new Map(native.map((r) => [r.id, []]))
  for (const item of native) {
    if (!answering.includes(item.kind)) continue
    const edges = item.relations.filter((e) => e.kind === 'cites' && e.status === 'linked')
    for (const id of new Set(edges.map((e) => e.id))) cited.get(id)?.push(item)
  }
  for (const item of native) {
    const later = cited.get(item.id)
    if (!later.length) continue
    later.sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
    )
    item.followups = {
      total: later.length,
      items: later.slice(0, 5).map(({ id, ref, kind }) => ({ id, cid: ref.cid, kind })),
    }
  }
}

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
    resource.passages = resource.passages.map((p) => ({
      ...p,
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
  return { resources, index, add }
}
function projected({ ref: location, value }, lens, space, limited) {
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
async function load(project, space, lenses = [], checkMembers) {
  let registry = catalog(space, [], lenses)
  const collections = collectionsFor(space)
  let appRows = []
  const takesApps = SpaceRef.parse(space).spaceType === namespace
  const { resources, index, add: collect } = collector(space)
  let invalid = 0
  const add = (resource) => {
    if (!collect(resource)) invalid++
  }
  const scan = await visitSources(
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
  )
  const descriptors = new Map([...lenses, ...registry.active].map((l) => [l.collection, l]))
  const { result, byTarget, foreign, members } = scan
  if (checkMembers) await checkMembers(members)
  let omitted = scan.omitted
  for (const row of result.snapshot.records) {
    const location = ref(space, row)
    const cid = result.revisions.get(identity(location))
    if (!cid) {
      omitted++
      continue
    }
    add(nativeResource(row, pinned(location, cid), byTarget, result.revisions, collections))
  }
  // Older project types have no apps.
  const apps = takesApps && appRows.length && applications(space, members, appRows)
  const limited = apps ? limits(apps) : () => []
  const holding = []
  for (const row of foreign) {
    const found = projected(row, descriptors.get(row.ref.collection), space, limited)
    if (!found) omitted++
    else {
      add(found.resource)
      if (found.held.length) holding.push(found)
    }
  }
  let heldBack
  const held = (citation) => (heldBack ??= withheld(holding)).get(citation)
  // Only show an addressable edge if both endpoints are visible in this
  // snapshot. Never probe the network to resolve a missing or foreign pin.
  function connect(item) {
    item.relations = item.relations.map(({ kind, target }) => {
      const other = target.space === space && index.get(recordId(target))
      if (!other || target.cid !== other.ref.cid) return { kind, status: unavailable }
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
  resources.forEach(connect)
  resources.sort((a, b) => a.id.localeCompare(b.id))
  order(resources)
  follow(resources, collections[1])
  // A citation binds the mapping it was made with. Look for that mapping among
  // the active publisher's releases that the owner selected before. Only an exact
  // passage of the exact record can match, and only a citation that someone
  // already holds leads here. Search and browsing never offer these projections.
  function earlier(citations) {
    const found = new Map()
    for (const active of registry.active) {
      const { collection, publisher, version, digest } = active
      if (!members.some((m) => m.did === publisher && m.write)) continue
      const rows = foreign.filter((row) => row.ref.collection === collection)
      const others = registry.selected
        .get(collection.toLowerCase())
        .filter((r) => r.publisher === publisher && r.digest !== digest)
        .slice(0, 16)
      for (const { lens } of others) {
        const wanted = citations.filter((c) => !found.has(c))
        if (!wanted.length) return found
        const past = collector(space)
        const by = { ...lens, publisher, origin: 'project' }
        const read = rows
          .map((row) => projected(row, by, space, limited))
          .filter((found) => found && past.add(found.resource))
        const behind = withheld(read)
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
    }
    return found
  }
  const omissions = omitted + invalid
  const view = {
    space,
    ...flags,
    resources,
    catalog: registry.view,
    apps: apps ? appHealth(apps, (row) => index.get(recordId({ space, ...row }))) : [],
    omitted: omissions,
  }
  return { view, earlier, held, state: result }
}
export const memory = async (...args) => (await load(...args)).view
// The same read as messages and as resources, for a command that needs both.
export async function memoryAndState(...args) {
  const { view, state } = await load(...args)
  return { view, state }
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
  const { view, earlier, held } = await load(project, space, lenses)
  const hit =
    resolveCitation(view, citation) ?? held(citation) ?? earlier([citation]).get(citation)
  const { resources, apps, ...meta } = view
  if (!hit) return { omitted: meta.omitted }
  const { passages, ...rest } = hit.resource
  const resource = { ...rest, ...appBeside(apps)(rest.ref) }
  const { earlierMapping, heldBack } = hit
  const context = { ...meta, resource, ...(earlierMapping && { earlierMapping }) }
  if (heldBack) {
    const status = { status: 'held-back', about: heldBackNotice, heldBack }
    return { hit: { untrusted: true, ...status, ...context } }
  }
  // The words come first, for whoever prints only the start to check a citation.
  const passage = startWith('text speaker authorId author sharedBy citation', {
    ...hit.passage,
    ...(rest.speaker && { speaker: rest.speaker }),
    ...unsigned(rest, hit.passage),
  })
  return { hit: { untrusted: true, passage, ...context } }
}

// What each citation opens, from one read. One that doesn't open is missing.
export async function openCitations(project, space, lenses, citations) {
  const { view, earlier, held } = await load(project, space, lenses)
  const found = new Map()
  const take = (citation, hit) =>
    hit &&
    found.set(
      citation,
      hit.heldBack ? { heldBack: hit.heldBack } : { text: hit.passage.text },
    )
  for (const c of citations) take(c, resolveCitation(view, c) ?? held(c))
  for (const [c, hit] of earlier(citations.filter((c) => !found.has(c)))) take(c, hit)
  return { found, omitted: view.omitted }
}

// An app's record is a copy. The account that shared it is known, and the person
// who wrote a passage is known only if the record names them there.
export function unsigned({ source, itemActor, kind, ref }, { authorId }) {
  const author =
    source === 'droidspace'
      ? kind === 'exchange' && unnamedSpeaker
      : !authorId &&
        (itemActor
          ? 'Not recorded for this passage. itemActor is who the record names for the whole item.'
          : 'Not recorded. The account in sharedBy shared this copy and may not have written it.')
  return { ...(author && { author }), sharedBy: ref.repo }
}
// A passage listed beside a hit, or under a record.
export function aside({ field, anchor, citation, text, authorId }) {
  const { text: quoted, clipped } = excerpt(text, [], 160)
  const by = authorId ? { authorId } : { author: 'Not recorded.' }
  return { text: quoted, ...by, citation, field, anchor, clipped }
}
const citations = /\bdsc1_[0-9a-f]{64}\b/g
export const cited = (text) => [...new Set(text.match(citations) ?? [])]
export const citedLimit = 16
// A message that cites an old observation looks current by itself. Say so on
// every message that a search returns, with the newer records.
const hitOrder = (hit) =>
  startWith(
    'citation text authorId author speaker sharedBy reply observation supersededCitations citedMatches title kind field clipped found missing',
    {
      ...hit,
      ...(hit.reply && { reply: hitOrder(hit.reply) }),
      ...(hit.decisions && { decisions: hit.decisions.map(hitOrder) }),
      ...(hit.citedMatches && { citedMatches: hit.citedMatches.map(hitOrder) }),
    },
  )
export async function searchMemory(...args) {
  const found = await searched(...args)
  for (const list of ['matches', 'partials', 'leads'])
    if (found[list]) found[list] = found[list].map(hitOrder)
  return startWith(
    'outcome total partialTotal truncated omitted untrusted showing next note matches partials leads contexts',
    found,
  )
}
async function searched(project, space, lenses, query, after) {
  checkQuery(query)
  const { view, earlier, held } = await load(project, space, lenses)
  const found = queryMemory(view, query, after)
  const { matches, partials, leads = [], contexts } = found
  // Nobody should take what is left of a record for the whole.
  const limited = new Map(view.resources.map((r) => [r.id, r.heldBack]))
  for (const hit of [...matches, ...partials, ...leads])
    if (limited.get(hit.id)) hit.heldBack = limited.get(hit.id)
  const beside = leads.flatMap((lead) => [lead, lead.reply, ...(lead.decisions ?? [])])
  const shown = [...matches, ...partials, ...contexts, ...beside].filter(
    (hit) => hit?.source === 'droidspace' && hit.messageId,
  )
  const texts = new Map(view.resources.map((r) => [r.id, r.passages[0]?.text]))
  const named = (hit) => cited(texts.get(hit.id)).slice(0, citedLimit)
  const wanted = new Set(shown.flatMap(named))
  if (!wanted.size) return found
  const sources = new Map()
  for (const item of view.resources)
    for (const { citation } of item.passages)
      if (wanted.has(citation)) sources.set(citation, item)
  for (const c of wanted) if (held(c)) sources.set(c, held(c).resource)
  const past = earlier([...wanted].filter((c) => !sources.has(c)))
  for (const [citation, { resource }] of past) sources.set(citation, resource)
  for (const hit of shown) {
    const old = named(hit).filter(
      (c) => sources.get(c)?.observation?.status === 'superseded',
    )
    if (!old.length) continue
    const items = old.slice(0, 5).map((citation) => {
      const { id, ref, observation } = sources.get(citation)
      return { citation, id, cid: ref.cid, newer: observation.newer }
    })
    hit.supersededCitations = { total: old.length, items }
  }
  addCited(found, sources, named, searchFor(query))
  return found
}
// A message that repeats a question ranks above the records it cites, and can
// push them out of the results. Show each of those with the first such message.
function addCited({ matches, partials }, sources, named, search) {
  const hits = [...matches, ...partials]
  const listed = new Set(hits.map((hit) => hit.id))
  for (const hit of hits) {
    if (hit.source !== 'droidspace') continue
    const rows = []
    for (const citation of named(hit)) {
      const item = sources.get(citation)
      if (!item || listed.has(item.id) || rows.length === 5) continue
      const { id, ref, title, passages } = item
      const passage = passages.find((p) => p.citation === citation)
      // The owner's choice holds it back.
      if (!passage) continue
      const matched =
        passages.some((p) => search.matches(fold(p.text))) || partialMatch(search, passages)
      if (!matched) continue
      listed.add(id)
      rows.push({
        citation,
        ...(passage.authorId && { authorId: passage.authorId }),
        ...unsigned(item, passage),
        title,
        id,
        ref,
        ...pick(excerpt(passage.text, [], 160)),
      })
    }
    if (rows.length) hit.citedMatches = rows
  }
}
const pick = ({ text, clipped }) => ({ text, clipped })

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

// Records to read when no passage matches. A conversation gives one lead. It
// brings the reply to a question and what was decided there, because the answer
// is often in those and not in the words that matched.
function nearest(search, resources, shown) {
  const index = new Map(resources.map((r) => [r.id, r]))
  const linked = (r, kind) =>
    index.get(r.relations.find((e) => e.kind === kind && e.status === 'linked')?.id)
  const replies = new Map()
  const decided = new Map()
  const rows = []
  for (const r of resources) {
    if (r.source === 'droidspace' && !r.messageId) continue
    const thread = r.source === 'droidspace' ? linked(r, 'thread') : undefined
    const asked = r.source === 'droidspace' && linked(r, 'replyTo')
    if (asked && !(replies.get(asked.id)?.createdAt > r.createdAt)) replies.set(asked.id, r)
    if (thread && ['decision', 'alternative'].includes(r.kind))
      decided.set(thread.id, [...(decided.get(thread.id) ?? []), r])
    const anchor = sourceItem(r)?.anchor
    const group = thread?.id ?? (anchor ? r.ref.repo + ' ' + r.source + ' ' + anchor : r.id)
    // A neutral title in place of one that is held back says nothing of the record.
    const title = r.heldBack?.fields.includes('title') ? '' : r.title
    rows.push({ item: r, group, title: thread?.title ?? title, passages: r.passages })
  }
  const taken = new Set(rows.filter((r) => shown.has(r.item.id)).map((r) => r.group))
  return wordLeads(
    search,
    rows.filter((r) => !taken.has(r.group)),
  ).map((lead) => ({
    ...lead,
    reply: replies.get(lead.id),
    decisions: (decided.get(lead.row.group) ?? [])
      .filter((r) => r.id !== lead.id)
      .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1))
      .slice(0, 2),
  }))
}

const limit = 10
// Retain exact spans from the original. Normalization is only for matching.
function excerpt(text, terms = [], size = 360) {
  const lower = text.toLowerCase()
  const pos = terms.map((t) => lower.indexOf(t)).find((i) => i >= 0) ?? 0
  let start = Math.max(0, pos - 70)
  if (/[\uDC00-\uDFFF]/.test(text[start])) start--
  let end = Math.min(text.length, start + size)
  if (/[\uDC00-\uDFFF]/.test(text[end])) end--
  return { text: text.slice(start, end), start, clipped: start > 0 || end < text.length }
}

export function checkQuery(query) {
  if (typeof query !== 'string' || !query.trim() || query.length > 512)
    throw new UsageError('Search with 1 to 512 characters of text.')
}
export function queryMemory({ resources, omitted, space, apps }, query, after) {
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
    ...unsigned(item, passage),
    ...excerpt(passage.text, found),
    ...appOf(item.ref),
  })
  const rest = (passages, matches) => {
    const shared = (text) => search.find(text).length
    const others = titleOnly(passages, matches, shared)
    if (!others) return
    return { titleOnly: { others: others.slice(0, 5).map(aside), total: others.length } }
  }
  // Use a stable order independent of repository traversal order. Exact
  // anchor and ID hits take precedence over literal substring matches.
  const full = new Set()
  function offer(item, passage, passages, byId = false) {
    const { anchor, field, text } = passage
    const exact = byId || fold(anchor) === needle
    const normalized = fold(text)
    if (!exact && !search.matches(normalized)) return
    full.add(item)
    const rank = exact ? 0 : normalized === needle ? 1 : normalized.includes(needle) ? 2 : 3
    const old = Number(isOld(item))
    const key = JSON.stringify([rank, old, item.source, item.id, anchor, field])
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
    const {
      passages,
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
      ...(threadOf(resource) && { threadId: threadOf(resource) }),
      itemActor,
      revision,
      ...(observation && { observation }),
      ...(followups && { followups }),
      relations,
    }
    items.set(resource, item)
    searched += passages.length
    if (source === 'droidspace' && messageId)
      native.set(id, { ...item, ...excerpt(passages[0].text) })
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
  const leads = []
  for (const [resource, item] of items) {
    const lead = !full.has(item) && partialMatch(search, resource.passages)
    if (lead) leads.push({ ...lead, item, passages: resource.passages })
  }
  leads.sort(
    (a, b) =>
      a.missing.length - b.missing.length ||
      b.found.length - a.found.length ||
      isOld(a.item) - isOld(b.item) ||
      (a.item.id < b.item.id ? -1 : 1),
  )
  const partial = ({ item, passage, found, elsewhere, missing, passages }) => ({
    ...hitFor(item, passage, 'terms', found),
    // Passages with fewer of the words don't answer more than the title does.
    ...rest(passages, (text) => search.find(text).length >= found.length),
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
  const total = candidates.length
  const ranked = [...candidates, ...leads]
  const start = after ? ranked.findIndex((r) => r.passage.citation === after) + 1 : 0
  if (after && !start)
    throw new UsageError(
      'That result is not in this search now. Repeat the search without --after.',
    )
  const first = total && !after ? Math.min(limit, total + besideLimit) : limit
  const page = ranked.slice(start, start + first)
  const matches = page.filter((r) => r.key !== undefined).map(matched)
  const partials = page.filter((r) => r.key === undefined).map(partial)
  const hits = [...matches, ...partials]
  const end = start + hits.length
  const nearby = ranked.length
    ? []
    : nearest(search, resources, new Set(partials.map((p) => p.id)))
  const beside = (r, matchedBy) => hitFor(items.get(r), r.passages[0], matchedBy, [])
  const offered = nearby.map(({ row, passage, found, reply, decisions }) => ({
    ...hitFor(items.get(row.item), passage, 'words', found),
    found,
    ...(reply && { reply: beside(reply, 'reply') }),
    ...(decisions.length && { decisions: decisions.map((r) => beside(r, 'conversation')) }),
  }))
  const contexts = []
  const seen = new Set()
  const listed = new Set([...hits, ...offered].map((hit) => hit.id))
  for (const hit of [...hits, ...offered]) {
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
  return {
    space,
    untrusted: true,
    automaticSharing: false,
    omitted,
    outcome: total ? 'match' : leads.length ? 'partial' : 'none',
    ...(start
      ? { showing: showingFrom(start, end, ranked.length) }
      : showing(hits.length, ranked.length, offered.length, true)),
    ...(end < ranked.length && { next: hits.at(-1).citation }),
    ...(offered.length
      ? { note: leadsNotice, leads: offered }
      : !hits.length && { note: nothingFound }),
    terms,
    searched: { resources: resources.length, passages: searched },
    total,
    partialTotal: leads.length,
    truncated: end < ranked.length,
    matches,
    partials,
    contexts,
  }
}
