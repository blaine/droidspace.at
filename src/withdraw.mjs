// A writer takes back what they shared: one of their own records, with its other
// versions. Nothing else deletes, and only a sign-in for that one collection can.
import { applications, appNames, limits, roster } from './apps.mjs'
import { catalog, catalogNames, hash } from './catalog.mjs'
import { UsageError } from './commands.mjs'
import { checkFields, compare, editedFields, wordsOf as placed } from './edited-out.mjs'
import { incomplete, omission, requireWriter } from './left-out.mjs'
import { linearConnector } from './linear.mjs'
import { cited, order, projected } from './memory.mjs'
import { cite, citeNative, recordId, ref } from './model.mjs'
import { named } from './names.mjs'
import { agreement, installationCollection, namespace } from './namespace.mjs'
import { notionConnector } from './notion.mjs'
import {
  accessOf,
  connectors,
  gather,
  isTooLarge,
  isUnlisted,
  look,
  mappingsOf,
  native,
  place,
  withOwn,
  wordsOf,
} from './own-shares.mjs'
import { retryable, unproven } from './refusal.mjs'
import { repeats } from './repeated.mjs'
import { isId, notId } from './signpost.mjs'
import { beyondOwner, beyondRead } from './room.mjs'
import { slackConnector } from './slack.mjs'
import { ruleBack } from './agreement.mjs'
import { withdrawAgreement } from './withdraw-agreement.mjs'
import {
  reports,
  reportsRole,
  signOut,
  sizeOf,
  withdrawReports,
} from './withdraw-reports.mjs'
import { hasNoAccess, publicationOperation } from './transport.mjs'

export const withdrawHelp = `Take back what you shared
  withdraw list [--after ID]            List what you shared, the largest first, with any sign-in.
                                        Works if your records are too large for readers, too
  withdraw RESOURCE_ID                  Preview the deletion of your record with all its versions
  withdraw list --edited FIELDS         List your items whose older versions have words that the
                                        current one lacks, in fields such as title,description,comment
  withdraw RESOURCE_ID --edited FIELDS  The same for only those older versions. The current one stays
  withdraw reports                      The same for old reports of apps that you ran, with a sign-in
                                        that has the role withdraw:reports. Readers see no change
  withdraw agreement                    Take back your agreement that what you shared can stay readable
                                        when you can no longer share here. See droidspace help agree
All but withdraw reports also work after the owner removed you or made you a reader.
Use login HTTPS_PDS SPACE withdraw:COLLECTION with a separate --profile NAME. The list and memory ID
show a record's collection. Review the preview, then repeat with --approve HASH.
For withdraw agreement: ${ruleBack}`

const [threads] = native
const adapters = new Map(
  [linearConnector, notionConnector, slackConnector].map((a) => [a.schema.$type, a]),
)
const copies =
  "Copies that people or their agents already made may remain, and so may words that others quoted. You can't undo this."
const lasting =
  'It disappears from Droidspace for every reader at their next read. ' + copies
const alone =
  "This record doesn't say which item it belongs to, so nobody can tell whether it has other versions. "

const seesOnly = {
  none: 'You have no access to this Space, or there is no such Space. So this shows only what your own server has of yours. ',
  read: 'You can only read here now, so Droidspace shows readers nothing that you shared. You can still take it back. ',
  kept: 'You can only read here now. What you shared before can still be readable for others, and you can still take it back. ',
}
// If the owner kept what this account shared, readers see it, or will once its server answers.
function seenBy({ members, result }, did) {
  const { access } = accessOf({ members, result }, did)
  const kept =
    result.kept?.accounts.includes(did) ||
    result.excluded?.some((row) => row.repo === did && !row.collection)
  return access ? seesOnly[access === 'read' && kept ? 'kept' : access] : ''
}
const unseen =
  "It can't be seen who can read this Space, or whether records by others point to this one or repeat its words. If so, those records stay. "
const lastingThere =
  'It goes from your own server, so it also stays away if you may share here again. ' +
  copies
const ownMapping =
  "Which versions belong together comes from the mapping that you published, because the owner's choice can't be read. "
const mappingUnseen =
  "The mapping that says which item this record belongs to can't be read without access, so nobody can tell here whether it has other versions. "
const othersInside =
  "This is the title of a conversation. It can't be seen whether others wrote in it. If so, their messages stay, without a title. "
