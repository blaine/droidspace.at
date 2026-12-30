// Each Space is read and shown by itself, so that one server that doesn't answer keeps
// nothing else from the person: neither the other Spaces nor what stops sharing.
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import test from 'node:test'
import assert from 'node:assert/strict'

const me = 'did:web:me.invalid'
const [jo, sam] = ['jo', 'sam'].map((name) => `did:web:${name}.invalid`)
const handles = { [me]: '@me.example.org', [jo]: '@jo.example.org' }
const collection = 'at.droidspace.project'
// Garden shares to the greenhouse, whose server is well. Orchard shares to the weather
// station, whose server often doesn't answer.
const green = {
  connectionId: 'green',
  space: `at:space/${me}/${collection}/green`,
  did: me,
}
const rain = { connectionId: 'rain', space: `at:space/${jo}/${collection}/rain`, did: me }
const group = (projectId, { space, did }, more = {}) => ({
  ...{ projectId, space, did, name: 'Shared · ' + projectId, sectionId: 's-' + projectId },
  ...{ enabled: true, note: '', ...more },
})
const thread = (id, projectId, sectionId = 's-' + projectId) => ({
  ...{ id, projectId, sectionId, parentThreadId: null, displayTitle: 'About ' + id },
})
const record = (rkey, title) => ({
  ...{ repo: jo, rkey, collection: collection + '.thread' },
  value: { title, createdAt: '2026-12-01T09:00:00Z' },
})
const well = (target, groups, more = {}) => ({
  ...{ status: 'connected', target, handles, bindings: [], groups, lookups: [] },
  account: {
    ...{ did: me, space: target.space, writer: true },
    ...{ readers: [me, jo], writers: [me, jo] },
  },
  snapshot: {
    space: target.space,
    records: [record('one', 'News from ' + target.connectionId)],
  },
  ...more,
})
const failed = (target, groups) => ({
  ...{ status: 'unavailable', target, account: null, snapshot: null, bindings: [] },
  ...{ groups: groups.map((g) => ({ ...g, enabled: false })), lookups: [] },
})
const hangs = () => new Promise(() => {})

const dom = new JSDOM('<div id="root"></div>', { url: 'https://team.getbb.app' })
globalThis.window = dom.window
globalThis.document = window.document
for (const key of [
  ...['Node', 'NodeFilter', 'Element', 'HTMLElement', 'HTMLInputElement'],
  ...[
    'HTMLTextAreaElement',
    'MutationObserver',
    'CustomEvent',
    'Event',
    'getComputedStyle',
  ],
])
  globalThis[key] = window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true
  this.querySelector('button').focus()
}
window.HTMLDialogElement.prototype.close = function () {
  this.open = false
}
const { createRoot } = await import('react-dom/client')
let bb, calls, project, connection, threads, moved
const channels = { changed: new Set(), updated: new Set() }
globalThis.__bbPluginRuntime = {
  reactDom: await import('react-dom'),
  radixDropdownMenu: await import('@radix-ui/react-dropdown-menu'),
  react: React,
  jsxRuntime,
  pluginSdkApp: {
    definePluginApp: (f) => f,
    useRealtimeConnectionState: () => connection,
    useRealtime: (name, fn) =>
      React.useEffect(() => {
        channels[name]?.add(fn)
        return () => channels[name]?.delete(fn)
      }, [fn, name]),
    useBbContext: () => ({ projectId: project }),
    useBbNavigate: () => ({ toThread() {}, toPluginPanel: (...to) => moved.push(to) }),
    experimental_Icon: ({ name }) => React.createElement('i', { 'data-icon': name }),
    experimental_useSidebarThreads: () => ({
      threads,
      projects: [
        { id: 'garden', name: 'Garden' },
        { id: 'orchard', name: 'Orchard' },
      ],
    }),
    useRpc: () => ({
      call: async (method, input) => {
        calls.push([method, input])
        if (method === 'sharing') return bb.sharing()
        if (method === 'state')
          return input ? bb.spaces[input.connectionId]() : bb.everything()
        return bb[method]?.(input) ?? null
      },
    }),
  },
}
const { default: install } = await import('./dist/app.js')

/**
 * Opens the panel, a thread's line and the labels of the thread list.
 * `spaces` has what each Space answers.
 */
async function open(
  t,
  {
    spaces,
    groups,
    lookups = [],
    shows = 'garden',
    path = '',
    known,
    more = {},
    id = 'garden',
  },
) {
  t.mock.timers.reset()
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 29) })
  window.localStorage.clear()
  window.sessionStorage.clear()
  document.body.innerHTML = '<div id="root"></div>'
  calls = []
  moved = []
  connection = 'connected'
  project = shows
  threads = [thread('garden', 'garden'), thread('orchard', 'orchard')]
  const targets = known === undefined ? [green, rain] : known
  bb = {
    spaces,
    known: targets,
    groups: groups ?? [group('garden', green), group('orchard', rain)],
    lookups,
    // What bb itself has stored. It can't say that something is on.
    sharing: () => ({
      groups: bb.groups.map((g) => ({ ...g, enabled: false })),
      lookups: bb.lookups,
      spaces: bb.known?.map((target) => ({
        target,
        ...more[target.connectionId],
      })),
    }),
    everything: () => ({
      ...{ status: 'setup', account: null, snapshot: null, bindings: [], groups: [] },
      lookups: [],
    }),
  }
  const slots = {}
  install({ slots: new Proxy({}, { get: (_, k) => (slot) => (slots[k] = slot) }) })
  const metadata = slots.experimental_threadRowMetadata
  const Rows = () => {
    const data = metadata.useData({ threads })
    return threads.map((row) =>
      React.createElement(
        'aside',
        { key: row.id, id: 'row-' + row.id },
        React.createElement(metadata.component, { thread: row, data }),
      ),
    )
  }
  let subPath = path
  const header = slots.experimental_threadHeaderRow.component
  const root = createRoot(document.querySelector('#root'))
  const draw = (panel = true) =>
    act(async () =>
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(header, { projectId: id, threadId: id }),
          React.createElement(Rows),
          panel && React.createElement(slots.navPanel.component, { subPath }),
        ),
      ),
    )
  await draw()
  const all = (selector) => [...document.querySelectorAll(selector)]
  const page = {
    root,
    draw,
    hub: () => document.querySelector('.ds-hub'),
    // Without its styles.
    text: (at = document.querySelector('.ds-hub')) =>
      [...(at?.childNodes ?? [])]
        .filter((node) => node.nodeName !== 'STYLE')
        .map((node) => node.textContent)
        .join(' '),
    button: (text, at = document) =>
      [...at.querySelectorAll('button')].find((b) => b.textContent.trim() === text),
    press: async (text, at) => {
      const found = page.button(text, at)
      assert.ok(found, 'there is a button ' + text)
      found.focus()
      await act(async () => found.click())
      return found
    },
    tabs: () => all('nav[aria-label="Droidspace"] button').map((b) => b.textContent),
    tab: () =>
      document.querySelector('nav[aria-label="Droidspace"] [aria-current]')?.textContent,
    title: () => document.querySelector('.ds-head h2')?.textContent,
    // Below the tabs, where the history will stand.
    said: () => all('.ds-page > p[role=status]').map((p) => p.textContent),
    access: () => document.querySelector('section[aria-label="Space access"]'),
    sharing: () => document.querySelector('section[aria-label="Project sharing"]'),
    row: (field, at) =>
      [...at.querySelectorAll('.ds-field')].find((e) => e.textContent === field)
        ?.parentElement,
    dialog: () => document.querySelector('dialog[open]'),
    outgoing: () => document.querySelector('.ds-outgoing').textContent,
    line: () => document.querySelector('summary').textContent,
    label: (id) => document.querySelector(`#row-${id} [role=img]`)?.textContent ?? '',
    tick: (ms) => act(async () => t.mock.timers.tick(ms)),
    send: (name) => act(async () => channels[name].forEach((fn) => fn())),
    asked: (id) =>
      calls.filter(([method, input]) => method === 'state' && input?.connectionId === id)
        .length,
    go: (to) => {
      subPath = to
      return draw()
    },
    menu: () =>
      act(async () =>
        document
          .querySelector('h2 button[aria-haspopup="menu"]')
          .dispatchEvent(
            new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
          ),
      ),
    choices: () => all('[role^=menuitem]').map((e) => e.textContent),
  }
  t.after(() => act(() => root.unmount()))
  return page
}
const both = [group('garden', green), group('orchard', rain)]
const one = () => well(green, both)
const other = () => well(rain, both)

