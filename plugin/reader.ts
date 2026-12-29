import { useRealtime, useRealtimeConnectionState, useRpc } from '@get-bb/plugin-sdk/app'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { projectHistory } from './history.tsx'
import type { contract, OnNow, State } from './server.ts'

type View = State & { history: ReturnType<typeof projectHistory> }
// Why there is nothing new to show: a read is running, it takes long, it failed, or
// bb itself is out of reach.
export type Wait = 'reading' | 'slow' | 'failed' | 'offline'
// `wait` stands beside data that is from before a change.
type Read<T> = { data: T | null; wait?: Wait }
const usual = 30000
const most = 120000

// One store per plugin app and call. All mounted views share a single poll.
function poll<T>(
  convert: (raw: unknown) => T,
  { failed, keep, every }: { failed: T | null; keep: boolean; every: number },
) {
  const initial: Read<T> = { data: null, wait: 'reading' }
  let now = initial
  let version = 0
  let next: ReturnType<typeof setTimeout>
  let old: ReturnType<typeof setTimeout> | undefined
  let until = 0
  // How long a read may take before what is shown is too old. Twice the time of the
  // last one, or a slow Space would leave the panel empty between any two reads.
  let limit = usual
  const listeners = new Set<() => void>()
  const publish = (read: Read<T>) => {
    now = read
    for (const notify of listeners) notify()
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
  }
  // bb itself is out of reach. That says nothing about the Space, and it is mostly
  // short, so what is shown stays a while. A read that was running is lost.
  const hold = () => {
    version++
    clearTimeout(next)
    publish({ data: now.data, wait: 'reading' })
    watch(usual)
  }
  // What was read may no longer be true.
  const changed = () => {
    version++
    clearTimeout(next)
    // Blank since an earlier change: the clock runs on.
    if (now.wait !== 'reading') fresh()
    publish({ data: keep ? now.data : null, wait: 'reading' })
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

export function historyReader() {
  const spaces = poll<View[]>(
    (raw) => {
      const result = raw as (State & { spaces?: State[] }) | null
      return result
        ? (result.spaces ?? [result]).map((data) => ({
            ...data,
            history: projectHistory(
              data.snapshot as Parameters<typeof projectHistory>[0],
              data.bindings,
            ),
          }))
        : []
    },
    { failed: [], keep: false, every: usual },
  )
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
  const changed = () => {
    spaces.changed()
    sharing.changed()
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
    // Why the Spaces have nothing to show, if so.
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
        spaces.attach(() => latest.current.call('state', null)),
        sharing.attach(() => latest.current.call('sharing', null)),
      ]
      return () => detach.forEach((leave) => leave(lost.current))
    }, [connected])
    return connected
      ? {
          views: wait === 'reading' ? null : shown,
          ...{ shown, wait, on: on.data, stale, again },
        }
      : { views: null, shown, wait: 'offline', on: on.data, stale: true, again }
  }
}

// bb's own answer about what is turned on is here before that of a slow Space. What
// only the Space can say stays: whether the account and the readers still fit.
function current(view: View, on: OnNow): View {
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
