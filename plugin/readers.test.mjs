// The card in Settings that asks who can read a Space now, before sharing goes on, and what
// other browsers say about it. What bb saves is in multispaces.test.mjs.
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'

const id = (name) => `did:web:${name}.invalid`
const [me, ann, kim, mika, zoe] = ['me', 'ann', 'kim', 'mika', 'zoe'].map(id)
const space = 'at:space/did:web:owner.invalid/at.droidspace.project/lab'
const target = { space, did: me, connectionId: 'local' }
const handles = Object.fromEntries(
  ['me', 'ann', 'kim', 'mika'].map((name) => [id(name), `@${name}.example`]),
)
const at = (hour) => new Date(2026, 11, 29, hour, 32).getTime()
// The card names a day only if it isn't today.
mock.timers.enable({ apis: ['Date'], now: at(16) })
const group = (projectId, more) => ({
  ...{ projectId, space, did: me, name: 'Shared · ' + projectId, sectionId: projectId },
  ...{ enabled: true, note: '', since: at(9), ...more },
})
const asking = (projectId, asks, more) =>
  group(projectId, {
    ...{ enabled: false, paused: 'readers' },
    asks: { started: 1, added: [mika], gone: [], next: 'nothing', ...asks },
    ...more,
  })
const view = (readers, groups, more = {}) => ({
  ...{ status: 'connected', target, groups, bindings: [], lookups: [], handles },
  account: { did: me, space, readers: [...readers].sort(), writers: [me], writer: true },
  snapshot: { space, records: [] },
  ...more,
})
const both = (asks) => [asking('garden', asks), asking('orchard', asks)]
const joined = (asks) => view([me, ann, mika], both(asks))

const dom = new JSDOM('<div id="root"></div>', { url: 'https://team.getbb.app' })
globalThis.window = dom.window
globalThis.document = window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true
}
window.HTMLDialogElement.prototype.close = function () {
  this.open = false
}
const { createRoot } = await import('react-dom/client')
let state, answer
const calls = []
const updated = new Set()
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
        if (name === 'updated') updated.add(fn)
        return () => updated.delete(fn)
      }, [fn, name]),
    useBbContext: () => ({ projectId: 'garden' }),
    useBbNavigate: () => ({ toThread() {}, toPluginPanel() {} }),
    experimental_Icon: () => null,
    experimental_useSidebarThreads: () => ({
      threads: [],
      projects: [
        { id: 'garden', name: 'Garden' },
        { id: 'orchard', name: 'Orchard' },
        { id: 'shed', name: 'Shed' },
      ],
    }),
    useRpc: () => ({
      call: async (method, input) => {
        if (method === 'state') return state
        // Without the Space, bb doesn't know about access. The page puts both together.
        if (method === 'sharing')
          return {
            groups: state.groups.map(({ paused, asks, ...g }) => ({
              ...{ ...g, enabled: false },
              ...(paused?.startsWith('section') && { paused }),
            })),
            lookups: [],
          }
        calls.push([method, input])
        return answer(method, input)
      },
    }),
  },
}
const { default: install } = await import('./dist/app.js')

// Only the part of the page that this is about. The rest names readers too.
const said = () => {
  const all = document.querySelector('[aria-label="Project sharing"]').cloneNode(true)
  all.querySelectorAll('style').forEach((style) => style.remove())
  return all.textContent
}
const button = (name) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === name)
const click = (name) => act(async () => button(name).click())
const read = (next) =>
  act(async () => {
    state = next
    updated.forEach((fn) => fn())
  })
// What this browser knows already, so that it shows no notice about it.
const seen = (...ids) =>
  window.localStorage.setItem('droidspace.expected.v1', JSON.stringify(ids))
const notice = () => document.querySelector('.ds-notice')?.textContent
async function open(t, first) {
  state = first
  answer = () => true
  calls.length = 0
  seen('garden', 'orchard')
  const slots = {}
  install({ slots: new Proxy({}, { get: (_, k) => (slot) => (slots[k] = slot) }) })
  const root = createRoot(document.querySelector('#root'))
  t.after(() => act(async () => root.unmount()))
  await act(async () =>
    root.render(React.createElement(slots.navPanel.component, { subPath: '' })),
  )
  await click('Settings')
}
const has = (...texts) => texts.forEach((text) => assert(said().includes(text), said()))
const hasNot = (...texts) => texts.forEach((text) => assert(!said().includes(text), said()))
const says = (more) => ({
  ...{ state: 'confirmed', id: 'c1', saved: [], failed: [], next: 'nothing', ...more },
})

