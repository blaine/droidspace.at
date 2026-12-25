// A writer takes back what they shared: one of their own records, with its other
// versions. Nothing else deletes, and only a sign-in for that one collection can.
import { appNames, roster } from './apps.mjs'
import { catalog, catalogNames, hash } from './catalog.mjs'
import { UsageError } from './commands.mjs'
import { omission, requireWriter } from './left-out.mjs'
import { cited, sourceItem } from './memory.mjs'
import { builtinLens, cite, recordId, ref } from './model.mjs'
import { named } from './names.mjs'
import {
  collectionsForType,
  installationCollection,
  linearCollection,
  namespace,
  notionCollection,
  slackCollection,
} from './namespace.mjs'
import { retryable, unproven } from './refusal.mjs'
import { publicationOperation } from './transport.mjs'

export const withdrawHelp = `Take back what you shared
  withdraw RESOURCE_ID                  Preview the deletion of your record with all its versions
Use login HTTPS_PDS SPACE withdraw:COLLECTION with a separate --profile NAME. memory ID shows
a record's collection. Review the preview, then repeat with --approve HASH.`

const native = collectionsForType(namespace)
const [threads] = native
const connectors = [linearCollection, notionCollection, slackCollection]
const lasting =
  "It disappears from Droidspace for every reader at their next read. Copies that people or their agents already made may remain, and so may words that others quoted. This can't be undone."
const alone =
  "This record doesn't say which item it belongs to, so nobody can tell whether it has other versions. "

function check(ok, reason = withdrawHelp) {
  if (!ok) throw new UsageError(reason)
}

// Which item a record is a version of, by the newest mapping that reads it. Every
// mapping that the owner ever selected counts, since a disabled one can come back.
function place(row, lenses) {
  for (const lens of lenses) {
    const item = row.value?.$type === row.ref.collection && lens.project(row.value)
    const anchor = item && sourceItem(item)?.anchor
    if (anchor) return { ...row, item, anchor }
  }
  return row
}
// Another client may have written anything here.
const wordsOf = (v) => String(v.title ?? v.text ?? [v.repository, v.oid].join(' '))

// How many shared records point to one of these, by a link or by citing its words.
function linkers({ select, result }, active, lenses, versions) {
  const ids = new Set(versions.map((row) => recordId(row.ref)))
  const citations = new Set(
    versions.flatMap(({ ref: at, value }) =>
      native.includes(at.collection)
        ? [
            cite(at, builtinLens('droidspace'), {
              field: value.kind ?? at.collection.split('.').at(-1),
              anchor: recordId(at),
              text: wordsOf(value),
            }),
          ]
        : lenses.flatMap(
            (lens) => lens.project(value)?.passages.map((p) => cite(at, lens, p)) ?? [],
          ),
    ),
  )
  const { space, records } = result.snapshot
  const all = [
    ...records.map((row) => {
      const { thread, replyTo, citations: cites = [], text } = row.value
      return { ref: ref(space, row), targets: [thread, replyTo, ...cites], text }
    }),
    ...select(connectors).map((row) => ({ ref: row.ref, targets: [row.value?.target] })),
    ...active.flatMap((lens) =>
      select([lens.collection]).map((row) => ({
        ref: row.ref,
        targets: lens.project(row.value)?.relations.map((r) => r.target) ?? [],
      })),
    ),
  ]
  return all.filter(
    ({ ref: at, targets, text = '' }) =>
      !ids.has(recordId(at)) &&
      (targets.some((t) => t && ids.has(recordId(t))) ||
        cited(text).some((c) => citations.has(c))),
  ).length
}

// Deleting the title would break the conversation for whoever wrote in it.
function requireEmpty({ select, result }, id, did) {
  const inside = select(native).filter(
    ({ value }) => value?.thread && recordId(value.thread) === id,
  )
  check(
    !inside.some((row) => row.ref.repo !== did),
    "This conversation has messages by other people, so it can't be withdrawn. You can withdraw your own messages.",
  )
  check(!inside.length, 'Withdraw your own messages and Git links in it first.')
  for (const { repo, collection } of result.excluded ?? [])
    if (!collection) requireWriter(result, repo)
}

