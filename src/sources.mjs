// Common publication and lookup for opt-in source collections.
import { createHash } from 'node:crypto'
import { cidForLex } from '@atproto/lex-cbor'
import { l } from '@atproto/lex-schema'
import { requireAgreement } from './agreement.mjs'
import { requireNoReturn } from './coming-back.mjs'
import { identity, ref } from './model.mjs'
import { collections } from './wire.mjs'
import { recordId } from './collaboration.mjs'
import { open, search } from './signpost.mjs'
import { unproven, UsageError } from './refusal.mjs'
import { refuseKeys } from './secrets.mjs'
import {
  absent,
  incomplete,
  formerWriters,
  lacks,
  withKept,
  inconclusive,
  omission,
  outOfReach,
  taken,
} from './left-out.mjs'

const id = /^[a-f0-9]{64}$/
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const messageTarget = l.object({
  space: l.string({ format: 'space-ref' }),
  repo: l.string({ format: 'did' }),
  collection: l.string({ format: 'nsid' }),
  rkey: l.string({ format: 'record-key' }),
  cid: l.string({ format: 'cid' }),
})
function check(ok, message) {
  if (!ok) throw new UsageError(message)
}
const audience = (members) =>
  members
    .map(({ did, read, write }) => ({ did, read, write }))
    .sort((a, b) => a.did.localeCompare(b.did))
const liveTarget = (state, target) =>
  state.snapshot.space === target.space &&
  state.revisions.get(identity(target)) === target.cid
const envelope = (space) => ({ space, untrusted: true, automaticSharing: false })

// Use one verified snapshot for all selected collections. Apply result limits
// only after the caller matches a record, including matches beyond list's first page.
// `making` names what the caller makes of all this. If that was kept from a read with the very
// same state, `made` is that and nothing is visited, see `snapshotWithCollections`.
export async function visitSources(
  project,
  space,
  connectors,
  visit,
  lenses = [],
  discover,
  making = undefined,
) {
  const adapters = new Map(connectors.map((c) => [c.schema.$type, c]))
  const foreign = []
  const read = await project.snapshotWithCollections(
    [...connectors, ...lenses].map((c) => c.schema),
    discover,
    ...(making === undefined ? [] : [{ making }]),
  )
  const { result, additional, invalid, members, made, keep, present } = read
  check(result.snapshot.space === space, 'Unexpected Space.')
  if (made) return { made, members, present }

  let omitted = invalid + (result.omitted ?? 0)
  const [, messages, links] = collections
  const byTarget = new Map()
  for (const row of result.snapshot.records) {
    if (row.collection !== links) continue
    for (const target of row.value.citations) {
      const k = identity(target)
      if (!byTarget.has(k)) byTarget.set(k, [])
      const ids = byTarget.get(k)
      if (ids.length < 10) ids.push(recordId(ref(space, row)))
    }
  }

  for (const { ref: location, value } of additional) {
    if (!adapters.has(location.collection)) {
      foreign.push({ ref: location, value })
      continue
    }
    // Lexicon objects allow extension fields. Only expose the five reference
    // components in the common view, even if the source embeds other data.
    const { capture } = value
    const { space: targetSpace, repo, collection, rkey, cid } = value.target
    const target = { space: targetSpace, repo, collection, rkey, cid }
    const adapter = adapters.get(location.collection)
    const source =
      location.space === space &&
      adapter?.schema.$type === value.$type &&
      adapter?.projectSource(value)
    if (
      !source ||
      location.rkey !== hash(location.cid) ||
      target.space !== space ||
      target.collection !== messages
    ) {
      omitted++
      continue
    }
    const linkId = recordId(location),
      messageId = recordId(target)

    const linked = liveTarget(result, target)
    visit(adapter, [...source.keys, linkId, messageId], {
      id: linkId,
      ref: location,
      ...source.fields,
      mode: capture ? 'capture' : 'reference',
      messageId,
      target,
      status: linked ? 'linked' : 'unavailable-or-changed',
      gitLinkIds: linked ? (byTarget.get(identity(target)) ?? []) : [],
    })
  }
  return { result, omitted, byTarget, members, foreign, keep, present }
}

// A connector's list has nothing that an app shared, which readers can't see from an empty
// or short one.
function beyond(name, total, selector) {
  const how =
    selector === undefined
      ? 'with: droidspace memory'
      : id.test(selector)
        ? open(selector)
        : search(selector)
  const none = total ? '' : ', and nothing there matches'
  return `This list has only what the built-in ${name} connector shared${none}. An app can have shared the same item in its own form. Look for that ${how}`
}

