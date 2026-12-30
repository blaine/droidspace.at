// Says once that sharing or lookups were turned on, that more is shared than before,
// or that sharing was on and is off again, unless this browser did it.
// Nobody can tell who did, so the words don't say it. What was seen stays in the
// browser: if a request to the server could mark it, an agent could do that too.
import { useBbNavigate, useRpc } from '@get-bb/plugin-sdk/app'
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { useAppeared } from './appeared.ts'
import { projectCollections } from './conversation.tsx'
import { panel, route } from './history.tsx'
import { conjunction, handle, owns, projectNames, spaceName } from './settings.tsx'
import {
  filterKinds,
  kindLabels,
  readPolicy,
  strictest,
  type FilterPolicy,
} from './filter-policy.ts'
import { because, deleted, people, type Cause } from './says.ts'
import type { Reading, Seen } from './reader.ts'
import type { OnNow, State, contract } from './server.ts'

export const noticeStyles = `
.ds-notice{display:grid;gap:14px;border:1px solid var(--ds-outline);border-radius:10px;background:var(--ds-fill);padding:14px 18px}
.ds-notice article{display:grid;gap:6px}
.ds-notice article+article{border-top:1px solid var(--ds-outline);padding-top:14px}
.ds-notice .ds-actions{justify-content:flex-start}
.ds-notice button[aria-disabled=true]{cursor:default;opacity:.5}
`

const storageKey = 'droidspace.expected.v1'
// If the browser stores nothing, this page still remembers.
let kept: string[] = []
// Own clicks that wait for their answer. The new state can arrive before it.
let running = 0
// What was undone here stands in the place of its notice until it is closed.
type Undone = Pick<News, 'id' | 'of' | 'projectId' | 'changes'> & {
  // Stopping ends every notice about the section, the others only their own.
  kind: News['kind']
  text: string
}
let undone: Undone[] = []
const listeners = new Set<() => void>()
function expected(): string[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]')
    return Array.isArray(saved) ? [...saved, ...kept] : kept
  } catch {
    return kept
  }
}
function expect(id: string) {
  const ids = [...new Set([...expected(), id])].slice(-200)
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(ids))
    kept = []
  } catch {
    kept = ids
  }
}
const tell = () => listeners.forEach((notify) => notify())
function subscribe(notify: () => void) {
  listeners.add(notify)
  window.addEventListener('storage', notify)
  return () => {
    listeners.delete(notify)
    window.removeEventListener('storage', notify)
  }
}
const snapshot = () => (running ? null : JSON.stringify(expected()))

/** Turn something on, or widen it, from this browser, which then needs no notice about it. */
export async function own<T>(
  change: () => Promise<T>,
  // The IDs of what changed.
  ids: (said: T) => string[] = (said) => (typeof said === 'string' ? [said] : []),
) {
  running++
  tell()
  try {
    const said = await change()
    ids(said).forEach(expect)
    return said
  } finally {
    running--
    tell()
  }
}

/** One confirmation covers many projects, and each can still have a notice of its own. */
export const letIn = (id: string, sectionId: string) => id + '/' + sectionId

const stopping = new Set<string>()
/** Stop a section from this browser, which then needs no notice that it was on. */
export async function ownStop(sectionId: string, stop: () => Promise<boolean>) {
  // The new state can say that it is off before the answer does.
  stopping.add(sectionId)
  try {
    const done = await stop()
    if (done) expect(sectionId)
    return done
  } finally {
    stopping.delete(sectionId)
    tell()
  }
}

