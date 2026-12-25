import {
  appBeside,
  memory,
  searchMemory,
  quoteMemory,
  citationPattern,
  sourceItem,
} from './memory.mjs'
import { conversation } from './conversation.mjs'
import { linkedTo, linksOf } from './links.mjs'
import { UsageError } from './commands.mjs'
import { retryable } from './refusal.mjs'

export const draftHelp =
  'check-draft FILE                   Check the quotations and citations of a text before you share it. Without FILE, reads stdin'
export const help = `Project memory
  lenses                             Check local lens configuration before login
  lenses preview                     Project a JSON sample from stdin offline
  search WORDS...                    Search or ask everything here. Reports match, partial or none
  search WORDS... --after CITATION   Show the results after one, given as next
  evidence WORDS...                  The same command under its earlier name
  conversation ID [--after ID]       Read the messages around a result, or a whole conversation, in order
  memory [RESOURCE_ID [--cid CID]]   Browse, or read any record in full with what links to it
  memory --after RESOURCE_ID         Continue browsing after the last ID
  quote CITATION                     Resolve an exact passage in this Space
  ${draftHelp}`

export async function evidence(project, space, query, lenses = [], after = undefined) {
  return searchMemory(project, space, lenses, query, after)
}
// --after can stand before or after the words of a search.
function paged(words) {
  for (const at of [0, words.length - 2])
    if (words[at] === '--after' && citationPattern.test(words[at + 1]))
      return [words.toSpliced(at, 2), words[at + 1]]
  // Don't search for a citation that was cut short. Inside a question it is a word.
  const at = words.indexOf('--after')
  if (at === 0 || (at > 0 && (at >= words.length - 2 || /^dsc1_/.test(words[at + 1]))))
    throw new UsageError(
      'After --after, give the whole citation from next, which has 64 characters after dsc1_.',
    )
  return [words]
}

// With records left out of this read, the item may only be out of reach for now.
const missing = (message, omitted) =>
  omitted ? retryable(new UsageError(message)) : new UsageError(message)

// Both the CLI and MCP restore their authenticated session before this call.
// No query or record may select the server's lens configuration.
export async function memoryCommand(project, space, args, lenses) {
  const [op, arg] = args
  if (['search', 'evidence'].includes(op)) {
    const [words, after] = paged(args.slice(1))
    return evidence(project, space, words.join(' '), lenses, after)
  }
  const validId = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
  if (op === 'conversation') {
    const [, id, flag, from] = args
    const whole = args.length === 2
    if (
      !validId(id) ||
      !(whole || (args.length === 4 && flag === '--after' && validId(from)))
    )
      throw new UsageError('Use conversation ID [--after ID] with IDs from a result.')
    const view = await memory(project, space, lenses)
    try {
      return conversation(view, id, from)
    } catch (error) {
      // What it lacks may be in a record that this read left out.
      throw error instanceof UsageError ? missing(error.message, view.omitted) : error
    }
  }
  const after =
    op === 'memory' && arg === '--after' && args.length === 3 && validId(args[2])
  const pin =
    args.length === 4 &&
    args[2] === '--cid' &&
    typeof args[3] === 'string' &&
    args[3].length > 0 &&
    args[3].length <= 256
  const browse =
    op === 'memory' &&
    (args.length === 1 || after || (validId(arg) && (args.length === 2 || pin)))
  const quote =
    op === 'quote' &&
    args.length === 2 &&
    typeof arg === 'string' &&
    citationPattern.test(arg)
  if (op === 'quote' && args.length === 2 && !quote && /^dsc1_/.test(arg)) {
    const { length } = /^dsc1_([0-9a-z]*)/i.exec(arg)[1]
    throw new UsageError(
      "This isn't a whole citation. " +
        (length < 64 ? `It has ${length} of 64 characters after dsc1_. ` : '') +
        'Copy it again from the result.',
    )
  }
  if (!browse && !quote) throw new UsageError(help)
  if (op === 'quote') {
    const { omitted, hit } = await quoteMemory(project, space, lenses, arg)
    if (hit) return hit
    throw missing(
      'Citation unavailable. Check that this is the whole citation from a result. If it is, its source may be switched off or no longer shared. Use evidence to find a current citation.',
      omitted,
    )
  }
  const view = await memory(project, space, lenses)
  const { resources, apps, ...meta } = view
  const beside = appBeside(apps)
  if (arg && !after) {
    const item = resources.find((r) => r.id === arg)
    if (!item || (pin && item.ref.cid !== args[3]))
      throw missing('Resource unavailable or changed.', meta.omitted)
    const linked = linkedTo(view, linksOf(view, item))
    return {
      ...meta,
      ...(linked.total && { linked }),
      item: { ...item, ...beside(item.ref) },
    }
  }
  const offset = after ? resources.findIndex((r) => r.id === args[2]) + 1 : 0
  if (after && offset === 0)
    throw missing('Cursor unavailable. Restart memory browsing.', meta.omitted)
  const page = resources.slice(offset, offset + 50)
  const truncated = resources.length > offset + page.length
  return {
    ...meta,
    total: resources.length,
    truncated,
    ...(truncated && { next: page.at(-1).id }),
    items: page.map((resource) => {
      const { id, source, title, kind, ref, revision, passages } = resource
      const { observation, followups, heldBack } = resource
      const item = sourceItem(resource)
      return {
        id,
        source,
        title,
        kind,
        ref,
        // Enough to rebuild the last revision of each source item.
        ...(item && { sourceAnchor: item.anchor }),
        ...(revision !== undefined && { revision }),
        ...(observation && { observation }),
        ...(followups && { followups }),
        passages: passages.length,
        ...(heldBack && { heldBack }),
        ...beside(ref),
      }
    }),
  }
}