// The same if only the records of a former writer can't be read. Their server may never
// answer again, and everybody can take back what is theirs without waiting for it.
const formerInside =
  "This is the title of a conversation. Whether somebody who lost write access wrote in it can't be seen now. If so, their messages stay, without a title. "
const formerMapping =
  "A mapping by somebody who lost write access can't be read now, so nobody can tell whether there are other versions of this item. "

function check(ok, reason = withdrawHelp) {
  if (!ok) throw new UsageError(reason)
}

// What the preview lists of each. The numbers beside a list are of all.
const listed = 20
// The versions as readers see them, the current one first.
export function versionsOf(rows, { app, known }) {
  const seen = rows.map(({ ref: at, item, value }) => ({
    ...{ id: recordId(at), ref: at, passages: item?.passages ?? [] },
    title: app ? item?.title : wordsOf(value),
    ...(item?.revision !== undefined && { revision: item.revision }),
    ...(!app && { createdAt: value.createdAt }),
  }))
  order(seen)
  const place = ({ observation, revision = '' }) =>
    (observation?.status === 'latest' ? '1' : '0') + revision
  seen.sort((a, b) => (place(a) > place(b) ? -1 : place(a) < place(b) ? 1 : 0))
  return seen.map(({ id, title, revision, createdAt, observation }) => ({
    id,
    ...(known && { status: observation?.status ?? 'only' }),
    ...(title && { title: title.slice(0, 140).toWellFormed() }),
    ...(revision !== undefined && { revision }),
    ...(createdAt && { createdAt }),
  }))
}
export const goesNotice = (goes, app, shares = true) =>
  goes.length < 2
    ? ''
    : `All ${goes.length} versions go, ` +
      (goes[0].status === 'latest'
        ? 'the current one too. '
        : 'whichever of them is current. ') +
      "One version can't go alone. " +
      (shares
        ? 'If people still need the current one, share it again afterwards. ' +
          (app ? 'An app leaves the item alone until its operator selects it again. ' : '')
        : '')
const onlyThese = (goes, { others }, shares) =>
  `Only ${goes.length === 1 ? 'this older version goes' : `these ${goes.length} older versions go`}. ` +
  `The current one stays${others ? `, and so ${others === 1 ? 'does 1 other older one' : `do ${others} other older ones`}` : ''}. ` +
  'wordsGoneFrom names the fields with words that the current version lacks in the same place. That can be a detail that somebody took out, or an earlier figure that people still need. ' +
  (shares
    ? 'Open each with droidspace memory ID before you approve. '
    : "Droidspace can't open them for you now, so tell them apart by their revision. ") +
  'A citation of a version that goes opens nothing afterwards. '
// Whether they repeat the words, as far as this account may see them. What a mapping
// leaves out isn't compared.
function repetition({ byOthers: n, repeating, unknown }) {
  if (repeating && n === 1) return 'It repeats words of it.'
  if (repeating)
    return (
      `${repeating} of them ${repeating === 1 ? 'repeats' : 'repeat'} words of it` +
      (unknown ? `, and ${unknown} more may.` : '.')
    )
  if (unknown === n) return `${n === 1 ? 'It' : 'They'} may repeat its words.`
  if (unknown)
    return `${unknown} of them may repeat its words. In what Droidspace shows, the others don't repeat five of them in a row.`
  return n === 1
    ? "In what Droidspace shows, it doesn't repeat five of its words in a row, but it can say the same in other words."
    : 'In what Droidspace shows, none of them repeats five of its words in a row, but they can say the same in other words.'
}
const linkedNotice = (linked) =>
  !linked.byOthers
    ? ''
    : linked.byOthers === 1
      ? `1 record by others points to it and stays. ${repetition(linked)} Only its writer can withdraw it. `
      : `${linked.byOthers} records by others point to it and stay. ${repetition(linked)} Only their writers can withdraw them. `

const linksHidden =
  "It can't be seen now whether records by others point to it. If so, they stay, and they may repeat its words. "

