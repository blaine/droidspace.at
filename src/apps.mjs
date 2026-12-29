// Experimental, Space-local application management. A release is an offer
// from a specific writer. Only the authority can select an offer. The worker
// independently binds that selection to local credentials and consent.
import { l } from '@atproto/lex-schema'
import { SpaceRef } from '@atproto/syntax'
import { catalog, catalogNames, hash, installationKey } from './catalog.mjs'
import { recordId } from './collaboration.mjs'
import { order } from './memory.mjs'
import { fold, isOld, unnamed } from './recall.mjs'
import {
  appRelease,
  appInstallation,
  appReport,
  applicationCollection,
  namespace,
} from './namespace.mjs'

const spaceRef = l.string({ format: 'space-ref' })
const nsid = l.string({ format: 'nsid' })
const cid = l.string({ format: 'cid' })
const positive = l.integer({ minimum: 1 })
const digest = /^[0-9a-f]{64}$/
const key = /^[a-z][a-z0-9_-]{0,47}$/
const choice = l.object({
  id: l.string(),
  label: l.string(),
  description: l.string(),
  // The passages of the mapping that this choice allows. Without it, only the app
  // itself keeps to what the choice says.
  fields: l.optional(l.array(l.string(), { minLength: 1, maxLength: 32 })),
  // The one of those that readers see in place of a title. Without it, titles show.
  title: l.optional(l.string()),
  // Whether a report may name the project that the app shares from.
  namesSource: l.optional(l.boolean()),
})
export const offerSchema = l.record(
  'any',
  appRelease,
  l.object({
    space: spaceRef,
    app: nsid,
    version: positive,
    name: l.string(),
    summary: l.string(),
    collection: nsid,
    digest: l.string(),
    releaseCid: cid,
    choices: l.array(choice, { minLength: 1, maxLength: 16 }),
  }),
)
const selectionSchema = l.record(
  'any',
  appInstallation,
  l.object({
    space: spaceRef,
    collection: nsid,
    sequence: positive,
    previous: l.string(),
    enabled: l.boolean(),
    publisher: l.string({ format: 'did' }),
    offer: l.object({ key: l.string(), cid }),
    choice: l.string(),
    lensCid: cid,
    audience: l.string(),
  }),
)
export const reportSchema = l.record(
  'any',
  appReport,
  l.object({
    space: spaceRef,
    installation: cid,
    at: l.string({ format: 'datetime' }),
    processed: l.integer(),
    failed: l.integer(),
    remaining: l.integer(),
    stopped: l.optional(l.boolean()),
    // Keys of the app's own last records of items that failed in this run.
    failing: l.optional(
      l.array(l.string({ format: 'record-key' }), { minLength: 1, maxLength: 20 }),
    ),
    // The operator lets the app share by itself. `until` is when to have heard
    // from it again, and `source` is the project that it shares from.
    standing: l.optional(
      l.object({ until: l.string({ format: 'datetime' }), source: l.optional(l.string()) }),
    ),
  }),
)
export const appNames = [...catalogNames, appRelease, appInstallation, appReport]
export const roster = (members) =>
  members.map(({ did, read, write }) => [did, read, write]).sort()
const text = (s, limit) =>
  typeof s === 'string' &&
  s.trim() === s &&
  s.length &&
  s.isWellFormed() &&
  Buffer.byteLength(s) <= limit &&
  !/[\p{Cc}\p{Cf}]/u.test(s)
const size = (value, n) => Object.keys(value).length === n
const passageName = /^[a-z][a-zA-Z0-9_-]{0,47}$/
const validChoice = (c) =>
  size(c, 3 + ['fields', 'title', 'namesSource'].filter((k) => c[k]).length) &&
  key.test(c.id) &&
  text(c.label, 100) &&
  text(c.description, 512) &&
  (c.fields ?? []).every((f) => passageName.test(f)) &&
  new Set(c.fields).size === (c.fields ?? []).length &&
  (!c.title || !!c.fields?.includes(c.title))