const title = 'Sharing is paused until you confirm who can read'
const go = 'Confirm and go on sharing'
const only = 'Confirm these readers'
const again = 'Show the new list'
const why =
  'Whoever is new can already read everything in this Space, also what was shared before they joined. That doesn’t depend on whether you confirm. If somebody shouldn’t read it, ask the owner of the Space to remove them. If you aren’t sure whose account it is, ask the owner which ID they added, and compare it with the one above.'
const others = ' Everybody else who shares in this Space confirms in their own bb.'
const queue =
  'A message that still waits in the queue is shared then too, with its answer, once the agent gets it. '
const pause =
  'Messages that the agent got during the pause, or is still answering when you confirm, aren’t shared later, and neither are their answers. But a later answer can repeat something from them, and that is shared.'
const sent = (readers, ...projects) => [
  'confirmReaders',
  {
    binding: target,
    readers: [...readers].sort(),
    projects: projects.map(([projectId, started = 1]) => ({
      ...{ projectId, sectionId: projectId, started },
    })),
  },
]

test('the card names who is new, who is gone, everybody, and what goes on', async (t) => {
  await open(t, view([me, ann, mika], both({ gone: [kim] })))
  has(
    title +
      `New: @mika.example · ID ${mika}` +
      'Can no longer read: @kim.example' +
      why +
      'Everybody who can read this Space now: you, @ann.example and @mika.example' +
      'Nothing new is shared from Garden and Orchard now. If you confirm, sharing starts again for these projects, and what is shared reaches everybody on this list.' +
      others +
      queue +
      pause +
      go +
      'Stop sharing from Garden…',
  )
  hasNot('Sharing paused', 'Stop sharing…', 'Nobody is new')
  assert(
    [...document.querySelectorAll('strong')].some((b) => b.textContent === '@mika.example'),
  )
  answer = () => says({ saved: ['garden', 'orchard'] })
  await click(go)
  assert.deepEqual(calls, [sent([me, ann, mika], ['garden'], ['orchard'])])
  has('Confirmed. Sharing goes on with the next message that the agent gets.')
  hasNot(title)
  assert(!button(go))
  const confirmed = { id: 'c1', at: at(14) }
  await read(view([me, ann, mika], [group('garden', { confirmed }), group('orchard')]))
  has('Automatic sharing on', 'Readers confirmed 29 December 2026 at 14:32'.slice(0, 17))
  assert.match(said(), /Readers confirmed .*2026 at .*:32/)
  hasNot(title)
})

test('if somebody only left, nobody is new, and there is nothing to check', async (t) => {
  await open(t, view([me, ann], both({ added: [], gone: [kim] })))
  has(
    title +
      'Nobody is new. Can no longer read: @kim.example' +
      'Sharing pauses whenever the readers change, also when the list gets shorter.' +
      'Everybody who can read this Space now: you and @ann.example',
  )
  hasNot('Whoever is new', 'New: ')
  await read(view([me], both({ added: [], gone: [ann, kim] })))
  await click(again)
  has('Nobody is new. Can no longer read: @ann.example and @kim.example')
  has(
    'Only you can read this Space now.',
    'If you confirm, sharing starts again for these projects.' + queue + pause,
  )
  hasNot('Everybody else')
})

test('everybody new stands there with the whole ID, also without a name', async (t) => {
  const many = ['p1', 'p2', 'p3', 'p4', 'p5'].map(id)
  await open(t, view([me, zoe, ...many], both({ added: [zoe, ...many], gone: [id('g')] })))
  for (const did of [zoe, ...many]) has(`New: No name · ID ${did}`)
  has('Can no longer read: ' + id('g'))
  for (const did of [zoe, ...many]) assert(said().split(did).length > 2, did)
  hasNot('other')
})

