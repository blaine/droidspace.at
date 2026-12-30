import {
  appBeside,
  memoryAndState,
  searchMemory,
  lastWord,
  quotesMemory,
  citationPattern,
  itemKey,
  olderCopies,
  sourceItem,
  unsigned,
} from './memory.mjs'
import { conversation, sayWhatFollows } from './conversation.mjs'
import { citedBy, glimpse, linkedTo, linksOf } from './links.mjs'
import { UsageError } from './commands.mjs'
import { hash } from './catalog.mjs'
import { cutOff, filesFirst, isOld, opening, sharing, unnamed } from './recall.mjs'
import { listKind } from './kinds.mjs'
import { lacks, outOfReach, tellingKept } from './left-out.mjs'
import { NoCitation, unread } from './refusal.mjs'
import {
  allFollowups,
  corrected,
  isCitation,
  isId,
  namesRecord,
  notCitation,
  notId,
  opensNothing,
} from './signpost.mjs'

export const draftHelp =
  'check-draft FILE                   Check the quotations and citations of the whole text that you will send, with its lists. Without FILE, reads stdin'
export const help = `Project memory
  lenses                             Check local lens configuration before login
  lenses preview                     Project a JSON sample from stdin offline
  search WORDS...                    Search or ask everything here. Reports match, partial or none
  search WORDS... --after CITATION   Show the results after one, given as next
  evidence WORDS...                  The same command under its earlier name
  conversation ID [--after ID]       Read the messages around a result, or a whole conversation, in order
  memory ID [ID...]                  Read up to 20 records in full with one read, each with what links to it.
                                     A citation stands for its record here, and in conversation
  memory ID --cid CID                Read one record only if it is still at this revision
  memory [--all] [--after ID]        Browse records, after the last ID. Leaves out copies that a newer one
                                     replaced, unless you add --all
  memory --kind KIND [--after ID]    List every record of one kind, such as issue or decision, with its
                                     title, state and citation, and what the list lacks
  quote CITATION [CITATION...]       Show the exact words of up to 20 citations with one read
  open CITATION|ID...                The same as quote for citations, and as memory for IDs
  --names                            With memory, quote, conversation or read, also show the names of the
                                     accounts. This asks the server of each person's domain
  ${draftHelp}`

export async function evidence(
  project,
  space,
  query,
  lenses = [],
  after = undefined,
  ask = undefined,
) {
  return searchMemory(project, space, lenses, query, after, ask)
}
// --after can stand before or after the words of a search.
function paged(words) {
  for (const at of [0, words.length - 2])
    if (words[at] === '--after' && citationPattern.test(words[at + 1]))
      return [words.toSpliced(at, 2), words[at + 1]]
  // Don't search for a citation that was cut short. Inside a question it is a word.
  const at = words.indexOf('--after')
  if (at === 0 || (at > 0 && (at >= words.length - 2 || /^dsc1_/.test(words[at + 1]))))
    throw new UsageError(
      'After --after, give the whole citation from next, which has 64 characters after dsc1_.',
    )
  return [words]
}

const missing = (message, view) => outOfReach(new UsageError(message), view)

// Both the CLI and MCP restore their authenticated session before this call.
// No query or record may select the server's lens configuration.
// An opened record shows what the later messages that cite it say. Lists keep their IDs.
function later({ id, followups }, resources) {
  if (!followups) return {}
  const words = sharing()
  const index = new Map(resources.map((r) => [r.id, r]))
  const beside = new Set([id, ...followups.items.map((entry) => entry.id)])
  const items = followups.items.map((entry) => {
    const record = index.get(entry.id)
    if (!record.followups) return { ...entry, record: glimpse(record, words) }
    const { last, about } = lastWord(record, index, beside)
    const more = { total: record.followups.total, ...(about && { about }) }
    if (last) {
      beside.add(last.id)
      more.latest = { ...glimpse(last, words), id: last.id }
    }
    return { ...entry, record: { ...glimpse(record, words), followups: more } }
  })
  const { total } = followups
  const about =
    total > items.length &&
    `Shows the latest ${items.length} of ${total}. ${allFollowups(id)}`
  return { followups: { total, ...(about && { about }), items } }
}

// What a mapping leaves out is the same for each record that it reads, so the records only
// say that something is. `mappingOf` has the list. A connector of ours has no such mapping,
// and says it for each record.
const leavesOut = 'The mapping leaves data out. Open lens.digest as an ID to see what.'
const brief = ({ losses, ...record }) =>
  record.lens.origin ? { ...record, leavesOut } : { ...record, losses }
function mappingOf(digest, { resources, space }) {
  const read = resources.find(({ lens }) => lens.origin && lens.digest === digest)
  if (!read) return
  const { source: collection, kind, lens, losses } = read
  const about =
    'This is no record. It decides which parts of the records in collection readers see, and losses says what it leaves out.'
  return {
    space,
    untrusted: true,
    mapping: { about, collection, kind, ...lens, losses },
  }
}