type Group = OnNow['groups'][number]
type Ended = NonNullable<OnNow['ended']>[number]
type News = {
  id: string
  // The section or the lookups that it is about.
  of: string
  // What "Keep it" covers, and every change of this kind that still holds.
  ids: string[]
  changes: string[]
  since: number
  projectId: string
  space: string
  // Only with an account, so that it can say who reads and writes there.
  view?: State
  // Without one: the answer is still to come. Otherwise it failed.
  reading?: Reading
} & (
  | { kind: 'lookups' }
  // Nothing is left to undo. `again` if the project has another section by now.
  | { kind: 'ended'; section: Ended; again: boolean }
  // One confirmation, in every project where this browser hasn't seen it.
  | { kind: 'readers'; groups: Group[]; readers: string[] }
  | {
      kind: 'sharing' | 'opened' | 'filter'
      group: Group
      // Only a section that can share now can be changed. Any can be stopped.
      enabled: boolean
      // Why it is paused, if anybody knows. `unsure` if it may be shared or not.
      cause?: Cause
      unsure: boolean
      // What the filter did before with the kinds that it lets more of through now.
      from: Partial<FilterPolicy>
    }
)
type Section = Extract<News, { group: Group }>
// What bb says is on. Without that answer, what came with the Spaces.
const listed = (views: State[] | null, on: OnNow | null): OnNow =>
  on ?? {
    groups: views?.flatMap((v) => v.groups) ?? [],
    lookups: views?.flatMap((v) => v.lookups ?? []) ?? [],
  }
function useKnown() {
  const seen = useSyncExternalStore(subscribe, snapshot)
  return seen === null ? null : new Set<string>(JSON.parse(seen))
}
/** Says since when a section takes threads of other projects, until that was seen. */
export function useOpened() {
  const known = useKnown()
  return ({ opened }: Pick<Group, 'opened'>) =>
    known && opened && !known.has(opened.id) ? when(opened.at) : undefined
}
/** What was turned on or widened, still is, and this browser neither did nor saw. */
export function useNews(views: Seen[] | null, on: OnNow | null): News[] {
  const known = useKnown()
  if (!known) return []
  const news = new Map<string, News>()
  const { groups, lookups, ended = [] } = listed(views, on)
  for (const section of ended) {
    const { sectionId: id, projectId, space, until: since } = section
    if (known.has(id) || stopping.has(id)) continue
    const seen = answer(views, (v) => owns(v, section))
    const again = groups.some((g) => g.projectId === projectId)
    const about = { of: id, ids: [id], changes: [id], since, projectId, space, ...seen }
    news.set(id, { ...about, kind: 'ended', id, section, again })
  }
  for (const group of groups) {
    const { sectionId: of, since, projectId, space, opened, loosened = [] } = group
    const joined = (group.joined ?? []).map((row) => ({ ...row, key: letIn(row.id, of) }))
    const seen = answer(views, (v) => owns(v, group))
    const { view, reading } = seen
    const now = view?.groups.find((g) => g.sectionId === of)
    const enabled = !!now?.enabled
    // bb itself knows when the section was renamed or deleted. The rest only the Space knows.
    const cause: Cause | undefined =
      group.paused ??
      now?.paused ??
      (views?.some((v) => v.problem && owns(v, group)) ? 'stopped' : undefined)
    const fresh = loosened.filter(({ id }) => !known.has(id))
    const about = {
      ...{ of, projectId, space, ...seen, group, enabled, cause },
      unsure: !!views?.length && !enabled && !cause && !reading,
      from: strictest(fresh.map((change) => change.from)),
    }
    const loosenedIds = loosened.map(({ id }) => id)
    if (since && !known.has(of)) {
      // One notice for each section. This one covers whatever came after it, so it
      // has to name all of that: `follows` does.
      const joins = joined.map(({ key }) => key)
      const ids = [of, ...(opened ? [opened.id] : []), ...loosenedIds, ...joins]
      news.set(of, { ...about, kind: 'sharing', id: of, ids, changes: [of], since })
      continue
    }
    if (opened && !known.has(opened.id)) {
      const { id, at } = opened
      news.set(id, { ...about, kind: 'opened', id, ids: [id], changes: [id], since: at })
    }
    for (const { id, at, key, readers } of joined) {
      if (known.has(key)) continue
      const row = news.get(id)
      if (row?.kind === 'readers') {
        row.ids.push(key)
        row.groups.push(group)
        row.readers = [...new Set([...row.readers, ...readers])]
        continue
      }
      const one = { of, ids: [key], changes: [id], projectId, space, ...seen, readers }
      news.set(id, { ...one, kind: 'readers', id, since: at, groups: [group] })
    }
    const last = fresh.at(-1)
    if (last) {
      const { id, at } = last
      const ids = fresh.map((change) => change.id)
      news.set(id, { ...about, kind: 'filter', id, ids, changes: loosenedIds, since: at })
    }
  }
  for (const { id, since, projectId, space, connectionId } of lookups) {
    const seen = answer(views, (v) => v.target?.connectionId === connectionId)
    if (since && !known.has(id)) {
      const one = { of: id, ids: [id], changes: [id] }
      news.set(id, { kind: 'lookups', id, ...one, since, projectId, space, ...seen })
    }
  }
  return [...news.values()].sort((a, b) => b.since - a.since)
}

