import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import test from 'node:test'
import assert from 'node:assert/strict'

const me = 'did:web:me.invalid'
const leo = 'did:web:leo.invalid'
const space = 'at:space/did:web:owner.invalid/at.droidspace.project/lab'
const target = { space, did: me, connectionId: 'local' }
const now = new Date(2026, 11, 25, 16, 0)
const at = (hour, day = 25) => new Date(2026, 11, day, hour, 32).getTime()
const account = { did: me, space, readers: [leo, me], writers: [leo, me], writer: true }
const connected = {
  status: 'connected',
  target,
  account,
  handles: { [me]: '@me.example.org', [leo]: '@leo.example.org' },
  snapshot: { space, records: [] },
  bindings: [],
  groups: [],
  lookups: [],
}
const sharing = (more = {}) => ({
  projectId: 'garden',
  space,
  did: me,
  name: 'Shared · Garden · a1b2c3',
  sectionId: 'section-1',
  enabled: true,
  note: '',
  since: at(14),
  ...more,
})
const looking = (more = {}) => ({
  projectId: 'garden',
  ...target,
  id: 'lookup-1',
  since: at(14),
  ...more,
})

// The real bundle, once. Each test mounts it as a fresh page of one browser.
const dom = new JSDOM('<div id="root"></div>', { url: 'https://team.getbb.app' })
globalThis.window = dom.window
globalThis.document = window.document
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true
}
window.HTMLDialogElement.prototype.close = function () {
  this.open = false
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { createRoot } = await import('react-dom/client')
let answer = async () => true
let state = connected
let ended = []
const opens = []
const requests = []
const changed = new Set()
globalThis.__bbPluginRuntime = {
  reactDom: await import('react-dom'),
  radixDropdownMenu: await import('@radix-ui/react-dropdown-menu'),
  react: React,
  jsxRuntime,
  pluginSdkApp: {
    definePluginApp: (f) => f,
    useRealtimeConnectionState: () => 'connected',
    useRealtime: (name, fn) =>
      React.useEffect(() => {
        if (name !== 'changed') return
        changed.add(fn)
        return () => changed.delete(fn)
      }, [fn, name]),
    useBbContext: () => ({ projectId: 'garden' }),
    useBbNavigate: () => ({
      toThread() {},
      toPluginPanel: (...to) => opens.push(to),
    }),
    experimental_Icon: () => null,
    experimental_useSidebarThreads: () => ({
      threads: [],
      projects: [
        { id: 'garden', name: 'Garden' },
        { id: 'orchard', name: 'Orchard' },
      ],
    }),
    useRpc: () => ({
      call: async (method, input) => {
        requests.push({ method, input })
        if (method === 'state') return state
        // What is turned on comes on its own, without a Space.
        const spaces = state.spaces ?? [state]
        if (method === 'sharing')
          return {
            groups: spaces.flatMap((s) => s.groups),
            lookups: spaces.flatMap((s) => s.lookups ?? []),
            ended,
          }
        return answer(method, input)
      },
    }),
  },
}
const { default: install } = await import('./dist/app.js')

const button = (text, within = document) =>
  [...within.querySelectorAll('button')].find((b) => b.textContent === text)
const click = (el) => act(async () => el.click())
const notice = () => document.querySelector('.ds-notice')
const refresh = (next = state) =>
  act(async () => {
    state = next
    for (const fn of changed) fn()
  })
const writes = () => requests.filter((r) => !['state', 'sharing'].includes(r.method))
async function open(t, next, { storage = 'empty', past = [] } = {}) {
  t.mock.timers.reset()
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
  if (storage === 'empty') window.localStorage.clear()
  requests.length = 0
  answer = async () => true
  state = next
  ended = past
  opens.length = 0
  // A new load of the page: only what the browser stored is left.
  const slots = {}
  install({ slots: new Proxy({}, { get: (_, k) => (slot) => (slots[k] = slot) }) })
  let badge
  const Panel = slots.navPanel.component
  const Badge = () => ((badge = slots.navPanel.experimental_useBadge()), null)
  const root = createRoot(document.querySelector('#root'))
  await act(async () =>
    root.render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(Panel, { subPath: '' }),
        React.createElement(Badge),
      ),
    ),
  )
  let mounted = true
  const close = () => {
    if (mounted) act(() => root.unmount())
    mounted = false
  }
  t.after(close)
  return { close, badge: () => badge }
}

test('sharing that this browser didn’t turn on is told once, above the tabs', async (t) => {
  const page = await open(t, { ...connected, groups: [sharing()] })
  const text = notice().textContent
  assert.match(text, /Sharing was turned on for Garden, today at \S*2:32/)
  assert.match(text, /If you didn’t expect this, stop it here\./)
  assert.match(text, /“Shared · Garden · a1b2c3” go to the Space lab/)
  assert.match(
    text,
    /You and @leo\.example\.org can read them now\. Everybody who is added later can too/,
  )
  assert.match(text, /What was shared stays there/)
  // Nobody can know who did it.
  assert.doesNotMatch(text, /agent|browser|somebody|someone/i)
  const tabs = document.querySelector('nav[aria-label="Droidspace"]')
  assert.ok(
    notice().compareDocumentPosition(tabs) & window.Node.DOCUMENT_POSITION_FOLLOWING,
  )
  assert.deepEqual(page.badge(), { label: 'Sharing was turned on for Garden' })
  for (const tab of ['History', 'Settings', 'Incoming']) {
    await click(button(tab))
    assert.ok(notice(), tab)
  }
  button('Keep it on').focus()
  await click(button('Keep it on'))
  assert.equal(notice()?.textContent, undefined)
  assert.ok(document.activeElement === button('Incoming'))
  assert.equal(page.badge(), null)
  assert.deepEqual(writes(), [], 'the server isn’t told what was seen')
  await refresh()
  assert.equal(notice()?.textContent, undefined)
  page.close()
  const again = await open(t, state, { storage: 'kept' })
  assert.equal(notice()?.textContent, undefined)
  assert.equal(again.badge(), null)
  // Turned off and on again, it is another change.
  await refresh({ ...connected, groups: [sharing({ sectionId: 'section-2' })] })
  assert.ok(notice())
})