export function offerKey(value) {
  if (
    !offerSchema.matches(value) ||
    !size(value, 10) ||
    !applicationCollection(value.collection) ||
    !Number.isSafeInteger(value.version) ||
    !digest.test(value.digest) ||
    !text(value.name, 80) ||
    !text(value.summary, 512) ||
    !value.choices.every(validChoice) ||
    new Set(value.choices.map((c) => c.id)).size !== value.choices.length
  )
    return null
  return hash([
    value.space,
    value.app,
    value.version,
    value.name,
    value.summary,
    value.collection,
    value.digest,
    value.releaseCid,
    value.choices.map((c) => [
      c.id,
      c.label,
      c.description,
      ...(c.fields ? [c.fields] : []),
      ...(c.title ? [{ title: c.title }] : []),
      ...(c.namesSource ? [{ namesSource: true }] : []),
    ]),
  ])
}
// Fields that a choice names and the mapping doesn't have.
export function unknownFields({ choices }, document) {
  const known = new Set(document.lenses[0].passages.map((p) => p.field))
  return [...new Set(choices.flatMap((c) => c.fields ?? []).filter((f) => !known.has(f)))]
}
function validSelection(v) {
  return (
    selectionSchema.matches(v) &&
    size(v, 11) &&
    size(v.offer, 2) &&
    key.test(v.choice) &&
    applicationCollection(v.collection) &&
    Number.isSafeInteger(v.sequence) &&
    digest.test(v.offer.key) &&
    digest.test(v.audience)
  )
}
function samePin(a, b) {
  return (
    a.publisher === b.publisher &&
    a.offer.key === b.offer.key &&
    a.offer.cid === b.offer.cid &&
    a.choice === b.choice &&
    a.lensCid === b.lensCid &&
    a.audience === b.audience
  )
}
const counted = ['processed', 'failed', 'remaining']
const plainReport = [
  '$type',
  'space',
  'installation',
  'at',
  ...counted,
  'stopped',
  'failing',
]
const readableReport = [...plainReport, 'standing']
const readableStanding = ['until', 'source']
const others = (value, known) => Object.keys(value).filter((k) => !known.includes(k))
// Stores can return the parts of a value in any order.
const ordered = (value) =>
  Array.isArray(value)
    ? value.map(ordered)
    : value && [Object.prototype, null].includes(Object.getPrototypeOf(value))
      ? Object.keys(value)
          .sort()
          .map((k) => [k, ordered(value[k])])
      : value
// A stop is no run, so its counts are zero. Readers that predate it skip it.
export const reportKey = (v) =>
  hash([
    v.space,
    v.installation,
    v.at,
    ...counted.map((k) => v[k]),
    ...(v.stopped ? ['stopped'] : []),
    ...(v.failing ? [v.failing] : []),
    // Every later part, whether or not this version knows it.
    ...(others(v, plainReport).length
      ? [
          others(v, plainReport)
            .sort()
            .map((k) => [k, ordered(v[k])]),
        ]
      : []),
  ])
const canonical = (at) =>
  Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at
const day = 24 * 60 * 60 * 1000
function validStanding({ until, source }, at) {
  const wait = Date.parse(until) - Date.parse(at)
  return (
    canonical(until) &&
    wait > 0 &&
    wait <= 14 * day &&
    (source === undefined || !!text(source, 200))
  )
}
// A part that this version doesn't know is no reason to lose the counts. An offer is
// different, because an unknown part of it could be a limit.
export function validReport(v) {
  const { failing = [], stopped, standing } = v
  return (
    reportSchema.matches(v) &&
    stopped !== false &&
    !(stopped && standing) &&
    failing.length <= v.failed &&
    failing.every((k, i) => !i || failing[i - 1] < k) &&
    counted.every(
      (k) => Number.isSafeInteger(v[k]) && v[k] >= 0 && v[k] <= (v.stopped ? 0 : 1000000),
    ) &&
    canonical(v.at) &&
    (!standing || validStanding(standing, v.at))
  )
}
// A report that readers count, under the key that its content gives.
export const isReport = (v, rkey, space) =>
  validReport(v) && v.space === space && rkey === reportKey(v)
