import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'

const space = 'at:space/did:web:test.invalid/at.droidspace.project/demo'
const me = 'did:web:writer.invalid'
const guest = 'did:web:guest.invalid'
const at = (rkey, type = 'message') => ({
  ...{ space, repo: guest, collection: 'at.droidspace.project.' + type, rkey },
})
const home = at('home', 'thread')
const row = ({ space, ...id }, value) => ({
  ...id,
  value: { createdAt: '2026-05-01T12:00:00.000Z', ...value },
})
const connected = {
  account: { did: me, space, readers: [me, guest], writer: true },
  handles: { [me]: '@writer.test', [guest]: '@guest.test' },
  groups: [],
  lookups: [],
  mirrors: [],
  saved: [],
  canManage: true,
  status: 'connected',
  snapshot: {
    space,
    records: [
      row(home, { title: 'Watering' }),
      row(at('answer'), {
        ...{ thread: home, speaker: 'user', kind: 'exchange', text: 'Wait a minute.' },
      }),
    ],
  },
  target: { space, did: me, connectionId: 'one' },
  bindings: [{ projectId: 'garden', id: 'local', target: home }],
}
const dom = new JSDOM('<div id="root"></div><input id="composer">', {
  url: 'https://bb.test',
})
globalThis.window = dom.window
globalThis.document = window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { HTMLElement, HTMLDialogElement, HTMLInputElement, HTMLTextAreaElement } = window
HTMLElement.prototype.scrollIntoView = () => {}
// Like a browser, a dialog takes the focus when it opens, and gives it away when it closes.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true
  this.querySelector('button').focus()
}
HTMLDialogElement.prototype.close = function () {
  this.open = false
  document.activeElement.blur()
}
const { createRoot } = await import('react-dom/client')
let state, answer, connection, path, render, reply
const channels = new Map()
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
        channels.set(name, (channels.get(name) ?? new Set()).add(fn))
        return () => channels.get(name).delete(fn)
      }, [name, fn]),
    useBbContext: () => ({ projectId: 'garden' }),
    experimental_Icon: () => null,
    experimental_useSidebarThreads: () => ({
      threads: [{ id: 'local', projectId: 'garden', title: 'Fence' }],
      projects: [{ id: 'garden', name: 'Garden' }],
    }),
    useRpc: () => ({
      call: async (method, input) => {
        if (method === 'state') return (await answer?.promise) ?? state
        if (method === 'sharing') return { groups: state.groups, lookups: [] }
        return (await reply?.(method, input)) ?? {}
      },
    }),
    useBbNavigate: () => ({
      toPluginPanel: (_, options) => {
        path = options?.subPath ?? ''
        render()
      },
      toThread() {},
    }),
  },
}
const slots = {}
;(await import('./dist/app.js')).default({
  slots: new Proxy({}, { get: (_, k) => (slot) => (slots[k] = slot) }),
})
const button = (text, from = document) =>
  [...from.querySelectorAll('button')].find((b) => b.textContent.startsWith(text))
