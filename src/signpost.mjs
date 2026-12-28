// What to do instead, for an ID, a citation or words that were given to a command that has
// no use for them. The text ends with a command that can be copied, or names a tool.
import { cutCitation, cutOff } from './recall.mjs'
import { NoCitation, UsageError } from './refusal.mjs'

const whole = /^dsc1_[0-9a-f]{64}$/
export const isId = (text) => typeof text === 'string' && /^[0-9a-f]{64}$/.test(text)
/** What names one record. A citation names the record that it is of. */
export const namesRecord = (text) => isId(text) || isCitation(text)
/** A whole citation, or one that is cut short and may still name one passage. */
export const isCitation = (text) => whole.test(text) || !!cutCitation(text)
// Anything else could mean something to a shell, so it is not repeated in a command.
const plain = (text) => /^\w[\w.:/-]{0,127}$/.test(text)
export const search = (words) => `with: droidspace search ${plain(words) ? words : 'WORDS'}`
export const open = (id) => `with: droidspace memory ${id}`
/** How to list every record of a kind. */
export const inKind = (kind) =>
  `To list them all with title and state, repeat with: droidspace memory --kind ${kind}`
export const quote = (citation) => `with: droidspace quote ${citation}`

/** Beside `followups` that name only the latest. */
export const allFollowups = (id) =>
  `The command droidspace related ${id} lists all that cite this.`

/** How to read what follows a message in its conversation. */
export const readOn = (id) => `Read on with: droidspace conversation ${id} --after ${id}`

/**
 * Our own words for an agent that has tools and no commands. `names` gives the tool for
 * each command. A tool takes `after` where the command has --after.
 */
export function forTools(text, names) {
  const list = (_, kind) =>
    names.browse
      ? ` To list them all with title and state, use the tool ${names.browse} with the kind ${kind}.`
      : ''
  return (
    text
      .replace(
        /Read on with: droidspace conversation \S+ --after \S+/g,
        'To read on, give the ID of this message as id and as after to the tool for a conversation.',
      )
      .replace(/ [^.]*with: droidspace memory --kind (\S+)/g, list)
      .replace(
        /with: droidspace (\w+)( \S+)?/g,
        (_, op, argument) => `with the tool ${names[argument ? op : 'browse']}.`,
      )
      // No tool lists every message that cites one. Its citation is in the words of most.
      .replace(
        /The command droidspace related \w+ lists all that cite this\./g,
        `To find others, give the citation of this message to the tool ${names.search}. It finds those that have it in their text.`,
      )
      // Whoever cuts an answer of a tool says so, and there is no file.
      .replace(' ' + cutOff, '')
      .replace(/\bUse evidence\b/g, 'Use ' + names.search)
      .replace(/(?<![\w-])--(after|all|cid|kind)\b/g, '$1')
      .replace(
        /\bRun droidspace /g,
        'On a command line, not with these tools, run droidspace ',
      )
  )
}
// An opened record of an app, for a tool. Its ID stands for where it is stored, and the
// account beside it for whoever published the mapping. Of all that, a tool only takes the
// CID. The app's own name for a passage stays if it leads to another one, such as from the name
// of a writer to the words. Otherwise it is there when the citation is opened.
function withoutAddresses(answer) {
  const key = ['item', 'resource'].find((name) => answer[name]?.lens)
  if (!key) {
    const { items } = answer
    return Array.isArray(items) ? { ...answer, items: items.map(withoutAddresses) } : answer
  }
  if (!answer[key].lens.origin) return answer
  const walk = (value) => {
    if (Array.isArray(value)) return value.map(walk)
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(
      Object.entries(value).map(([name, child]) => [
        name,
        name === 'ref' && child.rkey ? { cid: child.cid } : walk(child),
      ]),
    )
  }
  const short = walk(answer)
  const record = short[key]
  const { publisher, ...lens } = record.lens
  if (publisher && publisher !== record.sharedBy) lens.publisher = publisher
  const rows = record.passages ?? []
  // The name of the whole item is on many passages, and leads to none.
  const own = rows.find((p) => p.field === 'source')?.anchor
  const uses = rows.flatMap((p) => [p.anchor, p.authorId]).filter((name) => name !== own)
  const passages = record.passages?.map(({ anchor, ...passage }) => ({
    ...(uses.filter((name) => name === anchor).length > 1 && { anchor }),
    ...passage,
  }))
  return { ...short, [key]: { ...record, lens, ...(passages && { passages }) } }
}
/** The same for an answer. Only our own fields change, never what somebody shared. */
export function inTools(given, names) {
  const answer = withoutAddresses(given)
  const say = (row, fields) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        fields.includes(key) && typeof value === 'string' ? forTools(value, names) : value,
      ]),
    )
  // These stand beside results, records and what is beside those.
  const walk = (value) => {
    if (Array.isArray(value)) return value.map(walk)
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        ['followups', 'goesOn'].includes(key) ? say(walk(child), ['about']) : walk(child),
      ]),
    )
  }
  return say(walk(answer), ['note', 'showing'])
}

const named = (text) => JSON.stringify(text.slice(0, 80))
const cutShort = (text) => {
  const { length } = /^dsc1_([0-9a-z]*)/i.exec(text)[1]
  const count = length < 64 ? `It has ${length} of 64 characters after dsc1_. ` : ''
  return new UsageError(
    `${named(text)} isn't a whole citation. ${count}Copy it again from the result.`,
  )
}