// Of the runs of one installation, and of its stops, readers see only the newest.
export const isNewer = (a, b) => a.at > b.at || (a.at === b.at && a.cid > b.cid)
export const partlyKnown = (v) =>
  others(v, readableReport).length + others(v.standing ?? {}, readableStanding).length > 0
// The parts of a report that this version knows, and whether there are others.
function known(v) {
  const report = Object.fromEntries(
    readableReport.filter((k) => v[k] !== undefined).map((k) => [k, v[k]]),
  )
  const { standing } = report
  if (standing) report.standing = { until: standing.until, source: standing.source }
  return { ...report, partly: partlyKnown(v) }
}
// What to make of the app's word that it still shares by itself. After `until` nobody
// knows. If this reader's clock is before the report, one of the clocks is wrong.
function lasting({ at, standing: { until, source } }, choice) {
  const now = Date.now()
  const early = now < Date.parse(at) - 10 * 60 * 1000
  const state = early ? 'unclear' : now < Date.parse(until) ? 'current' : 'overdue'
  if (source === undefined) return { until, state }
  return { until, state, ...(choice?.namesSource ? { source } : { heldBack: ['source'] }) }
}
const partlyShown =
  "The latest report has a part that this version of Droidspace can't show."

// Supplied rows must come from the same verified snapshot as the roster. `kept` are the
// former writers whose records are shown. What they offered still names an app, limits what
// it shared and explains the past, but nothing of it can run or be installed. Somebody who
// got access again is one of them until their first new write.
export function applications(space, members, rows, kept = []) {
  const ref = SpaceRef.parse(space)
  if (ref.spaceType !== namespace) throw Error('Expected a Droidspace project')
  const lenses = catalog(space, rows)
  const audience = hash(roster(members))
  const writers = new Set(members.filter((m) => m.write).map((m) => m.did))
  for (const did of kept) writers.delete(did)
  const readable = new Set([...writers, ...kept])
  const releases = new Map(),
    groups = new Map(),
    heads = new Map(),
    blocked = new Set()
  const last = new Map(),
    reports = new Map(),
    stops = new Map(),
    checkpoints = new Map()
  let invalid = 0
  for (const { ref: r, value: v } of rows) {
    if (r.space !== space || !cid.matches(r.cid)) continue
    if (r.collection === appRelease && readable.has(r.repo)) {
      if (offerKey(v) !== r.rkey || v.space !== space) {
        invalid++
        continue
      }
      const lens = lenses.releases.get(r.repo + '/' + v.digest)
      if (
        lens?.releaseCid !== v.releaseCid ||
        lens.collection !== v.collection ||
        unknownFields(v, lens.document).length
      ) {
        invalid++
        continue
      }
      releases.set(r.repo + '/' + r.rkey, {
        ...v,
        publisher: r.repo,
        key: r.rkey,
        cid: r.cid,
        losses: lens.document.lenses[0].losses,
      })
    } else if (r.collection === appInstallation && r.repo === ref.spaceDid) {
      const prefix = r.rkey.slice(0, 64)
      if (!digest.test(prefix)) {
        invalid++
        continue
      }
      if (r.rkey === prefix) {
        checkpoints.set(prefix, r.cid)
        continue
      }
      if (
        !validSelection(v) ||
        v.space !== space ||
        installationKey(v.collection, v.sequence) !== r.rkey
      ) {
        blocked.add(prefix)
        continue
      }
      if (!groups.has(prefix)) groups.set(prefix, [])
      groups.get(prefix).push({ ...v, cid: r.cid })
    } else if (r.collection === appReport && writers.has(r.repo)) {
      if (!isReport(v, r.rkey, space)) {
        invalid++
        continue
      }
      const id = r.repo + '/' + v.installation
      const kept = v.stopped ? stops : reports
      const last = kept.get(id)
      if (!last || isNewer({ at: v.at, cid: r.cid }, last))
        kept.set(id, { ...known(v), cid: r.cid })
    }
  }
  for (const prefix of checkpoints.keys()) if (!groups.has(prefix)) blocked.add(prefix)
  for (const [prefix, events] of groups) {
    let head
    for (const e of events.sort((a, b) => a.sequence - b.sequence)) {
      if (
        e.previous !== (head?.cid ?? '') ||
        e.sequence !== (head?.sequence ?? 0) + 1 ||
        (head && e.collection !== head.collection) ||
        (!e.enabled && (!head?.enabled || !samePin(e, head)))
      ) {
        blocked.add(prefix)
        break
      }
      head = e
    }
    if (!head || head.cid !== checkpoints.get(prefix)) blocked.add(prefix)
    if (blocked.has(prefix)) continue
    const name = head.collection.toLowerCase()
    const release = releases.get(head.publisher + '/' + head.offer.key)
    const lens = lenses.heads.get(name)
    const available =
      release &&
      writers.has(head.publisher) &&
      release.cid === head.offer.cid &&
      release.collection === head.collection &&
      release.choices.some((c) => c.id === head.choice)
    const mapped =
      lens?.enabled &&
      lens.cid === head.lensCid &&
      lens.publisher === head.publisher &&
      lens.releaseCid === release?.releaseCid &&
      lens.digest === release?.digest &&
      lenses.active.some((l) => l.collection === head.collection)
    const status = !head.enabled
      ? 'disconnected'
      : !available
        ? 'unavailable'
        : !mapped
          ? 'mapping changed'
          : head.audience !== audience
            ? 'audience changed'
            : 'installed'
    // A disconnect is a new event. The last run belongs to the one it ended.
    const run = head.publisher + '/' + (head.enabled ? head.cid : head.previous)
    const ran = reports.get(run)
    // The operator's own stop, which the owner's selection doesn't show. A
    // later run means that the app is back.
    const stop = stops.get(run)
    const stopped = stop && !(ran?.at > stop.at) && { at: stop.at, cid: stop.cid }
    const { partly, standing, ...counts } = ran ?? {}
    // Only an app that can share now, as far as the Space shows, still does.
    const active = standing && status === 'installed' && !stopped
    const chosen = release?.choices.find((c) => c.id === head.choice)
    const report = ran && {
      ...counts,
      ...(active && { standing: lasting(ran, chosen) }),
      ...(!head.enabled && { ended: true }),
    }
    const recent = events
      .slice(-5)
      .reverse()
      .map((event) => {
        const offered = releases.get(event.publisher + '/' + event.offer.key)
        return {
          sequence: event.sequence,
          enabled: event.enabled,
          publisher: event.publisher,
          choice: event.choice,
          cid: event.cid,
          offer: event.offer,
          ...(offered?.cid === event.offer.cid && {
            name: offered.name,
            version: offered.version,
          }),
        }
      })
    // The status alone doesn't say what it means, or that only the owner can act.
    const about =
      status === 'audience changed' &&
      `${accessChanged}. What it shared before stays readable. Automatic sharing stops too, and whoever runs the app has to start it again after that review. Only the owner can review it, with a manager sign-in: droidspace apps install ${head.publisher} ${head.offer.key} ${head.choice}`
    last.set(name, new Map(events.map((event) => [event.publisher, event])))
    const allowed = allowance(releases, head)
    heads.set(name, {
      ...head,
      status,
      ...(about && { about }),
      // What the Space holds the app to. Null if only the app keeps to the choice.
      limit: limitOf(allowed),
      report,
      ...(stopped && { stopped }),
      ...((stopped ? stop : ran)?.partly && { note: partlyShown }),
      recent,
    })
  }
  const view = {
    releases: [...releases.values()].filter((r) => writers.has(r.publisher)),
    installations: [...heads.values()],
    invalid: invalid + blocked.size + lenses.view.invalid,
  }
  return { lenses, releases, heads, last, blocked, view }
}

