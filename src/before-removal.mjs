// What nobody can read any more, once the owner takes away an account's write access. This is
// for the review before that. It never judges what matters, changes nothing, and must not
// stop the owner: whoever fills up a Space has to go too.
import { noneOf } from './left-out.mjs'
import { memory } from './memory.mjs'
import { answering, citing, laterMessages, opening } from './recall.mjs'

const listed = 10
const below = 3
const visits = 50
const some = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const linked = (r, kind) =>
  r.relations.filter((e) => e.kind === kind && e.status === 'linked').map((e) => e.id)

// All words of the review stand here. The command and the console show the same.
const words = {
  again:
    "Giving this account write access again doesn't undo this at once. Its records come back only after it shares something new.",
  incomplete:
    "This count is incomplete, because some accounts can't be read now. More can disappear.",
  unknown:
    "We can't tell now what would disappear. You can still go on, or try again later.",
  // `alone` if no kind goes either.
  none: (alone) =>
    `Nothing that this account shared is shown here now${alone ? ', so no records disappear' : ''}.`,
  records: (n, partly) =>
    `${partly ? 'At least ' : ''}${some(n, 'record disappears', 'records disappear')} for everybody, you too. ` +
    (n === 1
      ? "It isn't deleted: it stays with this account."
      : "They aren't deleted: they stay with this account."),
  // Some of these are still listed then, but without their words, so it says "readable".
  // Another offer keeps what others shared, never what this account shared.
  mapping: (kinds, others, partly) =>
    `${noneOf(kinds, 'will be', "won't be")} readable here any more, whoever shared them, because the rules for reading them come from this account. ` +
    (others === 0
      ? 'No other account has shared any here. For new ones, install the app from an offer by somebody who can write.'
      : (others
          ? `That includes ${partly ? 'at least ' : ''}${some(others, 'record')} from ${others === 1 ? 'another account. To keep it' : 'other accounts. To keep those'}`
          : 'To keep those from other accounts') +
        ' readable, first let somebody who will still have write access offer the app, and install it again from that offer.'),
  stay: 'Decisions that other accounts shared stay.',
  // No number here. An older decision behind the one that a message is about loses it too.
  pairs: 'Decisions that stay, but lose messages about them',
  // With this line, fresh readers noticed a decision that the second text changes. Without
  // it, most didn't. So measure again before changing it.
  compare: (n) =>
    `Read ${n === 1 ? 'this' : 'each'} pair. If the second text changes the first, people will only see the first.`,
  through: 'about it through another message',
  others: (n) =>
    `It is about ${n} more ${n === 1 ? 'decision that stays' : 'decisions that stay'}.`,
  more: (n, alone, partly) =>
    `and ${some(n, 'more message')} about decisions that stay` +
    (alone
      ? '. With at least one of these decisions, ' +
        (partly
          ? "we can't tell whether a later message stays."
          : 'no later message is shown after that.')
      : ''),
  // A question, an app's record or a message in the same conversation can still say
  // something about the decision. So this speaks only of later messages.
  after: (n, more, partly) => {
    if (!n)
      return partly
        ? "We can't tell whether a later message about it stays."
        : 'After that, no later message is shown with this decision.'
    const least = more || partly ? 'At least ' : ''
    const stays = `${least}${some(n, 'later message')} about it ${n === 1 ? 'stays' : 'stay'}.`
    return stays + (partly ? " We can't tell whether there are more." : '')
  },
  unfollowed: (n) =>
    `${some(n, 'message')} of this account ${n === 1 ? 'cites' : 'cite'} too many others to follow, so we can't tell whether ${n === 1 ? 'it is' : 'they are'} about another account's decision too.`,
  conversations: (n) =>
    `${some(n, 'conversation')} that this account started ${n === 1 ? 'has' : 'have'} messages from other accounts. Search still finds those messages, but the ${n === 1 ? 'conversation' : 'conversations'} can't be opened any more.`,
  decisions: (n) => some(n, 'decision disappears', 'decisions disappear'),
}

