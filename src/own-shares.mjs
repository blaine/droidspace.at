// What an account shared in a Space, from its own server, also when it can no longer share
// there or read it. withdraw.mjs takes it back from here, and the agreement counts it.
import { catalog, catalogNames } from './catalog.mjs'
import { wordsOf as placed } from './edited-out.mjs'
import { agreementKey } from './former.mjs'
import { sourceItem } from './memory.mjs'
import { recordId } from './model.mjs'
import {
  agreement,
  applicationCollection,
  appReport,
  collectionsForType,
  linearCollection,
  namespace,
  notionCollection,
  slackCollection,
} from './namespace.mjs'
import { UsageError } from './refusal.mjs'
import { hasNoAccess } from './transport.mjs'
import { reports } from './withdraw-reports.mjs'

export const native = collectionsForType(namespace)
export const connectors = [linearCollection, notionCollection, slackCollection]

// Somebody who lost write access, or any access, takes back from their own server what they
// shared before. Every answer then says what this account can still see, and claims nothing
// of the rest. That there may be no such Space has to be in it: a server doesn't tell those
// two apart, and neither may this.
export const accessOf = ({ members, result }, did) =>
  result.withoutAccess
    ? { access: 'none' }
    : members.some((m) => m.did === did && m.write)
      ? {}
      : { access: 'read' }

// Which item a record is a version of, by the newest mapping that reads it. Every
// mapping that the owner ever selected counts, since a disabled one can come back.
export function place(row, lenses) {
  for (const lens of lenses) {
    const item = row.value?.$type === row.ref.collection && lens.project(row.value)
    const anchor = item && sourceItem(item)?.anchor
    if (anchor) return { ...row, item, anchor, names: lens.fields }
  }
  return row
}
// Another client may have written anything here.
export const wordsOf = (v) => String(v.title ?? v.text ?? [v.repository, v.oid].join(' '))

// A view leaves out an account with too many records, and with them what says which are
// versions of one item. Its own server still has them, so take what is needed from there.
const leftOutAs = (reason) => (result, did) =>
  !!result.excluded?.some(
    (row) => row.repo === did && !row.collection && row.reason === reason,
  )
export const isTooLarge = leftOutAs('too-large')
export const isUnlisted = leftOutAs('unlisted')
// It also leaves out whoever can't write, or can't read at all. Somebody who may write again
// is left out until they share something, which nobody should have to do to take back.
export async function withOwn(view, project, did, needed) {
  const names = [...new Set(needed)]
  const rows = []
  if (accessOf(view, did).access || isUnlisted(view.result, did))
    rows.push(...(await project.ownRows(names)))
  else if (!isTooLarge(view.result, did)) return view
  else for await (const { ref, value } of project.ownPages(names)) rows.push({ ref, value })
  const excluded = (view.result.excluded ?? []).filter((row) => row.repo !== did)
  return {
    ...view,
    rows,
    result: { ...view.result, excluded },
    select: (names) => [
      ...view.select(names),
      ...rows.filter((row) => names.includes(row.ref.collection)),
    ],
  }
}

// What this account can see of the Space now. Only a clear answer that it has no access leads
// to the view without the others. Whatever else goes wrong is an error, as always.
export async function look(project, space) {
  let select
  const collect = (current) => {
    select = current
    return []
  }
  try {
    const read = await project.snapshotWithCollections([], collect, { alone: true })
    if (read.result.snapshot.space !== space) throw new UsageError('Unexpected Space.')
    return { ...read, select }
  } catch (error) {
    if (!hasNoAccess(error)) throw error
    return await project.withoutAccess()
  }
}
// The mappings by which this account's records of a collection are read, the newest first.
// Without access, only its own can be read. An app's records have the same publisher.
export function mappingsOf(registry, collection, { withoutAccess }) {
  const name = collection.toLowerCase()
  const found = withoutAccess
    ? [...registry.releases.values()]
        .filter((release) => release.collection.toLowerCase() === name)
        .sort((a, b) => b.version - a.version || (a.digest < b.digest ? -1 : 1))
    : (registry.selected.get(name) ?? [])
  return found.map((release) => release.lens)
}

// Everything that this account shared, by item. Only what tells which one it is stays in
// memory. `whole` has all that readers have to load, and `total` what was shared.
export async function gather(project, space, registry, read, fields = undefined) {
  const total = { records: 0, bytes: 0 }
  const whole = { ...total, archived: 0 }
  const ran = reports(space)
  const kinds = new Map()
  const groups = new Map()
  let agreed
  for await (const { ref: at, value, bytes, archived } of project.ownPages()) {
    whole.archived += archived
    whole.records++
    whole.bytes += bytes
    const { collection } = at
    // Nothing that was shared.
    if (collection === agreement) {
      if (at.rkey === agreementKey) agreed = { at: value.createdAt }
      continue
    }
    if (collection === appReport) ran.add({ ref: at, value, bytes })
    const app = applicationCollection(collection)
    const withdrawable = app || native.includes(collection)
    if (!kinds.has(collection))
      kinds.set(collection, { collection, records: 0, bytes: 0, withdrawable })
    for (const sum of [total, kinds.get(collection)]) {
      sum.records++
      sum.bytes += bytes
    }
    if (!withdrawable) continue
    const lenses = app ? mappingsOf(registry, collection, read.result) : []
    const { anchor, item, names } = place({ ref: at, value }, lenses)
    const key = anchor ? JSON.stringify([collection, anchor]) : recordId(at)
    if (!groups.has(key))
      groups.set(key, { ...{ collection, app, anchor, lenses }, bytes: 0, rows: [] })
    const group = groups.get(key)
    group.bytes += bytes
    group.rows.push(
      app
        ? {
            ref: at,
            value: {},
            item: item && {
              title: item.title,
              revision: item.revision,
              passages: [sourceItem(item)],
            },
            ...(fields && item && { names, places: placed(item, fields) }),
          }
        : {
            ref: at,
            value: { title: wordsOf(value).slice(0, 140), createdAt: value.createdAt },
          },
    )
  }
  return { total, whole, ran, kinds, groups, agreed }
}
/**
 * How many items this account shared here, counted as `withdraw list` does, and what the same
 * read says of those that its next change brings back.
 */
export async function countShared(project, did, space) {
  const read = await look(project, space)
  const { select } = await withOwn(read, project, did, catalogNames)
  const registry = catalog(space, select(catalogNames))
  const { kinds, groups } = await gather(project, space, registry, read)
  // What a built-in connector shared is no item there, because it can't be taken back.
  const captured = connectors.map((name) => kinds.get(name)?.records ?? 0)
  const items = captured.reduce((sum, records) => sum + records, groups.size)
  return { items, returning: read.result.returning }
}
