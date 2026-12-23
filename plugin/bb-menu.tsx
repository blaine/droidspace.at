// Vendored from get-bb/bb desktop-v0.51.0, packages/plugin-registry/r/dropdown-menu.json
// and its support files. Kept together for the standalone and flat plugin installers.
// Only the root, trigger, content and item are needed. No Slot/asChild support. The provided class names are additive.
/*
MIT License

Copyright (c) 2026 Michael Yong

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import * as React from 'react'
import { type MouseEvent, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'

function cn(...parts: (string | undefined | false)[]) {
  return parts.filter(Boolean).join(' ')
}

// portal-scope.ts
declare const __BB_PLUGIN_ID__: string | undefined

function usePortalScopeProps(): {
  'data-bb-portaled-overlay': ''
  'data-bb-plugin-root'?: ''
  'data-bb-plugin'?: string
} {
  const pluginId = typeof __BB_PLUGIN_ID__ === 'string' ? __BB_PLUGIN_ID__ : undefined
  return {
    'data-bb-portaled-overlay': '',
    'data-bb-plugin-root': '',
    ...(pluginId !== undefined ? { 'data-bb-plugin': pluginId } : {}),
  }
}

// ime-keyboard.ts
const IME_PROCESS_KEY_CODE = 229

type CompositionState = Pick<KeyboardEvent, 'isComposing' | 'keyCode'>

type KeyboardEventLike =
  | (CompositionState & Pick<KeyboardEvent, 'key'>)
  | { key: string; nativeEvent: CompositionState }

function isImeComposing(event: KeyboardEventLike): boolean {
  const state = 'nativeEvent' in event ? event.nativeEvent : event
  return state.isComposing || state.keyCode === IME_PROCESS_KEY_CODE
}

function isNonImeKey(event: KeyboardEventLike, key: string): boolean {
  return event.key === key && !isImeComposing(event)
}

// use-media-query.ts
const DARK_COLOR_SCHEME_QUERY = '(prefers-color-scheme: dark)'
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

type MediaQueryRef = {
  mql: MediaQueryList
  subscribe: (notify: () => void) => () => void
}

const mediaQueryCache = new Map<string, MediaQueryRef>()

function createMediaQueryRef(query: string): MediaQueryRef | null {
  if (typeof window === 'undefined' || !window.matchMedia) return null

  let ref = mediaQueryCache.get(query)
  if (ref) return ref

  const mql = window.matchMedia(query)
  const listeners = new Set<() => void>()
  const onChange = () => {
    for (const listener of listeners) listener()
  }

  ref = {
    mql,
    subscribe(notify) {
      const wasEmpty = listeners.size === 0
      listeners.add(notify)
      if (wasEmpty) {
        mql.addEventListener('change', onChange)
      }
      return () => {
        listeners.delete(notify)
        if (listeners.size === 0) {
          mql.removeEventListener('change', onChange)
          mediaQueryCache.delete(query)
        }
      }
    },
  }
  mediaQueryCache.set(query, ref)
  return ref
}

function subscribeMediaQuery(query: string, notify: () => void): () => void {
  return createMediaQueryRef(query)?.subscribe(notify) ?? (() => {})
}

function getMediaQuerySnapshot(query: string): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return mediaQueryCache.get(query)?.mql.matches ?? window.matchMedia(query).matches
}

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => subscribeMediaQuery(query, notify),
    () => getMediaQuerySnapshot(query),
    () => false,
  )
}

function usePrefersReducedMotion(): boolean {
  return useMediaQuery(REDUCED_MOTION_QUERY)
}

// use-compact-viewport.tsx
const COMPACT_VIEWPORT_QUERY = '(max-width: 767px)'

function useIsCompactViewport() {
  return useMediaQuery(COMPACT_VIEWPORT_QUERY)
}

// use-pointer-coarse.ts
const POINTER_COARSE_QUERY = '(pointer: coarse)'

function usePointerCoarse(): boolean {
  return useMediaQuery(POINTER_COARSE_QUERY)
}

// overlay-trigger.ts
const OVERLAY_TRIGGER_CLASS_NAME = 'select-none'

type OverlayTriggerClassNameResolver = (className?: string) => string

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

const getOverlayTriggerClassName: OverlayTriggerClassNameResolver = (className) =>
  cn(OVERLAY_TRIGGER_CLASS_NAME, className)

function isKeyboardInputElement(element: Element): element is HTMLElement {
  if (element instanceof HTMLTextAreaElement) return true
  if (element instanceof HTMLInputElement) {
    return !element.disabled && !element.readOnly && !NON_TEXT_INPUT_TYPES.has(element.type)
  }
  if (!(element instanceof HTMLElement)) return false

  return element.isContentEditable || element.closest("[contenteditable='true']") !== null
}

function blurActiveKeyboardInputWithin(container: Element | null): void {
  if (typeof document === 'undefined') return

  const activeElement = document.activeElement
  if (!activeElement || !isKeyboardInputElement(activeElement)) return
  if (container !== null && !container.contains(activeElement)) return

  activeElement.blur()
}

function blurActiveKeyboardInputBeforeOverlayOpen(): void {
  blurActiveKeyboardInputWithin(null)
}

function blurActiveKeyboardInputBeforeOverlayClose(): void {
  blurActiveKeyboardInputWithin(null)
}

function preventOverlayTriggerSelection(event: MouseEvent): void {
  event.preventDefault()
}

let lastInputModality: 'pointer' | 'keyboard' = 'pointer'

if (typeof document !== 'undefined') {
  document.addEventListener(
    'keydown',
    () => {
      lastInputModality = 'keyboard'
    },
    { capture: true },
  )
  document.addEventListener(
    'pointerdown',
    () => {
      lastInputModality = 'pointer'
    },
    { capture: true },
  )
}

function isLastInputKeyboard(): boolean {
  return lastInputModality === 'keyboard'
}

// overlay-anchor.ts
function isAnchorInteractive(anchor: Element): boolean {
  return anchor.isConnected && anchor.closest('[inert]') === null
}

function assignRef<T>(ref: React.ForwardedRef<T>, value: T | null): void {
  if (typeof ref === 'function') {
    ref(value)
  } else if (ref !== null) {
    ref.current = value
  }
}

function watchAnchorDetachment(
  anchor: Element,
  isCurrentAnchor: () => boolean,
  onDetach: () => void,
): () => void {
  let closed = false
  const close = () => {
    if (closed) return
    if (!isCurrentAnchor()) return
    closed = true
    onDetach()
  }

  let wasInteractive = isAnchorInteractive(anchor)
  const mutationObserver = new MutationObserver(() => {
    if (isAnchorInteractive(anchor)) {
      wasInteractive = true
    } else if (wasInteractive) {
      close()
    }
  })
  mutationObserver.observe(anchor.ownerDocument.documentElement, {
    attributes: true,
    attributeFilter: ['inert'],
    childList: true,
    subtree: true,
  })

  if (typeof IntersectionObserver !== 'function') {
    return () => mutationObserver.disconnect()
  }

  let wasVisible = false
  const intersectionObserver = new IntersectionObserver((entries) => {
    const entry = entries.at(-1)
    if (entry === undefined) return
    if (entry.isIntersecting) {
      wasVisible = true
    } else if (wasVisible) {
      close()
    }
  })
  intersectionObserver.observe(anchor)

  return () => {
    mutationObserver.disconnect()
    intersectionObserver.disconnect()
  }
}

function useCloseWhenAnchorDetaches<T extends Element>(
  forwardedRef: React.ForwardedRef<T>,
  open: boolean,
  onOpenChange: (open: boolean) => void,
): React.RefCallback<T> {
  const anchorRef = React.useRef<T | null>(null)
  const onOpenChangeRef = React.useRef(onOpenChange)
  React.useLayoutEffect(() => {
    onOpenChangeRef.current = onOpenChange
  }, [onOpenChange])

  React.useEffect(() => {
    const anchor = anchorRef.current
    if (!open || anchor === null) return
    return watchAnchorDetachment(
      anchor,
      () => anchorRef.current === null || anchorRef.current === anchor,
      () => onOpenChangeRef.current(false),
    )
  }, [open])

  return React.useCallback(
    (element: T | null) => {
      anchorRef.current = element
      assignRef(forwardedRef, element)
    },
    [forwardedRef],
  )
}

// menu-item-hover.tsx
const MENU_NAV_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'])

const MENU_ITEM_LAST_HOVERED_CLASS =
  'data-[last-hovered]:bg-state-hover data-[last-hovered]:text-foreground'

interface MenuHoverContextValue {
  lastHoveredId: string | null
  setLastHovered: (id: string) => void
  clearLastHovered: () => void
}

const MENU_HOVER_CONTEXT_KEY = Symbol.for('bb.menu-hover-context.v1')

function isMenuHoverContext(value: unknown): value is React.Context<MenuHoverContextValue> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'Provider' in value &&
    'Consumer' in value
  )
}

function sharedMenuHoverContext(): React.Context<MenuHoverContextValue> {
  const existing: unknown = Reflect.get(globalThis, MENU_HOVER_CONTEXT_KEY)
  if (isMenuHoverContext(existing)) return existing
  const context = React.createContext<MenuHoverContextValue>({
    lastHoveredId: null,
    setLastHovered: () => {},
    clearLastHovered: () => {},
  })
  Reflect.set(globalThis, MENU_HOVER_CONTEXT_KEY, context)
  return context
}

const MenuHoverContext = sharedMenuHoverContext()

function MenuHoverProvider({ children }: { children: React.ReactNode }) {
  const [lastHoveredId, setLastHoveredId] = React.useState<string | null>(null)
  const value = React.useMemo<MenuHoverContextValue>(
    () => ({
      lastHoveredId,
      setLastHovered: setLastHoveredId,
      clearLastHovered: () => setLastHoveredId(null),
    }),
    [lastHoveredId],
  )
  return <MenuHoverContext.Provider value={value}>{children}</MenuHoverContext.Provider>
}

interface MenuItemHoverProps {
  'data-last-hovered': '' | undefined
  onPointerEnter: React.PointerEventHandler
  onKeyDown: React.KeyboardEventHandler
}

interface MenuItemHoverHandlers {
  onPointerEnter?: React.PointerEventHandler
  onKeyDown?: React.KeyboardEventHandler
}

function useMenuItemHover(handlers?: MenuItemHoverHandlers): {
  isLastHovered: boolean
  hoverProps: MenuItemHoverProps
} {
  const id = React.useId()
  const { lastHoveredId, setLastHovered, clearLastHovered } =
    React.useContext(MenuHoverContext)
  const isLastHovered = lastHoveredId === id

  const handlersRef = React.useRef(handlers)
  React.useLayoutEffect(() => {
    handlersRef.current = handlers
  })

  const onPointerEnter = React.useCallback(
    (event: React.PointerEvent) => {
      handlersRef.current?.onPointerEnter?.(event)
      setLastHovered(id)
    },
    [id, setLastHovered],
  )

  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent) => {
      handlersRef.current?.onKeyDown?.(event)
      if (MENU_NAV_KEYS.has(event.key)) {
        clearLastHovered()
      }
    },
    [clearLastHovered],
  )

  return {
    isLastHovered,
    hoverProps: {
      'data-last-hovered': isLastHovered ? '' : undefined,
      onPointerEnter,
      onKeyDown,
    },
  }
}

// motion.ts
const CONTROL_HOVER_TRANSITION = 'transition-colors duration-150 hover:duration-0'

const LIST_HOVER_TRANSITION = 'transition-none'

// responsive-overlay.tsx
interface ResponsiveOverlayContextValue {
  isCompactViewport: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}

const RESPONSIVE_DRAWER_REALIZE_FALLBACK_MS = 120

const COMPACT_SHEET_CONTENT_STYLE: React.CSSProperties = {
  width: 'auto',
  minWidth: 'auto',
  maxWidth: 'none',
}

const DRAWER_KEYBOARD_INSET_PROPERTY = '--bb-drawer-keyboard-inset'
const DRAWER_KEYBOARD_MIN_OVERLAP_PX = 80

function resetDrawerKeyboardStyles(drawerElement: HTMLElement | null): void {
  if (drawerElement === null) return

  drawerElement.style.height = ''
  drawerElement.style.bottom = ''
  drawerElement.style.removeProperty(DRAWER_KEYBOARD_INSET_PROPERTY)
}

function measureDrawerKeyboardOverlap({
  layoutViewportHeight,
  visualViewportHeight,
  visualViewportOffsetTop,
}: {
  layoutViewportHeight: number
  visualViewportHeight: number
  visualViewportOffsetTop: number
}): number {
  const overlap = Math.round(
    layoutViewportHeight - (visualViewportHeight + visualViewportOffsetTop),
  )
  return overlap >= DRAWER_KEYBOARD_MIN_OVERLAP_PX ? overlap : 0
}

function trackDrawerKeyboardInset(
  panel: HTMLElement,
  visualViewport: VisualViewport,
): () => void {
  let animationFrame: number | null = null
  const applyInset = () => {
    animationFrame = null
    if (visualViewport.scale !== 1) {
      resetDrawerKeyboardStyles(panel)
      return
    }
    const overlap = measureDrawerKeyboardOverlap({
      layoutViewportHeight: panel.ownerDocument.documentElement.clientHeight,
      visualViewportHeight: visualViewport.height,
      visualViewportOffsetTop: visualViewport.offsetTop,
    })
    if (overlap === 0) {
      panel.style.bottom = ''
      panel.style.removeProperty(DRAWER_KEYBOARD_INSET_PROPERTY)
      return
    }
    panel.style.bottom = `${overlap}px`
    panel.style.setProperty(DRAWER_KEYBOARD_INSET_PROPERTY, `${overlap}px`)
  }
  const scheduleUpdate = () => {
    if (animationFrame !== null) {
      window.cancelAnimationFrame(animationFrame)
    }
    animationFrame = window.requestAnimationFrame(applyInset)
  }

  applyInset()
  visualViewport.addEventListener('resize', scheduleUpdate)
  visualViewport.addEventListener('scroll', scheduleUpdate)

  return () => {
    visualViewport.removeEventListener('resize', scheduleUpdate)
    visualViewport.removeEventListener('scroll', scheduleUpdate)
    if (animationFrame !== null) {
      window.cancelAnimationFrame(animationFrame)
    }
    resetDrawerKeyboardStyles(panel)
  }
}

function useDrawerKeyboardInset(
  panelRef: React.RefObject<HTMLElement | null>,
  open: boolean,
): void {
  React.useEffect(() => {
    const panel = panelRef.current
    const visualViewport = window.visualViewport
    if (panel === null || !open || !visualViewport) return

    return trackDrawerKeyboardInset(panel, visualViewport)
  }, [open, panelRef])
}

function useResponsiveOverlayBehavior() {
  const presentation = useIsCompactViewport() ? 'drawer' : 'floating'
  const isPointerCoarse = usePointerCoarse()

  return {
    presentation,
    supportsHover: presentation === 'floating' && !isPointerCoarse,
  }
}

function useResponsiveRoot(
  controlledOpen: boolean | undefined,
  controlledOnChange: ((open: boolean) => void) | undefined,
  defaultOpen: boolean = false,
): ResponsiveOverlayContextValue {
  const { presentation } = useResponsiveOverlayBehavior()
  const isCompactViewport = presentation === 'drawer'
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen)
  const isControlled = controlledOpen !== undefined
  const open = isControlled ? controlledOpen : internalOpen

  const onOpenChange = React.useCallback(
    (next: boolean) => {
      if (open && !next && isCompactViewport) {
        blurActiveKeyboardInputBeforeOverlayClose()
      }
      if (!isControlled) {
        setInternalOpen(next)
      }
      controlledOnChange?.(next)
    },
    [isCompactViewport, isControlled, controlledOnChange, open],
  )

  return React.useMemo(
    () => ({ isCompactViewport, open, onOpenChange }),
    [isCompactViewport, open, onOpenChange],
  )
}

interface MobileTriggerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  haspopup: 'menu' | 'dialog'
  children: React.ReactNode
  onClick?: React.MouseEventHandler<HTMLButtonElement>
}

const MobileTrigger = React.forwardRef<
  HTMLButtonElement,
  MobileTriggerProps &
    Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, keyof MobileTriggerProps>
>(({ open, onOpenChange, haspopup, onClick, children, className, ...domProps }, ref) => {
  const triggerClassName = getOverlayTriggerClassName(className)
  const handleClick: React.MouseEventHandler<HTMLButtonElement> = (e) => {
    onClick?.(e)
    if (!e.defaultPrevented) {
      if (!open) {
        blurActiveKeyboardInputBeforeOverlayOpen()
      }
      onOpenChange(!open)
    }
  }

  const ariaProps = {
    'aria-expanded': open,
    'aria-haspopup': haspopup,
    'data-state': open ? 'open' : 'closed',
  } as const

  return (
    <button
      ref={ref}
      type="button"
      onClick={handleClick}
      onMouseDown={preventOverlayTriggerSelection}
      className={triggerClassName}
      {...ariaProps}
      {...domProps}
    >
      {children}
    </button>
  )
})
MobileTrigger.displayName = 'MobileTrigger'

const RADIX_CONTENT_PROP_NAMES = [
  'side',
  'sideOffset',
  'align',
  'alignOffset',
  'collisionPadding',
  'collisionBoundary',
  'arrowPadding',
  'sticky',
  'hideWhenDetached',
  'avoidCollisions',
  'onOpenAutoFocus',
  'onCloseAutoFocus',
  'onEscapeKeyDown',
  'onPointerDownOutside',
  'onFocusOutside',
  'onInteractOutside',
] as const

type RadixContentPropName = (typeof RADIX_CONTENT_PROP_NAMES)[number]

const RADIX_CONTENT_KEYS: ReadonlySet<string> = new Set(RADIX_CONTENT_PROP_NAMES)

function stripRadixContentProps<T extends Record<string, unknown>>(
  props: T,
): Omit<T, RadixContentPropName> {
  const result = {} as Record<string, unknown>
  for (const key of Object.keys(props)) {
    if (!RADIX_CONTENT_KEYS.has(key)) {
      result[key] = props[key]
    }
  }
  return result as Omit<T, RadixContentPropName>
}

type DrawerPointerDownOutsideEvent = CustomEvent<{
  originalEvent: PointerEvent
}>

interface DrawerDismissalHandlers {
  onEscapeKeyDown?: (event: KeyboardEvent) => void
  onPointerDownOutside?: (event: DrawerPointerDownOutsideEvent) => void
  onInteractOutside?: (event: DrawerPointerDownOutsideEvent) => void
}

interface ResponsiveDrawerShellProps extends DrawerDismissalHandlers {
  open: boolean
  onOpenChange: (open: boolean) => void
  closeOnBackdropClick?: boolean
  onAfterCloseAutoFocus?: () => void
  srLabel?: string
  labelledBy?: string
  describedBy?: string
  contentClassName?: string
  onContentAnimationEnd?: (open: boolean) => void
  children: React.ReactNode
}

function useResponsiveDrawerRealization({
  open,
  enabled = true,
}: {
  open: boolean
  enabled?: boolean
}): { isContentRealized: boolean; realizeContent: () => void } {
  const [isContentRealized, setIsContentRealized] = React.useState(false)
  const realizeContent = React.useCallback(() => setIsContentRealized(true), [])

  React.useEffect(() => {
    if (!enabled || !open || isContentRealized) {
      return
    }

    let firstFrame: number | null = null
    let secondFrame: number | null = null
    firstFrame = window.requestAnimationFrame(() => {
      firstFrame = null
      secondFrame = window.requestAnimationFrame(() => {
        secondFrame = null
        realizeContent()
      })
    })
    const fallback = window.setTimeout(
      realizeContent,
      RESPONSIVE_DRAWER_REALIZE_FALLBACK_MS,
    )

    return () => {
      if (firstFrame !== null) {
        window.cancelAnimationFrame(firstFrame)
      }
      if (secondFrame !== null) {
        window.cancelAnimationFrame(secondFrame)
      }
      window.clearTimeout(fallback)
    }
  }, [enabled, isContentRealized, open, realizeContent])

  return {
    isContentRealized: enabled && isContentRealized,
    realizeContent,
  }
}

function ResponsiveDrawerShell({
  open,
  onOpenChange,
  onAfterCloseAutoFocus,
  closeOnBackdropClick = true,
  srLabel,
  labelledBy,
  describedBy,
  contentClassName,
  onContentAnimationEnd,
  onEscapeKeyDown,
  onPointerDownOutside,
  onInteractOutside,
  children,
}: ResponsiveDrawerShellProps) {
  const { isContentRealized } = useResponsiveDrawerRealization({ open })

  if (!open && !isContentRealized) {
    return null
  }

  return (
    <PersistentResponsiveDrawerShell
      open={open}
      onOpenChange={onOpenChange}
      onAfterCloseAutoFocus={onAfterCloseAutoFocus}
      closeOnBackdropClick={closeOnBackdropClick}
      srLabel={srLabel}
      labelledBy={labelledBy}
      describedBy={describedBy}
      contentClassName={contentClassName}
      onContentAnimationEnd={onContentAnimationEnd}
      onEscapeKeyDown={onEscapeKeyDown}
      onPointerDownOutside={onPointerDownOutside}
      onInteractOutside={onInteractOutside}
    >
      {isContentRealized ? (
        children
      ) : (
        <div
          aria-hidden="true"
          className="min-h-32"
          data-responsive-drawer-placeholder=""
        />
      )}
    </PersistentResponsiveDrawerShell>
  )
}

interface PersistentResponsiveDrawerShellProps extends DrawerDismissalHandlers {
  open: boolean
  onOpenChange: (open: boolean) => void
  closeOnBackdropClick?: boolean
  onAfterCloseAutoFocus?: () => void
  srLabel?: string
  labelledBy?: string
  describedBy?: string
  contentClassName?: string
  motionDurationMs?: number
  onContentAnimationEnd?: (open: boolean) => void
  children: React.ReactNode
}

const PERSISTENT_DRAWER_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)'
const PERSISTENT_DRAWER_CLOSE_RATIO = 0.25
const PERSISTENT_DRAWER_CLOSE_VELOCITY_PX_PER_SEC = 450
const PERSISTENT_DRAWER_FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

type PersistentDrawerStackEntry = {
  panel: () => HTMLElement | null
  dismissOnEscape: (event: KeyboardEvent) => void
}

type PersistentDrawerStack = {
  entries: PersistentDrawerStackEntry[]
  handleKeyDown: (event: KeyboardEvent) => void
}

const PERSISTENT_DRAWER_STACK_KEY = Symbol.for('bb.persistent-drawer-stack.v1')

function isPersistentDrawerStack(value: unknown): value is PersistentDrawerStack {
  return (
    typeof value === 'object' &&
    value !== null &&
    'entries' in value &&
    Array.isArray(value.entries) &&
    'handleKeyDown' in value &&
    typeof value.handleKeyDown === 'function'
  )
}

function readPersistentDrawerStack(
  ownerDocument: Document,
): PersistentDrawerStack | undefined {
  const stack: unknown = Reflect.get(ownerDocument, PERSISTENT_DRAWER_STACK_KEY)
  return isPersistentDrawerStack(stack) ? stack : undefined
}

function getDrawerFocusableElements(panel: HTMLElement): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>(PERSISTENT_DRAWER_FOCUSABLE_SELECTOR),
  ).filter((element) => element.closest('[aria-hidden="true"], [inert]') === null)
}

function activeElementIsInAnotherOverlay(
  activeElement: Element | null,
  panel: HTMLElement,
): boolean {
  const overlay = activeElement?.closest<HTMLElement>('[data-bb-portaled-overlay]')
  return overlay !== null && overlay !== undefined && overlay !== panel
}

function handleDrawerTab(event: KeyboardEvent, panel: HTMLElement): void {
  const activeElement = panel.ownerDocument.activeElement
  if (
    !panel.contains(activeElement) &&
    activeElementIsInAnotherOverlay(activeElement, panel)
  ) {
    return
  }

  const focusable = getDrawerFocusableElements(panel)
  event.preventDefault()
  if (focusable.length === 0) {
    panel.focus({ preventScroll: true })
    return
  }

  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (event.shiftKey) {
    if (
      !panel.contains(activeElement) ||
      activeElement === panel ||
      activeElement === first
    ) {
      last?.focus({ preventScroll: true })
      return
    }
    const index = focusable.indexOf(activeElement as HTMLElement)
    focusable[Math.max(0, index - 1)]?.focus({ preventScroll: true })
    return
  }

  if (!panel.contains(activeElement) || activeElement === panel || activeElement === last) {
    first?.focus({ preventScroll: true })
    return
  }
  const index = focusable.indexOf(activeElement as HTMLElement)
  focusable[Math.min(focusable.length - 1, index + 1)]?.focus({
    preventScroll: true,
  })
}

function registerOpenDrawer(
  ownerDocument: Document,
  entry: PersistentDrawerStackEntry,
): () => void {
  let stack = readPersistentDrawerStack(ownerDocument)
  if (stack === undefined) {
    const entries: PersistentDrawerStackEntry[] = []
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return
      }
      const topEntry = entries[entries.length - 1]
      const panel = topEntry?.panel() ?? null
      if (topEntry === undefined || panel === null) {
        return
      }
      if (isNonImeKey(event, 'Escape')) {
        topEntry.dismissOnEscape(event)
        event.preventDefault()
      } else if (event.key === 'Tab') {
        handleDrawerTab(event, panel)
      }
    }
    stack = { entries, handleKeyDown }
    Reflect.set(ownerDocument, PERSISTENT_DRAWER_STACK_KEY, stack)
    ownerDocument.addEventListener('keydown', handleKeyDown)
  }
  stack.entries.push(entry)

  return () => {
    const currentStack = readPersistentDrawerStack(ownerDocument)
    if (currentStack === undefined) {
      return
    }
    const index = currentStack.entries.indexOf(entry)
    if (index >= 0) {
      currentStack.entries.splice(index, 1)
    }
    if (currentStack.entries.length === 0) {
      ownerDocument.removeEventListener('keydown', currentStack.handleKeyDown)
      Reflect.deleteProperty(ownerDocument, PERSISTENT_DRAWER_STACK_KEY)
    }
  }
}

interface UsePersistentOverlayFocusArgs {
  onAfterCloseAutoFocus?: () => void
  onBeforeCloseAutoFocus?: () => void
  onEscapeKeyDown?: (event: KeyboardEvent) => void
  open: boolean
  panelRef: React.RefObject<HTMLElement | null>
  requestClose: () => void
}

function usePersistentOverlayFocus({
  onAfterCloseAutoFocus,
  onBeforeCloseAutoFocus,
  onEscapeKeyDown,
  open,
  panelRef,
  requestClose,
}: UsePersistentOverlayFocusArgs): void {
  const returnFocusRef = React.useRef<HTMLElement | null>(null)
  const onEscapeKeyDownRef = React.useRef(onEscapeKeyDown)
  React.useLayoutEffect(() => {
    onEscapeKeyDownRef.current = onEscapeKeyDown
  }, [onEscapeKeyDown])

  React.useLayoutEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (panel === null) return
    const ownerDocument = panel.ownerDocument
    const previousFocus = ownerDocument.activeElement
    returnFocusRef.current =
      previousFocus instanceof HTMLElement && previousFocus !== ownerDocument.body
        ? previousFocus
        : null
    const unregister = registerOpenDrawer(ownerDocument, {
      panel: () => panelRef.current,
      dismissOnEscape: (event) => {
        onEscapeKeyDownRef.current?.(event)
        if (!event.defaultPrevented) requestClose()
      },
    })
    panel.focus({ preventScroll: true })
    return unregister
  }, [open, panelRef, requestClose])

  const previousOpenRef = React.useRef(open)
  React.useLayoutEffect(() => {
    let cancelDeferredFocus: (() => void) | undefined
    if (previousOpenRef.current && !open) {
      onBeforeCloseAutoFocus?.()
      const returnFocus = returnFocusRef.current
      if (
        returnFocus?.isConnected &&
        returnFocus.closest('[aria-hidden="true"], [inert]') === null
      ) {
        returnFocus.focus({ preventScroll: true })
        if (returnFocus.ownerDocument.activeElement !== returnFocus) {
          const ownerWindow = returnFocus.ownerDocument.defaultView
          if (ownerWindow !== null) {
            const frame = ownerWindow.requestAnimationFrame(() => {
              if (
                returnFocus.isConnected &&
                returnFocus.closest('[aria-hidden="true"], [inert]') === null
              ) {
                returnFocus.focus({ preventScroll: true })
              }
              onAfterCloseAutoFocus?.()
            })
            cancelDeferredFocus = () => ownerWindow.cancelAnimationFrame(frame)
          }
        }
      }
      returnFocusRef.current = null
      if (cancelDeferredFocus === undefined) {
        onAfterCloseAutoFocus?.()
      }
    }
    previousOpenRef.current = open
    return cancelDeferredFocus
  }, [onAfterCloseAutoFocus, onBeforeCloseAutoFocus, open])
}

type PersistentDrawerDrag = {
  pointerId: number
  startY: number
  lastY: number
  lastTimeMs: number
  velocityY: number
  height: number
}

function PersistentResponsiveDrawerShell({
  open,
  onOpenChange,
  onAfterCloseAutoFocus,
  closeOnBackdropClick = true,
  srLabel,
  labelledBy,
  describedBy,
  contentClassName,
  motionDurationMs = 220,
  onContentAnimationEnd,
  onEscapeKeyDown,
  onPointerDownOutside,
  onInteractOutside,
  children,
}: PersistentResponsiveDrawerShellProps) {
  const panelRef = React.useRef<HTMLDivElement>(null)
  const backdropRef = React.useRef<HTMLDivElement>(null)
  const backdropPointerDownRef = React.useRef<PointerEvent | null>(null)
  const dragRef = React.useRef<PersistentDrawerDrag | null>(null)
  const settledStateRef = React.useRef<boolean | null>(null)
  const labelId = React.useId()
  const portalScopeProps = usePortalScopeProps()
  const transition = `transform ${motionDurationMs}ms ${PERSISTENT_DRAWER_EASING}`
  const backdropTransition = `opacity ${motionDurationMs}ms ${PERSISTENT_DRAWER_EASING}`
  const onOpenChangeRef = React.useRef(onOpenChange)
  React.useLayoutEffect(() => {
    onOpenChangeRef.current = onOpenChange
  }, [onOpenChange])
  const requestClose = React.useCallback(() => {
    blurActiveKeyboardInputWithin(panelRef.current)
    resetDrawerKeyboardStyles(panelRef.current)
    onOpenChangeRef.current(false)
  }, [])
  const prepareCloseAutoFocus = React.useCallback(() => {
    blurActiveKeyboardInputWithin(panelRef.current)
    resetDrawerKeyboardStyles(panelRef.current)
  }, [])

  usePersistentOverlayFocus({
    onAfterCloseAutoFocus,
    onBeforeCloseAutoFocus: prepareCloseAutoFocus,
    onEscapeKeyDown,
    open,
    panelRef,
    requestClose,
  })

  const handleBackdropClick = () => {
    const originalEvent = backdropPointerDownRef.current
    backdropPointerDownRef.current = null
    if (!closeOnBackdropClick) return
    if (originalEvent !== null) {
      const outsideEvent: DrawerPointerDownOutsideEvent = new CustomEvent(
        'dismissableLayer.pointerDownOutside',
        { cancelable: true, detail: { originalEvent } },
      )
      onPointerDownOutside?.(outsideEvent)
      onInteractOutside?.(outsideEvent)
      if (outsideEvent.defaultPrevented) return
    }
    requestClose()
  }

  useDrawerKeyboardInset(panelRef, open)

  const reportSettled = React.useCallback(
    (settledOpen: boolean) => {
      if (settledStateRef.current === settledOpen) {
        return
      }
      settledStateRef.current = settledOpen
      onContentAnimationEnd?.(settledOpen)
    },
    [onContentAnimationEnd],
  )

  React.useEffect(() => {
    settledStateRef.current = null
    const timeout = window.setTimeout(() => reportSettled(open), motionDurationMs + 50)
    return () => window.clearTimeout(timeout)
  }, [motionDurationMs, open, reportSettled])

  const setDragPosition = React.useCallback(
    (offsetY: number, height: number, animate: boolean) => {
      const panel = panelRef.current
      const backdrop = backdropRef.current
      if (panel === null || backdrop === null) {
        return
      }
      panel.style.transition = animate ? transition : 'none'
      panel.style.transform = `translate3d(0, ${offsetY}px, 0)`
      backdrop.style.transition = animate ? backdropTransition : 'none'
      backdrop.style.opacity = String(Math.max(0, Math.min(1, 1 - offsetY / height)))
    },
    [backdropTransition, transition],
  )

  const handleDragStart = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!open || event.button !== 0) {
        return
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      const nowMs = Date.now()
      const height = Math.max(panelRef.current?.clientHeight ?? 0, 1)
      dragRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        lastY: event.clientY,
        lastTimeMs: nowMs,
        velocityY: 0,
        height,
      }
      setDragPosition(0, height, false)
      event.preventDefault()
    },
    [open, setDragPosition],
  )

  const handleDragMove = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current
      if (drag === null || drag.pointerId !== event.pointerId) {
        return
      }
      const nowMs = Date.now()
      const elapsedMs = nowMs - drag.lastTimeMs
      if (elapsedMs > 0) {
        drag.velocityY = ((event.clientY - drag.lastY) / elapsedMs) * 1000
        drag.lastY = event.clientY
        drag.lastTimeMs = nowMs
      }
      setDragPosition(Math.max(0, event.clientY - drag.startY), drag.height, false)
      event.preventDefault()
    },
    [setDragPosition],
  )

  const finishDrag = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
      const drag = dragRef.current
      if (drag === null || drag.pointerId !== event.pointerId) {
        return
      }
      dragRef.current = null
      const offsetY = Math.max(0, event.clientY - drag.startY)
      const shouldClose =
        !cancelled &&
        (offsetY >= drag.height * PERSISTENT_DRAWER_CLOSE_RATIO ||
          drag.velocityY >= PERSISTENT_DRAWER_CLOSE_VELOCITY_PX_PER_SEC)
      if (shouldClose) {
        setDragPosition(drag.height, drag.height, true)
        requestClose()
      } else {
        setDragPosition(0, drag.height, true)
      }
      event.preventDefault()
    },
    [requestClose, setDragPosition],
  )

  const portalTarget =
    React.useContext(MenuContainer) ??
    (typeof document === 'undefined' ? null : document.body)
  if (portalTarget === null) {
    return null
  }

  return createPortal(
    <>
      <div
        ref={backdropRef}
        {...portalScopeProps}
        aria-hidden="true"
        data-persistent-drawer-backdrop=""
        data-state={open ? 'open' : 'closed'}
        className="fixed inset-0 z-50 bg-black/40"
        style={{
          opacity: open ? 1 : 0,
          pointerEvents: open ? 'auto' : 'none',
          transition: backdropTransition,
        }}
        onPointerDown={(event) => {
          backdropPointerDownRef.current = event.nativeEvent
        }}
        onClick={handleBackdropClick}
        onTouchMove={(event) => event.preventDefault()}
      />
      <div
        ref={panelRef}
        {...portalScopeProps}
        aria-hidden={!open}
        aria-labelledby={labelledBy ?? (srLabel === undefined ? undefined : labelId)}
        aria-describedby={describedBy}
        aria-modal={open || undefined}
        data-bb-portaled-overlay=""
        data-persistent-drawer-content=""
        data-state={open ? 'open' : 'closed'}
        inert={!open}
        role="dialog"
        tabIndex={-1}
        className={cn(
          'fixed inset-x-0 bottom-0 z-50 mt-24 flex max-h-[calc(92dvh-var(--bb-drawer-keyboard-inset,0px))] flex-col rounded-t-xl border bg-background pb-[var(--bb-safe-area-bottom,env(safe-area-inset-bottom))] outline-none',
          contentClassName,
        )}
        style={{
          transform: open ? 'translate3d(0, 0, 0)' : 'translate3d(0, 100%, 0)',
          transition,
          willChange: open ? 'transform' : undefined,
        }}
        onTransitionEnd={(event) => {
          if (event.currentTarget === event.target && event.propertyName === 'transform') {
            reportSettled(open)
          }
        }}
      >
        <div
          data-persistent-drawer-handle=""
          className="mx-auto flex h-8 w-16 shrink-0 touch-none cursor-grab items-center justify-center active:cursor-grabbing"
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={(event) => finishDrag(event, false)}
          onPointerCancel={(event) => finishDrag(event, true)}
        >
          <div className="h-1 w-10 rounded-full bg-muted-foreground/20" />
        </div>
        {srLabel === undefined ? null : (
          <h2 id={labelId} className="sr-only">
            {srLabel}
          </h2>
        )}
        {children}
      </div>
    </>,
    portalTarget,
  )
}

// dropdown-menu.tsx
const MENU_ITEM_NEUTRAL_STATE_CLASS =
  'focus:bg-state-hover focus:text-foreground data-[last-hovered]:bg-state-hover data-[last-hovered]:text-foreground'
const MENU_ITEM_DESTRUCTIVE_STATE_CLASS =
  'text-destructive focus:bg-destructive/15 focus:text-destructive data-[last-hovered]:bg-destructive/15'
const MENU_ITEM_DESTRUCTIVE_TOUCH_CLASS =
  'text-destructive focus:bg-destructive/15 focus:text-destructive active:bg-destructive/20 active:text-destructive'

const RESPONSIVE_MENU_CONTEXT_KEY = Symbol.for('bb.responsive-menu-context.v1')

function isReactContext(
  value: unknown,
): value is React.Context<ResponsiveOverlayContextValue> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'Provider' in value &&
    'Consumer' in value
  )
}

function sharedResponsiveMenuContext(): React.Context<ResponsiveOverlayContextValue> {
  const existing: unknown = Reflect.get(globalThis, RESPONSIVE_MENU_CONTEXT_KEY)
  if (isReactContext(existing)) return existing
  const context = React.createContext<ResponsiveOverlayContextValue>({
    isCompactViewport: false,
    open: false,
    onOpenChange: () => {},
  })
  Reflect.set(globalThis, RESPONSIVE_MENU_CONTEXT_KEY, context)
  return context
}

const ResponsiveMenuContext = sharedResponsiveMenuContext()

function useResponsiveMenu() {
  return React.useContext(ResponsiveMenuContext)
}

function DropdownMenu({
  children,
  open: controlledOpen,
  onOpenChange: controlledOnChange,
  defaultOpen,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  const ctx = useResponsiveRoot(controlledOpen, controlledOnChange, defaultOpen)

  if (ctx.isCompactViewport) {
    return (
      <ResponsiveMenuContext.Provider value={ctx}>
        {children}
      </ResponsiveMenuContext.Provider>
    )
  }

  return (
    <DropdownMenuPrimitive.Root open={ctx.open} onOpenChange={ctx.onOpenChange} {...props}>
      <ResponsiveMenuContext.Provider value={ctx}>
        {children}
      </ResponsiveMenuContext.Provider>
    </DropdownMenuPrimitive.Root>
  )
}

const DropdownMenuTrigger = React.forwardRef<
  HTMLButtonElement,
  Omit<React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Trigger>, 'asChild'>
>(({ children, className, ...props }, ref) => {
  const { isCompactViewport, open, onOpenChange } = useResponsiveMenu()
  const anchorRef = useCloseWhenAnchorDetaches(
    ref,
    open && !isCompactViewport,
    onOpenChange,
  )

  if (isCompactViewport) {
    return (
      <MobileTrigger
        ref={ref}

        open={open}
        onOpenChange={onOpenChange}
        haspopup="menu"
        className={className}
        {...props}
      >
        {children}
      </MobileTrigger>
    )
  }

  return (
    <DropdownMenuPrimitive.Trigger
      ref={anchorRef}

      className={getOverlayTriggerClassName(className)}
      onMouseDown={(event) => {
        if (!open) {
          blurActiveKeyboardInputBeforeOverlayOpen()
        }
        preventOverlayTriggerSelection(event)
      }}
      {...props}
    >
      {children}
    </DropdownMenuPrimitive.Trigger>
  )
})
DropdownMenuTrigger.displayName = 'DropdownMenuTrigger'

// Portals inside a native modal must stay in its top layer.
export const MenuContainer = React.createContext<HTMLElement | null>(null)
const DropdownMenuContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content> & {
    mobileTitle?: string
  }
>(
  (
    { className, sideOffset = 4, children, mobileTitle, onCloseAutoFocus, ...props },
    ref,
  ) => {
    const { isCompactViewport, open, onOpenChange } = useResponsiveMenu()
    const scopeProps = usePortalScopeProps()
    const container = React.useContext(MenuContainer)

    if (isCompactViewport) {
      const { style, ...domProps } = stripRadixContentProps(props)
      return (
        <ResponsiveDrawerShell
          open={open}
          onOpenChange={onOpenChange}
          srLabel={mobileTitle ?? 'Menu'}
          onEscapeKeyDown={props.onEscapeKeyDown}
          onPointerDownOutside={props.onPointerDownOutside}
          onInteractOutside={props.onInteractOutside}
        >
          <div
            ref={ref}
            className={cn('flex flex-col gap-0.5 overflow-y-auto p-2', className)}
            {...domProps}
            style={{ ...style, ...COMPACT_SHEET_CONTENT_STYLE }}
          >
            {children}
          </div>
        </ResponsiveDrawerShell>
      )
    }

    return (
      <DropdownMenuPrimitive.Portal container={container}>
        <DropdownMenuPrimitive.Content
          ref={ref}
          {...scopeProps}
          sideOffset={sideOffset}
          onCloseAutoFocus={(event) => {
            const focusTaken =
              document.activeElement !== null && document.activeElement !== document.body
            if (!isLastInputKeyboard() || focusTaken) {
              event.preventDefault()
            }
            onCloseAutoFocus?.(event)
          }}
          className={cn(
            'z-50 min-w-28 overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
            className,
          )}
          {...props}
        >
          <MenuHoverProvider>{children}</MenuHoverProvider>
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    )
  },
)
DropdownMenuContent.displayName = 'DropdownMenuContent'

function createSelectEvent(): Event {
  return new Event('select', { cancelable: true })
}

type DropdownMenuItemProps = Omit<
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item>,
  'onBlur' | 'onFocus' | 'asChild'
> & {
  inset?: boolean
  variant?: 'default' | 'destructive'
  onBlur?: React.FocusEventHandler<HTMLElement>
  onFocus?: React.FocusEventHandler<HTMLElement>
}

const DropdownMenuItem = React.forwardRef<
  React.ComponentRef<typeof DropdownMenuPrimitive.Item>,
  DropdownMenuItemProps
>(
  (
    {
      className,

      inset,
      variant = 'default',
      onSelect,
      disabled,
      role = 'menuitem',
      'aria-checked': ariaChecked,
      textValue: _textValue,
      children,
      onPointerEnter: callerPointerEnter,
      onKeyDown: callerKeyDown,
      onFocus: callerFocus,
      onBlur: callerBlur,
      onPointerMove: callerPointerMove,
      onPointerLeave: callerPointerLeave,
      ...domProps
    },
    ref,
  ) => {
    const { isCompactViewport, open, onOpenChange } = useResponsiveMenu()
    const { hoverProps } = useMenuItemHover({
      onPointerEnter: callerPointerEnter,
      onKeyDown: callerKeyDown,
    })
    const keepFocusWhileClosing =
      (handler: React.PointerEventHandler<HTMLDivElement> | undefined) =>
      (event: React.PointerEvent<HTMLDivElement>) => {
        handler?.(event)
        if (!open) event.preventDefault()
      }

    if (isCompactViewport) {
      return (
        <button
          ref={ref as React.RefCallback<HTMLButtonElement> | null}
          type="button"
          role={role}
          disabled={disabled}
          aria-disabled={disabled || undefined}
          aria-checked={ariaChecked}
          className={cn(
            'relative flex w-full cursor-default select-none items-center gap-2 rounded-sm px-2 py-[0.3125rem] max-md:pointer-coarse:py-2 text-left text-xs outline-none transition-colors focus:bg-state-hover focus:text-foreground active:bg-state-active active:text-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&>[data-icon-root]]:size-4 [&>[data-icon-root]]:shrink-0',
            inset && 'pl-8',
            variant === 'destructive' && MENU_ITEM_DESTRUCTIVE_TOUCH_CLASS,
            className,
          )}
          data-disabled={disabled ? '' : undefined}
          onFocus={callerFocus}
          onBlur={callerBlur}
          onClick={(clickEvent) => {
            if (disabled) {
              clickEvent.preventDefault()
              return
            }
            const event = createSelectEvent()
            onSelect?.(event)
            if (!event.defaultPrevented) {
              onOpenChange(false)
            }
          }}
        >
          {children}
        </button>
      )
    }

    return (
      <DropdownMenuPrimitive.Item
        ref={ref}

        className={cn(
          'relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-[0.3125rem] text-xs outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&>[data-icon-root]]:size-4 [&>[data-icon-root]]:shrink-0',
          LIST_HOVER_TRANSITION,
          variant === 'destructive'
            ? MENU_ITEM_DESTRUCTIVE_STATE_CLASS
            : MENU_ITEM_NEUTRAL_STATE_CLASS,
          inset && 'pl-8',
          className,
        )}
        disabled={disabled}
        role={role}
        aria-checked={ariaChecked}
        onSelect={onSelect}
        textValue={_textValue}
        onFocus={callerFocus}
        onBlur={callerBlur}
        onPointerMove={keepFocusWhileClosing(callerPointerMove)}
        onPointerLeave={keepFocusWhileClosing(callerPointerLeave)}
        {...domProps}
        {...hoverProps}
      >
        {children}
      </DropdownMenuPrimitive.Item>
    )
  },
)
DropdownMenuItem.displayName = 'DropdownMenuItem'

export { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem }
