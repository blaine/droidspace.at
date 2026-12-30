import { useRealtime, useRealtimeConnectionState, useRpc } from '@get-bb/plugin-sdk/app'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { projectHistory } from './history.tsx'
import type { contract, OnNow, State } from './server.ts'

// Why there is nothing new to show: a read is running, it takes long, it failed, or
// bb itself is out of reach.
export type Wait = 'reading' | 'slow' | 'failed' | 'offline'
// `wait` stands beside data that is from before a change. `quiet` is a wait that is too short
// to say anything about it.
type Read<T> = { data: T | null; wait?: Wait; quiet?: boolean }
// A Space with nothing to show yet, and since when: just now, for a moment, or for long.
export type Reading = 'quiet' | 'reading' | 'slow'
// `manage` is what bb stored about the sign-in, and only stands in for the answer.
export type Seen = State & { wait?: Wait; reading?: Reading; manage?: boolean }
type View = Seen & { history: ReturnType<typeof projectHistory> }
const moment = 2000
const usual = 30000
const most = 120000

// One store per plugin app and call. All mounted views share a single poll.
function poll<T>(
  convert: (raw: unknown) => T,
  { failed, keep, every }: { failed: T | null; keep: boolean; every: number },
) {
  const initial: Read<T> = { data: null, wait: 'reading', quiet: true }
  let now = initial
  let version = 0
  let next: ReturnType<typeof setTimeout>
  let old: ReturnType<typeof setTimeout> | undefined
  let until = 0
  // How long a read may take before what is shown is too old. Twice the time of the
  // last one, or a slow Space would leave the panel empty between any two reads.
  let limit = usual
  const listeners = new Set<() => void>()
  let quiet: ReturnType<typeof setTimeout> | undefined
  const publish = (read: Read<T>) => {
    clearTimeout(quiet)
    now = read
    for (const notify of listeners) notify()
  }
  // Nothing to show, from now on or still.
  const blank = () => {
    // Several changes in a row are one wait.
    if (now.data === null && now.quiet && quiet) return
    if (now.data === null && !now.quiet && now.wait !== 'failed')
      return publish({ data: null, wait: 'reading' })
    publish(initial)
    quiet = setTimeout(() => {
      quiet = undefined
      publish({ data: null, wait: 'reading' })
    }, moment)
  }
  // Too old to show. The answer still counts when it comes.
  const expire = () => {
    old = undefined
    publish({ data: null, wait: 'slow' })
  }
  const fresh = () => {
    clearTimeout(old)
    old = undefined
  }
  // Only an answer or a change gives more time, never another try or a new connection.
  const watch = (time = now.data === null ? usual : limit) => {
    const end = Date.now() + time
    if (old && end >= until) return
    clearTimeout(old)
    until = end
    old = setTimeout(expire, time)
  }
  const subscribe = (notify: () => void) => {
    listeners.add(notify)
    return () => {
      listeners.delete(notify)
    }
  }
  let load: (() => Promise<unknown>) | undefined
  let loading = false
  let again = false
  function refresh() {
    if (!load || loading) return
    loading = true
    again = false
    clearTimeout(next)
    const id = version
    const started = Date.now()
    // Never queue more requests behind a stalled call.
    watch()
    const request = load
    void Promise.resolve()
      .then(request)
      .then((raw) => {
        if (id !== version) return
        const data = convert(raw)
        if (data !== now.data || now.wait) publish({ data })
        fresh()
      })
      .catch(() => {
        if (id !== version) return
        publish({ data: failed, wait: 'failed' })
        fresh()
      })
      .finally(() => {
        loading = false
        const took = Date.now() - started
        limit = Math.min(most, Math.max(usual, took * 2))
        // Something changed meanwhile, so the answer may be from before that.
        if (id !== version || again) return refresh()
        next = setTimeout(refresh, every)
      })
  }
  const stop = () => {
    version++
    clearTimeout(next)
    fresh()
    publish(initial)
    quiet = undefined
  }
  // bb itself is out of reach. That says nothing about the Space, and it is mostly
  // short, so what is shown stays a while. A read that was running is lost.
  const hold = () => {
    version++
    clearTimeout(next)
    if (now.data === null) blank()
    else publish({ data: now.data, wait: 'reading' })
    watch(usual)
  }
  // What was read may no longer be true.
  const changed = () => {
    version++
    clearTimeout(next)
    // Blank since an earlier change: the clock runs on.
    if (now.wait !== 'reading') fresh()
    if (keep && now.data !== null) publish({ data: now.data, wait: 'reading' })
    else blank()
    watch()
    // Coalesce notifications delivered to several mounted surfaces.
    const id = version
    queueMicrotask(() => {
      if (id === version) refresh()
    })
  }
  // The Space has something new. Keep what is shown until the new read arrives.
  let queued = false
  const updated = () => {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      // A read that is already running may have started before the change.
      if (loading) again = true
      else refresh()
    })
  }
  const clients = new Set<() => Promise<unknown>>()
  function attach(call: () => Promise<unknown>) {
    clients.add(call)
    if (!load) {
      load = call
      if (now.data === null && now.quiet) blank()
      // One that was left running has to end before the next can start.
      if (loading) watch()
      else refresh()
    }
    return (lost: boolean) => {
      clients.delete(call)
      load = clients.values().next().value
      if (!load) (lost ? hold : stop)()
    }
  }
  return { subscribe, get: () => now, changed, updated, attach }
}