/**
 * Why this opens nothing, once the Space was read. `problem` is `several`, `none`, or
 * `unproven` if the read lacks writers. With `record`, it has the ID of that record.
 */
export function opensNothing(text, { problem, record }) {
  if (record)
    return new NoCitation(
      `${named(text)} isn't a citation. It has the ID of a record after dsc1_, and each passage of that record has a citation of its own. To see them, open the record ${open(record.id)}`,
    )
  const why = {
    several: 'more than one citation here fits',
    none: 'no citation here fits',
    unproven: 'nobody can tell which one it was',
  }[problem]
  return new NoCitation(
    `${named(text)} is cut short, and ${why}. Copy the whole one from the result, with 64 characters after dsc1_.`,
  )
}
/** Beside an answer, what was given in place of a whole citation. */
export function corrected(stands) {
  const rows = [...stands].filter(([, stand]) => stand.citation || stand.record)
  if (!rows.length) return {}
  const about = [
    rows.some(([, stand]) => !stand.record) &&
      'A citation was cut short. It opened because only one citation here fits. The record that was meant can be gone, so check that these are the right words.',
    rows.some(([, stand]) => stand.record) &&
      'An ID of a record had dsc1_ before it, which makes no citation.',
    rows.some(([, stand]) => !stand.citation) &&
      'null stands for a record with more than one passage. Each has a citation of its own.',
    'citations has the whole one for each that was given. Cite only that.',
  ]
  const citations = Object.fromEntries(
    rows.map(([name, { citation }]) => [name, citation ?? null]),
  )
  return { corrected: { about: about.filter(Boolean).join(' '), citations } }
}

/** Why `quote` can't open this. */
export function notCitation(text) {
  if (/^dsc1_/.test(text)) return cutShort(text)
  if (isId(text))
    return new UsageError(
      `This isn't a citation. If it is the ID of a record, open it ${open(text)}`,
    )
  return new UsageError(
    `${named(text)} isn't a citation, which has dsc1_ and 64 characters after it. Copy it from the result.`,
  )
}
/** Why a command that takes IDs can't open these. The first is not an ID, or `wrong` is another one that isn't. */
export function notId(args, wrong = args[0]) {
  if (whole.test(wrong))
    return new UsageError(`This is a citation, so open its words ${quote(wrong)}`)
  if (/^dsc1_/.test(wrong)) return cutShort(wrong)
  if (isId(args[0]) || /^[0-9a-f]{4,}\W*$/i.test(wrong))
    return new UsageError(
      `${named(wrong)} isn't a whole ID, which has 64 characters. Copy it again from the result.`,
    )
  return new UsageError(
    `${named(wrong)} isn't an ID. To look for words, search ${search(args.join(' '))}`,
  )
}

/**
 * The bb plugin has one tool that opens a citation or an ID, and agents try the same name as
 * a command. So `open` stands for `quote` or `memory`, whichever fits what is given.
 */
export function whatOpens([op, ...given]) {
  if (op !== 'open') return [op, ...given]
  const [first] = given
  if (first === undefined || first.startsWith('--'))
    throw new UsageError(
      `Give open a citation or an ID from a result. To look for words, search ${search('WORDS')}`,
    )
  const cited = given.every((arg) => /^dsc1_/.test(arg))
  return [cited ? 'quote' : 'memory', ...given]
}

/**
 * A search compares words. A citation in a question matches nothing, or the messages that
 * cite it, and never the passage. The start of an ID looks like a word, so say "if".
 */
export function searchNote(query, { outcome, note }, wholeOf = () => undefined) {
  const words = query.trim().split(/\s+/)
  const bare = words.map((word) => word.replace(/^\W+|\W+$/g, ''))
  const alone = words.length === 1
  // That a citation or an ID shares no words with anything says nothing more.
  const add = (hint) => (note && !(alone && outcome === 'none') ? note + ' ' : '') + hint
  if (alone || outcome !== 'match') {
    const cited = bare.find((word) => whole.test(word))
    if (cited)
      return add(`A search only looks for words, so open a citation ${quote(cited)}`)
    const cut = bare.find((word) => /^dsc1_/.test(word))
    const one = cut && wholeOf(cut)
    if (one)
      return add(
        `A search only looks for words, and this citation is cut short. Only ${one} fits here, so open it ${quote(one)}`,
      )
    if (cut)
      return add(
        `A search only looks for words, and this citation is cut short. Copy the whole one from the result, with 64 characters after dsc1_, and open it ${quote('CITATION')}`,
      )
  }
  if (outcome === 'match') return note
  const id = bare.find(isId)
  // The hash of a file looks the same.
  if (id)
    return add(
      `A search only looks for words. If this is the ID of a record, open it ${open(id)}`,
    )
  // With 40 characters it is a commit, and most shorter ones have 7.
  const start = /^(?=.*\d)(?=.*[a-f])[0-9a-f]{8,63}$/
  if (alone && bare[0].length !== 40 && start.test(bare[0]))
    return `${note} If this is the start of an ID, copy the whole one from the result, with 64 characters, and open it ${open('ID')}`
  return note
}