test('stopping works at once, also when no Space can be reached', async (t) => {
  const { account: _, ...rest } = connected
  const lost = { ...rest, account: null, snapshot: null, status: 'unavailable' }
  const both = { groups: [sharing({ enabled: false })], lookups: [looking()] }
  const page = await open(t, { ...lost, ...both })
  assert.equal(document.querySelectorAll('.ds-notice').length, 1)
  assert.match(notice().textContent, /Sharing was turned on for Garden/)
  assert.match(
    notice().textContent,
    /We can’t tell right now whether this is shared\. If it is, new messages in the section “[^”]+” go to the Space lab\. Who can read them can’t be checked right now\./,
  )
  assert.match(notice().textContent, /Lookups were turned on for Garden/)
  assert.match(notice().textContent, /Who can write there can’t be checked right now/)
  answer = async () => false
  await click(button('Stop sharing', notice()))
  assert.match(
    notice().querySelector('[role=alert]').textContent,
    /Could not stop sharing\. It may still be on/,
  )
  answer = async () => true
  await click(button('Stop sharing', notice()))
  assert.deepEqual(writes().at(-1), {
    method: 'stop',
    input: { projectId: 'garden', sectionId: 'section-1' },
  })
  // What happened stands where the notice was, and has the focus.
  const [stopped, lookups] = notice().querySelectorAll('article')
  const words = 'Sharing stopped for Garden. What was shared stays in the Space lab.'
  assert.equal(stopped.querySelector('[role=status]').textContent, words)
  assert.ok(document.activeElement === stopped)
  assert.match(lookups.textContent, /Lookups were turned on/)
  await refresh({ ...lost, lookups: [looking()] })
  assert.match(notice().textContent, /Sharing stopped for Garden/)
  assert.ok(document.activeElement === notice().querySelector('article'))
  button('Turn off lookups', notice()).focus()
  await click(button('Turn off lookups', notice()))
  assert.deepEqual(writes().at(-1), {
    method: 'lookups',
    input: { on: false, projectId: 'garden' },
  })
  await refresh(lost)
  assert.match(notice().textContent, /Lookups are off for Garden\./)
  assert.equal(page.badge(), null)
  await click(button('Close', notice()))
  assert.doesNotMatch(notice().textContent, /Sharing stopped/)
  assert.ok(document.activeElement === notice().querySelector('article'))
  // Turned on again, it is news again, and the old message would be wrong.
  await refresh({ ...lost, lookups: [looking({ id: 'lookup-2' })] })
  assert.doesNotMatch(notice().textContent, /Lookups are off/)
  assert.match(notice().textContent, /Lookups were turned on for Garden/)
  await click(button('Keep them on'))
  await refresh(lost)
  assert.equal(notice()?.textContent, undefined, 'the old message doesn’t come back')
})

test('the focus stays with the last press, also after a failure and a redraw', async (t) => {
  const orchard = looking({ projectId: 'orchard', since: at(9) })
  await open(t, { ...connected, groups: [sharing()], lookups: [orchard] })
  const reply = Promise.withResolvers()
  answer = () => reply.promise
  const stop = button('Stop sharing', notice())
  stop.focus()
  await click(stop)
  // A browser takes the focus from a disabled button. jsdom doesn't, so look at that.
  const keep = button('Keep it on', notice())
  for (const el of [stop, keep]) {
    assert.equal(el.disabled, false)
    assert.equal(el.getAttribute('aria-disabled'), 'true')
    await click(el)
  }
  assert.equal(writes().length, 1)
  assert.match(notice().textContent, /Sharing was turned on/)
  await act(async () => reply.resolve(false))
  assert.ok(notice().querySelector('[role=alert]'))
  assert.ok(document.activeElement === button('Stop sharing', notice()))
  assert.equal(stop.getAttribute('aria-disabled'), 'false')

  answer = async () => true
  await click(stop)
  await refresh({ ...connected, lookups: [orchard] })
  const off = button('Turn off lookups', notice())
  off.focus()
  await click(off)
  const focused = () => document.activeElement.textContent
  assert.match(focused(), /^Lookups are off for Orchard\./)
  // The new state draws both messages again.
  await refresh(connected)
  assert.match(notice().textContent, /Sharing stopped for Garden.*Lookups are off/)
  assert.match(focused(), /^Lookups are off for Orchard\./)
  await click(button('Close', notice()))
  assert.match(focused(), /^Lookups are off for Orchard\./)
  await click(button('Close', notice()))
  assert.equal(notice()?.textContent, undefined)
  assert.equal(focused(), 'Incoming')
})

test('one notice covers every project and Space, each change once', async (t) => {
  const other = space.replace('lab', 'meadow')
  const groups = [
    sharing(),
    sharing({
      projectId: 'orchard',
      sectionId: 'section-9',
      space: other,
      since: at(9, 24),
    }),
  ]
  const lookups = [looking()]
  const meadow = {
    ...connected,
    target: { ...target, space: other, connectionId: 'second' },
    account: { ...account, space: other, readers: [me] },
    snapshot: { space: other, records: [] },
  }
  const page = await open(t, {
    ...connected,
    account: null,
    spaces: [
      { ...connected, groups, lookups },
      { ...meadow, groups, lookups },
    ],
  })
  const text = notice().textContent
  assert.equal(text.match(/Sharing was turned on/g).length, 2)
  assert.equal(text.match(/Lookups were turned on/g).length, 1)
  assert.match(text, /Orchard on .*2026 at .*Space meadow.*Only you can read them now/)
  assert.match(text, /Agents in every thread of this project can read the Space lab/)
  assert.match(text, /You and @leo\.example\.org can write there now/)
  assert.deepEqual(page.badge(), { label: '3 changes in Droidspace' })
  await click(button('Keep them on', notice()))
  assert.doesNotMatch(notice().textContent, /Lookups/)
  assert.deepEqual(page.badge(), { label: '2 changes in Droidspace' })
})