type Call = (only: { connectionId: string } | null) => Promise<unknown>
type Known = NonNullable<OnNow['spaces']>[number]
const seen = (data: State): View => ({
  ...data,
  history: projectHistory(
    data.snapshot as Parameters<typeof projectHistory>[0],
    data.bindings,
  ),
})
const nothing = {
  ...{ status: 'unavailable' as const, account: null, snapshot: null },
  bindings: [],
}

// Each Space by itself, so that nobody waits for another one. Which there are is something
// that bb knows without them. Until it has said so, and if there is none, one answer has
// everything.
function eachSpace(sharing: ReturnType<typeof poll<OnNow>>) {
  type One = { source: ReturnType<typeof poll<View>>; leave?: (lost: boolean) => void }
  const each = new Map<string, One>()
  let known: Known[] = []
  const clients = new Set<Call>()
  const ask: Call = (only) => clients.values().next().value!(only)
  const listeners = new Set<() => void>()

  const answered = () =>
    new Promise<void>((resolve) => {
      const look = () => {
        const { wait } = sharing.get()
        if (wait && wait !== 'failed') return
        leave()
        resolve()
      }
      const leave = sharing.subscribe(look)
      look()
    })
  const all = poll<View[] | 'each'>(
    (raw) => {
      if (raw === 'each') return raw
      const result = raw as (State & { spaces?: State[] }) | null
      return result ? (result.spaces ?? [result]).map(seen) : []
    },
    { failed: [], keep: false, every: usual },
  )
  const everything = async () => {
    await answered()
    return known.length ? 'each' : ask(null)
  }
  let leaveAll: ((lost: boolean) => void) | undefined

  function follow({ target: { connectionId } }: Known) {
    const one = each.get(connectionId)!
    if (clients.size) one.leave ??= one.source.attach(() => ask({ connectionId }))
  }
  function learn() {
    const spaces = sharing.get().data?.spaces
    if (!spaces || JSON.stringify(spaces) === JSON.stringify(known)) return
    const ids = new Set(spaces.map(({ target }) => target.connectionId))
    // All of them first, because each change is drawn at once.
    for (const id of ids) {
      if (each.has(id)) continue
      const source = poll<View>((raw) => seen(raw as State), {
        ...{ failed: null, keep: false, every: usual },
      })
      source.subscribe(tell)
      each.set(id, { source })
    }
    known = spaces
    for (const [id, one] of each) {
      if (ids.has(id)) continue
      each.delete(id)
      one.leave?.(false)
    }
    known.forEach(follow)
    // The last one went away, and nobody told us.
    if (!known.length && all.get().data === 'each') all.changed()
  }

  // The same answer stays the same object, so that it draws nothing again.
  const drawn = new WeakMap<object, View>()
  function view({ target, takeBack, manage }: Known): View {
    const read = each.get(target.connectionId)!.source.get()
    const { data, wait, quiet } = read
    const old = drawn.get(read)
    if (data) {
      const view = old ?? { ...data, target: data.target ?? target, ...(wait && { wait }) }
      drawn.set(read, view)
      return view
    }
    const { groups = [], lookups = [] } = sharing.get().data ?? {}
    if (old?.groups === groups && old.lookups === lookups) return old
    const reading = wait === 'failed' ? undefined : quiet ? 'quiet' : (wait as Reading)
    const view = seen({ ...nothing, target, takeBack, groups, lookups })
    Object.assign(view, { wait, reading, manage })
    drawn.set(read, view)
    return view
  }
  let now: Read<View[]> = { data: null, wait: 'reading' }
  function tell() {
    const { data, wait } = all.get()
    now = known.length
      ? { data: known.map(view) }
      : data === 'each'
        ? { data: null, wait: 'reading' }
        : { data, wait }
    for (const notify of listeners) notify()
  }
  sharing.subscribe(() => (learn(), tell()))
  all.subscribe(tell)

  const every = (act: 'changed' | 'updated') => () => {
    all[act]()
    for (const { source } of each.values()) source[act]()
  }
  return {
    get: () => now,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => {
        listeners.delete(notify)
      }
    },
    changed: every('changed'),
    updated: every('updated'),
    attach(call: Call) {
      clients.add(call)
      leaveAll ??= all.attach(everything)
      known.forEach(follow)
      return (lost: boolean) => {
        clients.delete(call)
        if (clients.size) return
        leaveAll?.(lost)
        leaveAll = undefined
        for (const one of each.values()) {
          one.leave?.(lost)
          one.leave = undefined
        }
        // Like every other answer, except that a call that is still running stays the only one.
        if (lost) return
        known = []
        tell()
      }
    },
  }
}
// What was read before a change, or before bb was lost, promises nothing about now.
const doubtful = (view: View): View =>
  view.wait && !view.reading
    ? {
        ...view,
        ...nothing,
        mirrors: undefined,
        history: seen({ ...view, ...nothing }).history,
      }
    : view

