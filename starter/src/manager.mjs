// What this app compares before it approves anything, and what it reads back.
import { isDeepStrictEqual } from 'node:util'
import document from '../lens.json' with { type: 'json' }
import { Changed, check, hash, Held, isHash, ordered } from './check.mjs'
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
// A link to a message by a silent writer cannot be checked, so writing it could
// lose it. links is undefined if the app could not even find out what they are.
export function hold(unread, links) {
  if (links && !links.length) return
  const by = (row) => links.some(({ target }) => target.repo === row.repo)
  const doubt = unread && links ? unread.filter(by) : unread
  const reason = 'Held back, not written. This item links to a message. '
  check(doubt && !doubt.length, reason + cannot(doubt) + '. Try again later.', Held)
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
  check(!hidden || (unread && !unread.length), lost + ' Try again later.')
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
// One approved record. row is what the app keeps about its item: rkey, the last
// record that is known to have arrived, or sent, a first one that got no answer.
export async function deliver(call, pins, value, { approval, rkey }, row, after, save) {
  // The review has just found that one.
  if (after) arrived(row, after)
  else row.sent = rkey
  save()
  try {
    const receipt = await approve(call, 'capture', pins, value, approval, after)
    const { created, ref } = receipt
    check(typeof created === 'boolean' && ref?.repo === pins.writer, 'Not confirmed.')
    arrived(row, ref.rkey)
    return receipt
  } catch (e) {
    if (e.refused && !after) delete row.sent
    else if (!e.refused && !after) await look(call, pins, value, row)
    throw e
  } finally {
    save()
  }
}
function arrived(row, rkey) {
  row.rkey = rkey
  delete row.sent
  delete row.withdrawn
}
// Look at once. A record that isn't there now never arrived, so the next one is a
// first one too. Later, nobody could tell that from a withdrawal.
async function look(call, { installation }, value, row) {
  const args = ['apps', 'capture', installation, ...naming(row.sent)]
  try {
    await call(args, value)
    arrived(row, row.sent)
  } catch (e) {
    if (e.withdrawn) delete row.sent
  }
}

// The last revision of each item that this writer has in the Space. While its
// own server is silent they look absent, and so does its offer. So confirm must
// authorize again before anything relies on the result.
export async function history(call, { space, writer }, confirm) {
  const known = {}
  let page
  do {
    page = await call(['memory', ...(page ? ['--after', page.next] : [])])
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
// it linked to. It is left out only if every writer could be read.
export async function linksOf(call, resource, space) {
  const own = document.lenses[0].relations?.find((r) => r.each === 'links')
  const read = async () =>
    (await call(['memory', resource])).item.relations.filter((r) => r.kind === own?.kind)
  let relations = await read()
  if (relations.some((r) => r.status !== 'linked')) {
    hold(missing(await call(['apps', 'list'])))
    // The writer may have been silent only during the first read.
    relations = await read()
  }
  const links = []
  for (const { id, status } of relations)
    if (status === 'linked') links.push({ target: (await message(call, id, space)).target })
  return links
}
