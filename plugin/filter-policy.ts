// Shared by the server and the panel. Each shared section keeps its own copy.
// The filter is a convenience, not a guarantee. By default it only removes text
// that looks like a secret. Teams with stricter needs opt in to more.

// Most serious first.
export const filterKinds = ['secret', 'private-address', 'local-path'] as const
export type FilterKind = (typeof filterKinds)[number]
export type FilterMode = 'share' | 'redact' | 'skip'
export type FilterPolicy = {
  secret: Exclude<FilterMode, 'share'>
  'private-address': FilterMode
  'local-path': FilterMode
}

export const defaultPolicy: FilterPolicy = {
  secret: 'redact',
  'private-address': 'share',
  'local-path': 'share',
}
export const kindLabels: Record<FilterKind, string> = {
  secret: 'passwords, keys and tokens',
  'private-address': 'internal links, IP and email addresses',
  'local-path': 'file paths from the root or a home folder',
}
export const modeLabels: Record<FilterMode, string> = {
  share: 'Share',
  redact: 'Remove and share the rest',
  skip: 'Skip the whole exchange',
}
export const modesFor = (kind: FilterKind): FilterMode[] =>
  kind === 'secret' ? ['redact', 'skip'] : ['share', 'redact', 'skip']

export const isFilterKind = (value: unknown): value is FilterKind =>
  filterKinds.includes(value as FilterKind)

// Sections made before these settings have none and follow the default. A value
// this version does not know was a deliberate choice, so take the strictest.
export function readPolicy(value?: unknown): FilterPolicy {
  const saved = (value ?? {}) as Record<string, unknown>
  const mode = (kind: FilterKind) =>
    saved[kind] === undefined
      ? defaultPolicy[kind]
      : (modesFor(kind).find((m) => m === saved[kind]) ?? 'skip')
  return {
    secret: mode('secret') as FilterPolicy['secret'],
    'private-address': mode('private-address'),
    'local-path': mode('local-path'),
  }
}

const strictness: Record<FilterMode, number> = { share: 0, redact: 1, skip: 2 }
/** The kinds that `to` lets more of through than `from`, each with its mode in `from`. */
export function looserThan(from: Partial<FilterPolicy>, to: FilterPolicy) {
  const kinds = filterKinds.filter(
    (kind) => from[kind] && strictness[from[kind]] > strictness[to[kind]],
  )
  return Object.fromEntries(
    kinds.map((kind) => [kind, from[kind]]),
  ) as Partial<FilterPolicy>
}
/** For each kind the strictest mode that one of these has. */
export function strictest(policies: Partial<FilterPolicy>[]) {
  const all: Partial<Record<FilterKind, FilterMode>> = {}
  for (const policy of policies)
    for (const kind of filterKinds) {
      const mode = policy[kind]
      const now = all[kind]
      if (mode && (!now || strictness[mode] > strictness[now])) all[kind] = mode
    }
  return all as Partial<FilterPolicy>
}

export const listKinds = (kinds: readonly unknown[]) =>
  filterKinds
    .filter((kind) => kinds.includes(kind))
    .map((kind) => kindLabels[kind])
    .join('; ')

export function describePolicy(policy: FilterPolicy) {
  const titles = { redact: 'Removed', skip: 'Skipped', share: 'Shared' }
  return (['redact', 'skip', 'share'] as const)
    .map((mode) => [titles[mode], listKinds(filterKinds.filter((k) => policy[k] === mode))])
    .filter(([, kinds]) => kinds)
    .map(([title, kinds]) => title + ': ' + kinds + '.')
    .join(' ')
}