test('one’s own click brings no notice, not even while it runs', async (t) => {
  const page = await open(t, connected)
  await click(button('Settings'))
  let shown = 0
  const watch = new window.MutationObserver(() => (shown += notice() ? 1 : 0))
  watch.observe(document.body, { childList: true, subtree: true })
  t.after(() => watch.disconnect())
  async function own(review, confirm, id, next) {
    const reply = Promise.withResolvers()
    answer = () => reply.promise
    await click(button(review))
    const dialog = document.querySelector('dialog[open]')
    await click(dialog.querySelector('input[type=checkbox]'))
    await click(button(confirm, dialog))
    // The new state is often here before the reply.
    await refresh(next)
    assert.equal(notice()?.textContent, undefined)
    assert.equal(page.badge(), null)
    await act(async () => reply.resolve(id))
    assert.equal(notice()?.textContent, undefined)
  }
  const first = { ...connected, lookups: [looking()] }
  await own('Turn on lookups…', 'Turn on lookups', 'lookup-1', first)
  const second = { ...first, groups: [sharing()] }
  await own('Create shared section…', 'Create shared section', 'section-1', second)
  page.close()
  await open(t, second, { storage: 'kept' })
  assert.equal(notice()?.textContent, undefined)
  assert.equal(shown, 0)
  // A refused click hides nothing that somebody else turned on.
  await refresh({ ...connected, lookups: [looking({ id: 'lookup-2' })] })
  assert.ok(notice())
})

test('many readers are counted, except those without a name', async (t) => {
  const readers = [me, ...Array.from({ length: 9 }, (_, i) => `did:web:r${i}.invalid`)]
  const handles = Object.fromEntries(
    readers.slice(0, 7).map((did, i) => [did, `@r${i}.example.org`]),
  )
  const crowd = { ...connected, account: { ...account, readers }, handles }
  await open(t, { ...crowd, groups: [sharing()] })
  assert.match(
    notice().textContent,
    /You, @r1\.example\.org, (did:web:r\d\.invalid, ){2}did:web:r8\.invalid and 5 others can read them now/,
  )
})

test('a click that fails brings the notices back', async (t) => {
  await open(t, connected)
  await click(button('Settings'))
  answer = async () => {
    throw Error('offline')
  }
  await click(button('Turn on lookups…'))
  const dialog = document.querySelector('dialog[open]')
  await click(dialog.querySelector('input[type=checkbox]'))
  await click(button('Turn on lookups', dialog))
  assert.match(dialog.textContent, /Unable to reach bb/)
  await refresh({ ...connected, lookups: [looking()] })
  assert.match(notice().textContent, /Lookups were turned on for Garden/)
})

test('another tab of this browser counts as this browser', async (t) => {
  await open(t, { ...connected, lookups: [looking()] })
  assert.ok(notice())
  const before = window.localStorage.length
  await click(button('Keep them on'))
  assert.equal(window.localStorage.length, before + 1)
  const key = window.localStorage.key(0)
  const value = window.localStorage.getItem(key)
  window.localStorage.clear()
  await act(async () => window.dispatchEvent(new window.StorageEvent('storage', { key })))
  assert.ok(notice())
  window.localStorage.setItem(key, value)
  await act(async () => window.dispatchEvent(new window.StorageEvent('storage', { key })))
  assert.equal(notice()?.textContent, undefined)
})

test('settings from before the update are quiet and say that the date is missing', async (t) => {
  const old = { groups: [sharing()], lookups: [looking()] }
  delete old.groups[0].since
  delete old.lookups[0].since
  const page = await open(t, { ...connected, ...old })
  assert.equal(notice()?.textContent, undefined)
  assert.equal(page.badge(), null)
  await click(button('Settings'))
  const card = () => document.querySelector('section[aria-label="Project sharing"]')
  assert.equal(card().textContent.match(/Turned on: date not recorded/g).length, 2)
  await refresh({ ...connected, groups: [sharing()], lookups: [looking()] })
  assert.equal(card().textContent.match(/Turned on .*?2026 at /g).length, 2)
  assert.doesNotMatch(card().textContent, /not recorded/)
})

test('a browser that stores nothing still lets the notice go', async (t) => {
  const { getItem, setItem } = window.Storage.prototype
  t.after(() => Object.assign(window.Storage.prototype, { getItem, setItem }))
  window.Storage.prototype.getItem = window.Storage.prototype.setItem = () => {
    throw Error('blocked')
  }
  await open(t, { ...connected, groups: [sharing()] })
  await click(button('Keep it on'))
  assert.equal(notice()?.textContent, undefined)
})

const keptOn = (more = {}) => sharing({ since: undefined, ...more })
const opening = (id = 'opened-1', hour = 14, day = 25) => ({ id, at: at(hour, day) })
const opened = (more = {}) => keptOn({ anyProject: true, opened: opening(), ...more })
const loose = { secret: 'redact', 'private-address': 'share', 'local-path': 'share' }
const loosening = (from, id = 'loosened-1', hour = 14) => ({ id, at: at(hour), from })
const loosened = (from, more = {}) =>
  keptOn({ policy: loose, loosened: [loosening(from)], ...more })
const unreached = { ...connected, account: null, snapshot: null, status: 'unavailable' }
const paragraphs = () =>
  [...notice().querySelectorAll('strong, p')].map((p) => p.textContent)
const buttons = () => [...notice().querySelectorAll('button')].map((b) => b.textContent)
const clean = (text) => text.replaceAll(/\s/g, ' ')

