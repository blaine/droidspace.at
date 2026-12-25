// What a view of a Space leaves out, and why. One bad record or silent writer
// must not stop anyone else, so a write asks only about what it needs. Nothing
// here repeats what a record says. Reasons are these fixed words.
import { identity, recordId, ref } from './model.mjs'
import { retryable, UsageError } from './refusal.mjs'

const records = {
  invalid: 'it is malformed',
  revision: 'it names a revision that its target does not have',
  'cross-thread': 'it replies across conversations',
}
const writers = {
  unavailable: 'their server cannot be read now',
  'too-large': 'their records exceed the size limit',
}
const idOf = ({ snapshot }, row) => recordId(ref(snapshot.space, row))

// For display. Whole writers come first, then records one writer at a time, so
// that a flood from one cannot hide the others.
export function leftOut(result, limit = 20) {
  const seen = new Map()
  return (result.excluded ?? [])
    .map((row) => {
      const turn = row.collection ? (seen.get(row.repo) ?? 0) + 1 : 0
      seen.set(row.repo, turn)
      return { row, turn }
    })
    .sort((a, b) => a.turn - b.turn)
    .slice(0, limit)
    .map(({ row }) => {
      const { reason, ...location } = row
      return { ...location, ...(row.collection && { id: idOf(result, row) }), reason }
    })
}
// For a preview. Never part of an approval, or anyone could void a review by
// adding a bad record.
export const omission = (result) =>
  result?.omitted
    ? {
        omitted: result.omitted,
        omittedNotice:
          'Some records or writers are left out of this view. Run droidspace brief with a reader, writer or owner login to list them.',
      }
    : {}

// Why this view lacks a record, if it was left out. The caller may know only
// its ID, or only its writer.
export function absent(result, { id, repo }) {
  const excluded = result?.excluded ?? []
  const row = id && excluded.find((e) => e.collection && idOf(result, e) === id)
  if (row)
    return new UsageError(
      `Record ${id} by ${row.repo} is left out of this Space because ${records[row.reason]}.`,
    )
  const writer = excluded.find((e) => !e.collection && e.repo === repo)
  if (writer)
    return retryable(
      new UsageError(
        `This needs a record by ${repo}, but ${writers[writer.reason]}. Try again later.`,
      ),
    )
}
// A key made from a record's content has something else under it. It may be a record
// that this view leaves out. Never pass it for a repeat.
export const taken = (ref) =>
  new UsageError(
    `Another record of yours, ${recordId(ref)}, already has the key of this one. Nothing was written.`,
  )
export function requireWriter(result, repo) {
  const error = absent(result, { repo })
  if (error) throw error
}

// Every record that a new one refers to must be in the view at the revision
// that the writer reviewed. The new one must then be in the view itself.
export function requireUsable(result, rows) {
  const { space } = result.snapshot
  for (const { value } of rows)
    for (const target of [value.thread, value.replyTo, ...(value.citations ?? [])]) {
      if (!target) continue
      const id = recordId(target)
      const cid = result.revisions.get(identity(target))
      const name = id + ' by ' + target.repo
      if (!cid)
        throw (
          absent(result, { id, repo: target.repo }) ??
          retryable(new UsageError('A referenced project record is missing: ' + name))
        )
      if (target.cid && target.cid !== cid)
        throw new UsageError('A referenced record changed since its review: ' + name)
    }
  for (const row of rows)
    if (!result.revisions.has(identity(ref(space, row)))) {
      const lost = result.excluded.find(
        (e) => identity(ref(space, e)) === identity(ref(space, row)),
      )
      throw new UsageError('The Space would leave out this record: ' + lost.reason)
    }
}
