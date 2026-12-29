// Check a draft before anyone shares it: do its citations open, and are the quoted
// words in the passages cited for them? This compares text only. The caller reads the
// Space, and nothing from the draft leaves this computer.

import { cutCitations, noted, onlyEnd } from './recall.mjs'
import { adviceFor, likelySecrets } from './secrets.mjs'
import { open } from './signpost.mjs'
import { noteIfTooLong } from './text-size.mjs'

const about =
  "This compares words only. It doesn't judge whether a passage supports a claim, or who said it. It also looks for likely secrets, but it misses some. Nothing was shared."

const whole = /^dsc1_[0-9a-f]{64}$/
const token = RegExp(`(?<![A-Za-z0-9_])(?:dsc1_[0-9A-Za-z]+|${onlyEnd})`, 'g')
export const citedIn = (text) => [
  ...new Set((text.match(token) ?? []).filter((c) => whole.test(c))),
]
// Not a placeholder such as dsc1_CITATION.
const meant = (t) => /^dsc1_[….]*[0-9a-f]+$/i.test(t) || t.length > 36
const tidy = (s) => s.replace(/\s+/g, ' ').trim()
const short = (s, size) => {
  const chars = Array.from(s)
  return chars.length > size ? chars.slice(0, size).join('') + '…' : s
}

// Case, spacing, quote marks, emphasis and closing punctuation don't count.
const plain = (s) =>
  s
    .replace(/[\p{Pi}\p{Pf}"'`„‚*\u00ad\u200b-\u200d\u2060\ufeff]/gu, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
const edges = /^[\s.,;:!?]+|[\s.,;:!?]+$/g
// An ellipsis or a note in brackets marks words that were left out or added.
const pieces = (quotation) =>
  quotation
    .replace(/\[(\p{L})\](?=\p{L})/gu, '$1')
    .split(/\[[^[\]]*\]|…|\.(?:\s?\.){2,}/)
    .map((s) => plain(s).replace(edges, ''))
    .filter(Boolean)
const inWord = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c)
function holds(text, parts) {
  let from = 0
  return parts.every((part) => {
    for (let at; (at = text.indexOf(part, from)) >= 0; from = at + 1) {
      const end = at + part.length
      if (inWord(text[at - 1]) || inWord(text[end])) continue
      from = end
      return true
    }
  })
}

// Whether a few neighbouring words of the text are nearly these.
const wordsOf = (s) => s.match(/[\p{L}\p{N}]+/gu) ?? []
function nearly(text, parts) {
  const wanted = wordsOf(parts.join(' '))
  const enough = Math.ceil(wanted.length * 0.8)
  if (wanted.length < 5 || wanted.length > 80) return false
  const words = wordsOf(text)
  const size = Math.ceil(wanted.length * 1.4)
  const known = new Set(wanted)
  let count = 0
  for (let end = 0; end < words.length; end++) {
    if (known.has(words[end])) count++
    if (end >= size && known.has(words[end - size])) count--
    if (count < enough || !known.has(words[end])) continue
    let row = Array(wanted.length + 1).fill(0)
    for (const word of words.slice(Math.max(0, end - size + 1), end + 1)) {
      const next = [0]
      for (let i = 1; i <= wanted.length; i++)
        next[i] = wanted[i - 1] === word ? row[i - 1] + 1 : Math.max(row[i], next[i - 1])
      row = next
    }
    if (row.at(-1) >= enough) return true
  }
  return false
}

// Paragraphs, list items, headings and table rows, with where each one starts.
function blocksOf(text) {
  const blocks = []
  let block
  let at = 0
  for (const line of text.split('\n')) {
    const quoted = /^\s*>/.test(line)
    const starts = /^\s*(?:[-*+]\s|\d+[.)]\s|#|\||\[\^?[^\]]+\]:)/.test(line)
    if (!line.trim()) block = undefined
    else if (!block || starts || block.quoted !== quoted) {
      block = { start: at, end: at + line.length, quoted }
      blocks.push(block)
    } else block.end = at + line.length
    at += line.length + 1
  }
  return blocks
}

// What is in code is no quotation. Every character keeps its place.
const unquoted = (code) => code.replace(/["'“”‘’«»„]/g, '\u0001')
const withoutCode = (text) =>
  text
    .replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1/gm, unquoted)
    .replace(/(?<!`)(`{1,3})(?!`)[^`\n]+\1/g, unquoted)
const marks = [
  /(?<![\p{L}\p{N}])"(?=\S)([^"]{0,8000})(?<=\S)"(?![\p{L}\p{Nd}])/gu,
  /“([^“”]{1,8000})”/g,
  /„([^„“”]{1,8000})[“”]/g,
  /«([^«»]{1,8000})»/g,
  /(?<![\p{L}\p{N}])‘((?:[^‘’]|’(?=\p{L})){1,2000})’/gu,
]
// Also an apostrophe, so this one only counts right before a citation.
const single =
  /(?<![\p{L}\p{N}])'(?=\S)((?:[^'\n]|'(?=\p{L})){1,600})(?<=\S)'(?![\p{L}\p{Nd}])/gu

