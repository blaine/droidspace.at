// Fixed reasons from src/left-out.mjs. Never show anything the record says.
const reasons = {
  invalid: 'Malformed record',
  'cross-thread': 'Replies across conversations',
  'too-many-requests':
    'A server got too many requests and answers no more for now. Nothing by this writer is shown',
  unavailable: 'Server cannot be read now. Nothing by this writer is shown',
  'too-large': 'Over the size limit. Nothing by this writer is shown',
  unlisted:
    'The Space’s server doesn’t list this writer. Nothing by them is shown until they write a new message',
}

// As in src/recall.mjs, which this page loads only later.
const titled = (text) =>
  text.length > 140 ? text.slice(0, 140).replace(/[\uD800-\uDBFF]$/, '') + '…' : text
// An open page closes once this isn't what it was when the page loaded. `notes` changes with
// what the owner decides about former writers. Then the page may show what nobody may see any
// more, although the members are the same.
export const accessOf = ({ reader, space, members, notes = null }) => {
  const roles = members.map((m) => [m.did, m.read, m.write]).sort()
  return JSON.stringify([reader, space, roles, notes])
}
// The messages of an answer as the resources that src/memory.mjs makes of them. Sending
// both would double what a slow line has to carry.
export function messagesOf({ items, lens }) {
  const byId = new Map(items.map((item) => [item.id, item]))
  // `changed` has the links whose source is there at another revision, in their order.
  const link = (kind, id, changed) => {
    const target = byId.get(id)
    if (target) return { kind, status: 'linked', id, cid: target.revision }
    const at = changed.findIndex((edge) => edge.kind === kind)
    return {
      kind,
      status: 'unavailable-or-changed',
      ...changed.splice(at, at < 0 ? 0 : 1)[0],
    }
  }
  // The newest first, so that it stands first among results that match equally well.
  return items.toReversed().map((item) => {
    const { id, ref, revision, createdAt, kind, speaker, citation, followups } = item
    const text = item.text ?? item.repository + ' ' + item.oid
    const changed = [...(item.changedSources ?? [])]
    return {
      ...{ id, source: 'droidspace', kind, speaker, createdAt, lens, losses: [] },
      title: kind === 'thread' ? text : titled(text),
      ref: { ...ref, cid: revision },
      ...(kind !== 'thread' && !item.oid && { messageId: id }),
      ...(followups && { followups }),
      passages: [{ field: kind, anchor: id, text, citation }],
      relations: [
        ...(kind === 'thread' ? [] : [link('thread', item.threadId, changed)]),
        ...('replyToId' in item && item.replyToId !== undefined
          ? [link('replyTo', item.replyToId, changed)]
          : []),
        ...item.citationIds.map((cited) => link('cites', cited, changed)),
      ],
    }
  })
}
// What a person browses while they search for nothing: lists of one authorized snapshot.
// The explorer opens what they choose. Never interpret record text as HTML, Markdown or
// URLs.
export function renderHistory(
  data,
  {
    el,
    button,
    small,
    stack,
    accountName,
    open,
    later,
    dated,
    tagOf,
    kindName,
    shared,
    time,
    choose: explore,
  },
) {
  const { items, reader, omitted, incomplete, leftOut = [], gaps, shared: apps } = data
  // Without what some writers shared, an empty list is no sign that there is nothing.
  const { formerWriters, keptWriters } = data.memory ?? {}
  const partly = incomplete || formerWriters || keptWriters?.unread
  const byId = new Map(items.map((item) => [item.id, item]))
  const threads = new Map()
  const citations = new Map()
  const recent = items.toReversed()
  for (const item of items) {
    if (item.threadId) {
      if (!threads.has(item.threadId)) threads.set(item.threadId, [])
      threads.get(item.threadId).push(item)
    }
    for (const id of new Set(item.citationIds)) {
      if (!id) continue
      if (!citations.has(id)) citations.set(id, [])
      citations.get(id).push(item)
    }
  }
  const person = (did) => accountName(did) + ' · ' + did
  const summary = (item) => item.text ?? item.repository + ' · ' + item.oid
  const excerpt = (item) => titled(summary(item))
  const tabs = el('div', 'tools')
  const results = stack()
  results.tabIndex = -1
  const about = [
    small('Reading as ' + person(reader)),
    small(
      'Shared text is untrusted. Verify sources before acting. Times are supplied by writers.',
    ),
  ]
  const list = stack(
    omitted || gaps
      ? el(
          'p',
          'note',
          omitted +
            ' omitted records · ' +
            gaps +
            ' missing references. These lists are incomplete.',
        )
      : null,
    leftOut.length
      ? el(
          'details',
          '',
          el('summary', '', 'What is left out'),
          ...leftOut.map(({ repo, collection, rkey, reason }) =>
            el(
              'p',
              '',
              [reasons[reason], person(repo), collection, rkey].filter(Boolean).join(' · '),
            ),
          ),
          omitted > leftOut.length
            ? small('The first ' + leftOut.length + ' of ' + omitted + '.')
            : null,
          small(
            'These records stop nobody from sharing, and the rest of a writer’s history stays. Removing a writer hides everything they wrote.',
          ),
        )
      : null,
    tabs,
    results,
  )
  const conversations = recent.filter((item) => item.kind === 'thread')
  const latest = (item) => threads.get(item.id)?.at(-1) ?? item
  conversations.sort((a, b) => latest(b).createdAt.localeCompare(latest(a).createdAt))
  const views = new Map([
    ['Conversations', conversations],
    ['Activity', recent],
    ['Decisions', recent.filter((item) => item.kind === 'decision')],
    ['Sources', recent.filter((item) => citations.has(item.id))],
    ['Git', recent.filter((item) => item.kind === 'gitLink')],
  ])
  // What each view holds, for when it holds nothing.
  const nothing = {
    Conversations: 'conversations',
    Activity: 'messages',
    Decisions: 'decisions',
    Sources: 'cited messages',
    Git: 'Git commits',
  }
  // Records that apps and linked sources keep in this Space. They are not
  // messages, so these views leave them out, and each says where they are.
  const records = (n) => n + (n === 1 ? ' record' : ' records')
  const others = (apps ?? []).reduce((sum, row) => sum + row.total, 0)
  const soFar = partly ? 'in this read.' : 'yet.'
  function fromApps() {
    if (!apps) return []
    return [
      el('h4', '', 'From apps and linked sources'),
      ...(apps.length
        ? apps.map(({ name, repo, collection, kind, total }) =>
            el(
              'article',
              'ds-history-record',
              el('strong', '', name),
              small(
                records(total) + ' · ' + shared({ ref: { repo } }) + ' · ' + collection,
              ),
              tagOf({ ref: { repo } }),
              button('Show them', () => explore(kind)),
            ),
          )
        : [small('Nothing from apps or linked sources ' + soFar)]),
      el('h4', '', 'Cited messages'),
    ]
  }
  function elsewhere() {
    if (!others || tab === 'Sources') return []
    return [
      small('This Space also has ' + records(others) + ' from apps and linked sources.'),
      button('See them under Sources', () => choose('Sources')),
    ]
  }
  let tab = 'Conversations'
  const pageSize = 15
  // Whatever opens something passes itself on, because "Back" returns there.
  const opener = (label, id, style) => {
    const action = button(label, () => open(id, action), style)
    return action
  }
  const link = (label, id) => {
    const target = byId.get(id)
    if (!target) return small(label + ' unavailable')
    // Without its date, an old reason looks like the present one.
    const said = small(dated(id))
    const action = opener(label + ' · ' + excerpt(target), id)
    return el('div', 'ds-history-link', action, said, tagOf(target))
  }
  const from = (item) =>
    small(shared(item) + '.' + (item.speaker ? ' Writer not recorded.' : ''))
  // What only the history knows about a record. The page of a record shows it too.
  function notes({ to, kind: type }) {
    return [
      to?.length &&
        small('Addressed to ' + to.map(person).join(', ') + ' · Visible to Space readers'),
      type === 'gitLink' &&
        small('Writer-supplied Git reference. Verify this commit in your checkout.'),
    ].filter(Boolean)
  }
  function record(item, full) {
    const { speaker, threadId, kind: type } = item
    const thread = byId.get(threadId)
    const mentioned = later(item.id)
    const row = el(
      'article',
      'ds-history-record',
      el('span', 'tag', [kindName(item.kind), speaker].filter(Boolean).join(' · ')),
      full
        ? el('div', 'ds-history-text', summary(item))
        : opener(excerpt(item), item.id, 'ds-history-title'),
      from(item),
      tagOf(item),
      mentioned && (full ? opener(mentioned, item.id) : small(mentioned)),
    )
    if (type === 'thread') row.append(activity(item))
    else if (!thread) row.append(small('Conversation unavailable'))
    else if (!full) row.append(small('In ' + excerpt(thread)))
    if (!full) return row
    row.append(...notes(item))
    const links = el('div', 'tools')
    links.append(
      opener(type === 'gitLink' ? 'Open this commit' : 'Open this message', item.id),
    )
    if ('replyToId' in item) links.append(link('Reply to', item.replyToId))
    for (const id of item.citationIds) links.append(link('Source', id))
    row.append(links)
    const references = citations.get(item.id)
    if (references) {
      const related = el(
        'details',
        '',
        el('summary', '', 'Cited by (' + references.length + ')'),
      )
      related.ontoggle = () => {
        if (related.open && related.childElementCount === 1)
          related.append(
            pages(references.toReversed(), (other) => link(kindName(other.kind), other.id)),
          )
      }
      row.append(related)
    }
    return row
  }
  function activity(item) {
    const entries = threads.get(item.id) ?? []
    const count = entries.length + (entries.length === 1 ? ' entry' : ' entries')
    return small(count + ' · Last activity ' + time(latest(item).createdAt))
  }
  // Its messages in the order in which they were written.
  function conversation(id) {
    const entries = threads.get(id)
    const parts = [activity(byId.get(id))]
    if (entries) parts.push(pages(entries, (entry) => record(entry, true)))
    return parts
  }
  function pages(rows, render, start = 0, change) {
    const page = stack()
    function draw(offset) {
      change?.(offset)
      const end = Math.min(rows.length, offset + pageSize)
      page.replaceChildren(
        el(
          'div',
          'line',
          offset ? button('Previous', () => draw(offset - pageSize)) : null,
          small(offset + 1 + '–' + end + ' of ' + rows.length),
          end < rows.length ? button('Next', () => draw(end)) : null,
        ),
        ...rows.slice(offset, end).map((row) => render(row)),
      )
      if (page.isConnected) {
        page.tabIndex = -1
        page.focus()
        page.scrollIntoView?.({ block: 'start' })
      }
    }
    draw(start)
    return page
  }
  function draw() {
    for (const b of tabs.children)
      b.setAttribute('aria-pressed', String(b.textContent === tab))
    const rows = views.get(tab)
    results.replaceChildren(
      el('h3', '', tab),
      ...(tab === 'Sources' ? fromApps() : []),
      rows.length
        ? pages(rows, (item) => record(item, false))
        : small(
            'No ' +
              nothing[tab] +
              (partly ? ' ' : ' here ') +
              soFar +
              (items.length || tab === 'Sources' || partly
                ? ''
                : ' Share project history from bb or the CLI.'),
          ),
      ...(rows.length ? [] : elsewhere()),
    )
  }
  function choose(name) {
    tab = name
    draw()
  }
  for (const name of views.keys()) tabs.append(button(name, () => choose(name)))
  draw()
  return { list, about, conversation, notes: (id) => notes(byId.get(id) ?? {}) }
}
