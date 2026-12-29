import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import test from 'node:test'
import assert from 'node:assert/strict'

test('native panel checks destination and consent, indicates inheritance and clears on access loss', async (t) => {
  const pairing = []
  let direct
  let subPath = ''
  let challenge
  const repairs = []
  let registered
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://team.getbb.app' })
  globalThis.window = dom.window
  globalThis.document = window.document
  // jsdom exposes the element but does not implement the native dialog lifecycle.
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  const space = 'at:space/did:web:example.invalid/at.droidspace.project/orchard'
  const did = 'did:web:writer.invalid'
  const account = { did, space, readers: [did], writer: true }
  const remote = 'did:web:guest.invalid'
  const snapshot = {
    space,
    records: [
      {
        repo: did,
        collection: 'at.droidspace.project.thread',
        rkey: 'work',
        value: {
          title: 'Synthetic investigation',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      },
    ],
  }
  const target = {
    space,
    repo: remote,
    collection: 'at.droidspace.project.thread',
    rkey: 'other',
  }
  snapshot.records.push(
    {
      ...target,
      value: { title: 'Retry interrupted uploads', createdAt: '2026-03-04T12:00:00Z' },
    },
    {
      repo: remote,
      collection: 'at.droidspace.project.message',
      rkey: 'msg',
      value: {
        thread: target,
        kind: 'decision',
        speaker: 'assistant',
        text: 'Retry each part independently.',
        createdAt: '2026-03-05T13:00:00Z',
      },
    },
  )
  const projectId = 'garden'
  const row = {
    id: 'child',
    projectId,
    parentThreadId: 't',
    sectionId: null,
    displayTitle: 'Inspect queue',
  }
  const opened = []
  const threads = [row, { id: 't', projectId, parentThreadId: null, sectionId: 'scope' }]
  let state = {
    handles: { [did]: '@writer.example.org', [remote]: '@guest.example.org' },
    account,
    snapshot,
    groups: [],
    bindings: [],
    status: 'connected',
  }
  const slots = {},
    events = new Set(),
    channels = new Map(),
    requests = []
  let connected = true
  let reads = 0,
    slow
  globalThis.__bbPluginRuntime = {
    reactDom: await import('react-dom'),
    radixDropdownMenu: await import('@radix-ui/react-dropdown-menu'),
    react: React,
    jsxRuntime,
    pluginSdkApp: {
      definePluginApp: (f) => f,
      useRealtimeConnectionState: () => (connected ? 'connected' : 'offline'),
      useRealtime: (name, fn) =>
        React.useEffect(() => {
          const listeners = channels.get(name) ?? new Set()
          channels.set(name, listeners.add(fn))
          if (name === 'changed') events.add(fn)
          return () => (events.delete(fn), listeners.delete(fn))
        }, [fn, name]),
      useBbContext: () => ({ projectId }),
      useBbNavigate: () => ({
        toThread: (id) => opened.push(id),
        toPluginPanel: (_, options) => {
          subPath = options?.subPath ?? ''
        },
      }),
      experimental_Icon: () => null,
      experimental_useSidebarThreads: () => ({
        threads,
        projects: [{ id: projectId, name: 'Garden' }],
      }),
      useRpc: () => ({
        call: async (method, input) => {
          if (direct && ['pair', 'invite'].includes(method)) return direct(method, input)
          if (method === 'state') {
            reads++
            return slow?.promise ?? state
          }
          if (method === 'sharing') {
            const spaces = state?.spaces ?? [state]
            return {
              groups: spaces.flatMap((s) => s?.groups ?? []),
              lookups: spaces.flatMap((s) => s?.lookups ?? []),
            }
          }
          if (method === 'unshared') return { automatic: false, rows: [] }
          if (method === 'repair') {
            repairs.push(input)
            if (registered) return { status: registered }
            return input.approval
              ? { status: 'verified' }
              : {
                  status: 'approve',
                  url: 'https://pds.example.org/authorize',
                  id: 'one',
                  readers: [did],
                }
          }
          if (method === 'pair') {
            if (input.action === 'local')
              return (
                challenge?.promise ?? {
                  stage: 'waiting',
                  local: { token: 'local-bb:' + 'a'.repeat(64), challenge: 'c'.repeat(64) },
                }
              )
            pairing.push(input.action)
            if (input.action === 'resume' && input.id === 'old') return { stage: 'expired' }
            if (input.action === 'resume') assert.equal(input.id, 'review')
            const details = {
              space: account.space,
              identifier: did,
              service: 'https://pds.example.org',
              role: 'reader',
              profile: 'demo',
            }
            return {
              claim: { stage: 'review', id: 'review', details },
              watch: { stage: 'waiting' },
              collect: { stage: 'review', id: 'review', details },
              begin: { stage: 'login', url: 'https://pds.example.org/authorize' },
              resume: {
                stage: 'login',
                details,
                id: 'review',
                url: 'https://pds.example.org/authorize',
              },
              poll: { stage: 'approve', readers: [did] },
              approve: { stage: 'connected' },
              cancel: { stage: 'cancelled' },
            }[input.action]
          }
          requests.push({ method, input })
          return true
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
  const body = () => document.body.textContent
  const click = async (el) => act(async () => el.click())
  const refresh = async () => act(async () => events.forEach((fn) => fn()))
  const panel = slots.navPanel.component
  const header = slots.experimental_threadHeaderRow.component
  const render = () =>
    act(async () =>
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(panel, { subPath }),
          React.createElement(header, { projectId, threadId: row.id }),
          React.createElement(slots.experimental_threadContextSegment.summary, {
            projectId,
            threadId: row.id,
            isExpanded: false,
          }),
        ),
      ),
    )
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const binding = { space, did, connectionId: 'local' }
  state.target = binding
  slow = Promise.withResolvers()
  await render()
  assert(!document.querySelector('.ds-hub'))
  assert.doesNotMatch(body(), /Checking project access|Connect a Space|Sharing off/)
  await act(async () => {
    slow.resolve(state)
    slow = null
  })
  const button = (text) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent === text)
  const tabs = [...document.querySelectorAll('nav[aria-label="Droidspace"] button')]
  assert.deepEqual(
    tabs.map((item) => item.textContent),
    ['Incoming', 'History', 'Settings'],
  )
  assert.equal(tabs[0].getAttribute('aria-current'), 'page')
  await click(button('Settings'))
  const hub = () => document.querySelector('.ds-hub')
  const dialog = () => hub().querySelector('dialog[open]')
  const close = async () => click(dialog().querySelector('button[aria-label="Close"]'))
  assert.equal(hub().querySelector('header h2').textContent, 'orchard')
  assert(!hub().querySelector('header [aria-haspopup], select'))
  assert.equal(hub().querySelectorAll('header button').length, 1)
  const addSpace = () => click(button('＋Add a Space'))
  async function waitForPicker() {
    // The hosted pairing link depends on Web Crypto, outside the mock clock.
    const deadline = performance.now() + 2000
    while (!dialog().querySelector('a[href*="#request="]')) {
      assert.ok(performance.now() < deadline, 'Pairing link did not appear')
      await act(async () => new Promise((resolve) => setImmediate(resolve)))
    }
  }
  assert(!hub().querySelector('details'))
  assert(!dialog())
  await addSpace()
  assert.equal(dialog().querySelector('h2').textContent, 'Add a Space')
  assert(!dialog().querySelector('details'))
  await render()
  assert.ok(dialog())
  await close()
  assert(!dialog())
  await click(button('View all'))
  assert.match(dialog().textContent, /@writer.example.org · You/)
  await close()
  await click(button('Manage connection'))
  assert.ok(dialog().contains(button('Check registration')))
  await click(button('Check registration'))
  assert.deepEqual(repairs, [{ binding }])
  assert.match(body(), /Authorise repair/)
  const field = document.querySelector('input[aria-label="Private return address"]')
  field.value = 'http://127.0.0.1:51000/droidspace-repair?code=private'
  await click(button('Send registration notice'))
  assert.deepEqual(repairs[1], { binding, approval: { id: 'one', callback: field.value } })
  assert.match(body(), /Writer registration verified/)
  assert.doesNotMatch(body(), /code=private/)
  // Each answer has its own sentence, and only an unknown one says that it can't be checked.
  for (const [status, words] of [
    ['listed', /The Space already lists you as a writer\. No notification needed\./],
    ['verified', /Writer registration verified/],
    ['removed', /The owner removed this writer/],
    ['denied', /Permission denied/],
    ['expired', /The approval expired/],
    ['changed', /The Space or repository changed/],
    ['wrong-account', /Sign in with the account shown/],
    ['pending', /The server accepted the notice/],
    ['unconfirmed', /Repair unconfirmed/],
    ['other', /Cannot check registration/],
  ]) {
    registered = status
    await click(button('Check registration'))
    assert.match(body(), words, status)
  }
  registered = undefined
  const takeBack = () => dialog().querySelector('a[href*="#take-back="]')
  assert.equal(takeBack(), null)
  await close()
  // Also for somebody who was removed, whose Space can't be read any more.
  const known = state.account
  state.takeBack = 'https://console.example/#take-back=SPACE'
  for (const now of [known, null]) {
    state.account = now
    await refresh()
    await click(button('Manage connection'))
    assert.match(
      dialog().textContent,
      /Your agreementWhat you share here can stay readable if you are removed or made a reader, but only if you agreed to that\./,
    )
    assert.equal(takeBack().href, state.takeBack)
    assert.equal(takeBack().textContent, 'Agree or take it back in the web console ↗')
    assert.equal(takeBack().target, '_blank')
    // More people need it than the repair, and it is no part of that.
    const headings = [...dialog().querySelectorAll('section > strong')]
    assert.deepEqual(
      headings.map((h) => h.textContent),
      ['Your agreement', ...(now ? ['Repair writer registration'] : [])],
    )
    // It belongs to the connection, not to ending it.
    await click(button('Disconnect Space…'))
    assert.equal(takeBack(), null)
    await close()
  }
  state.account = known
  delete state.takeBack
  delete state.target
  await refresh()
  await click(button('History'))
  assert.match(body(), /Synthetic investigation/)
  await t.test('an update refreshes history without clearing the view', async () => {
    const send = (name) => act(async () => channels.get(name)?.forEach((fn) => fn()))
    const load = async (next) => {
      const { resolve } = slow
      slow = next
      await act(async () => resolve(state))
    }
    const before = state
    const titled = (title) => {
      const records = snapshot.records.with(0, {
        ...snapshot.records[0],
        value: { ...snapshot.records[0].value, title },
      })
      state = { ...before, snapshot: { ...snapshot, records } }
    }
    slow = Promise.withResolvers()
    const from = reads
    await send('updated')
    assert.equal(reads, from + 1, 'several mounted views share one read')
    assert.match(body(), /Synthetic investigation/)
    // Another update while that read is running needs one more read afterwards.
    await send('updated')
    await send('updated')
    assert.equal(reads, from + 1)
    titled('Second title')
    await load(Promise.withResolvers())
    assert.match(body(), /Second title/)
    assert.equal(reads, from + 2)
    titled('Third title')
    await load(null)
    assert.match(body(), /Third title/)
    assert.equal(reads, from + 2)
    // A changed connection or audience still clears what was shown.
    slow = Promise.withResolvers()
    await send('changed')
    assert.doesNotMatch(body(), /Third title/)
    state = before
    await load(null)
    assert.match(body(), /Synthetic investigation/)
  })
  assert.ok(!body().includes(did))
  assert.match(body(), /@writer.example.org/)
  await click(button('Settings'))
  assert.match(body(), /Sharing off/)
  await click(button('History'))
  await click(
    [...document.querySelectorAll('button')].find((b) => b.textContent === 'Incoming'),
  )
  assert.match(body(), /Retry interrupted uploads/)
  assert.doesNotMatch(body(), /Synthetic investigation/)
  await click(button('History'))
  await click(
    [...document.querySelectorAll('button')].find((b) => b.textContent === 'Decisions'),
  )
  assert.match(body(), /Retry each part independently/)
  assert.match(body(), /@guest.example.org/)
  await click(
    [...document.querySelectorAll('button')].find((b) => b.textContent === 'Threads'),
  )
  assert.match(body(), /Synthetic investigation/)
  await click(button('Settings'))
  await t.test('lookups are a separate choice that shows who can write', async () => {
    const before = state
    const card = () => hub().querySelector('section[aria-label="Project sharing"]')
    const checkbox = () => dialog().querySelector('input[type=checkbox]')
    const writers = [did, remote]
    const lookup = { projectId, ...binding }
    state = {
      ...before,
      target: binding,
      lookups: [],
      account: { ...account, writer: false, readers: [did], writers },
    }
    await refresh()
    assert.match(card().textContent, /Lookups off/)
    await click(button('Turn on lookups…'))
    const shown = dialog().textContent
    assert.match(shown, /Garden · orchard/)
    assert.match(shown, /every thread of this project/)
    assert.match(shown, /enters that thread/)
    assert.match(shown, /@writer.example.org, @guest.example.org/)
    assert.match(shown, /different Space/)
    assert.match(shown, /move a thread into a shared section/)
    assert.ok(button('Turn on lookups').disabled)
    await click(checkbox())
    // A new writer needs a new look at the list.
    state = { ...state, account: { ...state.account, writers: [did] } }
    await refresh()
    assert(!dialog())
    await click(button('Turn on lookups…'))
    await click(checkbox())
    await click(button('Turn on lookups'))
    assert.deepEqual(requests.pop(), {
      method: 'lookups',
      input: { on: true, projectId, target: binding, writers: [did], consent: true },
    })
    state = { ...state, lookups: [lookup] }
    await refresh()
    assert.match(card().textContent, /Lookups on/)
    assert.match(card().textContent, /1 account can write to it/)
    // It can always be turned off, also when another Space is shown or access is lost.
    const other = space.replace('orchard', 'meadow')
    state = { ...state, lookups: [{ ...lookup, space: other, connectionId: 'other' }] }
    await refresh()
    assert.match(
      card().textContent,
      /Agents in every thread of this project can read meadow/,
    )
    assert.doesNotMatch(card().textContent, /can write to it/)
    state = { ...state, lookups: [lookup], account: null, snapshot: null }
    await refresh()
    assert.match(card().textContent, /Lookups on/)
    await click(button('Turn off lookups'))
    assert.deepEqual(requests.pop(), {
      method: 'lookups',
      input: { on: false, projectId },
    })
    state = before
    await refresh()
  })
  await click(button('Create shared section…'))
  assert.match(dialog().textContent, /Current readers · @writer.example.org/)
  const create = button('Create shared section')
  assert.ok(create.disabled)
  await click(document.querySelector('input[type="checkbox"]'))
  await click(create)
  assert.deepEqual(requests, [
    { method: 'enable', input: { ...account, projectId, consent: true } },
  ])
  await click(button('History'))
  state = {
    ...state,
    groups: [{ projectId, name: 'Section', sectionId: 'scope', enabled: true }],
  }
  await refresh()
  const outgoing = () => document.querySelector('.ds-outgoing')
  const composer = () => document.querySelector('button[aria-expanded=false]')
  assert.equal(composer().textContent, 'Sharing · orchard')
  assert.match(outgoing().textContent, /2 threads sharing/)
  await click(button('What I’m sharing'))
  assert.match(dialog().textContent, /Across all Spaces/)
  const child = dialog().querySelector('.ds-outgoing-list button')
  assert.match(child.textContent, /Inspect queue.*Sharing to orchard · Inherited/)
  assert.match(child.textContent, /@writer.example.org/)
  await click(child)
  assert.deepEqual(opened, ['child'])
  assert(!dialog())
  await click(button('What I’m sharing'))
  const search = dialog().querySelector('input')
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(
      search,
      'inspect queue',
    )
    search.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  assert.equal(dialog().querySelectorAll('.ds-outgoing-list button').length, 1)
  await close()
  const original = state.groups
  state = {
    ...state,
    groups: [{ ...original[0], projectId: 'elsewhere', anyProject: true }],
  }
  await refresh()
  assert.equal(composer().textContent, 'Sharing · orchard')
  assert.match(outgoing().textContent, /2 threads sharing/)
  state = { ...state, groups: original }
  await refresh()
  await click(button('Settings'))
  assert.match(hub().textContent, /Automatic sharing on/)
  assert(!hub().querySelector('details'))
  assert.match(
    hub().textContent,
    /No recent publication attemptsThe line at the top of a thread says whether your next message is shared, and with whom\./,
  )
  const skipped = { state: 'skipped', updatedAt: 1, turnKey: 'one' }
  state = {
    ...state,
    groups: [
      {
        ...original[0],
        space,
        did,
        note: '',
        recent: [
          // Nobody misses these two, so Settings speak of the one before them.
          { ...skipped, turnKey: 'five', reason: 'automatic' },
          { ...skipped, turnKey: 'four', reason: 'edited' },
          { ...skipped, reason: 'secret' },
          { ...skipped, turnKey: 'two', reason: 'local-path' },
          { ...skipped, turnKey: 'older' },
          { ...skipped, state: 'published', turnKey: 'three', removed: ['secret'] },
        ],
      },
    ],
  }
  await refresh()
  assert.match(
    hub().textContent,
    /Exchange skipped: it may contain a password, key or token/,
  )
  await click(button('View activity'))
  const [, , secret, path, older, sent] = dialog().querySelectorAll('.ds-item')
  assert.match(secret.textContent, /password, key or token/)
  assert.match(path.textContent, /file path from this machine/)
  assert.match(older.textContent, /Check access and message eligibility/)
  assert.match(sent.textContent, /published.*Removed: passwords, keys and tokens/)
  assert.match(dialog().textContent, /misses some secrets/)
  await close()
  state = { ...state, groups: original }
  await refresh()
  assert.match(hub().textContent, /Removed: passwords, keys and tokens/)
  await click(button('Change filter'))
  const [secrets, addresses, paths] = dialog().querySelectorAll('select')
  assert.deepEqual(
    [secrets, addresses, paths].map((s) => [s.value, s.options.length]),
    [
      ['redact', 2],
      ['share', 3],
      ['share', 3],
    ],
  )
  assert.match(dialog().textContent, /misses some secrets/)
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(
      paths,
      'redact',
    )
    paths.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  await click(button('Save filter'))
  assert.deepEqual(requests.pop(), {
    method: 'filter',
    input: {
      ...account,
      projectId,
      sectionId: 'scope',
      policy: { 'local-path': 'redact' },
      consent: true,
    },
  })
  await click(button('Change scope'))
  const expand = button('Allow any project in this section')
  assert.ok(expand.disabled)
  await click(dialog().querySelector('input[type=checkbox]'))
  assert.ok(!expand.disabled)
  state = { ...state, account: { ...account, readers: [did, remote] } }
  await act(async () => t.mock.timers.tick(30000))
  assert(!dialog())
  assert.equal(requests.length, 1)
  await click(button('Change scope'))
  assert.ok(button('Allow any project in this section').disabled)
  await close()
  state = { ...state, account }
  await click(button('History'))
  const groups = state.groups
  state = {
    ...state,
    bindings: [
      {
        id: row.id,
        projectId,
        target: {
          space,
          repo: did,
          collection: 'at.droidspace.project.thread',
          rkey: 'work',
        },
      },
    ],
    groups: groups.map((g) => ({ ...g, enabled: false })),
  }
  await refresh()
  assert.match(composer().textContent, /Can’t tell/)
  assert.match(outgoing().textContent, /2 to check/)
  state = { ...state, groups: [] }
  await refresh()
  assert.equal(composer().getAttribute('aria-label'), 'Sharing off')
  await click(button('What I’m sharing'))
  assert.match(dialog().textContent, /Published in orchard/)
  await close()
  state = { ...state, groups }
  await refresh()
  row.sectionId = 'other'
  await render()
  assert.doesNotMatch(body(), /Inherited/)
  // Not part of what is incomplete, because it lasts.
  const about =
    '3 accounts that shared here lost write access. Nothing they shared is shown.'
  const told = { total: 3, about, accounts: [remote, 'did:web:gone.invalid'] }
  const plain = state
  state = { ...state, snapshot: { ...state.snapshot, formerWriters: told } }
  await refresh()
  assert(
    body().includes(about + ' · @guest.example.org · did:web:gone.invalid · and 1 more'),
  )
  assert.doesNotMatch(body(), /Incomplete history/)
  state = plain
  await refresh()
  assert.doesNotMatch(body(), /lost write access/)
  const silent = '1 account that shared here no longer can.'
  const keptWriters = { total: 0, about: silent, unread: 1 }
  state = { ...state, snapshot: { ...state.snapshot, keptWriters } }
  await refresh()
  assert(body().indexOf(silent) >= 0)
  assert(body().indexOf(silent) < body().indexOf('Synthetic investigation'))
  assert.doesNotMatch(body(), /Incomplete history/)
  state = plain
  await refresh()
  assert(!body().includes(silent))
  slow = Promise.withResolvers()
  const before = reads
  await act(async () => t.mock.timers.tick(30000))
  assert.match(body(), /Synthetic investigation/)
  await act(async () => t.mock.timers.tick(30000))
  assert.doesNotMatch(body(), /Synthetic investigation/)
  await refresh()
  assert.equal(hub(), null)
  await refresh()
  await act(async () => t.mock.timers.tick(90000))
  assert.equal(reads, before + 1)
  assert.doesNotMatch(body(), /Synthetic investigation/)
  await act(async () => {
    slow.resolve({ ...state, snapshot: null })
    slow = null
  })
  assert.equal(reads, before + 2)
  assert.match(body(), /Synthetic investigation/)
  connected = false
  await render()
  // Without bb nobody can check access again, so it stays only for a short loss.
  assert.match(composer().textContent, /Can’t tell/)
  await act(async () => t.mock.timers.tick(31000))
  assert.doesNotMatch(body(), /Synthetic investigation/)
  state = {
    status: 'unavailable',
    account: null,
    groups: state.groups.map((g) => ({ ...g, enabled: false })),
    snapshot: null,
    bindings: [],
  }
  connected = true
  await render()
  assert.match(body(), /Cannot verify/)
  assert.doesNotMatch(body(), /Synthetic investigation/)
  await click(button('Settings'))
  await click(
    [...document.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Stop sharing'),
    ),
  )
  assert.notEqual(requests.at(-1).method, 'stop')
  await click(button('Confirm stop sharing'))
  assert.equal(requests.at(-1).method, 'stop')
  state = { ...state, status: 'setup', groups: [] }
  await refresh()
  assert(!dialog())
  assert(!hub().querySelector('input[type=password]'))
  const previous = state
  const admin = 'did:web:mira.example.org',
    spaceName = 'at:space/' + admin + '/at.droidspace.project/Garden'
  const calls = []
  let changeDuringReview = true
  const details = {
    space: spaceName,
    identifier: admin,
    role: 'owner',
    profile: 'bb-000000000001',
    service: 'https://pds.example.org',
  }
  direct = (method, input) => {
    calls.push([method, input])
    if (method === 'invite') {
      const person = {
        handle: 'jo.example.org',
        did: 'did:web:jo.example.org',
        role: 'reader',
      }
      if (input.request.token) {
        events.forEach((fn) => fn())
        return changeDuringReview ? { stage: 'changed' } : { stage: 'granted', ...person }
      }
      const comesBack = { about: 'What Jo shared here can come back.' }
      const apps = { about: 'An app has to be reviewed <b>again</b>.' }
      const review = { stage: 'review', ...person, readers: [admin], token: 'confirmed' }
      return { ...review, comesBack, apps }
    }
    if (input.action === 'createAndConnect') return { stage: 'connected' }
    return {
      id: 'direct',
      stage: input.action === 'poll' ? 'create' : 'login',
      direct: true,
      details,
      handles: { [admin]: '@mira.example.org' },
      url: 'https://pds.example.org/authorize',
    }
  }
  const type = async (placeholder, value) =>
    act(async () => {
      const control = dialog().querySelector('input[placeholder="' + placeholder + '"]')
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(
        control,
        value,
      )
      control.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  window.open = () => null
  await click(button('Create a Space →'))
  assert.equal(dialog().querySelector('input').value, 'Garden')
  await type('@you.example.org', '@mira.example.org')
  await click(button('Continue as @mira.example.org ↗'))
  assert.deepEqual(calls, [
    ['pair', { action: 'create', key: 'Garden', handle: '@mira.example.org' }],
  ])
  assert.ok(dialog().querySelector('a[href="https://pds.example.org/authorize"]'))
  await click(button('Check approval'))
  assert.match(dialog().textContent, /only member/)
  await click(button('Create & connect →'))
  state = {
    ...previous,
    canManage: true,
    status: 'connected',
    account: { space: spaceName, did: admin, readers: [admin], writer: true },
    target: { space: spaceName, did: admin, connectionId: 'new' },
    snapshot: { space: spaceName, records: [] },
  }
  await refresh()
  await type('@teammate.example.org', '@jo.example.org')
  await click(button('Review invitation →'))
  assert.match(dialog().textContent, /did:web:jo.example.org/)
  assert.match(
    dialog().textContent,
    /until everybody who shares has confirmed in their own bb who can read now\./,
  )
  assert.match(
    dialog().textContent,
    /What Jo shared here can come back\.An app has to be reviewed <b>again<\/b>\.Grant access & copy link/,
  )
  assert.equal(calls.length, 4)
  await click(button('Grant access & copy link'))
  assert.match(dialog().textContent, /Review access again/)
  assert.equal(dialog().querySelector('input').value, '@jo.example.org')
  changeDuringReview = false
  await click(button('Review invitation →'))
  await click(button('Grant access & copy link'))
  await refresh()
  assert.match(dialog().textContent, /Clipboard unavailable/)
  assert.deepEqual(calls.at(-1)[1].request, { token: 'confirmed' })
  assert.equal(
    dialog().querySelector('input').value,
    'https://droidspace.at/#' + new URLSearchParams({ space: spaceName, role: 'reader' }),
  )
  await click(button('Done'))
  // Opening a postcard in bb can describe the Space, but only Jo can begin
  // authorization, accept the readers and open the first shared thread.
  const guest = 'did:web:jo.example.org'
  const guestDetails = { ...details, identifier: guest, role: 'reader' }
  const handles = { [admin]: '@mira.example.org', [guest]: '@jo.example.org' }
  calls.length = 0
  direct = (method, input) => {
    calls.push([method, input])
    if (input.action === 'describe') return { stage: 'waiting', handles }
    if (input.action === 'approve') return { stage: 'connected' }
    return {
      stage: input.action === 'poll' ? 'approve' : 'login',
      direct: true,
      id: 'join',
      details: guestDetails,
      handles,
      readers: [admin, guest],
      url: 'https://pds.example.org/authorize',
    }
  }
  subPath = 'join'
  dom.reconfigure({
    url:
      'https://team.getbb.app/plugins/droidspace/droidspace/join#' +
      new URLSearchParams({ space: spaceName, role: 'reader' }),
  })
  await render()
  await render()
  assert.equal(subPath, '')
  assert.deepEqual(
    calls.map(([, i]) => i.action),
    ['describe'],
  )
  assert.match(dialog().textContent, /Owned by @mira.example.org/)
  await type('@you.example.org', '@jo.example.org')
  await click(button('Continue as @jo.example.org ↗'))
  assert.deepEqual(calls.at(-1), [
    'pair',
    { action: 'join', space: spaceName, role: 'reader', handle: '@jo.example.org' },
  ])
  await click(button('Check approval'))
  assert.match(dialog().textContent, /Current readers/)
  await click(button('Connect to bb →'))
  const first = { ...snapshot.records[0], repo: admin }
  const { collection: thread, rkey } = first
  const message = (name) => ({
    repo: admin,
    collection: 'at.droidspace.project.message',
    rkey: name,
    value: {
      createdAt: first.value.createdAt,
      thread: { space: spaceName, repo: admin, collection: thread, rkey },
      ...{ speaker: 'user', kind: 'exchange', text: 'Message ' + name },
    },
  })
  state = {
    ...previous,
    handles,
    status: 'connected',
    account: { space: spaceName, did: guest, readers: [admin, guest], writer: true },
    target: { space: spaceName, did: guest, connectionId: 'guest' },
    snapshot: { space: spaceName, records: [first, ...['a', 'b', 'c'].map(message)] },
  }
  await refresh()
  const story = hub().querySelector('.ds-story')
  assert.match(story.textContent, /Synthetic investigation/)
  await click(story)
  await render()
  assert.match(hub().textContent, /Current readers · @mira.example.org, @jo.example.org/)
  assert.ok(button('← Incoming'))
  assert.ok(hub().querySelector('.ds-watch'))
  // The first read has only the conversation, also for a writer.
  assert.match(hub().textContent, /Message c/)
  assert.doesNotMatch(hub().textContent, /rite down a decision/)
  await click(button('Show thread tools'))
  assert(!button('Show thread tools'))
  assert.match(hub().querySelector('.ds-end').textContent, /^When to write down a decision/)
  subPath = ''
  dom.reconfigure({ url: 'https://team.getbb.app/' })
  await render()
  await click(button('Settings'))
  direct = undefined
  state = previous
  await refresh()
  await addSpace()
  await waitForPicker()
  await click(button('Use a private setup link'))
  const link = dialog().querySelector('input[type=password]')
  assert.ok(link)
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(
      link,
      'https://console.example.org/#bb=' + 'a'.repeat(64),
    )
    link.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  const press = async (label) =>
    click([...document.querySelectorAll('button')].find((b) => b.textContent === label))
  await press('Review connection')
  await press('Prepare sign-in')
  assert.ok(document.querySelector('a[href="https://pds.example.org/authorize"]'))
  await act(async () => root.render(null))
  await render()
  assert.match(body(), /Check approval/)
  assert.equal(window.sessionStorage.getItem('droidspace.pair.v1'), 'review')
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  assert.deepEqual(pairing, ['claim', 'begin', 'resume', 'poll'])
  assert.match(body(), /Current readers/)
  // Nobody has a name here. The page still says who.
  assert.equal(document.querySelector('dialog li').textContent, did)
  assert.ok(body().includes(`reader · ${did} · https://pds.example.org`))
  assert.ok(body().includes('Space owner · ' + space.split('/')[1]))
  await press('Connect this bb server')
  assert(!dialog())
  state = { ...state, status: 'connected', account, target: binding, snapshot }
  await refresh()
  assert.match(hub().textContent, /Connected as/)
  assert(!dialog())
  state = { ...state, status: 'setup', account: null, target: undefined, snapshot: null }
  assert.equal(window.sessionStorage.getItem('droidspace.pair.v1'), null)
  await act(async () => root.render(null))
  window.sessionStorage.setItem('droidspace.pair.v1', 'old')
  await render()
  assert.match(body(), /Setup expired or was interrupted/)
  assert.equal(window.sessionStorage.getItem('droidspace.pair.v1'), null)
  assert.ok(dialog())
  await waitForPicker()
  const launch = document.querySelector('a[href*="#request="]')
  assert.ok(launch)
  assert.equal(launch.rel, 'noopener')
  launch.addEventListener('click', (e) => e.preventDefault())
  assert.match(body(), /Choose a Space/)
  assert.ok(body().includes(launch.href.split('&')[0].slice(-6)))
  await click(launch)
  assert.equal(pairing.at(-1), 'watch')
  const pending = JSON.parse(window.sessionStorage.getItem('droidspace.transfer.v1'))
  assert.ok(pending.proof.startsWith('team.getbb.app:'))
  assert.ok(!launch.href.includes(pending.proof))
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(pending.proof),
  )
  assert.equal(
    launch.hash,
    '#request=team.getbb.app:' + Buffer.from(digest).toString('hex') + '&flow=2',
  )
  assert.equal(pending.match, launch.hash.split('&')[0].slice(-6))
  await act(async () => root.render(null))
  await render()
  assert.match(body(), /Waiting for your Space/)
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  assert.deepEqual(pairing.slice(-2), ['collect', 'begin'])
  assert.equal(window.sessionStorage.getItem('droidspace.transfer.v1'), null)
  assert.ok(document.querySelector('a[href="https://pds.example.org/authorize"]'))
  await press('Cancel')
  assert.equal(window.sessionStorage.getItem('droidspace.pair.v1'), null)

  await act(async () => root.render(null))
  dom.reconfigure({ url: 'http://192.168.1.12:8080' })
  challenge = Promise.withResolvers()
  await render()
  await addSpace()
  assert.equal(dialog().querySelector('.ds-stack').textContent, '')
  await act(async () => challenge.reject(new Error('Unavailable')))
  assert.ok(dialog().querySelector('input[type=password]'))
  challenge = null
  await act(async () => root.render(null))
  window.sessionStorage.setItem('droidspace.pair.v1', 'old')
  await render()
  const local = document.querySelector('a[href*="#request="]')
  assert.equal(local.hash, '#request=local-bb:' + 'c'.repeat(64) + '&flow=2')
  assert.equal(local.getAttribute('referrerpolicy'), 'no-referrer')
  assert.ok(!local.href.includes(window.location.hostname))
  local.addEventListener('click', (e) => e.preventDefault())
  await click(local)
  assert.equal(pairing.at(-1), 'watch')
  assert.match(body(), /Waiting for your Space/)
  await act(async () => root.render(null))
  await render()
  assert.match(body(), /Waiting for your Space/)
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  assert.deepEqual(pairing.slice(-2), ['collect', 'begin'])
})
