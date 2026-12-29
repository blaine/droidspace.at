import { recall } from '../src/recall.mjs'
import { useId, useMemo } from 'react'
import {
  Conversation,
  lookFirst,
  type Ask,
  type ConversationRequest,
} from './conversation.tsx'
import { day, Decision, Gone, mostCited, withAnswered } from './decision.tsx'
import { useAppeared } from './appeared.ts'
import { changed, says, type Sent, type Step } from './sent.ts'
import { useKept } from './kept.ts'
import { useBbNavigate } from '@get-bb/plugin-sdk/app'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

type Ref = { space: string; repo: string; collection: string; rkey: string }
export type Snapshot = {
  space: string
  // Accounts whose records are here, although they can no longer share.
  cannotShare?: string[]
  records: Array<Omit<Ref, 'space'> & { value: Thread | Message | Git }>
}
type Local = { projectId: string; id: string }
type Binding = Local & { target: Ref }
type Base = { createdAt: string }
type Thread = Base & { title: string }
type Message = Base & {
  thread: Ref
  speaker: string
  kind: string
  text: string
  replyTo?: Ref
  citations?: Ref[]
  to?: string[]
}
type Git = Base & {
  thread: Ref
  repository: string
  oid: string
  citations: Ref[]
}
type Entry = Ref & { value: Thread | Message | Git }
type Edge = { relation: string; target: Ref }
const identity = ({ space, repo, collection, rkey }: Ref) => ({
  space,
  repo,
  collection,
  rkey,
})
const key = (r: Ref) => JSON.stringify(identity(r))
export const route = (r: Ref) => encodeURIComponent(key(r))
export const panel = 'droidspace'

function add<T>(map: Map<string, T[]>, id: string, item: T) {
  const items = map.get(id) ?? []
  items.push(item)
  map.set(id, items)
}

// Build once at the authorization boundary. Replace the whole projection on refresh.
export function projectHistory(snapshot: Snapshot | null, bindings: Binding[] = []) {
  if (!snapshot) return null
  const { space } = snapshot
  const entries: Entry[] = snapshot.records.map((record: Omit<Entry, 'space'>) => ({
    ...record,
    space,
  }))
  const lookup = new Map(entries.map((e) => [key(e), e]))
  const children = new Map<string, Entry[]>()
  const related = new Map<string, Edge[]>()
  const commits = new Map<string, Entry[]>()
  const threads = entries.filter((e) => 'title' in e.value)
  for (const e of entries) {
    const v = e.value
    if ('title' in v) continue
    add(children, key(v.thread), e)
    function connect(target: Ref, forward: string, back: string) {
      add(related, key(e), { relation: forward, target })
      add(related, key(target), { relation: back, target: e })
    }
    if ('replyTo' in v && v.replyTo) connect(v.replyTo, 'Reply to', 'Reply')
    for (const c of v.citations ?? []) connect(c, 'Cites', 'Cited by')
    if ('oid' in v) add(commits, JSON.stringify([v.repository, v.oid]), e)
  }
  for (const group of children.values())
    group.sort(
      (a, b) =>
        Date.parse(a.value.createdAt) - Date.parse(b.value.createdAt) ||
        Number('speaker' in a.value && a.value.speaker === 'assistant') -
          Number('speaker' in b.value && b.value.speaker === 'assistant'),
    )
  for (const group of commits.values()) {
    for (const e of group)
      for (const other of group) {
        if (e !== other) add(related, key(e), { relation: 'Same commit', target: other })
      }
  }
  const local = new Map<string, Local>()
  const shared = new Map<string, Entry>()
  const localKey = ({ id, projectId }: Local) => JSON.stringify([projectId, id])
  for (const b of bindings) {
    const e = lookup.get(key(b.target))
    if (e && 'title' in e.value) {
      local.set(key(e), b)
      shared.set(localKey(b), e)
    }
  }
  return {
    space,
    cannotShare: snapshot.cannotShare ?? [],
    threads,
    entries,
    lookup,
    related,
    children,
    local,
    forThread: (t: Local) => shared.get(localKey(t)),
  }
}
type History = NonNullable<ReturnType<typeof projectHistory>>

function label({ value: v }: Entry) {
  if ('title' in v) return v.title
  if ('oid' in v) return 'Commit ' + v.oid.slice(0, 12)
  return v.kind + ' · ' + v.text.slice(0, 100)
}

// A question and its answer can't be spread or have changed.
const enough = 3
// For writers, below the last message. bb can't tell whether anything is settled, so this
// never says that something is, that a decision is missing, or that one still holds.
function WhenToDecide({
  messages,
  writing,
  open,
}: {
  messages: Entry[]
  writing: boolean
  open: (e: Entry) => void
}) {
  const id = useId()
  const spoken = messages.filter(({ value }) => 'speaker' in value)
  if (spoken.length < enough) return null
  const newest = spoken
    .filter(({ value }) => 'kind' in value && value.kind === 'decision')
    .at(-1)
  return (
    <section className="ds-end" aria-labelledby={id}>
      <h3 id={id}>
        {newest ? 'This conversation has a decision' : 'When to write down a decision'}
      </h3>
      {newest ? (
        <>
          <p>
            The newest is from {day(newest.value.createdAt)}.{' '}
            <button type="button" className="ds-link" onClick={() => open(newest)}>
              Open it
            </button>
          </p>
          <p>
            If something was settled differently after that, go to the message that says so,
            and write down there what replaces it and why.
          </p>
        </>
      ) : (
        <>
          <p>
            Only when something is settled. Others will probably rely on it without reading
            this conversation. If it’s still open, or you aren’t sure that it’s settled,
            don’t write one.{' '}
            {
              'If it’s settled and only a sentence is unclear, you can still write one: quote that sentence and say what is unclear.'
            }
          </p>
          <p>
            It helps if the result is spread over several messages, or has changed: somebody
            who searches may find only a part, or the old answer. If one message already
            says it all, you don’t need one.
          </p>
          {/* While somebody writes one, that button has another name. */}
          {!writing && (
            <p>
              To write one, go to the latest message that settled it, and choose{' '}
              <b>Write down a decision</b> there.
            </p>
          )}
        </>
      )}
    </section>
  )
}