test('projects that differ stand beside the name', async (t) => {
  await open(
    t,
    view(
      [me, ann, mika],
      [asking('garden', { gone: [] }), asking('orchard', { added: [], gone: [kim] })],
    ),
  )
  has(`New: @mika.example · ID ${mika}, new for Garden`)
  has('Can no longer read: @kim.example, for Orchard')
  hasNot('Nobody is new')
})

test('the card says whether something else has to be decided', async (t) => {
  const start = 'Nothing new is shared from Garden and Orchard now. If you confirm, there '
  const before = ' one more thing to decide before sharing starts again for these projects.'
  await open(t, joined({ next: 'something' }))
  has(start + 'is' + before + others + pause + only)
  await read(joined({ next: 'unknown' }))
  has(start + 'may be' + before + others + pause + only)
  assert(!button(go))
  // The answer comes from the read that confirmed, not from the card.
  answer = () => says({ saved: ['garden', 'orchard'], next: 'something' })
  await click(only)
  const next =
    'The readers are confirmed. There is one more thing to decide before sharing goes on:'
  has(next)
  const back = { enabled: false, paused: 'returning' }
  const groups = [group('garden', back), group('orchard', back)]
  await read(view([me, ann, mika], groups, { returning: 'r1' }))
  has(next)
  assert(
    said().indexOf(next) < said().indexOf('Sharing is paused until you confirmNothing'),
  )
  await read(view([me, ann, mika], [group('garden'), group('orchard')]))
  hasNot('one more thing')
})

test('if bb can’t check what else waits, it says so after the button too', async (t) => {
  await open(t, joined())
  answer = () => says({ saved: ['garden', 'orchard'], next: 'unknown' })
  await click(go)
  has(
    'The readers are confirmed. We can’t check now whether there is anything else to decide. If there is, it appears here.',
  )
})

test('a refresh never swaps the names above a button that can be pressed', async (t) => {
  await open(t, joined())
  // The same list again: nothing moves, and the newer time counts.
  await read(joined({ started: 2, next: 'something' }))
  assert(button(only))
  await read(joined({ started: 2 }))
  const changed =
    'The people who can read this Space have just changed. The list above is no longer right.'
  hasNot(changed)
  await read(view([me, ann, zoe], both({ added: [zoe], gone: [kim], started: 2 })))
  has(`New: @mika.example · ID ${mika}`, changed)
  hasNot(zoe)
  assert(!button(go) && !button(only))
  assert(button('Stop sharing from Garden…'))
  await click(again)
  has(`New: No name · ID ${zoe}`, 'Can no longer read: @kim.example')
  hasNot(mika, changed)
  answer = () => says({ saved: ['garden', 'orchard'] })
  await click(go)
  assert.deepEqual(calls, [sent([me, ann, zoe], ['garden', 2], ['orchard', 2])])
})

test('a name doesn’t change above the button either, but a missing one can come', async (t) => {
  const first = { ...joined(), handles: { [me]: '@me.example' } }
  await open(t, first)
  has(`New: No name · ID ${mika}`)
  await read(joined())
  has(`New: @mika.example · ID ${mika}`)
  await read({ ...joined(), handles: { ...handles, [mika]: '@ann.example' } })
  has(`New: @mika.example · ID ${mika}`)
})

test('a name doesn’t change either if a missing one comes at the same time', async (t) => {
  const { [ann]: _, ...some } = handles
  await open(t, { ...joined(), handles: some })
  has(`New: @mika.example · ID ${mika}`, `now: you, ${ann} and @mika.example`)
  await read({ ...joined(), handles: { ...handles, [mika]: '@other.example' } })
  has(`New: @mika.example · ID ${mika}`, 'now: you, @ann.example and @mika.example')
})

test('a project that comes later isn’t confirmed, and one that goes isn’t named', async (t) => {
  await open(t, view([me, ann, mika], [asking('garden')]))
  await read(joined())
  has(
    'Nothing new is shared from Garden now. If you confirm, sharing starts again for this project, ',
  )
  answer = () => says({ saved: ['garden'] })
  await click(go)
  assert.deepEqual(calls, [sent([me, ann, mika], ['garden'])])
})

