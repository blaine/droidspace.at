// Standing consent for one source, and bounded runs under it. Everything that a
// run learns is saved before the next step depends on it.
import { isDeepStrictEqual } from 'node:util'
import { Changed, check, hash, Held, InputError } from './check.mjs'
import { authorize, changed, collection, history } from './manager.mjs'
import { deliver, hold, linksOf, review, sendReport } from './manager.mjs'
import { advance, fingerprint, observe, open, published } from './observe.mjs'
import { PortError } from './port.mjs'

export const limit = 20
const unseen = 'Readers will not see that this app has stopped.'

// The items from one source that this app has shared, by ID: rkey is the key of the
// last confirmed record, sent that of a first one without an answer, and withdrawn
// says why the item is left alone. This outlives the connection, so that an item that
// is gone by the next one is still missed, and a withdrawn one doesn't come back.
export function copies(state, { source, space, writer }) {
  state.shared ??= {}
  const key = hash([source.id, space, writer])
  const rows = (state.shared[key] ??= {})
  if (!Array.isArray(rows)) return rows
  // An earlier version kept only the IDs. null: the key has to be looked up.
  const listed = rows.map((id) => [id, { rkey: null }])
  return (state.shared[key] = Object.fromEntries(listed))
}
export const remember = (state, pins, id) => (copies(state, pins)[id] ??= {})

const settle = (item) => {
  delete item.failure
  delete item.held
}
// The writer took this item back. No run shares it until someone shares it by hand.
const unsure =
  "The first record of this item was withdrawn or never arrived. This app can't tell which."
export function block(state, pins, id, reason) {
  const row = remember(state, pins, id)
  row.withdrawn = row.sent ? unsure : reason
  delete row.sent
  const item = state.items?.[id] ?? {}
  settle(item)
  delete item.pending
  if (state.known) delete state.known[id]
  return row.withdrawn
}

export function status({ store }) {
  const state = store.load()
  const { grant, items = {}, known, lastRun, stopped, unavailable, unreadable } = state
  if (!grant) return { connected: false, notice: 'Records already shared stay.' }
  const rows = Object.entries(items).map(([id, item]) => ({ id, ...item }))
  const copied = Object.entries(copies(state, grant))
  const withdrawn = copied.filter(([, row]) => row.withdrawn)
  const visible = ([id, row]) => !row.withdrawn && (!known || Object.hasOwn(known, id))
  return {
    connected: true,
    grant,
    shared: copied.filter(visible).length,
    withdrawn: withdrawn.map(([id, row]) => ({ id, reason: row.withdrawn })),
    failed: rows.filter((r) => r.failure).map((r) => ({ id: r.id, reason: r.failure })),
    held: rows.filter((r) => r.held).map((r) => ({ id: r.id, reason: r.held })),
    unconfirmed: rows.filter((r) => r.pending).map((r) => r.id),
    unavailable,
    unreadable,
    lastRun,
    stopped,
  }
}

export async function connect([selector, installation], approval, context) {
  const { call, source, store, now } = context
  const { grant: current, shared } = store.load()
  check(!current, 'Already connected. Use disconnect first.')
  const opened = await open(source, selector)
  const grant = { source: opened, ...(await authorize(call, opened, installation)) }
  // A report preview names the readers. It is never approved here.
  const empty = { at: now(), processed: 0, failed: 0, remaining: 0 }
  const { audience } = await review(call, 'report', grant, empty)
  const expected = hash(['connect', grant])
  if (!approval)
    return {
      ...{ preview: true, grant, audience, items: (await source.list(opened)).length },
      notice:
        'Approval lets every sync share all current and future items of this source, and later changes, without another review. All readers can keep copies.',
      approval: expected,
    }
  check(approval === expected, 'The review is out of date. ' + changed)
  store.save({ version: 1, grant, items: {}, run: 0, shared })
  return status(context)
}

