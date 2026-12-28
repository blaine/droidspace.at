// Whether a text repeats words of another. The answer is only yes or no, because neither
// text may be shown to whoever asks.
import { fold } from './recall.mjs'

// So many words in a row are rarely chance.
export const inARow = 5
const least = 3
const segmenter = new Intl.Segmenter('en', { granularity: 'word' })
// An ID, a date or an address is one word, whatever is in it.
function wordsOf(text) {
  return fold(text)
    .replace(/[‘’]/g, "'")
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .flatMap((word) =>
      /^[\x21-\x7e]*$/.test(word)
        ? word || []
        : [...segmenter.segment(word)]
            .filter((part) => part.isWordLike)
            .map((part) => part.segment),
    )
}
const runs = (words, size) =>
  Array.from({ length: Math.max(0, words.length - size + 1) }, (_, i) =>
    words.slice(i, i + size).join(' '),
  )

/**
 * Tells of other texts whether one of them has five words in a row from one of these, or
 * all of one that has only three or four. Undefined if these have too few words to tell.
 */
export function repeats(texts) {
  const known = new Set()
  for (const text of texts) {
    const words = wordsOf(text)
    if (words.length >= least)
      for (const run of runs(words, Math.min(words.length, inARow))) known.add(run)
  }
  if (!known.size) return undefined
  return (others) =>
    others.some((text) => {
      const words = wordsOf(text)
      return [3, 4, inARow].some((size) => runs(words, size).some((run) => known.has(run)))
    })
}