// What nobody can read without these writers. `unmapped` are the kinds that the project's
// mappings no longer show. `limited` are those of an app that one of them provided. Its
// words stay held back with any mapping, until the owner installs it from somebody else.
// The owner's own rows are enough.
export function dependingOn(space, rows, writers) {
  if (SpaceRef.parse(space).spaceType !== namespace) return {}
  const { lenses, heads } = applications(space, [], rows)
  const theirs = (head) => !!head && writers.includes(head.publisher)
  const limited = [...heads.values()].filter(theirs).map((head) => head.collection)
  const unmapped = [...lenses.heads]
    .filter(([name, head]) => head.enabled && (theirs(head) || theirs(heads.get(name))))
    .map(([, head]) => head.collection)
  return {
    ...(unmapped.length && { unmapped: unmapped.sort() }),
    ...(limited.length && { limited: limited.sort() }),
  }
}

/**
 * How many apps a change of access stops, by the owner's own `rows` alone, so that nobody has
 * to be read for it. The owner can review `again` those whose account can still write after the
 * change, also if it gets that back only now, and not those that are `gone` with theirs. An app
 * whose account can't write before or after isn't counted, and neither is one that the owner
 * approved for just the people after the change.
 * Undefined if a selection can't be followed, because it can be of an app.
 */
