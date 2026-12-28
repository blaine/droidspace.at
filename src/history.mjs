// The log that an account's own server keeps of what was written and deleted in one Space.
// After a request without an answer, looking for the record isn't enough. If it is missing,
// the request may never have arrived, or somebody may have withdrawn the record since. Only
// the log can tell these two apart.
//
// A server may cut its log. So the log proves that something never happened only if it still
// has the entry of a position from before. This relies on servers losing only the old end. One
// that was restored from a backup has lost the new end.

const letters = '234567abcdefghijklmnopqrstuvwxyz'
// A position is a number of 64 bits: microseconds since 1970, then ten bits for a clock.
const shape = /^[2-7a-j][2-7a-z]{12}$/
export const isPosition = (rev) => typeof rev === 'string' && shape.test(rev)
const numberOf = (rev) =>
  [...rev].reduce((sum, letter) => sum * 32n + BigInt(letters.indexOf(letter)), 0n)
export const timeOf = (rev) => new Date(Number(numberOf(rev) >> 10n) / 1000).toISOString()
export function justBefore(rev) {
  if (!isPosition(rev) || numberOf(rev) === 0n) return
  let text = ''
  for (let n = numberOf(rev) - 1n; text.length < 13; n /= 32n)
    text = letters[Number(n % 32n)] + text
  return text
}

const mostPages = 200
export class UnusableLog extends Error {}
// `page` asks the server once. Servers leave out the entry at `since`, so ask from just
// before the position, or its own entry would never be there. The log is `whole` if it has that
// entry and goes on to where the server says that the repository stands now.
export async function readLog(page, rev = undefined) {
  const since = rev && justBefore(rev)
  const ops = []
  const cursors = new Set()
  let cursor,
    begins = false,
    now,
    last = ''
  do {
    const body = await page({ since, cursor, limit: 1000 })
    for (const op of body.ops) {
      if (!isPosition(op.rev) || op.rev < last) throw new UnusableLog('Unexpected order')
      last = op.rev
      if (rev && op.rev === rev) begins = true
      // What came with the position itself was there before.
      else if (!rev || op.rev > rev) ops.push(op)
    }
    now = body.commit?.rev
    cursor = body.cursor
    if (cursor !== undefined) {
      if (!cursor || cursors.has(cursor) || cursors.size >= mostPages)
        throw new UnusableLog('No end')
      cursors.add(cursor)
    }
  } while (cursor !== undefined)
  return { ops, whole: begins && now === last }
}

// What happened to one key after the position. `there` is missing if the log says nothing of
// it. `created` and `deleted` are the first times, because a key that somebody deleted can
// be created again, and that doesn't undo the deletion.
export function fateOf({ ops, whole }, { collection, rkey }) {
  const fate = { proven: whole }
  for (const op of ops) {
    if (op.collection !== collection || op.rkey !== rkey) continue
    fate.there = !!op.cid
    if (op.cid) {
      fate.cid = op.cid.toString()
      fate.created ??= timeOf(op.rev)
    } else {
      delete fate.cid
      fate.deleted ??= timeOf(op.rev)
    }
  }
  return fate
}

// One word for that. `exists` says whether the record was there just before the log was read.
export function stateOf({ proven, there, created, deleted }, exists) {
  const times = { ...(created && { created }), ...(deleted && { deleted }) }
  if (there === false) return { state: 'deleted', ...times }
  // Of a log that was cut, an earlier deletion can be missing.
  if (!proven && !deleted) return { state: 'unknown', exists: there ?? exists, ...times }
  // Not "never", because it can have been there and gone before the position.
  return { state: there || exists ? 'there' : 'nothing-since', ...times }
}
