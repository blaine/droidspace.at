// What an owner's list of a former writer's records looks like, for tests. It is made here once
// more on purpose, so that a mistake in src/former.mjs can't hide in both places.
import { createHash } from 'node:crypto'
import { cidForLex } from '@atproto/lex-cbor'
import {
  agreement,
  agreementKey,
  formerList,
  formerNote,
  hashOf,
  keyOf,
} from '../src/former.mjs'
import { rowPath } from '../src/room.mjs'

const at = '2026-12-28T12:00:00.000Z'
const salt = '000102030405060708090a0b0c0d0e0f'
async function rowOf(collection, rkey, record) {
  return { collection, rkey, cid: await cidForLex(record), record }
}
/** The person's own record that says they agree. */
export const consent = (space) =>
  rowOf(agreement, agreementKey, { $type: agreement, space, terms: 1, createdAt: at })
/** The owner's note that nothing by this person is shown. */
export const hiding = (space, person) =>
  rowOf(formerNote, keyOf(person), {
    ...{ $type: formerNote, space, person, shown: false, at },
  })
/** The owner's note and its parts, for these rows of the person's. `change` is for the note. */
export async function listing(space, person, rows, change = {}) {
  const hashes = rows.map((row) => hashOf(salt, rowPath(row), row.cid)).sort(Buffer.compare)
  const parts = []
  for (let from = 0; from < hashes.length; from += 30000) {
    const text = Buffer.concat(hashes.slice(from, from + 30000)).toString('base64url')
    const key = createHash('sha256').update(text).digest('hex')
    parts.push(await rowOf(formerList, key, { $type: formerList, space, hashes: text }))
  }
  const note = {
    ...{ $type: formerNote, space, person, shown: true, at, salt, total: rows.length },
    ...{ parts: parts.map((part) => part.rkey), ...change },
  }
  return [...parts, await rowOf(formerNote, keyOf(person), note)]
}
