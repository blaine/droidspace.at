// What this app compares before it approves anything, and what it reads back.
import { isDeepStrictEqual } from 'node:util'
import document from '../lens.json' with { type: 'json' }
import { Changed, check, hash, Held, isHash, ordered } from './check.mjs'
import { confirmed, sending, settle } from './lost.mjs'
import { offer } from './record.mjs'

export { document }
export const collection = document.lenses[0].collection
export const digest = hash({ version: 1, lens: ordered(document.lenses[0]) })
export const changed =
  'The source, Space, writer, readers, installation, preset or mapping changed. Check apps list, disconnect if connected, and review again.'

// Writers whose records the manager could not read, as { repo, reason }. null if
// some are missing and the manager is too old to say whose.
const missing = ({ unreadable, partial }) => unreadable ?? (partial ? null : [])
const cannot = (rows) =>
  (rows
    ? 'The records of ' + rows.map((row) => row.repo).join(', ')
    : 'Some records, and this manager does not say whose,') + ' cannot be read now'
// What helps, as a sentence. Only the app's own account can be unlisted, until it writes
// again, which the app can't do then. An older app can meet a reason that it doesn't know.
const unlisted =
  "The Space's server does not list this app's account as a writer, so its records are missing for everyone. They still exist. Try again later. If that does not help, sign in as writer with the same account and share a new exchange with droidspace share. An existing conversation will do."
const reasons = ['unavailable', 'too-many-requests', 'too-large', 'unlisted']
const later = (rows) => {
  if (rows?.some((row) => row.reason === 'unlisted')) return ' ' + unlisted
  // Waiting does not help if one read of the project cannot take so much.
  if (rows?.length && rows.every((row) => row.reason === 'too-large'))
    return ' Trying again does not help, because they are too large to read with the rest of the project. Whoever shared them can run droidspace withdraw list to see what takes the room, and take back what nobody needs.'
  const other = rows?.find((row) => !reasons.includes(row.reason))
  const update = `If that does not help, update this app. It does not know the reason ${other?.reason}.`
  return ' Try again later.' + (other ? ' ' + update : '')
}
// A link to a message by a silent writer cannot be checked, so writing it could
// lose it. links is undefined if the app could not even find out what they are.
export function hold(unread, links) {
  if (links && !links.length) return
  const by = (row) => links.some(({ target }) => target.repo === row.repo)
  const doubt = unread && links ? unread.filter(by) : unread
  const reason = 'Held back, not written. This item links to a message. '
  check(doubt && !doubt.length, reason + cannot(doubt) + '.' + later(doubt), Held)
}

// The current installation must be exactly this offer, by this writer. The
// result holds everything that a later write must still match.
export async function authorize(call, source, installation, missed = () => {}) {
  const { identifier: writer, space } = await call(['whoami'])
  const { installations, releases, ...listed } = await call(['apps', 'list'])
  const unread = missing(listed)
  missed(unread)
  const head = installations.find((i) => i.collection === collection)
  const release = releases.find(
    (r) => r.publisher === writer && r.key === head?.offer.key && r.cid === head.offer.cid,
  )
  const matches =
    writer &&
    listed.space === space &&
    head?.cid === installation &&
    head.enabled &&
    head.status === 'installed' &&
    head.publisher === writer &&
    release?.digest === digest &&
    Object.entries(offer(source)).every(([k, v]) => isDeepStrictEqual(release[k], v))
  // What a silent writer hides has not changed. What is visible may have.
  const current = head?.enabled && head.publisher === writer
  const hidden = !head || (current && (!release || head.status === 'unavailable'))
  const lost = cannot(unread) + ', which hides the installation or the offer.'
  const mine = unread?.filter((row) => row.repo === writer)
  check(!hidden || (unread && !unread.length), lost + later(mine?.length ? mine : unread))
  check(matches, changed, Changed)
  const { choice: preset, audience, lensCid } = head
  return { space, writer, installation, preset, digest, lensCid, audience }
}

// Ask for a preview and compare it with the consent before it can be approved.
// after: the key of the last record of this item, or nothing for its first one.
// Droidspace then refuses if the writer has withdrawn it.
const naming = (after) => (after ? ['--after', after] : [])
export async function review(call, op, pins, value, id, after) {
  const { space, writer, installation } = pins
  const preview = await call(['apps', op, installation, ...naming(after)], value)
  const report = op === 'report'
  // The manager records a stop with zero counts.
  const counts = value.stopped && { processed: 0, failed: 0, remaining: 0 }
  const $type = 'at.droidspace.app.report'
  const expected = report ? { $type, space, installation, ...counts, ...value } : value
  const matches =
    preview.preview &&
    preview.space === space &&
    preview.writer === writer &&
    hash(preview.audience) === pins.audience &&
    isDeepStrictEqual(preview.value, expected) &&
    isHash(preview.approval) &&
    (report ||
      (preview.installation?.installationCid === installation &&
        preview.installation.digest === digest))
  check(matches, changed, Changed)
  // Readers and this app must agree on which item the record describes.
  const named = report || preview.projection.passages.filter((p) => p.field === 'source')
  check(
    report || (named.length === 1 && named[0].anchor === id),
    'The lens must give one source passage whose anchor is the ID from the source.',
  )
  return preview
}
const approve = (call, op, { installation }, value, approval, after) =>
  call(['apps', op, installation, ...naming(after), '--approve', approval], value)