test('a server that doesn’t answer hides no other Space', async (t) => {
  const page = await open(t, { spaces: { green: one, rain: hangs } })
  assert.equal(page.title().includes('green'), true)
  assert.match(page.text(), /News from green/)
  assert.match(page.text(), /Connected as @me\.example\.org · Owner|· Writer/)
  assert.match(page.line(), /go to @jo\.example\.org/)
  await page.tick(40000)
  assert.match(page.text(), /News from green/)
  assert.match(page.line(), /go to @jo\.example\.org/)
  assert.equal(page.asked('rain'), 1, 'nothing queues up behind the slow one')
  assert.equal(page.asked('green'), 2)
  assert.deepEqual(
    calls.filter(([method, input]) => method === 'state' && !input),
    [],
    'nobody asks for all of them at once',
  )
})

test('a Space that is being read has its name, menu and tabs at once', async (t) => {
  const answer = Promise.withResolvers()
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => answer.promise }, shows: 'orchard' },
  })
  assert.match(page.title(), /rain/)
  assert.deepEqual(page.tabs(), ['Incoming', 'History', 'Settings'])
  assert.equal(page.tab(), 'Incoming')
  // There from the start, or a screen reader says nothing when its text comes.
  const status = page.hub().querySelector('.ds-page > p[role=status]')
  assert.equal(status.textContent, '')
  // Keeps the place of the line that comes, so that the tabs don't move.
  const identity = page.hub().querySelector('.ds-identity')
  assert.equal(identity.textContent, '')
  assert.match(
    page.hub().querySelector('style').textContent,
    /\.ds-identity\{min-height:18px/,
  )
  await page.tick(1900)
  assert.equal(status.textContent, '')
  await page.tick(200)
  assert.equal(status.textContent, 'Reading this Space…')
  await page.tick(27000)
  assert.equal(status.textContent, 'Reading this Space…')
  await page.tick(1000)
  assert.equal(
    status.textContent,
    'Still reading this Space. This has taken more than 30 seconds. It appears here when it’s done.',
  )
  assert.ok(status.isConnected, 'it is the same line all the time')
  assert.doesNotMatch(page.text(), /Cannot verify|unavailable/)
  await act(async () => answer.resolve(other()))
  assert.match(page.text(), /News from rain/)
  assert.equal(page.tab(), 'Incoming')
  assert.match(page.hub().querySelector('.ds-identity').textContent, /^Connected as/)
  assert.deepEqual(page.said(), [])
})

test('one Space alone is shown in the same way', async (t) => {
  const page = await open(t, {
    ...{ spaces: { rain: hangs }, known: [rain], groups: [group('orchard', rain)] },
    shows: 'orchard',
  })
  assert.match(page.title(), /rain/)
  assert.deepEqual(page.said(), [''])
  await page.tick(2100)
  assert.deepEqual(page.said(), ['Reading this Space…'])
  await page.tick(29000)
  assert.match(page.said()[0], /^Still reading this Space\./)
  assert.doesNotMatch(page.text(), /your Spaces/)
})

test('without word from bb which Spaces there are, all of them are one answer', async (t) => {
  const page = await open(t, { spaces: {}, known: null, groups: [] })
  assert.match(page.text(), /Connect a Space/)
  bb.everything = hangs
  await page.send('changed')
  assert.equal(page.hub(), null)
  await page.tick(31000)
  assert.match(page.text(), /^\s*Still reading your Spaces\. This has taken/)
})

test('the menu says which Spaces are being read', async (t) => {
  const twin = { ...rain, connectionId: 'twinabcdef', space: green.space.replace(me, jo) }
  const page = await open(t, {
    ...{ spaces: { green: one, rain: hangs, twinabcdef: hangs } },
    known: [green, rain, twin],
  })
  await page.menu()
  const choices = page.choices().join(' | ')
  assert.match(choices, /rainReading…( |$)/)
  assert.match(
    choices,
    /greenReading…Connection twinabcd/,
    'it shares its name with another',
  )
  await page.tick(31000)
  assert.match(page.choices().join(' | '), /rainStill reading( |$)/)
  assert.doesNotMatch(page.choices().join(' | '), /rain[^|]*Connection/)
})

test('“What I’m sharing” tells what it knows, and that the rest is being checked', async (t) => {
  const answer = Promise.withResolvers()
  const page = await open(t, { spaces: { green: one, rain: () => answer.promise } })
  assert.equal(page.outgoing(), 'What I’m sharing')
  await page.press('What I’m sharing')
  const status = page.dialog().querySelector('p[role=status]')
  assert.equal(status.textContent, '')
  await page.tick(2100)
  assert.equal(page.outgoing(), 'What I’m sharing1 thread sharing · Checking…')
  const still = 'Still checking some threads or Spaces. Sharing may continue.'
  assert.equal(status.textContent, still)
  await page.tick(29000)
  assert.equal(
    page.outgoing(),
    'What I’m sharing1 thread sharing · 1 to check · Incomplete',
  )
  assert.equal(status.textContent, still)
  await act(async () => answer.resolve(failed(rain, both)))
  assert.equal(
    status.textContent,
    'Some threads or Spaces couldn’t be checked. Sharing may continue.',
  )
  bb.spaces.rain = other
  await page.send('changed')
  assert.equal(page.outgoing(), 'What I’m sharing2 threads sharing')

  bb.spaces.green = bb.spaces.rain = hangs
  await page.send('changed')
  await page.tick(2100)
  assert.equal(page.outgoing(), 'What I’m sharingChecking…')
})

test('the line and the label of a thread go by its own Space', async (t) => {
  const page = await open(t, { spaces: { green: one, rain: hangs }, id: 'orchard' })
  assert.match(page.label('garden'), /^Sharing/)
  assert.match(page.label('orchard'), /^Checking/)
  assert.match(page.line(), /^Checking who can read this\./)
  await page.tick(31000)
  assert.match(page.label('garden'), /^Sharing/)
  assert.match(page.label('orchard'), /^Can’t tell/)
  assert.match(page.line(), /^We can’t tell right now\. Your next message may be shared\./)
})

test('Settings say that a Space is being read, and offer all that stops it', async (t) => {
  const page = await open(t, { spaces: { green: one, rain: hangs }, shows: 'orchard' })
  await page.press('Settings')
  const account = () => page.row('Account', page.access())
  const status = () => page.row('Status', page.sharing())
  const says = (row) =>
    [...row().querySelectorAll('.ds-value :is(strong, small)')]
      .map((e) => e.textContent)
      .filter((text) => text && !text.startsWith('Turned on'))
  const pill = () => {
    const { textContent, style } = page.access().querySelector('.ds-pill')
    return (style.visibility === 'hidden' ? 'hidden ' : '') + textContent
  }
  const offers = () => {
    assert.ok(page.button('Manage connection', page.access()))
    assert.ok(page.button('Stop sharing…', page.sharing()))
    assert.ok(page.row('Destination', page.sharing()))
    assert.ok(page.row('Filter', page.sharing()))
    assert.match(page.sharing().textContent, /Orchard/)
    assert.doesNotMatch(page.text(), /Ask the Space owner|Cannot verify|Unverified/)
  }
  offers()
  assert.deepEqual(says(account), [])
  assert.deepEqual(says(status), [])
  assert.equal(pill(), 'hidden Reading', 'it keeps its place, so that nothing moves')
  const lines = [account, status].map((row) => row().querySelector('[role=status]'))
  assert.ok(lines.every(Boolean), 'both are there from the start')
  // A screen reader says all of it, not only the first line.
  const heard = () => lines.map((line) => line.textContent)
  assert.deepEqual(heard(), ['', ''])
  await page.tick(2100)
  offers()
  assert.deepEqual(says(account), [
    'Reading this Space…',
    'You can stop sharing and disconnect meanwhile.',
  ])
  assert.deepEqual(says(status), [
    'Checking whether this is shared',
    'Until that’s done, new messages may be shared.',
  ])
  assert.equal(pill(), 'Reading')
  await page.tick(29000)
  offers()
  assert.deepEqual(says(account), [
    'Still reading this Space.',
    'You can stop sharing and disconnect meanwhile.',
  ])
  assert.deepEqual(says(status), [
    'Can’t tell whether this is shared',
    'Droidspace is still reading the Space. New messages may be shared.',
  ])
  assert.ok(lines.every((line) => line.isConnected))
  assert.deepEqual(heard(), [says(account).join(''), says(status).join('')])
})