// Its Space, once that has answered, and otherwise how the wait for it stands.
function answer(views: Seen[] | null, its: (view: Seen) => boolean) {
  const view = views?.find((v) => v.account && its(v))
  // Without any Spaces yet, the first answer is still to come.
  const reading = views ? views.find((v) => v.reading && its(v))?.reading : 'reading'
  return { view, reading: view ? undefined : reading }
}

const useUndone = () => useSyncExternalStore(subscribe, () => undone)
// Changed again since then, so the message is over.
function replaced({ kind, of, projectId, changes }: Undone, { groups, lookups }: OnNow) {
  if (kind === 'lookups')
    return lookups.some((on) => on.projectId === projectId && on.id !== of)
  if (kind === 'sharing')
    return groups.some((g) => g.projectId === projectId && g.sectionId !== of)
  const group = groups.find((g) => g.sectionId === of)
  const now = kind === 'opened' ? [group?.opened] : (group?.loosened ?? [])
  return now.some((change) => change && !changes.includes(change.id))
}
// What it says about a section holds as long as that one shares.
const applies = ({ kind, of }: Undone, { groups }: OnNow) =>
  kind === 'lookups' || kind === 'sharing' || groups.some((g) => g.sectionId === of)

type Projects = readonly { id: string; name: string }[]
const about = (news: News, projects: Projects) =>
  projectNames(
    news.kind === 'readers' ? news.groups.map((g) => g.projectId) : [news.projectId],
    projects,
  )
function headline(news: News, projects: Projects) {
  const name = about(news, projects)
  switch (news.kind) {
    case 'readers': {
      const { view, reading, readers } = news
      // The names come with the answer.
      if (reading) return `New readers were confirmed for ${name}`
      const people = readers.map((id) => (view && handle(view, id)) ?? id)
      return `New readers were confirmed for ${name}: ${conjunction(people)}`
    }
    case 'sharing':
      return `Sharing was turned on for ${name}`
    case 'lookups':
      return `Lookups were turned on for ${name}`
    case 'opened':
      return `Sharing for ${name} was opened to threads of other projects`
    case 'ended':
      return `Sharing was on for ${name}`
    case 'filter':
      return `The filter for ${name} was changed and lets more through`
  }
}
export const newsLabel = (news: News[], projects: Projects) =>
  news.length === 1 ? headline(news[0], projects) : news.length + ' changes in Droidspace'

function moment(time: number) {
  const date = new Date(time)
  const day = date.toLocaleDateString(undefined, { dateStyle: 'long' })
  const hour = date.toLocaleTimeString(undefined, { timeStyle: 'short' })
  const today = date.toDateString() === new Date().toDateString()
  return { day, hour, today }
}
export function date(time: number) {
  const { day, hour } = moment(time)
  return `${day} at ${hour}`
}
export function when(time: number) {
  const { hour, today } = moment(time)
  return today ? `today at ${hour}` : date(time)
}
function period(since: number, until: number) {
  const [first, last] = [moment(since), moment(until)]
  if (first.day !== last.day) return ` from ${date(since)} to ${when(until)}`
  const day = first.today ? ', today' : ` on ${first.day}`
  if (first.hour === last.hour) return `${day} at ${first.hour}`
  return `${day} from ${first.hour} to ${last.hour}`
}
export const turnedOn = (since?: number) =>
  since ? 'Turned on ' + date(since) : 'Turned on: date not recorded'

