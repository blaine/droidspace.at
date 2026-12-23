import { recall } from '../src/recall.mjs'
import { useMemo } from 'react'
import {
  Conversation,
  type ConversationRequest,
  type ConversationResult,
} from './conversation.tsx'
import { useBbNavigate } from '@get-bb/plugin-sdk/app'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

type Ref = { space: string; repo: string; collection: string; rkey: string }
export type Snapshot = {
  space: string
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

type ReaderProps = {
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
  run?: (request: ConversationRequest) => Promise<ConversationResult>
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
  const [loaded, setLoaded] = useState<{ data: History; viewed?: string }>()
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
        setLoaded({ data, viewed })
      }
    }
    void load(me).catch(() => {
      if (!cancelled) setFailed(true)
    })
    return () => {
      cancelled = true
    }
  }, [data, me, viewed, hidden])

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
    } catch {
      setFailed(true)
    }
  }
  return {
    items,
    update,
    failed,
    ready: loaded?.data === data && loaded.viewed === viewed,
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
}: ReaderProps & { container: React.RefObject<HTMLDivElement | null> }) {
  const navigate = useBbNavigate()
  const [query, setQuery] = useState('')
  const [submitted, submit] = useState('')
  const [filter, filterBy] = useState(incoming ? 'Incoming' : 'Threads')
  const current = resolve(data, subPath)
  const [trail, setTrail] = useState<string[]>([])
  const place = useRef<{ id: string; top: number } | null>(null)
  const section = useRef<HTMLElement>(null)
  function reveal() {
    const target =
      section.current?.querySelector<HTMLElement>('[aria-current]') ?? section.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: target === section.current ? 'start' : 'center' })
  }
  const open = (e: Entry) => {
    if (e === current) return reveal()
    if (current) setTrail([...trail.slice(-31), route(current)])
    else {
      const hub = container.current?.closest('.ds-hub')
      place.current = { id: key(e), top: hub?.scrollTop ?? 0 }
      setTrail([])
    }
    onOpen?.()
    navigate.toPluginPanel(panel, { subPath: route(e) })
  }
  const who = (id: string) => {
    const name = names[id]
    if (name && !name.includes('did:')) return name
    return id === me ? 'You' : 'Handle unavailable'
  }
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
  const [expanded, expand] = useState<string>()
  function actions(e: Entry) {
    if (!me || !run) return null
    const open = expanded === key(e)
    return (
      <div className="ds-stack">
        <button aria-expanded={open} onClick={() => expand(open ? undefined : key(e))}>
          {open
            ? 'Close'
            : writer
              ? 'to' in e.value && e.value.kind === 'question' && e.value.to?.includes(me)
                ? 'Reply, ask or copy context'
                : 'Ask or copy context'
              : 'Copy context'}
        </button>
        {open && (
          <Conversation
            target={identity(e)}
            me={me}
            writer={!!writer}
            handles={Object.fromEntries((readers ?? []).map((id) => [id, names[id] ?? '']))}
            run={run}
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
            {'speaker' in v && v.speaker === 'assistant' ? 'Shared by ' : ''}
            {who(e.repo)}
          </span>
          {'kind' in v && v.kind !== 'exchange' && (
            <span className="ds-badge">{v.kind}</span>
          )}
          <small>{time(e)}</small>
        </div>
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
            {(data.children.get(key(thread)) ?? []).map(record)}
          </>
        ) : (
          gap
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
}: {
  data: History
  query: string
  open: (e: Entry) => void
  who: (id: string) => string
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