export function historyReader() {
  // Asks no Space, so it is here when they are slow or can't be reached. It runs more
  // often, because nobody tells us that a section was renamed, and "stays here" may
  // then be wrong.
  let last: OnNow | undefined
  const sharing = poll<OnNow>(
    // The same answer is the same object, so that it draws nothing again.
    (raw) =>
      last && JSON.stringify(raw) === JSON.stringify(last) ? last : (last = raw as OnNow),
    { failed: null, keep: true, every: 5000 },
  )
  const spaces = eachSpace(sharing)
  const changed = () => {
    sharing.changed()
    spaces.changed()
  }
  const updated = () => {
    spaces.updated()
    sharing.updated()
  }
  const again = () => spaces.updated()
  return function useReader(): {
    views: View[] | null
    // The same for the panel, which also keeps them for a while without bb.
    shown: View[] | null
    // Why there are no Spaces at all, if so. Each says for itself why it has nothing to show.
    wait?: Wait
    // What is turned on, as far as bb knows, and whether that is from before a change.
    on: OnNow | null
    stale: boolean
    // Reads the Spaces now, because somebody may have written something.
    again: () => void
  } {
    const rpc = useRpc<typeof contract>()
    const latest = useRef(rpc)
    latest.current = rpc
    const connected = useRealtimeConnectionState() === 'connected'
    useRealtime('changed', changed)
    useRealtime('updated', updated)
    const { data, wait } = useSyncExternalStore(spaces.subscribe, spaces.get)
    const on = useSyncExternalStore(sharing.subscribe, sharing.get)
    const stale = !!on.wait
    const shown = useMemo(
      () => (data && on.data && !stale ? data.map((v) => current(v, on.data!)) : data),
      [data, on.data, stale],
    )
    // Only for the cleanup below: has the connection gone, or this part of the page?
    const lost = useRef(false)
    lost.current = !connected
    useEffect(() => {
      if (!connected) return
      const detach = [
        sharing.attach(() => latest.current.call('sharing', null)),
        spaces.attach((only) => latest.current.call('state', only)),
      ]
      return () => detach.forEach((leave) => leave(lost.current))
    }, [connected])
    return connected
      ? {
          views: wait === 'reading' || !shown ? null : shown.map(doubtful),
          ...{ shown, wait, on: on.data, stale, again },
        }
      : { views: null, shown, wait: 'offline', on: on.data, stale: true, again }
  }
}

// bb's own answer about what is turned on is here before that of a slow Space. What
// only the Space can say stays: whether the account and the readers still fit.
const merged = new WeakMap<View, { on: OnNow; view: View }>()
function current(view: View, on: OnNow): View {
  // Another Space's answer changes nothing here.
  const last = merged.get(view)
  if (last?.on === on) return last.view
  const next = merge(view, on)
  merged.set(view, { on, view: next })
  return next
}
function merge(view: View, on: OnNow): View {
  return {
    ...view,
    lookups: on.lookups,
    groups: on.groups.map((group) => {
      const read = view.groups.find(
        (g) =>
          g.sectionId === group.sectionId && g.space === group.space && g.did === group.did,
      )
      if (!read) return group
      const access = ['readers', 'writer', 'agreement', 'returning'].includes(read.paused!)
        ? read.paused
        : undefined
      const paused = group.paused ?? access
      return {
        ...group,
        paused,
        enabled: read.enabled && !paused,
        // Who is new and who is gone, as long as that is why it is paused.
        ...(paused === 'readers' && read.asks && { asks: read.asks }),
        recent: read.recent,
      }
    }),
  }
}
