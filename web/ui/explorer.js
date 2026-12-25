// A reader for one authorized projection. Keep its navigation and citations in
// this DOM subtree so the host can dispose of everything on access loss.
import {
  besideLimit,
  fold,
  isOld,
  nothingFound,
  partialMatch,
  searchFor,
  titleOnly,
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
function focus(el) {
  el.focus({ preventScroll: true })
  el.scrollIntoView?.({ block: 'nearest' })
}
function input(tag, label) {
  const el = node(tag)
  el.setAttribute('aria-label', label)
  el.autocomplete = 'off'
  el.spellcheck = false
  el.autocapitalize = 'none'
  return el
}
function filter(label, values) {
  const el = node('select')
  el.setAttribute('aria-label', label)
  const choices = [...new Set(values)].sort()
  for (const key of ['', ...choices])
    el.append(Object.assign(node('option', '', key || label), { value: key }))
  return el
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
const stoppedAt = (at) => 'stopped by its operator ' + new Date(at).toLocaleString()
function appStatus(apps, recordsOf, openRecord) {
  if (!apps?.length) return null
  const rows = apps.map((app) =>
    node(
      'li',
      'app',
      node('strong', '', app.name ? app.name + ' v' + app.version : app.collection),
      ' · ' + app.status + (app.stopped ? ' · ' + stoppedAt(app.stopped) : ''),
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

const notHere =
  'That exact citation is unavailable here. Check the Space and revision, or try quote in the CLI if the mapping changed.'
const ownersChoice = ({ choice }) => 'The owner’s choice “' + choice + '”'

function coverage({ found, elsewhere, missing }) {
  const parts = ['Partial match']
  for (const [label, terms] of [
    ['Found ', found],
    ['Elsewhere in this record ', elsewhere.map((e) => e.term)],
    ['Missing ', missing],
  ])
    if (terms.length) parts.push(label + terms.join(', '))
  return parts.join(' · ')
}

function provenance(item) {
  const list = node('dl')
  const origin = item.lens?.origin
  for (const [key, value] of [
    ['Record publisher', item.ref.repo],
    ['Message from', item.speaker],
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
  catalog,
  apps,
  initial = '',
  kind: only = '',
  record,
  ask,
}) {
  // Never follow a relation or resolve a quote outside the supplied Space.
  const items = resources.filter((item) => item.ref.space === space)
  const byId = new Map(items.map((item) => [item.id, item]))
  const linked = (edge) => {
    const target = edge.status === 'linked' && byId.get(edge.id)
    return target && edge.cid && target.ref.cid === edge.cid ? target : null
  }
  const incoming = new Map()
  for (const item of items) {
    for (const edge of item.relations) {
      if (!linked(edge)) continue
      if (!incoming.has(edge.id)) incoming.set(edge.id, [])
      incoming.get(edge.id).push({ item, kind: edge.kind })
    }
  }
  const appOf = ({ ref }) =>
    apps?.find((a) => a.publisher === ref.repo && a.collection === ref.collection)
  const recordsOf = ({ publisher, collection }) =>
    items.filter(({ ref }) => ref.repo === publisher && ref.collection === collection)
      .length
  function show(id) {
    lookup.open = false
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
  root.setAttribute('aria-label', 'Project memory')
  const query = input('input', 'Search project memory')
  query.type = 'search'
  query.placeholder = 'Search titles, passages or IDs'
  query.maxLength = 512
  query.value = initial
  const kind = filter(
    'All kinds',
    items.map((item) => item.kind),
  )
  kind.value = only
  const field = filter(
    'All fields',
    items.flatMap((item) => item.passages.map((p) => p.field)),
  )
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
  const skipped = omitted + resources.length - items.length
  root.append(
    node('div', 'controls', query, kind, field),
    node(
      'div',
      'bar',
      summary,
      reset,
      lookup,
      lensCatalog(catalog),
      appStatus(apps, recordsOf, openRecord),
    ),
    node('div', 'layout', list, detail),
    node(
      'small',
      'note',
      (skipped ? count(skipped, 'record') + ' omitted. ' : '') +
        'Read only · Verify shared text before acting on it.',
    ),
  )

  let results, terms, offset, current
  const trail = []
  const pageSize = 7
  function search() {
    const rule = query.value.trim() ? searchFor(query.value) : null
    terms = rule ? [rule.phrase, ...rule.terms] : []
    const matches = (...parts) => !rule || rule.matches(fold(parts.join(' ')))
    const shown = items.filter((item) => !kind.value || item.kind === kind.value)
    const eligible = (p) => !field.value || p.field === field.value
    results = []
    for (const item of shown) {
      const passages = item.passages.filter(
        (p) => eligible(p) && matches(p.text, p.field, p.anchor, p.authorId),
      )
      if (
        passages.length ||
        (!field.value &&
          matches(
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
          ))
      )
        results.push({
          item,
          passages,
          title: !!rule && !field.value && titleOnly(item.passages, rule.matches),
        })
    }
    const full = results.length
    const leads = []
    if (rule) {
      results.sort((a, b) => isOld(a.item) - isOld(b.item))
      const matched = new Set(results.map(({ item }) => item))
      for (const item of shown) {
        const lead =
          !matched.has(item) && partialMatch(rule, item.passages.filter(eligible))
        if (lead) leads.push({ item, passages: [lead.passage], lead })
      }
      leads.sort(
        (a, b) =>
          a.lead.missing.length - b.lead.missing.length ||
          b.lead.found.length - a.lead.found.length ||
          isOld(a.item) - isOld(b.item),
      )
      results.push(...(full ? leads.slice(0, besideLimit) : leads))
    }
    const partial = results.length - full
    reset.hidden = !terms.length && !field.value && !kind.value
    summary.textContent = [
      (full || !partial) && count(full, 'result'),
      partial && partial + ' partial match' + (partial === 1 ? '' : 'es'),
    ]
      .filter(Boolean)
      .join(' · ')
    warning.replaceChildren()
    page(0)
  }

  function page(start) {
    trail.length = 0
    offset = start
    current = results[offset]
    root.classList.remove('mx-open')
    rows.replaceChildren()
    pager.replaceChildren()
    detail.replaceChildren()
    if (!current) {
      rows.append(
        node(
          'p',
          'empty',
          items.length
            ? 'No matching resources' +
                (terms.length > 1 ? ' for ' + terms.slice(1).join(', ') : '') +
                (terms.length > 1
                  ? '. ' + nothingFound + ' You can also clear the filters.'
                  : '. Try a shorter phrase or clear the filters.')
            : 'No resources are available in this snapshot.',
        ),
      )
      return
    }
    const end = Math.min(results.length, start + pageSize)
    for (const result of results.slice(start, end)) {
      const { item, passages, lead, title } = result
      const p = passages.find((entry) => entry.text !== item.title)
      const row = button(
        node('span', 'kind', item.kind),
        () => {
          trail.length = 0
          open(result)
        },
        'result',
      )
      row.append(node('strong', '', item.title))
      if (appOf(item)?.status === 'disconnected')
        row.append(node('span', 'snippet', 'App disconnected'))
      if (item.observation?.status === 'superseded')
        row.append(node('span', 'snippet', 'Superseded'))
      if (item.heldBack) row.append(node('span', 'snippet', 'Partly held back'))
      if (p) row.append(node('span', 'snippet', preview(p.text, terms)))
      if (title) row.append(node('span', 'snippet', 'Only the title matches'))
      if (lead) row.append(node('span', 'snippet', coverage(lead)))
      rows.append(row)
      result.row = row
    }
    function change(next) {
      page(next)
      focus(current.row)
    }
    if (start) pager.append(button('Previous', () => change(start - pageSize)))
    if (end < results.length) pager.append(button('Next', () => change(end)))
    open(current, false)
  }

  // The snapshot has no trace of a passage that the owner's choice holds back.
  // Ask about the one citation that the reader already has.
  async function explain(token) {
    warning.textContent = 'Checking this citation…'
    let found
    try {
      found = await ask(token)
    } catch {
      if (citation.value.trim() === token)
        warning.textContent = 'Could not check this citation. Try again.'
      return
    }
    if (citation.value.trim() !== token) return
    if (!found) {
      warning.textContent = notHere
      return
    }
    const target = byId.get(found.id)
    warning.replaceChildren(
      ownersChoice(found.heldBack) +
        ' holds back this passage (' +
        found.heldBack.fields.join(', ') +
        '), so its words are not shown. The citation itself is good.',
      ...(target ? [openRecord(target.id, target.title)] : []),
    )
  }
  function resolve() {
    const token = citation.value.trim()
    if (current?.exact) page(offset)
    let hit
    if (token) {
      for (const item of items) {
        for (const passage of item.passages) {
          if (passage.citation !== token) continue
          if (hit) {
            warning.textContent = 'Ambiguous citation in this snapshot.'
            return
          }
          hit = { item, passages: [passage], exact: true }
        }
      }
    }
    if (!hit) {
      if (token && ask) return explain(token)
      warning.textContent = token ? notHere : 'Paste a citation first.'
      return
    }
    citation.value = ''
    warning.replaceChildren()
    lookup.open = false
    trail.length = 0
    open(hit)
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
    for (const entry of results.slice(offset, offset + pageSize))
      entry.row.setAttribute('aria-current', String(entry.item === item))
    const heading = node('h3', '', item.title)
    heading.tabIndex = -1
    const actions = node('div', 'actions', button('← Results', backToList, 'return'))
    if (trail.length) actions.append(button('← Back', () => open(trail.pop())))
    actions.append(node('span', 'kind', item.kind))
    detail.replaceChildren(actions, heading)
    if (item.speaker) detail.append(node('small', '', 'Message from · ' + item.speaker))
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
    if (lead) detail.append(node('small', 'coverage', coverage(lead)))
    const info = provenance(item)
    detail.append(info)
    function goTo(label, target) {
      return button(label, () => {
        trail.push(result)
        open({ item: target, passages: [] })
      })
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
              : ''),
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
    if (item.relations.length) {
      const links = node('div', 'links')
      for (const edge of item.relations) {
        const target = linked(edge)
        if (target) links.append(goTo(edge.kind + ' → ' + target.title, target))
        else links.append(node('small', '', edge.kind + ' · unavailable or changed'))
      }
      detail.append(links)
    }
    const backlinks = incoming.get(item.id)
    if (backlinks) {
      const links = node('div', 'links')
      const disclosure = node(
        'details',
        '',
        node('summary', '', 'Linked from (' + backlinks.length + ')'),
        links,
      )
      function more(start = 0) {
        const next = start + 10
        for (const { item: other, kind } of backlinks.slice(start, next))
          links.append(goTo(other.title + ' · ' + kind, other))
        if (next < backlinks.length) {
          const show = button('Show more', () => {
            show.remove()
            more(next)
            focus(links.children[next])
          })
          links.append(show)
        }
      }
      disclosure.ontoggle = () => {
        if (disclosure.open && !links.childElementCount) more()
      }
      detail.append(disclosure)
    }

    let target
    const selected = new Set(exact || terms.length || field.value ? passages : [])
    for (const p of item.passages) {
      // Keep the heading citable without repeating it above every result.
      // Exact lookups and field matches still reveal the selected passage.
      if (p.text === item.title && !p.authorId && !selected.has(p)) {
        if (p.citation)
          info.append(node('div', 'anchor', p.field, ' · ', p.anchor), copyControl(p))
        continue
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
      if (p.authorId) part.append(node('small', '', 'Source author · ' + p.authorId))
      if (p.citation) part.append(copyControl(p))
      if (selected.has(p)) {
        part.classList.add('mx-selected')
        part.tabIndex = -1
        target ??= part
        if (exact) part.prepend(node('strong', 'match', 'Exact citation'))
      }
      detail.append(part)
    }
    if (!item.passages.length && !item.heldBack)
      detail.append(node('small', '', 'No passages available.'))
    if (navigate) focus(target ?? heading)
    else detail.scrollTop = 0
  }

  query.oninput = kind.onchange = field.onchange = search
  search()
  if (record && byId.has(record)) show(record)
  else if (record)
    detail.replaceChildren(node('small', '', 'That record can’t be read here now.'))
  return root
}
