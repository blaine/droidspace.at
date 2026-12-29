import {
  createContext,
  createElement,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FunctionComponent,
} from 'react'

// The panel removes everything while it can't tell what may still be shown. What somebody
// was writing is theirs, so it comes back with the page, and the cursor with it. Only in
// memory, never in the browser's storage, and gone when they leave the panel.
type Cursor = { field: string; name?: string; top: number; range: [number, number] }
function create() {
  const values = new Map<string, unknown>()
  // The forms that are known, and those that are on the page now.
  const names = new Set<string>()
  const mounted = new Set<string>()
  const listeners = new Set<() => void>()
  return {
    values,
    names,
    mounted,
    // Is the page going away by itself, and not because somebody closed something?
    dropping: false,
    // How much of the page there was before it went away.
    whole: 0,
    cursor: undefined as Cursor | undefined,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => {
        listeners.delete(notify)
      }
    },
    // An answer can come after the page went away, or after somebody closed the form.
    put(name: string, value: unknown) {
      if (!names.has(name)) return
      values.set(name, value)
      for (const notify of listeners) notify()
    },
    forget(name: string) {
      names.delete(name)
      values.delete(name)
    },
  }
}
const Kept = createContext(create())

export function keeping<P extends object>(Page: FunctionComponent<P>) {
  return function Keeping(props: P) {
    const [store] = useState(create)
    return createElement(Kept.Provider, { value: store }, createElement(Page, props))
  }
}

// Like useState, but the value outlives a page that went away by itself. The name says
// which form it is, with the account and the message if it belongs to one.
export function useKept<T>(name: string, first: T | (() => T)) {
  const store = useContext(Kept)
  const [initial] = useState(first)
  const value = useSyncExternalStore(store.subscribe, () =>
    store.values.has(name) ? (store.values.get(name) as T) : initial,
  )
  useLayoutEffect(() => {
    store.names.add(name)
    store.mounted.add(name)
    return () => {
      store.mounted.delete(name)
      if (!store.dropping) store.forget(name)
    }
  }, [store, name])
  return [value, (next: T) => store.put(name, next)] as const
}

// Forgets a form that was finished or closed while the page was away.
export function useForget(names: readonly string[], when: boolean) {
  const store = useContext(Kept)
  useLayoutEffect(() => {
    if (when) names.forEach(store.forget)
  }, [store, when])
}

// For the page itself. `shown` says how much of it there is; less means that something
// went away. Text fields that get the cursor back have a `data-field`, and a `data-name` if
// there can be several.
export function useShown(shown: number) {
  const store = useContext(Kept)
  const before = useRef(shown)
  // While rendering, because a dialog that closes moves the focus first.
  if (shown !== before.current) {
    store.dropping = shown < before.current
    if (store.dropping) store.whole = Math.max(store.whole, before.current)
    const active = document.activeElement
    if (active && active !== document.body) store.cursor = cursorIn(active)
  }
  // After the effects of everything on the page, which also take the focus.
  useLayoutEffect(() => {
    store.dropping = false
    before.current = shown
    const { cursor } = store
    // All is back. What is not among it was closed, or belongs to another account.
    const back = store.whole > 0 && shown >= store.whole
    if (back) {
      store.whole = 0
      for (const name of [...store.names]) if (!store.mounted.has(name)) store.forget(name)
    }
    if (!cursor || !shown) return
    const field = [
      ...document.querySelectorAll<HTMLInputElement>('.ds-hub [data-field]'),
    ].find(({ dataset }) => dataset.field === cursor.field && dataset.name === cursor.name)
    if (field || back) store.cursor = undefined
    if (!field || field === document.activeElement) return
    const hub = field.closest('.ds-hub')
    if (hub) hub.scrollTop = cursor.top
    field.focus()
    field.setSelectionRange(...cursor.range)
  })
}

function cursorIn(active: Element): Cursor | undefined {
  const { dataset, selectionStart, selectionEnd } = active as HTMLInputElement
  const hub = active.closest('.ds-hub')
  if (!hub || !dataset.field) return
  return {
    field: dataset.field,
    name: dataset.name,
    top: hub.scrollTop,
    range: [selectionStart ?? 0, selectionEnd ?? 0],
  }
}
