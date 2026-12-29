// What nobody can read any more, once the owner takes away an account's write access. This is
// for the review before that. It never judges what matters, changes nothing, and must not
// stop the owner: whoever fills up a Space has to go too.
import { appNames, stopping } from './apps.mjs'
import { noneOf, recordsOf, silentWriters } from './left-out.mjs'
import { memoryAndState } from './memory.mjs'
import { answering, citing, laterMessages, opening } from './recall.mjs'

const listed = 10
const below = 3
const visits = 50
const some = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const linked = (r, kind) =>
  r.relations.filter((e) => e.kind === kind && e.status === 'linked').map((e) => e.id)

// All words of the review stand here. The command and the console show the same.
// Where an owner reviews an app. bb can't, so it names the page that can.
const manage = { page: 'Manage sources', bb: 'Manage sources in the web console' }
export const words = {
  again:
    "Giving this account write access again doesn't undo this at once. Its records come back only after it shares or changes something here.",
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
          : "no later message is shown once this account's records are hidden.")
      : ''),
  // A question, an app's record or a message in the same conversation can still say
  // something about the decision. So this speaks only of later messages.
  after: (n, more, partly) => {
    if (!n)
      return partly
        ? "We can't tell whether a later message about it stays."
        : "Once this account's records are hidden, no later message is shown with this decision."
    const least = more || partly ? 'At least ' : ''
    const stays = `${least}${some(n, 'later message')} about it ${n === 1 ? 'stays' : 'stay'}.`
    return stays + (partly ? " We can't tell whether there are more." : '')
  },
  unfollowed: (n) =>
    `${some(n, 'message')} of this account ${n === 1 ? 'cites' : 'cite'} too many others to follow, so we can't tell whether ${n === 1 ? 'it is' : 'they are'} about another account's decision too.`,
  conversations: (n) =>
    `${some(n, 'conversation')} that this account started ${n === 1 ? 'has' : 'have'} messages from other accounts. Search still finds those messages, but the ${n === 1 ? 'conversation' : 'conversations'} can't be opened any more.`,
  decisions: (n) => some(n, 'decision disappears', 'decisions disappear'),
  // Above `again`. A server that is restored from a backup can bring the records back, so
  // nothing here may say that there is no way, or only one.
  final: "You can't undo this yourself.",
  // What an owner has to do for the apps after any change of access, on a page or with a
  // command. An app is approved for the people who have access at the time, and it goes with
  // the account that runs it. Some may have been stopped before, so this never says that
  // they share now. `place` is where the owner reads this: the console's `page` or `bb`, and
  // otherwise a command.
  apps: {
    // This account's own come first. An owner who confirms at once can still do it afterwards.
    gone: (n, place) =>
      (n === 1
        ? "This account runs an app in this Space. After this change, the app can't share anything new. If you still need it, the same app has to be offered and run from another account that can write here, for example yours. Install it from that offer"
        : `This account runs ${n} apps in this Space. After this change, the apps can't share anything new. If you still need them, the same apps have to be offered and run from other accounts that can write here, for example yours. Install them from those offers`) +
      (place
        ? ` under ${manage[place]}, if possible before you confirm this change.`
        : ' with droidspace apps install, if possible before you approve this change.'),
    // `more` if they stand below others.
    again: (n, more, place) => {
      const one = n === 1
      const which = one
        ? more
          ? 'another app'
          : 'an app'
        : n + (more ? ' other apps' : ' apps')
      const how = place
        ? `open ${manage[place]} and choose “Review again…”`
        : 'droidspace apps list gives the command'
      return (
        `After this change, ${which} in this Space can't share anything new until you review ${one ? 'it' : 'each of them'} again: ${how}${one ? '' : ' for each'}. ` +
        `The same happens whenever you add or remove somebody or change their access. If you do more of that right now, review the ${one ? 'app' : 'apps'} once after the last change.`
      )
    },
    unknown: (place) =>
      "We can't check now whether there are apps in this Space. If there are, they can't share anything new after this change. After the change, look " +
      (place ? 'under ' + manage[place] : 'with droidspace apps list') +
      ' whether you have to review one again.',
  },
  stays: {
    // Without a number, it isn't certain.
    records: (n) =>
      (n === undefined
        ? 'Everything that this account shared stays'
        : n === 1
          ? 'The record that this account shared stays'
          : `The ${n} records that this account shared stay`) +
      ' readable for everyone who can read the Space, also people who join later. What it shares before you confirm is included.',
    // What the other choice does, on a page that shows it only when it is chosen.
    otherwise: (n) =>
      (n === undefined
        ? 'Everything that this account shared disappears'
        : n === 1
          ? 'The record disappears'
          : `The ${n} records disappear`) + ' for everybody, you too.',
    after:
      "This account can't add or correct anything after that, so if something is wrong, somebody else has to say so. It can take its records back at any time. You can still hide everything later.",
    older:
      'People with an older version of Droidspace see nothing that this account shared.',
    mapping: (kinds) =>
      `The rules for reading ${recordsOf(kinds)} come from this account. If it takes them back, nobody can read those any more, whoever shared them. To prevent that, let somebody who will still have write access offer the app, and install it again from that offer.`,
  },
  // Why the owner has no choice.
  why: {
    'no-agreement':
      'There is no agreement by this account that what it shared can stay readable, so all of it will be hidden. If you want to keep it, ask them to agree first. They can only do that while they can still share here.',
    unreadable:
      "This account's server doesn't answer now, so what it shared can't be kept readable. Try again later, or go on and hide all of it.",
    'sign-in':
      "Your sign-in can't store what stays readable. Sign in again first, or go on and hide all of it.",
    'too-large':
      'This account shared too much to keep it readable, so all of it will be hidden. If it first takes back what nobody needs, that can change.',
    unknown:
      "We can't check now whether what this account shared can stay readable. Try again later, or go on and hide all of it.",
    // Its sign-in can't replace a list from an earlier removal, which then applies again.
    older:
      "Your sign-in can't change what stays readable. Some of what this account shared was kept earlier and can stay readable. Sign in again first, or do this in the console.",
    // The same for somebody who is in the console.
    olderHere:
      "Some of what this account shared was kept readable earlier, and your sign-in can't change that. So it can still be readable after this change. To hide it too, sign out and sign in again first.",
  },
  // How they agree, only if that is what is missing. An agent may read the one for the command
  // line, so it says who has to do it. A page has a button below that copies the link.
  ask: {
    command:
      'Only the person whose account this is can agree, with: droidspace agree. Without the command line, they open this Space in the web console and choose “What stays when you can no longer share”, then “Agree”. After that, preview this change again.',
    page: 'Send them this link. There they can read what they would agree to, and sign in to agree. After that, review this change again.',
  },
  // What came of a change. `now` says how the owner hides everything at once.
  outcome: {
    kept: 'This account can no longer share here. What it shared stays readable.',
    // The list of an earlier removal goes on. That asks nothing of the account's server.
    'kept-before':
      'This account can no longer share here. What it shared is readable, unless this account took it back.',
    hidden:
      'This account can no longer share here, and what it shared is hidden. Open pages may show it a little longer.',
    'no-agreement':
      "Nothing was changed. This account has taken back its agreement, so what it shared can't stay readable. Review the change again.",
    unreadable: (now) =>
      `Nothing was changed, because this account's server doesn't answer now. So what it shared can't be kept readable. Try again later. If this account has to go at once, ${now}, but you can't undo that yourself.`,
    unchecked: (now) =>
      `Nothing was changed, because we couldn't check whether what this account shared can stay readable. Try again. If this account has to go at once, ${now}, but you can't undo that yourself.`,
    'too-large':
      'Nothing was changed, because this account has shared too much by now to keep it readable. Review the change again.',
    'sign-in':
      "Nothing was changed, because your sign-in can't store what stays readable. Sign in again first, and then review the change again.",
    changed:
      "Nothing was changed, because what this account shared can't be kept readable any more. Review the change again.",
    'not-stored': (now) =>
      `Nothing was changed, because we couldn't store what stays readable. Try again. If this account has to go at once, ${now}, but you can't undo that yourself.`,
    still:
      'This account can still share here, and nothing that it shared has changed. Try again.',
    'still-hidden': 'This account can still share here. Try again.',
    unknown:
      "We couldn't check whether the change was made. Look at the members before you try again.",
    older:
      'This account can no longer share here, but some of what it shared can still be readable. Hide it now.',
    'not-hidden':
      "We couldn't hide what this account shared, so it can still be readable. Try again.",
    'hiding-unknown': "We couldn't check whether everything is hidden now. Try again.",
  },
  later: {
    // For a page. The command line names its commands instead.
    again:
      'Nothing was changed. This account can share here again. To hide what it shared, choose “Remove” or “Make reader” under Members, and then “Hide everything”.',
    done: 'Hidden. Open pages may show it a little longer. Copies that people made stay.',
    already: 'Nothing that this account shared is kept readable here. Nothing was changed.',
    incomplete:
      "Accounts that can no longer share here may be missing, because we couldn't get the list of who has shared. Try again later.",
  },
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