test('projects that no longer ask leave the card', async (t) => {
  await open(t, joined())
  const renamed = group('orchard', { enabled: false, paused: 'section-renamed' })
  await read(view([me, ann, mika], [asking('garden'), renamed]))
  has(
    'Nothing new is shared from Garden now. If you confirm, sharing starts again for this project, ',
  )
  // Exactly the people from before are back.
  await read(view([me, ann], [group('garden'), group('orchard')]))
  hasNot(title)
  has('Automatic sharing on')
})

test('if the list changed before the answer, nothing is confirmed', async (t) => {
  await open(t, joined())
  answer = () => ({ state: 'changed' })
  await click(go)
  has(
    'The people who can read this Space have just changed. The list above is no longer right.',
  )
  assert(!button(go))
  // The new list isn't there yet.
  assert.equal(button(again).disabled, true)
  await read(view([me, ann, mika, zoe], both({ added: [mika, zoe] })))
  assert.equal(button(again).disabled, false)
  hasNot(zoe)
  await click(again)
  has(zoe)
  assert(button(go))
})

test('what couldn’t be saved is named, and only that stays on the card', async (t) => {
  await open(t, joined())
  answer = () => says({ saved: ['garden'], failed: ['orchard'] })
  await click(go)
  const partly =
    'Confirmed for Garden. It couldn’t be saved for Orchard, and sharing stays paused there. Try again.'
  has(
    title,
    partly,
    'Nothing new is shared from Orchard now. If you confirm, sharing starts again for this project, ',
  )
  const next = asking('orchard', { started: 5 })
  await read(view([me, ann, mika], [group('garden'), next]))
  has(title, partly, 'Automatic sharing on')
  assert(button('Stop sharing…') && !button('Stop sharing from Garden…'))
  answer = () => says({ saved: ['orchard'] })
  await click(go)
  assert.deepEqual(calls.at(-1), sent([me, ann, mika], ['orchard', 5]))
  hasNot(title, partly)
  has('Confirmed. Sharing goes on')
})

test('if nothing was saved or nobody answered, the card stays and says so', async (t) => {
  await open(t, joined())
  const none =
    'Your confirmation couldn’t be saved for Garden and Orchard. Sharing stays paused there. Try again.'
  for (const said of [{ state: 'unsaved' }, says({ failed: ['garden', 'orchard'] })]) {
    answer = () => said
    await click(go)
    has(title, none)
    hasNot('Confirmed for')
  }
  answer = () => Promise.reject(Error('Offline'))
  await click(go)
  has(
    title,
    'We can’t tell whether this was saved. If the card still says that sharing is paused in a minute, try again.',
  )
  hasNot(none)
  assert.equal(button(go).disabled, false)
})

test('if the list can’t be read, nobody can confirm it', async (t) => {
  await open(t, joined())
  const lost = {
    ...{ status: 'unavailable', target, account: null, bindings: [], lookups: [] },
    ...{ snapshot: null },
    groups: ['garden', 'orchard', 'shed'].map((name) => group(name, { enabled: false })),
  }
  await read(lost)
  // Each project that waited for it says so, not only the one that was open.
  const cards = [...document.querySelectorAll('[aria-label="Project sharing"]')]
  assert.deepEqual(
    cards.map((card) => card.textContent.includes('We can’t check now who can read it')),
    [true, true, false],
  )
  has(
    'Sharing was paused when we last checkedThe people who can read this Space had changed. We can’t check now who can read it, so you can’t confirm it yet.',
  )
  // It could go on by itself once the Space is back.
  hasNot(title)
  hasNot(mika, 'Can’t tell whether this is shared')
  assert(!button(go))
  assert(button('Stop sharing from Garden…'))
  await read(view([me, ann, zoe], both({ added: [zoe] })))
  has(zoe)
  hasNot(mika)
  assert(button(go))
})

test('somebody who joins after the confirmation is asked about again', async (t) => {
  await open(t, joined())
  answer = () => says({ saved: ['garden', 'orchard'] })
  await click(go)
  await read(view([me, ann, mika, zoe], both({ added: [zoe], started: 9 })))
  has(title, `New: No name · ID ${zoe}`)
  hasNot('Confirmed.')
})