// The names of the kinds have commas and "and" of their own.
const list = (kinds: string[]) =>
  kinds.length < 2 ? kinds.join() : kinds.slice(0, -1).join(', ') + ', and ' + kinds.at(-1)
// The kinds that the filter lets more of through now, by what it does with them.
function looser({ from, group: { policy } }: Section) {
  const now = readPolicy(policy)
  const labels = (mode: string) =>
    filterKinds.filter((k) => from[k] && now[k] === mode).map((k) => kindLabels[k])
  return { shared: labels('share'), removed: labels('redact') }
}
/** What leaves this bb now and didn't before. */
function letsThrough(news: Section, when: string, space: string) {
  const { group, unsure } = news
  const { name } = group
  const kinds = looser(news)
  const [shared, removed] = [list(kinds.shared), list(kinds.removed)]
  // What the filter does is certain. The condition belongs to what goes there, and stands once.
  const go =
    when && !shared
      ? `${unsure ? 'If this is shared' : 'When sharing goes on'}, they go`
      : 'They go'
  return [
    shared &&
      (when
        ? `${when}new messages in the section “${name}” are shared with ${shared}.`
        : `New messages in the section “${name}” are now shared with ${shared}.`),
    removed &&
      `Messages with ${removed} used to stay here. ${
        when
          ? 'Now the filter lets them through, but takes out what it finds.'
          : 'Now they are shared without what the filter finds.'
      }`,
    `${go} to ${space}.`,
  ]
    .filter(Boolean)
    .join(' ')
}

/** The same in one sentence, for a notice that also covers it. */
function filterToo(news: Section) {
  const { shared, removed } = looser(news)
  const rest = `messages with ${list(removed)}, but without what the filter finds`
  const all = [...shared, ...(removed.length ? [rest] : [])]
  return (
    all.length > 0 &&
    `The filter was changed since then and lets more through: ${list(all)}.`
  )
}

function names(view: State, ids: readonly string[]) {
  const text = people(ids, (id) => handle(view, id), view.account?.did)
  return text === 'You' ? 'Only you' : text
}

// A short wait says nothing, but keeps the place of what comes.
const checking = (who: string, reading?: Reading) =>
  !reading ? (
    `${who} can’t be checked right now.`
  ) : reading === 'quiet' ? (
    <span aria-hidden="true" style={{ visibility: 'hidden' }}>
      {who} is still being checked.
    </span>
  ) : (
    `${who} is still being checked.`
  )
// While nothing goes there, nobody can read "them".
const canRead = ({ view, reading }: Pick<News, 'view' | 'reading'>, what = 'them') =>
  view?.account
    ? `${names(view, view.account.readers)} can read ${what} now.`
    : checking(`Who can read ${what}`, reading)
const Sentences = ({ all }: { all: ReactNode[] }) =>
  all.filter(Boolean).map((one, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      {one}
    </Fragment>
  ))
// Whoever sees a notice looks for this next, and Droidspace stores it nowhere.
const noRecord = (kind: News['kind']) =>
  `Droidspace has no record of who ${
    {
      sharing: 'turned sharing on',
      ended: 'turned sharing on',
      lookups: 'turned lookups on',
      opened: 'opened it to other projects',
      filter: 'changed the filter',
      readers: 'confirmed them',
    }[kind]
  }.`