export function stopping(space, rows, before, after) {
  if (SpaceRef.parse(space).spaceType !== namespace) return { again: 0, gone: 0 }
  const { heads, blocked } = applications(space, [], rows)
  if (blocked.size) return
  const audience = hash(roster(after))
  const writes = (members, { publisher }) =>
    members.some((m) => m.did === publisher && m.write)
  const stopped = [...heads.values()].filter(
    (head) => head.enabled && head.audience !== audience,
  )
  const again = stopped.filter((head) => writes(after, head)).length
  const gone = stopped.filter((head) => writes(before, head) && !writes(after, head)).length
  return { again, gone }
}

// What a choice allows, or null if it sets no limit. Nobody can tell what a choice
// allowed once its offer is gone, so it then allows nothing.
export function allowance(releases, { publisher, offer, choice }) {
  const release = releases.get(publisher + '/' + offer.key)
  const chosen = release?.cid === offer.cid && release.choices.find((c) => c.id === choice)
  if (!chosen) return { choice, fields: [] }
  const { fields, title } = chosen
  if (!fields) return null
  const mapping = publisher + '/' + release.digest
  return { choice, fields, ...(title && { title }), mapping }
}
// The same for a person. Null if only the app keeps to the choice.
export const limitOf = (allowed) =>
  allowed && { fields: allowed.fields, ...(allowed.title && { title: allowed.title }) }
// Every limit on a record: the owner's current choice for its collection, whoever
// wrote it, and the last choice for its writer if that writer's app was replaced.
// Both hold after a disconnect. `next` is a selection that is still in review.
export function limits({ lenses, releases, heads, last, blocked }, next) {
  const limit = (event) => {
    const allowed = event && allowance(releases, event)
    return allowed && { ...allowed, lens: lenses.releases.get(allowed.mapping)?.lens }
  }
  return ({ repo, collection }) => {
    const name = collection.toLowerCase()
    // A broken history can't say what the owner chose.
    if (blocked.has(hash(name))) return [{ choice: null, fields: [] }]
    const current = next?.collection === collection ? next : heads.get(name)
    const own = last.get(name)?.get(repo)
    const replaced = own?.publisher !== current?.publisher && own
    return [limit(current), limit(replaced)].filter(Boolean)
  }
}

const heldTitle = "The owner's choice holds this title back"
const spot = ({ anchor, text }) => JSON.stringify([anchor, text])
const plain = (text) =>
  fold(text)
    .replace(/\s+/g, ' ')
    .replace(/(?:…|\.{3})\s*$/, '')
    .trim()
