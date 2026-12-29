// How much one message can hold. A record that is too long was only ever called invalid, and
// nobody could tell from that what to change. This says it before the Space is read.
import { charactersIn, messageLimits } from './model.mjs'
import { UsageError } from './refusal.mjs'

const written = (n) => n.toLocaleString('en-US')
const { characters, bytes } = messageLimits
const most = `at most ${written(characters)} characters and ${written(bytes)} bytes`

// Such as "4,097 characters", or undefined for a text that fits.
function excess(text) {
  const size = { characters: charactersIn(text), bytes: Buffer.byteLength(text) }
  return (
    Object.entries(size)
      .filter(([unit, count]) => count > messageLimits[unit])
      .map(([unit, count]) => `${written(count)} ${unit}`)
      .join(' and ') || undefined
  )
}

/** @param {Record<string, string>} parts Each text that would be a message, by its name. */
export function refuseTooLong(parts) {
  const found = Object.entries(parts).flatMap(([name, text]) => {
    const size = excess(text)
    return size ? [`${name} has ${size}`] : []
  })
  if (found.length)
    throw new UsageError(
      `Nothing was shared, because ${found.join(' and ')}, and one message can have ${most}.`,
    )
}

/** For a text that may not become a message at all. Undefined if one can hold it. */
export function noteIfTooLong(text) {
  const size = excess(text)
  return (
    size &&
    `This text has ${size}. One message can have ${most}, so it would be refused as a handoff, a decision, a question or a reply. For anything else, ignore this.`
  )
}