// A record is an importer's statement. A second writer may describe the same
// source differently. Never coalesce writers or choose a winner by arrival time.
export function connector({
  name,
  schema,
  help,
  read,
  resolve,
  projectSource,
  detailFlag,
  passages,
  origin,
  describe,
}) {
  const adapter = { name, schema, projectSource, passages, origin, describe }
  async function list(project, space, selector) {
    const items = []
    let total = 0
    const { result, omitted } = await visitSources(
      project,
      space,
      [adapter],
      (_adapter, keys, item) => {
        if (selector && !keys.includes(selector)) return
        total++
        if (items.length < 20) items.push(item)
      },
    )
    const lacking = incomplete(result)
    const about = beyond(name, total, selector)
    const note = total ? about : inconclusive({ incomplete: lacks(result) }, about)
    const answer = {
      ...envelope(space),
      ...lacking,
      ...formerWriters(result),
      items,
      total,
      omitted,
      truncated: total > items.length,
      ...((!total || !selector) && { note }),
    }
    return withKept(answer, result)
  }

  async function command(args, account, session, options = {}) {
    const [op, selector, message, ...flags] = args
    if (op === 'inspect') {
      const expanded = !!detailFlag && message === detailFlag
      check(args.length === (expanded ? 3 : 2), help)
      return {
        untrusted: true,
        automaticSharing: false,
        source: await unproven(() => read(selector, true, expanded, options)),
      }
    }
    const { space, identifier: did, role } = session
    check(account.did === did, 'Unexpected account.')
    const project = account.open(space)
    if (op === 'list' && args.length <= 2) return list(project, space, selector)
    if (op === 'resolve' && args.length === 2 && id.test(selector)) {
      const found = await list(project, space, selector)
      const item = found.items.find((x) => x.id === selector)
      if (!item)
        throw outOfReach(new UsageError('Shared source record unavailable.'), found)
      const live = await unproven(() => resolve(item, options))
      return { ...envelope(space), live, linkId: selector }
    }
    check(['reference', 'capture'].includes(op) && id.test(message), help)
    check(role === name, 'Use a dedicated ' + name + ' connector profile.')
    const expanded = !!detailFlag && op === 'capture' && flags[0] === detailFlag
    if (expanded) flags.shift()
    check(
      !flags.length ||
        (flags.length === 2 && flags[0] === '--approve' && id.test(flags[1])),
      help,
    )
    const { result, members, additional } = await project.snapshotWithCollections([schema])
    check(
      result.snapshot.space === space && members.some((m) => m.did === did && m.write),
      'Writer access required.',
    )
    // Before the source is asked for anything.
    requireNoReturn(result)
    await requireAgreement(project, result, space)
    const row = result.snapshot.records.find(
      (r) => r.collection === collections[1] && recordId(ref(space, r)) === message,
    )
    const reason = !row && absent(result, { id: message })
    if (reason) throw reason
    if (!row) throw outOfReach(new UsageError('Shared message unavailable.'), result)
    const target = ref(space, row)
    target.cid = result.revisions.get(identity(target))
    const value = {
      $type: schema.$type,
      ...(await unproven(() => read(selector, op === 'capture', expanded, options))),
      target,
    }
    check(
      schema.matches(value) && Buffer.byteLength(JSON.stringify(value)) <= 65536,
      'Invalid or oversized record. Try reference mode.',
    )
    const cid = (await cidForLex(value)).toString()
    const rkey = hash(cid)
    const review = { space, did, audience: audience(members), value }
    const approval = hash(review)
    const existing = additional.find((x) => x.ref.repo === did && x.ref.rkey === rkey)
    if (!existing) {
      refuseKeys(value)
      project.requireRoom([{ collection: schema.$type, rkey, value }])
    }
    if (!flags.length)
      return {
        ...envelope(space),
        ...omission(result),
        preview: true,
        ...review,
        approval,
        localMessage: row.value.text,
        notice:
          'All Space readers can retain this record, including readers who join later.',
      }
    check(flags[1] === approval, 'Review the changed source, audience or message again.')
    if (existing && existing.ref.cid !== cid) throw taken(existing.ref)
    const location =
      existing?.ref ??
      (await project.createAdditional(
        schema,
        rkey,
        value,
        (current, state) =>
          liveTarget(state, target) && hash(audience(current)) === hash(review.audience),
      ))
    return { ...envelope(space), created: !existing, ref: location, id: recordId(location) }
  }

  return { ...adapter, list, command }
}
