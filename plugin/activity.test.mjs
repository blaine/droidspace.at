import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'

test('browser receipts track only visited conversations and isolate account and Space', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://bb.test' })
  globalThis.window = dom.window
  globalThis.document = window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  const space = 'at:space/did:web:test.invalid/at.droidspace.project/demo'
  const me = 'did:web:writer.invalid'
  const guest = 'did:web:guest.invalid'
  const ref = (rkey, type = 'message', repo = me) => ({
    space,
    repo,
    collection: 'at.droidspace.project.' + type,
    rkey,
  })
  const a = ref('first', 'thread')
  const b = ref('second', 'thread', guest)
  const records = []
  function add({ space, ...id }, value) {
    records.push({ ...id, value: { createdAt: '2026-01-02T00:00:00Z', ...value } })
  }
  add(a, { title: 'Planning' })
  add(b, { title: 'Research', createdAt: 'unknown' })
  const message = { thread: a, speaker: 'user', kind: 'exchange', text: 'Secret orchard' }
  add(ref('prior', 'message', guest), message)
  const state = {
    account: { did: me, space, readers: [me, guest], writer: true },
    handles: { [me]: '@writer.test', [guest]: '@guest.test' },
    groups: [],
    status: 'connected',
    snapshot: { space, records },
    bindings: [{ projectId: 'garden', id: 'local', target: a }],
  }
  let path = ''
  const slots = {}
  const events = new Set()
  globalThis.__bbPluginRuntime = {
    reactDom: await import('react-dom'),
    radixDropdownMenu: await import('@radix-ui/react-dropdown-menu'),
    react: React,
    jsxRuntime,
    pluginSdkApp: {
      definePluginApp: (f) => f,
      useRealtimeConnectionState: () => 'connected',
      useRealtime: (_, fn) =>
        React.useEffect(() => {
          events.add(fn)
          return () => events.delete(fn)
        }, [fn]),
      useBbContext: () => ({ projectId: 'garden' }),
      experimental_Icon: () => null,
      experimental_useSidebarThreads: () => ({
        threads: [],
        projects: [{ id: 'garden', name: 'Garden' }],
      }),
      useRpc: () => ({
        call: async (method) => {
          assert.equal(method, 'state')
          return state
        },
      }),
      useBbNavigate: () => ({
        toPluginPanel(panel, options) {
          assert.equal(panel, 'droidspace')
          path = options?.subPath ?? ''
          render()
        },
      }),
    },
  }
  ;(await import('./dist/app.js')).default({
    slots: new Proxy({}, { get: (_, k) => (slot) => (slots[k] = slot) }),
  })
  const root = createRoot(document.querySelector('#root'))
  t.after(() => {
    act(() => root.unmount())
    window.close()
  })
  function render() {
    root.render(React.createElement(slots.navPanel.component, { subPath: path }))
  }
  const button = (text) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent.includes(text))
  const click = async (text) => {
    const el = button(text)
    assert.ok(el, text)
    await act(async () => el.click())
  }
  const rows = () => [...document.querySelectorAll('.ds-row')]
  const storage = window.localStorage
  async function settle() {
    // Let Web Crypto complete outside the render that scheduled it.
    for (let i = 0; i < 100; i++) {
      if (
        path
          ? button('Reset read')
          : !document.body.textContent.includes('Checking browser')
      )
        return
      await act(async () => new Promise((resolve) => setTimeout(resolve, 5)))
    }
    assert.fail('activity controls missing')
  }
  async function refresh() {
    await act(async () => {
      for (const notify of events) notify()
    })
  }
  await act(async () => render())
  await click('History')
  await settle()
  assert.equal(rows().length, 2)
  assert.match(button('Research').textContent, /Date unknown/)
  assert.equal(storage.length, 0)
  assert.equal(button('Unread'), undefined)
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'hidden',
  })
  await act(async () => document.dispatchEvent(new window.Event('visibilitychange')))
  await click('Planning')
  assert.equal(storage.length, 0)
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  })
  await act(async () => document.dispatchEvent(new window.Event('visibilitychange')))
  await settle()
  assert.equal(storage.length, 1)
  await click('Follow')
  await click('Mark unread')
  await click('All threads')
  await settle()
  await click('Unread')
  assert.equal(rows().length, 1)
  assert.match(rows()[0].textContent, /Planning.*Unread.*Following/)
  await click('Planning')
  await settle()
  await click('Results')
  await settle()
  assert.equal(rows().length, 0)
  await click('Not viewed')
  assert.equal(rows().length, 1)
  assert.match(rows()[0].textContent, /Research/)
  await click('Following')
  assert.equal(rows().length, 1)
  assert.match(rows()[0].textContent, /Planning.*Read/)
  const stored = JSON.stringify(storage)
  assert.doesNotMatch(
    stored,
    /did:|garden|writer|guest|orchard|Planning|prior|first|demo|2026-/i,
  )
  assert.match(storage.key(0), /^droidspace\.activity\.v1\.[a-f0-9]{64}$/)

  add(ref('mine'), message)
  await refresh()
  await settle()
  await click('Unread')
  assert.equal(rows().length, 0)
  add(ref('late', 'message', guest), {
    ...message,
    text: 'Delayed reply',
    createdAt: '2025-01-01T00:00:00Z',
  })
  await refresh()
  await settle()
  await click('Unread')
  assert.equal(rows().length, 1)
  assert.match(rows()[0].textContent, /Planning.*Following.*Delayed reply/)
  assert.equal(JSON.stringify(storage), stored)

  state.account.did = guest
  await refresh()
  await settle()
  await click('Following')
  assert.equal(rows().length, 0)
  state.account.did = me
  state.snapshot.space = state.account.space = space + '2'
  await refresh()
  await settle()
  await click('Following')
  assert.equal(rows().length, 0)
  assert.equal(JSON.stringify(storage), stored)
  state.snapshot.space = state.account.space = space
  await refresh()
  await settle()
  await click('Planning')
  await settle()
  await click('Reset read')
  assert.equal(storage.length, 0)
  await click('All threads')
  await settle()
  assert.match(button('Planning').textContent, /Not viewed/)
})