export async function sync(full, context) {
  const { call, source, store, now } = context
  const state = store.load()
  const { grant, items } = state
  check(grant, 'Use connect first.')
  const save = () => store.save(state)
  const consented = async () => {
    const { source: opened, ...pins } = grant
    // Only an item that links to one of these has to wait for them.
    const missed = (rows) => (state.unreadable = rows)
    const current = await authorize(call, opened, grant.installation, missed)
    check(isDeepStrictEqual(current, pins), changed, Changed)
  }

  async function next(id) {
    const { source: opened, preset } = grant
    const known = state.known[id]
    if (known) known.links ??= await linksOf(call, known.resource, grant.space)
    const record = await observe(source, opened, id, preset, known?.links)
    const digest = fingerprint(record)
    if (known && !known.digest && (await published(call, grant, id, record, known)))
      known.digest = digest
    return known?.digest === digest ? null : advance(record, known, now())
  }
  // Returns a receipt, or nothing if readers already have this content.
  async function share(id, item, stamp) {
    const resent = Boolean(item.pending)
    const pending = item.pending ?? { record: await next(id), stamp }
    // Before the write, because it can arrive even if nobody confirms it.
    const row = remember(state, grant, id)
    if (!pending.record) return void (item.stamp = stamp)
    const { record } = pending
    hold(state.unreadable, record.links)
    // Write ahead. After an interruption exactly this record is sent again.
    const after = row.rkey ?? row.sent
    const preview = review(call, 'capture', grant, record, id, after)
    const sent = preview.then((it) => {
      item.pending = pending
      return deliver(call, grant, record, it, row, after, save)
    })
    const { created, ref } = await sent.catch((e) => {
      if (e.refused) delete item.pending
      // An earlier attempt may have arrived. Look before the next one.
      if (e.refused && resent) state.known = null
      throw e
    })
    const { revision, links } = record
    const { rkey } = ref
    state.known[id] = { revision, links, rkey, digest: fingerprint(record) }
    item.stamp = pending.stamp
    delete item.pending
    return { id, created, ref }
  }

  // The manager did not take the item. A linked writer may be silent since.
  function explained(error, { pending }, id) {
    const known = state.known?.[id]
    const links = pending ? pending.record.links : known ? known.links : []
    try {
      if (!error.refused) hold(state.unreadable, links)
      return error
    } catch (held) {
      return held
    }
  }

  async function pass() {
    state.unreadable = null
    const opened = await open(source, grant.source.selector)
    check(isDeepStrictEqual(opened, grant.source), changed, Changed)
    await consented()
    const result = { receipts: [], unchanged: 0, failed: [], held: [], withdrawn: [] }
    const copied = copies(state, grant)
    const stop = (id, reason) => {
      result.withdrawn.push({ id, reason: block(state, grant, id, reason) })
    }
    // Nothing is sent for an item that failed or is gone, so nobody would say that it
    // was withdrawn. Under one consent, a record that was there and isn't now was.
    const before = state.known ?? {}
    const lost = Object.keys(before).some((id) => items[id]?.failure)
    if (!state.known || lost || state.unavailable?.length)
      state.known = await history(call, grant, consented)
    for (const [id, last] of Object.entries(before))
      if (state.known[id]?.rkey === last.rkey) state.known[id] = last
      else if (!state.known[id] && copied[id])
        stop(id, 'Its last record is no longer in the Space.')
    const listed = new Map((await source.list(opened)).map((row) => [row.id, row.stamp]))
    for (const id of listed.keys()) {
      check(typeof id === 'string' && id && !(id in {}), 'The source gave an unusable ID.')
      items[id] ??= {}
      if (state.known[id]) copied[id] ??= {}
    }
    for (const [id, row] of Object.entries(copied))
      if (state.known[id])
        Object.assign(row, { rkey: state.known[id].rkey, sent: undefined })
      else if (row.rkey === null && !row.withdrawn)
        stop(
          id,
          'An earlier version of this app shared it, and no record of it is here now.',
        )
    const rows = Object.entries(items)
    // The app cannot tell a deleted item from lost access, so it says neither.
    const gone = rows.filter(([id]) => !listed.has(id))
    for (const [, item] of gone) if (!item.pending) settle(item)
    // A copy that readers still have, of an item that the source no longer lists.
    const missed = (id) => !listed.has(id) && Object.hasOwn(state.known, id)
    const free = (id) => !copied[id]?.withdrawn
    state.unavailable = Object.keys(copied).filter((id) => free(id) && missed(id))
    // An item can come back exactly as it was. Then it is not due, and not failed.
    for (const [id, item] of rows)
      if (!item.pending && item.stamp === listed.get(id)) settle(item)
    if (full) for (const [, item] of rows) delete item.stamp
    const due = rows.filter(
      ([id, item]) =>
        free(id) && (item.pending || (listed.has(id) && item.stamp !== listed.get(id))),
    )
    // Least recently tried first, so failing items cannot block the others.
    due.sort(([, a], [, b]) => (a.tried ?? 0) - (b.tried ?? 0))
    state.run++
    let left
    for (const [id, item] of due.slice(0, limit)) {
      item.tried = state.run
      settle(item)
      try {
        const receipt = await share(id, item, listed.get(id))
        if (receipt) result.receipts.push(receipt)
        else result.unchanged++
      } catch (e) {
        if (!(e instanceof InputError) || e instanceof Changed) throw e
        // No failure: the writer decided this.
        if (e.withdrawn) {
          stop(id, e.message)
          if (e.left) left = e.message
          save()
          continue
        }
        // One refused record is that item's problem. A lost manager is not.
        if (e instanceof PortError) await consented()
        const error = e instanceof PortError ? explained(e, item, id) : e
        const held = error instanceof Held
        item[held ? 'held' : 'failure'] = error.message
        result[held ? 'held' : 'failed'].push({ id, reason: error.message })
        save()
        state.known ??= await history(call, grant, consented)
      }
      save()
    }
    const { receipts, unchanged, failed } = result
    const processed = receipts.length + unchanged
    const missing = new Set([...failed.map((f) => f.id), ...state.unavailable])
    // Name each by its latest record, which readers already have. The name of an
    // item that was never shared could tell them what the owner didn't choose.
    const failing = [...missing]
      .map((id) => state.known[id]?.rkey)
      .filter(Boolean)
      .sort()
      .slice(0, 20)
    state.lastRun = {
      at: now(),
      processed,
      failed: missing.size,
      // Those that no run has reached yet, and those that are held.
      remaining: due.filter(([id]) => free(id)).length - processed - failed.length,
      ...(failing.length && { failing }),
    }
    delete state.stopped
    save()
    const { unavailable, unreadable, lastRun } = state
    return {
      ...result,
      unavailable,
      unreadable,
      remaining: lastRun.remaining,
      ...(await report(receipts)),
      ...(left && { warning: left }),
    }
  }
  // The first run of a connection and activity only. Reports accumulate, and
  // only the report of a run takes back an earlier stop.
  async function report(receipts) {
    const { failed, remaining, failing } = state.lastRun
    const outcome = hash([failed, remaining, failing])
    if (state.reported === outcome && !receipts.length) return {}
    delete state.reported
    save()
    try {
      await sendReport(call, grant, state.lastRun)
      state.reported = outcome
      save()
      return {}
    } catch {
      return { warning: 'The run finished, but its report was not confirmed.' }
    }
  }
  try {
    return await pass()
  } catch (e) {
    const reason = e instanceof InputError ? e.message : 'Unexpected failure.'
    state.stopped = { at: now(), reason }
    save()
    throw e
  }
}

// Tell readers while the consent still says whom. A failure is described and
// never thrown, because the consent must end either way.
async function reportStop(grant, { call, now }) {
  let sent
  try {
    const { space, installations } = await call(['apps', 'list'])
    const head = installations.find((i) => i.collection === collection)
    if (space === grant.space && head?.enabled === false)
      return { notice: 'The owner had already disconnected this app.' }
    const value = { at: now(), stopped: true }
    await sendReport(call, grant, value, () => (sent = true))
    return { stopReported: true }
  } catch (e) {
    const unknown = sent && !e.refused
    return { warning: unknown ? unseen.replace('will', 'may') : unseen }
  }
}
export async function disconnect(context) {
  const { store } = context
  let state
  try {
    state = store.load()
  } catch {
    store.remove()
    return { ...status(context), stopReported: false, warning: unseen }
  }
  // If this process dies after the stop, the next run must take it back.
  if (state.grant) store.save({ ...state, reported: undefined })
  const told = state.grant && (await reportStop(state.grant, context))
  // The next connection looks up in the Space what was shared. Only these IDs
  // tell which source it came from.
  store.save({ version: 1, shared: state.shared })
  return { ...status(context), stopReported: false, ...told }
}
