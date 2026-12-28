import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import test from 'node:test'
import assert from 'node:assert/strict'

test('Incoming follows collaborators across thread ownership and jumps to their activity', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://bb.test' })
  globalThis.window = dom.window
  globalThis.document = window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  const space = 'at:space/did:web:example.invalid/at.droidspace.project/orchard'
  const did = 'did:web:writer.invalid'
  const guest = 'did:web:guest.invalid'
  const projectId = 'garden'
  const records = []
  function publish(repo, rkey, value) {
    const collection = 'at.droidspace.project.' + ('title' in value ? 'thread' : 'message')
    const ref = { space, repo, collection, rkey }
    const createdAt = new Date(Date.UTC(2026, 0, records.length + 1)).toISOString()
    records.push({ repo, collection, rkey, value: { ...value, createdAt } })
    return ref
  }
  const mine = publish(did, 'mine', { title: 'Orchard layout' })
  const theirs = publish(guest, 'theirs', { title: 'Seed inventory' })
  publish(did, 'solo', { title: 'My notes' })
  const message = { speaker: 'user', kind: 'exchange' }
  const prompt = publish(did, 'ask', { ...message, thread: mine, text: 'Where?' })
  const earlier = publish(guest, 'earlier', {
    ...message,
    thread: mine,
    text: 'Near the gate',
  })
  const reply = publish(guest, 'reply', {
    ...message,
    thread: mine,
    replyTo: prompt,
    text: 'Along the fence',
  })
  publish(did, 'answer', { ...message, thread: mine, text: 'Sounds good' })
  publish(did, 'last', { ...message, thread: theirs, text: 'My latest reply' })
  const state = {
    handles: { [did]: '@writer.example.org', [guest]: '@guest.example.org' },
    account: { did, space, readers: [did, guest], writer: true },
    snapshot: { space, records },
    groups: [],
    bindings: [{ projectId, id: 'local', target: mine }],
    status: 'connected',
  }
  const slots = {}
  state.target = { space, did, connectionId: 'connection' }
  const visits = []
  const requests = []
  window.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  window.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  globalThis.__bbPluginRuntime = {
    reactDom: await import('react-dom'),
    radixDropdownMenu: await import('@radix-ui/react-dropdown-menu'),
    react: React,
    jsxRuntime,
    pluginSdkApp: {
      definePluginApp: (f) => f,
      useRealtimeConnectionState: () => 'connected',
      useRealtime: () => {},
      useBbContext: () => ({ projectId }),
      useBbNavigate: () => ({
        toPluginPanel: (_, { subPath }) =>
          visits.push(JSON.parse(decodeURIComponent(subPath))),
        toThread: (id) => visits.push(id),
      }),
      experimental_Icon: () => null,
      experimental_useSidebarThreads: () => ({
        threads: [{ id: 'local', projectId }],
        projects: [{ id: projectId, name: 'Garden' }],
      }),
      useRpc: () => ({
        call: async (method, input) => {
          if (method === 'state') return state
          if (method === 'sharing') return { groups: state.groups, lookups: [] }
          requests.push({ method, input })
          return { id: 'watched', archived: false, created: true }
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
  await act(async () =>
    root.render(React.createElement(slots.navPanel.component, { subPath: '' })),
  )
  const rows = () => [...document.querySelectorAll('button.ds-row')]
  const click = async (el) => act(async () => el.click())
  const button = (text) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent.includes(text))
  const search = async (value) => {
    const input = document.querySelector('input[type=search]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(
        input,
        value,
      )
      input.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }
  assert.equal(document.querySelector('nav [aria-current]').textContent, 'Incoming')
  assert.equal(rows().length, 2)
  const watch = () => document.querySelectorAll('button.ds-watch')
  assert.equal(watch().length, 2)
  await click(watch()[0])
  assert.match(document.querySelector('dialog').textContent, /separate read-only thread/)
  await click(document.querySelector('dialog [aria-label="Close"]'))
  await click(watch()[1])
  assert.equal(requests.length, 0)
  assert.match(document.querySelector('dialog').textContent, /notification settings/)
  await click(button('Watch in sidebar'))
  assert.deepEqual(requests, [
    {
      method: 'mirror',
      input: {
        binding: state.target,
        projectId,
        repo: guest,
        rkey: 'theirs',
        title: 'Seed inventory',
        consent: true,
        watch: true,
      },
    },
  ])
  assert.equal(visits.pop(), 'watched')
  assert.equal(document.querySelector('dialog'), null)
  await click(button('History'))
  assert.match(rows()[0].textContent, /My latest reply/)
  await search('orchard layout')
  assert.equal(rows().length, 1)
  await search('')
  await click(button('Incoming'))
  assert.equal(rows().length, 2)
  assert.match(rows()[0].textContent, /Orchard layout/)
  assert.match(rows()[0].textContent, /@guest.example.org/)
  assert.match(rows()[0].textContent, /Along the fence/)
  assert.match(rows()[1].textContent, /Seed inventory/)
  assert.doesNotMatch(
    document.body.textContent,
    /Sounds good|My latest reply|My notes|did:web:|unread/i,
  )
  await click(rows()[0])
  await click(button('Open local bb thread'))
  assert.deepEqual(visits, [reply, 'local'])
  await search('latest reply')
  assert.equal(rows().length, 0)
  await search('orchard @guest fence')
  assert.equal(rows().length, 1)
  await click(rows()[0])
  assert.deepEqual(visits.at(-1), reply)
  await search('gate')
  assert.equal(rows().length, 1)
  assert.match(rows()[0].textContent, /Near the gate/)
  await click(rows()[0])
  assert.deepEqual(visits.at(-1), earlier)
  await search('missing')
  await click(button('Clear search'))
  assert.equal(rows().length, 2)
  await click(button('History'))
  assert.equal(rows().length, 3)
  await click(button('Evidence'))
  await search('Why along the fence?')
  await click(button('Find evidence'))
  assert.match(rows()[0].textContent, /Along the fence/)
  await click(rows()[0])
  assert.deepEqual(visits.at(-1), reply)
})