test('a screen reader hears what the answer was', async (t) => {
  const answer = Promise.withResolvers()
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => answer.promise }, shows: 'orchard' },
  })
  await page.press('Settings')
  const line = page.row('Status', page.sharing()).querySelector('[role=status]')
  await act(async () => answer.resolve(other()))
  assert.ok(line.isConnected)
  assert.equal(line.getAttribute('role'), 'status')
  assert.match(line.textContent, /^Automatic sharing on/)
})

test('Settings keep the rows that only the Space can fill', async (t) => {
  let now = other
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => now() }, shows: 'orchard' },
    more: { rain: { manage: true } },
  })
  const rows = () =>
    [...page.hub().querySelectorAll('.ds-field, .ds-control, .ds-page > button')]
      .map((e) => e.textContent)
      .filter(Boolean)
  const value = (field, at) => page.row(field, at).querySelector('.ds-value').textContent
  const invite = () => page.button('Invite a teammate')
  await page.press('Settings')
  assert.ok(!invite(), 'the Space said that this account may not')
  now = () => ({ ...other(), canManage: true })
  await page.send('changed')
  const before = rows()
  assert.ok(before.includes('Readers') && before.includes('Recent activity'))
  assert.equal(invite().disabled, false)

  now = hangs
  await page.send('changed')
  for (const text of ['', 'Shown once the Space has been read.']) {
    assert.equal(value('Readers', page.access()), text)
    assert.equal(value('Recent activity', page.sharing()), text)
    assert.deepEqual(
      rows().filter((row) => row !== 'Turn on lookups…'),
      before.filter((row) => row !== 'Turn on lookups…'),
    )
    assert.equal(invite().disabled, true)
    assert.ok(!page.button('View all') && !page.button('View activity'))
    await page.tick(2100)
  }
})

test('nothing moves when a read fails', async (t) => {
  const answer = Promise.withResolvers()
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => answer.promise }, shows: 'orchard' },
  })
  await page.press('Settings')
  await page.tick(31000)
  const rows = () =>
    [...page.hub().querySelectorAll('.ds-identity, .ds-field')].map(
      (e) => e.className + e.textContent,
    )
  const before = rows()
  assert.ok(
    before.includes('ds-fieldReaders') && before.includes('ds-fieldRecent activity'),
  )
  await act(async () => answer.resolve(failed(rain, both)))
  assert.match(page.access().textContent, /Unverified/)
  assert.deepEqual(rows(), before)
  assert.match(
    page.row('Readers', page.access()).textContent,
    /Shown once the Space has been read\.$/,
  )
  // Nothing comes there any more if the Space was closed.
  bb.spaces.rain = () => ({ ...failed(rain, both), problem: 'Its owner closed it.' })
  await page.send('changed')
  assert.ok(!page.row('Readers', page.access()))
  assert.ok(!page.row('Recent activity', page.sharing()))
})

test('the filter has room for its button from the start', async (t) => {
  const answer = Promise.withResolvers()
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => answer.promise }, shows: 'orchard' },
  })
  await page.press('Settings')
  const action = () => page.row('Filter', page.sharing()).querySelector('.ds-action')
  assert.equal(action().textContent, 'Change filter')
  assert.equal(action().style.visibility, 'hidden')
  assert.ok(!page.button('Change filter'))
  await act(async () => answer.resolve(other()))
  assert.ok(page.button('Change filter') === action())
})

test('a Space whose names aren’t known yet isn’t said to have unknown people', async (t) => {
  const answer = Promise.withResolvers()
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => answer.promise }, shows: 'orchard' },
  })
  const says = () => page.dialog().querySelector('strong').textContent
  await page.press('Settings')
  await page.press('Manage connection')
  assert.equal(says(), 'rain · Connection rain')
  await page.press('Disconnect Space…')
  assert.equal(says(), 'rain · Connection rain')
  await act(async () => answer.resolve(failed(rain, both)))
  assert.equal(says(), 'rain · Connection rain')
  bb.spaces.rain = other
  await page.send('changed')
  assert.equal(says(), 'rain · @jo.example.org · @me.example.org')
})

test('nobody is promised an invitation that bb knows nothing of', async (t) => {
  const page = await open(t, { spaces: { green: one, rain: hangs }, shows: 'orchard' })
  await page.press('Settings')
  assert.ok(!page.button('Invite a teammate'))
})

test('a project without a section asks for no access while its Space is read', async (t) => {
  const page = await open(t, {
    ...{ spaces: { rain: hangs }, known: [rain], groups: [], shows: 'orchard' },
  })
  await page.press('Settings')
  await page.tick(2100)
  assert.match(page.row('Status', page.sharing()).textContent, /Sharing off/)
  assert.doesNotMatch(page.text(), /Ask the Space owner/)
})

test('the window with the readers closes with their list, and stays closed', async (t) => {
  let now = other
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => now() }, shows: 'orchard' },
  })
  await page.press('Settings')
  await page.press('View all')
  assert.ok(page.dialog())
  const answer = Promise.withResolvers()
  now = () => answer.promise
  await page.send('changed')
  assert.ok(!page.dialog())
  await act(async () => answer.resolve(other()))
  assert.ok(!page.dialog())
})

test('a pause that bb knows itself is said without the Space', async (t) => {
  const page = await open(t, {
    ...{ spaces: { green: one, rain: hangs }, shows: 'orchard' },
    groups: [group('garden', green), group('orchard', rain, { paused: 'section-deleted' })],
  })
  await page.press('Settings')
  const status = () => page.row('Status', page.sharing()).textContent
  assert.match(status(), /The section was deleted\. To share again/)
  await page.tick(2100)
  assert.doesNotMatch(status(), /Checking/)
  assert.match(status(), /The section was deleted\. To share again/)
})

for (const [what, answers] of [
  ['the Space', () => other()],
  ['a failure', () => failed(rain, both)],
])
  test(`“Stop sharing…” stays open when ${what} answers, and stops`, async (t) => {
    const answer = Promise.withResolvers()
    const page = await open(t, {
      ...{ spaces: { green: one, rain: () => answer.promise }, shows: 'orchard' },
    })
    await page.press('Settings')
    await page.press('Stop sharing…', page.sharing())
    const dialog = page.dialog()
    const confirm = page.button('Confirm stop sharing', dialog)
    confirm.focus()
    assert.equal(document.activeElement, confirm)
    await act(async () => answer.resolve(answers()))
    assert.ok(page.dialog() === dialog, 'the same window')
    assert.ok(document.activeElement === confirm, 'the keyboard stays where it was')
    bb.stop = () => ({ ok: true })
    await act(async () => confirm.click())
    const [method, input] = calls.findLast(
      ([name]) => name !== 'state' && name !== 'sharing',
    )
    assert.equal(method, 'stop')
    assert.equal(input.projectId, 'orchard')
  })