function repeats(title, text) {
  const [a, b] = [plain(title), plain(text)]
  return a && b && (a.includes(b) || b.includes(a))
}
// The passages of a record that its limits allow, and those that they hold back.
// Field names mean something only in the mapping behind the choice. Any other
// mapping may call a review a comment, so it has to show the same words in the
// same place, and what it takes for a name or a date has to be one there too.
export function hold(mapped, { digest }, value, limited) {
  const all = [{ anchor: 'title', field: 'title', text: mapped.title }, ...mapped.passages]
  if (!limited.length) return { item: { ...mapped, passages: all }, held: [] }
  const rules = limited.map(({ choice, fields, title: part, lens }) => {
    const same = lens?.digest === digest
    const own = same ? mapped : lens?.project(value)
    const allows = (p) => fields.includes(p.field)
    const passages = own?.passages ?? []
    const spots = new Set(passages.filter(allows).map(spot))
    // The words that this choice shows as the title.
    const title = part ? passages.find((p) => p.field === part)?.text : own?.title
    const names = new Set([own?.actor, own?.revision, ...passages.map((p) => p.authorId)])
    return {
      choice,
      part,
      title,
      excluded: passages.filter((p) => !allows(p)),
      shows: (p) =>
        p.field === 'title' ? p.text === title : same ? allows(p) : spots.has(spot(p)),
      reveals: (words) =>
        words === title || passages.some((p) => allows(p) && p.text === words),
      names: (text) => same || names.has(text),
    }
  })
  const held = []
  const holdBack = (p, { choice }) => held.push({ ...p, choice })
  let shown = all.filter((p) => {
    const rule = rules.find((r) => !r.shows(p))
    if (rule) holdBack(p, rule)
    return !rule
  })
  // A part that the choice shows as the title can say nothing that is held back.
  const said = (rule) =>
    !rule.part && rule.excluded.some((p) => repeats(mapped.title, p.text))
  const rule = shown[0]?.field === 'title' && rules.find(said)
  if (rule) holdBack(shown.shift(), rule)
  const named = (text) => rules.every((r) => r.names(text))
  shown = shown.map(({ authorId, ...p }) => ({
    ...p,
    ...(authorId && named(authorId) && { authorId }),
  }))
  const { actor, revision, ...rest } = mapped
  const dated = named(revision) || /^[\d:.TZ+-]{1,40}$/.test(revision)
  const instead = rules.find((r) => r.part)?.title
  const standIn = instead && rules.every((r) => r.reveals(instead)) ? instead : heldTitle
  const item = {
    ...rest,
    ...(actor && named(actor) && { actor }),
    ...(revision && dated && { revision }),
    ...(held.some((p) => p.field === 'title') && { title: standIn }),
    ...(held.length && {
      heldBack: {
        fields: [...new Set(held.map((p) => p.field))].sort(),
        choice: held.find((p) => p.choice === limited[0].choice)?.choice ?? held[0].choice,
      },
    }),
    passages: shown,
  }
  return { item, held }
}

// What a run named, as this reader may see it. `find` looks up one record of the app
// itself. A key without a readable record is left out, so this is never the whole list.
function naming({ publisher, collection }, { failing, ...report }, find) {
  const found = (failing ?? [])
    .map((rkey) => find({ repo: publisher, collection, rkey }))
    .filter(Boolean)
    .map(({ id, title }) => ({ id, title }))
  return { ...report, ...(found.length && { failing: found }) }
}
// The same for a list of apps, which has read the records but not projected them.
export function namedFailures(state, rowsOf) {
  const limited = limits(state)
  return state.view.installations.map((app) => {
    if (!app.report?.failing) return app
    const lens = state.lenses.active.find((l) => l.collection === app.collection)
    const items = rowsOf(app.collection).flatMap(({ ref, value }) => {
      const mapped = ref.repo === app.publisher && lens?.project(value)
      if (!mapped) return []
      return [{ ...hold(mapped, lens, value, limited(ref)).item, id: recordId(ref), ref }]
    })
    order(items)
    const byId = new Map(items.map((item) => [item.id, item]))
    const find = ({ rkey }) => {
      const item = items.find(({ ref }) => ref.rkey === rkey)
      return item && unnamed(item, (id) => byId.get(id))
    }
    return { ...app, report: naming(app, app.report, find) }
  })
}

// The owner approved the app for the people who had access then.
export const accessChanged =
  'Access to this Space changed after the owner approved this app. It can share nothing new until the owner reviews it again'

