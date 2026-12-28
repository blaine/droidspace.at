import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import test from 'node:test'
import assert from 'node:assert/strict'

const me = 'did:web:me.invalid'
const [leo, jo] = ['leo', 'jo'].map((name) => `did:web:${name}.invalid`)
const space = 'at:space/did:web:owner.invalid/at.droidspace.project/lab'
const account = { did: me, space, readers: [jo, leo, me], writers: [me], writer: true }
const handles = { [me]: '@me.example.org', [leo]: 'Leo', [jo]: 'Jo' }
const on = (more = {}) => ({
  projectId: 'garden',
  space,
  did: me,
  name: 'Shared · Garden · a1b2c3',
  sectionId: 'shared',
  enabled: true,
  note: '',
  ...more,
})
const view = (more = {}) => ({
  status: 'connected',
  target: { space, did: me, connectionId: 'local' },
  account,
  handles,
  snapshot: { space, records: [] },
  bindings: [],
  groups: [on()],
  lookups: [],
  ...more,
})
const lost = { status: 'unavailable', account: null, snapshot: null }
const thread = (id, sectionId, parentThreadId = null, projectId = 'garden') => ({
  ...{ id, sectionId, parentThreadId, projectId },
})

const dom = new JSDOM('<div id="root"></div>', { url: 'https://team.getbb.app' })
globalThis.window = dom.window
globalThis.document = window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { createRoot } = await import('react-dom/client')
let threads, answers, connection
const calls = []
let drawn = 0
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
    useBbContext: () => ({ projectId: 'garden' }),
    useBbNavigate: () => ({
      toThread() {},
      toPluginPanel: (...to) => calls.push(to),
    }),
    experimental_Icon: ({ name }) => React.createElement('i', { 'data-icon': name }),
    experimental_useSidebarThreads: () => ({
      threads: (drawn++, threads),
      projects: [
        { id: 'garden', name: 'Garden' },
        { id: 'orchard', name: 'Orchard' },
      ],
    }),
    useRpc: () => ({
      call: async (method) => {
        calls.push(method)
        const value = await answers[method]()
        if (value instanceof Error) throw value
        return value
      },
    }),
  },
}
const { default: install } = await import('./dist/app.js')

// What bb itself has stored, without the Space's answer.
const stored = (groups, lookups = []) => ({
  groups: groups.map(({ paused, ...g }) => ({
    ...g,
    enabled: false,
    ...(paused?.startsWith('section-') && { paused }),
  })),
  lookups,
})
async function open(
  t,
  { state, sharing, rows, id = 't', panel = false, now = Date.UTC(2026, 11, 25) },
) {
  t.mock.timers.reset()
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
  window.localStorage.clear()
  calls.length = 0
  connection = 'connected'
  threads = rows ?? [thread('t', 'shared')]
  answers = { state: () => state, sharing: () => sharing ?? stored(state.groups) }
  const slots = {}
  install({ slots: new Proxy({}, { get: (_, k) => (slot) => (slots[k] = slot) }) })
  const metadata = slots.experimental_threadRowMetadata
  const Row = () => {
    const data = metadata.useData({ threads })
    const row = threads.find((other) => other.id === id) ?? thread(id, null)
    return React.createElement(metadata.component, { thread: row, data })
  }
  const props = { projectId: 'garden', threadId: id }
  const segment = slots.experimental_threadContextSegment
  const draw = () =>
    React.createElement(
      React.Fragment,
      null,
      ...[
        [slots.experimental_threadHeaderRow.component, props],
        [Row, {}],
        [segment.summary, { ...props, isExpanded: true, onToggle() {} }],
        [segment.details, { ...props, isExpanded: true, onToggle() {} }],
        ...(panel ? [[slots.navPanel.component, { subPath: '' }]] : []),
      ].map(([type, more], key) => React.createElement(type, { key, ...more })),
    )
  const root = createRoot(document.querySelector('#root'))
  const render = () => act(async () => root.render(draw()))
  await render()
  let mounted = true
  const close = () => {
    if (mounted) act(() => root.unmount())
    mounted = false
  }
  t.after(close)
  const text = (selector) => document.querySelector(selector)?.textContent ?? ''
  return {
    render,
    close,
    says: () => text('summary'),
    details: () => text('.ds-visibility section'),
    hub: () => document.querySelector('.ds-hub'),
    row: () => {
      const el = document.querySelector('span[role=img]')
      return [el.textContent, el.getAttribute('aria-label')]
    },
    segment: () => {
      const el = document.querySelector('button[aria-expanded]')
      return [el.textContent, el.getAttribute('aria-label')]
    },
    tick: (ms) => act(async () => t.mock.timers.tick(ms)),
    send: (name) => act(async () => channels[name].forEach((fn) => fn())),
  }
}
const stays = /^Your next message stays here\./
const paused = /^Sharing is paused: your next message stays here\./
const pausedThen =
  /^Sharing was paused when we last checked\. Your next message stays here unless that has changed\./