test('a section opened to other projects is told, and one press limits it', async (t) => {
  const page = await open(t, { ...connected, groups: [opened()] })
  const [first, second] = paragraphs().map(clean)
  assert.equal(
    first,
    'Sharing for Garden was opened to threads of other projects, today at 2:32 PM. If you didn’t expect this, limit it here.',
  )
  assert.equal(
    second,
    'New messages in every thread of the section “Shared · Garden · a1b2c3” go to the Space lab. You and @leo.example.org can read them now. Everybody who is added later can too. What was shared stays there. Droidspace has no record of who opened it to other projects.',
  )
  assert.deepEqual(buttons(), ['Limit to Garden', 'Keep it'])
  assert.equal(notice().getAttribute('aria-label'), 'Changes in Droidspace')
  assert.deepEqual(page.badge(), {
    label: 'Sharing for Garden was opened to threads of other projects',
  })
  answer = async () => false
  await click(button('Limit to Garden'))
  assert.equal(
    notice().querySelector('[role=alert]').textContent,
    'Could not limit it. Other projects may still share. Try again, or stop sharing in Settings.',
  )
  answer = async () => true
  await click(button('Limit to Garden'))
  assert.deepEqual(writes().at(-1), {
    method: 'scope',
    input: {
      ...account,
      projectId: 'garden',
      sectionId: 'section-1',
      anyProject: false,
      consent: true,
    },
  })
  const words =
    'Only threads of Garden share in this section now. What was shared stays in the Space lab.'
  assert.equal(notice().querySelector('[role=status]').textContent, words)
  assert.ok(document.activeElement === notice().querySelector('article'))
  await refresh({ ...connected, groups: [keptOn()] })
  assert.equal(notice().querySelector('[role=status]').textContent, words)
  assert.equal(page.badge(), null)
  // Nothing shares there now, so it would be wrong.
  await refresh(connected)
  assert.equal(notice()?.textContent, undefined)
  // Opened again, it is news again, and the old message would be wrong.
  const again = opened({ opened: opening('opened-2', 15) })
  await refresh({ ...connected, groups: [again] })
  assert.doesNotMatch(notice().textContent, /Only threads of Garden/)
  assert.match(
    notice().textContent,
    /was opened to threads of other projects, today at 3:32/,
  )
  button('Keep it').focus()
  await click(button('Keep it'))
  assert.equal(notice()?.textContent, undefined)
  await refresh({ ...connected, groups: [keptOn()] })
  assert.equal(notice()?.textContent, undefined, 'the old message doesn’t come back')
})

test('a day that isn’t today has its date', async (t) => {
  await open(t, {
    ...connected,
    groups: [opened({ opened: opening('opened-1', 14, 24) })],
  })
  assert.match(clean(paragraphs()[0]), /projects on December 24, 2026 at 2:32 PM\. If/)
})

test('limiting needs the Space, so without it the notice stops sharing', async (t) => {
  const off = { enabled: false }
  const unsure =
    /We can’t tell right now whether this is shared\. If it is, new messages in /
  const paused = /Sharing is paused\. This account can’t write to the Space now\./
  for (const [state, says, readers] of [
    [
      { ...unreached, groups: [opened(off)] },
      unsure,
      /Who can read them can’t be checked right now/,
    ],
    [
      { ...connected, groups: [opened({ ...off, paused: 'writer' })] },
      paused,
      /You and @leo\.example\.org can read what is there now/,
    ],
    [
      { ...unreached, groups: [loosened({ 'local-path': 'skip' }, off)] },
      unsure,
      /Who can read them can’t be checked/,
    ],
    [
      {
        ...connected,
        groups: [loosened({ 'local-path': 'skip' }, { ...off, paused: 'writer' })],
      },
      paused,
      /You and @leo\.example\.org can read what is there now/,
    ],
  ]) {
    const page = await open(t, state)
    const text = notice().textContent
    assert.match(text, /If you didn’t expect this, stop it here\./)
    assert.match(text, says)
    assert.match(text, readers)
    assert.deepEqual(buttons(), ['Stop sharing', 'Keep it'])
    answer = async () => false
    await click(button('Stop sharing'))
    assert.match(text + notice().textContent, /Could not stop sharing\. It may still be on/)
    answer = async () => true
    await click(button('Stop sharing'))
    assert.deepEqual(writes().at(-1), {
      method: 'stop',
      input: { projectId: 'garden', sectionId: 'section-1' },
    })
    assert.equal(
      notice().querySelector('[role=status]').textContent,
      'Sharing stopped for Garden. What was shared stays in the Space lab.',
    )
    assert.equal(notice().querySelectorAll('article').length, 1)
    await click(button('Close'))
    page.close()
  }
})

test('stopping from one notice ends the other one about the same section', async (t) => {
  const both = { ...opened(), ...loosened({ 'local-path': 'skip' }), anyProject: true }
  const page = await open(t, { ...unreached, groups: [{ ...both, enabled: false }] })
  assert.deepEqual(buttons(), ['Stop sharing', 'Keep it', 'Stop sharing', 'Keep it'])
  await click(button('Stop sharing'))
  assert.deepEqual(buttons(), ['Close'])
  await refresh(unreached)
  assert.deepEqual(buttons(), ['Close'])
  assert.equal(page.badge(), null)
  await click(button('Close'))
})

test('a filter that lets more through is told, and one press takes it back', async (t) => {
  const page = await open(t, {
    ...connected,
    groups: [loosened({ 'local-path': 'redact' })],
  })
  const [first, second] = paragraphs().map(clean)
  assert.equal(
    first,
    'The filter for Garden was changed and lets more through, today at 2:32 PM. If you didn’t expect this, change it back here.',
  )
  assert.equal(
    second,
    'New messages in the section “Shared · Garden · a1b2c3” are now shared with file paths from the root or a home folder. They go to the Space lab. You and @leo.example.org can read them now. What was shared stays there. Droidspace has no record of who changed the filter.',
  )
  assert.deepEqual(buttons(), ['Change it back', 'Keep it'])
  assert.deepEqual(page.badge(), {
    label: 'The filter for Garden was changed and lets more through',
  })
  answer = async () => false
  await click(button('Change it back'))
  assert.equal(
    notice().querySelector('[role=alert]').textContent,
    'Could not change the filter. It may still let more through. Try again, or stop sharing in Settings.',
  )
  answer = async () => true
  await click(button('Change it back'))
  assert.deepEqual(writes().at(-1), {
    method: 'filter',
    input: {
      ...account,
      projectId: 'garden',
      sectionId: 'section-1',
      // Only what this change made looser. The server never loosens anything by it.
      policy: { 'local-path': 'redact' },
      tighten: true,
      consent: true,
    },
  })
  const words =
    'The filter for Garden is as strict as before. What was shared stays in the Space lab.'
  assert.equal(notice().querySelector('[role=status]').textContent, words)
  await refresh({ ...connected, groups: [keptOn()] })
  assert.equal(notice().querySelector('[role=status]').textContent, words)
  const next = [loosening({ secret: 'skip' }, 'loosened-2', 15)]
  await refresh({ ...connected, groups: [loosened({}, { loosened: next })] })
  assert.doesNotMatch(notice().textContent, /as strict as before/)
  assert.match(
    notice().textContent,
    /”?Messages with passwords, keys and tokens used to stay here\. Now they are shared without what the filter finds\. They go to the Space lab\./,
  )
  assert.doesNotMatch(notice().textContent, /are now shared with/)
})