const label = String.raw`[\p{L}\p{N}][\p{L}\p{N}_./#-]{0,39}`
const beside = new RegExp(
  String.raw`(?:\[\^?(${label})\]|(?<![\p{L}\p{N}_./#-])(${label}))[*_\x60]*[.)]?\s*(?:[:=|]|[—–-]+)?\s*[\x60(<*]*$`,
  'u',
)
// The name at the start of an entry. With a number or brackets, a title can follow.
const opening = new RegExp(
  String.raw`^\s*(?:(?:[-*+]\s+)?\[\^?(${label})\]|(\d{1,3})[.)]\s|(?:[-*+]\s+|\|\s*)?[*_\x60]*(${label})[^"“”]*$)`,
  'u',
)
const numbered = new RegExp(String.raw`^\s*\d{1,3}[.)]\s+[*_\x60]*(${label})[^"“”]*$`, 'u')
const named = (name) => name.replace(/[.:/-]+$/, '')
const looksLikeLabel = (name) => /\d|-|^\p{Lu}{1,4}$|^\p{L}$/u.test(name)

// What can stand between a reference and the quotation that it introduces.
const introduces =
  /^[\s`>)\]*_,|=—–-]*(?:(?:\p{L}[\p{L}’'-]*\s+){0,4}(?:says?|said|writes?|wrote|asks?|asked|reads?|states?|stated|notes?|noted|answers?|answered|replies|replied|adds?|added|explains?|explained|has|had|that)\b[\s,]*|[^.;!?\n]{0,60}(?=:))?[:=]?[\s*_|]*$/iu
const introduced = new RegExp(String.raw`(?<![\p{L}\p{N}_./#[-])(${label})\s*:\s*$`, 'u')
// Single quote marks count only beside a reference.
const introducing = /(?:[\])`】]|dsc1_[0-9A-Za-z]+)[\s:,|=—–-]*(?:\p{L}+[\s:]+){0,3}$/u
// Such as "words" is in [1], or "these" and "those" [1].
const leadsOn =
  /^[\s,.*_]*(?:\p{L}+\s+){0,3}(?:says?|said|writes?|wrote|in|from|per|see|by|to)\s+$/u
const listed = /^[\s,*_]*(?:and|or|&)?\s*$/
// Search words often lead to their result like this, so an arrow links nothing.
const arrow = (between) => /[→⇒⟶]|[-=]>/.test(between) && !/[\p{L}\p{N}]/u.test(between)
const led = /(?:[→⇒⟶]|[-=]>)[^\p{L}\p{N}]*$/u
const joins = /^[\s,;.]*(?:and|or|but|while|whereas|then|also|&|\+)\b/i
// How strongly some words part what is before them from what is after.
const stop = (between) => {
  const words = between.replace(/\([^()]*\)/g, '')
  return /[.!?](?:\s|$)/.test(words)
    ? 3
    : /;/.test(words)
      ? 2
      : /[,|/—–]/.test(words)
        ? 1
        : 0
}

// A range such as 1-3, a–c or V-1–V-3, or undefined.
function span(low, high) {
  const [, name, from] = /^(.*?)(\d{1,3})$/.exec(low) ?? []
  const [, again, to] = /^(.*?)(\d{1,3})$/.exec(high) ?? []
  if (from && to && (!again || again === name)) {
    const size = to - from + 1
    if (size > 1 && size <= 50)
      return Array.from({ length: size }, (_, i) => name + (Number(from) + i))
  }
  if (/^(?:\p{Ll}{2}|\p{Lu}{2})$/u.test(low + high) && low < high)
    return Array.from({ length: high.codePointAt() - low.codePointAt() + 1 }, (_, i) =>
      String.fromCodePoint(low.codePointAt() + i),
    )
}
const through = /\s*(?:[‐‑‒–—−]|--|\.{2,3}|…|\s-\s|\sto\s|\sthrough\s)\s*/g

// A source list gives each citation a name. `tied` has the citations that a name
// certainly stands for, of which any may be meant. `loose` has those that may belong
// to it too, such as one in the paragraph after its entry. `sure` has the names that
// stand right beside a citation.
function labelsOf(text, tokens, blocks) {
  const sure = new Set()
  const tied = new Map()
  const loose = new Map()
  function tie(map, names, citation) {
    for (const name of names) {
      if (!map.has(name)) map.set(name, new Set())
      map.get(name).add(citation)
    }
  }
  // The entries that the next citation may belong to, outermost first.
  let open = []
  function enter(entry) {
    open = open.filter(
      (o) =>
        o.indent < entry.indent ||
        (o.indent === entry.indent && o.form !== entry.form && o.used),
    )
    open.push(entry)
  }
  let next = 0
  for (const block of blocks) {
    const first = next
    while (tokens[next]?.at < block.end) next++
    const until = tokens[first]?.at < block.end ? tokens[first].at : block.end
    const start = text.slice(block.start, Math.min(until, block.start + 400))
    const [, hashes] = /^\s*(#{1,6})\s/.exec(start) ?? []
    const body = hashes ? start.replace(/^\s*#+/, '') : start
    const indent = hashes ? hashes.length - 9 : /^[\s>]*/.exec(start)[0].length
    if (hashes) open = open.filter((o) => o.indent < indent)
    const [, inBrackets, number, plainly] = opening.exec(body) ?? []
    const names = [inBrackets, number, plainly, numbered.exec(body)?.[1]]
      .filter(Boolean)
      .map(named)
      .filter((name) => name === inBrackets || looksLikeLabel(name))
    const item = hashes || /^\s*(?:\||[-*+]\s|\d+[.)]\s|\[)/.test(start)
    // Without a mark, a paragraph can just start with such a word.
    const form = inBrackets ? 'brackets' : number ? 'number' : item ? 'plain' : 'text'
    if (names.length && (item || next > first)) enter({ names, indent, form, block })
    let local = []
    let end = block.start
    for (const { citation, at } of tokens.slice(first, next)) {
      const before = text.slice(Math.max(end, at - 160), at)
      const found = beside.exec(before)
      const name = found && named(found[1] ?? found[2])
      const starts =
        found && /(?:^|[\n;:,|(])[\s*_`>+-]*$/.test(before.slice(0, found.index))
      // A letter in a sentence is a word.
      if (name && !/^dsc1_/.test(name) && (found[1] || starts || !/^\p{L}$/u.test(name))) {
        sure.add(name)
        local = [name]
        const top = open.at(-1)
        const alike = looksLikeLabel(name) || !top?.names.some(looksLikeLabel)
        if (top?.block === block && !top.used) top.names.push(name)
        else if ((found[1] || starts) && alike)
          enter({ names: local, indent, form: found[1] ? 'brackets' : 'plain', block })
      }
      tie(tied, local, citation)
      // It belongs to the last entry, if it is in it or further in.
      let inner = true
      for (const entry of open.toReversed()) {
        const within = entry.block === block || indent > entry.indent
        tie(inner && within ? tied : loose, entry.names, citation)
        entry.used = true
        inner &&= entry.form === 'text'
      }
      end = at + citation.length
    }
  }
  return { sure, tied, loose }
}