// Nobody clicks a tab here. Without access, Settings open by themselves.
const three = [...both, group('attic', rain)]
for (const project of ['orchard', 'attic'])
  test(`“Stop sharing…” for ${project} stays open while a Space that failed is read again`, async (t) => {
    const page = await open(t, {
      ...{ spaces: { green: one, rain: () => failed(rain, three) }, groups: three },
      shows: 'orchard',
    })
    assert.equal(page.tab(), 'Settings')
    const section = () =>
      [...document.querySelectorAll('section[aria-label="Project sharing"]')].find((e) =>
        e.textContent.includes('Shared · ' + project),
      )
    await page.press('Stop sharing…', section())
    const dialog = page.dialog()
    const answer = Promise.withResolvers()
    bb.spaces.rain = () => answer.promise
    await page.send('changed')
    await page.tick(31000)
    assert.equal(page.tab(), 'Settings')
    assert.ok(page.dialog() === dialog, 'the same window')
    await act(async () => answer.resolve(well(rain, three)))
    assert.match(page.access().textContent, /Connected/)
    assert.ok(page.dialog() === dialog, 'also when it answers')
    bb.stop = () => ({ ok: true })
    await page.press('Confirm stop sharing', dialog)
    assert.equal(calls.findLast(([name]) => name === 'stop')[1].projectId, project)
  })

let reading
// Nobody chose a project, so the panel goes by what is bound first. That can change elsewhere.
for (const [what, first, then, answers] of [
  [
    'another project stops while the Space fails',
    both,
    () => [both[1]],
    () => failed(rain, [both[1]]),
  ],
  [
    'another project starts while the Space fails',
    [both[1]],
    () => both,
    () => failed(rain, both),
  ],
  [
    'another project starts while the Space is read',
    ...[[both[1]], () => both, () => reading.promise],
  ],
  [
    'another project starts and the Space can be read',
    ...[[both[1]], () => both, () => well(rain, bb.groups)],
  ],
])
  test(`“Stop sharing…” stays open when ${what}`, async (t) => {
    reading = Promise.withResolvers()
    const page = await open(t, {
      ...{ spaces: { green: one, rain: answers }, groups: first, shows: '' },
    })
    await page.menu()
    const item = [...document.querySelectorAll('[role^=menuitem]')].find((e) =>
      e.textContent.includes('rain'),
    )
    await act(async () => item.click())
    await page.press('Settings')
    await page.press('Stop sharing…', page.sharing())
    const dialog = page.dialog()
    const confirm = page.button('Confirm stop sharing', dialog)
    confirm.focus()
    bb.groups = then()
    await page.tick(5000)
    assert.ok(page.dialog() === dialog, 'the same window')
    assert.ok(document.activeElement === confirm, 'the keyboard stays where it was')
    bb.spaces.rain = () => well(rain, bb.groups)
    await act(async () => reading.resolve(bb.spaces.rain()))
    await page.send('changed')
    assert.match(page.access().textContent, /Connected/)
    assert.ok(page.dialog() === dialog, 'also when the Space answers')
    bb.stop = () => ({ ok: true })
    await act(async () => confirm.click())
    assert.equal(calls.findLast(([name]) => name === 'stop')[1].projectId, 'orchard')
  })

for (const [what, does] of [
  ['clicked “Stop sharing…”', (button) => button.click()],
  // No browser moves the keyboard there for that.
  ['clicked beside the buttons', () => document.querySelector('.ds-intro h2').click()],
  ['only went there with the keyboard', (button) => button.focus()],
])
  test(`Settings stay when the Space answers after all, for whoever ${what}`, async (t) => {
    const page = await open(t, {
      ...{ spaces: { green: one, rain: () => failed(rain, both) }, shows: 'orchard' },
    })
    await act(async () => does(page.button('Stop sharing…', page.sharing())))
    const [dialog, focused] = [page.dialog(), document.activeElement]
    bb.spaces.rain = other
    await page.send('changed')
    assert.match(page.access().textContent, /Connected/)
    assert.equal(page.tab(), 'Settings')
    assert.ok(page.dialog() === dialog && document.activeElement === focused)
  })

test('whoever did nothing in Settings is back at Incoming when the Space answers', async (t) => {
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => failed(rain, both) }, shows: 'orchard' },
  })
  assert.equal(page.tab(), 'Settings')
  const answer = Promise.withResolvers()
  bb.spaces.rain = () => answer.promise
  await page.send('changed')
  await page.tick(31000)
  assert.equal(page.tab(), 'Settings')
  await act(async () => answer.resolve(other()))
  assert.equal(page.tab(), 'Incoming')
})

test('whoever connects their first Space begins at Incoming', async (t) => {
  const page = await open(t, { spaces: { green: one }, groups: [], known: [] })
  assert.equal(page.tab(), 'Settings')
  await page.press('Choose an existing Space')
  bb.known = [green]
  bb.groups = [group('garden', green)]
  await page.send('changed')
  assert.match(page.title(), /green/)
  assert.equal(page.tab(), 'Incoming')
})

test('whoever turns from a Space that failed to another one begins at Incoming', async (t) => {
  const page = await open(t, {
    ...{ spaces: { green: hangs, rain: () => failed(rain, both) }, shows: 'orchard' },
  })
  assert.equal(page.tab(), 'Settings')
  await page.menu()
  const item = [...document.querySelectorAll('[role^=menuitem]')].find((e) =>
    e.textContent.includes('green'),
  )
  await act(async () => item.click())
  assert.match(page.title(), /green/)
  assert.equal(page.tab(), 'Incoming')
})

test('whoever chooses another project keeps the keyboard in the same card', async (t) => {
  const page = await open(t, { spaces: { green: one, rain: other } })
  await page.press('Settings')
  const card = page.sharing()
  const choice = card.querySelector('button[aria-haspopup="menu"]')
  choice.focus()
  await act(async () =>
    choice.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    ),
  )
  const item = [...document.querySelectorAll('[role^=menuitem]')].find(
    (e) => e.textContent === 'Orchard',
  )
  await act(async () => item.click())
  await page.tick(0)
  assert.match(choice.textContent, /Orchard/)
  assert.ok(page.sharing() === card && document.activeElement === choice)
})

test('a window stays open when sharing ends in a project that nobody chose', async (t) => {
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => failed(rain, bb.groups) }, shows: 'nothing' },
  })
  // Garden is the chosen project only because it is the first one that shares.
  await page.menu()
  const item = [...document.querySelectorAll('[role^=menuitem]')].find((e) =>
    e.textContent.includes('rain'),
  )
  await act(async () => item.click())
  assert.equal(page.tab(), 'Settings')
  await page.press('Stop sharing…', page.sharing())
  const [dialog, focused] = [page.dialog(), document.activeElement]
  assert.ok(dialog.textContent.includes('Orchard'))
  const same = () => page.dialog() === dialog && document.activeElement === focused
  // Somebody stops it there in another window.
  bb.groups = [group('orchard', rain)]
  await page.tick(5000)
  assert.ok(same(), 'the same window')
  bb.spaces.rain = () => well(rain, bb.groups)
  await page.send('changed')
  assert.match(page.access().textContent, /Connected/)
  assert.ok(same(), 'also when the Space answers after all')
})

test('a card that was one of a list isn’t taken over by the project that stands alone then', async (t) => {
  // Nobody chose. Garden shares elsewhere, so only Orchard is listed while this Space fails.
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => failed(rain, both) }, shows: 'nothing' },
  })
  await page.menu()
  const item = [...document.querySelectorAll('[role^=menuitem]')].find((e) =>
    e.textContent.includes('rain'),
  )
  await act(async () => item.click())
  await page.press('Settings')
  const listed = page.sharing()
  assert.match(listed.textContent, /Orchard/)
  bb.spaces.rain = other
  await page.send('changed')
  assert.match(page.access().textContent, /Connected/)
  assert.match(page.sharing().querySelector('button[aria-haspopup]').textContent, /Garden/)
  assert.ok(page.sharing() !== listed)
})

test('“Stop sharing…” works while the Space hangs', async (t) => {
  const page = await open(t, { spaces: { green: one, rain: hangs }, shows: 'orchard' })
  await page.press('Settings')
  await page.press('Stop sharing…', page.sharing())
  bb.stop = () => ({ ok: true })
  await page.press('Confirm stop sharing', page.dialog())
  assert.equal(calls.filter(([name]) => name === 'stop').length, 1)
  bb.groups = [group('garden', green)]
  await page.send('changed')
  assert.ok(!page.button('Stop sharing…', page.sharing()))
})