const last =
  / To be sure that your next message isn’t shared, move this thread to a section that doesn’t share\.$/
const unsure = /^We can’t tell right now\. Your next message may be shared\./
const sure = /To be sure that it isn’t, move this thread to a section that doesn’t share\.$/

test('a thread that shares says to whom, and what can still stop it', async (t) => {
  const page = await open(t, { state: view() })
  assert.equal(
    page.says(),
    'Your next message and the answer go to Jo and Leo. Unless a check or your filter stops it.',
  )
  assert.match(
    page.details(),
    /To stop, move this thread to a section that doesn’t share, or choose “Stop sharing…” in Droidspace\. A write/,
  )
  assert.deepEqual(page.segment(), ['Sharing · lab', 'Sharing on · lab'])
  assert.match(page.row()[0], /^Sharing · lab$/)
  assert.match(page.row()[1], /^Sharing on · lab/)
  page.close()

  const alone = { ...account, readers: [me] }
  const only = await open(t, { state: view({ account: alone }) })
  assert.match(only.says(), /^Your next message and the answer go to this Space\. Only you/)
  only.close()

  const many = [me, leo, jo, ...[1, 2, 3, 4, 5].map((n) => `did:web:r${n}.invalid`)]
  const crowd = await open(t, { state: view({ account: { ...account, readers: many } }) })
  assert.match(
    crowd.says(),
    /go to (did:web:r\d\.invalid, ){3}did:web:r4\.invalid and 3 others\./,
  )
  crowd.close()

  const child = await open(t, {
    state: view(),
    rows: [thread('t', null, 'root'), thread('root', 'shared')],
  })
  assert.match(
    child.says(),
    /go to Jo and Leo\..*This thread shares through a parent thread\./,
  )
})

test('where nothing is turned on, it stays here for certain, whatever the Spaces do', async (t) => {
  const never = new Promise(() => {})
  for (const [state, sharing, rows] of [
    [view({ groups: [] })],
    [view({ ...lost, groups: [] })],
    [never, stored([])],
    [Error('offline'), stored([])],
    // On for the project, but not for this thread.
    [never, stored([on()]), [thread('t', 'other')]],
    [never, stored([on()]), [thread('t', null)]],
    [view(lost), undefined, [{ ...thread('t', 'shared'), isArchived: true }]],
  ]) {
    const page = await open(t, { state, sharing, rows })
    assert.match(page.says(), stays)
    assert.match(page.row()[0], /^Off/)
    assert.match(page.row()[1], /^Sharing off/)
    page.close()
  }
  const elsewhere = on({ projectId: 'orchard' })
  const page = await open(t, { state: view({ groups: [elsewhere] }) })
  assert.match(page.says(), /^Your next message stays here\. .*another project/)
})

// Only the Space knows how these end, so the line can be old.
for (const [name, state, reason] of [
  [
    'the readers changed',
    view({ groups: [on({ enabled: false, paused: 'readers' })] }),
    'The people who can read this changed. Sharing starts again by itself when exactly the same people as before can read it. To share with the people who can read it now, stop sharing and create a new shared section.',
  ],
  [
    'the account can’t write',
    view({ groups: [on({ enabled: false, paused: 'writer' })] }),
    'This account can’t write to the Space now. Sharing starts again by itself when the owner of the Space gives write access back.',
  ],
  [
    'the Space stopped',
    view({ ...lost, problem: 'It stopped.', groups: [on({ enabled: false })] }),
    'Nobody can read this Space now, because its owner shared too much. Only its owner can change that, and then sharing starts again by itself.',
  ],
]) {
  test(`a pause that only the Space knows promises nothing: ${name}`, async (t) => {
    const page = await open(t, { state, panel: true })
    assert.match(page.says(), pausedThen)
    assert.match(page.says(), last)
    assert.ok(page.says().includes(reason), page.says())
    // It ends, and the next message would be shared. Nobody tells bb.
    answers.state = () => view()
    await page.tick(29000)
    assert.match(page.says(), pausedThen)
    assert.match(page.row()[0], /^Sharing paused/)
    for (const [, heard] of [page.row(), page.segment()])
      assert.match(heard, /^Sharing paused when last checked/)
    await act(async () =>
      [...page.hub().querySelectorAll('button')]
        .find((b) => b.textContent === 'Settings')
        .click(),
    )
    const settings = page.hub().textContent
    assert.match(settings, /Sharing paused when we last checked/)
    assert.ok(settings.includes(reason), settings)
    assert.doesNotMatch(settings, /To be sure that your next message/)
    await page.tick(1000)
    assert.match(page.says(), /go to Jo and Leo/)
  })
}

