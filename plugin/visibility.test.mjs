import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import test from 'node:test'
import assert from 'node:assert/strict'

test('native header separates future sharing, current readers and authorized copies', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://bb.test' })
  globalThis.window = dom.window
  globalThis.document = window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  const projectId = 'garden'
  const thread = { projectId, id: 'child', sectionId: null, parentThreadId: 'root' }
  const parent = { projectId, id: 'root', sectionId: 'scope', parentThreadId: null }
  const group = { projectId, sectionId: 'scope', name: 'Garden team', enabled: true }
  const repo = 'did:web:writer.invalid'
  const guest = 'did:web:guest.invalid'
  const space = 'at:space/' + repo + '/at.droidspace.project/orchard'
  const target = { space, repo, collection: 'at.droidspace.project.thread', rkey: 'copy' }
  const state = {
    status: 'connected',
    account: { did: repo, writer: true, space, readers: [repo, guest] },
    handles: { [repo]: '@writer.example.org', [guest]: guest },
    groups: [group],
    snapshot: {
      space,
      records: [
        { ...target, value: { title: 'Synthetic', createdAt: '2026-01-01T00:00:00Z' } },
      ],
    },
    bindings: [],
  }
  const syncs = []
  const slots = {},
    jumps = []
  let connected = true,
    changed
  globalThis.__bbPluginRuntime = {
    reactDom: await import('react-dom'),
    radixDropdownMenu: await import('@radix-ui/react-dropdown-menu'),
    react: React,
    jsxRuntime,
    pluginSdkApp: {
      experimental_Icon: ({ name }) => React.createElement('i', { 'data-icon': name }),
      definePluginApp: (f) => f,
      useRealtimeConnectionState: () => (connected ? 'connected' : 'offline'),
      useRealtime: (_, fn) => {
        changed = fn
      },
      useBbNavigate: () => ({ toPluginPanel: (...args) => jumps.push(args) }),
      useBbContext: () => ({ projectId: 'other' }),
      experimental_useSidebarThreads: () => ({
        threads: [thread, parent],
        projects: [
          { id: 'other', name: 'Other' },
          { id: projectId, name: 'Garden' },
        ],
      }),
      useRpc: () => ({
        call: async (method, input) => {
          if (method === 'syncMirror') {
            syncs.push(input)
            return 'ready'
          }
          if (method === 'sharing') return { groups: state.groups, lookups: [] }
          assert.equal(method, 'state')
          return state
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
  const metadata = slots.experimental_threadRowMetadata
  function Row({ thread }) {
    const data = metadata.useData({ threads: [thread, parent] })
    return React.createElement(
      'aside',
      null,
      React.createElement(metadata.component, { thread, data }),
    )
  }
  const row = () => document.querySelector('aside [role="img"]')
  const render = (threadId = thread.id) =>
    act(async () =>
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(slots.experimental_threadHeaderRow.component, {
            projectId,
            threadId,
          }),
          React.createElement(Row, { thread: threadId === parent.id ? parent : thread }),
        ),
      ),
    )
  const refresh = () => act(async () => changed())
  const summary = () => document.querySelector('summary')
  const details = () => document.querySelector('section').textContent
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const poll = () => act(async () => t.mock.timers.tick(30000))
  await render(parent.id)
  assert.equal(document.querySelector('details').open, false)
  assert.match(
    summary().textContent,
    /^Your next message and the answer go to did:web:guest\.invalid\./,
  )
  assert.equal(row().textContent, 'Sharing · orchard')
  assert.match(row().title, /^Sharing on · orchard · 2 readers · @writer/)
  assert.equal(row().getAttribute('aria-label'), row().title)
  assert(!row().querySelector('button,a,[tabindex]'))
  await render()
  assert.match(
    summary().textContent,
    /go to did:web:guest\.invalid\. .*This thread shares through a parent thread\./,
  )
  assert.equal(row().textContent, 'Sharing · orchard')
  assert.match(row().title, /^Sharing on · orchard · Inherited/)
  assert.equal(row().querySelector('i').dataset.icon, 'Sent')
  summary().focus()
  assert(document.activeElement === summary())
  await act(async () => summary().click())
  assert.ok(document.querySelector('details').open)
  assert.match(details(), /Droidspace · Sharing · orchard.*Shared section · Garden team/)
  assert.match(details(), /@writer.example.org, did:web:guest\.invalid/)
  assert.match(details(), /Stop sharing…/)
  assert.match(details(), /No copy of this thread found in orchard\./)
  thread.sectionId = 'other'
  await render()
  assert.equal(summary().textContent, 'Your next message stays here.')
  assert.equal(row().textContent, 'Off · Droidspace')
  assert.doesNotMatch(row().title, /orchard|writer/)
  thread.sectionId = null
  state.bindings.push({ id: thread.id, projectId: 'other', target })
  await refresh()
  assert.doesNotMatch(summary().textContent, /Published/)
  state.bindings.push({ id: thread.id, projectId, target })
  await refresh()
  assert.match(summary().textContent, /through a parent thread\. Published/)
  const [copy, inspect] = document.querySelectorAll('button')
  await act(async () => copy.click())
  await act(async () => inspect.click())
  assert.deepEqual(jumps, [
    ['droidspace', { subPath: encodeURIComponent(JSON.stringify(target)) }],
    ['droidspace', { subPath: 'project-garden' }],
  ])
  await act(async () =>
    root.render(React.createElement(slots.navPanel.component, jumps[1][1])),
  )
  const selector = document.querySelector('button[aria-label^="Local project"]')
  assert.equal(selector.getAttribute('aria-haspopup'), 'menu')
  assert.equal(selector.textContent, 'Garden')
  assert.ok(selector.closest('[aria-label="Project sharing"]'))
  await render()
  group.projectId = 'elsewhere'
  await refresh()
  assert.match(
    summary().textContent,
    /^Your next message stays here\. This section only shares threads from another project\./,
  )
  assert.match(row().textContent, /Wrong project · Published/)
  assert.match(details(), /Open section settings/)
  group.anyProject = true
  await refresh()
  assert.match(summary().textContent, /through a parent thread/)
  group.projectId = projectId
  group.anyProject = false
  await refresh()
  thread.sectionId = 'other'
  await render()
  assert.match(
    summary().textContent,
    /^Your next message stays here\. Published in orchard/,
  )
  assert.equal(row().textContent, 'Off · Published · orchard')
  thread.sectionId = null
  parent.projectId = 'other'
  await render()
  assert.doesNotMatch(summary().textContent, /through a parent thread/)
  parent.projectId = projectId
  for (thread.parentThreadId of ['missing', thread.id]) {
    await render()
    assert.match(summary().textContent, /next message may be shared.*Published/)
    assert.doesNotMatch(document.body.textContent, /stays here/)
  }
  thread.parentThreadId = parent.id
  group.enabled = false
  await refresh()
  assert.match(summary().textContent, /next message may be shared.*Published in orchard/)
  assert.match(row().textContent, /Can’t tell · Published/)
  assert.equal(row().querySelector('i').dataset.icon, 'AlertTriangle')
  thread.providerId = 'droidspace-mirror'
  const remote = { ...target, repo: guest }
  state.mirrors = [{ projectId, id: thread.id, target: remote, archived: false }]
  const collection = 'at.droidspace.project.message'
  const exchange = { thread: remote, kind: 'exchange', createdAt: '2026-01-02T00:00:00Z' }
  const prompt = { space, repo: guest, collection, rkey: 'question' }
  const answer = {
    repo: guest,
    rkey: 'answer',
    collection,
    value: { ...exchange, speaker: 'assistant', text: 'Private reply' },
  }
  state.snapshot.records.push(
    { ...remote, value: { title: 'Remote example' } },
    { ...prompt, value: { ...exchange, speaker: 'user', text: 'Private prompt' } },
    answer,
  )
  await refresh()
  assert.doesNotMatch(document.body.textContent, /Private reply|Remote example/)
  assert.match(document.body.textContent, /Read only.*Import exchanges into bb/)
  assert.equal(row().textContent, 'Read only · orchard')
  assert.equal(summary(), null)
  const tags = () =>
    [...document.querySelectorAll('span')].filter(
      (node) => node.textContent === 'Can no longer share here',
    )
  assert.equal(tags().length, 0)
  state.snapshot.cannotShare = [guest]
  await refresh()
  assert.equal(tags().length, 1)
  assert.match(
    document.body.textContent,
    /did:web:guest\.invalid Can no longer share here · orchard · Read only/,
  )
  // Its look. jsdom keeps the sheets of a panel that is gone, so getComputedStyle can't tell.
  assert.ok(
    [...document.querySelectorAll('style')].some((node) =>
      node.textContent.includes('.ds-badge{'),
    ),
  )
  state.snapshot.cannotShare = [repo]
  await refresh()
  assert.equal(tags().length, 0, 'only whose conversation it is')
  delete state.snapshot.cannotShare
  assert.equal(syncs.length, 0)
  state.target = { space, did: repo, connectionId: 'test' }
  state.mirrors[0].native = true
  await refresh()
  assert.deepEqual(syncs, [
    { binding: state.target, id: thread.id, projectId, upgrade: false },
  ])
  await render()
  assert.equal(syncs.length, 1)
  // Remote writes arrive through polling without a local changed event.
  const { timelinePairs } = await import('./mirrors.ts')
  const pairs = () => timelinePairs(remote, state.snapshot.records, 'Guest')
  assert.equal(pairs().length, 0)
  answer.value.replyTo = prompt
  await poll()
  assert.equal(pairs().length, 1)
  assert.equal(syncs.length, 2, 'same keys now form a complete exchange')
  await poll()
  assert.equal(syncs.length, 2, 'unchanged poll')
  answer.value.text = 'Updated reply'
  await poll()
  assert.equal(syncs.length, 2, 'edits do not replay delivered exchanges')
  const next = { ...answer, rkey: 'next', value: { ...answer.value, kind: 'comment' } }
  state.snapshot.records.push(next)
  await poll()
  assert.equal(syncs.length, 3)
  next.value.kind = 'exchange'
  await poll()
  assert.equal(pairs().length, 2)
  assert.equal(syncs.length, 4, 'existing reply became an exchange')
  state.snapshot.records.push({ ...answer, rkey: 'last' })
  await refresh()
  assert.equal(syncs.length, 5)
  connected = false
  await render()
  assert.doesNotMatch(document.body.textContent, /Updated reply|Remote example/)
  assert.match(document.body.textContent, /Check Droidspace access/)
  assert.equal(row().textContent, 'Read only · Check access')
  await poll()
  assert.equal(syncs.length, 5)
  delete thread.providerId
  await render()
  assert.match(summary().textContent, /next message may be shared.*lost its connection/)
  assert.equal(row().textContent, 'Can’t tell · Droidspace')
  assert.doesNotMatch(document.body.innerHTML, /orchard|@writer|Published|Garden team/)
  connected = true
  state.status = 'unavailable'
  state.account = null
  await render()
  // Which Spaces are connected is something that bb knows by itself.
  const asks =
    'bb can’t look into <bdi>orchard</bdi> right now, so there can be a copy of this thread.'
  assert.ok(document.body.innerHTML.includes(asks))
  assert.doesNotMatch(
    document.body.innerHTML.replace(asks, ''),
    /orchard|@writer|Published|Local/,
  )
})