test('“Manage connection” stays open and keeps the keyboard', async (t) => {
  const answer = Promise.withResolvers()
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => answer.promise }, shows: 'orchard' },
  })
  await page.press('Settings')
  const manage = page.button('Manage connection', page.access())
  manage.focus()
  await page.tick(2100)
  assert.ok(document.activeElement === manage)
  await page.press('Manage connection')
  const dialog = page.dialog()
  const disconnect = page.button('Disconnect Space…', dialog)
  disconnect.focus()
  await act(async () => answer.resolve(other()))
  assert.ok(page.dialog() === dialog)
  assert.ok(document.activeElement === disconnect)
  assert.ok(manage.isConnected, 'its button too, so that closing leads back to it')
})

test('a review ends when the account, the readers or the settings change', async (t) => {
  let now = well(rain, both)
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => now }, shows: 'orchard' },
  })
  await page.press('Settings')
  const reviews = [
    [
      'Change filter',
      () => ({ ...now, account: { ...now.account, readers: [me, jo, sam] } }),
    ],
    ['Turn on lookups…', () => ({ ...now, account: { ...now.account, writers: [me] } })],
  ]
  for (const [text, next] of reviews) {
    await page.press(text, page.sharing())
    assert.ok(page.dialog(), text)
    await page.send('updated')
    assert.ok(page.dialog(), 'the same answer changes nothing')
    now = next()
    await page.send('updated')
    assert.ok(!page.dialog(), text + ' is about what the person saw')
  }
})

test('a link into a slow Space shows that Space', async (t) => {
  const answer = Promise.withResolvers()
  const path = JSON.stringify({
    ...{ space: rain.space, repo: jo, collection: collection + '.thread', rkey: 'one' },
  })
  const page = await open(t, {
    ...{
      spaces: { green: one, rain: () => answer.promise },
      path: encodeURIComponent(path),
    },
  })
  assert.match(page.title(), /rain/)
  await page.tick(2100)
  assert.deepEqual(page.said(), ['Reading this Space…'])
  assert.doesNotMatch(page.text(), /History unavailable/)
  await act(async () => answer.resolve(other()))
  assert.match(page.title(), /rain/)
  assert.match(page.text(), /News from rain/)
})

test('of several connections to the linked Space, the answer decides', async (t) => {
  const second = { ...rain, connectionId: 'second', did: sam }
  const answers = { rain: Promise.withResolvers(), second: Promise.withResolvers() }
  const path = JSON.stringify({
    ...{ space: rain.space, repo: jo, collection: collection + '.thread', rkey: 'one' },
  })
  const page = await open(t, {
    ...{ known: [green, rain, second], path: encodeURIComponent(path) },
    spaces: {
      ...{ green: one, rain: () => answers.rain.promise },
      second: () => answers.second.promise,
    },
  })
  assert.match(page.title(), /rain/)
  await act(async () =>
    answers.rain.resolve({ ...other(), snapshot: { space: rain.space, records: [] } }),
  )
  assert.match(page.title(), /rain/)
  assert.doesNotMatch(page.text(), /News from|History unavailable/)
  await act(async () => answers.second.resolve(well(second, both)))
  assert.match(page.text(), /News from second/)
})

test('a Space that fails says so, and only there', async (t) => {
  const page = await open(t, {
    ...{ spaces: { green: one, rain: () => Promise.reject(new Error('no')) } },
    shows: 'orchard',
  })
  assert.match(page.title(), /rain/)
  await page.press('Settings')
  assert.match(page.access().textContent, /Cannot verify Space access\./)
  assert.match(page.access().textContent, /Unverified/)
  assert.ok(page.button('Stop sharing…'))
  assert.match(page.label('garden'), /^Sharing/)
  assert.match(page.label('orchard'), /^Can’t tell/)
  bb.spaces.rain = other
  await page.tick(31000)
  assert.match(page.access().textContent, /Connected/)
})

test('Spaces come and go while another one hangs', async (t) => {
  const page = await open(t, {
    ...{ spaces: { green: one, rain: hangs }, known: [rain], shows: 'orchard' },
  })
  assert.match(page.title(), /rain/)
  bb.known = [rain, green]
  await page.send('changed')
  assert.match(page.label('garden'), /^Sharing/)
  await page.menu()
  assert.equal(page.choices().filter((text) => /green|rain/.test(text)).length, 2)
  assert.equal(page.asked('rain'), 1, 'the call that hangs is still the only one')
  bb.known = [green]
  bb.groups = [group('garden', green)]
  await page.send('changed')
  assert.match(page.title(), /green/)
  assert.doesNotMatch(page.text(), /rain/)
  // The last one, removed elsewhere, so that nobody sent word.
  bb.known = []
  bb.groups = []
  await page.tick(5000)
  assert.match(page.text(), /Connect a Space/)
  assert.doesNotMatch(page.text(), /green/)
})

test('an answer that comes after its Space went away counts for nothing', async (t) => {
  const answer = Promise.withResolvers()
  const page = await open(t, { spaces: { green: one, rain: () => answer.promise } })
  bb.known = [green]
  bb.groups = [group('garden', green)]
  await page.send('changed')
  await act(async () => answer.resolve(other()))
  assert.match(page.title(), /green/)
  assert.ok(!page.hub().querySelector('h2 button'), 'one Space needs no menu')
  assert.doesNotMatch(page.text(), /rain/)
})

test('a page that opens again remembers no Spaces of before', async (t) => {
  const page = await open(t, { spaces: { green: one, rain: hangs } })
  await act(async () => page.root.render(null))
  bb.known = []
  bb.groups = []
  // What a setup that was interrupted has to say is said once, in a window that stays.
  window.sessionStorage.setItem('droidspace.pair.v1', 'old')
  bb.pair = () => ({ stage: 'expired' })
  await page.draw()
  assert.match(page.text(), /Setup expired or was interrupted/)
  assert.ok(page.dialog())
  // The call that hangs is still running, and it stays the only one.
  await act(async () => page.root.render(null))
  bb.known = [green, rain]
  bb.groups = both
  await page.draw()
  assert.match(page.text(), /News from green/)
  assert.equal(page.asked('rain'), 1)
})

test('no notice calls sharing paused while its Space is being read', async (t) => {
  const since = Date.UTC(2026, 11, 28)
  const page = await open(t, {
    spaces: { green: one, rain: hangs },
    groups: [group('garden', green), group('orchard', rain, { since })],
  })
  const notice = () => document.querySelector('.ds-notice')?.textContent
  assert.match(notice(), /Sharing was turned on for Orchard/)
  assert.doesNotMatch(notice(), /paused/)
  await page.tick(31000)
  assert.doesNotMatch(notice(), /paused/)
})

test('the windows that end sharing say what becomes of a message on its way', async (t) => {
  const page = await open(t, {
    ...{ spaces: { green: one, rain: other }, shows: 'orchard' },
    groups: [group('garden', green), group('orchard', rain, { anyProject: true })],
  })
  await page.press('Settings')
  const says =
    /remain\. A message that is still being answered won’t be shared\. One that is already being sent can still arrive\./
  for (const [path, title] of [
    [['Stop sharing…'], 'all projects in this section'],
    [['Change scope'], 'will keep sharing'],
    [['Manage connection', 'Disconnect Space…'], 'stops sharing for all projects'],
  ]) {
    for (const name of path) await page.press(name, page.dialog() ?? undefined)
    assert.ok(page.dialog().textContent.includes(title), title)
    assert.match(page.dialog().textContent, says)
    await page.press('Cancel', page.dialog())
  }
})

// Garden shared to the weather station before, and shares to the greenhouse now.
const copyIn = (target) => ({
  bindings: [
    {
      id: 'garden',
      projectId: 'garden',
      target: {
        ...{ space: target.space, repo: jo, rkey: 'one' },
        collection: collection + '.thread',
      },
    },
  ],
})
const moving = [group('garden', green)]
const now = (copy) => () => well(green, moving, copy && copyIn(green))
const earlier =
  (copy = true) =>
  () => {
    const view = well(rain, moving, copy && copyIn(rain))
    return { ...view, account: { ...view.account, readers: [me, jo, sam] } }
  }
