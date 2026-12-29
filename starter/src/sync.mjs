// Standing consent for one source, and bounded runs under it. Everything that a
// run learns is saved before the next step depends on it.
import { isDeepStrictEqual } from 'node:util'
import { Changed, check, hash, Held, InputError } from './check.mjs'
import { authorize, changed, collection, history } from './manager.mjs'
import { deliver, hold, linksOf, review, sendReport } from './manager.mjs'
import { lookout, settle, upgrade } from './lost.mjs'
import { advance, fingerprint, observe, open, published } from './observe.mjs'
import { PortError } from './port.mjs'
import { presets } from './record.mjs'

export const limit = 20
const unseen = 'Readers will not see that this app has stopped.'

// The items from one source that this app has shared, by ID: rkey is the key of the
// last confirmed record, sent has those without an answer, and withdrawn says why the
// item is left alone. undecided is set with it if only a person can find out whether it was
// withdrawn. This outlives the connection, so that an item that is gone by the next one is
// still missed, and a withdrawn one doesn't come back.
export function copies(state, { source, space, writer }) {
  state.shared ??= {}
  const key = hash([source.id, space, writer])
  const rows = (state.shared[key] ??= {})
  if (!Array.isArray(rows)) return rows
  // An earlier version kept only the IDs. null: the key has to be looked up.
  const listed = rows.map((id) => [id, { rkey: null }])
  return (state.shared[key] = Object.fromEntries(listed))
}
export function load(store) {
  const state = store.load()
  const { shared = {}, grant, items } = state
  upgrade(Object.values(shared), grant && copies(state, grant), items)
  return state
}
export const remember = (state, pins, id) => (copies(state, pins)[id] ??= {})

const clear = (item) => {
  delete item.failure
  delete item.held
}
// The writer took this item back, or nobody can tell. No run shares it until someone shares
// it by hand.
export function block(state, pins, id, reason, unsure) {
  const row = remember(state, pins, id)
  row.withdrawn = reason
  if (unsure) row.undecided = true
  else delete row.undecided
  clear(state.items?.[id] ?? {})
  if (state.known) delete state.known[id]
}

// The IDs that a reason names, of the versions that are still there.
const left = (reason) => reason?.match(/\b[0-9a-f]{64}\b/g)?.join()
// Those that need a decision by a person.
const undecidedIn = (copied) =>
  copied
    .filter(([, row]) => row.undecided)
    .map(([id, row]) => ({ id, reason: row.withdrawn }))

// Every report of a run says that this app shares by itself, and until when readers
// should hear from it again: after 48 hours, or two intervals if that is longer.
const hour = 60 * 60 * 1000
const promise = (at, { hours, source }) => {
  const until = new Date(Date.parse(at) + hours * hour).toISOString()
  return { until, ...(source && { source }) }
}
// A quiet run says it again once half of that time is over. An hour less, because a
// daily run is never exactly a day after the last one, and the next would be too late.
const renews = ({ at, until }, now) =>
  Date.parse(now) >= (Date.parse(at) + Date.parse(until)) / 2 - hour
// The name from open(), as a report can hold it: one line of up to 200 bytes.
export function named({ name }) {
  if (typeof name !== 'string') return
  const line = name.toWellFormed().replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
  let short = ''
  for (const { segment } of new Intl.Segmenter().segment(line.trim())) {
    if (Buffer.byteLength(short + segment) > 200) break
    short += segment
  }
  return short.trim() || undefined
}

const tooOld =
  'Droidspace refused a report that says that this app shares automatically. Update Droidspace, unless this names another reason: '
const described = ({ hours, source }, allowed) =>
  'Reports will tell all readers that this app shares automatically, and to expect the next report within ' +
  hours +
  ' hours of the last run. ' +
  (source
    ? 'They name the source: "' + source + '".'
    : allowed
      ? 'The source has no name that they could give.'
      : "The owner's choice doesn't let them name the source.")

const silent =
  'Reports of this connection do not say that the app shares automatically. To add that, use disconnect and connect.'
export function status({ store }) {
  const state = store.load()
  const { grant, items = {}, known, lastRun, stopped, unavailable, unreadable } = state
  if (!grant) return { connected: false, notice: 'Records already shared stay.' }
  const rows = Object.entries(items).map(([id, item]) => ({ id, ...item }))
  const copied = Object.entries(copies(state, grant))
  const withdrawn = copied.filter(([, row]) => row.withdrawn && !row.undecided)
  const visible = ([id, row]) => !row.withdrawn && (!known || Object.hasOwn(known, id))
  return {
    connected: true,
    grant,
    shared: copied.filter(visible).length,
    withdrawn: withdrawn.map(([id, row]) => ({ id, reason: row.withdrawn })),
    undecided: undecidedIn(copied),
    failed: rows.filter((r) => r.failure).map((r) => ({ id: r.id, reason: r.failure })),
    held: rows.filter((r) => r.held).map((r) => ({ id: r.id, reason: r.held })),
    unconfirmed: copied.filter(([, row]) => row.sent && !row.withdrawn).map(([id]) => id),
    unavailable,
    unreadable,
    lastRun,
    nextReportBy: state.told?.until,
    stopped,
    ...(!grant.standing && { notice: silent }),
  }
}

