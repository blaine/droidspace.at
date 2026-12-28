// The answer to a write was lost. Did the record arrive, and did somebody withdraw it since?
// The same for every app, so copy this file unchanged. A sync calls settle() before anything
// else about an item, and deliver() in manager.mjs calls it again right before a write.
//
// The app never sends a saved record again. For each item it keeps in `sent` the keys of the
// records without an answer, when it sent the last one, and where the log of its account's
// server stood before the first. That log says what became of them. If it can't, a person
// decides. The table behind this is in docs/interfaces.md, "After a capture without an
// answer". Where it compares two times, this file asks a person too.
import { check, hash, InputError } from './check.mjs'
import { collection } from './manager.mjs'

const minute = 60 * 1000
// Nobody expects a request to arrive later than this. If one does, it is noticed for a day.
const patience = 10 * minute
export const lookout = 24 * 60 * minute

// `withdrawn` says why the app leaves the item alone. `undecided` says that this is not clear.
function free(row) {
  delete row.withdrawn
  delete row.undecided
}
// Before a write. `after` is the last record that is known to have arrived.
export function sending(row, { rkey, rev }, after, now) {
  // Whoever shares a withdrawn item again starts afresh.
  const earlier = row.withdrawn ? undefined : row.sent
  const keys = (earlier?.keys ?? []).filter((key) => key !== rkey)
  // Only a position from before the first write shows every withdrawal after it. The command
  // takes 50 keys.
  row.sent = { rev: earlier ? earlier.rev : rev, at: now, keys: [...keys, rkey].slice(-40) }
  free(row)
  delete row.rkey
  if (after) row.rkey = after
}
export function confirmed(row, rkey) {
  row.rkey = rkey
  delete row.sent
  free(row)
}

const isThere = ({ state, exists }) => state === 'there' || exists === true
// One row for each key, or nothing if the log can't be asked.
async function ask(call, keys, rev) {
  if (!rev) return
  try {
    const { keys: rows } = await call(['apps', 'history', ...keys, '--since', rev])
    const whole = keys.every((key, i) => rows?.[i]?.rkey === key && rows[i].state)
    check(whole, 'Droidspace did not say what became of it.')
    return rows
  } catch (e) {
    // An older Droidspace doesn't know this command.
    if (!e.refused) throw e
  }
}

// What became of the records in row.sent? The result has one of these. It has none if no
// record arrived, so that the item can be read again and shared.
// - arrived: the newest version is there, and the row says so now.
// - wait: why nobody can tell yet. Send nothing for this item.
// - gone: somebody withdrew the item, or nobody can tell. This is for the person who runs the
//   app, and names what is still there. Only that person may share the item again. `unsure`
//   if nobody can tell: then a decision is open, so list and count the item as that.
export async function settle(call, { space, writer }, row, now) {
  const { sent, rkey } = row
  // The clock of this computer was set back, so wait again.
  if (now < sent.at) sent.at = now
  const keys = rkey && !sent.keys.includes(rkey) ? [...sent.keys, rkey] : sent.keys
  const lost = 'The answer to the last write of this item was lost'
  let rows
  try {
    rows = await ask(call, keys, sent.rev)
  } catch (e) {
    if (!(e instanceof InputError)) throw e
    return { wait: `${lost}, and nobody can say now what became of it. ${e.message}` }
  }
  const tried = rows?.slice(0, sent.keys.length) ?? []
  const last = rows?.[sent.keys.length]
  const arrived = tried.filter(isThere)
  const deleted = tried.some((it) => it.deleted)
  const newest = tried.at(-1)
  const early = Date.parse(now) - Date.parse(sent.at) < patience
  if (early && !newest?.deleted && !(newest && isThere(newest)))
    return { wait: `${lost}. It can still arrive for ten minutes, so nothing is sent now.` }

  // What was clear stays so, also when the log says less than before.
  const clear = row.withdrawn && !row.undecided
  if (clear && !rows) return { gone: row.withdrawn }
  const lastGone = last && (last.deleted || !isThere(last))
  const doubt = clear || deleted || lastGone
  if (arrived.length && !doubt) {
    confirmed(row, arrived.at(-1).rkey)
    return { arrived: true }
  }
  const proven = rows?.every(({ state }) => state !== 'unknown')
  if (proven && !arrived.length && !doubt) {
    free(row)
    return {}
  }
  const certain = clear || deleted || (proven && !arrived.length)
  // Without the log, any of them can be there.
  const left = rows ? rows.filter(isThere).map((it) => it.rkey) : keys
  const take = left
    .map(
      (key) =>
        'droidspace withdraw ' + hash(JSON.stringify([space, writer, collection, key])),
    )
    .join(', and ')
  const gone =
    (certain
      ? 'Somebody withdrew this item.'
      : `${lost}. This app can't tell whether somebody withdrew the item since.`) +
    (!take
      ? ''
      : rows
        ? ` A version is still there. To take it back, run ${take} with a withdraw:COLLECTION sign-in.`
        : ` If somebody did, a version can still be there. To take it back, run ${take} with a withdraw:COLLECTION sign-in.`) +
    (certain ? '' : ' If nobody did, share the item by hand.')
  return { gone, left: left.length > 0, unsure: !certain }
}

// State from an earlier version of this app. It kept only the key of a first record, or the
// whole record of a later one. Nobody can tell any more what became of those.
export function upgrade(shared, connected, items = {}) {
  const at = new Date(0).toISOString()
  for (const row of shared.flatMap(Object.values))
    if (typeof row.sent === 'string') row.sent = { at, keys: [row.sent] }
  for (const [id, item] of Object.entries(items)) {
    if (item.pending) (connected[id] ??= {}).sent ??= { at, keys: [] }
    delete item.pending
  }
}