// Elsewhere, a text survives "Close". Nothing leads back to this one, so it asks first.
function Discard({
  what,
  empty,
  unsure,
  disabled,
  discard,
}: {
  what: string
  empty: boolean
  unsure: boolean
  disabled?: boolean
  discard: () => void
}) {
  const [asks, ask] = useState<boolean>()
  const asking = asks && !empty
  useAppeared(asking || undefined)
  const next = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (asks !== undefined) next.current?.focus()
  }, [asks])
  return asking ? (
    <div className="ds-stack" style={{ flexBasis: '100%' }}>
      <p>
        This deletes your text. You can’t undo it.
        {unsure && ` If the ${what} was shared, it stays shared.`}
      </p>
      <div className="ds-line">
        <button className="ds-danger" disabled={disabled} onClick={discard}>
          Discard this text
        </button>
        <button ref={next} onClick={() => ask(false)}>
          Keep it
        </button>
      </div>
    </div>
  ) : (
    <div>
      <button ref={next} disabled={disabled} onClick={empty ? discard : () => ask(true)}>
        {empty ? 'Close' : 'Discard this text…'}
      </button>
    </div>
  )
}

// On a phone, it's hard to select everything in a field.
function Copy({ text, children }: { text: string; children: React.ReactNode }) {
  const [says, say] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      say('Copied')
    } catch {
      say('Select the text and copy it yourself.')
    }
  }
  return (
    <>
      <textarea readOnly rows={4} aria-label="Your text" value={text} />
      <div className="ds-line">
        <button onClick={copy}>Copy your text</button>
        {children}
        <span role="status">{says}</span>
      </div>
    </>
  )
}

// Words that nobody shared yet, by account and message, what they cite, and the form that
// is open. The panel keeps them while it drops everything else. Never in the browser's
// storage.
export type Drafts = {
  words: Record<string, string>
  cites: Record<string, Ref[]>
  // The conversation of each, because its message can become unreadable meanwhile.
  homes: Record<string, Ref>
  open?: string
  // What became of the last share of each.
  sent: Record<string, Sent | undefined>
  // The same for questions and replies. `moved` is one that goes on without its message.
  asks: Record<string, (Ask & { home: Ref; moved?: true }) | undefined>
}
type ReaderProps = {
  drafts: Drafts
  keep: React.Dispatch<React.SetStateAction<Drafts>>
  incoming?: boolean
  onOpen?: () => void
  firstRead?: { path: string; showTools: () => void }
  mirrorAction?: (thread: Ref, title: string) => React.ReactNode
  data: History
  subPath: string
  names?: Record<string, string>
  me?: string
  readers?: string[]
  writer?: boolean
  run?: (request: ConversationRequest) => Promise<unknown>
}

export function Reader(props: ReaderProps) {
  const container = useRef<HTMLDivElement>(null)
  return (
    <div ref={container}>
      <HistoryView
        key={JSON.stringify([props.data.space, props.me])}
        {...props}
        container={container}
      />
    </div>
  )
}

function resolve(data: History, path: string) {
  // bb may already have decoded the panel path. Never decode inside a record key.
  try {
    for (let depth = 0; depth <= 2; depth++) {
      if (path.startsWith('{')) return data.lookup.get(path)
      path = decodeURIComponent(path)
    }
  } catch {
    return undefined
  }
}

// Browser-local receipts only. Never use remote clocks as a read cursor:
// a delayed reply can precede every message we have already seen. Edits to
// an existing record are not new activity. A deletion alone is not either.
type Receipt = { following: boolean; manual: boolean; seen: string[] }
type Activity = Receipt & {
  storageKey: string
  others: string[]
  unread: boolean
  firstNew?: string
}

async function opaque(parts: string[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(parts))
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
}

function receipt(storageKey: string): Receipt | undefined {
  const raw = window.localStorage.getItem(storageKey)
  if (!raw) return
  try {
    const r = JSON.parse(raw)
    if (
      typeof r?.following === 'boolean' &&
      typeof r.manual === 'boolean' &&
      Array.isArray(r.seen) &&
      r.seen.every((x: unknown) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x))
    )
      return r
  } catch {
    // Corrupt browser data is equivalent to an unknown read history.
  }
}

function status(item: Omit<Activity, 'unread'>): Activity {
  return { ...item, unread: item.manual || Boolean(item.firstNew) }
}

function useActivity(data: History, me: string | undefined, viewed: string | undefined) {
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden')
  useEffect(() => {
    const changed = () => setHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', changed)
    return () => document.removeEventListener('visibilitychange', changed)
  }, [])
  const [items, setItems] = useState(new Map<string, Activity>())
  const [loaded, setLoaded] = useState<{ viewed?: string }>()
  const [clicks, count] = useState(0)
  const [failed, setFailed] = useState(false)
  const opened = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!me || !data.space || hidden) return
    let cancelled = false
    if (!viewed) opened.current = undefined
    async function load(account: string) {
      const next = new Map<string, Activity>()
      await Promise.all(
        data.threads.map(async (thread) => {
          const id = key(thread)
          const storageKey = 'droidspace.activity.v1.' + (await opaque([account, id]))
          if (cancelled) return
          const saved = receipt(storageKey)
          if (!saved && id !== viewed) return
          const foreign = (data.children.get(id) ?? []).filter((e) => e.repo !== account)
          const others = await Promise.all(foreign.map((e) => opaque([storageKey, key(e)])))
          if (cancelled) return
          let value = saved
          // A refresh while reading must not acknowledge newly arrived messages.
          if (
            id === viewed &&
            opened.current !== id &&
            document.visibilityState !== 'hidden'
          ) {
            value = { following: saved?.following ?? false, manual: false, seen: others }
            window.localStorage.setItem(storageKey, JSON.stringify(value))
            opened.current = id
          }
          if (value) {
            const seen = new Set(value.seen)
            const first = foreign.find((_, i) => !seen.has(others[i]))
            next.set(
              id,
              status({ ...value, storageKey, others, firstNew: first && key(first) }),
            )
          }
        }),
      )
      if (!cancelled) {
        setItems(next)
        setLoaded({ viewed })
      }
    }
    void load(me).catch(() => {
      if (!cancelled) setFailed(true)
    })
    return () => {
      cancelled = true
    }
    // A click ends a check that began before it, or that would show the old status again.
  }, [data, me, viewed, hidden, clicks])

  function update(id: string, action: 'follow' | 'read' | 'reset') {
    const item = items.get(id)
    if (!item) return
    const next = new Map(items)
    try {
      if (action === 'reset') {
        window.localStorage.removeItem(item.storageKey)
        next.delete(id)
      } else {
        const value: Receipt = {
          following: action === 'follow' ? !item.following : item.following,
          manual: action === 'read' ? !item.unread : item.manual,
          seen: action === 'read' && item.unread ? item.others : item.seen,
        }
        window.localStorage.setItem(item.storageKey, JSON.stringify(value))
        next.set(
          id,
          status({
            ...item,
            ...value,
            firstNew: action === 'read' ? undefined : item.firstNew,
          }),
        )
      }
      setItems(next)
      count(clicks + 1)
    } catch {
      setFailed(true)
    }
  }
  return {
    items,
    update,
    failed,
    // For newer records too. The last status stays until theirs is known, or the buttons
    // would go away and come back at each read, and move everything below them.
    ready: !!loaded && loaded.viewed === viewed,
  }
}