// What a built-in connector shared. Another client may have written anything here.
function captured({ ref: at, value }) {
  const { schema, projectSource, passages } = adapters.get(at.collection)
  const fields = schema.matches(value) && projectSource(value)?.fields
  return fields
    ? { texts: [...passages(fields)].map((p) => p.text) }
    : { texts: [], part: true }
}
// The shared records that point to one of these, by a link or by citing its words.
function linkers({ select, result, members }, active, lenses, versions) {
  const ids = new Set(versions.map((row) => recordId(row.ref)))
  const citations = new Set(
    versions.flatMap(({ ref: at, value }) =>
      native.includes(at.collection)
        ? [citeNative(at, value)]
        : lenses.flatMap(
            (lens) => lens.project(value)?.passages.map((p) => cite(at, lens, p)) ?? [],
          ),
    ),
  )
  const { space, records } = result.snapshot
  const kept = result.kept?.accounts
  // What readers get of a record by its app, with what the owner's choice holds back.
  let limited
  const visible = (row, lens) => {
    const rows = select(appNames)
    limited ??= rows.length ? limits(applications(space, members, rows, kept)) : () => []
    return projected(row, lens, space, limited)?.resource
  }
  const all = [
    ...records.map((row) => {
      const { thread, replyTo, citations: cites = [], text } = row.value
      const kind = row.value.kind ?? row.collection.split('.').at(-1)
      const targets = [thread, replyTo, ...cites]
      const shown = () => ({ texts: [wordsOf(row.value)] })
      return { ref: ref(space, row), kind, targets, text, shown }
    }),
    ...select(connectors).map((row) => ({
      ref: row.ref,
      kind: row.ref.collection.split('.').at(-1),
      targets: [row.value?.target],
      shown: () => captured(row),
    })),
    ...active.flatMap((lens) =>
      select([lens.collection]).map((row) => {
        const item = lens.project(row.value)
        const targets = item?.relations.map((r) => r.target) ?? []
        const shown = () => {
          const { passages = [], heldBack } = visible(row, lens) ?? { heldBack: true }
          return { texts: passages.map((p) => p.text), part: !!heldBack }
        }
        return { ref: row.ref, kind: item?.kind, targets, shown }
      }),
    ),
  ]
  return all.filter(
    ({ ref: at, targets, text = '' }) =>
      !ids.has(recordId(at)) &&
      (targets.some((t) => t && ids.has(recordId(t))) ||
        cited(text).some((c) => citations.has(c))),
  )
}
// Others' records first, because the writer can't take those back, and of those the ones
// that repeat the words. Only what tells which record it is, and never what it says.
// Somebody can link many long records, so this compares about a million characters.
const compared = 1024 * 1024
function linkedRecords(rows, did, { texts, part }) {
  const repeated = repeats(texts)
  const mine = ({ writer }) => Number(writer === did)
  const place = ({ repeats }) => [true, 'unknown', false].indexOf(repeats)
  const found = rows.map(({ ref: at, kind, shown }) => {
    const other = shown()
    const length = other.texts.reduce((sum, text) => sum + text.length, 0)
    return { at, kind, writer: at.repo, other, length }
  })
  // Others' first, and of those the shortest, so that the limit leaves out as few as it can.
  let total = 0
  const items = found
    .sort((a, b) => mine(a) - mine(b) || a.length - b.length)
    .map(({ at, kind, writer, other, length }) => {
      total += length
      const within = repeated && total <= compared
      const said = within && repeated(other.texts)
      const unsure = !within || part || other.part
      return {
        id: recordId(at),
        ...(kind && { kind }),
        writer,
        repeats: said || (unsure ? 'unknown' : false),
      }
    })
  items.sort((a, b) => mine(a) - mine(b) || place(a) - place(b) || (a.id < b.id ? -1 : 1))
  const others = items.filter((item) => !mine(item))
  const count = (value) => others.filter((item) => item.repeats === value).length
  return {
    counts: { byOthers: others.length, repeating: count(true), unknown: count('unknown') },
    items: items.slice(0, listed),
  }
}

// This read lacks someone else, who may see it the other way round.
const togetherTooMuch =
  "Together, the writers share more than fits. Other readers may miss this account's records instead, so taking back some of them helps too."
// How much has to go before other readers get anything by this account again, and before the
// owner of the Space can share again.
function excess(use, { room, swappable }, owns) {
  const over = beyondRead(use, room)
  const above = owns && beyondOwner(use)
  const about = owns
    ? "Nobody else can read anything in this Space now, because the list of members is among this account's records, and they exceed the size limit. At least this much has to go before others can read again."
    : 'Other readers get nothing by this account now, because its records exceed the size limit. At least this much has to go before they get the rest again.'
  return {
    ...(over && { tooMuch: { ...over, about } }),
    ...(!over && swappable(use) && { together: togetherTooMuch }),
    ...(above && { noNewShares: { ...above, about: reserved } }),
  }
}
const reserved =
  'Droidspace refuses new shares by this account, because it owns the Space, and the rest of the room is kept free for members and apps. At least this much has to go before it can share again.'