// Each line of the open part by itself, without the sentences about other things.
const said = () =>
  [...document.querySelectorAll('.ds-visibility section > *')]
    .map((e) => e.innerHTML.replace(/<br>/g, ' / ').replace(/<[^>]*>/g, ''))
    .filter((text) => !/^(Shared section|To stop)|Inspect project/.test(text))
const heard = () => document.querySelector('#row-garden [role=img]').title
const changing = (t, spaces, more) => open(t, { spaces, groups: moving, ...more })
const out = async (page) => {
  threads = [thread('garden', 'garden', 'elsewhere')]
  await page.draw()
}
const inGreen =
  'Space · green · Owner · @me.example.org / Current readers · @me.example.org, @jo.example.org'
const inRain = `rain · Owner · @jo.example.org / Current readers · @me.example.org, @jo.example.org, ${sam}`
const missing = 'but messages can be missing from'
const goesTo = () => JSON.parse(decodeURIComponent(moved.at(-1)[1].subPath)).space

test('a thread names the connected Space that has its copy, also if its project shares to another one now', async (t) => {
  const page = await changing(t, { green: now(), rain: earlier() })
  assert.match(page.line(), /go to @jo\.example\.org\. .*Published in rain$/)
  assert.deepEqual(said(), [
    'Droidspace · Sharing · green',
    inGreen,
    'Copy in ' + inRain,
    `There is a copy of this thread in rain, ${missing} it. New messages go to green, not to that copy.`,
  ])
  assert.equal(page.label('garden'), 'Sharing · green')
  assert.match(
    heard(),
    /^Sharing on · green · 2 readers · .*, @jo\.example\.org · Published in rain$/,
  )
  await page.press('Open published copy')
  assert.equal(goesTo(), rain.space)
})

test('a thread that doesn’t share says who can read its copy, not who could read the next message', async (t) => {
  const page = await changing(t, { green: now(), rain: earlier() })
  await out(page)
  assert.match(page.line(), /^Your next message stays here\. Published in rain$/)
  assert.deepEqual(said(), [
    'Droidspace · Published · rain',
    'Current Space · ' + inRain,
    `There is a copy of this thread in rain, ${missing} it. It stays there, although sharing is off.`,
  ])
  assert.equal(page.label('garden'), 'Off · Published · rain')
  assert.match(heard(), /^Sharing off · Published in rain · 3 readers/)
})

test('a paused thread promises nothing about where new messages go', async (t) => {
  const waits = [group('garden', green, { enabled: false, paused: 'readers' })]
  const page = await changing(t, { green: () => well(green, waits), rain: earlier() })
  assert.match(page.line(), /^Sharing was paused.*Published in rain$/)
  assert.deepEqual(said(), [
    'Droidspace · Published · rain',
    'Current ' + inGreen,
    'Copy in ' + inRain,
    `There is a copy of this thread in rain, ${missing} it.`,
  ])
  assert.equal(page.label('garden'), 'Sharing paused · green')
})

test('copies in several Spaces are all named, and each can be opened', async (t) => {
  const page = await changing(t, { green: now(true), rain: earlier() })
  assert.match(page.line(), /Published in green, rain$/)
  const some = `There are copies of this thread in green and rain, ${missing} them. `
  assert.deepEqual(said().slice(1), [
    inGreen,
    'Copy in ' + inRain,
    some + 'New messages go only to green. If you stop sharing, the copies stay.',
  ])
  assert.equal(page.label('garden'), 'Sharing · Published · green')
  for (const { connectionId, space } of [green, rain]) {
    await page.press('Open copy in ' + connectionId)
    assert.equal(goesTo(), space)
  }
  await out(page)
  assert.deepEqual(said().slice(1), [
    inGreen.replace('Space ·', 'Copy in'),
    'Copy in ' + inRain,
    some + 'They stay there, although sharing is off.',
  ])
  // Neither of them is in the Space where it shares now.
  const hill = { ...rain, connectionId: 'hill', space: rain.space.replace('rain', 'hill') }
  await changing(
    t,
    {
      green: now(),
      rain: earlier(),
      hill: () =>
        well(hill, moving, {
          ...copyIn(hill),
          snapshot: { space: hill.space, records: [record('one', 'Hill')] },
        }),
    },
    { known: [green, rain, hill] },
  )
  assert.equal(
    said().at(-1),
    `There are copies of this thread in rain and hill, ${missing} them. New messages go to green, not to those copies.`,
  )
})

test('nothing says that there is no copy while a connected Space hasn’t answered', async (t) => {
  const open =
    'No copy of this thread found in green. bb can’t look into rain right now, so there can be one there.'
  const page = await changing(t, { green: now(), rain: hangs })
  // Not at once, or it would flash after each change.
  assert.deepEqual(said().slice(1), [inGreen])
  for (const wait of [2100, 40000]) {
    await page.tick(wait)
    assert.equal(said().at(-1), open)
  }
  // The same if it can't be read.
  const broken = await changing(t, { green: now(), rain: () => failed(rain, moving) })
  assert.equal(said().at(-1), open)
  bb.spaces.rain = earlier(false)
  await broken.send('changed')
  assert.equal(
    said().at(-1),
    'No copy of this thread found in green or rain. bb looked only there, so another Space can still have one.',
  )
  bb.spaces.rain = earlier()
  await broken.send('changed')
  assert.match(said().at(-1), /^There is a copy of this thread in rain/)
})

test('a Space that lacks the person’s own records can still have a copy', async (t) => {
  const partly = (target, groups) => () => {
    const view = well(target, groups)
    return { ...view, snapshot: { ...view.snapshot, ownMissing: true } }
  }
  const page = await changing(t, { green: now(), rain: partly(rain, moving) })
  assert.deepEqual(said().slice(1), [
    inGreen,
    'No copy of this thread found in green. bb can’t look into rain right now, so there can be one there.',
  ])
  // The readers of the Space are known all the same.
  await changing(t, { green: partly(green, moving), rain: earlier(false) })
  assert.deepEqual(said().slice(1), [
    inGreen,
    'No copy of this thread found in rain. bb can’t look into green right now, so there can be one there.',
  ])
  await out(page)
  await changing(t, { green: partly(green, moving), rain: earlier() })
  assert.match(
    said().at(-1),
    /^There is a copy of this thread in rain, .* bb can’t look into green right now, so there can be another/,
  )
})

test('an answer about another Space than the one that was asked is none', async (t) => {
  const page = await changing(t, {
    green: now(),
    rain: () => ({ ...well(rain, moving, copyIn(green)), snapshot: now(true)().snapshot }),
  })
  await page.tick(2100)
  assert.equal(
    said().at(-1),
    'No copy of this thread found in green. bb can’t look into rain right now, so there can be one there.',
  )
})

test('the readers are those of the Space where the thread shares, not of the first one', async (t) => {
  const here = [group('garden', rain)]
  const known = [green, rain]
  const readers = [me, jo, sam]
  for (const copy of [undefined, copyIn(rain)]) {
    const view = well(rain, here, copy)
    const answer = { ...view, account: { ...view.account, readers } }
    const spaces = { green: () => well(green, here), rain: () => answer }
    await open(t, { spaces, known, groups: here })
    assert.equal(said()[1], 'Space · ' + inRain)
    assert(!said().some((line) => line.includes(inGreen)))
  }
})

test('without any answer, a thread says which Spaces can have copies', async (t) => {
  const page = await changing(t, { green: hangs, rain: hangs })
  assert.deepEqual(said(), [])
  await page.tick(2100)
  assert.deepEqual(said(), [
    'bb can’t look into green or rain right now, so there can be copies of this thread.',
  ])
  const alone = await changing(t, { green: hangs }, { known: [green] })
  await alone.tick(2100)
  assert.deepEqual(said(), [
    'bb can’t look into green right now, so there can be a copy of this thread.',
  ])
  await changing(t, {}, { known: [], groups: [] })
  assert.deepEqual(said(), ['Earlier copies cannot be checked.'])
})