function HistoryView({
  incoming = false,
  onOpen,
  firstRead,
  mirrorAction,
  data,
  subPath,
  names = {},
  me,
  readers,
  writer,
  run,
  container,
  drafts,
  keep,
}: ReaderProps & { container: React.RefObject<HTMLDivElement | null> }) {
  const navigate = useBbNavigate()
  const kept = (what: string) => JSON.stringify([what, data.space, me, incoming])
  const [query, setQuery] = useKept(kept('query'), '')
  const [submitted, submit] = useKept(kept('submitted'), '')
  const [filter, filterBy] = useKept(kept('filter'), incoming ? 'Incoming' : 'Threads')
  const current = resolve(data, subPath)
  const [trail, setTrail] = useKept<string[]>(kept('trail'), [])
  const place = useRef<{ id: string; top: number } | null>(null)
  const section = useRef<HTMLElement>(null)
  function reveal() {
    const target =
      section.current?.querySelector<HTMLElement>('[aria-current]') ?? section.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: target === section.current ? 'start' : 'center' })
  }
  const open = (e: Ref) => {
    if (current && key(e) === key(current)) return reveal()
    if (current) setTrail([...trail.slice(-31), route(current)])
    else {
      const hub = container.current?.closest('.ds-hub')
      place.current = { id: key(e), top: hub?.scrollTop ?? 0 }
      setTrail([])
    }
    // Before the next message is shown, or it would move up when the form goes.
    if (shared) keep((all) => ({ ...all, open: undefined }))
    onOpen?.()
    navigate.toPluginPanel(panel, { subPath: route(e) })
  }
  const who = (id: string) => {
    const name = names[id]
    if (name && !name.includes('did:')) return name
    return id === me ? 'You' : 'Handle unavailable'
  }
  const gone = (id: string) => data.cannotShare.includes(id)
  const tag = (id: string) => gone(id) && <Gone />
  // Once, below the name in what somebody opened. Everything else has the tag.
  const left = (e: Entry) =>
    gone(e.repo) && (
      <small>
        This account can no longer share here. It can’t correct this any more, but others
        can.
      </small>
    )
  const time = (e: Entry) => {
    const date = new Date(Date.parse(e.value.createdAt))
    return Number.isNaN(date.valueOf()) ? (
      'Date unknown'
    ) : (
      <time title={date.toLocaleString()}>
        {date.toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
        })}
      </time>
    )
  }
  const parent = (e: Entry) => {
    const thread = 'thread' in e.value ? data.lookup.get(key(e.value.thread)) : e
    return thread && 'title' in thread.value ? thread : undefined
  }
  const thread = current && parent(current)
  const reading =
    firstRead && thread && current === thread && firstRead.path === route(thread)
  const { items, update, failed, ready } = useActivity(data, me, thread && key(thread))
  const details = ready && thread && items.get(key(thread))
  const available = Boolean(thread)
  useLayoutEffect(() => {
    if (subPath) return reveal()
    const node = container.current
    if (!node || !place.current) return
    // The list may have been reordered or removed during a refresh.
    const { id, top } = place.current
    place.current = null
    const index = rows.findIndex((row) => key(row) === id)
    const row = node.querySelectorAll<HTMLButtonElement>('.ds-row')[index]
    const hub = node.closest('.ds-hub')
    if (hub) hub.scrollTop = top
    const target = row ?? node.querySelector('input')
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'nearest' })
  }, [subPath, available])
  const gap = <small>Source unavailable</small>
  function link(ref: Ref) {
    const e = data.lookup.get(key(ref))
    return e && parent(e) ? (
      <button className="ds-link" style={{ minHeight: 32 }} onClick={() => open(e)}>
        {label(e)}
      </button>
    ) : (
      gap
    )
  }
  const [expanded, expand] = useKept<string | undefined>(kept('expanded'), undefined)
  const draftOf = (e: Ref) => JSON.stringify([me, key(e)])
  // The message of this conversation on which somebody writes a decision.
  const messages = (thread && data.children.get(key(thread))) ?? []
  const [shared, setShared] = useState(false)
  const writing =
    writer && !shared ? messages.find((e) => draftOf(e) === drafts.open) : undefined
  // Never a text of another account or Space.
  const mine = (id = '') => {
    const home = drafts.homes[id]
    return home?.space === data.space && JSON.parse(id)[0] === me ? home : undefined
  }
  const home = mine(drafts.open)
  const here = !!home && !!thread && key(home) === key(thread)
  const start: string = home && JSON.parse(drafts.open!)[1]
  // A form whose message can't be read any more stays in its conversation.
  const moved = here && !!writer && !data.lookup.has(start)
  const choosing = !!writing || (moved && !shared)
  const page = JSON.stringify([me, subPath])
  const sent = drafts.sent[drafts.open ?? '']
  function placed(before?: Sent, after?: Sent) {
    const from = after?.sending && !before?.sending ? page : (before?.page ?? page)
    return after && { ...after, page: from }
  }
  function step(id: string, next: Step) {
    keep((all) => {
      const before = all.sent[id]
      return { ...all, sent: { ...all.sent, [id]: placed(before, next(before)) } }
    })
  }
  // The answer to a share can come on another page than the one it was sent from.
  const at = useRef(page)
  at.current = page
  function ask(id: string, home: Ref, next: (before?: Ask) => Ask, moved?: true) {
    keep((all) => {
      const before = all.asks[id]
      const after = next(before)
      const sent = placed(before?.sent, after.sent)
      if (sent && before?.sent?.sending) sent.page = at.current
      return {
        ...all,
        asks: {
          ...all.asks,
          [id]: { ...before, ...after, home, sent, ...(moved && { moved }) },
        },
      }
    })
  }
  const forget = (id: string) =>
    keep((all) => ({ ...all, asks: { ...all.asks, [id]: undefined } }))
  // Questions and replies of this account, if there is something to say about them.
  // Elsewhere, what was shared is in its conversation.
  const asks = Object.keys(drafts.asks).filter((id) => {
    const one = drafts.asks[id]
    if (one?.home.space !== data.space || JSON.parse(id)[0] !== me) return false
    if (one.text.trim() || one.sent?.sending || one.sent?.unsure) return true
    return one.sent?.status?.made ? one.sent.page === page : one.moved
  })
  const astray = (id: string) => !data.lookup.has(JSON.parse(id)[1])
  // On the page of a record that can't be read, no form can say that it was shared, and
  // close.
  const over = !thread && !!home && !!sent?.status?.made
  useEffect(() => {
    if (!over) return
    keep((all) => ({
      ...{ ...all, open: undefined },
      sent: { ...all.sent, [drafts.open!]: { ...sent, page, seen: true } },
    }))
  }, [over])
  const cites = drafts.cites[drafts.open ?? ''] ?? []
  const [said, say] = useState<{ on: string; words: string; refused?: boolean }>()
  function cite(places: Ref[]) {
    say(undefined)
    keep((all) => ({
      ...all,
      cites: { ...all.cites, [all.open ?? '']: places },
      sent: { ...all.sent, [all.open ?? '']: changed(all.sent[all.open ?? '']) },
    }))
  }
  // The form grows or shrinks, mostly above the button that somebody just pressed.
  const held = useRef<{ node: HTMLElement; top: number }>(undefined)
  const returning = useRef<string>(undefined)
  useLayoutEffect(() => {
    if (returning.current !== undefined && back(returning.current)) {
      returning.current = undefined
      return
    }
    if (!held.current) return
    const { node, top } = held.current
    held.current = undefined
    const hub = node.closest('.ds-hub')
    if (hub) hub.scrollTop += node.getBoundingClientRect().top - top
  })
  function choose(e: Entry, node: HTMLElement) {
    const on = key(e)
    const has = (list: Ref[], place: Ref) => list.some((other) => key(other) === key(place))
    held.current = { node, top: node.getBoundingClientRect().top }
    const [there, gone] = [true, false].map((is) =>
      cites.filter((place) => data.lookup.has(key(place)) === is),
    )
    if (has(cites, e)) {
      if (there.length === 1)
        return say({
          ...{ on, refused: true },
          words: 'A decision cites at least one message. Add another one first.',
        })
      cite(cites.filter((place) => key(place) !== on))
      return say({ on, words: 'Taken out.' })
    }
    const more = withAnswered(e, data.entries).filter((place) => !has(cites, place))
    const room = mostCited - there.length - more.length
    if (room < 0)
      return say({
        ...{ on, refused: true },
        words: `A decision can cite ten messages here${there.length < mostCited ? ', and this answer would bring the message that it answers' : ''}. Take one out first.`,
      })
    // One that can't be read now comes back by itself, if there is still room.
    cite([...there, ...more.map(identity), ...gone.slice(0, room)])
    // The button of the message with the form goes away.
    if (writing === e) returning.current = ''
    else say({ on, words: 'Added.' })
  }
  // To the field of a decision, or of this question.
  function back(question = '') {
    say(undefined)
    const all = [...(section.current?.querySelectorAll<HTMLElement>('[data-field]') ?? [])]
    // In the preview of a decision, there is no field.
    const field = question
      ? all.find(({ dataset }) => dataset.name === question)
      : (all.find(({ dataset }) => dataset.field === 'decision') ??
        section.current?.querySelector<HTMLElement>(
          '[aria-label="Write down a decision"] legend[tabindex]',
        ))
    field?.focus({ preventScroll: true })
    field?.scrollIntoView?.({ block: 'center' })
    return !!field
  }
  const decide = (open?: string, e?: Entry) => {
    say(undefined)
    keep((all) => {
      if (!open || !e || !('thread' in e.value)) return { ...all, open }
      const before = all.sent[open]
      const made = !!before?.status?.made
      return {
        ...{ ...all, open },
        // It cites the message, and the one that it answers.
        cites: {
          ...all.cites,
          [open]: (!made && all.cites[open]) || withAnswered(e, data.entries).map(identity),
        },
        homes: { ...all.homes, [open]: identity(e.value.thread) },
        // Whoever has seen that it was shared starts the next one.
        sent: { ...all.sent, [open]: made && before.seen ? undefined : before },
      }
    })
  }
  function form(decision: string, target: Ref, e?: Entry) {
    return (
      <Decision
        key={decision}
        target={target}
        me={me!}
        names={Object.fromEntries(
          Object.entries(names).filter(([, name]) => !name.includes('did:')),
        )}
        cannotShare={data.cannotShare}
        draft={drafts.words[decision]}
        onDraft={(text) =>
          keep((all) => ({ ...all, words: { ...all.words, [decision]: text } }))
        }
        cites={cites}
        onCite={cite}
        onShared={(is) => {
          setShared(is)
          if (is) cite(e ? withAnswered(e, data.entries).map(identity) : [])
          // Or an empty form would stand there, and offer to add messages to it.
          else
            keep((all) => ({
              ...all,
              ...(all.open === decision && { open: undefined }),
              sent: { ...all.sent, [decision]: { ...all.sent[decision], seen: true } },
            }))
        }}
        sent={drafts.sent[decision]}
        onSent={(next) => step(decision, next)}
        told={!e}
        changing={!!e && 'kind' in e.value && e.value.kind === 'decision'}
        rows={data.entries}
        canOpen={(at) => data.lookup.has(key(at))}
        onOpen={open}
        run={run!}
      />
    )
  }
  // A text without its form: whether it was shared, and the way back to it.
  function loose(
    id: string,
    what: string,
    { text: words, home, sent }: { text: string; home: Ref; sent?: Sent },
    {
      resume,
      discard,
      why = 'You can’t share it here any more.',
      look,
      was = what,
    }: {
      // Without it, the text can only be copied.
      resume?: () => void
      discard: () => void
      why?: string
      look?: React.ReactNode
      // What may have been shared, if that was something else.
      was?: string
    },
  ) {
    const text = !!words.trim() && !sent?.sending
    const made = sent?.status?.made
    if (!text && !sent) return null
    const away = (
      <Discard {...{ what: was, discard }} empty={false} unsure={!!sent?.unsure} />
    )
    return (
      <section className="ds-stack" aria-label={`Your ${what}`} key={what + id}>
        <p role="status">
          {sent?.sending
            ? `Your ${what} is being shared…`
            : ((sent && says(sent)) ?? `Your ${what} isn’t shared.`)}{' '}
          {made && data.lookup.has(key(made)) && (
            <button type="button" className="ds-link" onClick={() => open(made)}>
              Open the {what}
            </button>
          )}
          {sent?.unsure && !sent.sending && look && <>{look} </>}
          {text &&
            (resume
              ? 'Your text isn’t lost.'
              : `${why} Copy your text if you still need it. It’s gone when you leave Droidspace or load this page again.`)}
        </p>
        {text &&
          (resume ? (
            <div className="ds-stack">
              {/* Several can stand here. */}
              <span className="ds-preview">{words}</span>
              <button
                style={{ justifySelf: 'start' }}
                onClick={() => {
                  resume()
                  navigate.toPluginPanel(panel, { subPath: route(home) })
                }}
              >
                Go on writing
              </button>
            </div>
          ) : (
            <Copy text={words}>{away}</Copy>
          ))}
        {!text && sent?.unsure && !sent.sending && away}
      </section>
    )
  }
  const there = (home: Ref) => !!writer && data.lookup.has(key(home))
  function without(id: string) {
    const home = mine(id)
    if (!home) return null
    const it = { text: drafts.words[id] ?? '', home, sent: drafts.sent[id] }
    return loose(id, 'decision', it, {
      discard: () => discard(id),
      ...(there(home) && {
        resume() {
          returning.current = ''
          keep((all) => ({ ...all, open: id }))
        },
      }),
    })
  }
  function discard(id: string) {
    const rest = <T,>({ [id]: _, ...others }: Record<string, T>) => others
    say(undefined)
    keep((all) => ({
      ...{ ...all, open: all.open === id ? undefined : all.open },
      ...{ words: rest(all.words), cites: rest(all.cites) },
      ...{ homes: rest(all.homes), sent: rest(all.sent) },
    }))
  }
  const doubted = (id: string) => (drafts.asks[id]?.replied ? 'reply' : 'question')
  function unasked(id: string) {
    const it = drafts.asks[id]!
    const what = it.reply ? 'reply' : 'question'
    const message = JSON.parse(id)[1]
    // Without its question, nothing can say what a reply is about.
    const alone = it.reply && !data.lookup.has(message)
    const goesOn = there(it.home) && !alone
    return loose(id, what, it, {
      discard: () => forget(id),
      ...(it.sent?.unsure && { was: doubted(id) }),
      ...(writer &&
        alone && {
          why: 'You can’t share it any more, because the question can’t be read here now.',
        }),
      ...(goesOn && {
        resume() {
          returning.current = id
          expand(message)
        },
      }),
      look: data.lookup.has(key(it.home)) && (
        <>
          {lookFirst}
          {!thread && !goesOn && (
            <>
              {' '}
              <button type="button" className="ds-link" onClick={() => open(it.home)}>
                Open the conversation
              </button>
            </>
          )}
        </>
      ),
    })
  }
  // The page of a record that can't be read. The forms that are open belong there, and
  // whatever was sent from there.
  function lost() {
    const from = Object.keys(drafts.sent).filter((id) => drafts.sent[id]?.page === page)
    const own = JSON.stringify([me, expanded])
    return (
      <>
        <p>This can’t be read here now.</p>
        {[...new Set([...(drafts.open ? [drafts.open] : []), ...from])].map(without)}
        {asks.filter((id) => id === own || astray(id)).map(unasked)}
      </>
    )
  }
  // A question whose message is gone goes on as one to the whole conversation.
  function goingOn(id: string) {
    const { text, reply, sent, home } = drafts.asks[id]!
    if (reply || !writer) return unasked(id)
    return (
      <section className="ds-stack" aria-label="Your question" key={'question' + id}>
        {!sent?.status?.made && (
          <p>
            {sent?.sending ? (
              'Your question is being shared…'
            ) : sent?.unsure ? (
              <>
                We can’t tell whether this {doubted(id)} was shared. Look in this
                conversation before you go on. Your text stays here. If the {doubted(id)} is
                there, choose <b>Discard this text…</b>. If it isn’t, you can go on here.
                The message on which you started it can’t be read any more, so your question
                won’t cite it.
              </>
            ) : (
              'Nothing was shared. The message on which you started this question can’t be read any more. You can go on here, but your question won’t cite it. Say in your text what it’s about.'
            )}
          </p>
        )}
        {conversation(id, home, home, true)}
        <Discard
          what={sent?.unsure ? doubted(id) : 'question'}
          empty={!text.trim() && !sent?.unsure}
          unsure={!!sent?.unsure}
          disabled={!!sent?.sending}
          discard={() => forget(id)}
        />
      </section>
    )
  }
  function conversation(id: string, target: Ref, home: Ref, moved?: true) {
    return (
      <Conversation
        target={target}
        me={me!}
        writer={!!writer}
        handles={Object.fromEntries((readers ?? []).map((id) => [id, names[id] ?? '']))}
        run={run!}
        // Without write access, its text and what became of it stand below the conversation.
        {...(writer && {
          ask: drafts.asks[id],
          onAsk: (next: (before?: Ask) => Ask) => ask(id, home, next, moved),
        })}
        name={id}
        moved={moved}
      />
    )
  }
  function actions(e: Entry) {
    if (!me || !run) return null
    const decision = draftOf(e)
    const deciding = drafts.open === decision
    const asking = !deciding && expanded === key(e)
    const cited = cites.filter((place) => data.lookup.has(key(place)))
    const inside = cited.some((place) => key(place) === key(e))
    return (
      <div className="ds-stack">
        <button
          aria-expanded={asking}
          onClick={() => {
            // The form on another message stays, or one wrong press would end the choice.
            if (deciding) decide()
            expand(asking ? undefined : key(e))
            // Unless it may be shared, and nobody has said so yet.
            const sent = drafts.asks[decision]?.sent
            if (asking && !sent?.sending && !sent?.unsure) forget(decision)
          }}
        >
          {asking
            ? 'Close'
            : writer
              ? 'to' in e.value && e.value.kind === 'question' && e.value.to?.includes(me)
                ? 'Reply, ask or copy context'
                : 'Ask or copy context'
              : 'Copy context'}
        </button>
        {writer && 'speaker' in e.value && (deciding || !choosing) && (
          <button
            aria-expanded={deciding}
            onClick={() => {
              expand(undefined)
              decide(deciding ? undefined : decision, e)
            }}
          >
            {deciding ? 'Close' : 'Write down a decision'}
          </button>
        )}
        {choosing && 'speaker' in e.value && (!deciding || !inside) && (
          <>
            <button onClick={(event) => choose(e, event.currentTarget)}>
              {inside ? 'Take out of the decision' : 'Add to the decision'}
            </button>
            <p role="status" className="ds-said">
              {said?.on === key(e) && (
                <>
                  {said.words}{' '}
                  {!said.refused &&
                    `Your decision cites ${cited.length} ${cited.length === 1 ? 'message' : 'messages'}. `}
                  <button type="button" className="ds-link" onClick={() => back()}>
                    Back to your text
                  </button>
                </>
              )}
            </p>
          </>
        )}
        {deciding && writer && form(decision, identity(e), e)}
        {deciding && writer && sent?.unsure && (
          <Discard
            what="decision"
            empty={false}
            unsure
            disabled={sent.sending}
            discard={() => discard(decision)}
          />
        )}
        {asking &&
          conversation(
            decision,
            identity(e),
            identity('thread' in e.value ? e.value.thread : e),
          )}
        {asking && writer && drafts.asks[decision]?.sent?.unsure && (
          <Discard
            what={doubted(decision)}
            empty={false}
            unsure
            disabled={drafts.asks[decision].sent.sending}
            discard={() => {
              forget(decision)
              expand(undefined)
            }}
          />
        )}
      </div>
    )
  }
  function record(e: Entry, index: number, group: Entry[]) {
    const v = e.value
    if ('title' in v) return null
    return (
      <article
        key={key(e)}
        className={'ds-record ' + ('speaker' in v ? v.speaker : 'git')}
        tabIndex={e === current ? -1 : undefined}
        aria-current={e === current ? 'location' : undefined}
        style={
          e === current
            ? {
                outline: '2px solid var(--primary, currentColor)',
                outlineOffset: 3,
                borderRadius: 10,
              }
            : undefined
        }
      >
        <div className="ds-line">
          <b>
            {'oid' in v ? 'Git commit' : v.speaker === 'assistant' ? 'Assistant' : 'Prompt'}
          </b>
          <span>
            {'speaker' in v
              ? 'Shared by ' + who(e.repo) + ' · author not recorded'
              : who(e.repo)}
          </span>
          {e !== current && tag(e.repo)}
          {'kind' in v && v.kind !== 'exchange' && (
            <span className="ds-badge">{v.kind}</span>
          )}
          <small>{time(e)}</small>
        </div>
        {e === current && left(e)}
        {'oid' in v ? (
          <p>
            {v.repository}
            <br />
            <code>{v.oid}</code>
          </p>
        ) : (
          <>
            {v.to?.length ? (
              <small>To {v.to.map(who).join(', ')} · visible to the Space</small>
            ) : null}
            <p style={{ whiteSpace: 'pre-wrap' }}>{v.text}</p>
          </>
        )}
        {data.related.get(key(e))?.map(({ target, relation }, i) => {
          // Adjacent halves of an automatic exchange already read as a pair.
          if ('kind' in v && v.kind === 'exchange' && target.repo === e.repo) {
            const prompt = v.speaker === 'user'
            const neighbor = group[index + (prompt ? 1 : -1)]
            if (
              relation === (prompt ? 'Reply' : 'Reply to') &&
              neighbor &&
              neighbor === data.lookup.get(key(target)) &&
              'kind' in neighbor.value &&
              neighbor.value.kind === 'exchange' &&
              neighbor.value.speaker !== v.speaker
            )
              return null
          }
          return (
            <div key={i}>
              <small>{relation} </small>
              {link(target)}
            </div>
          )
        })}
        {!reading && actions(e)}
      </article>
    )
  }
  if (subPath) {
    if (reading && thread && firstRead) {
      const messages = data.children.get(key(thread)) ?? []
      return (
        <section className="ds-light" key={subPath} ref={section} tabIndex={-1}>
          <div className="ds-guest">
            <button onClick={() => navigate.toPluginPanel(panel)}>
              {incoming ? '← Incoming' : '← All threads'}
            </button>
            <button className="ds-action" onClick={firstRead.showTools}>
              Show thread tools
            </button>
          </div>
          <h2>
            <em>{label(thread)}</em>
          </h2>
          <small>
            Shared by {who(thread.repo)} · {time(thread)}
          </small>
          {left(thread)}
          {'title' in thread.value &&
            thread.repo !== me &&
            mirrorAction?.(identity(thread), thread.value.title)}
          {messages.length ? messages.map(record) : <p>No messages in this thread yet.</p>}
          <small>Current readers · {readers?.map(who).join(', ')}</small>
        </section>
      )
    }
    const local = thread && data.local.get(key(thread))
    const previous = trail
      .filter((path) => {
        const source = resolve(data, path)
        return source && source !== current && parent(source)
      })
      .at(-1)
    return (
      <section className="ds-stack" key={subPath} ref={section} tabIndex={-1}>
        <div className="ds-line">
          {previous && (
            <button
              onClick={() => {
                setTrail(trail.slice(0, trail.lastIndexOf(previous)))
                navigate.toPluginPanel(panel, { subPath: previous })
              }}
            >
              ← Back
            </button>
          )}
          <button onClick={() => navigate.toPluginPanel(panel)}>
            {incoming
              ? '← Incoming'
              : query || filter !== 'Threads'
                ? '← Results'
                : '← All threads'}
          </button>
          {local && (
            <button onClick={() => navigate.toThread(local.id)}>
              Open local bb thread ↗
            </button>
          )}
        </div>
        {thread &&
          'title' in thread.value &&
          (thread.repo !== me ||
            data.children.get(key(thread))?.some((r) => r.repo !== me)) &&
          mirrorAction?.(identity(thread), thread.value.title)}
        {thread ? (
          <>
            <h2>{label(thread)}</h2>
            <small>
              {writer && run ? 'Shared by ' : 'Read-only · Shared by '}
              {who(thread.repo)}
            </small>
            {thread === current ? left(thread) : tag(thread.repo)}
            {actions(thread)}
            {failed ? (
              <small>Browser activity storage unavailable.</small>
            ) : details ? (
              <div className="ds-line">
                <button
                  style={{ minHeight: 40 }}
                  aria-pressed={details.following}
                  onClick={() => update(key(thread), 'follow')}
                >
                  {details.following ? 'Unfollow' : 'Follow'}
                </button>
                <button
                  style={{ minHeight: 40 }}
                  onClick={() => update(key(thread), 'read')}
                >
                  {details.unread ? 'Mark read' : 'Mark unread'}
                </button>
                <button
                  style={{ minHeight: 40 }}
                  onClick={() => update(key(thread), 'reset')}
                >
                  Reset read status and follow
                </button>
                <small>
                  Only in this browser · Following filters your list without sending
                  notifications.
                </small>
              </div>
            ) : null}
            {messages.map(record)}
            {moved && run && (
              <section className="ds-stack" aria-label="Your decision">
                {!shared && (
                  <p>
                    {sent?.sending ? (
                      'Your decision is being shared…'
                    ) : sent?.unsure ? (
                      <>
                        We can’t tell whether this decision was shared. Look under Decisions
                        before you go on. Your text stays here. If the decision is there,
                        choose <b>Discard this text…</b>. If it isn’t, you can go on here.
                        The message on which you started it can’t be read any more.
                      </>
                    ) : (
                      'Nothing was shared. The message on which you started this decision can’t be read any more, but you can go on here.'
                    )}
                  </p>
                )}
                {form(drafts.open!, JSON.parse(start))}
                <Discard
                  what="decision"
                  empty={!drafts.words[drafts.open!]?.trim() && !sent?.unsure}
                  unsure={!!sent?.unsure}
                  disabled={!!sent?.sending}
                  discard={() => discard(drafts.open!)}
                />
              </section>
            )}
            {here && !writer && without(drafts.open!)}
            {run &&
              asks
                .filter((id) => key(drafts.asks[id]!.home) === key(thread))
                .filter((id) => !writer || astray(id))
                .map(goingOn)}
            {writer && me && run && (
              <WhenToDecide messages={messages} writing={choosing} open={open} />
            )}
          </>
        ) : (
          lost()
        )}
      </section>
    )
  }
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const grouped = filter !== 'Decisions' && filter !== 'Git'
  const matches = (e: Entry, title: string) => {
    if (!terms.length) return true
    const v = e.value
    const body =
      'text' in v ? [v.text, v.kind, v.speaker] : 'oid' in v ? [v.repository, v.oid] : []
    const text = [title, who(e.repo), ...body].join(' ').toLowerCase()
    return terms.every((term) => text.includes(term))
  }

  // One result per conversation, anchored to the newest eligible match.
  // A later reply from me must never promote or replace incoming activity.
  const rows: Entry[] = []
  if (filter === 'Evidence') {
    /* explicit query below */
  } else if (grouped) {
    for (const thread of data.threads) {
      const item = items.get(key(thread))
      if (filter === 'Following' && !item?.following) continue
      if (filter === 'Unread' && !item?.unread) continue
      if (filter === 'Not viewed' && item) continue
      const title = label(thread)
      const eligible = (e: Entry) => (!incoming || e.repo !== me) && matches(e, title)
      const children = data.children.get(key(thread)) ?? []
      // Jump to the first unseen record, even if my own reply sorts later.
      if (filter === 'Unread' && item?.firstNew && !terms.length) {
        const first = data.lookup.get(item.firstNew)
        if (first) {
          rows.push(first)
          continue
        }
      }
      let i = children.length - 1
      while (i >= 0 && !eligible(children[i])) i--
      if (i >= 0) rows.push(children[i])
      else if (eligible(thread)) rows.push(thread)
    }
  } else {
    for (const e of data.entries) {
      const v = e.value
      if (filter === 'Git' ? !('oid' in v) : !('kind' in v && v.kind === 'decision'))
        continue
      const thread = parent(e)
      if (matches(e, thread ? label(thread) : '')) rows.push(e)
    }
  }
  rows.sort((a, b) => Date.parse(b.value.createdAt) - Date.parse(a.value.createdAt))
  const unit = grouped ? 'thread' : filter === 'Git' ? 'commit link' : 'decision'
  function activity({ value: v }: Entry) {
    if ('title' in v) return 'Started thread'
    if ('oid' in v) return 'Git commit'
    if (v.kind === 'decision') return 'Decision'
    if (v.speaker === 'assistant') return 'Assistant'
    if (v.replyTo) return 'Reply'
    return v.kind === 'exchange' ? 'Prompt' : v.kind
  }
  function preview(e: Entry) {
    const v = e.value
    if ('title' in v) return null
    if ('oid' in v) return v.repository + ' · ' + v.oid.slice(0, 12)
    const text = v.text.replace(/\s+/g, ' ').trim()
    const hit = terms.find((term) => text.toLowerCase().includes(term))
    const start = hit ? Math.max(0, text.toLowerCase().indexOf(hit) - 24) : 0
    return (
      (start ? '…' : '') +
      text.slice(start, start + 180) +
      (text.length > start + 180 ? '…' : '')
    )
  }
  return (
    <section className="ds-stack">
      {incoming && (
        <div className="ds-intro">
          <h2>Incoming</h2>
          <small>
            Watch a conversation in your bb sidebar to get notified about new activity.
          </small>
        </div>
      )}
      <form
        className="ds-stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (filter === 'Evidence') submit(query)
        }}
      >
        <input
          type="search"
          data-field="search"
          aria-label={incoming ? 'Search incoming threads' : 'Search project history'}
          placeholder={
            incoming
              ? 'Search incoming threads, people or messages'
              : filter === 'Evidence'
                ? 'Why did we change reconnect handling?'
                : 'Search titles, people, messages or commits'
          }
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {filter === 'Evidence' && (
          <button disabled={!query.trim()} type="submit">
            Find evidence
          </button>
        )}
      </form>
      {!incoming && (
        <div className="ds-line ds-filters">
          {[
            'Threads',
            'Decisions',
            'Evidence',
            'Git',
            ...(me && !failed
              ? [
                  'Following',
                  'Not viewed',
                  ...(items.size || filter === 'Unread' ? ['Unread'] : []),
                ]
              : []),
          ].map((f) => (
            <button
              style={{ minHeight: 40 }}
              key={f}
              aria-pressed={filter === f}
              onClick={() => filterBy(f)}
            >
              {f}
            </button>
          ))}
        </div>
      )}
      {filter === 'Evidence' ? (
        <Evidence
          data={data}
          query={submitted === query ? submitted : ''}
          open={open}
          who={who}
          tag={tag}
        />
      ) : (
        <>
          {!incoming && (
            <small role="status">
              {rows.length} {terms.length ? 'matching ' : ''}
              {unit}
              {rows.length === 1 ? '' : 's'} · Read-only
            </small>
          )}
          {me && !incoming && (
            <small>
              {failed
                ? 'Browser activity storage unavailable.'
                : !ready
                  ? 'Checking browser activity…'
                  : 'This browser only · Open a thread to track new records from others or follow it. Not viewed means no saved visit.'}
            </small>
          )}
          <div>
            {rows.map((e) => {
              const thread = parent(e)
              const local = thread && data.local.get(key(thread))
              const title = thread ? label(thread) : 'Source unavailable'
              const item = thread && items.get(key(thread))
              const snippet = preview(e)
              return (
                <div key={key(e)} className={incoming ? 'ds-incoming-row' : undefined}>
                  <button className="ds-row" onClick={() => open(e)}>
                    <span className="ds-line">
                      <b>{title}</b>
                      <small>{time(e)}</small>
                    </span>
                    <span className="ds-line">
                      <span>{who(e.repo)}</span>
                      {tag(e.repo)}
                      {thread && me && ready && !failed && (!incoming || item?.unread) && (
                        <small>
                          {incoming
                            ? item?.unread
                              ? 'Unread'
                              : ''
                            : item
                              ? item.unread
                                ? 'Unread'
                                : 'Read'
                              : 'Not viewed'}
                          {!incoming && item?.following && ' · Following'}
                        </small>
                      )}
                      <span className="ds-badge">{activity(e)}</span>
                    </span>
                    {snippet && (
                      <span
                        className="ds-preview"
                        style={{
                          whiteSpace: 'normal',
                          display: '-webkit-box',
                          WebkitBoxOrient: 'vertical',
                          WebkitLineClamp: 2,
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {snippet}
                      </span>
                    )}
                    {!incoming && thread && (
                      <small>
                        {thread.repo === me
                          ? 'Your Space copy'
                          : 'Shared by ' + who(thread.repo)}
                        {thread.repo !== e.repo && gone(thread.repo) && (
                          <>
                            {' '}
                            <Gone />
                          </>
                        )}
                        {' · '}
                        {e === thread ? 'View thread' : 'View in thread'} →
                      </small>
                    )}
                  </button>
                  {incoming &&
                    thread &&
                    'title' in thread.value &&
                    mirrorAction?.(identity(thread), thread.value.title)}
                  {local && (
                    <button
                      className={incoming ? 'ds-action ds-local' : undefined}
                      aria-label={'Open local bb thread for ' + title}
                      style={{ marginBottom: 10 }}
                      onClick={() => navigate.toThread(local.id)}
                    >
                      Open local bb thread ↗
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          {!rows.length &&
            (terms.length || filter !== 'Threads' ? (
              <>
                <p>
                  {terms.length
                    ? 'No matches in ' + filter + '. Try fewer words.'
                    : filter === 'Following'
                      ? 'Open a thread and choose Follow to find it here.'
                      : filter === 'Not viewed'
                        ? 'No threads without a saved visit.'
                        : filter === 'Unread'
                          ? 'No unread activity in viewed threads.'
                          : incoming
                            ? 'No activity from others yet.'
                            : filter === 'Git'
                              ? 'No commits linked to shared threads yet.'
                              : 'No shared decisions yet.'}
                </p>
                {(!incoming || terms.length > 0) && (
                  <button
                    onClick={() => {
                      setQuery('')
                      if (!incoming) filterBy('Threads')
                    }}
                  >
                    {incoming ? 'Clear search' : 'Clear filters'}
                  </button>
                )}
              </>
            ) : (
              <p>No shared threads yet. New exchanges appear here after publication.</p>
            ))}
        </>
      )}
    </section>
  )
}

function Evidence({
  data,
  query,
  open,
  who,
  tag,
}: {
  data: History
  query: string
  open: (e: Entry) => void
  who: (id: string) => string
  tag: (id: string) => React.ReactNode
}) {
  const result = useMemo(() => {
    if (!query) return null
    try {
      return recall(
        data.entries.map((e) => {
          const v = e.value
          return {
            id: key(e),
            ref: identity(e),
            createdAt: v.createdAt,
            ...('title' in v
              ? { kind: 'thread', text: v.title }
              : {
                  citationIds: v.citations?.map(key),
                  ...('oid' in v
                    ? { kind: 'gitLink', repository: v.repository, oid: v.oid }
                    : {
                        kind: v.kind,
                        text: v.text,
                        replyToId: v.replyTo && key(v.replyTo),
                      }),
                }),
          }
        }),
        query,
      )
    } catch {
      return undefined
    }
  }, [data, query])
  if (result === null)
    return (
      <small>
        Ask about a change to find matching quotes and their sources. Your question stays in
        this browser.
      </small>
    )
  if (!result) return <small role="status">Try a shorter question.</small>
  function quote(source: { id: string; quote: string }, relation: string) {
    const e = data.lookup.get(source.id)
    if (!e) return null
    const v = e.value
    return (
      <button type="button" className="ds-row" key={source.id} onClick={() => open(e)}>
        <small>
          {relation} · {who(e.repo)} ·{' '}
          {'kind' in v ? v.kind : 'oid' in v ? 'Commit' : 'Thread'} ·{' '}
          {v.createdAt.slice(0, 10)}
        </small>
        {tag(e.repo)}
        <span style={{ whiteSpace: 'pre-wrap' }}>{source.quote}</span>
      </button>
    )
  }
  return (
    <div className="ds-stack">
      <small role="status">
        {result.total ? result.notice : 'No matching records. Try specific project terms.'}
      </small>
      {result.matches.map(({ source, matched, related }) => (
        <section key={source.id}>
          {quote(source, 'Matched ' + matched.join(', '))}
          {related.length > 0 && (
            <details>
              <summary>Related evidence ({related.length})</summary>
              {related.map(
                ({
                  source,
                  relation,
                }: {
                  source: { id: string; quote: string }
                  relation: string
                }) => quote(source, relation),
              )}
            </details>
          )}
        </section>
      ))}
    </div>
  )
}