function hidden({ resources, catalog, apps, ...view }, did, whole, silent) {
  // Former writers who can't be read now count too, though no answer calls it incomplete.
  const incomplete = view.incomplete ?? (silent.length > 0 && { writers: [] })
  const lost = resources.filter((r) => r.ref.repo === did)
  // Without its records, a count would be wrong, and so would "none".
  const unread =
    incomplete &&
    (silent.includes(did) ||
      incomplete.total ||
      incomplete.writers.some((writer) => writer.repo === did)) &&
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
    const { view, state } = await memoryAndState(project, space)
    return hidden(view, did, whole, silentWriters(state))
  } catch {
    return { about: words.unknown, again: words.again }
  }
}

/**
 * What a change of access from `before` to `after` means for the apps here. Undefined if it
 * stops none. It never stops the owner, so what can't be known is only said.
 * `place` is as in `words.apps`.
 * @param {'page' | 'bb'} [place]
 */
export async function appsAfter(project, space, before, after, place) {
  let found
  try {
    const { select } = await project.ownerCatalog()
    found = stopping(space, select(appNames), before, after)
  } catch {}
  if (!found) return { about: words.apps.unknown(place) }
  const { again, gone } = found
  const about = [
    ...(gone ? [words.apps.gone(gone, place)] : []),
    ...(again ? [words.apps.again(again, gone > 0, place)] : []),
  ]
  return about.length ? { about: about.join('\n\n') } : undefined
}

// Nothing by this account is shown now, and nothing depends on it. Then there is no choice.
export const nothingShown = ({ total, mapping }) => total === 0 && !mapping
/** The same review if everything is hidden by a choice, or because of a `reason`. */
export function hiding({ again, ...rest }, reason, choosing = false) {
  // Some of it can stay, so no number here is true.
  if (reason === 'older') return { why: words.why[choosing ? 'olderHere' : reason] }
  const why = reason && { why: words.why[reason] }
  const ask = words.ask[choosing ? 'page' : 'command']
  return {
    ...why,
    ...(reason === 'no-agreement' && { ask }),
    ...rest,
    ...(again && { final: words.final, again }),
  }
}
/** The review if everything stays readable, from the same read. */
export function staying({ total, incomplete, mapping }, choosing = false) {
  const n = incomplete ? undefined : total
  const { records, after, older, otherwise, mapping: rules } = words.stays
  return {
    ...(n !== undefined && { total: n }),
    about: records(n),
    after,
    older,
    ...(mapping && { mapping: { kinds: mapping.kinds, about: rules(mapping.kinds) } }),
    ...(choosing && { otherwise: otherwise(n) }),
  }
}
