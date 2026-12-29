// A reader for one authorized projection. Keep its navigation and citations in
// this DOM subtree so the host can dispose of everything on access loss.
import {
  besideLimit,
  cutCitation,
  firstOfEach,
  fold,
  isOld,
  laterMessages,
  namesWriter,
  searchFor,
  titleOnly,
  unnamed,
  wordHits,
  wordIndex,
  wordRows,
} from '../../src/recall.mjs'
const node = (tag, cls, ...children) => {
  const el = document.createElement(tag)
  if (cls) el.className = 'mx-' + cls
  el.append(...children.filter((child) => child != null))
  return el
}
const button = (label, onclick, cls) =>
  Object.assign(node('button', cls, label), { type: 'button', onclick })
const count = (n, label) => n + ' ' + label + (n === 1 ? '' : 's')
function focus(el, block = 'nearest') {
  el.focus({ preventScroll: true })
  el.scrollIntoView?.({ block })
}
function input(tag, label) {
  const el = node(tag)
  if (label) el.setAttribute('aria-label', label)
  el.autocomplete = 'off'
  el.spellcheck = false
  el.autocapitalize = 'none'
  return el
}
// What people call these kinds. One of another app keeps the name that the app gave it.
const kindNames = new Map([
  ['thread', 'conversation'],
  ['exchange', 'message'],
  ['observation', 'note'],
  ['gitLink', 'Git commit'],
  ['githubConversation', 'GitHub issue or pull request'],
  ['linearIssue', 'Linear issue'],
])
const kindName = (kind) => kindNames.get(kind) ?? kind
function filter(label, name = (value) => value) {
  const el = node('select')
  el.setAttribute('aria-label', label)
  const values = new Set()
  // Adds to the choices and keeps what is chosen.
  function offer(more) {
    const { value } = el
    for (const one of more) values.add(one)
    const choices = [...values].map((key) => [name(key), key]).sort()
    el.replaceChildren(
      ...[[label, ''], ...choices].map(([text, key]) =>
        Object.assign(node('option', '', text), { value: key }),
      ),
    )
    el.value = value
  }
  offer([])
  return { el, offer }
}

function preview(text, terms) {
  const folded = fold(text)
  const index = terms.map((t) => folded.indexOf(t)).find((i) => i >= 0) ?? 0
  const start = Math.max(0, index - 36)
  const short = text.slice(start, start + 126)
  return (start ? '…' : '') + short + (start + short.length < text.length ? '…' : '')
}

function copyControl(passage) {
  const status = node('span', 'feedback')
  status.setAttribute('role', 'status')
  const action = button(
    'Copy citation',
    async () => {
      try {
        await navigator.clipboard.writeText(passage.citation)
        status.replaceChildren('Copied')
      } catch {
        const fallback = input('textarea', 'Citation for manual copying')
        fallback.readOnly = true
        fallback.value = passage.citation
        status.replaceChildren('Select and copy this citation.', fallback)
        fallback.select()
      }
    },
    'copy',
  )
  action.setAttribute(
    'aria-label',
    'Copy citation for ' + passage.field + ' · ' + passage.anchor,
  )
  return node('div', 'copy-area', action, status)
}

const reasons = {
  tie: 'They report the same revision.',
  missing: 'This one reports no revision.',
  malformed: 'This one reports a revision that is not a UTC time.',
}
function observed({ status, total, unordered, reason } = {}) {
  if (status === 'superseded')
    return 'Superseded. The same writer shared a newer observation of this item.'
  if (status === 'latest')
    return (
      'Latest of ' +
      total +
      ' observations.' +
      (unordered ? ' ' + unordered + ' could not be ordered.' : '')
    )
  if (status === 'unordered')
    return 'The order of ' + total + ' observations is unknown. ' + (reasons[reason] ?? '')
}

const lensLabels = new Map([
  ['enabled', 'Enabled by the Space owner'],
  ['local', 'Local mapping'],
  ['unavailable', 'Unavailable pin'],
  ['disabled', 'Disabled pin'],
  ['overridden', 'Pin overridden by a local mapping'],
])

function limitations(losses) {
  if (!Array.isArray(losses)) return null
  const text = losses.filter((loss) => typeof loss === 'string')
  return text.length ? node('ul', '', ...text.map((loss) => node('li', '', loss))) : null
}

function lensCatalog(catalog) {
  if (!catalog) return null
  let invalid = Number.isSafeInteger(catalog.invalid) ? Math.max(0, catalog.invalid) : 0
  let unavailable = 0
  const rows = []
  for (const entry of Array.isArray(catalog.entries) ? catalog.entries : []) {
    const { collection, version, digest, publisher, status, losses } = entry ?? {}
    const label = lensLabels.get(status)
    if (
      !label ||
      typeof collection !== 'string' ||
      typeof digest !== 'string' ||
      !Number.isSafeInteger(version) ||
      version < 1 ||
      (status !== 'local' && typeof publisher !== 'string')
    ) {
      invalid++
      continue
    }
    if (status === 'unavailable') unavailable++
    const row = node(
      'li',
      'lens',
      node('strong', '', label),
      ' · ',
      node('bdi', '', collection),
      node('div', '', 'Version ', version, ' · Digest ', node('bdi', '', digest)),
    )
    if (status !== 'local')
      row.append(node('div', '', 'Mapping publisher ', node('bdi', '', publisher)))
    const limits = limitations(losses)
    if (limits) row.append(limits)
    rows.push(row)
  }
  if (!rows.length && !invalid) return null
  const summary = node('summary', '', 'Lenses')
  if (unavailable) summary.append(' · ', count(unavailable, 'unavailable pin'))
  if (invalid) summary.append(' · ', count(invalid, 'catalog error'))
  const details = node('details', 'catalog', summary)
  if (invalid) details.append(node('div', '', 'Invalid releases and pins are ignored.'))
  if (rows.length) {
    const list = node('ul', '', ...rows)
    list.setAttribute('role', 'list')
    details.append(
      node(
        'div',
        '',
        'A lens maps record fields into project memory. Its publisher may differ from the record author.',
      ),
      list,
    )
  }
  return details
}

