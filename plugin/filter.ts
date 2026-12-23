import { secretRules } from './secret-rules.ts'
import { filterKinds, type FilterKind, type FilterPolicy } from './filter-policy.ts'
import { SkipError } from './skip-reason.ts'

// Heuristics for text shared automatically. They miss secrets.
//
// Input can be 16 KB of anything, so every repeat below is bounded.

export type Finding = {
  kind: FilterKind
  start: number
  end: number
  // The secret itself, when it may be repeated elsewhere without its label.
  // Never store, log or send it.
  value?: string
}
type Span = Omit<Finding, 'kind'>

function entropy(text: string) {
  const counts = new Map<string, number>()
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1)
  let bits = 0
  for (const n of counts.values()) bits -= (n / text.length) * Math.log2(n / text.length)
  return bits
}

// Stand-ins that people write instead of a value: <token>, ${TOKEN}, ****, xxxx.
const placeholder =
  /^(?:[<[{(]|\$[A-Za-z_{(]|%[({A-Za-z]|\.{2}|…|(.)\1{2,200}$|your(?![a-z])|redacted)/i
const isPlaceholder = (value: string) => !/[a-z0-9]/i.test(value) || placeholder.test(value)

// --- Labelled secrets: "password is …", TOKEN=…, "apiKey": "…"

const label =
  /(pass(?:word|wd|phrase|code)|pwd|(?<![a-z])(?:pass|pw)(?=["'`*_]{0,3}[ \t]{0,4}[:=])|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|credentials?|authorization|cookie)([\w-]{0,30})((?:[?!]|["'`*_)\]]{1,4})?[ \t]{0,4}(?::=|=>|->|→|=(?!=)|:(?!:)|\|)[*_]{0,2}[ \t]{0,4}\n?[ \t]{0,8}|["'`*_)]{0,4}(?:[ \t](?:for|to|of|on|at)(?:[ \t][^\s]{1,60}){1,3})?[ \t]{1,4}(?:is|was)(?:[ \t]{1,4}(?:now|still|currently|just|set to))?[ \t]{0,4}:?[ \t]{0,4}|[ \t]{1,4}|[ \t]{0,4}\n)(?=(["'`*_]{0,3})([^\s"'`]{1,200})([\s\S]?))/gi
// Names such as token_count or tokenizer describe a secret without holding one.
const notValue =
  /^(?:iz|less|[_-]?(?:count|type|name|id|limit|budget|usage|expir|ttl|length|len|size|url|uri|endpoint|path|file|field|input|prefix|format|policy|reset|manager|store|provider|version))/i
const labelWord = /pass|pwd|secret|token|key|credential|auth|cookie/i
const technical =
  /^(?:sha-?\d+|md5|(?:hs|rs|es|ps|ed)\d{3,5}|base\d\d(?:url)?|utf-?\d+|oauth-?[\d.]*|x\.?509|u?int\d+|v?\d+(?:\.\d+)+|\d+(?:\.\d+)?[a-z%]{0,3})$/i
const codeValue =
  /^(?:!|https?:|[A-Za-z_$][\w$.]{0,80}(?:\(|\[)|[A-Za-z_$][A-Za-z_$]{0,40}(?:\??\.[A-Za-z_$][A-Za-z_$]{0,40}){1,6}$)/
const plainWords = new Set(
  (
    'a an and any are as at auth be been but by can cannot empty else false field fields fine for from ' +
    'function good has hash hashes header here if in input invalid it its key later length longer lost ' +
    'missing new never no none not null number object ok on only optional or our out password passwords ' +
    'present private required reset same secret secure session set short still string strong text that the ' +
    'their them there this to token tokens too true type undefined unique unknown unset user valid value ' +
    'via wrong yes your weak what when where which with without'
  ).split(' '),
)
const isPlainWord = (word: string) =>
  plainWords.has(word.toLowerCase()) ||
  /^[a-z]{2,20}(?:ed|ing|able|ible|al|ly)$/i.test(word)

// A rule may match only the start of a secret. Continue to its end, so that no
// part stays behind.
function valueSpan(text: string, start: number, quote = ''): Span {
  let end = start
  const line = text.slice(start, start + 512).split('\n', 1)[0]
  const closing = quote ? line.indexOf(quote) : -1
  if (closing > 0) end += closing
  else {
    while (end < text.length && !/\s/.test(text[end])) end++
    while (end > start + 1 && /["'`.,;:)\]}*|>]/.test(text[end - 1])) end--
  }
  return { start, end, value: text.slice(start, end) }
}

function* labelledSecrets(text: string): Generator<Span> {
  let last = 0
  for (const match of text.matchAll(label)) {
    if (match.index < last || !isLabelledSecret(match)) continue
    const open = match[4]
    const quote = /["'`]/.exec(open)?.[0]
    const span = valueSpan(text, match.index + match[0].length + open.length, quote)
    last = span.end
    yield span
  }
}

function isLabelledSecret(match: RegExpExecArray) {
  const [, name, suffix, separator, open, raw, after] = match
  {
    if (notValue.test(suffix)) return false
    const value = raw.replace(/[.,;:!?)\]}*|]{1,8}$/, '')
    if (isPlaceholder(value) || codeValue.test(value)) return false
    const quoted = /["'`]/.test(open)
    const letters = /[a-z]/i.test(value)
    const digits = value.replace(/\D/g, '').length
    // KEY=value as written in a shell, .env file or query string.
    if (separator === '=') {
      const upper = name === name.toUpperCase()
      if (!letters && !/^pass/i.test(name)) return false
      if (/^(?:true|false|null|undefined)$/i.test(value)) return false
      // Lower case is often a named argument: login(token=access_token)
      if (upper || digits || !(isPlainWord(value) || labelWord.test(value))) return true
      return false
    }
    const bare = !separator.trim()
    if (/^(?:pass|pw)$/i.test(name)) {
      if (value.length >= 6 && letters && digits && !technical.test(value)) return true
      return false
    }
    if (/^pass/i.test(name)) {
      if (technical.test(value) && (bare || letters)) return false
      if (bare) {
        if (value.length >= 6 && letters && digits && /^[^/\\]+$/.test(value)) return true
        return false
      }
      if (digits && value.length >= 4) return true
      if (/[!@#$%^&*~+]/.test(value) && value.length >= 5) return true
      if (!/^[a-z-]{4,}$/i.test(value) || isPlainWord(value)) return false
      // A quote that stays open holds a sentence, such as an error message.
      if (quoted ? /["'`]/.test(after) : /^[a-z-]+$/.test(value)) {
        const ends = quoted || raw !== value || after === '' || after === '\n'
        if (ends && !(/[ \t]$/.test(separator) && separator.includes('=') && !quoted))
          return true
      }
      return false
    }
    if (technical.test(value)) return false
    // Skip file names such as config/prod1.yaml.
    if (/^[\w.@-]*(?:\/[\w.@-]+)*\.[a-z]{1,5}$/i.test(value)) return false
    if (bare) {
      if (value.length >= 20 && letters && digits >= 2 && entropy(value) >= 3.5) return true
      return false
    }
    if (letters && value.length >= 8 && (digits >= 2 || (digits && value.length >= 16)))
      return true
    if (quoted && value.length >= 20 && /[a-z]/.test(value) && /[A-Z]/.test(value))
      if (entropy(value) >= 4) return true
  }
  return false
}

// --- Secrets in request headers and command lines

const bearer = /\bBearer[ \t]{1,4}([^\s"'`]{1,200})/gi
const bearerProse =
  /^(?:tokens?|auth\w*|schemes?|headers?|credentials?|formats?|challenge|realm|or|and|is|are|in|for|with|of|to|from|not)\b/i
const basic = /\bBasic[ \t]{1,4}(?=[a-z+/]{0,200}[A-Z0-9])([A-Za-z0-9+/]{8,200}={0,2})/g
const curlUser = /\s(?:-u|--user)[ =]{0,3}["']?[^\s"':]{1,64}:([^\s"']{3,200})/g

function* headerSecrets(text: string): Generator<Span> {
  const at = (match: RegExpExecArray, value: string) =>
    valueSpan(text, match.index + match[0].length - value.length)
  for (const match of text.matchAll(bearer)) {
    const [all, value] = match
    if (isPlaceholder(value) || bearerProse.test(value)) continue
    if (all.startsWith('B') || /\d/.test(value)) yield at(match, value)
  }
  for (const match of text.matchAll(basic)) {
    const value = match[1]
    if (/=$/.test(value) || (/[a-z]/.test(value) && /[A-Z].*\d|\d.*[A-Z]/.test(value)))
      yield at(match, value)
  }
  if (/\bcurl\b/.test(text))
    for (const match of text.matchAll(curlUser))
      if (!isPlaceholder(match[1])) yield at(match, match[1])
}

// --- Known formats

const formats = secretRules.map(
  ([id, pattern, least]) =>
    [id, new RegExp(pattern.source, pattern.flags + 'g'), least] as const,
)

function* formattedSecrets(text: string): Generator<Span> {
  for (const [id, pattern, least] of formats)
    for (const match of text.matchAll(pattern)) {
      if (entropy(match[0]) < least) continue
      let start = match.index
      let end = start + match[0].length
      if (id === 'private-key-header') {
        yield { start, end: keyEnd(text, end) }
        continue
      }
      while (start > 0 && /[\w-]/.test(text[start - 1])) start--
      const matched = end
      while (end < text.length && /[\w+/=.~%-]/.test(text[end])) end++
      while (end > matched && /[.~%]/.test(text[end - 1])) end--
      // Some patterns include words before the secret.
      yield { start, end, value: text.slice(start, end).split(/\s/).at(-1) }
    }
}

// Remove a private key up to its last line. If that is missing, remove the rest
// of the text when it holds key data, or else only the heading.
function keyEnd(text: string, from: number) {
  const rest = text.slice(from)
  const last = /-----END[^\n]{0,80}?-----/.exec(rest)
  if (last) return from + last.index + last[0].length
  if (/[A-Za-z0-9+/=]{30}/.test(rest)) return text.length
  return from + (/^[ A-Z]{0,20}-{0,5}/.exec(rest)?.[0].length ?? 0)
}

// --- Links

const link = /\b[a-z][a-z0-9+.-]{1,20}:\/\/(?:(?![,;:]\/)[^\s<>"'`|\\^{}]){1,8192}/gi
const secretParameter =
  /^(?:amp;)?(?:[\w.-]{0,40}(?:token|secret|password|passwd|signature|credential|api[_-]?key)|(?:[\w-]{0,20}[_-])?(?:key|sig|auth|code|pwd|pass|otp|jwt|sid|session|sessionid|ticket|assertion)|bb)$/i
const privateHost =
  /^\[(?!::1\])|\.(?:internal|intranet|local|lan|corp|home|private|ts\.net|home\.arpa)$/i
// Loopback, unspecified, broadcast and documentation ranges identify nobody.
const plainAddress = /^(?:127\.|0\.0\.0\.0$|255\.|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/
const ipv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/

function decoded(text: string) {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

function linkKind(url: string): { kind: FilterKind; value?: string } | undefined {
  const scheme = url.slice(0, url.indexOf(':')).toLowerCase()
  if (scheme === 'file') return { kind: 'local-path' }
  const rest = url.slice(scheme.length + 3)
  const authority = rest.split(/[/?#]/, 1)[0]
  const at = authority.lastIndexOf('@')
  if (at >= 0) {
    const colon = authority.indexOf(':')
    const value = authority.slice(colon + 1, at)
    if (colon >= 0 && colon < at && !isPlaceholder(value)) return { kind: 'secret', value }
  }
  const [path, ...parameters] = rest.slice(authority.length).split(/[?#&;]/)
  let local = false
  for (const parameter of parameters) {
    const equals = parameter.indexOf('=')
    const value = decoded(parameter.slice(equals + 1)).replace(/[.,!)\]]{1,8}$/, '')
    if (equals > 0 && value && !isPlaceholder(value))
      if (secretParameter.test(parameter.slice(0, equals))) return { kind: 'secret', value }
    if (startsLocal(value)) local = true
  }
  const web = /^(?:https?|wss?|ftps?|ssh)$/.test(scheme)
  if (!web && /\/(?:home|Users)\/[^/]/.test(path)) local = true
  const host = authority
    .slice(at + 1)
    .replace(/:\d{0,5}$/, '')
    .replace(/[.,;:!?)]{1,8}$/, '')
    .toLowerCase()
  const single =
    web &&
    /^[a-z][a-z0-9_-]*$/.test(host) &&
    !/^(?:localhost|host|hostname|example)$/.test(host)
  if (single || privateHost.test(host) || (ipv4.test(host) && !plainAddress.test(host)))
    return { kind: 'private-address' }
  if (local) return { kind: 'local-path' }
}

// --- Bare addresses

const email =
  /(?<![\w.%+-])([\w.%+-]{1,64})@((?:[a-z0-9-]{1,63}\.){1,6}[a-z]{2,24})(?![\w-])/gi
const plainMail = /(?:^|\.)(?:example\.(?:com|org|net)|example|test|invalid)$/i
const bareIp =
  /(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?!\w|\.\d)|(?<![\w:.])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|[0-9a-f]{3,4}:(?:[0-9a-f]{1,4}:){0,5}(?::[0-9a-f]{1,4}){1,6})(?![\w:])/gi
const internalName =
  /(?<![\w.@/-])(?:[a-z0-9][a-z0-9-]{0,62}\.){1,6}(?:internal|intranet|lan|corp|home\.arpa|ts\.net)(?![\w(-]|\.\w)/gi

function* addresses(text: string): Generator<Span> {
  for (const match of text.matchAll(email)) {
    const [all, user, domain] = match
    // git@host:team/project and icon@2x.png
    if (user === 'git' || /^\dx\./i.test(domain) || plainMail.test(domain)) continue
    yield { start: match.index, end: match.index + all.length }
  }
  for (const pattern of [bareIp, internalName])
    for (const match of text.matchAll(pattern))
      if (!plainAddress.test(match[0]))
        yield { start: match.index, end: match.index + match[0].length }
}

// --- File paths

// Home folders identify a person. Match them after almost any character.
const homePath =
  /(?<![\w.~$@})\]/-])\/{1,3}(?:home|Users|root)(?![\w.-])|(?<![\w/.])~(?:[a-z_][\w-]{0,31})?[\\/]|\$(?:\{HOME\}|HOME\b|env:(?:USERPROFILE|HOME)\b)|%(?:USERPROFILE|HOMEPATH|APPDATA|LOCALAPPDATA)%/g
const drivePath =
  /(?<![A-Za-z0-9])[A-Za-z]:(?:\\|\/(?!\/))[^\s]|(?<!\\)(?:\\{2}[\w.-]{2,64}\\(?!\\)|\\{4}[\w.-]{2,64}\\{2}(?!\\))[\w$.-]{2}|(?<=^|[\s"'`(=])\/\/[\w.-]{1,64}\/[\w$]/gm
const systemPath =
  /(?<![\w.~$@})\]*/-])\/{1,3}(?:etc|var|tmp|usr|opt|mnt|media|srv|private|Volumes|Library|Applications|System|proc|sys|dev|run|boot|bin|sbin|lib|lib64|nix|snap|workspaces?)(?![\w.-])/g
// Any other path from the root, in a position where one can start.
const rootedPath =
  /(?<=^|[\s(=,;|[]|(?<![\w})\]"'`])["'`])\/(?=[\w.@~%+-])[^\s"'`<>|;,)\]]{1,512}/gm
// The same on every machine, so they say nothing about this one.
const fixedPath =
  /(?<![\w.~}/-])\/(?:dev\/(?:null|stdin|stdout|stderr|tty|zero|u?random)|usr\/bin\/env|(?:usr\/)?bin\/(?:ba|z|da)?sh)(?![\w/.-])/g
const webRoute =
  /^\/(?:apis?|v\d{1,2}|graphql|xrpc|t?rpc|rest|oauth2?|\.well-known|healthz?|webhooks?)(?:[/?#:.!]|$)/i
const samplePath = /^\/(?:absolute\/)?path\/to\//
const regexLiteral =
  /^\/(?:\\[^\n]|\[(?:\\[^\n]|[^\]\\\n]){1,100}\]|[^/\\[\n]){1,300}\/[dgimsuvy]{0,8}(?=[ \t]{0,4}(?:[),;.\]}]|$))/m
const beforeRoute =
  /(?:\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s{1,4}["'`]?|\.(?:get|post|put|patch|delete|all|use|route)\(\s{0,4}["'`]|\+\s{0,4}["'`])$/

const localStart = [/\bfile:\/{1,3}/gi, homePath, drivePath, systemPath]
const startsLocal = (text: string) =>
  [homePath, drivePath].some((pattern) => text.search(pattern) >= 0)

function pathSpan(text: string, start: number): Span {
  const quote = /["'`]/.exec(text[start - 1] ?? '')?.[0]
  if (quote) {
    const closing = text
      .slice(start, start + 512)
      .split('\n', 1)[0]
      .indexOf(quote)
    if (closing > 0) return { start, end: start + closing }
  }
  let end = start
  const stop = /[\s"'`<>|;,)\]]/
  while (end < text.length && !stop.test(text[end])) end++
  // Folder names can contain spaces: C:\Users\Sam Lee\x.txt
  if (text.slice(start, end).includes('\\'))
    for (
      let more;
      (more = /^(?: [^\s\\"'`<>|]{1,40}){1,4}\\[^\s"'`<>|;,)\]]{0,255}/.exec(
        text.slice(end, end + 512),
      ));
    )
      end += more[0].length
  while (end > start + 1 && /[.:!?*]/.test(text[end - 1])) end--
  return { start, end }
}

function* localPaths(text: string): Generator<Span> {
  const rest = text.replace(fixedPath, (path) => ' '.repeat(path.length))
  let last: number
  for (const pattern of localStart) {
    last = 0
    for (const match of rest.matchAll(pattern)) {
      if (match.index < last) continue
      const span = pathSpan(rest, match.index)
      last = span.end
      yield span
    }
  }
  last = 0
  for (const match of rest.matchAll(rootedPath)) {
    if (match.index < last) continue
    const [path] = match
    if (webRoute.test(path)) continue
    if (samplePath.test(path) && !path.includes('..')) continue
    if (regexLiteral.test(rest.slice(match.index, match.index + 320))) continue
    // A method, a router call or the end of a joined string: origin + '/callback'
    if (beforeRoute.test(rest.slice(Math.max(0, match.index - 20), match.index))) continue
    const span = pathSpan(rest, match.index)
    last = span.end
    yield span
  }
}

/** Everything the filter recognises, whatever a section's settings. */
export function findings(text: string): Finding[] {
  const found: Finding[] = []
  for (const search of [formattedSecrets, headerSecrets, labelledSecrets])
    for (const span of search(text)) found.push({ kind: 'secret', ...span })
  const secrets = [...found]
  // Hide links from the other checks. A public link is not a path.
  const rest = text.replace(link, (url, start: number) => {
    // Leave the punctuation of the sentence or Markdown around it.
    const end = start + url.replace(/[.,;:!?)\]*]{1,8}$/, '').length
    const result = linkKind(url)
    if (result) found.push({ ...result, start, end })
    // Half a link is no use to a reader and may keep part of the secret.
    if (secrets.some((secret) => secret.start < end && secret.end > start))
      found.push({ kind: 'secret', start, end })
    return ' '.repeat(url.length)
  })
  for (const span of addresses(rest)) found.push({ kind: 'private-address', ...span })
  for (const span of localPaths(rest)) found.push({ kind: 'local-path', ...span })
  return found
}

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