// What any reader may see at a glance. A report is the app's own claim about a
// past run, so its absence or age is as telling as its counts.
export function appHealth({ heads, releases }, find) {
  return [...heads.values()]
    .map(({ collection, publisher, offer, status, about, report, stopped, note }) => {
      const release = releases.get(publisher + '/' + offer.key)
      const { name, version } = release?.cid === offer.cid ? release : {}
      const app = { publisher, collection }
      const { at, processed, failed, remaining, ended, failing, standing } = report
        ? naming(app, report, find)
        : {}
      return {
        collection,
        publisher,
        name: name ?? null,
        version: version ?? null,
        status,
        ...(about && { about }),
        report: report
          ? {
              at,
              processed,
              failed,
              remaining,
              ...(failing && { failing }),
              ...(standing && { standing }),
              ...(ended && { ended }),
            }
          : null,
        ...(stopped && { stopped: stopped.at }),
        ...(note && { note }),
      }
    })
    .sort((a, b) => (a.collection < b.collection ? -1 : 1))
}

// Selecting an app makes these records readable at once, before a worker runs.
// An approval covers who wrote them and an order of magnitude. Covering the
// exact total or sample would void every review in a Space that stays busy.
const countLimit = 1000
const bounded = (found) => {
  const truncated = found.length > countLimit
  const total = truncated ? countLimit : found.length
  let atMost = total && 10
  while (atMost < total) atMost *= 10
  const writers = [...new Set(found.map((r) => r.writer))].sort()
  return { total, truncated, covered: { writers, atMost: truncated ? null : atMost } }
}
// Whether a change of limits, under one mapping, can show more to anybody.
function widens(before, after, digest) {
  if (!before.length) return false
  if (!after.length || [...before, ...after].some((r) => r.lens?.digest !== digest))
    return true
  if (before.some((r) => r.title) && !after.some((r) => r.title)) return true
  const all = (rules) => (field) => rules.every((r) => r.fields.includes(field))
  return after[0].fields.some((f) => all(after)(f) && !all(before)(f))
}
// `change` says which mapping is active, and the limits now and after the review.
export function existingRecords(lens, rows, change = undefined) {
  const free = () => []
  const { current, now = free, next = free, publisher } = change ?? {}
  // The review itself shows nothing that is held back until it is approved.
  const both = (ref) => [...next(ref), ...now(ref)]
  const read = (by, { ref, value }, limited) => {
    const mapped = by?.project(value)
    return mapped && hold(mapped, by, value, limited(ref)).item
  }
  const found = []
  const opened = []
  for (const row of rows) {
    const item = read(lens, row, next)
    if (!item) continue
    const { ref } = row
    const title = read(lens, row, both).title.slice(0, 140).toWellFormed()
    const { kind, revision, passages } = item
    const id = recordId(ref)
    found.push({ id, ref, writer: ref.repo, title, kind, revision, passages })
    const before = new Set(read(current, row, now)?.passages.map((p) => p.text))
    if (item.passages.some((p) => !before.has(p.text))) opened.push(found.at(-1))
  }
  const { total, truncated, covered } = bounded(found)
  // A title of an older version can say what somebody took out.
  order(found)
  const wider = (repo) => {
    const at = { repo, collection: lens.collection }
    return widens(now(at), next(at), lens.digest)
  }
  return {
    total,
    truncated,
    sample: found
      .filter((item) => !isOld(item))
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .slice(0, 5)
      .map(({ writer, title, kind }) => ({ writer, title, kind })),
    covered,
    ...(change && {
      opens: bounded(opened),
      // Also for writers that can't be read now.
      alreadyReadable:
        current?.digest === lens.digest && !opened.length && !['', publisher].some(wider),
    }),
  }
}

export function activeApp(state, collection, publisher, installation) {
  const head = state.heads.get(collection.toLowerCase())
  if (
    head?.status !== 'installed' ||
    head.collection !== collection ||
    head.publisher !== publisher ||
    head.cid !== installation
  )
    return null
  return head
}
// Why the selected app refuses this account, if it would serve its publisher.
export function publisherOnly(state, collection, account, installation) {
  const head = state.heads.get(collection.toLowerCase())
  return head?.publisher !== account &&
    activeApp(state, collection, head?.publisher, installation)
    ? 'Only the writer who offered this app can use it. Other writers can use catalog capture with a source:COLLECTION login.'
    : undefined
}