// An app can share records and send no report, for example one item at a time.
function lastRun(report, records) {
  if (!report)
    return records
      ? 'Shared ' + count(records, 'record') + ' here and sent no report of a run.'
      : 'No run reported for this installation.'
  const { at, processed, failed, remaining, ended } = report
  // The counts are of one run, not of everything that the app shares.
  return (
    (ended ? 'Last run of the ended installation ' : 'Last run ') +
    new Date(at).toLocaleString() +
    ' · ' +
    processed +
    ' checked and up to date · ' +
    failed +
    ' failed · ' +
    remaining +
    ' waiting'
  )
}
// What the run could not refresh, as far as the app names it. sources.js has the
// same for the owner.
function notRefreshed(report, openRecord) {
  if (!report?.failed) return null
  const { failed, failing = [] } = report
  const rest = failed - failing.length
  const unnamed = failing.length
    ? 'and ' + rest + ' more that the app didn’t name or that can’t be read here.'
    : 'The app didn’t say which, or ' +
      (rest === 1 ? 'its record' : 'their records') +
      ' can’t be read here.'
  return node(
    'div',
    'failing',
    failing.length ? node('strong', '', 'Not refreshed') : null,
    ...failing.map(({ id, title }) =>
      node('div', 'links', node('span', '', title), openRecord(id, title)),
    ),
    rest > 0 ? node('div', '', unnamed) : null,
  )
}
const isTime = (text) => /^\d{4}-\d\d-\d\dT/.test(text) && Number.isFinite(Date.parse(text))
const dayOf = (time) => new Date(time).toLocaleDateString(undefined, { dateStyle: 'long' })
const minuteOf = (time) =>
  dayOf(time) + ', ' + new Date(time).toLocaleTimeString(undefined, { timeStyle: 'short' })
// How long before or after a message something was, by the dates that stand there.
function ageTo(at, what, time) {
  const [from, to] = [at, time].map((t) => new Date(t))
  const minutes = Math.floor(Math.abs(to - from) / 60000)
  const midnight = (t) => new Date(t.getFullYear(), t.getMonth(), t.getDate())
  // A day can have 23 or 25 hours.
  const days = Math.round(Math.abs(midnight(to) - midnight(from)) / 86400000)
  if (+from === +to) return 'at the same time as this ' + what
  const [n, unit] =
    minutes < 60
      ? [minutes, 'minute']
      : minutes < 1440
        ? [Math.floor(minutes / 60), 'hour']
        : days < 60
          ? [days, 'day']
          : days < 730
            ? [Math.floor(days / 30.44), 'month']
            : [Math.floor(days / 365.25), 'year']
  const long = n ? count(n, unit) : 'less than a minute'
  return long + (from < to ? ' before this ' : ' after this ') + what
}
const stoppedAt = (at) => 'stopped by its operator ' + new Date(at).toLocaleString()
// The status alone doesn't say what it means, or that a reader can do nothing about it.
const paused = ({ status }) =>
  status === 'audience changed'
    ? 'Access to this Space changed after the owner approved this app. It can share nothing new until the owner reviews it again in Manage sources.'
    : ''
function appStatus(apps, recordsOf, openRecord) {
  if (!apps?.length) return null
  const rows = apps.map((app) =>
    node(
      'li',
      'app',
      node('strong', '', app.name ? app.name + ' v' + app.version : app.collection),
      ' · ' + app.status + (app.stopped ? ' · ' + stoppedAt(app.stopped) : ''),
      paused(app) ? node('div', '', paused(app)) : null,
      node('div', '', lastRun(app.report, recordsOf(app))),
      notRefreshed(app.report, openRecord),
      node('div', '', 'Publisher ', node('bdi', '', app.publisher)),
    ),
  )
  const list = node('ul', '', ...rows)
  list.setAttribute('role', 'list')
  return node(
    'details',
    'catalog mx-apps',
    node('summary', '', 'Apps (' + apps.length + ')'),
    node(
      'div',
      '',
      'Runs are reported by the app itself. An old report can mean that the source has gone quiet or that the app has stopped.',
    ),
    list,
  )
}

const linking = 'Other records that link to this one'
const notHere =
  'That exact citation is unavailable here. Check the Space and revision, or try quote in the CLI if the mapping changed.'
const ownersChoice = ({ choice }) => 'The owner’s choice “' + choice + '”'

function coverage({ item, found, elsewhere, missing }) {
  const near = (beside) =>
    elsewhere
      .filter(({ passage }) => item.passages.includes(passage) !== beside)
      .map(({ term }) => term)
  const parts = ['Partial match']
  for (const [label, terms] of [
    ['Found ', found],
    ['Elsewhere in this record ', near(false)],
    ['In its question or the title of its conversation ', near(true)],
    ['Missing ', missing],
  ])
    if (terms.length) parts.push(label + terms.join(', '))
  return parts.join(' · ')
}

const inQuotes = (words) => words.map((word) => `“${word}”`).join(', ')
// A record that shares less than a partial match does is no result, and must not look like
// one. An unrelated question has such records, too.
const barelyShares = ({ lead }) => !!lead && !lead.near

function provenance(item) {
  const list = node('dl')
  const origin = item.lens?.origin
  for (const [key, value] of [
    ['Record publisher', item.ref.repo],
    ['Speaker’s role', item.speaker],
    ['Whole item attributed to', item.itemActor],
    ['Source revision', item.revision],
    ['Space', item.ref.space],
    ['Collection', item.ref.collection],
    ['Record key', item.ref.rkey],
    ['Record CID', item.ref.cid],
    ['Resource ID', item.id],
    [
      'Mapping origin',
      origin === 'project'
        ? 'Project (enabled by the Space owner)'
        : origin === 'local'
          ? 'Local'
          : null,
    ],
    ['Mapping publisher', item.lens?.publisher],
    ['Lens version', item.lens?.version],
    ['Lens digest', item.lens?.digest],
  ])
    if (value) list.append(node('dt', '', key), node('dd', '', value))
  const limits = limitations(item.losses)
  return node(
    'details',
    'source',
    node('summary', '', limits ? 'Provenance and limitations' : 'Provenance'),
    list,
    limits,
  )
}