const unavailable = (what, view) =>
  unread(
    missing(
      what +
        ' If it is, its source may be switched off or no longer shared. Use evidence to find a current citation.',
      view,
    ),
  )
const ofNothing = (view) =>
  unavailable(
    'Citation unavailable. Check that this is a whole citation of this Space, or give the ID of the record.',
    view,
  )
// Why a name that stands for no whole citation opens nothing. Undefined if it does, or if it
// is an ordinary one.
function unmatched(name, stands, view) {
  const stand = stands.get(name)
  if (!stand || stand.citation) return
  const error = opensNothing(name, stand)
  // More of them would not make it clearer, and the record is there.
  if (stand.record || stand.problem === 'several') return error
  return unread(outOfReach(error, view))
}
// What each of these citations opens, from one read. One that opens nothing throws. It takes
// whole ones only, because a decision or a handoff rests on them. `complete` says what
// anything else stands for.
export async function quotes(project, space, lenses) {
  const find = await quotesMemory(project, space, lenses)
  const look = (citation) => {
    const { hit, resources } = find(citation)
    if (!hit) return
    const { catalog, resource, ...rest } = hit
    const opened = { ...resource, ...later(resource, resources) }
    // Nothing else here is read with an earlier mapping, so its digest leads nowhere.
    return { ...rest, resource: hit.earlierMapping ? opened : brief(opened) }
  }
  const open = (citation) => {
    const hit = look(citation)
    if (hit) return hit
    throw unavailable(
      'Citation unavailable. Check that this is the whole citation from a result.',
      find.seen.view,
    )
  }
  const { expect, seen, complete } = find
  return Object.assign(open, { look, expect, seen, complete })
}

// Every command reads the whole Space, however many records it opens. More than this is
// hard to read at once.
export const atOnce = 20
// What stands above the items of an answer that opens several.
function overview(noun, asked, count, gone, lacking, held = 0, reasons = []) {
  const plural = asked === 1 ? '' : 's'
  const without = !held
    ? ''
    : held === 1
      ? `${count === 1 ? 'It' : '1 of them'} is held back, so its words are not shown. `
      : `${held} of them are held back, so their words are not shown. `
  const about =
    "These could not be opened. If your text depends on one, say that you couldn't read it." +
    (lacking
      ? ' Part of the Space is left out of this read, so try them again later.'
      : '') +
    reasons.map((error) => ' ' + error.message).join('')
  return {
    showing: `Shows ${count}${gone.length ? ' of ' + asked : ''} ${noun}${plural}. ${without}${cutOff}`,
    ...(gone.length && {
      missing: { [noun === 'record' ? 'ids' : 'citations']: gone, about },
    }),
  }
}
// Which ones to open. More than fit are refused before anything is read.
function distinct(noun, given) {
  const each = [...new Set(given)]
  if (each.length > atOnce)
    throw new UsageError(
      `One command opens up to ${atOnce} ${noun}s, and these are ${each.length}. Open the rest with another.`,
    )
  return each
}
async function quoteCommand(project, space, args, lenses) {
  if (!args.length || (args.length === 1 && args[0].startsWith('--')))
    throw new UsageError(help)
  const wrong = args.find((text) => !isCitation(text))
  if (wrong !== undefined) throw notCitation(wrong)
  const given = distinct('citation', args)
  const read = await quotes(project, space, lenses)
  const stands = read.complete(given)
  const whole = (name) => stands.get(name)?.citation ?? name
  const reasons = given
    .map((name) => unmatched(name, stands, read.seen.view))
    .filter(Boolean)
  if (reasons.length === given.length) throw reasons[0]
  if (args.length === 1) {
    const { untrusted, passage, ...context } = read(whole(args[0]))
    const answer = {
      ...{ untrusted, ...(passage && { passage }), ...corrected(stands) },
      ...{ note: filesFirst, ...context },
    }
    const { view } = read.seen
    return sayWhatFollows(answer, [answer.resource], view, [passage?.citation])
  }
  const asked = [...new Set(given.map(whole))]
  read.expect(asked)
  const { resources, apps, catalog, ...meta } = read.seen.view
  const found = asked.map((citation) => [citation, read.look(citation)])
  const gone = found.filter(([, hit]) => !hit).map(([citation]) => citation)
  const hits = found.map(([, hit]) => hit).filter(Boolean)
  if (!hits.length)
    throw unavailable(
      'None of these citations is available. Check that each is the whole citation from a result.',
      read.seen.view,
    )
  const held = hits.filter((hit) => hit.heldBack).length
  // What the whole Space has in common stands once, after the words.
  const own = ({ untrusted, ...hit }) =>
    Object.fromEntries(Object.entries(hit).filter(([key]) => !(key in meta)))
  const { incomplete, formerWriters } = meta
  const answer = {
    untrusted: true,
    ...overview(
      ...['citation', asked.length, hits.length, gone, lacks(meta), held, reasons],
    ),
    ...corrected(stands),
    note: filesFirst,
    ...(incomplete && { incomplete }),
    ...(formerWriters && { formerWriters }),
    items: hits.map(own),
    ...meta,
  }
  const quoted = answer.items.map((hit) => hit.resource)
  const passages = answer.items.map((hit) => hit.passage?.citation)
  return sayWhatFollows(answer, quoted, read.seen.view, passages)
}
// What to open or list. Undefined if the arguments fit neither.
function wanted(args) {
  const at = args.indexOf('--kind')
  if (at >= 0) {
    const name = args[at + 1]
    const others = wanted(args.toSpliced(at, 2))
    if (!name?.trim() || name.startsWith('--') || name.length > 64 || !others || others.ids)
      throw new UsageError(
        'Use memory --kind KIND [--after ID], with one kind of up to 64 characters, such as issue or decision. In quotes, it can have several words.',
      )
    return { ...others, kind: name }
  }
  const all = args.indexOf('--all')
  const rest = all < 0 ? args : args.toSpliced(all, 1)
  if (!rest.length) return { all: all >= 0 }
  const [first, second, third] = rest
  const flag = all >= 0 ? '--all' : '--after'
  if (args.includes(flag) && namesRecord(first))
    throw new UsageError(`${flag} is only for the list. To open records, leave it out.`)
  if (first === '--after')
    return rest.length === 2 && isId(second) ? { all: all >= 0, after: second } : undefined
  if (!namesRecord(first)) {
    if (first.startsWith('--')) return
    throw notId(rest)
  }
  if (rest.length === 1) return { ids: rest }
  if (second === '--cid')
    return rest.length === 3 && third && third.length <= 256
      ? { ids: [first], cid: third }
      : undefined
  if (rest.includes('--cid')) throw new UsageError('Use --cid with one ID only.')
  const wrong = rest.find((v) => !namesRecord(v))
  if (wrong !== undefined) throw notId(rest, wrong)
  return { ids: distinct('record', rest), several: true }
}
// Copies of an item stand together, at a place that a newer copy doesn't change. By their
// own IDs, one that a sync adds between two pages could take the item out of both.
function inPlace(resources) {
  const rows = resources.map((item) => {
    const key = itemKey(item)
    return { item, place: (key ? hash(key) : item.id) + item.id }
  })
  return rows.sort((a, b) => (a.place < b.place ? -1 : 1)).map((row) => row.item)
}