// The nearest decisions of other accounts that this message is about. Like the list under
// an opened message, it follows citations, and ends if messages cite each other. All that
// the message itself cites counts, or it could hide a correction behind other citations.
// `more` says that the limit for the steps after that was reached.
function about(message, did, messages) {
  const seen = new Set([message.id])
  const found = []
  let through = false
  let more = false
  let left = visits
  for (let from = [message]; from.length; through = true) {
    const next = []
    for (const id of from.flatMap((r) => linked(r, 'cites'))) {
      if (seen.has(id) || !messages.has(id)) continue
      if (through && !left) {
        more = true
        break
      }
      if (through) left--
      seen.add(id)
      const other = messages.get(id)
      if (other.kind === 'decision' && other.ref.repo !== did) found.push(other)
      else if (answering.includes(other.kind)) next.push(other)
    }
    if (found.length) return { found, through }
    from = next
  }
  return { found, through, more }
}

// How many later messages about a decision are left without this account, counted as on the
// page of a decision, and over all of them. What only its messages lead to isn't shown there.
// `alone` says that none is. It follows nothing, so it's quick enough for every decision.
function remaining(messages, did) {
  const staying = [...messages.values()].filter((r) => r.ref.repo !== did)
  const index = new Map(staying.map(({ id, createdAt }) => [id, { id, createdAt }]))
  for (const [id, later] of citing(staying, (r) => linked(r, 'cites')))
    index.get(id).followups = { total: later.length, items: later }
  return {
    alone: ({ id }) => !index.get(id).followups.items.some((later) => later.id !== id),
    left: ({ id }) => {
      const { after, more } = laterMessages(index.get(id), index)
      return [after.length, more]
    },
  }
}

// Each decision that stays, and below it the messages about it that go. First those that
// nothing is left to say about, because an old rule then looks undisputed.
function pairsOf(mentions, { alone, left }, { row, incomplete }) {
  // Their messages also come first if there are too many, or a new one could hide them.
  const [first, last] = [[], []]
  for (const mention of mentions) (mention.found.some(alone) ? first : last).push(mention)
  const chosen = new Set([...first, ...last].slice(0, listed))
  const pairs = new Map()
  for (const { r, found, through } of mentions.filter((m) => chosen.has(m))) {
    const others = found.length - below
    const shown = found.toSorted((a, b) => alone(b) - alone(a)).slice(0, below)
    for (const d of shown) {
      if (!pairs.has(d)) {
        const after = words.after(...left(d), incomplete)
        pairs.set(d, { stays: row(d), disappears: [], after })
      }
      pairs.get(d).disappears.push({
        ...row(r),
        ...(through && { through: words.through }),
        ...(others > 0 && { others: words.others(others) }),
      })
    }
  }
  // Sorting keeps the order of the newest message in each.
  const items = [...pairs].sort(([a], [b]) => alone(b) - alone(a)).map(([, pair]) => pair)
  const rest = mentions.length - listed
  return {
    total: mentions.length,
    heading: words.pairs,
    about: words.compare(items.flatMap((pair) => pair.disappears).length),
    items,
    ...(rest > 0 && { more: words.more(rest, first.length > listed, incomplete) }),
  }
}