test('a pause that bb knows itself has its reason, and what ends it', async (t) => {
  for (const [state, reason] of [
    [
      view({ groups: [on({ enabled: false, paused: 'section-renamed' })] }),
      /The section was renamed\. Sharing starts again by itself when it is called “Shared · Garden · a1b2c3” again\.$/,
    ],
    // bb knows this one itself.
    [
      view({ ...lost, groups: [on({ enabled: false, paused: 'section-renamed' })] }),
      /The section was renamed\./,
    ],
  ]) {
    const page = await open(t, { state })
    assert.match(page.says(), paused)
    assert.match(page.says(), reason)
    assert.doesNotMatch(page.says(), /you confirmed|may be shared/)
    assert.match(page.row()[0], /^Sharing paused/)
    assert.match(page.row()[1], /^Sharing paused(?! when)/)
    assert.match(page.segment()[1], /^Sharing paused(?! when)/)
    page.close()
  }
})

test('a thread whose section was deleted says so, and that nothing brings it back', async (t) => {
  const target = {
    space,
    repo: me,
    collection: 'at.droidspace.project.thread',
    rkey: 'copy',
  }
  const groups = [on({ enabled: false, paused: 'section-deleted' })]
  const value = { title: 'Pump', createdAt: '2026-01-01T00:00:00Z' }
  const state = view({
    groups,
    snapshot: { space, records: [{ ...target, value }] },
    bindings: [{ id: 't', projectId: 'garden', target }],
  })
  const page = await open(t, { state, rows: [thread('t', null)] })
  assert.match(page.says(), stays)
  assert.match(
    page.says(),
    /The section that shared this thread was deleted\. Sharing doesn’t start again by itself\. To share again, stop sharing in Settings, create a new shared section and move this thread there\./,
  )
  page.close()
  // Never shared, as far as anybody can tell.
  const other = await open(t, {
    state: { ...state, bindings: [] },
    rows: [thread('t', null)],
  })
  assert.match(other.says(), stays)
  assert.doesNotMatch(other.says(), /deleted/)
})

test('if nobody can tell, it says why, and how to be sure', async (t) => {
  const cases = [
    [{ state: view(lost) }, /The Space can’t be reached\./],
    [{ state: Error('x'), sharing: stored([on()]) }, /Droidspace didn’t answer\./],
    [
      { state: view(), rows: [thread('t', null, 'gone')] },
      /This thread may share through a parent thread, and bb doesn’t show that one here\./,
    ],
    [{ state: view({ groups: [on({ enabled: false })] }) }, /A setting is being changed\./],
  ]
  for (const [setup, cause] of cases) {
    const page = await open(t, setup)
    assert.match(page.says(), unsure)
    assert.match(page.says(), cause)
    assert.match(page.says(), sure)
    assert.match(page.row()[0], /^Can’t tell/)
    assert.match(page.row()[1], /^Can’t tell whether this is shared/)
    page.close()
  }
  const page = await open(t, { state: view() })
  connection = 'offline'
  await page.render()
  assert.match(page.says(), unsure)
  assert.match(page.says(), /This page has lost its connection to bb\./)
  assert.match(page.says(), sure)
})