export async function withdraw(args, account, session, resolve = undefined) {
  const [id, flag, approval, ...rest] = args
  const hex = /^[0-9a-f]{64}$/
  check(
    hex.test(id) &&
      !rest.length &&
      (flag === undefined || (flag === '--approve' && hex.test(approval))),
  )
  const { identifier: did, space, role } = session
  check(account.did === did, 'Unexpected account.')
  const name = role.startsWith('withdraw:') && role.slice(9)
  check(
    name,
    'Only a withdraw:COLLECTION profile can delete, and only in that collection. Your own record shows its collection in memory ' +
      id,
  )
  const project = account.open(space)
  const base = { space, untrusted: true, id, collection: name }

  // What there is to delete, or null if this writer has no such record now.
  async function review(view) {
    const { members, select } = view
    const registry = catalog(space, select(catalogNames))
    const own = await project.ownRecords(name)
    const target = own.find((row) => recordId(row.ref) === id)
    if (!target) {
      const known = [...registry.heads.values()].map((head) => head.collection)
      const all = select([name, ...native, ...connectors, ...appNames, ...known])
      const other = all.find((row) => recordId(row.ref) === id)?.ref
      check(
        !other || other.repo === did,
        'This record belongs to another writer. Only they can withdraw it.',
      )
      check(
        !other || ![...appNames, ...connectors].includes(other.collection),
        "Offers, choices, mappings, reports and what a built-in connector shares can't be withdrawn.",
      )
      check(
        !other || other.collection === name,
        `This needs a sign-in with the role withdraw:${other?.collection}.`,
      )
      return null
    }
    check(
      members.some((m) => m.did === did && m.write),
      'Writer access required.',
    )
    if (name === threads) requireEmpty(view, id, did)
    const app = !native.includes(name)
    // Without one of these mappings, a version could pass for another item.
    for (const { value } of select([installationCollection]))
      if (app && value?.collection === name) requireWriter(view.result, value.publisher)
    const lenses = app
      ? (registry.selected.get(name.toLowerCase()) ?? []).map((release) => release.lens)
      : []
    const placed = own.map((row) => place(row, lenses))
    const { anchor, item } = placed.find((row) => row.ref.rkey === target.ref.rkey)
    const versions = anchor ? placed.filter((row) => row.anchor === anchor) : [target]
    // A few of these must not keep a writer from taking back all the rest.
    const strays = (rows) => {
      const ids = rows
        .filter((row) => !row.anchor)
        .map((row) => recordId(row.ref))
        .sort()
      return anchor ? ids : []
    }
    const title = app ? item?.title : wordsOf(target.value)
    const audience = roster(members)
    const facts = {
      ...(title && { title: title.slice(0, 140).toWellFormed() }),
      versions: versions.length,
      ...(app && !anchor && { otherVersions: 'unknown' }),
    }
    // Oldest first, and the named one last, so that a deletion that is cut short
    // makes no old version look current and can be finished under the same ID.
    const at = (row) =>
      (row.ref.rkey === target.ref.rkey ? '1' : '0') + (row.item?.revision ?? '')
    const order = (a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0)
    return {
      facts,
      audience,
      linked: linkers(view, registry.active, lenses, versions),
      strays: strays(placed),
      keys: versions.sort(order).map((row) => row.ref.rkey),
      // What a fresh read of the writer's records still has of this item.
      left(rows) {
        const now = rows.map((row) => place(row, lenses))
        const same = (row) =>
          versions.some((v) => v.ref.rkey === row.ref.rkey) ||
          (anchor && row.anchor === anchor)
        return { remaining: now.filter(same), strays: strays(now) }
      },
      approval: hash([
        ...['withdraw', space, did, name, id, audience, strays(placed)],
        versions.map(({ ref: { rkey, cid } }) => [rkey, cid]).sort(),
      ]),
    }
  }

  let select
  const { result, members } = await project.snapshotWithCollections([], (current) => {
    select = current
    return []
  })
  check(result.snapshot.space === space, 'Unexpected Space.')
  const found = await review({ members, result, select })
  if (!found)
    return {
      ...base,
      status: 'nothing-left',
      notice: `You have no record with this ID in ${name} now, so nothing is left to withdraw under it. A version that was shared later has an ID of its own.`,
    }
  const { facts, audience, linked, strays, keys } = found
  const unidentified = (ids) =>
    ids.length ? { unidentified: { total: ids.length, ids: ids.slice(0, 20) } } : {}
  const others = (ids) =>
    ids.length
      ? `Other records of yours in this collection that don't say which item they belong to: ${ids.length}. They may be versions of this one, and they stay. `
      : ''
  if (!approval)
    return {
      ...base,
      op: 'withdraw',
      writer: did,
      ...facts,
      ...unidentified(strays),
      linked,
      audience,
      ...(await named(
        resolve,
        members.map((m) => m.did),
      )),
      ...omission(result),
      preview: true,
      approval: found.approval,
      notice: (facts.otherVersions ? alone : others(strays)) + lasting,
    }
  const again = `Run droidspace withdraw ${id} again. It deletes what is left, or says that nothing is.`
  const stale = 'The versions or the readers changed. Review the withdrawal again.'
  check(approval === found.approval, stale)
  try {
    await project.withdraw(name, keys, async (members, result, select) => {
      check((await review({ members, result, select }))?.approval === approval, stale)
      return true
    })
  } catch (error) {
    if (publicationOperation(error) !== 'applyWrites') throw error
    throw retryable(
      new UsageError(
        "The server didn't confirm the deletion, so some or all versions may still be there. " +
          again,
      ),
    )
  }
  const own = await project.ownRecords(name).catch(() => {
    throw retryable(
      new UsageError("The deletion was sent, but it can't be checked now. " + again),
    )
  })
  const now = found.left(own)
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
    notice: facts.otherVersions
      ? 'This record is gone. ' + alone.trim()
      : now.strays.length
        ? 'Every version that Droidspace could identify is gone. ' +
          others(now.strays).trim()
        : 'Every version is gone.',
  }
}