// A tenth of what fits into a Space. With fewer, the list says nothing of them.
const manyReports = 5000
const agreedAbout =
  "You agreed that others may go on reading what you shared here, also after you are removed or made a reader. This list doesn't count the agreement itself. To take it back, sign in with the role withdraw:agreement and run droidspace withdraw agreement. It shows a preview first."
const oldReports =
  'Old reports of apps that you ran, which readers no longer see. To take them back, sign in with the role withdraw:reports and run droidspace withdraw reports. It shows a preview first.'
const noMapping =
  'Without access, only a mapping that you published yourself can be read, and this account has none here. So nobody can tell which records are older versions. droidspace withdraw ID can take back each record on its own.'
const othersHidden =
  "The records of this Space's owner are too large to read, so this shows nothing by other writers."

// The list says to an account that isn't listed that readers miss its records.
const shownOf = (read, view, did) =>
  isUnlisted(read.result, did) ? read.result : view.result

// The items as they would be withdrawn, each with all its versions.
async function list(args, project, did, space) {
  const [flag, given] = args
  const fields = flag === '--edited' && args.length === 2 && editedFields(given)
  const after = !fields && given
  check(
    !args.length ||
      fields ||
      (args.length === 2 && flag === '--after' && idPattern.test(after)),
  )
  const read = await look(project, space)
  const { access } = accessOf(read, did)
  const about = access && { access, about: seenBy(read, did).trim() }
  const { withoutAccess } = read.result
  const view = await withOwn(read, project, did, catalogNames)
  const registry = catalog(space, view.select(catalogNames))
  if (fields) {
    const chosen = withoutAccess ? registry.releases : registry.selected
    const releases = [...chosen.values()].flat()
    check(!withoutAccess || releases.length, noMapping)
    checkFields(
      fields,
      releases.map((release) => release.lens),
      'this Space',
    )
  }
  const owns = space.split('/')[1] === did
  const gathered = await gather(project, space, registry, read, fields)
  const { total, whole, ran, kinds, groups, agreed } = gathered
  if (fields)
    return {
      ...{ space, untrusted: true, writer: did, ...about },
      ...incomplete(shownOf(read, view, did)),
      ...editedItems([...groups.values()], fields),
    }
  const items = [...groups.values()]
    .map(({ collection, app, anchor, bytes, rows }) => {
      const known = !app || !!anchor
      const [{ id, title, revision, createdAt }] = versionsOf(rows, { app, known })
      const other = !known && { otherVersions: 'unknown' }
      return {
        ...{ id, collection },
        ...(title && { title }),
        versions: rows.length,
        bytes,
        ...(revision !== undefined && { revision }),
        ...(createdAt && { createdAt }),
        ...other,
      }
    })
    .sort((a, b) => b.bytes - a.bytes || (a.id < b.id ? -1 : 1))
  const start = after ? items.findIndex(({ id }) => id === after) + 1 : 0
  check(
    !after || start,
    'This item is not in the list now. Run droidspace withdraw list from the start.',
  )
  const shown = items.slice(start, start + listed)
  // Readers get nothing by this account anyway, however much it is.
  const over = access ? {} : excess(whole, read, owns)
  const { old } = ran.split()
  const crowded =
    !access && (old.length >= manyReports || (old.length && Object.keys(over).length))
  return {
    ...{ space, untrusted: true, writer: did, ...about },
    showing: `Shows ${shown.length} of ${items.length} items, the largest first. bytes is the size of all versions of an item together, because they go together. id is the current one.`,
    ...over,
    ...(crowded && {
      reports: { records: old.length, bytes: sizeOf(old), about: oldReports },
    }),
    ...incomplete(shownOf(read, view, did)),
    ...(agreed && { agreement: { ...agreed, about: agreedAbout } }),
    total,
    collections: [...kinds.values()].sort((a, b) => b.bytes - a.bytes),
    items: shown,
    ...(start + listed < items.length && { next: shown.at(-1).id }),
    notice:
      'To take one back, sign in with the role withdraw:COLLECTION and run droidspace withdraw ID. It shows a preview first.',
  }
}