test('reading is not a problem until it takes long, and a late answer counts', async (t) => {
  const first = Promise.withResolvers()
  const page = await open(t, { state: first.promise, sharing: stored([on()]), panel: true })
  assert.equal(
    page.says(),
    'Checking who can read this. Until that’s done, your next message may be shared.',
  )
  assert.equal(page.row()[0].split(' · ')[0], 'Checking')
  assert.match(page.row()[1], /^Checking whether this is shared/)
  assert.equal(page.hub(), null, 'the panel doesn’t flash')
  await page.tick(29000)
  assert.match(page.says(), /^Checking/)
  await page.tick(2000)
  assert.match(page.says(), unsure)
  assert.match(page.says(), /Droidspace is still reading the Space\./)
  assert.equal(
    page.hub().querySelector('[role=status]').textContent,
    'Still reading your Spaces. This has taken more than 30 seconds. They appear here when it’s done.',
  )
  await page.tick(10000)
  assert.equal(calls.filter((name) => name === 'state').length, 1)
  await act(async () => first.resolve(view()))
  assert.match(page.says(), /go to Jo and Leo/)
  assert.ok(page.hub().querySelector('nav[aria-label="Droidspace"]'))

  // The next read of a slow Space gets more time before the panel goes blank.
  const second = Promise.withResolvers()
  answers.state = () => second.promise
  await page.tick(30000)
  await page.tick(60000)
  assert.match(page.says(), /go to Jo and Leo/)
  await page.tick(25000)
  assert.match(page.says(), unsure)
  await act(async () => second.resolve(view()))
  assert.match(page.says(), /go to Jo and Leo/)
})

test('an answer from before a change does not count', async (t) => {
  const first = Promise.withResolvers()
  const page = await open(t, { state: first.promise, sharing: stored([on()]) })
  await page.tick(31000)
  await page.send('changed')
  assert.match(page.says(), /^Checking/)
  const second = Promise.withResolvers()
  answers.state = () => second.promise
  await act(async () => first.resolve(view()))
  assert.match(page.says(), /^Checking/)
  // It still says so if the read after the change takes long.
  await page.tick(31000)
  assert.match(page.says(), unsure)
  await act(async () =>
    second.resolve(view({ groups: [on({ enabled: false, paused: 'readers' })] })),
  )
  assert.match(page.says(), pausedThen)
})

test('several short reads that count for nothing are not told as a new wait', async (t) => {
  const reads = [0, 1].map(() => Promise.withResolvers())
  const page = await open(t, { state: reads[0].promise, sharing: stored([on()]) })
  answers.state = () => reads[1].promise
  await page.tick(20000)
  await page.send('changed')
  await act(async () => reads[0].resolve(view()))
  assert.equal(calls.filter((name) => name === 'state').length, 2)
  await page.tick(9000)
  assert.match(page.says(), /^Checking/)
  await page.tick(2000)
  assert.match(page.says(), unsure)
  await act(async () => reads[1].resolve(view()))
  assert.match(page.says(), /go to Jo and Leo/)
})

test('a lost connection to bb empties the panel after 30 seconds, not at once', async (t) => {
  const page = await open(t, { state: view(), panel: true })
  const tabs = () => page.hub()?.querySelector('nav[aria-label="Droidspace"]') ?? null
  const nav = tabs()
  assert.ok(nav)
  const link = async (next) => {
    connection = next
    await page.render()
  }
  await link('offline')
  assert.match(page.says(), unsure)
  assert.ok(tabs() === nav, 'nothing is redrawn, so no text or focus is lost')
  await page.tick(20000)
  const read = Promise.withResolvers()
  answers.state = () => read.promise
  await link('connected')
  assert.match(page.says(), /^Checking/, 'what was read before promises nothing')
  assert.ok(tabs() === nav)
  // Coming and going gives old data no more time.
  await link('offline')
  await link('connected')
  await page.tick(9000)
  assert.ok(tabs() === nav)
  await page.tick(2000)
  assert.ok(!tabs())
  await act(async () => read.resolve(view()))
  assert.match(page.says(), /go to Jo and Leo/)
  assert.ok(tabs())
  // Another account or audience is no matter of time.
  await link('offline')
  await link('connected')
  await page.send('changed')
  await page.tick(0)
  answers.state = () => new Promise(() => {})
  await page.send('changed')
  assert.ok(!tabs())
})