test('two filter changes in a row are one notice with both, and go back together', async (t) => {
  const rows = [
    loosening({ 'local-path': 'skip' }, 'loosened-1', 13),
    loosening({ 'private-address': 'redact', secret: 'skip' }, 'loosened-2', 14),
    loosening({ 'local-path': 'redact' }, 'loosened-3', 15),
  ]
  const groups = [loosened({}, { loosened: rows })]
  await open(t, { ...connected, groups })
  assert.equal(notice().querySelectorAll('article').length, 1)
  assert.match(clean(paragraphs()[0]), /today at 3:32 PM/)
  assert.match(
    notice().textContent,
    /are now shared with internal links, IP and email addresses, and file paths from the root or a home folder\. Messages with passwords, keys and tokens used to stay here\. Now they are shared without what the filter finds\. They go to/,
  )
  await click(button('Change it back'))
  assert.deepEqual(writes().at(-1).input.policy, {
    secret: 'skip',
    'private-address': 'redact',
    'local-path': 'skip',
  })
  await click(button('Close'))
})

test('what was kept is not named again by the next change', async (t) => {
  const one = loosening({ 'local-path': 'redact' }, 'loosened-1', 13)
  await open(t, { ...connected, groups: [loosened({}, { loosened: [one] })] })
  await click(button('Keep it'))
  assert.equal(notice()?.textContent, undefined)
  const two = loosening({ 'private-address': 'redact' }, 'loosened-2', 14)
  await refresh({ ...connected, groups: [loosened({}, { loosened: [one, two] })] })
  assert.match(
    notice().textContent,
    /shared with internal links, IP and email addresses\. They/,
  )
  assert.doesNotMatch(notice().textContent, /file paths/)
  await click(button('Change it back'))
  assert.deepEqual(writes().at(-1).input.policy, { 'private-address': 'redact' })
  await click(button('Close'))
})

test('the notice that sharing was turned on covers what came after it', async (t) => {
  const group = sharing({
    anyProject: true,
    opened: opening('opened-1', 15),
    policy: loose,
    loosened: [loosening({ 'local-path': 'skip' }, 'loosened-1', 15)],
  })
  const page = await open(t, { ...connected, groups: [group] })
  assert.equal(notice().querySelectorAll('article').length, 1)
  assert.match(notice().textContent, /Sharing was turned on for Garden, today at \S*2:32/)
  assert.match(
    notice().textContent,
    /go to the Space lab\. Threads of other projects in this section share too\. The filter was changed since then and lets more through: file paths from the root or a home folder\. You and/,
  )
  assert.deepEqual(buttons(), ['Stop sharing', 'Keep it on'])
  assert.deepEqual(page.badge(), { label: 'Sharing was turned on for Garden' })
  await click(button('Keep it on'))
  assert.equal(notice()?.textContent, undefined)
  // Later changes are news again, each with its own button.
  const again = {
    ...group,
    opened: opening('opened-2', 15),
    loosened: [loosening({ 'local-path': 'skip' }, 'loosened-2', 14)],
  }
  await refresh({ ...connected, groups: [again], lookups: [looking({ since: at(9) })] })
  assert.deepEqual(buttons(), [
    ...['Limit to Garden', 'Keep it'],
    ...['Change it back', 'Keep it'],
    ...['Turn off lookups', 'Keep them on'],
  ])
  assert.deepEqual(page.badge(), { label: '3 changes in Droidspace' })
})

test('“Keep it on” closes no change of the filter that the notice doesn’t name', async (t) => {
  const more = 'The filter was changed since then and lets more through: '
  const paths = 'file paths from the root or a home folder'
  const links = 'internal links, IP and email addresses'
  const secrets = 'messages with passwords, keys and tokens'
  const finds = ', but without what the filter finds. '
  const path = loosening({ 'local-path': 'redact' }, 'loosened-1', 15)
  const link = loosening({ 'private-address': 'skip' }, 'loosened-2', 16)
  const secret = loosening({ secret: 'skip' }, 'loosened-3', 17)
  const removed = { ...loose, 'private-address': 'redact' }
  for (const [rows, words, policy = loose] of [
    [[], ''],
    [[path], `${more}${paths}. `],
    [[secret], more + secrets + finds],
    [[secret, path], `${more}${paths}, and ${secrets}${finds}`],
    [[path, link, secret], `${more}${links}, ${paths}, and ${secrets}${finds}`],
    [[link, secret], `${more}${secrets}, and ${links}${finds}`, removed],
  ]) {
    const group = sharing({ policy, loosened: rows })
    // The same words while sharing is paused.
    for (const [state, read] of [
      [{}, 'them'],
      [{ enabled: false, paused: 'readers' }, 'what is there'],
    ]) {
      const page = await open(t, { ...connected, groups: [{ ...group, ...state }] })
      const says = clean(paragraphs()[1])
      const next = `You and @leo.example.org can read ${read} now. `
      assert.ok(says.includes(`go to the Space lab. ${words}${next}`), says)
      assert.ok(says.endsWith('no record of who turned sharing on.'))
      await click(button('Keep it on'))
      assert.equal(notice()?.textContent, undefined)
      page.close()
    }
  }
})

