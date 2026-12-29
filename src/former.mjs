// What a former writer shared before the owner took away their access. Readers show it if
// the owner kept a list of it, the person agreed, and the person's own server still has the
// same records. These formats are public and fixed, because released readers follow them.
// Anything unknown makes a record invalid, since a later version could mean a limit by it, and
// whatever is invalid shows nothing.
import { createHash, randomBytes } from 'node:crypto'
import { isValidDid } from '@atproto/syntax'
import { agreement, formerList, formerNote } from './namespace.mjs'
import { rowPath } from './room.mjs'
import { due, turn } from './turns.mjs'

export { agreement, formerList, formerNote }
export const agreementKey = 'after-removal'
const mostParts = 16
const mostHashes = 30000
const hashBytes = 16

const sha = (text) => createHash('sha256').update(text)
const hex64 = /^[0-9a-f]{64}$/
/** The key of the owner's note about one person. There is one note for each. */
export const keyOf = (person) => sha(person).digest('hex')
/** What a list has of one record. `path` is its collection and its key. */
export const hashOf = (salt, path, cid) =>
  sha(salt + '\n' + path + '\n' + cid)
    .digest()
    .subarray(0, hashBytes)

const has = (value, type, space, names) =>
  value?.$type === type &&
  value.space === space &&
  Object.keys(value).sort().join() === ['$type', 'space', ...names].sort().join()
// The rule that messages have in model.mjs. A library's own check can change.
const isTime = (at) =>
  typeof at === 'string' &&
  /^\d{4}-/.test(at) &&
  Number.isFinite(Date.parse(at)) &&
  new Date(at).toISOString() === at
const isCount = (n) => Number.isSafeInteger(n) && n >= 1

function validNote({ rkey, record: note }, space) {
  const named = ['person', 'shown', 'at']
  if (note?.shown !== false) named.push('salt', 'total', 'parts')
  return (
    has(note, formerNote, space, named) &&
    typeof note.person === 'string' &&
    isValidDid(note.person) &&
    rkey === keyOf(note.person) &&
    isTime(note.at) &&
    (note.shown === false ||
      (note.shown === true &&
        typeof note.salt === 'string' &&
        /^[0-9a-f]{32}$/.test(note.salt) &&
        isCount(note.total) &&
        Array.isArray(note.parts) &&
        note.parts.length >= 1 &&
        note.parts.length <= mostParts &&
        new Set(note.parts).size === note.parts.length &&
        note.parts.every((key) => typeof key === 'string' && hex64.test(key))))
  )
}
/**
 * The owner's notes, by the person that each is about. Only `rows` of the owner's own
 * repository may come in here, because a note by anybody else means nothing.
 */
export function notesOf(space, rows) {
  const notes = new Map()
  for (const row of rows.values())
    if (row.collection === formerNote && validNote(row, space)) {
      const { person, shown, salt, total, parts } = row.record
      notes.set(person, { shown, salt, total, parts, id: String(row.cid) })
    }
  return notes
}

/**
 * What the owner's records say about one person now: whether the note hides everything, and
 * its fields if it is valid and shows something. Undefined without any note. One that this
 * version can't read shows nothing, but another version may read it.
 */
export function noteAbout(space, rows, person) {
  const row = rows.get(rowPath({ collection: formerNote, rkey: keyOf(person) }))
  if (!row) return
  const valid = notesOf(space, new Map([['', row]])).get(person)
  const hides = row.record?.shown === false
  return { cid: String(row.cid), hides, shown: valid?.shown ? valid : undefined }
}

// The hashes of a part, or undefined if anything about it is wrong.
function hashesOf(row, space) {
  const { hashes: text } = row?.record ?? {}
  if (!has(row?.record, formerList, space, ['hashes']) || typeof text !== 'string') return
  if (row.rkey !== sha(text).digest('hex')) return
  const hashes = Buffer.from(text, 'base64url')
  const count = hashes.length / hashBytes
  if (!isCount(count) || count > mostHashes) return
  // Only one text stands for these bytes.
  return hashes.toString('base64url') === text ? hashes : undefined
}
/**
 * The list behind a note, from the same repository of the owner. Undefined if the note shows
 * nothing, or if a part is missing or wrong. The other parts then count for nothing.
 */
export async function listOf(space, { shown, salt, total, parts, id }, rows) {
  if (!shown) return
  const hashes = new Set()
  let count = 0
  for (const rkey of parts) {
    const part = hashesOf(rows.get(rowPath({ collection: formerList, rkey })), space)
    if (!part) return
    for (let at = 0; at < part.length; at += hashBytes) {
      hashes.add(part.latin1Slice(at, at + hashBytes))
      count++
      if (due()) await turn()
    }
  }
  return count === total ? { id, salt, hashes } : undefined
}

const agrees = (value, space) =>
  has(value, agreement, space, ['terms', 'createdAt']) &&
  isCount(value.terms) &&
  isTime(value.createdAt)
/** Whether somebody agreed that what they shared can stay readable, by their whole repository. */
export const agreedIn = (space, rows) =>
  agrees(rows.get(rowPath({ collection: agreement, rkey: agreementKey }))?.record, space)

const now = () => new Date().toISOString()
const noteRow = (space, person, fields) => ({
  ...{ collection: formerNote, rkey: keyOf(person) },
  record: { $type: formerNote, space, person, ...fields },
})
/** What the owner writes so that nothing by this person is shown. */
export const hidingRow = (space, person, at = now()) =>
  noteRow(space, person, { shown: false, at })
/**
 * What the owner writes so that these rows of a person stay readable, the note last. It has
 * every record in their repository, of every kind, and the agreement is one of them. The
 * parts mean nothing until the note is there, and each fits into a write of its own.
 */
export async function listRows(
  space,
  person,
  rows,
  { salt = randomBytes(16).toString('hex'), at = now() } = {},
) {
  const hashes = []
  for (const row of rows.values()) {
    hashes.push(hashOf(salt, rowPath(row), row.cid))
    if (due()) await turn()
  }
  hashes.sort(Buffer.compare)
  const parts = []
  for (let from = 0; from < hashes.length; from += mostHashes) {
    const text = Buffer.concat(hashes.slice(from, from + mostHashes)).toString('base64url')
    parts.push({
      ...{ collection: formerList, rkey: sha(text).digest('hex') },
      record: { $type: formerList, space, hashes: text },
    })
  }
  const listed = { salt, total: hashes.length, parts: parts.map(({ rkey }) => rkey) }
  return [...parts, noteRow(space, person, { shown: true, at, ...listed })]
}
// A repository that hasn't changed has the same table of rows at every read.
const selected = new WeakMap()
/**
 * The records of a former writer that readers may see: those that are on the list, unchanged.
 * Undefined if the person's agreement isn't among them. `rows` is the whole repository, and
 * stays as it is, because the next check against its commit needs all of it.
 */
export async function shownRows(space, list, rows) {
  const known = selected.get(rows)
  if (known?.id === list.id) return known.shown
  const { id, salt, hashes } = list
  const listed = (row) =>
    hashes.has(hashOf(salt, rowPath(row), row.cid).latin1Slice(0, hashBytes))
  const consent = rows.get(rowPath({ collection: agreement, rkey: agreementKey }))
  let shown
  if (consent && listed(consent) && agrees(consent.record, space)) {
    shown = new Map()
    for (const [path, row] of rows) {
      if (listed(row)) shown.set(path, row)
      if (due()) await turn()
    }
  }
  selected.set(rows, { id, shown })
  return shown
}