/** What follows from sharing that is on. */
function follows(news: Section): ReactNode[] {
  const { kind, group, view, cause, unsure } = news
  const space = 'the Space ' + spaceName(news.space)
  const over = cause === 'section-deleted'
  const when = unsure
    ? 'If it is, '
    : !cause
      ? ''
      : cause === 'returning'
        ? 'When you do, '
        : cause === 'agreement'
          ? 'When it does, '
          : // Something else can still wait after that.
            'When it goes on, '
  const where = `${kind === 'opened' ? 'every thread of ' : ''}the section “${group.name}”`
  return [
    unsure && 'We can’t tell right now whether this is shared.',
    cause &&
      (cause === 'agreement'
        ? 'Sharing is paused, and goes on by itself once you agree to what stays readable if you are removed or made a reader.'
        : cause === 'returning'
          ? 'Sharing is paused until you confirm that what you shared before becomes readable again.'
          : cause === 'readers'
            ? 'Sharing is paused until you confirm who can read.'
            : over
              ? 'Nothing is shared. ' + deleted
              : 'Sharing is paused. ' + because(cause, group.name)),
    !over &&
      (kind === 'filter'
        ? letsThrough(news, when, space)
        : `${when ? when + 'new' : 'New'} messages in ${where} go to ${space}.`),
    !over &&
      kind === 'sharing' &&
      group.anyProject &&
      'Threads of other projects in this section share too.',
    !over && kind === 'sharing' && filterToo(news),
    canRead(news, cause && 'what is there'),
    kind !== 'filter' && view?.account && 'Everybody who is added later can too.',
    'What was shared stays there.',
    noRecord(kind),
  ]
}

function sent({ count, confirmed }: Ended) {
  if (!confirmed) return 'Messages may have gone'
  if (!count) return 'Messages and their answers went'
  return count === 1
    ? '1 message and its answer went'
    : `${count} messages and their answers went`
}

function Past({
  news: { section, again, view, reading, id },
  title,
  leave,
}: {
  news: News & { kind: 'ended' }
  title: string
  leave: (from: HTMLElement) => void
}) {
  const navigate = useBbNavigate()
  const { space, did, last } = section
  return (
    <article tabIndex={-1}>
      <strong>
        {title}
        {period(section.since, section.until)}.{!again && ' It is off now.'}
      </strong>
      <p>
        {sent(section)} to the Space {spaceName(space)}. {canRead({ view, reading })}
        {view?.account && ' Everybody who is added later can too.'} What was shared stays
        there. {noRecord('ended')}
      </p>
      <div className="ds-actions">
        {last && view?.account && (
          <button
            className="ds-primary"
            onClick={() =>
              navigate.toPluginPanel(panel, {
                subPath: route({
                  space,
                  repo: did,
                  collection: projectCollections(space)[1],
                  rkey: last + ':r',
                }),
              })
            }
          >
            See what was shared
          </button>
        )}
        <button
          onClick={(event) => {
            leave(event.currentTarget)
            expect(id)
            tell()
          }}
        >
          Close
        </button>
      </div>
    </article>
  )
}

type Way = {
  ends: Undone['kind']
  here: string
  press: string
  run: () => Promise<string | boolean>
  done: string
  failed: string
  // It stands there and does nothing yet.
  waits?: boolean
}
// What the button of a notice does goes by what is known of the Space, and that can change just
// as somebody presses it. So it keeps its meaning while the pointer or the keyboard is on it, and
// after a change it ignores a press that was still meant for the old one.
const meant = 1000
function useSteady<T extends { press: string; waits?: boolean }>(next: T) {
  const button = useRef<HTMLButtonElement>(null)
  const held = useRef(next)
  const changed = useRef(-Infinity)
  const [, look] = useState(0)
  const { press, waits } = held.current
  const at = button.current
  const used = !!at && (at === document.activeElement || at.matches(':hover'))
  // One that only waits can't be pressed, so nobody is about to.
  const back = press === next.press || waits || !used ? next : held.current
  // `held` is what is on the screen, so it changes only once that is drawn.
  useLayoutEffect(() => {
    if (held.current.press !== back.press) changed.current = performance.now()
    held.current = back
  })
  const left = () => look((n) => n + 1)
  return {
    back,
    early: () => performance.now() - changed.current < meant,
    hold: { ref: button, onBlur: left, onPointerLeave: left },
  }
}

