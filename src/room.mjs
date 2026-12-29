// How much fits into one read of a Space, and how much of that its owner may use. The
// members and the policy are in the owner's repository, beside what the owner shared. If
// that is too large to read, nobody can check who may read, and the Space stops for everyone.
import { encode } from '@atproto/lex-cbor'
import { UsageError } from './refusal.mjs'

// All writers together, as JSON.
export const limits = { records: 50000, bytes: 64 * 1024 * 1024 }
// What one answer by another account's server can hold. A repository arrives in one.
export const answerLimit = 32 * 1024 * 1024
// The rest stays free for members, policy, mappings and apps, which can't be refused.
const ownerShare = 3 / 4
// A list of what stays readable after a removal may use some of that rest, but not all.
const listShare = 7 / 8

export const rowPath = ({ collection, rkey }) => collection + '/' + rkey
export const recordBytes = (record) => Buffer.byteLength(JSON.stringify(record))
// An archive begins with its commit. Then it has a byte before each record, the path and
// the record, each after its length.
const commitBytes = 512
const lengthBytes = (n) => (n < 128 ? 1 : 1 + lengthBytes(Math.floor(n / 128)))
export function archivedBytes(path, record) {
  const [key, value] = [Buffer.byteLength(path), encode(record).length]
  return 1 + lengthBytes(key) + key + lengthBytes(value) + value
}

// How much has to go at least, or undefined if this fits. `room` is what other writers leave.
function excess({ records, bytes, archived }, room, share = 1) {
  const over = {
    records: Math.ceil(records - room.records * share),
    bytes: Math.ceil(
      Math.max(bytes - room.bytes * share, archived + commitBytes - answerLimit * share),
    ),
  }
  const found = Object.entries(over).filter(([, n]) => n > 0)
  return found.length ? Object.fromEntries(found) : undefined
}
export const beyondRead = (use, room) => excess(use, room)
export const beyondOwner = (use) => excess(use, limits, ownerShare)

// Whether these rows of the owner go beyond their share of a read.
function beyond(rows, share) {
  const use = { records: rows.length, bytes: 0, archived: 0 }
  for (const row of rows) {
    const bytes = row.bytes ?? recordBytes(row.record)
    use.bytes += bytes
    // JSON is never shorter than the record in an archive, so this is enough for most.
    use.archived += bytes + rowPath(row).length + 12
  }
  if (!excess(use, limits, share)) return false
  use.archived = 0
  for (const row of rows) use.archived += archivedBytes(rowPath(row), row.record)
  return !!excess(use, limits, share)
}
// `held` are the owner's records from a read that was made anyway, each with its size as JSON.
// `added` are those to write.
export function requireOwnerRoom(held, added) {
  const adding = added.map(({ value, ...at }) => ({ ...at, record: value }))
  if (beyond([...held.values(), ...adding], ownerShare)) throw new OwnerFull()
}
/** Whether the owner's records still leave enough free with these rows, which can replace some. */
export function leavesRoom(held, rows) {
  const all = new Map(held)
  for (const row of rows) all.set(rowPath(row), row)
  return !beyond([...all.values()], listShare)
}

// Another try gets the same answer until the owner takes something back.
export class OwnerFull extends UsageError {
  constructor() {
    super(
      'Nothing was shared. This account owns the Space, and it has shared nearly as much as readers can load. The rest is kept free for members and apps, because the whole Space stops if it runs out. Run droidspace withdraw list to see what takes the room and how much has to go, and take back what nobody needs. Another account with write access can still share.',
    )
  }
}
// For everyone else who writes. Others can be read without them, but the owner can't.
export class WriterFull extends UsageError {
  constructor() {
    super(
      "Nothing was shared. Together with the records of the Space's owner, those of this account are more than readers can load, so they would lose everything by this account. Run droidspace withdraw list and take back what nobody needs. If that isn't enough, the owner has to take something back.",
    )
  }
}
// Raised only after the Space's server let this account in.
export class SpaceStopped extends UsageError {
  constructor(owner, own) {
    super(
      `The records of this Space's owner are too large to read, and the list of members is among them. So nobody can read this Space now, and trying again does not help. ` +
        (own
          ? "You own it, and only you can change that. Run droidspace withdraw list to see what takes the room, and take back what nobody needs. Also, members can't be added or removed until the Space can be read again."
          : `Only its owner can change that. Tell ${owner} to run droidspace withdraw list and take something back.`),
    )
  }
}
// Nothing was written, another try gets the same answer, and the message says what helps.
export const noRoom = (error) =>
  [OwnerFull, WriterFull, SpaceStopped].some((kind) => error instanceof kind)