export async function connect([selector, installation, , every], approval, context) {
  const { call, source, store, now } = context
  const { grant: current, shared } = store.load()
  check(!current, 'Already connected. Use disconnect first.')
  const usable =
    every === undefined || (/^\d{1,3}$/.test(every) && every >= 1 && every <= 168)
  check(usable, 'Give --every as whole hours, from 1 to 168.')
  const opened = await open(source, selector)
  const grant = { source: opened, ...(await authorize(call, opened, installation)) }
  // authorize() has found that the installed choice is exactly this one.
  const { namesSource } = presets.find((p) => p.id === grant.preset)
  const name = namesSource && named(opened)
  const hours = Math.max(48, 2 * (every ?? 0))
  grant.standing = { hours, ...(name && { source: name }) }
  // The preview of a report names the readers, and finds a Droidspace that is too old
  // for it. It is never approved here.
  const at = now()
  const counts = { processed: 0, failed: 0, remaining: 0 }
  const report = { at, ...counts, standing: promise(at, grant.standing) }
  const { audience } = await review(call, 'report', grant, report).catch((e) => {
    check(!e.refused, tooOld + e.message)
    throw e
  })
  const expected = hash(['connect', grant])
  if (!approval)
    return {
      ...{ preview: true, grant, audience, items: (await source.list(opened)).length },
      notice:
        'Approval lets every sync share all current and future items of this source, and later changes, without another review. All readers can keep copies.',
      reports: described(grant.standing, namesSource),
      approval: expected,
    }
  check(approval === expected, 'The review is out of date. ' + changed)
  store.save({ version: 1, grant, items: {}, run: 0, shared })
  return status(context)
}