function hidden({ resources, catalog, apps, incomplete }, did, whole) {
  const lost = resources.filter((r) => r.ref.repo === did)
  // Without its records, a count would be wrong, and so would "none".
  const unread =
    incomplete &&
    (incomplete.total || incomplete.writers.some((writer) => writer.repo === did)) &&
    !lost.length
  const said = (r) => {
    const text = r.passages[0].text
    return whole ? text : opening(text).text
  }
  const titles = new Map(resources.map((r) => [r.id, r]))
  const row = (r) => {
    const conversation = titles.get(linked(r, 'thread')[0])?.title
    const { id, kind, createdAt } = r
    const about = { id, kind, ...(conversation && { conversation }), createdAt }
    return { ...about, text: said(r), sharedBy: r.ref.repo }
  }
  const isMessage = (r) => r.source === 'droidspace' && r.messageId
  const messages = new Map(resources.filter(isMessage).map((r) => [r.id, r]))
  const own = lost
    .filter(isMessage)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
  const followed = own
    .filter((r) => answering.includes(r.kind))
    .map((r) => ({ r, ...about(r, did, messages) }))
  const unfollowed = followed.filter(({ more }) => more).length
  const mentions = followed.filter(({ found }) => found.length)
  const decisions = own.filter((r) => r.kind === 'decision')
  const stay = [...messages.values()].some(
    (r) => r.kind === 'decision' && r.ref.repo !== did,
  )
  // Without the offer of its app, nobody sees the words of a kind, with any mapping. An
  // offer without a name is gone already, so they are held back now too.
  const provided = new Set(
    apps
      .filter((app) => app.publisher === did && (app.name !== null || unread))
      .map((app) => app.collection.toLowerCase()),
  )
  const provides = (kind) => provided.has(kind.toLowerCase())
  // A mapping that can't be read now hides its kind already, and whose it is stays known.
  // Once it can be read again, the kind still needs the offer.
  const kinds = catalog.entries
    .filter((e) => e.publisher === did || provides(e.collection))
    .filter(
      (e) =>
        e.status === 'enabled' ||
        (e.status === 'unavailable' && (e.publisher === did ? unread : incomplete)),
    )
    .map((e) => e.collection)
  // Without the mapping, a record is gone. Without the offer, it only has no words.
  const loses = (r) =>
    r.lens.publisher === did || (provides(r.ref.collection) && r.passages.length > 0)
  const theirs = resources.filter(
    (r) => r.lens?.origin === 'project' && r.ref.repo !== did && loses(r),
  ).length
  // None isn't sure while an account can't be read.
  const others = theirs || !incomplete ? theirs : undefined
  // Without its beginning, a conversation isn't listed and can't be opened.
  const started = new Set(lost.filter((r) => r.kind === 'thread').map((r) => r.id))
  const joined = new Set(
    [...messages.values()]
      .filter((r) => r.ref.repo !== did)
      .flatMap((r) => linked(r, 'thread'))
      .filter((id) => started.has(id)),
  ).size
  return {
    ...(incomplete &&
      !unread &&
      (lost.length || kinds.length) && { incomplete: words.incomplete }),
    ...(unread ? {} : { total: lost.length }),
    about: unread
      ? words.unknown
      : lost.length
        ? words.records(lost.length, incomplete)
        : words.none(!kinds.length),
    ...(lost.length && stay && { stay: words.stay }),
    ...(kinds.length && {
      mapping: {
        kinds,
        ...(others !== undefined && { others }),
        about: words.mapping(kinds, others, incomplete),
      },
    }),
    ...(mentions.length && {
      pairs: pairsOf(mentions, remaining(messages, did), { row, incomplete }),
    }),
    ...(unfollowed && { unfollowed: words.unfollowed(unfollowed) }),
    ...(decisions.length && {
      decisions: {
        total: decisions.length,
        heading: words.decisions(decisions.length),
        items: decisions.slice(0, listed).map(row),
      },
    }),
    ...(joined && {
      conversations: { total: joined, about: words.conversations(joined) },
    }),
    ...((unread || lost.length || kinds.length) && { again: words.again }),
  }
}

/**
 * The project as everybody reads it, so without a local mapping. `whole` gives the texts
 * uncut, for a page that folds them.
 */
export async function beforeRemoval(project, space, did, whole = false) {
  try {
    return hidden(await memory(project, space), did, whole)
  } catch {
    return { about: words.unknown, again: words.again }
  }
}
