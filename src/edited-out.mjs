// Older versions of an item with words that its current version no longer has. A state or a
// time changes too, and only the app knows which fields hold what people write, so whoever
// asks names the fields.
import { UsageError } from './commands.mjs'

const words = (text) =>
  text
    .normalize('NFC')
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []

export function editedFields(given) {
  const fields = [...new Set(String(given ?? '').split(','))]
  if (fields.length > 32 || !fields.every((f) => /^[\p{L}\p{N}_-]{1,64}$/u.test(f)))
    throw new UsageError(
      'Name the fields to compare after --edited, separated by commas, such as title,description,comment.',
    )
  return fields
}
// A mistyped field would find nothing, and then nothing would seem to be left.
export function checkFields(fields, lenses, collection) {
  const known = new Set(['title', ...lenses.flatMap((lens) => lens.fields)])
  const unknown = fields.filter((field) => !known.has(field))
  if (unknown.length)
    throw new UsageError(
      `No mapping of ${collection} has the field ${unknown.join(', ')}. It has ${[...known].sort().join(', ')}.`,
    )
}

/**
 * The words of an item in these fields, by the place where each stands. A place that is gone
 * has none.
 * @param {{ title?: string, passages: { field: string, anchor: string, text: string }[] }} item
 */
export function wordsOf({ title, passages }, fields) {
  const places = new Map()
  const add = (field, anchor, text) => {
    const found = fields.includes(field) ? words(text) : []
    if (!found.length) return
    const key = JSON.stringify([field, anchor])
    places.set(key, [...(places.get(key) ?? []), ...found])
  }
  if (title) add('title', 'title', title)
  for (const { field, anchor, text } of passages)
    if (field !== 'title') add(field, anchor, text)
  return places
}
// Whether all of `before` is still in `now`, in the same order. Then text was only added.
function kept(before, now = []) {
  let at = 0
  for (const word of now) if (word === before[at]) at++
  return at === before.length
}
/**
 * What an older version has that the current one lacks. Each has its `places` and the `names` of
 * the fields in the mapping that read it.
 * - `gone`: those of these fields where words are gone.
 * - `missing`: those of these fields that not both mappings have. Nothing is compared there, and
 *   nobody guesses which other field may have the words, because a wrong guess hides them.
 * - `both`: what could be compared instead.
 */
export function compare(older, current, fields) {
  const both = ['title', ...older.names.filter((name) => current.names.includes(name))]
  const gone = new Set()
  for (const [place, before] of older.places) {
    const [field] = JSON.parse(place)
    if (both.includes(field) && !kept(before, current.places.get(place))) gone.add(field)
  }
  const missing = fields.filter((field) => !both.includes(field))
  return { gone: [...gone], missing, both }
}