test('a setting that changed shows at once, also while the Space is slow', async (t) => {
  const page = await open(t, { state: view(), panel: true })
  const press = (text) =>
    act(async () =>
      [...page.hub().querySelectorAll('button')]
        .find((b) => b.textContent === text)
        .click(),
    )
  await press('Settings')
  assert.match(page.hub().textContent, /Automatic sharing on/)
  const read = Promise.withResolvers()
  answers.state = () => read.promise
  answers.sharing = () => stored([])
  await page.send('updated')
  assert.match(page.says(), stays)
  assert.match(page.hub().textContent, /Create shared section/)
  assert.doesNotMatch(page.hub().textContent, /Automatic sharing on/)
  // Turned on again: only the Space can say that it really is shared.
  answers.sharing = () => stored([on({ sectionId: 'other' })])
  await page.send('updated')
  assert.doesNotMatch(page.hub().textContent, /Automatic sharing on|Create shared section/)
  threads = [thread('t', 'other')]
  await page.render()
  assert.match(page.says(), unsure)
  assert.match(page.says(), /A setting is being changed\./)
  // The section got its old name back, but the last answer is from before.
  answers.sharing = () => stored([on({ paused: 'section-renamed' })])
  threads = [thread('t', 'shared')]
  await page.send('updated')
  assert.match(page.says(), paused)
  assert.match(page.hub().textContent, /Sharing paused/)
})

test('“stays here” ends within seconds when the section has its name back', async (t) => {
  const renamed = on({ enabled: false, paused: 'section-renamed' })
  const page = await open(t, { state: view({ groups: [renamed] }) })
  assert.match(page.says(), paused)
  const before = drawn
  await page.tick(5000)
  assert.equal(calls.filter((name) => name === 'sharing').length, 2)
  assert.equal(drawn, before, 'the same answer draws nothing again')
  // bb tells nobody that a section was renamed. The Space's answer comes later.
  answers.sharing = () => stored([on()])
  await page.tick(5000)
  assert.match(page.says(), unsure)
  assert.equal(calls.filter((name) => name === 'state').length, 1)
  answers.state = () => view()
  await page.tick(20000)
  assert.match(page.says(), /go to Jo and Leo/)
})

test('the notice and its stop button wait for no Space', async (t) => {
  const never = new Promise(() => {})
  const since = Date.UTC(2026, 11, 24)
  const sharing = stored([on({ since })])
  const page = await open(t, { state: never, sharing, panel: true })
  const notice = () => document.querySelector('.ds-notice')
  assert.match(notice().textContent, /Sharing was turned on for Garden/)
  assert.match(notice().textContent, /Who can read them can’t be checked right now/)
  answers.stop = () => true
  const stop = [...notice().querySelectorAll('button')].find(
    (b) => b.textContent === 'Stop sharing',
  )
  await act(async () => stop.click())
  assert.equal(calls.at(-1), 'stop')
  assert.match(notice().textContent, /^Sharing stopped for Garden/)
  answers.sharing = () => stored([])
  await page.send('changed')
  assert.match(notice().textContent, /^Sharing stopped for Garden/)
  assert.match(page.says(), stays)
  await act(async () => notice().querySelector('button').click())
  assert.equal(notice(), null)
})