export async function sync(full, context) {
  const { call, source, store, now } = context
  const state = load(store)
  const { grant, items } = state
  check(grant, 'Use connect first.')
  const save = () => store.save(state)
  const consented = async () => {
    const { source: opened, standing, ...pins } = grant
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
    const record = await next(id)
    const row = remember(state, grant, id)
    if (!record) return void (item.stamp = stamp)
    hold(state.unreadable, record.links)
    const preview = await review(call, 'capture', grant, record, id, row.rkey)
    // Without an answer, what readers have is no longer what this stamp stands for.
    delete item.stamp
    // One save says that the record arrived and what readers have now. If the app stopped
    // between two, the next run would compare the item with the version before.
    function saveBoth() {
      const { rkey } = preview
      if (!row.sent && row.rkey === rkey) {
        const { revision, links } = record
        state.known[id] = { revision, links, rkey, digest: fingerprint(record) }
        item.stamp = stamp
      }
      save()
    }
    const sent = deliver(call, grant, record, preview, row, row.rkey, saveBoth, now)
    const { created, ref } = await sent
    return { id, created, ref }
  }

  // The manager did not take the item. A linked writer may be silent since.
  function explained(error, id) {
    const known = state.known?.[id]
    try {
      if (!error.refused) hold(state.unreadable, known ? known.links : [])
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
    let warning
    const stop = (id, reason, { left, unsure } = {}) => {
      block(state, grant, id, reason, unsure)
      if (!unsure) result.withdrawn.push({ id, reason })
      if (left || unsure) warning = reason
    }
    // Nothing is sent for an item that failed or is gone, so nobody would say that it
    // was withdrawn. Under one consent, a record that was there and isn't now was.
    const before = state.known ?? {}
    // First, what became of the writes whose answer was lost.
    const waiting = new Map()
    for (const [id, row] of Object.entries(copied)) {
      if (!row.sent) continue
      const open = row.undecided
      const { arrived, wait, gone, ...rest } = await settle(call, grant, row, now())
      // block() took out what readers have of an item whose question is over now.
      if (arrived || (open && !row.undecided)) state.known = null
      if (wait && !row.withdrawn) waiting.set(id, wait)
      // One that came late is news too, and so is a clear answer after an unclear one.
      const settled = row.undecided && !rest.unsure
      const late = rest.left && left(row.withdrawn) !== left(gone)
      if (gone && (!row.withdrawn || settled || late)) stop(id, gone, rest)
      const over = row.sent && Date.parse(now()) - Date.parse(row.sent.at) > lookout
      // An open decision can take longer, and the log shows when nothing is left.
      if (over && !wait && !row.undecided) delete row.sent
    }
    save()
    const lost = Object.keys(before).some((id) => items[id]?.failure)
    if (!state.known || lost || state.unavailable?.length)
      state.known = await history(call, grant, consented)
    for (const [id, last] of Object.entries(before))
      if (state.known[id]?.rkey === last.rkey) state.known[id] = last
      else if (!state.known[id] && copied[id] && !copied[id].withdrawn && !waiting.has(id))
        stop(id, 'Its last record is no longer in the Space.')
    const listed = new Map((await source.list(opened)).map((row) => [row.id, row.stamp]))
    for (const id of listed.keys()) {
      check(typeof id === 'string' && id && !(id in {}), 'The source gave an unusable ID.')
      items[id] ??= {}
      if (state.known[id]) copied[id] ??= {}
    }
    for (const id of waiting.keys()) items[id] ??= {}
    for (const [id, row] of Object.entries(copied))
      if (row.sent) continue
      else if (state.known[id]) row.rkey = state.known[id].rkey
      else if (row.rkey === null && !row.withdrawn)
        stop(
          id,
          'An earlier version of this app shared it, and no record of it is here now.',
        )
    const rows = Object.entries(items)
    // The app cannot tell a deleted item from lost access, so it says neither.
    const gone = rows.filter(([id]) => !listed.has(id))
    for (const [id, item] of gone) if (!waiting.has(id)) clear(item)
    // A copy that readers still have, of an item that the source no longer lists.
    // One that waits is counted as that.
    const missed = (id) =>
      !listed.has(id) && !waiting.has(id) && Object.hasOwn(state.known, id)
    const free = (id) => !copied[id]?.withdrawn
    state.unavailable = Object.keys(copied).filter((id) => free(id) && missed(id))
    // An item can come back exactly as it was. Then it is not due, and not failed.
    for (const [id, item] of rows)
      if (!waiting.has(id) && item.stamp === listed.get(id)) clear(item)
    if (full) for (const [, item] of rows) delete item.stamp
    const due = rows.filter(
      ([id, item]) =>
        free(id) && (waiting.has(id) || (listed.has(id) && item.stamp !== listed.get(id))),
    )
    // Least recently tried first, so failing items cannot block the others.
    due.sort(([, a], [, b]) => (a.tried ?? 0) - (b.tried ?? 0))
    state.run++
    for (const [id, item] of due.slice(0, limit)) {
      item.tried = state.run
      clear(item)
      try {
        check(!waiting.has(id), waiting.get(id), Held)
        const receipt = await share(id, item, listed.get(id))
        if (receipt) result.receipts.push(receipt)
        else result.unchanged++
      } catch (e) {
        if (!(e instanceof InputError) || e instanceof Changed || e.needs) throw e
        // No failure: the writer decided this.
        if (e.withdrawn) {
          stop(id, e.message, { left: e.left, unsure: e.left })
          save()
          continue
        }
        // One refused record is that item's problem. A lost manager is not.
        if (e instanceof PortError) await consented()
        const error = e instanceof PortError ? explained(e, id) : e
        const held = error instanceof Held
        item[held ? 'held' : 'failure'] = error.message
        result[held ? 'held' : 'failed'].push({ id, reason: error.message })
        save()
        state.known ??= await history(call, grant, consented)
      }
      save()
    }
    const { receipts, unchanged, failed } = result
    const undecided = undecidedIn(Object.entries(copied))
    const processed = receipts.length + unchanged
    const missing = new Set([...failed.map((f) => f.id), ...state.unavailable])
    // Name each by its latest record, which readers already have. The name of an
    // item that was never shared could tell them what the owner didn't choose.
    const failing = [...missing]
      .map((id) => state.known[id]?.rkey)
      .filter(Boolean)
      .sort()
      .slice(0, 20)
    const at = now()
    state.lastRun = {
      at,
      processed,
      failed: missing.size,
      // Those that no run has reached yet, those that are held, and those that need a decision.
      remaining:
        due.filter(([id]) => free(id)).length -
        processed -
        failed.length +
        undecided.length,
      ...(failing.length && { failing }),
      ...(grant.standing && { standing: promise(at, grant.standing) }),
    }
    delete state.stopped
    save()
    const { unavailable, unreadable, lastRun } = state
    return {
      ...result,
      undecided,
      unavailable,
      unreadable,
      remaining: lastRun.remaining,
      ...(await report(receipts)),
      ...(warning && { warning }),
    }
  }
  // The first run of a connection, activity, and then only so often that the app
  // doesn't look dead. Reports accumulate, and only the report of a run takes back an
  // earlier stop.
  async function report(receipts) {
    const { at, failed, remaining, failing, standing } = state.lastRun
    const outcome = hash([failed, remaining, failing])
    const due = standing && (!state.told || renews(state.told, at))
    if (state.reported === outcome && !receipts.length && !due) return {}
    delete state.reported
    save()
    try {
      await sendReport(call, grant, state.lastRun)
      state.reported = outcome
      if (standing) state.told = { at, until: standing.until }
      save()
      return {}
    } catch (e) {
      const why = e.refused ? 'refused: ' + e.message : 'not confirmed.'
      return { warning: 'The run finished, but its report was ' + why }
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
    state = load(store)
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
