import { findings, type Finding } from '../src/filter.mjs'
import { filterKinds, type FilterKind, type FilterPolicy } from './filter-policy.ts'
import { SkipError } from './skip-reason.ts'

// What a section does with what src/filter.mjs finds.

const markers: Record<FilterKind, string> = {
  secret: '[secret removed]',
  'private-address': '[address removed]',
  'local-path': '[path removed]',
}

function removeFindings(text: string, found: Finding[], repeated: ReadonlySet<string>) {
  const spans = [...found]
  for (const value of repeated)
    for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + value.length))
      spans.push({ kind: 'secret', start: at, end: at + value.length })
  spans.sort((a, b) => a.start - b.start)
  const merged: Finding[] = []
  for (const { kind, start, end } of spans) {
    const last = merged.at(-1)
    if (!last || start >= last.end) merged.push({ kind, start, end })
    else {
      last.end = Math.max(last.end, end)
      if (filterKinds.indexOf(kind) < filterKinds.indexOf(last.kind)) last.kind = kind
    }
  }
  let result = ''
  let from = 0
  for (const { kind, start, end } of merged) {
    result += text.slice(from, start) + markers[kind]
    from = end
  }
  return result + text.slice(from)
}

// A short lowercase word such as "example" is too common to remove everywhere.
const worthRepeating = (value: string) =>
  value.length >= 6 && (/[^a-z]/.test(value) || value.length >= 8)

/**
 * Apply a section's settings to the messages of one exchange. A secret found in
 * one message is removed from all of them. Throws a SkipError if a category is
 * set to skip, or if removal would leave something behind.
 */
export function applyPolicy(texts: readonly string[], policy: FilterPolicy) {
  const removed = new Set<FilterKind>()
  const repeated = new Set<string>()
  let current = [...texts]
  for (let pass = 0; ; pass++) {
    const found = current.map((text) =>
      findings(text).filter(({ kind }) => policy[kind] !== 'share'),
    )
    const kinds = new Set(found.flat().map(({ kind }) => kind))
    if (!kinds.size)
      return { texts: current, removed: filterKinds.filter((kind) => removed.has(kind)) }
    const refused = filterKinds.find(
      (kind) => kinds.has(kind) && (policy[kind] === 'skip' || pass === 4),
    )
    if (refused)
      throw new SkipError(refused, 'Expected text allowed by the section filter.')
    for (const { value } of found.flat())
      for (const form of value ? [value, value.replace(/[!?]{1,8}$/, '')] : [])
        if (worthRepeating(form)) repeated.add(form)
    for (const kind of kinds) removed.add(kind)
    current = current.map((text, i) => removeFindings(text, found[i], repeated))
  }
}