// An opened record names its older versions with the ID and the CID of each, and readers took
// the ID of the one and the CID of the other.
const mismatched = (item, other) => {
  const same = item && itemKey(item) && itemKey(item) === itemKey(other)
  return new NoCitation(
    `This cid belongs to another ${same ? 'version of this record' : 'record'}, with the ID ${other.id}. Repeat this with that ID.`,
  )
}

/** With `ask`, a search also asks a search service, see suggest.mjs. */
export const memoryCommand = (project, space, args, lenses, ask = undefined) =>
  tellingKept(project, (watched) => perform(watched, space, args, lenses, ask), lenses)
async function perform(project, space, args, lenses, ask) {
  const [op] = args
  if (['search', 'evidence'].includes(op)) {
    const [words, after] = paged(args.slice(1))
    return evidence(project, space, words.join(' '), lenses, after, ask)
  }
  if (op === 'conversation') {
    const [, given, flag, from] = args
    const whole = args.length === 2
    if (!given || !(whole || (args.length === 4 && flag === '--after')))
      throw new UsageError('Use conversation ID [--after ID] with IDs from a result.')
    const ids = whole ? [given] : [given, from]
    const wrong = ids.find((v, i) => !(i ? isId : namesRecord)(v))
    if (wrong !== undefined) throw notId(ids, wrong)
    const { view, idsOf } = await memoryAndState(project, space, lenses)
    const {
      ids: [id],
      stands,
    } = idsOf([given])
    if (!isId(id)) throw unmatched(given, stands, view) ?? ofNothing(view)
    try {
      return { ...corrected(stands), ...conversation(view, id, from) }
    } catch (error) {
      // What it lacks may be in a record that this read left out.
      if (!(error instanceof UsageError)) throw error
      const reason = missing(error.message, view)
      throw view.resources.some((r) => r.id === id) ? reason : unread(reason)
    }
  }
  if (op === 'quote') return await quoteCommand(project, space, args.slice(1), lenses)
  const browse = op === 'memory' && wanted(args.slice(1))
  if (!browse) throw new UsageError(help)
  const { view, cited, mappings, idsOf } = await memoryAndState(project, space, lenses)
  const { resources, apps, catalog, ...meta } = view
  const beside = appBeside(apps)
  const { cid, several, all, after, kind } = browse
  const { ids, stands } = browse.ids ? idsOf(browse.ids) : {}
  const index = new Map(resources.map((r) => [r.id, r]))
  // Whoever lists records or opens another one didn't name an older version.
  const asBeside = (item) => unnamed(item, (id) => index.get(id))
  const open = (item, texts) => {
    const linked = linkedTo(view, linksOf(view, item), texts)
    const relations = item.relations.map((edge) => {
      const target = edge.status === 'linked' && index.get(edge.id)
      return target ? { ...edge, record: glimpse(asBeside(target)) } : edge
    })
    const copies = olderCopies(item, resources)
    const older = {
      older: copies.slice(0, atOnce),
      ...(copies.length > atOnce && { olderTotal: copies.length }),
    }
    return {
      ...citedBy(view, item, texts),
      ...(linked.total && { linked }),
      item: {
        ...brief(item),
        ...(copies.length && { observation: { ...item.observation, ...older } }),
        relations,
        ...later(item, resources),
        ...(item.speaker === undefined ? { sharedBy: item.ref.repo } : unsigned(item, {})),
        ...beside(item.ref),
      },
    }
  }
  if (ids) {
    const mapping = !several && !cid && mappingOf(ids[0], view)
    if (mapping) return mapping
    const found = ids
      .map((id) => resources.find((r) => r.id === id))
      .filter((item) => item && (!cid || item.ref.cid === cid))
    // A record that the ID names is opened, however many passages it has.
    const reasons = browse.ids
      .filter((name) => !stands.get(name)?.record)
      .map((name) => unmatched(name, stands, view))
      .filter(Boolean)
    if (!found.length && reasons.length === browse.ids.length) throw reasons[0]
    if (!found.length && !ids.some(isId)) throw ofNothing(view)
    const other = !found.length && cid && resources.find((r) => r.ref.cid === cid)
    if (other) throw mismatched(index.get(ids[0]), other)
    if (!found.length)
      throw unread(
        missing(
          several
            ? 'None of these records is available.'
            : 'Resource unavailable or changed.',
          view,
        ),
      )
    const texts = cited()
    if (!several) {
      const answer = {
        ...{ ...corrected(stands), note: filesFirst },
        ...{ ...meta, ...open(found[0], texts) },
      }
      return sayWhatFollows(answer, [answer.item], view)
    }
    const gone = ids.filter((id) => !found.some((item) => item.id === id))
    const answer = {
      ...overview('record', ids.length, found.length, gone, lacks(meta), 0, reasons),
      ...corrected(stands),
      note: filesFirst,
      ...meta,
      items: found.map((item) => open(item, texts)),
    }
    const opened = answer.items.map(({ item }) => item)
    return sayWhatFollows(answer, opened, view)
  }
  const rows = inPlace(resources)
  const offset = after ? rows.findIndex((r) => r.id === after) + 1 : 0
  if (after && offset === 0)
    throw missing('Cursor unavailable. Restart memory browsing.', view)
  if (kind !== undefined)
    return listKind(view, mappings, kind, {
      rows,
      all,
      after,
      titleOf: (item) => asBeside(item).title,
      // Rows are short, and an overview should need one call.
      atOnce: 100,
      appOf: beside,
    })
  const listed = (item) => all || !isOld(item)
  const total = rows.filter(listed).length
  const rest = rows.slice(offset).filter(listed)
  const page = rest.slice(0, 50)
  const truncated = rest.length > page.length
  const superseded = {
    total: rows.length - total,
    about:
      'Older copies that are not in this list, because a newer copy replaced each. An opened record names them in observation.older. Repeat with all to list them too.',
  }
  return {
    total,
    ...(superseded.total && { superseded }),
    ...meta,
    catalog,
    truncated,
    ...(truncated && { next: page.at(-1).id }),
    items: page.map((resource) => {
      const { id, source, kind, ref, revision, passages } = resource
      const { title } = asBeside(resource)
      const { observation, followups, heldBack } = resource
      const item = sourceItem(resource)
      return {
        id,
        source,
        // Nothing here stands beside the first words of a message, which can mislead alone.
        title:
          source === 'droidspace' && resource.messageId
            ? opening(passages[0].text, 140).text
            : title,
        kind,
        ref,
        // Enough to rebuild the last revision of each source item.
        ...(item && { sourceAnchor: item.anchor }),
        ...(revision !== undefined && { revision }),
        ...(observation && { observation }),
        ...(followups && { followups }),
        passages: passages.length,
        ...(heldBack && { heldBack }),
        ...beside(ref),
      }
    }),
  }
}
