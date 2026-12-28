// What a command does before it shares a text that somebody approves word for word. It
// refuses a likely secret instead of removing it, or the approval would be for another text.
import { findings } from './filter.mjs'
import { UsageError } from './refusal.mjs'

const kinds = {
  'private-key': 'a private key',
  format: 'a key or token in a known format',
  'app-password': 'an app password',
  link: 'a password or token in a link',
  header: 'a sign-in for a request',
  label: 'a value after a word such as password or token',
}

/**
 * The likely secrets of a text, one for each line and kind. It misses some.
 * @param {string} text
 */
export function likelySecrets(text) {
  const found = findings(text).filter(({ kind, by }) => kind === 'secret' && by)
  // The surest first. Others in the same place are about the same value.
  const order = Object.keys(kinds)
  found.sort((a, b) => order.indexOf(a.by) - order.indexOf(b.by) || a.start - b.start)
  const kept = []
  for (const one of found)
    if (!kept.some((other) => other.start < one.end && other.end > one.start))
      kept.push(one)
  const rows = new Map()
  for (const { by, start } of kept.sort((a, b) => a.start - b.start)) {
    const line = text.slice(0, start).split('\n').length
    // Judged only by the word before it, which can be about something else.
    rows.set(line + by, { line, what: kinds[by], guess: by === 'label' })
  }
  return [...rows.values()]
}

const guessed =
  ' If it is no secret, such as a commit hash, say what it is right before it: “commit”, not “token”.'
/** What to do about them. It never repeats any of the text. */
export const adviceFor = (found) =>
  'Take it out, or write what belongs there, such as [GitHub token].' +
  (found.some(({ guess }) => guess) ? guessed : '')

/**
 * @param {Record<string, string>} parts Each text that would be shared, by its name.
 */
export function refuseSecrets(parts) {
  const found = Object.entries(parts).flatMap(([name, text]) =>
    likelySecrets(text).map((one) => ({ ...one, name })),
  )
  if (!found.length) return
  throw new UsageError(
    places(found) +
      adviceFor(found) +
      ' Then preview again, because an approval is for the exact text.',
  )
}

const places = (found) => {
  const shown = found
    .slice(0, 5)
    .map(({ line, name, what }) => `line ${line} of ${name} has ${what}`)
  const more = found.length - shown.length
  return (
    'Nothing was shared, because this may contain a secret: ' +
    shown.join('; ') +
    (more ? `; and ${more} more` : '') +
    '. '
  )
}

// --- Records that are copied from another service

// Written in place of a value, or as an example: xoxb-your-bot-token, T00000000.
const standIn = /(?<![a-z0-9])your(?![a-z])|example|placeholder|x{6}|0{8}|\*{3}|\.{3}|…/i
/** Whether it is a whole key, not only its beginning or talk about one. */
function complete({ by, value = '', start, end }, text) {
  if (by === 'private-key') {
    // The heading alone gives nothing away. A line of the key is Base64.
    const body = text.slice(start, Math.min(end, start + 2000))
    const lines = body.match(/[A-Za-z0-9+/]{40,}/g) ?? []
    return lines.some((line) => /[a-z]/.test(line) && /[A-Z]/.test(line))
  }
  // "sk-" also begins the names of styles, such as sk-circle12.
  const least = /^sk-/i.test(value) ? 32 : 20
  return (
    by === 'format' &&
    value.length >= least &&
    !standIn.test(value) &&
    !/^[a-z_-]+$/.test(value)
  )
}

/** A copied record has a key. A sync goes on with the other records. */
export class KeyFound extends UsageError {}

/**
 * Refuse a record that is copied from another service if it has a complete key in a known
 * format, or a private key. Nobody writes these for the check, so it leaves out what is
 * only likely. All of the record counts, because readers get more than a lens shows.
 * @param {unknown} record
 */
export function refuseKeys(record) {
  const found = []
  const look = (value, name) => {
    if (typeof value === 'string') {
      const rows = new Map()
      for (const one of findings(value))
        if (one.kind === 'secret' && complete(one, value)) {
          const line = value.slice(0, one.start).split('\n').length
          rows.set(line + one.by, { line, name: name || 'a field', what: kinds[one.by] })
        }
      found.push(...rows.values())
    } else if (Array.isArray(value)) value.forEach((v, i) => look(v, `${name}[${i}]`))
    else if (value && typeof value === 'object')
      for (const [key, v] of Object.entries(value))
        // The name of a field may be somebody else's text too.
        look(v, /^[a-z]{1,20}$/i.test(key) ? (name && name + '.') + key : 'a field')
  }
  look(record, '')
  if (found.length)
    throw new KeyFound(
      places(found) +
        'Take it out where it comes from, then share the record again. If the key is real, replace it, because others may have seen it.',
    )
}
