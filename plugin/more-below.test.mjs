// The line that says that a box with text goes on. It needs sizes, which jsdom doesn't
// have, so this test sets them, and says when they change, as a browser does.
import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'

const space = 'at:space/did:web:test.invalid/at.droidspace.project/demo'
const me = 'did:web:writer.invalid'
const state = {
  account: { did: me, space, readers: [me], writer: true },
  handles: { [me]: '@writer.test' },
  groups: [],
  lookups: [],
  mirrors: [],
  saved: [],
  canManage: true,
  status: 'connected',
  snapshot: { space, records: [] },
  target: { space, did: me, connectionId: 'one' },
  bindings: [],
}
const dom = new JSDOM('<div id="root"></div>', { url: 'https://bb.test' })
globalThis.window = dom.window
globalThis.document = window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { HTMLElement, HTMLDialogElement } = window
HTMLElement.prototype.scrollIntoView = () => {}
HTMLDialogElement.prototype.showModal = function () {
  this.open = true
  // As a browser does: the first thing that can have the focus, also a box that scrolls.
  this.querySelector('[tabindex], button').focus()
}
HTMLDialogElement.prototype.close = function () {
  this.open = false
}
// How much a box shows and holds. The page behind a dialog has no such box here.
let shows = 0
let holds = 0
const isBox = (node) => node.className === 'ds-dialog-body'
Object.defineProperties(HTMLElement.prototype, {
  clientHeight: { get: () => shows, configurable: true },
  scrollHeight: {
    get() {
      return isBox(this) ? holds : shows
    },
    configurable: true,
  },
})
const watching = new Set()
globalThis.ResizeObserver = class {
  nodes = new Set()
  constructor(tell) {
    this.tell = tell
    watching.add(this)
  }
  observe(node) {
    this.nodes.add(node)
  }
  unobserve(node) {
    this.nodes.delete(node)
  }
  disconnect() {
    watching.delete(this)
  }
}
const resized = (node) =>
  act(async () => {
    for (const each of watching) if (each.nodes.has(node)) each.tell([], each)
  })
const { createRoot } = await import('react-dom/client')
globalThis.__bbPluginRuntime = {
  reactDom: await import('react-dom'),
  radixDropdownMenu: await import('@radix-ui/react-dropdown-menu'),
  react: React,
  jsxRuntime,
  pluginSdkApp: {
    definePluginApp: (f) => f,
    useRealtimeConnectionState: () => 'connected',
    useRealtime() {},
    useBbContext: () => ({ projectId: 'garden' }),
    experimental_Icon: () => null,
    experimental_useSidebarThreads: () => ({
      threads: [],
      projects: [{ id: 'garden', name: 'Garden' }],
    }),
    useRpc: () => ({
      call: async (method) =>
        ({ state, sharing: { groups: [], lookups: [] } })[method] ?? {},
    }),
    useBbNavigate: () => ({ toPluginPanel() {}, toThread() {} }),
  },
}
const slots = {}
;(await import('./dist/app.js')).default({
  slots: new Proxy({}, { get: (_, k) => (slot) => (slots[k] = slot) }),
})
const click = (text) =>
  act(async () => {
    const all = [...document.querySelectorAll('button')]
    all.find((b) => b.textContent.startsWith(text)).click()
  })
const dialog = () => document.querySelector('dialog')
const box = () => dialog().querySelector('.ds-dialog-body')
const line = () => dialog().querySelector('.ds-more')
const says = () => line().dataset.more === 'true'
async function open(t, sizes) {
  ;[shows, holds] = sizes
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => {
    await act(async () => root.unmount())
    assert.equal(watching.size, 0, 'nothing is watched any more')
  })
  await act(async () =>
    root.render(React.createElement(slots.navPanel.component, { subPath: '' })),
  )
  await click('Settings')
  await click('Manage connection')
}
const scroll = (top) =>
  act(async () => {
    box().scrollTop = top
    box().dispatchEvent(new window.Event('scroll'))
  })

test('a dialog says that more follows, until its last button is there', async (t) => {
  await open(t, [500, 700])
  assert(says())
  await scroll(150)
  assert(says())
  // The last 4 pixels are room for the outline of a button that has the focus.
  await scroll(196)
  assert(!says())
  await scroll(100)
  assert(says())
  // Behind the line there is no text, and in the text no line.
  assert.equal(line().parentElement, dialog())
  assert(!box().contains(line()))
  const buttons = [...dialog().querySelectorAll('button')]
  assert(buttons.length > 1)
  assert(
    buttons.every((b) => box().contains(b)),
    'a button is pinned',
  )
})

test('the line follows text that grows and a window that changes', async (t) => {
  await open(t, [500, 500])
  assert(!says())
  const text = dialog().querySelector('.ds-stack')
  // A dialog at its full height keeps its size, so only the text tells.
  holds = 620
  await resized(text)
  assert(says())
  holds = 500
  await resized(text)
  assert(!says())
  shows = 300
  await resized(box())
  assert(says())
})

test('nobody hears the line or stops at it', async (t) => {
  await open(t, [500, 700])
  assert.equal(line().textContent, 'More below')
  assert.equal(line().getAttribute('aria-hidden'), 'true')
  assert(!line().closest('[aria-live], [role=status], [role=alert], button, a'))
  assert(!line().hasAttribute('tabindex'))
  const node = line()
  await scroll(200)
  // The same line stays and keeps its room, so nothing moves when it goes.
  assert(line() === node)
  assert.equal(node.textContent, 'More below')
})

test('the keys scroll the text, and the focus starts at Close', async (t) => {
  await open(t, [500, 700])
  assert.equal(document.activeElement.getAttribute('aria-label'), 'Close')
  // After a click into the text the browser looks from there for what can have the focus.
  // That has to be the box, because the dialog around it doesn't scroll. No stop for Tab.
  assert(dialog().querySelector('p').closest('[tabindex]') === box())
  assert.equal(box().getAttribute('tabindex'), '-1')
})

test('the wheel scrolls the text also over the line', async (t) => {
  await open(t, [500, 700])
  const wheel = (node, more) =>
    act(async () => {
      const event = { deltaY: 40, bubbles: true, ...more }
      node.dispatchEvent(new window.WheelEvent('wheel', event))
    })
  box().scrollTop = 0
  // The line lets the pointer through, so the browser names the dialog.
  await wheel(dialog())
  assert.equal(box().scrollTop, 40)
  // Over the text the browser scrolls itself. A menu opens in the dialog and scrolls alone.
  const menu = dialog().appendChild(document.createElement('div'))
  for (const node of [dialog().querySelector('p'), menu]) await wheel(node)
  menu.remove()
  // Beside the dialog, and two fingers that zoom.
  await wheel(dialog(), { clientX: 5 })
  await wheel(dialog(), { ctrlKey: true })
  assert.equal(box().scrollTop, 40)
})