function Item({
  news,
  projects,
  leave,
}: {
  news: Exclude<News, { kind: 'ended' }>
  projects: Projects
  leave: (from: HTMLElement) => void
}) {
  const rpc = useRpc<typeof contract>()
  const [busy, saving] = useState(false)
  const [failed, fail] = useState('')
  const { kind, projectId, view, reading, id, of, ids, changes } = news
  const { day, hour, today } = moment(news.since)
  const space = 'the Space ' + spaceName(news.space)
  const name = about(news, projects)
  const stays = `What was shared stays in ${space}.`
  // The way back that belongs to this change. Stopping needs no Space, and what
  // changes a section does, so there it stops while the section can't share.
  function wayBack(): Way {
    if (news.kind === 'lookups')
      return {
        ends: kind,
        here: 'turn them off',
        press: 'Turn off lookups',
        run: () => rpc.call('lookups', { on: false, projectId }),
        done: `Lookups are off for ${name}.`,
        failed: 'Could not turn lookups off. They may still be on. Try again.',
      }
    // Nobody can be taken off the list here, only by the owner of the Space.
    if (news.kind === 'readers')
      return {
        ends: 'sharing',
        here: 'stop it',
        press:
          news.groups.length > 1
            ? `Stop sharing from these ${news.groups.length} projects`
            : 'Stop sharing',
        run: async () => {
          const rows = await Promise.all(
            news.groups.map(({ projectId, sectionId }) =>
              ownStop(sectionId, () => rpc.call('stop', { projectId, sectionId })),
            ),
          )
          return rows.every(Boolean)
        },
        done: `Sharing stopped for ${name}. ${stays}`,
        failed: 'Could not stop sharing. It may still be on. Try again.',
      }
    const account = view?.account
    // Mostly the answer is here in a moment. Until then its own button stands there and does
    // nothing, or the same place would mean something else a moment later.
    const waits = reading === 'quiet' && !news.cause
    if (news.kind !== 'sharing' && (waits || (account && news.enabled))) {
      const change = { ...account!, projectId, sectionId: of, consent: true as const }
      if (news.kind === 'opened')
        return {
          ...{ ends: kind, waits },
          here: 'limit it',
          press: `Limit to ${name}`,
          run: () => rpc.call('scope', { ...change, anyProject: false }),
          done: `Only threads of ${name} share in this section now. ${stays}`,
          failed:
            'Could not limit it. Other projects may still share. Try again, or stop sharing in Settings.',
        }
      return {
        ...{ ends: kind, waits },
        here: 'change it back',
        press: 'Change it back',
        // Somebody may have made it stricter since this panel last looked.
        run: () => rpc.call('filter', { ...change, policy: news.from, tighten: true }),
        done: `The filter for ${name} is as strict as before. ${stays}`,
        failed:
          'Could not change the filter. It may still let more through. Try again, or stop sharing in Settings.',
      }
    }
    return {
      ends: 'sharing',
      here: 'stop it',
      press: 'Stop sharing',
      run: () => ownStop(of, () => rpc.call('stop', { projectId, sectionId: of })),
      done: `Sharing stopped for ${name}. ${stays}`,
      failed: 'Could not stop sharing. It may still be on. Try again.',
    }
  }
  const { back, early, hold } = useSteady<Way>(wayBack())
  const waits = !!back.waits
  async function undo() {
    if (busy || waits || early()) return
    saving(true)
    fail('')
    try {
      if (!(await back.run())) return fail(back.failed)
      const row = { kind: back.ends, id, of, projectId, changes, text: back.done }
      undone = [...undone, row]
      tell()
    } catch {
      fail(back.failed)
    } finally {
      saving(false)
    }
  }
  return (
    <article tabIndex={-1}>
      <strong>
        {headline(news, projects)}
        {today ? ', today' : ' on ' + day} at {hour}. If you didn’t expect this, {back.here}{' '}
        here.
      </strong>
      {news.kind === 'lookups' ? (
        <p>
          Agents in every thread of this project can read {space}. That shares nothing.{' '}
          {view?.account?.writers
            ? names(view, view.account.writers) + ' can write there now.'
            : checking('Who can write there', reading)}{' '}
          Your agents will read what is written there. {noRecord(news.kind)}
        </p>
      ) : news.kind === 'readers' ? (
        <p>
          {news.readers.every((id) => view?.account?.readers.includes(id)) &&
            `What is shared from ${news.groups.length > 1 ? 'these projects' : 'this project'} reaches them too. `}
          {canRead(news, 'what is in ' + space)} What was shared stays there.{' '}
          {noRecord(news.kind)}
        </p>
      ) : (
        <p>
          <Sentences all={follows(news)} />
        </p>
      )}
      {failed && <p role="alert">{failed}</p>}
      <div className="ds-actions">
        {/* A disabled button would lose the focus. These ignore a press instead. */}
        <button
          {...hold}
          className="ds-primary"
          aria-disabled={busy || waits}
          onClick={undo}
        >
          {back.press}
        </button>
        <button
          aria-disabled={busy}
          onClick={(event) => {
            if (busy) return
            leave(event.currentTarget)
            for (const seen of ids) expect(seen)
            tell()
          }}
        >
          {kind === 'sharing'
            ? 'Keep it on'
            : kind === 'lookups'
              ? 'Keep them on'
              : 'Keep it'}
        </button>
      </div>
    </article>
  )
}

function Done({
  row,
  last,
  leave,
}: {
  row: Undone
  last: boolean
  leave: (from: HTMLElement) => void
}) {
  const ref = useRef<HTMLElement>(null)
  // The button that was pressed is gone. The new state also redraws the panel, so
  // the last message takes the focus again if it was lost, but never from where
  // somebody put it.
  useEffect(() => {
    const active = document.activeElement
    if (last && (!active || active === document.body)) ref.current?.focus()
  }, [])
  return (
    <article ref={ref} tabIndex={-1}>
      <div className="ds-line">
        <strong role="status">{row.text}</strong>
        <button
          onClick={(event) => {
            leave(event.currentTarget)
            undone = undone.filter((other) => other !== row)
            tell()
          }}
        >
          Close
        </button>
      </div>
    </article>
  )
}

/** The notices that a panel shows now. Asks no Space, so it needs no `views`. */
export function useNotices(views: Seen[] | null, on: OnNow | null) {
  const now = listed(views, on)
  const rows = useUndone().filter((row) => !replaced(row, now))
  useEffect(() => {
    if (rows.length === undone.length) return
    undone = rows
    tell()
  })
  const done = rows.filter((row) => applies(row, now))
  const news = useNews(views, on).filter(
    ({ id, of }) =>
      !done.some((row) => row.id === id || (row.kind === 'sharing' && row.of === of)),
  )
  return { done, news }
}

/** Stands above the tabs, for every project and Space, also without access. */
export function Changes({
  done,
  news,
  projects,
}: ReturnType<typeof useNotices> & { projects: Projects }) {
  // The next notice moves up to where the last one was.
  useAppeared([...done, ...news].map((row) => row.id).join() || undefined)
  const left = useRef<Element | null>(null)
  // From a notice that goes, on to the next one, and at last to the open tab.
  useEffect(() => {
    const hub = left.current
    left.current = null
    hub
      ?.querySelector<HTMLElement>('.ds-notice article, .ds-tabs [aria-current=page]')
      ?.focus()
  })
  const leave = (from: HTMLElement) => {
    left.current = from.closest('.ds-hub')
  }
  if (!news.length && !done.length) return null
  return (
    <section className="ds-notice" aria-label="Changes in Droidspace">
      {done.map((row) => (
        <Done key={row.id} row={row} last={row === undone.at(-1)} leave={leave} />
      ))}
      {news.map((item) =>
        item.kind === 'ended' ? (
          <Past key={item.id} news={item} title={headline(item, projects)} leave={leave} />
        ) : (
          <Item key={item.id} news={item} projects={projects} leave={leave} />
        ),
      )}
    </section>
  )
}
