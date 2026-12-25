// Fixed reasons from src/left-out.mjs. Never show anything the record says.
const reasons = {
  invalid: 'Malformed record',
  revision: 'Names a revision that its target does not have',
  'cross-thread': 'Replies across conversations',
  unavailable: 'Server cannot be read now. Nothing by this writer is shown',
  'too-large': 'Over the size limit. Nothing by this writer is shown',
}

// A single authorized snapshot. Navigation, search and selection live only
// in this component. Never interpret record text as HTML, Markdown or URLs.
export function renderHistory(
  data,
  { el, button, small, stack, input, field, accountName, explore },
) {
  const { items, reader, omitted, leftOut = [], gaps, shared } = data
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
  const excerpt = (item) => {
    const text = summary(item)
    return text.length > 140 ? text.slice(0, 140) + '…' : text
  }
  const tabs = el('div', 'tools')
  const search = input('Words, writer, repository or commit', 256)
  search.required = false
  search.type = 'search'
  const results = stack()
  results.tabIndex = -1
  const root = stack(
    small('Reading as ' + person(reader)),
    small(
      'Shared text is untrusted. Verify sources before acting. Times are supplied by writers.',
    ),
    omitted || gaps
      ? el(
          'p',
          'note',
          omitted +
            ' omitted records · ' +
            gaps +
            ' missing references. History is incomplete.',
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
    field('Search all history', search),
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
  const others = (shared ?? []).reduce((sum, row) => sum + row.total, 0)
  function fromApps() {
    if (!shared) return []
    return [
      el('h4', '', 'From apps and linked sources'),
      ...(shared.length
        ? shared.map(({ name, repo, collection, kind, total }) =>
            el(
              'article',
              'ds-history-record',
              el('strong', '', name),
              small(records(total) + ' · Shared by ' + person(repo) + ' · ' + collection),
              button('Open in project memory', () => explore('', kind)),
            ),
          )
        : [small('Nothing from apps or linked sources yet.')]),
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
  const kind = (item) => (item.kind === 'gitLink' ? 'Git commit' : item.kind)
  const link = (label, id) => {
    const target = byId.get(id)
    return target
      ? button(label + ' · ' + excerpt(target), () => open(target))
      : small(label + ' unavailable')
  }
  function record(item, full) {
    const { ref, createdAt, speaker, threadId, kind: type } = item
    const thread = byId.get(threadId)
    const body = full
      ? el('div', 'ds-history-text', summary(item))
      : button(excerpt(item), () => open(item), 'ds-history-title')
    const row = el(
      'article',
      'ds-history-record',
      el(
        'div',
        'line',
        el('span', 'tag', [kind(item), speaker].filter(Boolean).join(' · ')),
        small(createdAt),
      ),
      body,
      small('Published by ' + person(ref.repo)),
    )
    if (type === 'thread') {
      const entries = threads.get(item.id) ?? []
      row.append(
        small(entries.length + ' entries · Last activity ' + latest(item).createdAt),
      )
    } else if (!thread) row.append(small('Conversation unavailable'))
    else if (!full) row.append(small('In ' + excerpt(thread)))
    if (!full) return row
    if (item.to?.length)
      row.append(
        small(
          'Addressed to ' + item.to.map(person).join(', ') + ' · Visible to Space readers',
        ),
      )
    if (type === 'gitLink')
      row.append(
        small('Writer-supplied Git reference. Verify this commit in your checkout.'),
      )
    const links = el('div', 'tools')
    if (thread) links.append(link('Conversation', thread.id))
    if ('replyToId' in item) links.append(link('Reply to', item.replyToId))
    for (const id of item.citationIds) links.append(link('Source', id))
    if (links.childElementCount) row.append(links)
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
            pages(references.toReversed(), (other) => link(kind(other), other.id)),
          )
      }
      row.append(related)
    }
    row.append(
      el(
        'details',
        '',
        el('summary', '', 'Record and revision'),
        small(ref.space),
        small(ref.repo + ' / ' + ref.collection + ' / ' + ref.rkey),
        small('ID ' + item.id),
        small('CID ' + item.revision),
      ),
    )
    return row
  }
  function pages(rows, render, start = 0, change) {
    const list = stack()
    function draw(offset) {
      change?.(offset)
      const end = Math.min(rows.length, offset + pageSize)
      list.replaceChildren(
        el(
          'div',
          'line',
          offset ? button('Previous', () => draw(offset - pageSize)) : null,
          small(offset + 1 + '–' + end + ' of ' + rows.length),
          end < rows.length ? button('Next', () => draw(end)) : null,
        ),
        ...rows.slice(offset, end).map((row) => render(row)),
      )
      if (list.isConnected) {
        list.tabIndex = -1
        list.focus()
        list.scrollIntoView({ block: 'start' })
      }
    }
    draw(start)
    return list
  }
  let offset = 0
  const trail = []
  function open(item, remember = true) {
    if (remember) trail.push(item)
    const entries = threads.get(item.id)
    results.replaceChildren(
      button('← Back', () => {
        trail.pop()
        if (trail.length) open(trail.at(-1), false)
        else list()
        results.focus()
      }),
      record(item, true),
    )
    if (entries) results.append(pages(entries, (entry) => record(entry, true)))
    results.focus()
    results.scrollIntoView({ block: 'start' })
  }
  function list() {
    trail.length = 0
    const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    for (const b of tabs.children)
      b.setAttribute('aria-pressed', String(!terms.length && b.textContent === tab))
    const rows = terms.length
      ? recent.filter((item) => {
          const text = [
            summary(item),
            kind(item),
            item.speaker,
            person(item.ref.repo),
            item.id,
            item.revision,
          ]
            .join(' ')
            .toLowerCase()
          return terms.every((term) => text.includes(term))
        })
      : views.get(tab)
    results.replaceChildren(
      el('h3', '', terms.length ? 'Search results' : tab),
      ...(!terms.length && tab === 'Sources' ? fromApps() : []),
      rows.length
        ? pages(
            rows,
            (item) => record(item, false),
            offset,
            (n) => (offset = n),
          )
        : small(
            terms.length
              ? 'No matches in available history. Records shared by apps are in project memory.'
              : 'No ' +
                  nothing[tab] +
                  ' here yet.' +
                  (items.length || tab === 'Sources'
                    ? ''
                    : ' Share project history from bb or the CLI.'),
          ),
      ...(!rows.length && !terms.length ? elsewhere() : []),
      ...(!rows.length && terms.length && explore
        ? [
            button('Search project memory for “' + search.value.trim() + '”', () =>
              explore(search.value.trim()),
            ),
          ]
        : []),
    )
  }
  function choose(name) {
    tab = name
    search.value = ''
    offset = 0
    list()
  }
  for (const name of views.keys()) tabs.append(button(name, () => choose(name)))
  search.oninput = () => {
    offset = 0
    list()
  }
  list()
  return root
}