test('a copy that was found is not called the only one while a Space hasn’t answered', async (t) => {
  const page = await changing(t, { green: hangs, rain: earlier() })
  assert.match(page.line(), /^Checking who can read this\. .*Published in rain$/)
  assert.equal(page.label('garden'), 'Checking · Published · rain')
  const found = `There is a copy of this thread in rain, ${missing} it.`
  assert.equal(said().at(-1), found)
  await page.tick(2100)
  assert.equal(
    said().at(-1),
    found + ' bb can’t look into green right now, so there can be another one there.',
  )
})

test('many Spaces are counted, not listed', async (t) => {
  const more = ['a', 'b', 'c'].map((name) => ({
    ...{ connectionId: name, did: me },
    space: `at:space/${me}/${collection}/${name}`,
  }))
  const known = [green, rain, ...more]
  const spaces = { green: now(), rain: earlier(false) }
  for (const target of more) spaces[target.connectionId] = () => well(target, moving)
  await changing(t, spaces, { known })
  assert.match(
    said().at(-1),
    /^No copy of this thread found in the 5 connected Spaces\. bb/,
  )
  for (const id in spaces) spaces[id] = hangs
  const page = await changing(t, spaces, { known })
  await page.tick(2100)
  assert.match(
    said().at(-1),
    /^bb can’t look into the 5 connected Spaces right now, so there can be/,
  )
})

test('Spaces of the same name say whose they are, and two accounts in one Space count once', async (t) => {
  const namesake = {
    ...green,
    connectionId: 'other',
    space: rain.space.replace('rain', 'green'),
  }
  await changing(
    t,
    { green: now(), other: () => well(namesake, moving) },
    { known: [green, namesake] },
  )
  const text =
    /^No copy of this thread found in green \(@me\.example\.org\) or green \(@jo\.example\.org\)\./
  assert.match(said().at(-1), text)
  const second = { ...green, connectionId: 'second', did: jo }
  const twice = () => {
    const view = well(second, moving)
    return { ...view, account: { ...view.account, did: jo } }
  }
  const known = [green, second]
  await changing(t, { green: now(), second: twice }, { known })
  assert.match(
    said().at(-1),
    /^No copy of this thread found in green\. bb looked only there/,
  )
  // The other account can have shared it there too.
  const page = await changing(t, { green: now(), second: hangs }, { known })
  await page.tick(2100)
  assert.match(said().at(-1), /^bb can’t look into green right now, so there can be a copy/)
})

test('the Space where the thread shares comes first, and so does the account', async (t) => {
  const page = await changing(
    t,
    { green: now(true), rain: earlier() },
    { known: [rain, green] },
  )
  assert.match(page.line(), /Published in green, rain$/)
  // Two accounts have shared the thread to the same Space.
  const [mine, theirs] = [me, sam].map((did) => ({ ...green, connectionId: did, did }))
  const answer = (target) => () => {
    const view = well(target, [group('garden', mine)], copyIn(target))
    const [{ id, projectId, target: ref }] = view.bindings
    return {
      ...view,
      bindings: [{ id, projectId, target: { ...ref, repo: target.did } }],
      account: { ...view.account, did: target.did },
      snapshot: {
        space: target.space,
        records: [{ ...record('one', 'A copy'), repo: target.did }],
      },
    }
  }
  const both = await open(t, {
    ...{ spaces: { [sam]: answer(theirs), [me]: answer(mine) }, known: [theirs, mine] },
    groups: [group('garden', mine)],
  })
  assert.match(both.line(), /Published$/)
  await both.press('Open published copy')
  assert.equal(JSON.parse(decodeURIComponent(moved.at(-1)[1].subPath)).repo, me)
  // The account that shares hasn't answered. The other one's copy is there, and so are the
  // readers, because both are in the same Space.
  const half = await open(t, {
    ...{ spaces: { [sam]: answer(theirs), [me]: hangs }, known: [theirs, mine] },
    groups: [group('garden', mine)],
  })
  await half.tick(2100)
  assert(said().includes('Current ' + inGreen), said().join('\n'))
  assert.match(said().at(-1), /^There is a copy of this thread in green,/)
})

test('after bb was away, nothing is said about a missing answer until it has looked again', async (t) => {
  const page = await changing(t, { green: now(), rain: earlier(false) })
  const none = /^No copy of this thread found in green or rain\./
  assert.match(said().at(-1), none)
  connection = 'lost'
  await page.draw()
  assert.equal(said().at(-1), 'Earlier copies cannot be checked.')
  bb.spaces.green = bb.spaces.rain = hangs
  connection = 'connected'
  await page.draw()
  assert.doesNotMatch(said().join(), /cop(y|ies)/)
  await page.tick(31000)
  assert.match(
    said().at(-1),
    /^bb can’t look into green or rain right now, so there can be/,
  )
})

test('a thread in the section of another project says whose Space that is', async (t) => {
  const page = await open(t, {
    ...{ spaces: { green: () => well(green, [group('orchard', green)]) }, known: [green] },
    groups: [group('orchard', green)],
  })
  threads = [thread('garden', 'garden', 's-orchard')]
  await page.draw()
  assert.match(page.label('garden'), /Wrong project/)
  assert.ok(said().includes('Current ' + inGreen))
})

test('a copy in another Space doesn’t say that the thread was in the deleted section', async (t) => {
  const deleted = [group('garden', green, { enabled: false, paused: 'section-deleted' })]
  const line = async (copy, other) => {
    const page = await open(t, {
      spaces: { green: () => well(green, deleted, copy), rain: earlier(other) },
      groups: deleted,
    })
    threads = [thread('garden', 'garden', null)]
    await page.draw()
    return page.line()
  }
  assert.match(await line(copyIn(green), false), /section.*deleted/)
  assert.equal(await line({}, true), 'Your next message stays here. Published in rain')
})

// The words of a notice, as somebody sees them and as a screen reader says them.
const news = () => document.querySelector('.ds-notice article')
const spoken = () => {
  const copy = news().querySelector('p').cloneNode(true)
  copy.querySelectorAll('[aria-hidden]').forEach((e) => e.remove())
  return copy.textContent
}
const since = Date.UTC(2026, 11, 28)
const orchard = (more) => [group('orchard', rain, more)]
const notShown = () => news().querySelector('p [aria-hidden]')

test('a notice says nothing about a short wait, and keeps the place of what comes', async (t) => {
  const read = Promise.withResolvers()
  const page = await open(t, {
    ...{ spaces: { rain: () => read.promise }, known: [rain], shows: 'orchard' },
    groups: orchard({ since }),
  })
  const still = 'Who can read them is still being checked.'
  assert.equal(notShown().textContent, still)
  assert.equal(notShown().style.visibility, 'hidden')
  assert.doesNotMatch(spoken(), /Who can read|can’t/)
  await page.tick(2100)
  assert.equal(notShown(), null)
  assert.ok(spoken().includes(still))
  // Longer than usual isn't a failure.
  await page.tick(32000)
  assert.ok(spoken().includes(still))
  assert.doesNotMatch(spoken(), /paused|can’t/)
  await act(async () => read.reject(Error('no')))
  assert.match(spoken(), /^We can’t tell right now whether this is shared\. If it is, new /)
  assert.match(spoken(), /Who can read them can’t be checked right now\./)
})

test('a notice about lookups waits in the same way', async (t) => {
  const read = Promise.withResolvers()
  const page = await open(t, {
    ...{
      spaces: { rain: () => read.promise },
      known: [rain],
      shows: 'orchard',
      groups: [],
    },
    lookups: [{ projectId: 'orchard', ...rain, id: 'lookup-1', since }],
  })
  const still = 'Who can write there is still being checked.'
  assert.equal(notShown().textContent, still)
  await page.tick(2100)
  assert.ok(spoken().includes(still))
  await act(async () => read.reject(Error('no')))
  assert.match(spoken(), /Who can write there can’t be checked right now\./)
})