const selects = () => [...document.querySelectorAll('dialog[open] select')]
const set = (select, value) =>
  act(async () => {
    const { prototype } = window.HTMLSelectElement
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(select, value)
    select.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
test('Settings saves only the kinds that somebody changed there', async (t) => {
  await open(t, { ...connected, groups: [keptOn({ policy: loose })] })
  await click(button('Settings'))
  await click(button('Change filter'))
  await set(selects()[1], 'redact')
  // Somebody else makes another kind stricter while the form is open. The next look
  // of the panel leaves the form there.
  const stricter = { ...loose, secret: 'skip' }
  state = { ...connected, groups: [keptOn({ policy: stricter })] }
  await act(async () => t.mock.timers.tick(30_000))
  assert.deepEqual(
    selects().map((s) => s.value),
    ['skip', 'redact', 'share'],
  )
  await click(button('Save filter'))
  assert.deepEqual(writes().at(-1).input.policy, { 'private-address': 'redact' })
})

test('Settings saves what somebody chose, also if it looks unchanged', async (t) => {
  // Another browser has just set "share", and this one doesn't know that yet.
  const policy = { ...loose, 'local-path': 'skip' }
  await open(t, { ...connected, groups: [keptOn({ policy })] })
  await click(button('Settings'))
  await click(button('Change filter'))
  // Without a choice there is nothing to save, so nothing can look saved.
  assert.ok(button('Save filter').disabled)
  await click(button('Save filter'))
  assert.deepEqual(writes(), [])
  assert.ok(document.querySelector('dialog[open]'))
  await set(selects()[2], 'share')
  await set(selects()[2], 'skip')
  assert.ok(!button('Save filter').disabled)
  await click(button('Save filter'))
  assert.deepEqual(writes().at(-1).input.policy, { 'local-path': 'skip' })
  assert(!document.querySelector('dialog[open]'))
})

test('a harmless change brings nothing', async (t) => {
  const page = await open(t, { ...connected, groups: [keptOn()] })
  for (const group of [
    // Somebody was added or taken away. The thread's line says that it is paused.
    keptOn({ enabled: false, paused: 'readers' }),
    // Limited to one project, or stricter. An older version kept no time either.
    keptOn({ anyProject: false, policy: { ...loose, 'local-path': 'skip' } }),
    keptOn({ anyProject: true }),
  ]) {
    await refresh({ ...connected, groups: [group] })
    assert.equal(notice()?.textContent, undefined)
    assert.equal(page.badge(), null)
  }
  await refresh(connected)
  assert.equal(notice()?.textContent, undefined)
})

test('one’s own scope and filter bring no notice, not even while they run', async (t) => {
  const page = await open(t, { ...connected, groups: [keptOn({ policy: loose })] })
  await click(button('Settings'))
  async function own(id, next) {
    const reply = Promise.withResolvers()
    answer = () => reply.promise
    return async (press) => {
      await click(button(press, document.querySelector('dialog[open]')))
      await refresh({ ...connected, groups: [next] })
      assert.equal(notice()?.textContent, undefined)
      assert.equal(page.badge(), null)
      await act(async () => reply.resolve(id))
      assert.equal(notice()?.textContent, undefined)
      assert(!document.querySelector('dialog[open]'))
    }
  }
  const scope = await own('opened-1', opened({ policy: loose }))
  await click(button('Change scope'))
  await click(document.querySelector('dialog[open] input[type=checkbox]'))
  await scope('Allow any project in this section')
  const next = { ...opened(), ...loosened({ 'local-path': 'redact' }), anyProject: true }
  const filter = await own('loosened-1', next)
  await click(button('Change filter'))
  await set(selects()[2], 'redact')
  await filter('Save filter')
  page.close()
  await open(t, state, { storage: 'kept' })
  assert.equal(notice()?.textContent, undefined)
})

test('Settings say since when a section is open to other projects', async (t) => {
  await open(t, { ...connected, groups: [opened()] })
  await click(button('Keep it'))
  await click(button('Settings'))
  const card = () =>
    clean(document.querySelector('[aria-label="Project sharing"]').textContent)
  assert.match(card(), /Any project in this section · since December 25, 2026 at 2:32 PM/)
  await refresh({ ...connected, groups: [keptOn({ anyProject: true })] })
  assert.match(card(), /Any project in this section(?! · since)/)
})

const was = (more = {}) => ({
  ...{ projectId: 'garden', sectionId: 'section-1', space, did: me },
  since: at(14),
  until: at(14) + 8 * 60_000,
  confirmed: true,
  count: 2,
  last: 'group_' + 'a'.repeat(32) + ':' + '1'.padStart(16, '0'),
  ...more,
})

test('sharing that was on and is off again is told, with a way to what was sent', async (t) => {
  const page = await open(t, connected, { past: [was()] })
  const [first, second] = paragraphs().map(clean)
  assert.equal(
    first,
    'Sharing was on for Garden, today from 2:32 PM to 2:40 PM. It is off now.',
  )
  assert.equal(
    second,
    '2 messages and their answers went to the Space lab. You and @leo.example.org can read them now. Everybody who is added later can too. What was shared stays there. Droidspace has no record of who turned sharing on.',
  )
  assert.deepEqual(buttons(), ['See what was shared', 'Close'])
  assert.deepEqual(page.badge(), { label: 'Sharing was on for Garden' })
  await click(button('See what was shared'))
  const [name, { subPath }] = opens.at(-1)
  assert.equal(name, 'droidspace')
  const path = decodeURIComponent(decodeURIComponent(subPath))
  assert.ok(path.includes(was().last + ':r') && path.includes(me), path)
  assert.ok(notice(), 'only Close ends it')
  button('Close').focus()
  await click(button('Close'))
  assert.equal(notice()?.textContent, undefined)
  assert.equal(page.badge(), null)
  assert.ok(document.activeElement.closest('.ds-tabs'))
  assert.deepEqual(writes(), [])
  page.close()
  await open(t, connected, { storage: 'kept', past: [was()] })
  assert.equal(notice()?.textContent, undefined)
})

test('what isn’t certain about it isn’t said', async (t) => {
  for (const [more, words] of [
    [{ count: 1 }, /^1 message and its answer went to the Space lab\. You and/],
    [{ count: undefined }, /^Messages and their answers went to the Space lab\. You and/],
    [
      { count: undefined, confirmed: false },
      /^Messages may have gone to the Space lab\. You and/,
    ],
  ]) {
    const page = await open(t, connected, { past: [was(more)] })
    assert.match(paragraphs()[1], words)
    page.close()
  }
  const none = { count: undefined, confirmed: false, last: undefined }
  const page = await open(t, connected, { past: [was(none)] })
  assert.deepEqual(buttons(), ['Close'])
  page.close()
  // Without the Space, nobody knows the readers, and History shows nothing.
  await open(t, unreached, { past: [was()] })
  assert.match(
    paragraphs()[1],
    /went to the Space lab\. Who can read them can’t be checked right now\. What was shared stays there\. Droidspace has no record of who turned sharing on\.$/,
  )
  assert.doesNotMatch(paragraphs()[1], /Everybody/)
  assert.deepEqual(buttons(), ['Close'])
})

test('the times of what was on name each day that isn’t today, and no minute twice', async (t) => {
  for (const [since, until, words] of [
    [at(9, 24), at(14, 24), 'Garden on December 24, 2026 from 9:32 AM to 2:32 PM. It'],
    [
      at(9, 23),
      at(14, 24),
      'Garden from December 23, 2026 at 9:32 AM to December 24, 2026 at 2:32 PM. It',
    ],
    [at(14), at(14) + 9000, 'Garden, today at 2:32 PM. It is off now.'],
    [at(9, 24), at(14), 'Garden from December 24, 2026 at 9:32 AM to today at 2:32 PM. It'],
  ]) {
    const page = await open(t, connected, { past: [was({ since, until })] })
    const [first] = paragraphs().map(clean)
    assert.ok(first.includes(words), first)
    page.close()
  }
})

test('on again since then, it doesn’t say that it is off', async (t) => {
  const groups = [sharing({ sectionId: 'section-2', since: at(15) })]
  const page = await open(t, { ...connected, groups }, { past: [was()] })
  assert.equal(notice().querySelectorAll('article').length, 2)
  assert.match(notice().textContent, /Sharing was turned on for Garden/)
  assert.match(notice().textContent, /Sharing was on for Garden, today from/)
  assert.doesNotMatch(notice().textContent, /It is off now/)
  assert.deepEqual(page.badge(), { label: '2 changes in Droidspace' })
})

test('who turned it on, kept it on or turned it off here is not told', async (t) => {
  const kept = await open(t, { ...connected, groups: [sharing()] })
  await click(button('Keep it on'))
  ended = [was()]
  await refresh(connected)
  assert.equal(notice()?.textContent, undefined)
  kept.close()

  // From the notice, and from Settings. The new state is often here before the reply.
  for (const where of ['notice', 'Settings']) {
    const page = await open(t, { ...connected, groups: [opened()] })
    const reply = Promise.withResolvers()
    if (where === 'notice') {
      await refresh({ ...unreached, groups: [opened({ enabled: false })] })
      answer = () => reply.promise
      await click(button('Stop sharing'))
    } else {
      await click(button('Settings'))
      await click(button('Stop sharing…'))
      answer = () => reply.promise
      await click(button('Confirm stop sharing'))
    }
    ended = [was()]
    await refresh(connected)
    assert.doesNotMatch(notice()?.textContent ?? '', /Sharing was on/, where)
    assert.equal(page.badge(), null)
    await act(async () => reply.resolve(true))
    assert.doesNotMatch(notice()?.textContent ?? '', /Sharing was on/, where)
    if (notice()) await click(button('Close'))
    page.close()
    const again = await open(t, connected, { storage: 'kept', past: [was()] })
    assert.equal(notice()?.textContent, undefined)
    again.close()
  }
})

test('a stop that fails here hides nothing', async (t) => {
  await open(t, { ...connected, groups: [sharing()] })
  answer = async () => false
  await click(button('Stop sharing'))
  ended = [was()]
  await refresh(connected)
  assert.match(notice().textContent, /Sharing was on for Garden/)
})

test('people without a name stay in the notice and in Settings, by their account ID', async (t) => {
  const handles = { [me]: '', [leo]: '' }
  const saved = [{ id: 'old', space, identifier: me }]
  const state = { ...connected, handles, saved, groups: [sharing()], lookups: [looking()] }
  await open(t, state)
  assert.match(notice().textContent, /You and did:web:leo\.invalid can read them now/)
  assert.match(notice().textContent, /You and did:web:leo\.invalid can write there now/)
  assert.match(
    document.querySelector('.ds-identity').textContent,
    /as did:web:me\.invalid ·/,
  )
  await click(button('Settings'))
  const hub = () => document.querySelector('.ds-hub').textContent
  assert.match(hub(), /did:web:me\.invalidWriter · Owned by did:web:owner\.invalid/)
  assert.match(hub(), /2 verified readersdid:web:leo\.invalid, did:web:me\.invalid/)
  await click(button('View all'))
  const rows = [...document.querySelectorAll('dialog[open] .ds-item')].map(
    (r) => r.textContent,
  )
  assert.deepEqual(rows, ['did:web:leo.invalid', 'did:web:me.invalid · You'])
})

test('a long list of readers in Settings doesn’t hide who has no name', async (t) => {
  const more = [1, 2, 3].map((n) => `did:web:r${n}.invalid`)
  const handles = {
    [me]: '@me',
    ...Object.fromEntries(more.map((id, i) => [id, '@r' + i])),
    [leo]: '',
  }
  // An ID must not look cut off, so the rest is counted in words.
  for (const [known, rest] of [
    [3, ' and 2 others'],
    [2, ' and 1 other'],
    [1, ''],
  ]) {
    const readers = [me, ...more.slice(0, known), leo]
    const next = { ...connected, account: { ...connected.account, readers }, handles }
    const page = await open(t, next)
    await click(button('Settings'))
    const row = [...document.querySelectorAll('.ds-hub small')].find((e) =>
      e.textContent.startsWith('@me, '),
    )
    assert.equal(row.textContent, '@me, @r0, did:web:leo.invalid' + rest)
    page.close()
  }
})

test('while sharing is paused, the notice says that first and promises nothing', async (t) => {
  const off = { enabled: false, paused: 'writer' }
  const pause =
    'Sharing is paused. This account can’t write to the Space now. Sharing starts again by itself when the owner of the Space gives write access back. If what you shared here is hidden then, you have to confirm first. '
  const go = 'go to the Space lab. You and @leo.example.org can read what is there now. '
  const later = 'Everybody who is added later can too. '
  const last = 'What was shared stays there. Droidspace has no record of who '
  const [on, widened, filter] = [
    'turned sharing on.',
    'opened it to other projects.',
    'changed the filter.',
  ]
  const section = 'the section “Shared · Garden · a1b2c3” '
  const held =
    'Messages with passwords, keys and tokens used to stay here. Now the filter lets them through, but takes out what it finds. '
  for (const [group, words, who] of [
    [
      opened(off),
      'When it goes on, new messages in every thread of ' + section + go + later,
      widened,
    ],
    [sharing(off), 'When it goes on, new messages in ' + section + go + later, on],
    [
      sharing({ ...off, anyProject: true }),
      `When it goes on, new messages in ${section}go to the Space lab. Threads of other projects in this section share too. You and @leo.example.org can read what is there now. ${later}`,
      on,
    ],
    [
      loosened({ 'local-path': 'skip' }, off),
      `When it goes on, new messages in ${section}are shared with file paths from the root or a home folder. They ${go}`,
      filter,
    ],
    [loosened({ secret: 'skip' }, off), `${held}When sharing goes on, they ${go}`, filter],
    // The condition stands once, and nobody waits for the filter.
    [
      loosened({ secret: 'skip', 'local-path': 'skip' }, off),
      `When it goes on, new messages in ${section}are shared with file paths from the root or a home folder. ${held}They ${go}`,
      filter,
    ],
  ]) {
    const page = await open(t, { ...connected, groups: [group] })
    assert.equal(paragraphs()[1], pause + words + last + who)
    page.close()
    // Without the Space, nobody knows the readers.
    const lost = await open(t, { ...unreached, groups: [group] })
    assert.ok(paragraphs()[1].startsWith(pause))
    assert.match(
      paragraphs()[1],
      / Who can read what is there can’t be checked right now\. What was shared stays there\. Droidspace has no record of who /,
    )
    assert.ok(paragraphs()[1].endsWith(who))
    lost.close()
  }
})

test('the notice says why sharing is paused, and that nothing goes there any more', async (t) => {
  const go =
    'When it goes on, new messages in the section “Shared · Garden · a1b2c3” go to '
  for (const [paused, starts] of [
    [
      'section-renamed',
      'Sharing is paused. The section was renamed. Sharing starts again by itself when it is called “Shared · Garden · a1b2c3” again. ' +
        go,
    ],
    // Nothing goes there again, so it promises nothing.
    [
      'section-deleted',
      'Nothing is shared. The section was deleted. To share again, stop sharing and create a new shared section. Who can read what is there can’t be checked right now. What was shared stays there. ',
    ],
  ]) {
    const page = await open(t, {
      ...unreached,
      groups: [sharing({ enabled: false, paused })],
    })
    const text = paragraphs()[1]
    assert.ok(text.startsWith(starts), text)
    assert.doesNotMatch(text, /this thread|can’t tell/)
    page.close()
  }
  // The Space itself has stopped, and says so.
  await open(t, {
    ...{ ...unreached, problem: 'Nobody can read this Space now.' },
    groups: [sharing({ enabled: false })],
  })
  assert.ok(
    paragraphs()[1].startsWith(
      'Sharing is paused. Nobody can read this Space now, because its owner shared too much. Only its owner can change that, and then sharing starts again by itself. ' +
        go,
    ),
    paragraphs()[1],
  )
})

test('if nobody can tell whether it is shared, the notice about the filter says so', async (t) => {
  const group = (from) => loosened(from, { enabled: false })
  const unsure = 'We can’t tell right now whether this is shared. '
  const held =
    'Messages with passwords, keys and tokens used to stay here. Now the filter lets them through, but takes out what it finds. '
  for (const [from, words] of [
    [
      { 'local-path': 'skip' },
      'If it is, new messages in the section “Shared · Garden · a1b2c3” are shared with file paths from the root or a home folder. They go to the Space lab. ',
    ],
    [{ secret: 'skip' }, held + 'If this is shared, they go to the Space lab. '],
    [
      { secret: 'skip', 'local-path': 'skip' },
      `If it is, new messages in the section “Shared · Garden · a1b2c3” are shared with file paths from the root or a home folder. ${held}They go to the Space lab. `,
    ],
  ]) {
    const page = await open(t, { ...unreached, groups: [group(from)] })
    assert.ok(
      paragraphs()[1].startsWith(
        unsure + words + 'Who can read them can’t be checked right now. ',
      ),
      paragraphs()[1],
    )
    page.close()
  }
})

test('the notice about lookups says too that there is no record of who did it', async (t) => {
  await open(t, { ...connected, lookups: [looking()] })
  assert.match(
    paragraphs()[1],
    /Your agents will read what is written there\. Droidspace has no record of who turned lookups on\.$/,
  )
  await click(button('Turn off lookups'))
  assert.doesNotMatch(notice().textContent, /no record of who/)
  await click(button('Close'))
})

test('a pause until somebody confirms what comes back says that', async (t) => {
  const page = await open(t, {
    ...connected,
    groups: [sharing({ enabled: false, paused: 'returning' })],
  })
  assert.match(
    paragraphs()[1],
    /^Sharing is paused until you confirm that what you shared before becomes readable again\. When you do, new messages in the section /,
  )
  page.close()
})

test('a pause until somebody agrees says that, and not that access is checked', async (t) => {
  const page = await open(t, {
    ...connected,
    groups: [sharing({ enabled: false, paused: 'agreement' })],
  })
  assert.match(
    paragraphs()[1],
    /^Sharing is paused, and goes on by itself once you agree to what stays readable if you are removed or made a reader\. When it does, new messages in the section /,
  )
  page.close()
})
