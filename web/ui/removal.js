// The part of a review that says what nobody sees any more. All sentences come from the
// server, the same as in the command. Nothing here is read as markup.
const short = 160
const dateOf = (time) =>
  Number.isNaN(Date.parse(time))
    ? null
    : new Date(time).toLocaleDateString(undefined, { dateStyle: 'long' })
// The line that says "goes on" takes room too, so a few words more stand there at once.
const spare = 80
const start = (text) => {
  const all = text.trim()
  const [first] = all.split('\n')
  const cut = first.slice(0, short)
  const rest = all.slice(cut.length).trim()
  if (rest.length <= spare && rest.split('\n').length <= 2) return all
  return cut.trimEnd().toWellFormed() + '…'
}
/** Shows at the buttons of a long review that more follows below, until its end. */
export function showRest(dialog, actions, { el }) {
  const sign = el('span', 'review-more', 'More below')
  sign.setAttribute('aria-hidden', 'true')
  actions.prepend(sign)
  const check = () => {
    const below = dialog.scrollHeight - dialog.clientHeight - dialog.scrollTop
    actions.toggleAttribute('data-more', below > 4)
  }
  const closed = new AbortController()
  const { signal } = closed
  // A window that changes, and a long message that somebody opens.
  const sizes = new ResizeObserver(check)
  sizes.observe(dialog)
  sizes.observe(dialog.firstElementChild)
  dialog.addEventListener('scroll', check, { signal, passive: true })
  dialog.addEventListener(
    'close',
    () => {
      sizes.disconnect()
      closed.abort()
    },
    { signal },
  )
  check()
  // Who hears the page begins below the text and doesn't get the sign. So the page's own
  // count and headings describe it, and the headings the button that confirms.
  const marks = [...dialog.querySelectorAll('.hides-count, h3')]
  marks.forEach((mark, i) => (mark.id = 'review-part-' + (i + 1)))
  const describe = (node, parts) => {
    if (parts.length)
      node.setAttribute('aria-describedby', parts.map((p) => p.id).join(' '))
    else node.removeAttribute('aria-describedby')
  }
  describe(dialog, marks)
  describe(
    actions.lastElementChild,
    marks.filter((mark) => mark.className !== 'hides-count'),
  )
}
/** What the button does, beside its name. */
export function hiding({ total, incomplete, mapping } = {}) {
  const all = (total ?? 0) + (mapping?.others ?? 0)
  if (!all) return ''
  const least = incomplete || total === undefined ? 'at least ' : ''
  return ` and hide ${least}${all} ${all === 1 ? 'record' : 'records'}`
}
export function renderHides(hides, { el, small, accountName }) {
  if (!hides) return []
  const { incomplete, about, stay, mapping, pairs, decisions, again } = hides
  const { unfollowed, conversations } = hides
  // A mark for the direction of writing in the words of others ends with them.
  const quote = (text) => el('bdi', '', text)
  const nameOf = (did) => {
    const name = accountName(did)
    return name === 'Handle unavailable' ? did : name
  }
  // The owner can read a long one here, without losing this page. A start can sound
  // harmless, so it says that there is more.
  function words(text) {
    const first = start(text)
    if (first === text.trim()) return el('div', 'hides-text', first)
    const more = el('span', 'hides-more', 'This message goes on. Read it to the end.')
    return el(
      'details',
      '',
      el('summary', '', quote(first), more),
      el('div', 'hides-text', text),
    )
  }
  function where({ createdAt, conversation }) {
    const date = dateOf(createdAt)
    if (!date && !conversation) return null
    const title = conversation ? [date ? ', in “' : 'in “', quote(conversation), '”'] : []
    return el('small', '', date, ...title)
  }
  const shared = ({ sharedBy, createdAt }) => {
    const date = dateOf(createdAt)
    return [quote(nameOf(sharedBy)), '’s account' + (date ? ' on ' + date : '')]
  }
  // What stays and what goes look the same. Only the words say which is which.
  const pair = ({ stays, disappears, after }) =>
    el(
      'article',
      'hides-pair',
      el(
        'small',
        '',
        el('strong', '', 'Stays'),
        ' · Decision, shared from ',
        ...shared(stays),
      ),
      words(stays.text),
      ...disappears.flatMap((item) => [
        el(
          'small',
          '',
          el('strong', '', 'Disappears'),
          ' · Shared from ',
          ...shared(item),
          ...(item.conversation ? [', in “', quote(item.conversation), '”'] : []),
          item.through ? ', ' + item.through : null,
        ),
        words(item.text),
        item.others ? small(item.others) : null,
      ]),
      el('p', 'hides-after', after),
    )
  const entry = (item) => el('li', '', words(item.text), where(item))
  return [
    incomplete && el('p', 'note', incomplete),
    el('p', 'hides-count', el('strong', '', about)),
    stay && el('p', '', stay),
    mapping && el('p', '', mapping.about),
    ...(pairs
      ? [
          el('h3', '', pairs.heading),
          el('p', 'hides-compare', pairs.about),
          ...pairs.items.map(pair),
          pairs.more && small(pairs.more),
        ]
      : []),
    unfollowed && el('p', '', unfollowed),
    ...(decisions
      ? [
          el('h3', '', decisions.heading),
          el('ul', 'hides-list', ...decisions.items.map(entry)),
          decisions.total > decisions.items.length &&
            small(`and ${decisions.total - decisions.items.length} more`),
        ]
      : []),
    conversations && el('p', '', conversations.about),
    again && el('p', '', again),
  ].filter(Boolean)
}