// The versions with words that the current one lacks, with the fields where that is so. Null
// if the order of any version is unknown. That one can be the current one, whichever claims to
// be the latest, and a deletion can't be undone.
function editedOut(versions, fields) {
  const states = versionsOf(versions, { app: true, known: true })
  if (states.some(({ status }) => status === 'unordered')) return null
  const now = versions.find((row) => recordId(row.ref) === states[0].id)
  const side = ({ names, places, item }) => ({
    names,
    places: places ?? placed(item, fields),
  })
  const rows = versions
    .filter((row) => row !== now)
    .map((row) => ({ row, ...compare(side(row), side(now), fields) }))
  return {
    now,
    older: rows.filter(({ gone }) => gone.length),
    lacking: rows.filter(({ missing }) => missing.length),
  }
}
// Where nothing could be compared, because not both mappings have the field.
function notCompared(rows) {
  if (!rows.length) return {}
  const fields = [...new Set(rows.flatMap((row) => row.missing))].sort()
  const both = rows.map((row) => row.both).reduce((a, b) => a.filter((f) => b.includes(f)))
  return {
    notCompared: { versions: rows.length, fields, both: [...new Set(both)].sort() },
  }
}
function lackingNotice({ notCompared: lacks }) {
  if (!lacks) return ''
  const { versions: n, fields, both } = lacks
  return (
    `For ${n === 1 ? '1 older version' : `${n} older versions`}, nothing was compared in ${fields.join(', ')}, because that version's mapping or the current one has no such field. Words there may be left. ` +
    `Both mappings have ${both.join(', ')}. If the words are in one of these, name it after --edited. Otherwise only all versions together can go, with droidspace withdraw ID. Then share it again if people still need it. `
  )
}
const unidentified = (ids) =>
  ids.length ? { unidentified: { total: ids.length, ids: ids.slice(0, 20) } } : {}
const editedLimit = 200
// Names each item, and never says which words. The app that shared it asks for this list.
function editedItems(groups, fields) {
  const items = []
  const unordered = []
  const lacking = []
  const partly = []
  const unread = []
  for (const { collection, app, anchor, lenses, rows } of groups) {
    if (!app) continue
    if (!anchor) unread.push(...rows.map((row) => recordId(row.ref)))
    if (!anchor || rows.length < 2) continue
    // Another app can have fields of which this one knows nothing.
    const known = (field) =>
      field === 'title' || lenses.some((lens) => lens.fields.includes(field))
    const found = editedOut(rows, fields.filter(known))
    const about = { collection, sourceAnchor: anchor }
    if (!found) {
      unordered.push({ id: recordId(rows[0].ref), ...about, versions: rows.length })
      continue
    }
    lacking.push(...found.lacking)
    const id = recordId(found.now.ref)
    for (const [list, { length }] of [
      [items, found.older],
      [partly, found.lacking],
    ])
      if (length) list.push({ id, ...about, versions: length })
  }
  const byId = (a, b) => (a.id < b.id ? -1 : 1)
  const lacks = notCompared(lacking)
  if (lacks.notCompared)
    Object.assign(lacks.notCompared, {
      total: partly.length,
      items: partly.sort(byId).slice(0, listed),
    })
  const open = unordered.length || unread.length || partly.length
  return {
    edited: fields,
    total: items.length,
    items: items.sort(byId).slice(0, editedLimit),
    ...(items.length > editedLimit && {
      showing: `Shows ${editedLimit} of ${items.length} items.`,
    }),
    ...(unordered.length && {
      unordered: {
        total: unordered.length,
        items: unordered.sort(byId).slice(0, listed),
      },
    }),
    ...lacks,
    ...unidentified(unread.sort()),
    notice: (
      (items.length
        ? `versions is how many older versions have words in these fields that the current one lacks in the same place. To take only those back, sign in with the role withdraw:COLLECTION and run droidspace withdraw ID --edited ${fields.join(',')}. It shows a preview first. `
        : open
          ? 'Among what could be compared, no older version has words in these fields that the current one lacks. '
          : 'No older version of your items has words in these fields that the current one lacks. ') +
      (unordered.length
        ? 'unordered names items with a version whose place in the order is unknown. Nothing was compared there, and only all versions together can go, with droidspace withdraw ID. '
        : '') +
      lackingNotice(lacks) +
      (unread.length
        ? 'unidentified has records that no mapping can assign to an item, so they may be older versions, too. '
        : '')
    ).trim(),
  }
}