// The standing consent stands in for a person here. Nothing else may use this.
export async function sendReport(call, pins, value, before = () => {}) {
  const { approval } = await review(call, 'report', pins, value)
  before()
  return approve(call, 'report', pins, value, approval)
}
// One approved record. row is what the app keeps about its item: rkey, the last record that is
// known to have arrived, and sent, those without an answer.
export async function deliver(call, pins, value, preview, row, after, save, now) {
  // Something can have arrived since the run looked.
  if (row.sent) {
    const { arrived, wait, gone } = await settle(call, pins, row, now())
    const same = !arrived && !wait && gone === row.withdrawn
    check(same, 'An earlier version of this item arrived late. Repeat this.', Held)
  }
  const before = structuredClone(row)
  sending(row, preview, after, now())
  save()
  try {
    const receipt = await approve(call, 'capture', pins, value, preview.approval, after)
    const { created, ref } = receipt
    check(typeof created === 'boolean' && ref?.repo === pins.writer, 'Not confirmed.')
    confirmed(row, ref.rkey)
    return receipt
  } catch (e) {
    if (e.unsent) {
      for (const key of Object.keys(row)) delete row[key]
      Object.assign(row, before)
    } else if (e.left) {
      // It arrived, and its message says what to do. Save that together.
      // The log shows later whether somebody took back this version too.
      row.withdrawn = e.message
      row.undecided = true
    }
    throw e
  } finally {
    save()
  }
}

// The last revision of each item that this writer has in the Space. While its
// own server is silent they look absent, and so does its offer. So confirm must
// authorize again before anything relies on the result. That alone isn't enough, because
// a server can refuse one read and answer the next, so each page says what it lacks.
export async function history(call, { space, writer }, confirm) {
  const known = {}
  let page
  do {
    page = await call(['memory', ...(page ? ['--after', page.next] : [])])
    // A long list of writers is cut, but this one would be the first.
    const missed = page.incomplete?.writers.find((row) => row.repo === writer)
    const why = missed && ` (${missed.reason}). Nothing was shared.` + later([missed])
    check(!missed, 'The records of this app could not all be read' + why)
    for (const { id: resource, ref, revision, sourceAnchor: id } of page.items) {
      if (ref.space !== space || ref.repo !== writer || ref.collection !== collection)
        continue
      if (id && !(Date.parse(known[id]?.revision) >= Date.parse(revision)))
        known[id] = { revision, rkey: ref.rkey, resource }
    }
  } while (page.next)
  await confirm()
  return known
}

// A message to link to, pinned to the revision that is visible now.
export async function message(call, id, space) {
  check(isHash(id), 'Use a full project message ID.')
  const { item } = await call(['memory', id]).catch(async (e) => {
    if (!e.refused) hold(missing(await call(['apps', 'list'])))
    throw e
  })
  const visible = item?.messageId === id && item.ref.space === space && item.ref.cid
  check(visible, 'Choose a visible message in this Space.')
  const { repo, collection, rkey, cid } = item.ref
  return { target: { space, repo, collection, rkey, cid }, excerpt: item.title }
}
// The links that an observation in the Space has. A broken one doesn't say what
// it linked to. It is left out only if every writer could be read, also by the read that
// found it broken: a server can refuse that one and answer the list.
export async function linksOf(call, resource, space) {
  const own = document.lenses[0].relations?.find((r) => r.each === 'links')
  const read = async () => {
    const { item, incomplete } = await call(['memory', resource])
    const relations = item.relations.filter((r) => r.kind === own?.kind)
    const broken = relations.some((r) => r.status !== 'linked')
    return { relations, broken, unread: incomplete?.writers ?? [] }
  }
  let { relations, broken, unread } = await read()
  if (broken) {
    // An older manager says only here that somebody is missing.
    hold(missing(await call(['apps', 'list'])))
    // The writer may have been silent only during the first read.
    ;({ relations, broken, unread } = await read())
    if (broken) hold(unread)
  }
  const links = []
  for (const { id, status } of relations)
    if (status === 'linked') links.push({ target: (await message(call, id, space)).target })
  return links
}