export function renderExplorer({
  space,
  resources,
  omitted = 0,
  incomplete,
  formerWriters,
  keptWriters,
  // Accounts without write access whose records are here.
  cannotShare = [],
  catalog,
  apps,
  cited = [],
  // A promise of more resources, with cited, catalog and apps, from the same read.
  rest,
  initial = '',
  kind: only = '',
  record,
  ask,
  accountName = () => 'Handle unavailable',
  // The records of apps couldn't be read, so a search can't find them.
  unread,
  // Makes the list that stands here while nobody searches. See history.js.
  browse,
}) {
  const items = []
  const byId = new Map()
  const linked = (edge) => {
    const target = edge.status === 'linked' && byId.get(edge.id)
    return target && edge.cid && target.ref.cid === edge.cid ? target : null
  }
  // Whoever sees a record beside another one didn't ask for the words of an older version.
  const asBeside = (item) => unnamed(item, (id) => byId.get(id))
  const titleOf = (item) => asBeside(item).title
  const incoming = new Map()
  // What messages cite in their text, given as IDs. A newer version of the record
  // shows who cited the earlier one.
  const outgoing = new Map()
  const citers = new Map()
  let skipped = omitted
  function take(resources, cited = []) {
    // Never follow a relation or resolve a quote outside the supplied Space.
    const fresh = resources.filter((item) => item.ref.space === space)
    skipped += resources.length - fresh.length
    for (const item of fresh) {
      items.push(item)
      byId.set(item.id, item)
    }
    for (const item of fresh) {
      for (const edge of item.relations) {
        if (!linked(edge)) continue
        if (!incoming.has(edge.id)) incoming.set(edge.id, [])
        incoming.get(edge.id).push({ item, kind: edge.kind })
      }
    }
    const under = (map, id, item) => map.set(id, (map.get(id) ?? new Set()).add(item))
    for (const { message, resource } of cited) {
      const [from, to] = [byId.get(message), byId.get(resource)]
      if (!from || !to) continue
      under(outgoing, from.id, to)
      if (!['decision', 'alternative', 'observation'].includes(from.kind)) continue
      for (const { id } of [to, ...(to.observation?.newer ?? [])]) under(citers, id, from)
    }
  }
  take(resources, cited)
  const nameOf = (did) => {
    const name = accountName(did)
    return name === 'Handle unavailable' ? '' : name
  }
  const who = ({ ref }) => nameOf(ref.repo) || ref.repo
  const left = new Set(cannotShare)
  // Beside the name of an account, wherever a record says who shared it.
  const tagOf = ({ ref }) =>
    left.has(ref.repo) ? node('span', 'gone', 'Can no longer share here') : null
  // Whether anybody's records are missing that a later read can have.
  const lacking = incomplete || keptWriters?.unread
  const named = (did) => [nameOf(did), did].filter(Boolean).join(' · ')
  // Whoever has the account need not have written the message. Name the account, not a
  // person, because readers take "Bob's message" for one that Bob wrote. The time is what
  // the account says.
  const sharedFrom = (m, on = minuteOf) =>
    `shared from ${who(m)}’s account` +
    (isTime(m.createdAt) ? ' on ' + on(m.createdAt) : '')
  const shared = (m) => 'S' + sharedFrom(m).slice(1)
  const cites = (m, item) =>
    m.relations.some((e) => e.kind === 'cites' && linked(e) === item)
  function laterLine(item) {
    if (!item?.followups) return ''
    const { after, more } = laterMessages(item, byId)
    const through = after.filter((m) => !cites(m, item)).length
    const all = item.followups.total + through
    return (
      (through && more ? 'At least ' : '') +
      count(all, 'later message') +
      (all === 1 ? ' mentions this' : ' mention this') +
      (through ? ', directly or through another message' : '')
    )
  }
  // Beside every record that a page only names. Without a date, readers took an old
  // reason for the present one, so say too if there is none. An app's record has its own.
  function dated(item) {
    if (item.source === 'droidspace')
      return shared(item) + (isTime(item.createdAt) ? '' : '. No date given.')
    const at = isTime(item.revision)
      ? 'Updated at the source on ' + minuteOf(item.revision)
      : 'No date given.'
    return `Shared from ${who(item)}’s account. ${at}`
  }
  // What was said after a message: a line for the top, and the list that it leads to. A
  // later message that was itself answered brings along the last word on it. This only
  // knows who cites whom, so it never says whether anything still holds.
  function mentions(item, goTo) {
    const gap = lacking
      ? node(
          'small',
          'note',
          'Somebody’s records are missing from this read, so later messages can be missing too.',
        )
      : null
    if (!item.followups) return { list: gap }
    const { total, items: latest } = item.followups
    const direct = latest.map(({ id }) => byId.get(id)).filter(Boolean)
    const about = 'About this ' + (item.kind === 'decision' ? 'decision' : 'message')
    const abouts = new Map(direct.map((m) => [m, [node('small', '', about)]]))
    // First find all that the list shows, so that nothing counts as left out that is there.
    const beside = new Set([item, ...direct].map((m) => m.id))
    const chains = direct.map((m) => {
      const chain = laterMessages(m, byId, beside)
      if (chain.last) beside.add(chain.last.id)
      return { m, ...chain }
    })
    const entries = new Map()
    for (const { m, after, ends, last, more } of chains) {
      const shown = new Set([last, ...ends.filter((x) => beside.has(x.id))])
      shown.delete(undefined)
      const text = 'About the message ' + sharedFrom(m, dayOf)
      const between = after.filter((x) => !beside.has(x.id)).length
      const that = shown.size ? ' Open that message to ' : ' Open this message to '
      const left = between
        ? (more ? 'At least ' : '') +
          count(between, 'more message') +
          (between === 1 ? ' lies between.' : ' lie between.') +
          that +
          (between === 1 ? 'read it.' : 'read them.')
        : more && 'More messages about it can be missing here.' + that + 'find them.'
      for (const [n, x] of [...shown].entries()) {
        const lines = abouts.get(x) ?? []
        lines.push(
          node(
            'div',
            'links',
            button(text, () => focus(entries.get(m))),
          ),
          left && !n ? node('small', '', left) : null,
        )
        abouts.set(x, lines)
      }
      if (left && !shown.size) abouts.get(m).push(node('small', '', left))
    }
    const title = node('h4', '', 'Later messages that mention this')
    title.tabIndex = -1
    // Two at the same time: what was said last comes first.
    const newest = [...abouts.keys()]
      .reverse()
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    for (const m of newest) {
      // It often stands in another conversation than the message that it is about.
      const home = m.relations.filter((e) => e.kind === 'thread').map(linked)[0]
      const open = goTo('Open this message', m)
      open.setAttribute('aria-label', 'Open this message, ' + sharedFrom(m))
      const entry = node(
        'article',
        'passage mx-later-message',
        ...abouts.get(m),
        node('div', 'text', m.passages[0].text),
        node(
          'small',
          '',
          shared(m) + (home ? `, in “${home.title}”` : '') + '. Writer not recorded.',
        ),
        tagOf(m),
        node('div', 'links', open),
      )
      entry.setAttribute('aria-label', shared(m))
      entry.tabIndex = -1
      entries.set(m, entry)
    }
    const rest = total - direct.length
    const [older, it] = rest === 1 ? ['older one is', 'it'] : ['older ones are', 'them']
    const chained =
      !newest.every((m) => cites(m, item)) && ', directly or through another message'
    const list = node(
      'section',
      'later',
      title,
      ...entries.values(),
      rest
        ? node(
            'small',
            '',
            `${rest} ${older} under “${linking}”. Open ${it} to see what was said about ${it} later.`,
          )
        : null,
      node(
        'small',
        '',
        `These messages cite this one${chained || ''}. Droidspace doesn’t judge whether they change it. Times are what each account reported.`,
      ),
      gap,
    )
    const line = laterLine(item)
    const them = /^1 /.test(line) ? 'it' : 'them'
    const notice = node(
      'div',
      'links mx-notice',
      button(`${line}. Read ${them} before you rely on this.`, () => focus(title, 'start')),
    )
    notice.id = 'mx-notice'
    return { notice, list, above: abouts }
  }
  // What a message rests on, with its whole words. It often is an old reason, and it stands
  // below the later messages, so its date and age come first. `replaced` are the messages
  // that are there now in place of cited ones. Nothing of them belongs beside a citation.
  function sources(item, targets, replaced, goTo, goToNow) {
    const what = item.kind === 'decision' ? 'decision' : 'message'
    const said = item.passages[0].text
    const entries = targets.map((target) => {
      const native = target.source === 'droidspace'
      const at = native ? target.createdAt : target.revision
      const age = isTime(at) && isTime(item.createdAt) && ageTo(at, what, item.createdAt)
      const day = isTime(at)
        ? (native ? '' : 'Updated at the source on ') + dayOf(at) + (age ? ', ' + age : '')
        : 'No date given.'
      const home = target.relations.filter((e) => e.kind === 'thread').map(linked)[0]
      // Only the words that it cites. An earlier version may have had others.
      const words = native
        ? [target.passages[0].text]
        : asBeside(target)
            .passages.filter((p) => said.includes(p.citation))
            .map((p) => p.text)
      const since = new Set(
        (incoming.get(target.id) ?? [])
          .filter(
            ({ kind, item: m }) =>
              kind === 'cites' &&
              m !== item &&
              ['decision', 'alternative', 'observation', 'answer'].includes(m.kind) &&
              Date.parse(m.createdAt) > Date.parse(item.createdAt),
          )
          .map((link) => link.item),
      ).size
      const label = native ? 'Open this message' : 'Open this record'
      const open = goTo(label, target)
      open.setAttribute('aria-label', label + ', ' + sharedFrom(target))
      const superseded = target.observation?.status === 'superseded'
      const entry = node(
        'article',
        'passage',
        node('small', '', day),
        native ? null : node('strong', '', titleOf(target)),
        ...words.map((text) => node('div', 'text', text)),
        node(
          'small',
          '',
          `Shared from ${who(target)}’s account` +
            (home ? `, in “${home.title}”` : '') +
            '.' +
            (target.speaker ? ' Writer not recorded.' : ''),
        ),
        tagOf(target),
        since
          ? node(
              'small',
              '',
              `${count(since, 'message')} after this ${what} mention${since === 1 ? 's' : ''} it, too. Open it to read ${since === 1 ? 'that' : 'them'}.`,
            )
          : null,
        superseded ? node('small', '', observed(target.observation)) : null,
        node('div', 'links', open),
      )
      entry.setAttribute('aria-label', day)
      return entry
    })
    for (const target of replaced) {
      const gone = node(
        'article',
        'passage',
        node(
          'small',
          '',
          `The version of the message that this ${what} cites isn’t here, so its words can’t be shown. The message that is here now may say something else.`,
        ),
        node('div', 'links', goToNow(target)),
      )
      gone.setAttribute('aria-label', 'A cited version that isn’t here')
      entries.push(gone)
    }
    return node('section', 'cited', node('h4', '', `What this ${what} cited`), ...entries)
  }
  const appOf = ({ ref }) =>
    apps?.find((a) => a.publisher === ref.repo && a.collection === ref.collection)
  const recordsOf = ({ publisher, collection }) =>
    items.filter(({ ref }) => ref.repo === publisher && ref.collection === collection)
      .length
  function show(id) {
    lookup.open = false
    if (resting()) return visit(id)
    trail.length = 0
    open({ item: byId.get(id), passages: [] })
  }
  // Nothing to open if this snapshot doesn't have the record.
  function openRecord(id, title) {
    if (!byId.has(id)) return null
    const action = button('Open its record', () => show(id))
    action.setAttribute('aria-label', 'Open its record: ' + title)
    return action
  }
  const root = node('section', 'root')
  root.setAttribute('aria-label', 'Search this Space')
  const query = input('input')
  query.type = 'search'
  query.id = 'mx-query'
  const label = node('label', '', 'Search what was shared here')
  label.htmlFor = query.id
  const hint = node('small', 'hint', 'Words, a name, a repository or a commit ID')
  hint.id = 'mx-hint'
  query.setAttribute('aria-describedby', hint.id)
  query.maxLength = 512
  query.value = initial
  const { el: kind, offer: offerKinds } = filter('All kinds', kindName)
  const { el: field, offer: offerFields } = filter('All fields')
  const explained = node('div', 'bar')
  // What follows from the records that are here, now or after the rest has come.
  function offer() {
    offerKinds(items.map((item) => item.kind))
    offerFields(items.flatMap((item) => item.passages.map((p) => p.field)))
    explained.replaceChildren(
      ...[lensCatalog(catalog), appStatus(apps, recordsOf, openRecord)].filter(Boolean),
    )
    footer.textContent =
      (skipped ? count(skipped, 'record') + ' omitted. ' : '') +
      (browse ? '' : 'Read only · Verify shared text before acting on it.')
  }
  const summary = node('small', 'summary')
  summary.setAttribute('role', 'status')
  const rows = node('div', 'rows')
  const pager = node('div', 'pages')
  const list = node('div', 'list', rows, pager)
  const detail = node('article', 'reader')
  const citation = input('textarea', 'Paste a citation')
  citation.placeholder = 'Paste a citation copied from a passage'
  const warning = node('small')
  warning.setAttribute('role', 'alert')
  const lookup = node(
    'details',
    'lookup',
    node('summary', '', 'Open citation'),
    node('div', 'paste', citation, button('Find passage', resolve)),
    warning,
  )
  const reset = button(
    'Clear filters',
    () => {
      query.value = kind.value = field.value = ''
      search()
      focus(query)
    },
    'reset',
  )
  // Before the results, because what a search doesn't find may be theirs.
  const notes = []
  if (incomplete) notes.push(incomplete.about)
  // Only the owner's answer has the accounts.
  if (formerWriters) {
    const { total, about, accounts } = formerWriters
    const more =
      accounts && total > accounts.length ? [`and ${total - accounts.length} more`] : []
    notes.push([about, ...(accounts ?? []).map(named), ...more].join(' · '))
  }
  if (keptWriters?.unread) notes.push(keptWriters.about)
  const withoutApps = node(
    'small',
    'note',
    'Records from apps can’t be read now, so a search doesn’t find them.',
  )
  withoutApps.hidden = !unread
  const layout = node('div', 'layout', list, detail)
  const footer = node('small', 'note')
  root.append(
    node('div', 'ask', label, hint),
    node('div', 'controls', query, kind, field),
    ...notes.map((text) => node('small', 'note', text)),
    withoutApps,
    node('div', 'bar', summary, reset, lookup),
    layout,
  )
  // While nobody searches, the page shows this list, or one record opened from it.
  const home = browse?.({
    shared,
    kindName,
    later: (id) => laterLine(byId.get(id)),
    dated: (id) => dated(byId.get(id)),
    tagOf,
    time: (at) => (isTime(at) ? minuteOf(at) : at),
    choose(value) {
      offerKinds([value])
      kind.value = value
      search()
      focus(results[0]?.row ?? query)
    },
    open(id, from) {
      if (!home.list.hidden) return visit(id, from)
      // From a conversation. "Back" leads to the same place in it.
      trail.push(Object.assign(current, { from }))
      open({ item: byId.get(id), passages: [] })
    },
  })
  if (home) {
    home.list.classList.add('mx-browse')
    root.append(home.list)
  }
  root.append(explained, ...(home?.about ?? []), footer)
  offer()
  if (only) offerKinds([only])
  kind.value = only
  const resting = () => home && !query.value.trim() && !kind.value && !field.value
  // Without results beside it. `origin` is what to go back to.
  let origin
  // The rest of the records can still be on their way.
  const stillLoading = 'Still loading. More can be found in a moment.'
  let loading = !!rest
  let awaited
  function visit(id, from) {
    origin = from
    alone(true)
    const item = byId.get(id)
    trail.length = 0
    awaited = item ? undefined : id
    if (item) return open({ item, passages: [] })
    root.classList.add('mx-open')
    detail.replaceChildren(
      node('div', 'actions', button('← Back', goHome)),
      node('small', '', loading ? stillLoading : 'That record can’t be read here now.'),
    )
  }
  function alone(is) {
    layout.hidden = !is
    home.list.hidden = is
    list.hidden = is
  }
  function goHome() {
    search()
    focus(origin ?? query)
  }

  // What is searched beside a name: the whole of a message, and what people call a Git link.
  const wordsOf = (item) =>
    item.source === 'droidspace'
      ? [item.passages[0].text, item.kind === 'gitLink' ? 'Git commit' : '']
      : []
  let results, weak, terms, offset, current, index
  // An earlier copy of the same item says nothing more.
  const itemOf = ({ id, observation }) => observation?.newer?.[0]?.id ?? id
  const sharedWords = ({ lead }) =>
    inQuotes(terms.slice(1).filter((term) => !lead.missing.includes(term)))
  const trail = []
  let labels = 0
  const pageSize = 7
  function search() {
    const atHome = resting()
    kind.hidden = field.hidden = lookup.hidden = footer.hidden = !!atHome
    awaited = undefined
    if (home) {
      alone(false)
      layout.hidden = atHome
      home.list.hidden = !atHome
    }
    const rule = query.value.trim() ? searchFor(query.value) : null
    terms = rule ? [rule.phrase, ...rule.terms] : []
    const matches = (...parts) => !rule || rule.matches(fold(parts.join(' ')))
    // Somebody may have taken words out on purpose, so an older version has to be named.
    const named = ({ id, ref }) => [id, ref.cid, ref.rkey].some((v) => fold(v) === terms[0])
    const shown = items.filter(
      (item) => (!kind.value || item.kind === kind.value) && (!isOld(item) || named(item)),
    )
    const eligible = (p) => (field.value ? p.field === field.value : !namesWriter(p))
    results = []
    for (const item of shown) {
      const passages = item.passages.filter(
        (p) => eligible(p) && matches(p.text, p.field, p.anchor, p.authorId),
      )
      const about = [
        item.title,
        item.kind,
        item.speaker,
        item.itemActor,
        item.id,
        ...(item.keys ?? []),
        item.ref.collection,
        item.ref.repo,
        item.ref.rkey,
        item.ref.cid,
      ]
      const known = passages.length || (!field.value && matches(...about))
      // A name and words may stand together, and a message has words beyond its title.
      const sharer =
        !known &&
        !field.value &&
        matches(...about, ...wordsOf(item), accountName(item.ref.repo))
      if (known || sharer)
        results.push({
          item,
          passages,
          sharer,
          title:
            !!rule &&
            !field.value &&
            titleOnly(item.passages.filter(eligible), rule.matches),
        })
    }
    // Somebody may also have cited it in their text.
    const asked = query.value.trim()
    const quote = /^dsc1_/i.test(asked) ? citing(asked) : null
    if (quote?.hit)
      results = [quote.hit, ...results.filter((r) => r.item !== quote.hit.item)]
    // The reader chooses among them, because this page can't tell which one was meant.
    const fitting = quote?.fitting ?? []
    if (fitting.length) {
      const same = new Set(fitting.map((r) => r.item))
      results = [...fitting, ...results.filter((r) => !same.has(r.item))]
    }
    const full = results.length
    const leads = []
    weak = []
    if (rule) {
      // Only the first search reads all words, not each key press.
      index ??= wordIndex(
        wordRows(
          items.filter((item) => !isOld(item)),
          itemOf,
        ),
      )
      const matched = new Set(results.map(({ item }) => item.id))
      const hits = wordHits(rule, index, {
        full: matched,
        among: new Set(shown),
        ...(field.value && { eligible }),
      })
      const asResult = (lead) => ({ item: lead.item, passages: [lead.passage], lead })
      leads.push(...hits.filter((hit) => hit.near).map(asResult))
      results.push(...(full ? leads.slice(0, besideLimit) : leads))
      // While more can come, they would change under the reader's hand.
      if (!results.length && !loading) weak = firstOfEach(hits, besideLimit).map(asResult)
    }
    const partial = results.length - full
    reset.hidden = !terms.length && !field.value && !kind.value
    warning.replaceChildren()
    if (atHome) results = []
    if (atHome || (quote && !results.length)) {
      page(0, true)
      summary.textContent = ''
      if (!atHome) refuse(query, quote)
      return
    }
    summary.textContent = [
      fitting.length && quote.about,
      (full || (!partial && !loading)) && count(full, 'result'),
      partial && partial + ' partial match' + (partial === 1 ? '' : 'es'),
      weak.length &&
        `${count(weak.length, 'record')} ${weak.length === 1 ? 'shares' : 'share'} some of the words`,
      loading && stillLoading,
    ]
      .filter(Boolean)
      .join(' · ')
    page(0)
  }

  function page(start, bare) {
    trail.length = 0
    offset = start
    current = results[offset]
    root.classList.remove('mx-open')
    rows.replaceChildren()
    pager.replaceChildren()
    detail.replaceChildren()
    if (bare) return
    if (!current) {
      nothing()
      return
    }
    const end = Math.min(results.length, start + pageSize)
    rows.append(...results.slice(start, end).map(rowOf))
    function change(next) {
      page(next)
      focus(current.row)
    }
    if (start) pager.append(button('Previous', () => change(start - pageSize)))
    if (end < results.length) pager.append(button('Next', () => change(end)))
    if (!current.unread) open(current, false)
  }

  const labelOf = ({ item, unread }) =>
    unread ? titleOf(item) + ' (superseded)' : item.title
  function rowOf(result) {
    const { item, passages, lead, title, sharer, unread } = result
    const p = !unread && passages.find((entry) => entry.text !== item.title)
    const only = barelyShares(result)
    const kind = kindName(item.kind)
    const row = button(
      only
        ? node('span', 'snippet', 'Shares only ' + sharedWords(result))
        : node('span', 'kind', kind),
      () => {
        trail.length = 0
        open(result)
      },
      only ? 'lead' : 'result',
    )
    const add = (text) => row.append(node('span', 'snippet', text))
    row.append(node('strong', '', labelOf(result)))
    if (appOf(item)?.status === 'disconnected') add('App disconnected')
    if (isOld(item) && !unread) add('Superseded')
    if (item.heldBack) add('Partly held back')
    if (p) add(preview(p.text, terms))
    if (title) add('Only the title matches')
    if (sharer) {
      add('Shared from ' + who(item) + '’s account')
      row.append(...[tagOf(item)].filter(Boolean))
    }
    const question = lead?.row.question?.passages[0].text
    const { replies } = lead?.row ?? {}
    const others = replies > 1 ? `One of ${replies} replies to: ` : 'Replies to: '
    const answers = question && others + preview(question, terms)
    const later = laterLine(item)
    if (only) {
      const about = kind[0].toUpperCase() + kind.slice(1)
      // This line is cut, so the question that can fill it comes last.
      add([about, later, answers].filter(Boolean).join(' · '))
    } else {
      if (answers) add(answers)
      if (lead) add(coverage(lead))
      if (later) add(later)
    }
    result.row = row
    return row
  }

  // Never as if nobody had decided it, and never with a weak record as the answer.
  function nothing() {
    const words = terms.slice(1)
    const say = (...children) => rows.append(node('div', 'empty', ...children))
    if (loading)
      return say(`Nothing found yet${words.length ? ' for ' + inQuotes(words) : ''}.`)
    if (!items.length) return say('No resources are available in this snapshot.')
    if (!terms.length)
      return say('Nothing found. Try a shorter phrase or clear the filters.')
    const few = words.length > 0 && words.length < 4
    say(
      node(
        'strong',
        '',
        `Nothing here matches ${few ? inQuotes(words) : 'your question'}.`,
      ),
      node(
        'p',
        '',
        'That doesn’t mean that nobody decided it. It may be here in other words. Try the words that the source would use.' +
          (kind.value || field.value ? ' You can also clear the filters.' : ''),
      ),
    )
    if (!weak.length) return
    const one = weak.length === 1
    const list = node('ul', '', ...weak.map((result) => node('li', '', rowOf(result))))
    list.setAttribute('role', 'list')
    rows.append(
      node(
        'section',
        'leads',
        node(
          'h3',
          '',
          one
            ? 'This record only shares some of its words'
            : `These ${weak.length} records only share some of its words`,
        ),
        node(
          'p',
          '',
          one
            ? 'It is often about something else. If it doesn’t answer your question, treat it as not answered here.'
            : 'They are often about something else. If none of them answers your question, treat it as not answered here.',
        ),
        list,
      ),
    )
  }

  // It may be by a writer that this read or the last one lacks.
  const unavailable = (found) => {
    const { about } = found?.incomplete ?? incomplete ?? {}
    const silent = found?.keptWriters ?? keptWriters
    return [notHere, about, formerWriters?.about, silent?.unread && silent.about]
      .filter(Boolean)
      .join(' ')
  }
  // The snapshot has no trace of a passage that the owner's choice holds back.
  // Ask about the one citation that the reader already has.
  async function explain(token, from, place) {
    const same = () => from.value.trim() === token
    place.textContent = 'Checking this citation…'
    let found
    try {
      found = await ask(token)
    } catch {
      if (same()) place.textContent = 'Could not check this citation. Try again.'
      return
    }
    if (!same()) return
    if (!found?.id) {
      place.textContent = unavailable(found)
      return
    }
    const target = byId.get(found.id)
    place.replaceChildren(
      ownersChoice(found.heldBack) +
        ' holds back this passage (' +
        found.heldBack.fields.join(', ') +
        '), so its words are not shown. The citation itself is good.',
      ...(target ? [openRecord(target.id, target.title)] : []),
    )
  }
  // The passage that a citation names, or why there is none. Nothing if it is none.
  function citing(token) {
    const [, rest] = /^dsc1_([0-9a-z]*)/i.exec(token) ?? []
    const hits = token
      ? items.flatMap((item) =>
          item.passages
            .filter((passage) => passage.citation === token)
            .map((passage) => ({ item, passages: [passage], exact: true })),
        )
      : []
    if (hits.length > 1) return { reason: 'Ambiguous citation in this snapshot.' }
    if (hits.length) return { hit: hits[0] }
    if (rest === undefined) return
    if (/^dsc1_[0-9a-f]{64}$/.test(token)) {
      const item = byId.get(token.slice(5))
      if (!item) return { token }
      const about =
        'This has the ID of a record after dsc1_, so it is no citation. The record is here'
      const passages = item.passages.length === 1 ? item.passages : []
      return { fitting: [{ item, passages }], about, reason: about + ': ' }
    }
    const fits = cutCitation(token)
    const fitting = items.flatMap((item) => {
      const passages = fits ? item.passages.filter((p) => fits(p.citation)) : []
      // Nobody named an older version yet, so what it said shows only once the reader opens it.
      return passages.length ? [{ item, passages, unread: isOld(item) }] : []
    })
    fitting.sort((a, b) => a.unread - b.unread)
    const cut =
      'This isn’t a whole citation. ' +
      (rest.length < 64 ? `It has ${rest.length} of 64 characters after dsc1_. ` : '')
    if (!fitting.length) return { reason: cut + 'Copy it again from where you found it.' }
    const about = cut + 'Check that what fits here has the words that you mean'
    return { fitting, about, reason: about + ': ' }
  }
  function refuse(from, { reason, token, fitting = [] }) {
    let place = warning
    if (!reason && loading) reason = stillLoading
    if (from === query) {
      place = node('p', 'empty')
      place.setAttribute('role', 'alert')
      rows.replaceChildren(place)
    }
    if (!reason && ask) return explain(token, from, place)
    place.replaceChildren(
      reason ?? unavailable(),
      ...fitting.slice(0, 5).map((result) =>
        button(labelOf(result), () => {
          leave()
          open(result)
        }),
      ),
    )
  }
  function leave() {
    citation.value = ''
    warning.replaceChildren()
    lookup.open = false
    trail.length = 0
  }
  function resolve() {
    const token = citation.value.trim()
    if (current?.exact) page(offset)
    if (!token) {
      warning.textContent = 'Paste a citation first.'
      return
    }
    const found = citing(token) ?? { token }
    if (!found.hit) return refuse(citation, found)
    leave()
    open(found.hit)
  }

  function backToList() {
    const origin = trail[0] ?? current
    root.classList.remove('mx-open')
    trail.length = 0
    focus(origin.row ?? results[offset]?.row ?? query)
  }
  function open(result, navigate = true) {
    current = result
    if (navigate) root.classList.add('mx-open')
    const { item, passages, exact, lead } = result
    for (const entry of [...results.slice(offset, offset + pageSize), ...weak])
      entry.row.setAttribute('aria-current', String(entry.item === item))
    const heading = node('h3', '', item.title)
    heading.tabIndex = -1
    // Its whole words come first.
    const message = item.messageId === item.id && item.passages[0]
    let target
    const selected = new Set(exact || terms.length || field.value ? passages : [])
    const actions = node('div', 'actions')
    if (!list.hidden) actions.append(button('← Results', backToList, 'return'))
    if (trail.length)
      actions.append(
        button('← Back', () => {
          const last = trail.pop()
          const { from } = last
          delete last.from
          open(last)
          if (from) focus(from)
        }),
      )
    else if (list.hidden) actions.append(button('← Back', goHome))
    actions.append(node('span', 'kind', kindName(item.kind)))
    const info = provenance(item)
    const { notice, list: later, above } = message ? mentions(item, goTo) : {}
    // The warning above the list can be out of sight by now.
    const only =
      barelyShares(result) &&
      node(
        'p',
        'barely',
        `This record only shares ${sharedWords(result)} with your question. If it doesn’t answer it, treat the question as not answered here.`,
      )
    detail.replaceChildren(...[actions, notice, only, heading].filter(Boolean))
    // Right below the name of the account.
    const leaving =
      left.has(item.ref.repo) &&
      node(
        'small',
        '',
        'This account can no longer share here. It can’t correct this any more, but others can.',
      )
    if (message) {
      addPassage(message)
      detail.append(
        node('small', '', shared(item) + '. The record doesn’t say who wrote it.'),
      )
      if (leaving) detail.append(leaving)
      if (later) detail.append(later)
    } else if (item.source === 'droidspace') {
      detail.append(node('small', '', shared(item) + '.'))
      if (leaving) detail.append(leaving)
    } else if (leaving) {
      // The page of an app's record names the account only here.
      detail.append(node('small', '', `Shared from ${who(item)}’s account.`), leaving)
    }
    const conversation = home && item.kind === 'thread' && item.source === 'droidspace'
    // Kept, so that "Back" finds the same page of it.
    if (conversation) detail.append(...(result.parts ??= home.conversation(item.id)))
    if (home) detail.append(...home.notes(item.id))
    if (item.itemActor)
      detail.append(node('small', '', 'Whole item attributed to · ' + item.itemActor))
    // An app's own word for it. A revision that is no time stays in the provenance.
    if (item.lens && isTime(item.revision))
      detail.append(
        node(
          'small',
          '',
          'Updated at the source · ' + new Date(item.revision).toLocaleString(),
        ),
      )
    if (lead && !only) detail.append(node('small', 'coverage', coverage(lead)))
    detail.append(info)
    function goTo(label, target) {
      return button(label, () => {
        trail.push(result)
        open({ item: target, passages: [] })
      })
    }
    function linkTo(label, target) {
      const action = goTo(label, target)
      const said = node('small', '', dated(target))
      said.id = 'mx-said-' + ++labels
      action.setAttribute('aria-describedby', said.id)
      return node('div', 'link', action, said, tagOf(target))
    }
    const app = appOf(item)
    if (app)
      detail.append(
        node(
          'small',
          'run',
          [
            app.name ?? app.collection,
            app.status,
            ...(app.stopped ? [stoppedAt(app.stopped)] : []),
            lastRun(app.report, recordsOf(app)) + (app.report ? '.' : ''),
          ].join(' · ') +
            ' This describes the app, not this item.' +
            (app.status === 'disconnected'
              ? ' This record can be from before or after the disconnect.'
              : paused(app) && ' ' + paused(app)),
        ),
      )
    if (item.heldBack)
      detail.append(
        node(
          'small',
          'held',
          ownersChoice(item.heldBack) +
            ' holds back part of this record: ' +
            item.heldBack.fields.join(', ') +
            '. Its words are not shown.',
        ),
      )
    if (app?.report?.failing?.some(({ id }) => id === item.id))
      detail.append(node('small', 'failing', 'The last run couldn’t refresh this item.'))
    const note = observed(item.observation)
    if (note) {
      const status = node('div', 'links mx-observation', node('small', '', note))
      for (const { id, cid } of item.observation.newer ?? []) {
        const target = byId.get(id)
        if (target?.ref.cid === cid && target.ref.repo === item.ref.repo)
          status.append(goTo('Open newer observation', target))
      }
      detail.append(status)
    }
    const quoted = [...(outgoing.get(item.id) ?? [])]
    const named = new Set()
    const replaced = []
    function goToNow(target) {
      const label = 'Open the version that is here now'
      const action = goTo(label, target)
      action.setAttribute('aria-label', label + ', ' + sharedFrom(target))
      return action
    }
    if (item.relations.length || quoted.length) {
      const links = node('div', 'links')
      for (const edge of item.relations) {
        const target = linked(edge)
        const instead = !target && byId.get(edge.thereNow)
        const cited = message && edge.kind === 'cites'
        if (target && cited) named.add(target)
        else if (target) links.append(linkTo(edge.kind + ' → ' + titleOf(target), target))
        else if (instead && cited) replaced.push(instead)
        else if (instead)
          links.append(
            node('small', '', edge.kind + ' · the version it names isn’t here'),
            goToNow(instead),
          )
        else links.append(node('small', '', edge.kind + ' · can’t be read here'))
      }
      for (const target of quoted)
        if (message) named.add(target)
        else links.append(linkTo('cites in its text → ' + titleOf(target), target))
      detail.append(links)
      if (named.size || replaced.length)
        detail.append(sources(item, [...named], replaced, goTo, goToNow))
    }
    const listed = (summary, rows) => {
      const links = node('div', 'links')
      const disclosure = node(
        'details',
        '',
        node('summary', '', summary + ' (' + rows.length + ')'),
        links,
      )
      function more(start = 0) {
        const next = start + 10
        for (const [label, other] of rows.slice(start, next))
          links.append(linkTo(label, other))
        if (next < rows.length) {
          const show = button('Show more', () => {
            show.remove()
            more(next)
            focus(links.children[next].querySelector('button'))
          })
          links.append(show)
        }
      }
      disclosure.ontoggle = () => {
        if (disclosure.open && !links.childElementCount) more()
      }
      detail.append(disclosure)
    }
    const citedBy = [...(citers.get(item.id) ?? [])]
    if (citedBy.length)
      listed(
        'Cited by',
        citedBy.map((m) => [kindName(m.kind) + ' · ' + titleOf(m), m]),
      )
    // Whatever the list above shows would look like yet another record here.
    const backlinks = (incoming.get(item.id) ?? []).filter(
      (link) => !above?.has(link.item) && !(conversation && link.kind === 'thread'),
    )
    if (backlinks.length)
      listed(
        linking,
        backlinks.map(({ item: other, kind }) => [titleOf(other) + ' · ' + kind, other]),
      )

    function addPassage(p) {
      // Keep the heading citable without repeating it above every result.
      // Exact lookups and field matches still reveal the selected passage.
      const same = p.text === item.title && !(message && p.text.includes('\n'))
      if (same && !p.authorId && !selected.has(p)) {
        if (p.citation)
          info.append(node('div', 'anchor', p.field, ' · ', p.anchor), copyControl(p))
        return
      }
      const part = node(
        'section',
        'passage',
        node(
          'div',
          'anchor',
          node('strong', '', p.field),
          p.field === p.anchor ? null : node('span', '', p.anchor),
        ),
        node('div', 'text', p.text),
      )
      if (p.authorId) {
        const by = ['Source author', p.authorId]
        if (p.authorLabel) by.push(`“${p.authorLabel}”, a label that nobody checked`)
        if (p.authorName) by.push(p.authorName + ', the name that the app gives')
        part.append(node('small', '', by.join(' · ')))
      }
      const at = [
        ['Written', p.createdAt],
        ['Changed', p.updatedAt],
      ].filter(([, time]) => time)
      const says = ([word, time]) => word + ' ' + new Date(time).toLocaleString()
      if (at.length) part.append(node('small', '', at.map(says).join(' · ')))
      if (p.citation) part.append(copyControl(p))
      if (selected.has(p)) {
        part.classList.add('mx-selected')
        part.tabIndex = -1
        target ??= part
        if (exact) part.prepend(node('strong', 'match', 'Exact citation'))
      }
      detail.append(part)
    }
    for (const p of item.passages) if (p !== message) addPassage(p)
    if (!item.passages.length && !item.heldBack)
      detail.append(node('small', '', 'No passages available.'))
    if (loading) detail.append(node('small', '', stillLoading))
    detail.scrollTop = 0
    // Focus starts below the notice, so make sure that it is heard and seen, too.
    if (notice)
      for (const el of [heading, target]) el?.setAttribute('aria-describedby', notice.id)
    if (navigate) focus(target ?? heading)
    if (navigate && notice) actions.scrollIntoView?.({ block: 'nearest' })
  }

  // The rest has come. Whatever somebody has open stays open, with the focus in it.
  function complete({ resources, cited, ...more }) {
    loading = false
    ;({ catalog, apps } = more)
    take(resources, cited)
    // The next search reads the words of these records, too.
    index = undefined
    offer()
    if (resting()) {
      if (awaited) visit(awaited, origin)
      else if (current) again()
      return
    }
    const asked = warning.textContent === stillLoading
    const [opened, kept] = [current, [...trail]]
    const inside = opened && detail.contains(document.activeElement)
    search()
    if (asked) resolve()
    else if (inside) {
      trail.push(...kept)
      current = results.find(({ item }) => item === opened.item) ?? opened
      current.parts = opened.parts
      root.classList.add('mx-open')
      again()
    }
  }
  function again() {
    const { scrollTop } = detail
    const inside = detail.contains(document.activeElement)
    open(current, false)
    detail.scrollTop = scrollTop
    if (inside) detail.querySelector('h3').focus({ preventScroll: true })
  }
  // The read was checked before its first part came, so only the connection can have failed.
  // The messages stay, and the page says what it lacks.
  rest?.then(complete, () => {
    withoutApps.hidden = false
    complete({ resources: [], catalog, apps })
  })

  query.oninput = kind.onchange = field.onchange = search
  search()
  if (record && (byId.has(record) || resting())) show(record)
  else if (record)
    detail.replaceChildren(node('small', '', 'That record can’t be read here now.'))
  return root
}