test('the button of a notice doesn’t change its meaning after a moment', async (t) => {
  const loosened = [{ id: 'loosened-1', at: since, from: { 'local-path': 'skip' } }]
  const policy = { secret: 'redact', 'private-address': 'share', 'local-path': 'share' }
  for (const [more, press, here] of [
    [
      { anyProject: true, opened: { id: 'opened-1', at: since } },
      'Limit to Orchard',
      'limit it here',
    ],
    [{ policy, loosened }, 'Change it back', 'change it back here'],
  ]) {
    const read = Promise.withResolvers()
    const page = await open(t, {
      ...{ spaces: { rain: () => read.promise }, known: [rain], shows: 'orchard' },
      groups: orchard(more),
    })
    const title = () => news().querySelector('strong').textContent
    const button = page.button(press, news())
    assert.ok(button, press)
    assert.equal(button.getAttribute('aria-disabled'), 'true')
    assert.ok(title().endsWith(`If you didn’t expect this, ${here}.`))
    // Too early, so nothing happens.
    await page.tick(1000)
    await page.press(press, news())
    const wrote = () => calls.filter(([m]) => !['state', 'sharing', 'unshared'].includes(m))
    assert.deepEqual(wrote(), [])
    await act(async () => read.resolve(well(rain, bb.groups)))
    assert.ok(page.button(press, news()) === button)
    assert.equal(button.getAttribute('aria-disabled'), 'false')
    assert.ok(title().endsWith(`If you didn’t expect this, ${here}.`))
    act(() => page.root.unmount())
    // If it takes longer, stopping is what works without the Space.
    const slow = await open(t, {
      ...{ spaces: { rain: hangs }, known: [rain], shows: 'orchard' },
      groups: orchard(more),
    })
    await slow.tick(2100)
    assert.equal(slow.button(press, news()), undefined)
    const stop = slow.button('Stop sharing', news())
    assert.equal(stop.getAttribute('aria-disabled'), 'false')
    assert.ok(title().endsWith('If you didn’t expect this, stop it here.'))
    act(() => slow.root.unmount())
  }
})

// The clock of the page, which the button goes by.
function clock(t) {
  let now = 100000
  t.mock.method(performance, 'now', () => now)
  return (ms) => (now += ms)
}
const widened = [
  [
    'Limit to Orchard',
    'scope',
    { anyProject: true, opened: { id: 'opened-1', at: since } },
  ],
  [
    'Change it back',
    'filter',
    {
      policy: { secret: 'redact', 'private-address': 'share', 'local-path': 'share' },
      loosened: [{ id: 'loosened-1', at: since, from: { 'local-path': 'skip' } }],
    },
  ],
]
const did = () =>
  calls
    .map(([method]) => method)
    .filter((m) => m === 'stop' || m === 'scope' || m === 'filter')

for (const [press, method, more] of widened) {
  test(`“Stop sharing” doesn’t become “${press}” under somebody’s hand`, async (t) => {
    const pass = clock(t)
    const read = Promise.withResolvers()
    const page = await open(t, {
      ...{ spaces: { rain: () => read.promise }, known: [rain], shows: 'orchard' },
      groups: orchard(more),
    })
    await page.tick(2100)
    pass(2100)
    const stop = page.button('Stop sharing', news())
    stop.focus()
    await act(async () => read.resolve(well(rain, bb.groups)))
    assert.equal(stop.textContent, 'Stop sharing')
    assert.match(news().querySelector('strong').textContent, /stop it here\.$/)
    bb.stop = () => true
    await act(async () => stop.click())
    assert.deepEqual(did(), ['stop'])
    await page.press('Close', news())
  })

  test(`“${press}” gives way if it can’t work, also under somebody’s hand`, async (t) => {
    const pass = clock(t)
    const page = await open(t, {
      ...{ spaces: { rain: hangs }, known: [rain], shows: 'orchard' },
      groups: orchard(more),
    })
    const own = page.button(press, news())
    assert.equal(own.getAttribute('aria-disabled'), 'true')
    own.focus()
    await page.tick(2100)
    assert.equal(own.textContent, 'Stop sharing')
    assert.equal(own.getAttribute('aria-disabled'), 'false')
    assert.ok(document.activeElement === own)
    pass(1100)
    bb.stop = () => true
    await act(async () => own.click())
    assert.deepEqual(did(), ['stop'])
    await page.press('Close', news())
  })

  test(`a button that has just become “${press}” ignores a press`, async (t) => {
    const pass = clock(t)
    const read = Promise.withResolvers()
    const page = await open(t, {
      ...{ spaces: { rain: () => read.promise }, known: [rain], shows: 'orchard' },
      groups: orchard(more),
    })
    await page.tick(2100)
    const stop = page.button('Stop sharing', news())
    stop.focus()
    await act(async () => read.resolve(well(rain, bb.groups)))
    // Once nobody is on it, it says what is right now.
    await act(async () => stop.blur())
    const own = page.button(press, news())
    assert.ok(own === stop)
    assert.match(
      news().querySelector('strong').textContent,
      /(limit it|change it back) here\.$/,
    )
    pass(900)
    await act(async () => own.click())
    assert.deepEqual(did(), [])
    pass(200)
    bb[method] = () => true
    await act(async () => own.click())
    assert.deepEqual(did(), [method])
    await page.press('Close', news())
  })

  test(`“${press}” doesn’t become “Stop sharing” under somebody’s hand`, async (t) => {
    const pass = clock(t)
    const page = await open(t, {
      ...{ spaces: { rain: () => well(rain, bb.groups) }, known: [rain], shows: 'orchard' },
      groups: orchard(more),
    })
    const own = page.button(press, news())
    own.focus()
    bb.spaces.rain = () => Promise.reject(Error('no'))
    await page.tick(31000)
    assert.equal(own.textContent, press)
    await act(async () => own.blur())
    assert.equal(own.textContent, 'Stop sharing')
    await act(async () => own.click())
    assert.deepEqual(did(), [])
    pass(1100)
    bb.stop = () => true
    await act(async () => own.click())
    assert.deepEqual(did(), ['stop'])
    await page.press('Close', news())
  })
}

test('new readers are named once their names are known', async (t) => {
  const read = Promise.withResolvers()
  const joined = [{ id: 'joined-1', at: since, readers: [jo] }]
  const page = await open(t, {
    ...{ spaces: { rain: () => read.promise }, known: [rain], shows: 'orchard' },
    groups: orchard({ joined }),
  })
  const title = () => news().querySelector('strong').textContent
  assert.match(title(), /^New readers were confirmed for Orchard on December 28, /)
  await page.tick(2100)
  assert.match(title(), /^New readers were confirmed for Orchard on December 28, /)
  await act(async () => read.reject(Error('no')))
  assert.ok(title().startsWith('New readers were confirmed for Orchard: ' + jo))
  bb.spaces.rain = other
  await page.send('changed')
  assert.ok(title().startsWith('New readers were confirmed for Orchard: @jo.example.org'))
})

test('a server that is silent isn’t a question of the account', async (t) => {
  const silent = () => ({ ...failed(rain, both), silent: true })
  const page = await open(t, { spaces: { green: one, rain: silent }, shows: 'orchard' })
  await page.press('Settings')
  const says = (name, at) =>
    [...page.row(name, at).querySelectorAll('.ds-value :is(strong, small)')]
      .map((e) => e.textContent)
      .slice(0, 2)
  assert.equal(page.access().querySelector('.ds-pill').textContent, 'Not reachable')
  assert.deepEqual(says('Account', page.access()), [
    'This Space can’t be reached right now.',
    'Droidspace keeps trying. You can stop sharing and disconnect meanwhile.',
  ])
  assert.deepEqual(says('Status', page.sharing()), [
    'Can’t tell whether this is shared',
    'The Space can’t be reached. New messages may be shared.',
  ])
  assert.doesNotMatch(page.text(), /Check (your|the) account|Unverified|Cannot verify/)
  assert.ok(page.button('Manage connection', page.access()))
  assert.ok(page.button('Stop sharing…', page.sharing()))
  for (const tab of ['Incoming', 'History']) {
    await page.press(tab)
    const said = [...page.hub().querySelectorAll('.ds-page p[role=status]')]
    assert.deepEqual(
      said.map((p) => p.textContent),
      ['This Space can’t be reached right now. Droidspace keeps trying.'],
      tab,
    )
  }
  await page.menu()
  const choice = page.choices().find((text) => text.includes('rain'))
  assert.match(choice, /Can’t be reached$/)
  assert.doesNotMatch(choice, /unavailable/)
})
