import { useRealtime, useRealtimeConnectionState, useRpc } from '@get-bb/plugin-sdk/app'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { projectHistory } from './history.tsx'
import type { contract, State } from './server.ts'

type View = State & { history: ReturnType<typeof projectHistory> }
// One store per plugin app. Row metadata and headers share a single poll.
export function historyReader() {
  let view: View[] | null = null
  let version = 0
  let timer: ReturnType<typeof setTimeout>
  const listeners = new Set<() => void>()
  const publish = (next: View[] | null) => {
    view = next
    for (const notify of listeners) notify()
  }
  const invalidate = () => {
    version++
    clearTimeout(timer)
    publish(null)
  }
  const subscribe = (notify: () => void) => {
    listeners.add(notify)
    return () => {
      listeners.delete(notify)
      if (!listeners.size) invalidate()
    }
  }
  const get = () => view
  let load: (() => Promise<unknown>) | undefined
  let loading = false
  let again = false
  function refresh() {
    if (!load || loading) return
    loading = true
    again = false
    clearTimeout(timer)
    const id = ++version
    // Drop stale data promptly, but never queue more requests behind a
    // stalled call. An invalidated response triggers one fresh read.
    timer = setTimeout(invalidate, 30000)
    const request = load
    void Promise.resolve()
      .then(request)
      .then((raw) => {
        if (id !== version) return
        const result = raw as (State & { spaces?: State[] }) | null
        publish(
          result
            ? (result.spaces ?? [result]).map((data) => ({
                ...data,
                history: projectHistory(
                  data.snapshot as Parameters<typeof projectHistory>[0],
                  data.bindings,
                ),
              }))
            : [],
        )
      })
      .catch(() => {
        if (id === version) publish([])
      })
      .finally(() => {
        loading = false
        if (id !== version || again) return refresh()
        clearTimeout(timer)
        timer = setTimeout(refresh, 30000)
      })
  }
  const clients = new Set<() => Promise<unknown>>()
  const changed = () => {
    invalidate()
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
  return function useHistory() {
    const rpc = useRpc<typeof contract>()
    const latest = useRef(rpc)
    latest.current = rpc
    const connected = useRealtimeConnectionState() === 'connected'
    useRealtime('changed', changed)
    useRealtime('updated', updated)
    const data = useSyncExternalStore(subscribe, get)
    useEffect(() => {
      if (!connected) return
      const call = () => latest.current.call('state', null)
      clients.add(call)
      if (!load) {
        load = call
        refresh()
      }
      return () => {
        clients.delete(call)
        load = clients.values().next().value
        if (!load) invalidate()
      }
    }, [connected])
    return connected ? data : null
  }
}