// Somebody who can still write is worth waiting for. This is true for a former writer who
// can't be read, and nobody has to wait for that one. This account's own records were read
// apart, so withOwn() has taken it out of excluded.
function isGone(result, repo) {
  const missing = result.excluded?.some((row) => row.repo === repo && !row.collection)
  if (missing && result.kept?.unread.includes(repo)) return true
  requireWriter(result, repo)
  return false
}
// Deleting the title would break the conversation for whoever wrote in it. Returns the
// former writers of whom nobody knows whether they did.
function requireEmpty({ select, result }, id, did) {
  check(
    !result.alone,
    "This conversation can hold messages by other people, and those can't be read now. Take back something else first, until the Space can be read again.",
  )
  const inside = select(native).filter(
    ({ value }) => value?.thread && recordId(value.thread) === id,
  )
  check(
    !inside.some((row) => row.ref.repo !== did),
    "This conversation has messages by other people, so it can't be withdrawn. You can withdraw your own messages.",
  )
  check(!inside.length, 'Withdraw your own messages and Git links in it first.')
  return (result.excluded ?? [])
    .filter((row) => !row.collection && isGone(result, row.repo))
    .map((row) => row.repo)
}

const idPattern = /^[0-9a-f]{64}$/
export async function withdraw(args, account, session, resolve = undefined) {
  const { identifier: did, space, role } = session
  check(account.did === did, 'Unexpected account.')
  if (args[0] === 'reports')
    return await withdrawReports(args.slice(1), account, session, resolve)
  if (args[0] === 'agreement')
    return await withdrawAgreement(args.slice(1), account, session)
  if (args[0] === 'list') return await list(args.slice(1), account.open(space), did, space)
  const [id, ...options] = args
  const fields =
    options[0] === '--edited' ? editedFields(options.splice(0, 2)[1]) : undefined
  const [flag, approval, ...rest] = options
  // Any other word is a mistyped command, which gets the manual.
  if (!isId(id) && /^(dsc1_|[0-9a-f]{4,}\W*$)/.test(id)) throw notId([id])
  check(
    idPattern.test(id) &&
      !rest.length &&
      (flag === undefined || (flag === '--approve' && idPattern.test(approval))),
  )
  check(
    role !== reportsRole,
    'This sign-in can take back only old reports. Run droidspace withdraw reports.',
  )
  const name = role.startsWith('withdraw:') && role.slice(9)
  check(
    name,
    'Only a withdraw:COLLECTION profile can delete, and only in that collection. Your own record shows its collection in memory ' +
      id,
  )
  const project = account.open(space)
  const base = {
    ...{ space, untrusted: true, id, collection: name },
    ...(fields && { edited: fields }),
  }

  const needed = [name, ...catalogNames, ...(name === threads ? native : [])]
  const app = !native.includes(name)
  const ofThisKind = (row) => row.ref.collection === name

  // What there is to delete, or null if this writer has no such record now.
  async function review(seen) {
    const view = await withOwn(seen, project, did, needed)
    const { members, select, rows } = view
    const { withoutAccess } = view.result
    const registry = catalog(space, select(catalogNames))
    const own = rows ? rows.filter(ofThisKind) : await project.ownRecords(name)
    const target = own.find((row) => recordId(row.ref) === id)
    if (!target) {
      const known = [...registry.heads.values()].map((head) => head.collection)
      const all = select([name, ...native, ...connectors, ...appNames, ...known])
      const other = all.find((row) => recordId(row.ref) === id)?.ref
      check(
        !other || other.repo === did,
        `This record belongs to another writer, ${other?.repo}. Only they can withdraw it. To see their name, run droidspace members.`,
      )
      check(
        !other || ![...appNames, ...connectors].includes(other.collection),
        "Offers, choices, mappings, reports and what a built-in connector shares can't be withdrawn. Only old reports can go, all together, with droidspace withdraw reports.",
      )
      check(
        !other || other.collection === name,
        `This needs a sign-in with the role withdraw:${other?.collection}.`,
      )
      return null
    }
    // The former writers whose messages or mappings may matter here, and can't be read now.
    const gone = name === threads ? requireEmpty(view, id, did) : []
    // Without one of these mappings, a version could pass for another item.
    for (const { value } of select([installationCollection]))
      if (app && value?.collection === name && isGone(view.result, value.publisher))
        gone.push(value.publisher)
    const lost = app && gone.length > 0
    const lenses = app ? mappingsOf(registry, name, view.result) : []
    const hidden = app && withoutAccess && !lenses.length
    const mine = own.map((row) => place(row, lenses))
    const { anchor, item } = mine.find((row) => row.ref.rkey === target.ref.rkey)
    const all = anchor ? mine.filter((row) => row.anchor === anchor) : [target]
    let found
    if (fields) {
      check(app, 'Only a record that an app shared can have older versions.')
      check(!hidden, noMapping)
      check(
        !lost || anchor,
        formerMapping + 'droidspace withdraw ID can take back each record on its own.',
      )
      checkFields(fields, lenses, name)
      check(anchor, alone.trim())
      found = editedOut(all, fields)
      check(
        found,
        `The order of the versions of this item is unknown, so nobody can tell which version is the current one, and none can go alone. To take back all of them, the current one too, run droidspace withdraw ${id}`,
      )
    }
    const versions = found ? found.older.map(({ row }) => row) : all
    // A few of these must not keep a writer from taking back all the rest.
    const strays = (rows) => {
      const ids = rows
        .filter((row) => !row.anchor)
        .map((row) => recordId(row.ref))
        .sort()
      return anchor ? ids : hidden || lost ? ids.filter((other) => other !== id) : []
    }
    // An older title can have such words too.
    const title = app ? (found ? found.now.item : item)?.title : wordsOf(target.value)
    const audience = roster(members)
    const facts = {
      kind: item?.kind ?? name.split('.').at(-1),
      versions: versions.length,
      ...(app && !anchor && { otherVersions: 'unknown' }),
    }
    const unknown = hidden ? mappingUnseen : lost ? formerMapping : alone
    // Oldest first, and the named one last, so that a deletion that is cut short
    // makes no old version look current and can be finished under the same ID.
    const at = (row) =>
      (row.ref.rkey === target.ref.rkey ? '1' : '0') + (row.item?.revision ?? '')
    const order = (a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0)
    return {
      facts,
      unknown,
      // What to say although an anchor shows some versions, or before a title goes.
      unsure: lost && !facts.otherVersions ? formerMapping : '',
      inside: !app && gone.length ? formerInside : '',
      // Only for the preview. Whoever takes words back doesn't want them printed once more.
      words: title && { title: title.slice(0, 140).toWellFormed() },
      audience,
      goes: found
        ? found.older.map(({ row, gone }) => ({
            id: recordId(row.ref),
            revision: row.item.revision,
            wordsGoneFrom: gone,
          }))
        : versionsOf(versions, { app, known: !app || !!anchor }),
      ...(found && {
        lacks: notCompared(found.lacking),
        stays: { id: recordId(found.now.ref), others: all.length - versions.length - 1 },
      }),
      linkers: linkers(seen, registry.active, lenses, versions),
      // All that goes, for comparing. A version that no mapping reads can say anything.
      said: {
        texts: versions.flatMap(({ value, item }) =>
          app
            ? (item?.passages ?? []).map((p) => p.text).concat(item?.title ?? [])
            : [wordsOf(value)],
        ),
        part: app && versions.some((row) => !row.item),
      },
      strays: strays(mine),
      keys: versions.sort(order).map((row) => row.ref.rkey),
      // What a fresh read of the writer's records still has of this item.
      async left() {
        const rows = view.rows
          ? (await withOwn(seen, project, did, [name])).rows
          : await project.ownRecords(name)
        const now = rows.map((row) => place(row, lenses))
        const same = (row) =>
          versions.some((v) => v.ref.rkey === row.ref.rkey) ||
          (!found && anchor && row.anchor === anchor)
        return { remaining: now.filter(same), strays: strays(now) }
      },
      approval: hash([
        ...['withdraw', space, did, name, id],
        ...[withoutAccess ? 'without access' : audience, strays(mine)],
        ...(found ? [fields, recordId(found.now.ref)] : []),
        // Once they can be read again, or no longer can, another review is due.
        ...(gone.length ? [['unread', ...new Set(gone)].sort()] : []),
        versions.map(({ ref: { rkey, cid } }) => [rkey, cid]).sort(),
      ]),
    }
  }

  const { result, members, select } = await look(project, space)
  const { access } = accessOf({ result, members }, did)
  const { withoutAccess } = result
  if (access) base.access = access
  const seen = seenBy({ result, members }, did)
  const found = await review({ members, result, select })
  const elsewhere =
    isTooLarge(result, did) || withoutAccess
      ? ' It may be in another collection. droidspace withdraw list shows what you shared.'
      : ''
  if (!found)
    return {
      ...base,
      status: 'nothing-left',
      notice: `${seen}You have no record with this ID in ${name} now, so nothing is left to withdraw under it. A version that was shared later has an ID of its own.${elsewhere}${signOut(session)}`,
    }
  const { facts, audience, goes, stays, lacks = {}, linkers: linking, strays, keys } = found
  const others = (ids) =>
    ids.length
      ? `Other records of yours in this collection that don't say which item they belong to: ${ids.length}. They may be versions of this one, and they stay. `
      : ''
  if (!keys.length) {
    // Whoever takes this for the end must not leave words behind unknowingly.
    const open = strays.length || lacks.notCompared
    return {
      ...base,
      status: open ? 'not-compared' : 'nothing-left',
      ...lacks,
      ...unidentified(strays),
      notice:
        (
          seen +
          (open
            ? 'Among what could be compared, no older version has words in these fields that the current one lacks. '
            : 'No older version of this item has words in these fields that the current one lacks. ') +
          lackingNotice(lacks) +
          others(strays)
        ).trim() + signOut(session),
    }
  }
  if (!approval) {
    const { counts, items } = linkedRecords(linking, did, found.said)
    const { byOthers, repeating } = counts
    return {
      ...base,
      op: 'withdraw',
      writer: did,
      ...found.words,
      ...facts,
      // The approval for some versions names each of them.
      goes: fields ? goes : goes.slice(0, listed),
      ...(stays && { stays }),
      ...lacks,
      ...unidentified(strays),
      ...(result.alone || withoutAccess
        ? { linked: 'unknown' }
        : { linked: linking.length, linkedRecords: { byOthers, repeating, items } }),
      audience: withoutAccess ? 'unknown' : audience,
      ...(await named(
        resolve,
        members.map((m) => m.did),
      )),
      ...(result.alone ? { incomplete: { about: othersHidden } } : omission(result)),
      preview: true,
      approval: found.approval,
      notice:
        seen +
        (stays ? onlyThese(goes, stays, !access) : goesNotice(goes, app, !access)) +
        (withoutAccess && app && !facts.otherVersions ? ownMapping : '') +
        (withoutAccess && name === threads ? othersInside : '') +
        found.inside +
        (withoutAccess ? unseen : result.alone ? linksHidden : linkedNotice(counts)) +
        lackingNotice(lacks) +
        (facts.otherVersions ? found.unknown : found.unsure) +
        others(strays) +
        (access ? lastingThere : lasting),
    }
  }
  const command = `droidspace withdraw ${id}${fields ? ' --edited ' + fields.join(',') : ''}`
  const again = `Run ${command} again. It deletes what is left, or says that nothing is.`
  const stale = 'The versions or the readers changed. Review the withdrawal again.'
  check(approval === found.approval, stale)
  try {
    const allowed = async (members, result, select) => {
      check((await review({ members, result, select }))?.approval === approval, stale)
      return true
    }
    const refused = !!withoutAccess
    await project.withdraw(name, keys, allowed, undefined, { refused })
  } catch (error) {
    // Removed after the review. Then nothing was sent.
    check(!hasNoAccess(error), stale)
    if (publicationOperation(error) !== 'applyWrites') throw error
    throw retryable(
      new UsageError(
        "The server didn't confirm the deletion, so some or all versions may still be there. " +
          again,
      ),
    )
  }
  const now = await found.left().catch(() => {
    throw retryable(
      new UsageError("The deletion was sent, but it can't be checked now. " + again),
    )
  })
  const { remaining } = now
  if (remaining.length) {
    const kept = remaining.some((row) => keys.includes(row.ref.rkey))
    throw retryable(
      new UsageError(
        kept
          ? 'Some versions are still there. ' + again
          : `The versions that you reviewed are gone, but a newer version was shared meanwhile and is still there. Run droidspace withdraw ${recordId(remaining[0].ref)} to review it.`,
      ),
    )
  }
  return {
    ...base,
    status: 'withdrawn',
    ...facts,
    ...unidentified(now.strays),
    at: new Date().toISOString(),
    notice:
      (stays
        ? 'These older versions are gone. The current one is still there.'
        : facts.otherVersions
          ? 'This record is gone. ' + (found.unknown + others(now.strays)).trim()
          : now.strays.length || found.unsure
            ? 'Every version that Droidspace could identify is gone. ' +
              (found.unsure + others(now.strays)).trim()
            : 'Every version is gone.') + signOut(session),
  }
}
