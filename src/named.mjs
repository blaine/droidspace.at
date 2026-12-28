// Records that a text names, such as "DRO-12", but doesn't cite. A name is no link, so
// the preview offers the writer the citation. It decides nothing and writes nothing.
import { itemKey } from './memory.mjs'
import { isOld } from './recall.mjs'

const about =
  'Your text names these without citing them. A name is no link, so related will not list your message there. To link one, search for the passage that shows it and add its citation, or this one, to your text. Then preview again. If you only mention it, leave it.'
const limit = 5

// Not a longer key, nor a part of a link, a file name or a branch name.
const ends = String.raw`(?![\w-]|[.#]\w|/(?!\d+(?!\w))\w)`
const escaped = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const places = (text, name) =>
  text.search(new RegExp(String.raw`(?<![\w/.#@-])` + escaped(name) + ends))

// Only what the record says of itself. A bare number can be of any repository.
function namesOf({ passages }) {
  const names = passages.filter((p) => p.field === 'identifier').map((p) => p.text)
  for (const { field, text } of passages) {
    if (field !== 'source' || !/^https:\/\/\S+$/.test(text)) continue
    names.push(text)
    const [, repository, number] =
      /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\/(\d+)$/.exec(text) ?? []
    if (repository) names.push(repository + '#' + number)
  }
  return names
}

/**
 * `records` and `messages` have the IDs of what the text cites, which needs no hint.
 * What one of these messages cites itself needs none either. `read` gives the view of
 * project memory and what messages cite in it.
 */
export async function namedIn(text, read, cites = {}) {
  // Most texts name nothing, and then nothing is read.
  if (!/[A-Za-z]-\d|#\d|https:\/\//.test(text)) return
  const { records = [], messages = [] } = cites
  const { view, cited } = await read()
  const known = new Set(
    view.resources
      .filter((r) => records.includes(r.id))
      .concat(cited().flatMap((c) => (messages.includes(c.message) ? [c.resource] : [])))
      .map((r) => itemKey(r) ?? r.id),
  )
  const found = view.resources.flatMap((r) => {
    if (r.source === 'droidspace' || isOld(r) || known.has(itemKey(r) ?? r.id)) return []
    const [first] = namesOf(r)
      .map((name) => ({ name, at: places(text, name) }))
      .filter(({ at }) => at >= 0)
      .sort((a, b) => a.at - b.at)
    return first ? [{ ...first, r }] : []
  })
  if (!found.length) return
  found.sort((a, b) => a.at - b.at || (a.r.id < b.r.id ? -1 : 1))
  const items = found.slice(0, limit).map(({ name, r }) => {
    const of = (field) => r.passages.find((p) => p.field === field)
    const workspace = of('workspace')?.text
    // What the issue asks is better evidence than what it is called.
    const { field, citation } =
      of('description') ?? of('title') ?? of('identifier') ?? of('source')
    return {
      name,
      title: r.title,
      field,
      citation,
      id: r.id,
      ...(workspace && { workspace }),
      sharedBy: r.ref.repo,
    }
  })
  return { named: { about, total: found.length, items } }
}

/** The same for the message of a refusal. It has nothing that others wrote. */
export function offered({ named: { total, items } }) {
  const some = total > items.length ? `, ${items.length} of ${total} here` : ''
  const rows = items.map((i) => `\n  ${i.name}, ${i.field}: ${i.citation}`)
  return `\nYour text names these without citing them${some}:${rows.join('')}\nAdd a citation if it shows what you rest on. droidspace quote CITATION opens it.`
}