/**
 * @param {string} text
 * @param {Map<string, { text?: string, heldBack?: unknown }>} passages
 *   What each whole citation opens. One that doesn't open is missing.
 * @param {number} [omitted] How many records the read left out.
 * @param {Map<string, { citation?: string, problem?: string, record?: { id: string } }>} [stands]
 *   What stands in the text for a whole citation, such as one that is cut short.
 */
export function checkDraft(
  text,
  passages,
  omitted = 0,
  stands = new Map(),
  lacking = !!omitted,
) {
  const lines = [0]
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) lines.push(i + 1)
  function lineAt(at) {
    let [low, high] = [0, lines.length]
    while (high - low > 1) {
      const middle = (low + high) >> 1
      if (lines[middle] <= at) low = middle
      else high = middle
    }
    return low + 1
  }
  const tokens = [...text.matchAll(token)].map((m) => ({ citation: m[0], at: m.index }))
  const full = citedIn(text)
  const completions = new Map()
  // By another citation of this text.
  function inText(citation) {
    if (!completions.has(citation)) {
      const [start, end = ''] = citation.split(/…|\.+/)
      const rest = full.filter((c) => c.startsWith(start) && c.endsWith(end))
      completions.set(citation, rest.length === 1 ? rest[0] : undefined)
    }
    return completions.get(citation)
  }
  // By the Space. The end that can follow an ellipsis isn't in the token.
  const forms = Map.groupBy(cutCitations(text), (cut) => cut.split(/…|\./)[0])
  function here(citation) {
    const [first, ...more] = (forms.get(citation) ?? [citation]).map((c) => stands.get(c))
    return more.every((other) => other?.citation === first?.citation) ? first : undefined
  }
  const complete = (citation) =>
    whole.test(citation)
      ? (here(citation)?.citation ?? citation)
      : (inText(citation) ?? here(citation)?.citation)

  // First, because the commands that share refuse these.
  const problems = likelySecrets(text).map((found) => ({
    problem: 'possible-secret',
    line: found.line,
    about: `This may be ${found.what}. ${adviceFor([found])}`,
  }))
  const lists = new Map()
  for (const { citation, at } of tokens) {
    if (lists.has(citation)) {
      const seen = lists.get(citation)
      const line = lineAt(at)
      if (seen && seen.at(-1) !== line) seen.push(line)
      continue
    }
    const passage = passages.get(citation)
    const { citation: use, problem: fit, record } = here(citation) ?? {}
    const [problem, why] = !whole.test(citation)
      ? !meant(citation) || inText(citation)
        ? []
        : [
            'incomplete-citation',
            use
              ? 'This is cut short. Only the citation in use fits here. If it has the words that you mean, put it in the text, because this one can stop opening.'
              : `This is not a whole citation, which has 64 characters after dsc1_. ${fit === 'several' ? 'More than one here fits. ' : ''}Copy it again from the result.`,
          ]
      : record
        ? [
            'unavailable-citation',
            'This has the ID of a record after dsc1_, so it is no citation. ' +
              (use
                ? 'Put the one in use in its place.'
                : `Each passage of the record has a citation of its own. See them ${open(record.id)}`),
          ]
        : !passage
          ? [
              'unavailable-citation',
              lacking
                ? "This doesn't open. Part of the Space is left out of this read, so try again later."
                : "This doesn't open. If your text says that it can't be read, that's fine. Otherwise search again and cite the result.",
            ]
          : passage.heldBack
            ? ['held-back-citation', 'The owner chose not to show these words to readers.']
            : []
    const at_ = [lineAt(at)]
    lists.set(citation, problem && at_)
    if (problem)
      problems.push({
        ...{ problem, line: at_[0], lines: at_, citation },
        ...(use && { use }),
        about: why,
      })
  }

  const blocks = blocksOf(text)
  const { sure, tied, loose } = labelsOf(text, tokens, blocks)
  const known = (name) => tied.has(name) || loose.has(name)
  const masked = withoutCode(text)
  const inside = (content) =>
    [...content.matchAll(token)].map(([citation]) => complete(citation))
  function split(s) {
    if (known(s)) return [s]
    if (s.includes('⇢')) {
      const ends = s.split('⇢').map(named).filter(Boolean)
      const all = ends.length === 2 && span(...ends)
      // It can't be a range, so it is open what the two ends mean.
      return all || [...ends.flatMap(split), ...(ends.every(looksLikeLabel) ? [s] : [])]
    }
    for (let i = s.indexOf('-'); i > 0; i = s.indexOf('-', i + 1)) {
      const all = span(s.slice(0, i), s.slice(i + 1))
      if (all?.every(known)) return all
    }
    return s.includes('/') ? s.split('/').map(named).filter(Boolean) : [s]
  }
  const names = (content) =>
    content
      .replace(/\b(?:pp?\.|pages?|lines?)\s*\d+(?:\s?[-–]\s?\d+)?/gi, ' ')
      .replace(through, '⇢')
      .split(/[\s,;&+|]+/)
      .map((s) => named(s.replace(/[*_`^#\\[\]]/g, '')))
      .filter((s) => s && s !== 'and' && s !== 'or')
      .flatMap(split)
  // What names stand for. An undefined citation can't be compared.
  const lookup = (wanted) => ({
    refs: wanted.flatMap((n) =>
      tied.has(n) ? [...tied.get(n)].map(complete) : looksLikeLabel(n) ? [undefined] : [],
    ),
    loose: wanted.flatMap((n) => [...(loose.get(n) ?? [])].map(complete)),
  })
  // The citations of one reference at this place.
  function reference(at) {
    const rest = text.slice(at, at + 1200)
    const bare = /^[`<]*dsc1_[0-9A-Za-z]+(?:…|\.{3})?[`>]*/.exec(rest)
    if (bare) return { refs: inside(bare[0]), loose: [], end: at + bare[0].length }
    const raised =
      /^(?:<sup>([^<]{1,60})<\/sup>|([⁰¹²³⁴-⁹]+(?:[⁻,˒][⁰¹²³⁴-⁹]+)*)|【([^【】]{1,60})】)/.exec(
        rest,
      )
    const [all, twice, square, round, cell] = raised
      ? [raised[0], (raised[1] ?? raised[2] ?? raised[3]).normalize('NFKC')]
      : (/^(?:\[\[([^[\]]+)\]\]|`?\[([^[\]]+)\]`?|\(((?:[^()[\]]|\[[^()[\]]*\])+)\)|\|([^|\n]+)(?=\|))/.exec(
          rest,
        ) ?? [])
    if (!all) return
    const end = at + all.length
    const content = twice ?? square ?? round ?? cell
    const cited = inside(content)
    if (cited.length) {
      const also = names(content.replace(token, ' ')).filter((n) => tied.has(n))
      const { refs, loose } = lookup(also.filter(looksLikeLabel))
      return { refs: [...cited, ...refs], loose, end }
    }
    if (twice ?? square) {
      const wanted = names(content)
      return { ...lookup(wanted), wanted, other: !wanted.some(known), end }
    }
    // Brackets can hold any remark, so this has to look like a reference.
    const bare_ = content.replace(
      /^\s*(?:see|cf\.?|sources?|refs?\.?|references?|citations?)(?=[\s[])/i,
      '',
    )
    const wanted = names(bare_)
    if (!wanted.length || !wanted.every(looksLikeLabel)) return
    if (wanted.every((n) => sure.has(n)) || (round && bare_ !== content))
      return { ...lookup(wanted), wanted, other: !wanted.some(known), end }
    if (round && wanted.length > 1 && wanted.every(known)) return { ...lookup(wanted), end }
  }
  const gap = /[\s"'“”‘’»)\]*_.,;:!?…>]*/y
  const skip = (pattern, at) => {
    pattern.lastIndex = at
    return at + (pattern.exec(text)?.[0].length ?? 0)
  }
  // The references right after a quotation. Several mean that any may hold it.
  function following(at, limit) {
    let start = skip(gap, at)
    let found = reference(start)
    if (!found) {
      start = skip(gap, skip(/\([^()"“”]{1,160}\)/y, start))
      found = reference(start)
    }
    if (!found) {
      // In a table, the next cell. Or a dash.
      start = skip(/\|[^\S\n]*|(?:[—–]|--)\s*/y, start)
      found = reference(start)
    }
    if (!found || start >= limit) return
    // After a bracket and a comma comes the next item of a list.
    if (/[)\]]\s*[,;]/.test(text.slice(at, start))) return
    return row(start, found, limit)
  }
  // Several references in a row, from this one on.
  function row(start, found, limit) {
    const refs = found.other ? [undefined] : [...found.refs]
    const loose = [...found.loose]
    let { end, wanted } = found
    let several = false
    for (;;) {
      const to = wanted && skip(/\s*(?:[-‐‑‒–—−]|--|\.{2,3}|…|to\b|through\b)\s*/y, end)
      const last = to > end && to < limit ? reference(to) : undefined
      if (last?.wanted?.length) {
        const range = lookup(span(wanted.at(-1), last.wanted[0]) ?? [])
        refs.push(...(range.refs.length ? range.refs : [undefined]), ...last.refs)
        loose.push(...range.loose, ...last.loose)
        ;({ end, wanted } = last)
        continue
      }
      const next = skip(/[\s,;&+/]*/y, end)
      const more = next < limit && text[next] !== '|' && reference(next)
      if (!more || (more.other && text[next] !== '[')) break
      refs.push(...(more.other ? [undefined] : more.refs))
      loose.push(...more.loose)
      ;({ end, wanted } = more)
      several = true
    }
    // After a word or two, another one can belong to the same quotation.
    for (let from = end, i = 0; i < 4; i++) {
      const near = /^[^"“”„«.!?]{0,24}?(?=[`(<]*dsc1_|\[)/.exec(text.slice(from, limit))
      const more = near && reference(from + near[0].length)
      if (!more) break
      loose.push(...more.refs, ...more.loose)
      from = more.end
    }
    return { refs, loose, start, end, several }
  }
  // The last references before a place, and those further back.
  function leading(since, to) {
    const from = Math.max(since, to - 300)
    const spot = /[[(`<|【⁰¹²³⁴-⁹]|dsc1_/g
    spot.lastIndex = from
    const further = []
    let last
    for (let m; (m = spot.exec(text)) && m.index < to;) {
      const found = reference(m.index)
      if (!found?.refs.length || found.end > to) continue
      if (last) further.push(...last.refs)
      last = row(m.index, found, to)
      spot.lastIndex = last.end
    }
    const [all, name] = introduced.exec(text.slice(last?.end ?? from, to)) ?? []
    if (sure.has(name) && looksLikeLabel(name)) {
      if (last) further.push(...last.refs)
      last = { ...lookup([name]), start: to - all.length, end: to - 1 }
    }
    return last && { ...last, further }
  }
  // Which quotations of a block the references between them belong to. The stops, the
  // words around them and the order of the block tell. Otherwise it stays unclear.
  function pairUp(quotes, block) {
    const gaps = []
    for (let i = 0; i <= quotes.length; i++) {
      const [before, next] = [quotes[i - 1], quotes[i]]
      const from = before?.end ?? block.start
      const to = next?.at ?? block.end
      let after = before && following(from, to)
      let ahead = next && leading(from, to)
      const beyond = before ? text.slice(from, Math.min(to, from + 120)) : ''
      const start = beyond.search(/[[(`【⁰¹²³⁴-⁹]|<sup|dsc1_/)
      const arrowed = start > 0 && arrow(beyond.slice(0, start))
      if (arrowed) after = undefined
      // What an arrow leads to isn't the source of the next words either.
      if (ahead && led.test(text.slice(Math.max(from, ahead.start - 8), ahead.start)))
        ahead = undefined
      if (ahead && arrow(text.slice(ahead.end, to))) {
        // The one before it can still be a citation of the quotation on its left.
        if (gaps.at(-1)?.arrow || stop(text.slice(from, ahead.start))) after = undefined
        gaps.push({ after, arrow: true, belongs: 'before' })
        continue
      }
      // Other marks can stand between, but no words.
      if (before && !after && !arrowed) {
        const first = ahead ?? leading(from, Math.min(to, from + 300))
        if (first && !/[\p{L}\p{N}]/u.test(text.slice(from, first.start))) after = first
      }
      // An entry of a source list can go on with a title, which nobody quotes from it.
      if (!i && ahead && defines(block, ahead)) ahead = undefined
      // With words between, nobody can tell.
      const lead = after ? null : /^[^[]*?(?=[(`]?(?:\[|dsc1_))/.exec(beyond)
      const hint = leadsOn.test(lead?.[0] ?? '-')
      const words = ahead ? text.slice(ahead.end, to) : ''
      const close = introduces.test(words)
      const shared = after && ahead && ahead.start < after.end
      const gap = { after, ahead, close, words, hint, belongs: hint ? 'before' : 'both' }
      if (shared) {
        const [left, right] = [
          stop(text.slice(from, after.start)),
          Math.max(stop(words), joins.test(words) ? 1 : 0),
        ]
        gap.cue = !right && close && /[\p{L}:]/u.test(words) && !joins.test(words)
        gap.belongs =
          left > right || (gap.cue && left)
            ? 'next'
            : right > left || joins.test(words)
              ? 'before'
              : 'unclear'
        gap.hint ||= left < 2 && gap.belongs === 'next'
        if (after.several && gap.belongs === 'next') gap.belongs = 'unclear'
      }
      gap.shared = shared
      gaps.push(gap)
    }
    const inner = gaps.slice(1, -1)
    if (inner.length && inner.every((g) => g.shared)) {
      const [opens, closes] = [gaps[0], gaps.at(-1).after]
      if (closes && !opens.ahead && !inner.some((g) => g.cue || g.belongs === 'next'))
        for (const gap of inner) gap.belongs = 'before'
      if (!closes && opens.ahead && opens.close)
        for (const gap of inner)
          if (gap.belongs === 'unclear' || gap.words === opens.words) gap.belongs = 'next'
    }
    let hint = false
    const all = quotes.map((_, i) => {
      const [before, next] = [gaps[i], gaps[i + 1]]
      const sources = { own: [], maybe: [], loose: [], hint: next.hint }
      const { after } = next
      if (!after) {
        const further =
          next.ahead ?? leading(quotes[i].end, Math.min(block.end, quotes[i].end + 300))
        if (further) sources.loose.push(...further.refs, ...further.further)
      }
      if (after) {
        if (next.belongs === 'next') sources.loose.push(...after.refs)
        else (next.belongs === 'unclear' ? sources.maybe : sources.own).push(after)
      }
      const { ahead } = before
      if (ahead && before.belongs !== 'before') {
        // One that follows the words directly is their source. This one can only
        // raise a doubt then.
        if (sources.own.length) {
          if (before.close) sources.loose.push(...ahead.refs)
        } else {
          if (!before.close) sources.loose.push(...ahead.refs)
          else if (before.belongs === 'unclear')
            sources.maybe.push({ ...ahead, ahead: true })
          else sources.own.push(ahead)
          sources.loose.push(...ahead.further)
        }
      }
      return sources
    })
    for (let i = quotes.length - 1; i >= 0; i--) {
      const between = text.slice(quotes[i].end, quotes[i + 1]?.at)
      hint = all[i].own.length > 0 || all[i].hint || (hint && listed.test(between))
      all[i].hint = hint
    }
    return all
  }
  function defines(block, { start, end }) {
    if (!/^[\s>]*(?:[-*+]\s+|\|\s*)?$/.test(text.slice(block.start, start))) return false
    const label = text.slice(start, end)
    if (/dsc1_/.test(label)) return false
    const later = new Set(text.slice(end, block.end).match(token))
    return names(label).some((n) => [...(tied.get(n) ?? [])].some((c) => later.has(c)))
  }

  const cache = new Map()
  const words = (citation) => {
    if (!cache.has(citation)) {
      const passage = citation && passages.get(citation)?.text
      cache.set(citation, passage === undefined ? undefined : plain(passage))
    }
    return cache.get(citation)
  }
  let compared = 0
  const unchecked = []
  // Words before the note can be exact, and what was cut can still reverse them.
  function cutOff(at, quotation) {
    if (!noted.test(quotation)) return false
    problems.push({
      problem: 'cut-off-quotation',
      line: lineAt(at),
      quotation: short(tidy(quotation), 300),
      about:
        'Droidspace added the note in brackets, because it showed only a part. It is not in the source. Open the record, read the rest, and quote it without the note.',
    })
    return true
  }
  function wrong(at, quotation, citations) {
    problems.push({
      problem: 'words-not-found',
      line: lineAt(at),
      quotation: short(tidy(quotation), 300),
      about:
        'These words are not in the passage cited for them. Quote it exactly, or mark what you left out with …',
      citations: [...new Set(citations)].slice(0, 5).map((citation) => ({
        citation,
        text: short(passages.get(citation).text, 300),
      })),
    })
  }
  const read = (c) => words(c) !== undefined
  const has = (parts) => (c) => read(c) && parts.some((p) => holds(words(c), p))
  // It is wrong only if every passage that a reference beside it can mean was read, and
  // none has the words. Returns false if there is no such reference.
  function judge({ at, quotation, parts, neighbours = [] }, { own, maybe = [], loose }) {
    const here = has(parts)
    const refs = (rows) => [...new Set(rows.flatMap((r) => r.refs))]
    const near = [...loose, ...[...own, ...maybe].flatMap((r) => r.loose)]
    if (!own.length && !maybe.length) return false
    if (refs([...own, ...maybe]).some(here)) compared++
    else if (near.some(here)) unchecked.push({ at, quotation, unfollowed: true })
    else {
      // What has the words of the quotation on its other side belongs to that one.
      const left = maybe
        .map((row) => {
          const other = neighbours[row.ahead ? 0 : 1]
          return other
            ? { ...row, refs: row.refs.filter((c) => !has(other.parts)(c)) }
            : row
        })
        .filter((row) => row.refs.length)
      const all = refs([...own, ...left])
      if (!own.length && !left.length) return false
      if (all.every(read) && (own.length || left.some((r) => !r.ahead))) {
        compared++
        wrong(at, quotation, all)
      } else unchecked.push({ at, quotation, unfollowed: true })
    }
    return true
  }

  let first = 0
  for (const [index, block] of blocks.entries()) {
    const body = masked.slice(block.start, block.end)
    const found = [...marks, single]
      .flatMap((pattern) =>
        [...body.matchAll(pattern)].map((m) => ({
          only: pattern === single,
          at: block.start + m.index,
          end: block.start + m.index + m[0].length,
          quotation: text
            .slice(block.start + m.index + 1, block.start + m.index + m[0].length - 1)
            .replace(/\n\s*>/g, '\n'),
        })),
      )
      .filter(({ quotation }) => pieces(quotation.replace(token, '')).length)
      .sort((a, b) => a.at - b.at || b.end - a.end)
    while (tokens[first]?.at < block.start) first++
    let near
    const quotes = []
    for (const quote of found) {
      if (quote.at < (quotes.at(-1)?.end ?? 0)) continue
      // Single ones after an arrow are search words too.
      if (quote.only && led.test(text.slice(Math.max(block.start, quote.at - 8), quote.at)))
        continue
      if (quote.only && !following(quote.end, block.end))
        if (!introducing.test(text.slice(Math.max(block.start, quote.at - 120), quote.at)))
          continue
      quotes.push({ ...quote, parts: [pieces(quote.quotation)] })
    }
    const sources = pairUp(quotes, block)
    for (const [i, quote] of quotes.entries()) {
      const { at, quotation } = quote
      if (cutOff(at, quotation)) continue
      quote.neighbours = [quotes[i - 1], quotes[i + 1]]
      if (judge(quote, sources[i])) continue
      // Nothing beside it. The same paragraph may still cite its words, exactly or
      // with a slip. Anything else proves nothing.
      if (!near) {
        near = []
        for (let i = first; tokens[i]?.at < block.end; i++)
          near.push({ at: tokens[i].at, citation: complete(tokens[i].citation) })
        for (const m of body.matchAll(/\[([^[\]\n]{1,200})\]/g))
          for (const name of names(m[1]))
            for (const citation of [...(tied.get(name) ?? []), ...(loose.get(name) ?? [])])
              near.push({ at: block.start + m.index, citation: complete(citation) })
        near = near.filter(({ citation }) => words(citation) !== undefined)
      }
      const closest = near
        .map((c) => ({ ...c, away: Math.abs(c.at - at) }))
        .sort((a, b) => a.away - b.away)
        .slice(0, 8)
      const [parts] = quote.parts
      if (closest.some(({ citation }) => holds(words(citation), parts))) compared++
      else {
        const slip = closest.find(({ citation }) => nearly(words(citation), parts))
        // Another cited passage can have exactly these words.
        if (slip && !full.some((c) => words(c) !== undefined && holds(words(c), parts))) {
          compared++
          wrong(at, quotation, [slip.citation])
        } else unchecked.push({ at, quotation, unfollowed: sources[i].hint })
      }
    }
    if (!block.quoted || quotes.length) continue
    // A quotation set as a block, with its source in it, right below or before it.
    const [last, next] = [blocks[index - 1], blocks[index + 1]]
    const inIt = leading(block.start, block.end)
    let source = inIt
    let certain = Boolean(inIt)
    if (!source && next && !next.quoted) {
      const below = text.slice(next.start, next.end)
      source = following(next.start, next.end)
      certain = Boolean(source) && !/[^\s.]/.test(text.slice(source.end, next.end))
      if (!source && below.length < 300 && /^\s*(?:[—–]|--|source|from|via)/i.test(below))
        certain = Boolean((source = leading(next.start, next.end)))
    }
    if (!certain && last && !last.quoted) {
      const before = leading(last.start, last.end)
      const rest = before && text.slice(before.end, last.end)
      if (rest !== undefined && /^[^.!?]*:\s*$|^[\s.)*_`]*$/.test(rest)) {
        certain = rest.includes(':')
        source = before
      }
    }
    const set = inIt && inIt.start - block.start > 3 ? inIt.start : block.end
    const quotation = text
      .slice(inIt && set === block.end ? inIt.end : block.start, set)
      .replace(/^\s*>[^\S\n]?/gm, '')
      .trimEnd()
      .replace(/(?:^|\n)\s*(?:[—–]|--)[^\n]*$/, '')
      .trim()
    const parts = [quotation, quotation.replace(/^[^:\n]{1,60}:\s+/, '')].map(pieces)
    if (!parts[0].length || cutOff(block.start, quotation)) continue
    const quote = { at: block.start, quotation, parts }
    // More text beside the reference can mean that it is about something else.
    if (!source) unchecked.push(quote)
    else if (certain) judge(quote, { own: [source], loose: source.further ?? [] })
    else
      judge(quote, { own: [{ refs: [undefined], loose: [] }], maybe: [source], loose: [] })
  }
  const unfollowed = unchecked.filter((u) => u.unfollowed).length
  const length = lineAt(text.trimEnd().length)
  // Nobody here knows what the text is for, so this is no problem of its own.
  const tooLong = noteIfTooLong(text)
  return {
    outcome: problems.length
      ? 'problems'
      : unfollowed
        ? 'partly-checked'
        : full.length || compared
          ? 'no-problems'
          : 'nothing-to-check',
    ...(tooLong && { tooLong }),
    // A report is often checked first and sent with a list that nobody checked.
    covers:
      `Only the text given here, ${length === 1 ? '1 line' : length + ' lines'}. ` +
      'If you send more, such as a list of citations, check the whole text again.',
    ...(unchecked.length && {
      note:
        `Not checked: ${unchecked.length} of ${unchecked.length + compared} quotations. ` +
        `References that are unclear or lead to no citation that opens: ${unfollowed}. ` +
        `No citation beside it, which is no fault: ${unchecked.length - unfollowed}. ` +
        'Any of these may be right or wrong.',
    }),
    problems: problems.map(({ lines: all, ...p }) => ({
      ...p,
      ...(all?.length > 1 && { lines: all }),
    })),
    checked: { citations: full.length, quotations: compared },
    unchecked: {
      total: unchecked.length,
      ...(unchecked.length && {
        unfollowed,
        items: unchecked.slice(0, 20).map((u) => ({
          line: lineAt(u.at),
          quotation: short(tidy(u.quotation), 120),
          ...(u.unfollowed && { unfollowed: true }),
        })),
      }),
    },
    about,
    ...(omitted && { omitted }),
  }
}