const click = async (text, from) => {
  assert.ok(button(text, from), text)
  await act(async () => button(text, from).click())
}
const write = (field, value) =>
  act(async () => {
    const { prototype } =
      field.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value)
    field.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
const said = () => document.querySelector('#root').textContent
async function panel(t, first = connected) {
  ;[state, answer, connection, path, reply] = [first, undefined, 'connected', '']
  const root = createRoot(document.querySelector('#root'))
  t.after(() => act(async () => root.unmount()))
  render = () =>
    root.render(React.createElement(slots.navPanel.component, { subPath: path }))
  await act(async () => render())
}
const message = async () => {
  await click('History')
  await click('Watering')
  return document.querySelector('article')
}
// How to get to each field in which somebody writes, and how to find it.
const fields = {
  'the search': async () => {
    await click('History')
    return 'input[type=search]'
  },
  'a decision': async () => {
    await click('Write down a decision', await message())
    return 'textarea[aria-label="What was decided?"]'
  },
  'a question': async () => {
    await click('Ask or copy context', await message())
    return 'article fieldset textarea'
  },
  'a new Space': async () => {
    await click('＋')
    await click('Create', document.querySelector('dialog'))
    return 'dialog input[placeholder=Firefly]'
  },
  'an invitation': async () => {
    await click('＋')
    await click('Join', document.querySelector('dialog'))
    return 'dialog input[type=password]'
  },
  'the handle of a new owner': async () => {
    await fields['a new Space']()
    return 'dialog input[autocomplete=username]'
  },
  'a setup link': async () => {
    const local = { token: 'proof', challenge: 'c'.repeat(64) }
    reply = (_, input) => input?.action === 'local' && { local }
    await click('＋')
    // The pairing code comes first.
    for (let i = 0; i < 100 && !button('Use a private setup link'); i++)
      await act(() => new Promise((done) => setTimeout(done, 5)))
    await click('Use a private setup link')
    return 'dialog input[type=password]'
  },
  'the handle of a teammate': async () => {
    await click('Settings')
    await click('Invite a teammate')
    return 'dialog input[placeholder="@teammate.example.org"]'
  },
  'the filter of what is shared': async () => {
    await click('What I’m sharing')
    return 'dialog input[aria-label="Filter outgoing threads"]'
  },
  'a title for the sidebar': async () => {
    await click('Watch')
    return 'dialog input[maxlength="100"]'
  },
}
// Everything is dropped and read again.
const drops = {
  'a changed connection': async (meanwhile) => {
    answer = Promise.withResolvers()
    await act(async () => channels.get('changed').forEach((fn) => fn()))
    await meanwhile()
    await act(async () => answer.resolve(connected))
  },
  'a failed read': async (meanwhile) => {
    state = { ...connected, status: 'unavailable', account: null, snapshot: null }
    await act(async () => channels.get('updated').forEach((fn) => fn()))
    await meanwhile()
    state = connected
    await act(async () => channels.get('updated').forEach((fn) => fn()))
  },
}
for (const [name, reach] of Object.entries(fields))
  for (const [why, drop] of Object.entries(drops))
    test(`${name} keeps its text and the cursor after ${why}`, async (t) => {
      await panel(t)
      const field = await reach()
      const find = () => document.querySelector(field)
      assert.ok(find(), said())
      await write(find(), 'Leave a minute')
      find().focus()
      find().setSelectionRange(6, 7)
      await drop(async () => assert.doesNotMatch(said(), /Watering|Wait a minute/))
      assert.equal(find()?.value, 'Leave a minute')
      assert(document.activeElement === find(), 'focus')
      assert.deepEqual([find().selectionStart, find().selectionEnd], [6, 7])
    })
test('the cursor is not taken from where somebody put it meanwhile', async (t) => {
  await panel(t)
  const field = await fields['the search']()
  document.querySelector(field).focus()
  const composer = document.querySelector('#composer')
  await drops['a changed connection'](async () => composer.focus())
  assert(document.activeElement === composer)
})
test('what somebody closes is not kept', async (t) => {
  await panel(t)
  const field = await fields['a new Space']()
  await write(document.querySelector(field), 'Secret plan')
  await click('×')
  await fields['a new Space']()
  assert.notEqual(document.querySelector(field).value, 'Secret plan')
})
// A mouse, on a panel that covers 100 to 300 both ways. What lies beside it is its backdrop,
// for which a browser names the panel itself, as for the padding and the scrollbar.
const dialog = () => document.querySelector('dialog')
const [beside, below, padding] = [
  [20, 20],
  [200, 310],
  [105, 105],
]
async function press(down, up = down, [from, to] = [dialog(), dialog()]) {
  dialog().getBoundingClientRect = () => ({ left: 100, top: 100, right: 300, bottom: 300 })
  const send = (type, target, [clientX, clientY]) =>
    target.dispatchEvent(
      new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY }),
    )
  await act(async () => {
    send('pointerdown', from, down)
    send('pointerup', to, up)
    // A click goes to what both have in common.
    send('click', from === to ? to : dialog(), up)
  })
}
const sharing = {
  ...connected,
  groups: [
    {
      ...{ projectId: 'garden', name: 'Shared', sectionId: 'one', enabled: true, note: '' },
      ...{ space, did: me, recent: [{ state: 'published', updatedAt: 1, turnKey: 'one' }] },
    },
  ],
}
const reading = {
  'What I’m sharing': async () => click('What I’m sharing'),
  'Space readers': async () => {
    await click('Settings')
    await click('View all')
  },
  'Recent activity': async () => {
    await click('Settings')
    await click('View activity')
  },
}
for (const [title, reach] of Object.entries(reading)) {
  test(`one click beside "${title}" closes it`, async (t) => {
    await panel(t, sharing)
    for (const place of [beside, below]) {
      await reach()
      assert.equal(dialog().querySelector('h2').textContent, title)
      await press(place)
      assert(!dialog(), 'still open')
    }
  })
  test(`"${title}" stays unless the pointer goes down and up beside it`, async (t) => {
    await panel(t, sharing)
    await reach()
    const text = dialog().querySelector('h2')
    await press(padding)
    await press([150, 150], [150, 150], [text, text])
    // Somebody selects text and lets go outside, or the other way round.
    await press([150, 150], beside, [text, dialog()])
    await press(padding, beside)
    await press(beside, padding)
    await press(beside, [150, 150], [dialog(), text])
    // The keyboard and a screen reader press without a place.
    await press([0, 0], [0, 0], [text, text])
    assert(dialog(), 'closed')
    await press(beside)
    assert(!dialog(), 'still open')
  })
  test(`"${title}" ends with a button to close it`, async (t) => {
    await panel(t, sharing)
    await reach()
    const last = [...dialog().querySelectorAll('button,input,a')].at(-1)
    assert.equal(last.textContent, 'Close')
    assert(!last.nextElementSibling && !last.parentElement.nextElementSibling, 'not last')
    await act(async () => last.click())
    assert(!dialog(), 'still open')
  })
}
test('a click beside "Add a Space" or "Change filter" loses nothing', async (t) => {
  await panel(t, sharing)
  const field = await fields['a new Space']()
  await write(document.querySelector(field), 'Firefly')
  await press(beside)
  assert.equal(document.querySelector(field)?.value, 'Firefly')
  assert.equal(button('Close', dialog()), undefined)
  await click('×')
  await click('Settings')
  await click('Change filter')
  const paths = () => dialog()?.querySelectorAll('select')[2]
  assert.equal(paths().value, 'share')
  await act(async () => {
    paths().value = 'redact'
    paths().dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  await press(beside)
  assert.equal(paths()?.value, 'redact')
  assert.equal(button('Close', dialog()), undefined)
})
test('a question for evidence comes back with its results', async (t) => {
  await panel(t)
  const field = await fields['the search']()
  await click('Evidence')
  await write(document.querySelector(field), 'watering')
  await act(async () =>
    document
      .querySelector('form')
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })),
  )
  assert.match(said(), /Matched watering/)
  await drops['a changed connection'](() => {})
  assert.match(said(), /Matched watering/)
})
test('a search that somebody left does not come back', async (t) => {
  await panel(t)
  const field = await fields['the search']()
  await write(document.querySelector(field), 'watering')
  await drops['a changed connection'](() => {})
  await click('Settings')
  await click('History')
  assert.equal(document.querySelector(field).value, '')
})
test('a search does not come back after the panel showed another account', async (t) => {
  await panel(t)
  const field = await fields['the search']()
  await write(document.querySelector(field), 'watering')
  const own = connected
  const other = { ...own, account: { ...own.account, did: guest } }
  for (const next of [other, own]) {
    state = next
    await act(async () => channels.get('changed').forEach((fn) => fn()))
    assert.equal(document.querySelector(field).value, '')
  }
})
test('a form that was finished while the page was away does not come back', async (t) => {
  await panel(t)
  const saved = [{ id: 'old', space, identifier: me }]
  state = { ...connected, saved }
  await act(async () => channels.get('updated').forEach((fn) => fn()))
  const field = await fields['a setup link']()
  await write(document.querySelector(field), 'Finished')
  const review = { token: 'x', readers: [me], writer: true, handles: {} }
  const done = Promise.withResolvers()
  reply = (_, input) => (input?.action === 'confirm' ? done.promise : review)
  await click('Review saved access')
  // Nobody has a name here. The review still says who.
  assert.match(document.querySelector('dialog').textContent, new RegExp(`${me} · Writer`))
  assert.match(
    document.querySelector('dialog').textContent,
    /Owned by did:web:.*Current readers · did:web:/,
  )
  await click('Reconnect this Space')
  await drops['a changed connection'](() => done.resolve(true))
  assert.ok(!document.querySelector('dialog'))
  await fields['a setup link']()
  assert.equal(document.querySelector(field).value, '')
})
const answered = () => {
  const [thread, source] = [home, at('answer')].map((ref, i) => ({
    ...{ ref, revision: 'v1', id: String(i).repeat(64), untrusted: true },
    ...{ createdAt: '2026-05-01T12:00:00.000Z', kind: i ? 'exchange' : 'thread' },
    ...(i && { threadId: '0'.repeat(64), text: 'Wait a minute.' }),
  }))
  return [thread, source]
}
const shares = (written) => async (method, input) => {
  if (method !== 'conversation') return
  const { action, target, text, to, approval } = input.request
  const base = { untrusted: true, automaticSharing: false, space }
  const kind = action === 'decision' ? 'decision' : 'question'
  if (approval) return written()
  return {
    ...{ ...base, preview: true, writer: me, audience: 'All Space readers' },
    ...{ readers: [me, guest], approval: 'a'.repeat(64), sources: answered() },
    later: { total: 0, through: false, items: [], missing: false },
    draft: {
      ...{ $type: 'at.droidspace.project.message', thread: home, kind, speaker: 'user' },
      ...{ text, citations: [{ ...target, cid: 'v1' }], ...(to && { to: [to] }) },
    },
  }
}
const own = { ...at('review_' + 'a'.repeat(64)), repo: me }
test('a question that was published while the page was away does not come back', async (t) => {
  await panel(t)
  const field = await fields['a question']()
  await write(document.querySelector(field), 'How long?')
  const done = Promise.withResolvers()
  reply = shares(() => done.promise)
  await click('Preview')
  await click('Approve and publish')
  await drops['a changed connection'](() =>
    done.resolve({ published: true, id: 'b'.repeat(64), ref: own }),
  )
  assert.equal(document.querySelector(field).value, '')
})
test('what was shared stays in view when the Space was read again', async (t) => {
  await panel(t)
  const field = await fields['a decision']()
  await write(document.querySelector(field), 'Wait two minutes')
  reply = shares(() => ({ published: true, created: true, id: 'b'.repeat(64), ref: own }))
  await click('Preview')
  await click('Share this decision')
  const seen = []
  t.mock.method(HTMLElement.prototype, 'scrollIntoView', function () {
    seen.push(this.textContent)
  })
  const read = async (records) => {
    const { snapshot } = connected
    state = { ...connected, snapshot: { ...snapshot, records } }
    await act(async () => channels.get('updated').forEach((fn) => fn()))
  }
  const { records } = connected.snapshot
  // This read began before the decision was there.
  await read([...records])
  assert.equal(seen.length, 0)
  await read([...records, row(own, { ...records[1].value, text: 'Wait two minutes' })])
  assert.match(seen.join(), /^Shared with 2 readers/)
  // Later reads leave the page where it is.
  await read([...records])
  assert.equal(seen.length, 1)
})
test('Follow stays in place while the Space is read again, and so does a click', async (t) => {
  await panel(t)
  await message()
  const until = async (label) => {
    for (let i = 0; i < 100 && !button(label); i++)
      await act(() => new Promise((done) => setTimeout(done, 5)))
    assert.ok(button(label), label)
  }
  await until('Follow')
  const follow = button('Follow')
  const { snapshot } = connected
  const read = async () => {
    state = { ...connected, snapshot: { ...snapshot, records: [...snapshot.records] } }
    await act(async () => channels.get('updated').forEach((fn) => fn()))
  }
  await read()
  assert(button('Follow') === follow, 'the same button')
  await click('Follow')
  await until('Unfollow')
  // Long enough for a check that began before the click.
  await act(() => new Promise((done) => setTimeout(done, 50)))
  assert(button('Unfollow') === follow, 'still the same button, and followed')
})