test('whoever can’t write gets no card, and stopping works from the card', async (t) => {
  await open(t, joined())
  await click('Stop sharing from Garden…')
  await click('Confirm stop sharing')
  assert.deepEqual(calls, [['stop', { projectId: 'garden', sectionId: 'garden' }]])
  await read(
    view([me, ann], [group('garden', { enabled: false, paused: 'writer' })], {
      account: { did: me, space, readers: [me], writers: [ann], writer: false },
    }),
  )
  hasNot(title)
  has('This account can’t write to the Space now.')
})

test('other browsers hear who was let in, and one press stops all of it', async (t) => {
  const row = (more) => ({ id: 'c1', at: at(14), readers: [mika], ...more })
  const on = (projectId, ...rows) => group(projectId, { joined: rows })
  const after = [on('garden', row()), on('orchard', row())]
  await open(t, joined())
  // This browser confirmed it.
  answer = () => says({ saved: ['garden', 'orchard'] })
  await click(go)
  await read(view([me, ann, mika], after))
  assert(!notice())
  // Another one knows the sections, and hasn't seen this.
  seen('garden', 'orchard')
  await act(async () => window.dispatchEvent(new window.Event('storage')))
  assert.match(
    notice(),
    /^New readers were confirmed for Garden and Orchard: @mika\.example, .*If you didn’t expect this, stop it here\.What is shared from these projects reaches them too\. You, @ann\.example and @mika\.example can read what is in the Space lab now\. What was shared stays there\. Droidspace has no record of who confirmed them\./,
  )
  answer = () => true
  calls.length = 0
  // Somebody of those isn't there any more, so this isn't true of them.
  await read(view([me, ann], after))
  assert(!notice().includes('reaches them'))
  await read(view([me, ann, mika], after))
  await click('Stop sharing from these 2 projects')
  assert.deepEqual(calls, [
    ['stop', { projectId: 'garden', sectionId: 'garden' }],
    ['stop', { projectId: 'orchard', sectionId: 'orchard' }],
  ])
  assert.match(notice(), /^Sharing stopped for Garden and Orchard\./)
  await click('Close')
})

test('keeping it ends the notice, and a newer one comes by itself', async (t) => {
  await open(t, joined())
  const rows = [{ id: 'c1', at: at(14), readers: [mika] }]
  await read(view([me, ann, mika], [group('garden', { joined: rows })]))
  await click('Keep it')
  assert(!notice())
  rows.push({ id: 'c2', at: at(15), readers: [zoe] })
  await read(view([me, ann, mika, zoe], [group('garden', { joined: [...rows] })]))
  assert.match(notice(), /^New readers were confirmed for Garden: did:web:zoe\.invalid, /)
  assert(!notice().includes('mika.example, '))
  assert.match(notice(), /What is shared from this project reaches them too\./)
  assert(button('Stop sharing'))
})

test('a notice about paused sharing says who has to do something', async (t) => {
  await open(t, joined())
  seen('orchard')
  await act(async () => window.dispatchEvent(new window.Event('storage')))
  assert.match(
    notice(),
    /Sharing is paused until you confirm who can read\. When it goes on, new messages in the section “Shared · garden” go to the Space lab\./,
  )
  // Also if a filter was changed.
  seen('garden', 'orchard')
  const loosened = [{ id: 'l1', at: at(10), from: { 'local-path': 'skip' } }]
  await read(view([me, ann, mika], [asking('garden', {}, { loosened })]))
  assert.match(
    notice(),
    /When it goes on, new messages in the section “Shared · garden” are shared/,
  )
})

test('the card stays as it is until the answer, also if the new state is faster', async (t) => {
  await open(t, joined())
  let reply
  answer = () => new Promise((go) => (reply = go))
  await click(go)
  const before = document.querySelector(
    '[aria-label="Project sharing"] .ds-stack',
  ).textContent
  assert.equal(button(go).disabled, true)
  await read(view([me, ann, mika], [group('garden'), group('orchard')]))
  assert.equal(
    document.querySelector('[aria-label="Project sharing"] .ds-stack').textContent,
    before,
  )
  await act(async () => reply(says({ saved: ['garden', 'orchard'] })))
  has('Confirmed. Sharing goes on', 'Automatic sharing on')
  hasNot(title)
})