test('a thread of another project says that its section was opened', async (t) => {
  // Local time, as people read it.
  const at = new Date(2026, 11, 25, 14, 32).getTime()
  const open_ = { projectId: 'orchard', anyProject: true, opened: { id: 'opened-1', at } }
  const clean = (text) => text.replaceAll(/\s/g, ' ')
  const now = ' New since today at 2:32 PM.'
  const more =
    'Since today at 2:32 PM, threads of other projects in this section share too.'
  const look = () =>
    [...document.querySelectorAll('.ds-visibility button')].find(
      (b) => b.textContent === 'Look at this change',
    )
  const press = (text) =>
    act(async () =>
      [...document.querySelectorAll('.ds-hub button')]
        .find((b) => b.textContent === text)
        .click(),
    )
  const state = view({ groups: [on(open_)] })
  const page = await open(t, { state, panel: true, now: at + 3600_000 })
  assert.equal(
    clean(page.says()),
    'Your next message and the answer go to Jo and Leo. Unless a check or your filter stops it.' +
      now,
  )
  assert.ok(clean(page.details()).includes(more))
  await act(async () => look().click())
  assert.deepEqual(calls.at(-1), ['droidspace', { subPath: '' }])
  assert.doesNotMatch(page.row().join() + page.segment().join(), /New|Since/)
  // Until this browser closes the notice.
  await press('Keep it')
  assert.doesNotMatch(page.says() + page.details(), /[Ss]ince/)
  assert.ok(!look())
  page.close()

  const child = [thread('t', null, 'root'), thread('root', 'shared')]
  const parent = await open(t, { state, rows: child, now: at + 3600_000 })
  assert.ok(clean(parent.says()).endsWith('shares through a parent thread.' + now))
  parent.close()

  // The first notice is still open. It covers this too.
  const first = view({ groups: [on({ ...open_, since: at - 1 })] })
  const both = await open(t, { state: first, panel: true, now: at + 3600_000 })
  assert.ok(clean(both.says()).endsWith(now))
  await press('Keep it on')
  assert.doesNotMatch(both.says(), /New since/)
  both.close()

  const later = await open(t, { state, now: at + 86400_000 })
  assert.match(clean(later.says()), / New since December 25, 2026 at 2:32 PM\.$/)
  assert.match(clean(later.details()), /Since December 25, 2026 at 2:32 PM, threads of/)
  later.close()

  for (const [groups, name] of [
    [[on({ ...open_, projectId: 'garden' })], 'the section’s own project'],
    [[on({ ...open_, enabled: false, paused: 'readers' })], 'paused'],
    [[on({ ...open_, opened: undefined })], 'open since before this was recorded'],
    [[on({ ...open_, anyProject: false, opened: undefined })], 'limited again'],
  ]) {
    const other = await open(t, { state: view({ groups }), now: at + 3600_000 })
    assert.doesNotMatch(other.says(), /New since/, name)
    assert.ok(!look(), name)
    other.close()
  }
  // A filter changes nothing about whom the message reaches.
  const loosened = [{ id: 'loosened-1', at, from: { 'local-path': 'skip' } }]
  const filter = view({ groups: [on({ ...open_, opened: undefined, loosened })] })
  const quiet = await open(t, { state: filter, now: at + 3600_000 })
  assert.doesNotMatch(quiet.says() + quiet.details(), /[Ss]ince/)
})

test('a reader without a name is named by the account ID', async (t) => {
  const nameless = { ...handles, [leo]: '' }
  const page = await open(t, { state: view({ handles: nameless }) })
  assert.match(
    page.says(),
    /^Your next message and the answer go to Jo and did:web:leo\.invalid\./,
  )
  assert.match(
    page.details(),
    /Current readers · Jo, did:web:leo\.invalid, @me\.example\.org/,
  )
  assert.match(page.details(), /Owner · did:web:owner\.invalid/)
  assert.match(page.row()[1], /3 readers · Jo, did:web:leo\.invalid, @me/)
  page.close()
  // A name can't pass for another account's ID.
  const false_ = { ...handles, [leo]: '@did:web:jo.invalid' }
  const liar = await open(t, { state: view({ handles: false_ }) })
  assert.match(liar.says(), /go to Jo and did:web:leo\.invalid\./)
  liar.close()
  // Nobody has a name. Too many are counted, but not whoever has no name.
  const none = await open(t, { state: view({ handles: {} }) })
  assert.match(none.says(), /go to did:web:jo\.invalid and did:web:leo\.invalid\./)
  none.close()
  const known = [1, 2, 3, 4].map((n) => `did:web:r${n}.invalid`)
  const readers = [me, leo, ...known, 'did:web:stranger.invalid']
  const named = Object.fromEntries(known.map((id, i) => [id, '@r' + (i + 1)]))
  const crowd = await open(t, {
    state: view({ account: { ...account, readers }, handles: { ...handles, ...named } }),
  })
  assert.match(
    crowd.says(),
    /go to Leo, @r1, @r2, did:web:stranger\.invalid and 2 others\./,
  )
})

test('it says that sharing is paused, not the thread', async (t) => {
  const target = {
    space,
    repo: me,
    collection: 'at.droidspace.project.thread',
    rkey: 'copy',
  }
  const value = { title: 'Pump', createdAt: '2026-01-01T00:00:00Z' }
  const page = await open(t, {
    state: view({
      groups: [on({ enabled: false, paused: 'readers' })],
      snapshot: { space, records: [{ ...target, value }] },
      bindings: [{ id: 't', projectId: 'garden', target }],
    }),
  })
  assert.match(page.details(), /Droidspace · Published · Sharing paused · lab/)
  assert.equal(page.segment()[0], 'Sharing paused')
  assert.match(page.row()[0], /^Sharing paused · Published/)
  for (const said of [page.says(), page.details(), ...page.row(), ...page.segment()])
    assert.doesNotMatch(said, /Paused/, said)
})
