// Which of the connected Spaces have a copy of a thread, and what the open line says about
// them. A Space that hasn't answered is named, so that nobody takes "not found" for "there is
// none".
import { route, type projectHistory } from './history.tsx'
import type { Seen } from './reader.ts'
import { handle, spaceName } from './settings.tsx'

type View = Seen & { history: ReturnType<typeof projectHistory> }
type Entry = NonNullable<ReturnType<NonNullable<View['history']>['forThread']>>
export type Copy = { space: string; name: string; view: View; entry: Entry }
export type Copies = {
  found: Copy[]
  // The names of the Spaces that were read, and of those without an answer.
  read: string[]
  missing: string[]
  // Whether it is too early to speak of a missing answer.
  quiet: boolean
  // The Space where the thread shares now, or would.
  at?: string
  nameOf: (space: string) => string
}

const answered = ({ status, account, history }: View) =>
  status === 'connected' && !!account && history?.space === account.space
// A Space can answer without the account's own records, and only those can be a copy.
const lookedInto = (view: View) => answered(view) && !view.snapshot?.ownMissing
const placeOf = ({ target, account }: View) => (target ?? account)?.space
const ownerOf = (view: View, space: string) => {
  const owner = space.split('/')[1]
  return handle(view, owner) ?? owner
}

export const readersOf = (view?: View) =>
  view?.status === 'connected'
    ? view.account?.readers.map((id) => handle(view, id) ?? id)
    : undefined

// `first` is the Space where the thread shares now, or would. It is `early` while bb hasn't even
// said which Spaces there are.
export function copiesOf(
  views: View[] | null,
  thread: { id: string; projectId: string },
  first?: View,
  early = false,
): Copies {
  // Several accounts in one Space are one Space. It was read only if all of them were, because
  // each knows only its own copies.
  const spaces = new Map<string, View[]>()
  for (const view of views ?? []) {
    const space = placeOf(view)
    if (space) spaces.set(space, [...(spaces.get(space) ?? []), view])
  }
  const all = [...spaces.keys()]
  const nameOf = (space: string) => {
    const name = spaceName(space)
    if (/did:/i.test(name)) return 'Check access'
    return all.some((other) => other !== space && spaceName(other) === name)
      ? `${name} (${ownerOf(spaces.get(space)![0], space)})`
      : name
  }
  const found: Copy[] = []
  const read: string[] = []
  const waiting: View[] = []
  const missing: string[] = []
  for (const [space, rows] of spaces) {
    const name = nameOf(space)
    const known = rows.filter(lookedInto)
    const copy = known
      .map((view) => ({ space, name, view, entry: view.history!.forThread(thread) }))
      // Of two in one Space, the one of the account that shares now.
      .sort((a, b) => Number(b.view === first) - Number(a.view === first))
      .find((row): row is Copy => !!row.entry)
    if (copy) found.push(copy)
    else if (known.length === rows.length) read.push(name)
    else {
      missing.push(name)
      waiting.push(...rows.filter((view) => !known.includes(view)))
    }
  }
  const at = first && placeOf(first)
  found.sort((a, b) => Number(b.space === at) - Number(a.space === at))
  return {
    ...{ found, read, missing, at, nameOf },
    // Also while bb looks again at what it had before.
    quiet:
      early ||
      waiting.some((v) => v.reading === 'quiet' || (v.wait === 'reading' && !v.reading)),
  }
}

function Names({ names, or }: { names: string[]; or?: boolean }) {
  return new Intl.ListFormat('en-GB', { type: or ? 'disjunction' : 'conjunction' })
    .formatToParts(names)
    .map(({ type, value }, i) => (type === 'element' ? <bdi key={i}>{value}</bdi> : value))
}
const Spaces = ({ names }: { names: string[] }) =>
  names.length > 3 ? `the ${names.length} connected Spaces` : <Names names={names} or />

// `to` names the Space where new messages go, if they certainly go there. `off` says that they
// certainly stay here. Otherwise nothing is promised about them.
export function AboutCopies({
  copies: { found, read, missing, quiet, at },
  to,
  off,
}: {
  copies: Copies
  to?: string
  off: boolean
}) {
  const unread = missing.length > 0 && !quiet
  if (!found.length) {
    if (quiet) return null
    if (!read.length && !missing.length) return <div>Earlier copies cannot be checked.</div>
    if (!read.length)
      return (
        <div>
          bb can’t look into <Spaces names={missing} /> right now, so there can be{' '}
          {missing.length > 1 ? 'copies' : 'a copy'} of this thread.
        </div>
      )
    return (
      <div>
        No copy of this thread found in{' '}
        {unread ? <Names names={read} or /> : <Spaces names={read} />}.{' '}
        {unread ? (
          <>
            bb can’t look into <Names names={missing} or /> right now, so there can be one
            there.
          </>
        ) : (
          'bb looked only there, so another Space can still have one.'
        )}
      </div>
    )
  }
  const many = found.length > 1
  const here = found.some((copy) => copy.space === at)
  const them = many ? 'those copies' : 'that copy'
  return (
    <div>
      {many ? 'There are copies' : 'There is a copy'} of this thread in{' '}
      <Names names={found.map((copy) => copy.name)} />, but messages can be missing from{' '}
      {many ? 'them' : 'it'}.
      {to && (many || !here) && (
        <>
          {' '}
          New messages go {here && 'only '}to <bdi>{to}</bdi>
          {!here && `, not to ${them}`}.
        </>
      )}
      {off
        ? ` ${many ? 'They stay' : 'It stays'} there, although sharing is off.`
        : here && ` If you stop sharing, ${many ? 'the copies stay' : 'the copy stays'}.`}
      {unread && (
        <>
          {' '}
          bb can’t look into <Names names={missing} or /> right now, so there can be another
          one there.
        </>
      )}
    </div>
  )
}

// Who can read which copy. The Space where the thread shares now, or would, is the first one.
export function WhoReads({
  copies: { found, at, nameOf },
  view,
  active,
  off,
}: {
  copies: Copies
  view?: View
  active: boolean
  off: boolean
}) {
  // Another account in the same Space knows the readers too.
  const here = readersOf(view) ? view : found.find((copy) => copy.space === at)?.view
  // While it shares nowhere, only the copies matter.
  const now = off && found.length ? [] : [{ view: here, space: at }]
  const others = found.filter((copy) => now.length === 0 || copy.space !== at)
  const alone = others.length === 1 && !now.length
  return [
    ...now.map((row) => ({ ...row, lead: active ? 'Space · ' : 'Current Space · ' })),
    ...others.map((row) => ({ ...row, lead: alone ? 'Current Space · ' : 'Copy in ' })),
  ].map(({ view, space, lead }) => {
    if (!view || !readersOf(view) || !space) return null
    return (
      <div key={space}>
        {lead}
        {nameOf(space)} · Owner · {ownerOf(view, space)}
        <br />
        Current readers · {readersOf(view)?.join(', ')}
      </div>
    )
  })
}
