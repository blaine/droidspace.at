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
// bb's menu looks for these.
for (const key of ['Node', 'NodeFilter', 'Element', 'HTMLElement', 'MutationObserver'])
  globalThis[key] = window[key]
for (const key of ['CustomEvent', 'Event', 'getComputedStyle'])
  globalThis[key] = window[key]
const { HTMLDialogElement, HTMLInputElement, HTMLTextAreaElement } = window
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
const garden = { id: 'garden', name: 'Garden' }
let projects = [garden]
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
      projects,
    }),
    useRpc: () => ({
      call: async (method, input) => {
        if (method === 'state') return (await answer?.promise) ?? state
        if (method === 'sharing') return { groups: state.groups, lookups: state.lookups }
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
  assert(!button('Close', dialog()))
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
  assert(!button('Close', dialog()))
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

// Somebody's own conversation. The newest message is by the guest, and all that the guest
// shared is hidden once they lose access.
const talk = { ...home, repo: me }
const spoke = { thread: talk, speaker: 'user', kind: 'exchange' }
const asked = { ...at('asked'), repo: me }
const newest = at('newest')
const talked = {
  ...connected,
  snapshot: {
    space,
    records: [
      row(talk, { title: 'Watering' }),
      row(asked, { ...spoke, text: 'How long do we wait?' }),
      row(newest, { ...spoke, createdAt: '2026-05-02T12:00:00.000Z', text: 'A minute.' }),
    ],
  },
}
const without = (...gone) => ({
  ...talked,
  snapshot: {
    space,
    records: talked.snapshot.records.filter(
      ({ repo, rkey }) => !gone.some((at) => at.repo === repo && at.rkey === rkey),
    ),
  },
})
const read = async (next) => {
  state = next
  await act(async () => channels.get('updated').forEach((fn) => fn()))
}
const words = 'textarea[aria-label="What was decided?"]'
const typed = () => document.querySelector(words)?.value
const decides = (written) => async (method, input) => {
  if (method !== 'conversation') return
  const { text, citations, approval } = input.request
  if (approval) return written()
  const source = (ref, more) => ({
    ...{ ref, revision: 'v1', id: 'c'.repeat(64), createdAt: '2026-05-01T12:00:00.000Z' },
    ...{ untrusted: true, threadId: 'c'.repeat(64), kind: 'exchange', ...more },
  })
  return {
    ...{ untrusted: true, automaticSharing: false, space, preview: true, writer: me },
    ...{ audience: 'All Space readers', readers: [me, guest], approval: 'a'.repeat(64) },
    sources: [source(talk), ...citations.map((at) => source(at, { text: 'Words' }))],
    later: { total: 0, through: false, items: [], missing: false },
    draft: {
      ...{ $type: 'at.droidspace.project.message', thread: talk, kind: 'decision' },
      ...{
        speaker: 'user',
        text,
        citations: citations.map((at) => ({ ...at, cid: 'v1' })),
      },
    },
  }
}
// From History, like somebody who reads: the row opens the newest message.
async function deciding(t) {
  await panel(t, talked)
  await begins()
}
async function begins() {
  await click('History')
  await click('Watering')
  assert.match(document.querySelector('article[aria-current]').textContent, /A minute/)
  await click('Write down a decision', document.querySelector('article[aria-current]'))
  await write(document.querySelector(words), 'We wait one minute')
}
test('a decision goes on when the message it was started on can’t be read any more', async (t) => {
  await deciding(t)
  reply = decides(() => ({ published: true, created: true, id: 'b'.repeat(64), ref: own }))
  await click('Preview')
  assert.ok(button('Share this decision'))
  await read(without(newest))
  assert.match(said(), /This can’t be read here now\./)
  assert.match(said(), /Your decision isn’t shared\. Your text isn’t lost\./)
  assert.doesNotMatch(said(), /A minute|How long/)
  await click('Go on writing')
  assert.equal(typed(), 'We wait one minute')
  assert(document.activeElement === document.querySelector(words), 'focus')
  assert.match(
    said(),
    /Nothing was shared\. The message on which you started this decision can’t be read any more, but you can go on here\./,
  )
  assert.match(said(), /1 message that you cited can’t be read any more/)
  assert.match(
    said(),
    /Choose Add to the decision on a message of this conversation that says what you wrote down, or a part of it\./,
  )
  assert.ok(button('Preview').disabled)
  assert.doesNotMatch(said(), /this message/, 'none is there to read')
  // The conversation has one form, and its messages can be cited in it.
  assert.ok(!button('Write down a decision'))
  await click('Add to the decision')
  await click('Preview')
  const requests = []
  const share = decides(() => ({
    ...{ published: true, created: true, id: 'b'.repeat(64), ref: own },
  }))
  reply = (method, input) => {
    if (method === 'conversation') requests.push(input.request)
    return share(method, input)
  }
  await click('Share this decision')
  assert.deepEqual(requests[0].citations, [asked])
  assert.match(said(), /Shared with 2 readers/)
  assert.doesNotMatch(said(), /Nothing was shared|can’t be read any more/)
  await click('Close')
  assert.doesNotMatch(said(), /Shared with/)
  assert.ok(button('Write down a decision'))
})
test('it also goes on in a conversation that is open at another message', async (t) => {
  await deciding(t)
  path = encodeURIComponent(JSON.stringify(asked))
  await act(async () => render())
  assert.equal(typed(), 'We wait one minute')
  await read(without(newest))
  assert.equal(typed(), 'We wait one minute')
  assert.match(said(), /How long do we wait/)
  // It is where it was if the message comes back, with what it cited.
  await read(talked)
  assert.equal(typed(), 'We wait one minute')
  assert.doesNotMatch(said(), /can’t be read any more/)
  assert.match(document.querySelector(words).closest('article').textContent, /A minute/)
  await read(without(newest))
  // Nothing brings it back, so this asks first.
  await click('Discard this text…')
  assert.match(said(), /This deletes your text\. You can’t undo it\./)
  assert(document.activeElement === button('Keep it'), 'focus')
  await click('Keep it')
  assert(document.activeElement === button('Discard this text…'), 'focus')
  assert.equal(typed(), 'We wait one minute')
  await write(document.querySelector(words), ' ')
  assert.ok(!button('Discard this text') && button('Close'))
  await write(document.querySelector(words), 'We wait one minute')
  await click('Discard this text…')
  await click('Discard this text')
  assert.equal(typed(), undefined)
  assert.ok(button('Write down a decision'))
  await read(talked)
  assert.equal(typed(), undefined)
})
test('if the whole conversation is gone, the text can still be copied', async (t) => {
  await deciding(t)
  await read(without(talk, newest))
  assert.match(said(), /This can’t be read here now\..*Your decision isn’t shared/)
  assert.ok(!button('Go on writing'))
  const copy = document.querySelector('textarea[aria-label="Your text"]')
  assert.equal(copy.value, 'We wait one minute')
  assert.ok(copy.readOnly)
  assert.match(said(), /You can’t share it here any more\. Copy your text if you still/)
  assert.match(said(), /It’s gone when you leave Droidspace or load this page again\./)
  const copied = []
  const clipboard = { writeText: async (text) => void copied.push(text) }
  t.after(() => delete navigator.clipboard)
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true })
  await click('Copy your text')
  assert.deepEqual(copied, ['We wait one minute'])
  assert.match(said(), /Copied/)
  clipboard.writeText = async () => {
    throw Error()
  }
  await click('Copy your text')
  assert.match(said(), /Select the text and copy it yourself\./)
  assert.doesNotMatch(said(), /Copied/)
  await click('Discard this text…')
  assert.match(said(), /This deletes your text\. You can’t undo it\./)
  await click('Keep it')
  assert.equal(copy.value, 'We wait one minute')
  // Another account in this panel never sees it.
  await read({
    ...without(talk, newest),
    account: { ...connected.account, did: guest },
  })
  assert.match(said(), /This can’t be read here now\./)
  assert.ok(!document.querySelector('textarea[aria-label="Your text"]'))
})
test('with several Spaces, the page stays in the Space of the gone message', async (t) => {
  const orchard = space + '-orchard'
  const other = {
    ...connected,
    account: { ...connected.account, space: orchard },
    snapshot: { space: orchard, records: [] },
    target: { ...connected.target, space: orchard, connectionId: 'other' },
    bindings: [],
  }
  const both = (one) => ({ ...other, spaces: [other, one] })
  await panel(t, both(talked))
  assert.match(said(), /demo-orchard/)
  // From a link, so nobody chose the Space.
  path = encodeURIComponent(JSON.stringify(newest))
  await act(async () => render())
  await click('Write down a decision', document.querySelector('article[aria-current]'))
  await write(document.querySelector(words), 'We wait one minute')
  await read(both(without(newest)))
  assert.match(said(), /This can’t be read here now\..*Your text isn’t lost/)
  await click('Go on writing')
  assert.equal(typed(), 'We wait one minute')
})
test('what was shared stays said when the message goes away after it', async (t) => {
  await deciding(t)
  reply = decides(() => ({ published: true, created: true, id: 'b'.repeat(64), ref: own }))
  await click('Preview')
  await click('Share this decision')
  assert.match(said(), /Shared with 2 readers/)
  const next = without(newest)
  next.snapshot.records.push(
    row(own, { ...spoke, kind: 'decision', text: 'We wait one minute' }),
  )
  await read(next)
  assert.match(said(), /This can’t be read here now\..*Shared with 2 readers/)
  assert.doesNotMatch(said(), /isn’t shared|isn’t lost/)
  await click('Open the decision')
  assert.match(document.querySelector('article[aria-current]').textContent, /We wait one/)
  assert.equal(typed(), undefined)
})
const outcomes = {
  'was shared': {
    end: (done) =>
      done.resolve({ published: true, created: true, id: 'b'.repeat(64), ref: own }),
    says: /Shared with 2 readers/,
    text: undefined,
  },
  'was refused': {
    end: (done) =>
      done.resolve({ refused: 'Too old. Nothing was shared.', reason: 'expired' }),
    says: /Too old\. Nothing was shared\. .*Your text isn’t lost/,
    text: 'We wait one minute',
  },
  'got no answer': {
    end: (done) => done.reject(Error()),
    says: /We can’t tell whether your decision was shared\. Look under Decisions first\..*Your text isn’t lost/,
    text: 'We wait one minute',
  },
}
for (const [name, { end, says, text }] of Object.entries(outcomes))
  for (const [where, begin] of Object.entries({
    'and its message went away': () => read(without(newest)),
    'and all was dropped and read again': async () => {
      await drops['a changed connection'](() => {
        state = without(newest)
        answer.resolve(state)
      })
    },
  }))
    test(`the page says it if a decision ${name} ${where}`, async (t) => {
      await deciding(t)
      const done = Promise.withResolvers()
      reply = decides(() => done.promise)
      await click('Preview')
      await click('Share this decision')
      await begin()
      assert.match(said(), /Your decision is being shared…/)
      assert.doesNotMatch(said(), /isn’t shared|Go on writing/)
      await act(async () => end(done))
      assert.match(said(), says)
      assert.equal(!!button('Go on writing'), !!text)
      if (text) await click('Go on writing')
      else await click('← All threads').then(() => click('Watering'))
      assert.equal(typed(), text)
    })
// The result of a share belongs to its decision, wherever somebody is when it comes.
const ends = (name, done) => act(async () => outcomes[name].end(done))
const cantTell =
  /We can’t tell whether (your|this) decision was shared\. Look under Decisions/
const denies = /Nothing (was|is) shared|isn’t shared/
async function sending(t) {
  await deciding(t)
  const done = Promise.withResolvers()
  let sent = 0
  reply = decides(() => {
    sent++
    return done.promise
  })
  await click('Preview')
  await click('Share this decision')
  return { done, sent: () => sent }
}
test('after a share without an answer, nothing says that it wasn’t shared', async (t) => {
  const { done } = await sending(t)
  await read(without(newest))
  await ends('got no answer', done)
  await click('Go on writing')
  assert.match(
    said(),
    /before you go on\. Your text stays here\. If the decision is there, choose Discard this text…\. If it isn’t, you can go on here\. The message on which you started it can’t be read any more\./,
  )
  assert.equal(said().match(/We can’t tell/g).length, 1, 'not again below the form')
  assert.doesNotMatch(said(), denies)
  await click('Discard this text…')
  assert.match(said(), /can’t undo it\. If the decision was shared, it stays shared\./)
  await click('Keep it')
  // Also with other words, another choice, in the preview, and after a refusal.
  await write(document.querySelector(words), 'We wait two minutes')
  await click('Add to the decision')
  assert.match(said(), cantTell)
  assert.doesNotMatch(said(), denies)
  await click('Preview')
  assert.ok(button('Share this decision'))
  assert.match(
    said(),
    /We can’t tell whether you have shared this decision before\. If you have, this can make a second one\. Look under Decisions first\./,
  )
  assert.doesNotMatch(said(), /isn’t shared|Nothing (was|is) shared/)
  reply = async () => ({ refused: 'Too old. Nothing was shared.', reason: 'expired' })
  await click('Share this decision')
  assert.match(said(), /Too old\./)
  assert.doesNotMatch(said(), denies)
  await read(without(newest, talk))
  assert.match(said(), cantTell)
  assert.doesNotMatch(said(), denies)
  await read(without(newest))
  // Until one share has arrived.
  reply = decides(() => ({ published: true, created: true, id: 'b'.repeat(64), ref: own }))
  await click('Preview again')
  await click('Share this decision')
  assert.match(said(), /Shared with 2 readers/)
  assert.doesNotMatch(said(), cantTell)
})
test('the preview after a share without an answer says it once, above its button', async (t) => {
  const { done } = await sending(t)
  await ends('got no answer', done)
  assert.match(said(), cantTell)
  await click('Preview')
  assert.match(said(), /Look under Decisions first\.Share this decision/)
  assert.equal(said().match(/We can’t tell/g).length, 1)
  await click('Change the text')
  assert.match(said(), cantTell)
})
test('a share without an answer lets the panel read the Space again at once', async (t) => {
  const { done } = await sending(t)
  const { snapshot } = talked
  const arrived = row(own, { ...spoke, kind: 'decision', text: 'It has arrived' })
  // Nobody tells the panel about it.
  state = { ...talked, snapshot: { ...snapshot, records: [...snapshot.records, arrived] } }
  await ends('got no answer', done)
  assert.match(said(), /It has arrived/)
  assert.match(said(), cantTell)
})
test('it stays so if somebody typed before the message went away', async (t) => {
  const { done } = await sending(t)
  await ends('got no answer', done)
  await write(document.querySelector(words), 'We wait two minutes')
  assert.match(said(), cantTell)
  await read(without(newest))
  assert.match(said(), cantTell)
  assert.doesNotMatch(said(), denies)
})
test('while a share is on its way, no other form can send the decision again', async (t) => {
  const { done, sent } = await sending(t)
  await read(without(newest))
  await click('← All threads')
  await click('Watering')
  assert.match(said(), /Working…/)
  assert.ok(document.querySelector(words).closest('fieldset').disabled)
  assert.ok(button('Discard this text…').disabled)
  assert.doesNotMatch(said(), denies)
  // Not after another choice either, or after it was closed and opened again.
  await click('Add to the decision')
  assert.ok(document.querySelector(words).closest('fieldset').disabled)
  await read(talked)
  await click('Close')
  const start = [...document.querySelectorAll('article')].find((one) =>
    one.textContent.includes('A minute.'),
  )
  await click('Write down a decision', start)
  assert.ok(document.querySelector(words).closest('fieldset').disabled)
  assert.match(said(), /Working…/)
  // Any other page that can't be read says the same.
  path = encodeURIComponent(JSON.stringify(at('never')))
  await act(async () => render())
  assert.match(said(), /can’t be read here now.*Your decision is being shared…/)
  assert.doesNotMatch(said(), denies)
  assert.equal(sent(), 1)
  await ends('was shared', done)
  assert.match(said(), /Shared with 2 readers/)
})
test('another choice during a share does not make it unshared', async (t) => {
  const { done } = await sending(t)
  await click('Add to the decision')
  await read(without(newest))
  assert.match(said(), /Your decision is being shared…/)
  assert.doesNotMatch(said(), denies)
  await ends('was shared', done)
  assert.match(said(), /Shared with 2 readers/)
})
for (const name of Object.keys(outcomes))
  test(`a decision that ${name} says so only in its own form`, async (t) => {
    const { done } = await sending(t)
    const [first, second] = ['A minute.', 'How long do we wait?'].map(
      (text) => () =>
        [...document.querySelectorAll('article')].find((one) =>
          one.textContent.includes(text),
        ),
    )
    await click('Close', first())
    await click('Write down a decision', second())
    await write(document.querySelector(words), 'Another one')
    await ends(name, done)
    assert.equal(typed(), 'Another one')
    assert.ok(second().contains(document.querySelector(words)))
    assert.doesNotMatch(said(), /Shared with|Too old|can’t tell/)
    // Whoever opens the first one again learns what became of it, and can go on after that.
    await click('Close', second())
    await click('Write down a decision', first())
    assert.match(
      said(),
      { 'was shared': /Shared with/, 'was refused': /Too old/, 'got no answer': cantTell }[
        name
      ],
    )
    if (name !== 'was shared') return assert.equal(typed(), 'We wait one minute')
    await click('Close', first())
    await click('Write down a decision', first())
    assert.equal(typed(), '')
    assert.doesNotMatch(said(), /Shared with/)
  })
test('a discarded decision leaves nothing behind for the next one', async (t) => {
  await deciding(t)
  await click('Add to the decision')
  await read(without(newest))
  await click('Go on writing')
  await click('Discard this text…')
  await click('Discard this text')
  await read(talked)
  const start = [...document.querySelectorAll('article')].at(-1)
  await click('Write down a decision', start)
  assert.equal(typed(), '')
  assert.equal(document.querySelectorAll('article fieldset blockquote').length, 1)
})
test('whoever can’t write any more can still copy the text', async (t) => {
  await deciding(t)
  await read({ ...talked, account: { ...connected.account, writer: false } })
  assert.match(
    said(),
    /How long do we wait.*Your decision isn’t shared\. You can’t share it/,
  )
  assert.equal(typed(), undefined, 'no form that would be refused')
  assert.equal(
    document.querySelector('textarea[aria-label="Your text"]').value,
    'We wait one minute',
  )
})
test('a gone message says nothing about a decision if there is none', async (t) => {
  await panel(t, talked)
  await click('History')
  await click('Watering')
  await click('Write down a decision', document.querySelector('article[aria-current]'))
  await read(without(newest))
  assert.match(said(), /This can’t be read here now\./)
  assert.doesNotMatch(said(), /[Yy]our (decision|text)|Go on writing/)
})
// The same for a question or a reply.
const third = 'did:web:third.invalid'
const trio = (one, readers) => ({
  ...one,
  account: { ...connected.account, readers },
  handles: { ...connected.handles, [third]: '@third.test' },
})
const all = trio(talked, [me, guest, third])
// The guest is gone, with what they shared.
const left = (...gone) => trio(without(newest, ...gone), [me, third])
const wonder = 'textarea[data-field=message]'
const asking = () => document.querySelector(wonder)?.value
const pick = (label, value) =>
  act(async () => {
    const field = [...document.querySelectorAll('label')]
      .find((one) => one.textContent.startsWith(label))
      .querySelector('select')
    field.value = value
    field.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
async function wonders(t, first = all) {
  await panel(t, first)
  await click('History')
  await click('Watering')
  const start = document.querySelector('article[aria-current]')
  await click(button('Ask or copy context', start) ? 'Ask or copy' : 'Reply, ask', start)
  await write(document.querySelector(wonder), 'Also in winter?')
}
const publishes =
  (written, requests = []) =>
  async (method, input) => {
    if (method !== 'conversation') return
    const { action, text, target, to, approval, me: writer } = input.request
    requests.push(input.request)
    if (approval) return written()
    const source = (ref, more) => ({
      ...{ ref, revision: 'v1', id: 'c'.repeat(64), threadId: 'c'.repeat(64) },
      ...{ createdAt: '2026-05-01T12:00:00.000Z', untrusted: true, ...more },
    })
    const cited = target.collection.endsWith('message') && { ...target, cid: 'v1' }
    const reply = action === 'reply'
    return {
      ...{ untrusted: true, automaticSharing: false, space, preview: true, writer },
      ...{ audience: 'All Space readers', readers: state.account.readers },
      approval: 'a'.repeat(64),
      sources: [
        source(talk, { kind: 'thread' }),
        ...(cited
          ? [source(target, { kind: 'question', to: [me], incomplete: false })]
          : []),
      ],
      draft: {
        ...{ $type: 'at.droidspace.project.message', thread: talk, speaker: 'user', text },
        ...{ kind: reply ? 'answer' : 'question', to: [reply ? target.repo : to] },
        ...(cited && (reply ? { replyTo: cited } : { citations: [cited] })),
      },
    }
  }
const published = { published: true, id: 'b'.repeat(64), ref: own }
const unreachable = /The person you chose can’t read here any more\. Choose somebody else\./
test('a question isn’t lost when its message can’t be read any more', async (t) => {
  await wonders(t)
  await read(left())
  assert.match(
    said(),
    /This can’t be read here now\. ?Your question isn’t shared\. Your text isn’t lost\./,
  )
  await click('Go on writing')
  assert.equal(asking(), 'Also in winter?')
  assert(document.activeElement === document.querySelector(wonder), 'focus')
  assert.match(
    said(),
    /Nothing was shared\. The message on which you started this question can’t be read any more\. You can go on here, but your question won’t cite it\. Say in your text what it’s about\./,
  )
  // Nobody is addressed who can no longer read it.
  assert.ok(button('Preview').disabled)
  assert.match(said(), unreachable)
  await read(trio(without(newest), []))
  assert.doesNotMatch(said(), unreachable, 'the readers aren’t known')
  await read(left())
  await pick('Recipient', third)
  assert.doesNotMatch(said(), unreachable)
  const requests = []
  reply = publishes(() => published, requests)
  await click('Preview')
  await click('Approve and publish')
  assert.deepEqual(
    requests.map(({ action, target, to, text }) => ({ action, target, to, text })),
    Array(2).fill({ action: 'ask', target: talk, to: third, text: 'Also in winter?' }),
  )
  assert.match(said(), /Published to the Space\./)
  assert.doesNotMatch(said(), /Nothing was shared|can’t be read any more/)
  assert.equal(asking(), undefined, 'the next one starts at a message')
  await click('Close')
  assert.equal(asking(), undefined)
  assert.doesNotMatch(said(), /Published/)
})
test('a question also goes on in a conversation that is open at another message', async (t) => {
  await wonders(t)
  await pick('Recipient', third)
  path = encodeURIComponent(JSON.stringify(asked))
  await act(async () => render())
  await read(left())
  assert.equal(asking(), 'Also in winter?')
  assert.ok(!button('Preview').disabled, 'who is still a reader stays chosen')
  // It is where it was if the message comes back.
  await read(all)
  assert.equal(asking(), 'Also in winter?')
  assert.match(document.querySelector(wonder).closest('article').textContent, /A minute/)
  await read(left())
  // An empty field doesn't take the form away.
  await write(document.querySelector(wonder), '')
  assert.equal(asking(), '')
  await write(document.querySelector(wonder), 'Also in winter?')
  await click('Discard this text…')
  assert.match(said(), /This deletes your text\. You can’t undo it\./)
  await click('Discard this text')
  assert.equal(asking(), undefined)
  await read(all)
  assert.ok(!asking())
})
test('nobody is said to be chosen who was only suggested, and can’t read here', async (t) => {
  // What they shared was kept.
  await wonders(t, trio(talked, [me, third]))
  assert.ok(button('Preview').disabled)
  assert.doesNotMatch(said(), unreachable)
  await pick('Recipient', third)
  await read(trio(talked, [me]))
  assert.match(said(), unreachable, 'also below a message that is still there')
})
async function replies(t) {
  const question = { ...spoke, kind: 'question', to: [me], text: 'A minute?' }
  const { snapshot } = all
  const records = [...snapshot.records.slice(0, 2), row(newest, question)]
  await wonders(t, { ...all, snapshot: { ...snapshot, records } })
  await pick('Action', 'reply')
  await write(document.querySelector(wonder), 'Yes, a minute')
}
test('a reply without its question can only be copied', async (t) => {
  await replies(t)
  await read(left())
  assert.match(
    said(),
    /Your reply isn’t shared\. You can’t share it any more, because the question can’t be read here now\. Copy your text if you still need it\. It’s gone when you leave Droidspace or load this page again\./,
  )
  assert.ok(!button('Go on writing'))
  const copy = () => document.querySelector('textarea[aria-label="Your text"]')?.value
  assert.equal(copy(), 'Yes, a minute')
  await click('← All threads')
  await click('Watering')
  assert.equal(copy(), 'Yes, a minute')
  assert.equal(asking(), undefined)
  await click('Discard this text…')
  await click('Discard this text')
  assert.equal(copy(), undefined)
  assert.doesNotMatch(said(), /[Yy]our reply/)
})
test('after a reply without an answer, the way to its conversation is there', async (t) => {
  await replies(t)
  reply = publishes(() => Promise.reject(Error()))
  await click('Preview')
  await click('Approve and publish')
  assert.match(said(), /whether your reply was shared\. Look in the conversation first\./)
  await read(left(talk))
  assert.match(said(), /We can’t tell whether your reply was shared\. You can’t share it/)
  assert.ok(!button('Open the conversation'), 'nobody can look there')
  await read(left())
  assert.match(said(), /Look in the conversation first\. ?Open the conversation/)
  await click('Open the conversation')
  assert.match(said(), /How long do we wait/)
  assert.ok(!button('Open the conversation'))
})
test('a question can be copied without its conversation, but not by another account', async (t) => {
  await wonders(t)
  await read(left(talk))
  assert.match(said(), /Your question isn’t shared\. You can’t share it here any more\./)
  const copy = () => document.querySelector('textarea[aria-label="Your text"]')?.value
  assert.equal(copy(), 'Also in winter?')
  await read({
    ...without(talk, newest),
    account: { ...connected.account, did: guest },
  })
  assert.equal(copy(), undefined)
  assert.doesNotMatch(said(), /[Yy]our question/)
})
test('whoever can’t write any more can still copy a question', async (t) => {
  await wonders(t)
  await read({ ...all, account: { ...all.account, writer: false } })
  assert.match(
    said(),
    /How long do we wait.*Your question isn’t shared\. You can’t share it/,
  )
  assert.equal(
    document.querySelector('textarea[aria-label="Your text"]').value,
    'Also in winter?',
  )
})
test('a decision and a question can lose their message together', async (t) => {
  await wonders(t)
  const first = [...document.querySelectorAll('article')].find((one) =>
    one.textContent.includes('How long do we wait'),
  )
  await click('Write down a decision', first)
  await write(document.querySelector(words), 'We wait one minute')
  await read(left(asked))
  assert.match(said(), /Your decision isn’t shared\./)
  assert.match(said(), /Your question isn’t shared\./)
  await click('Go on writing')
  assert.equal(typed(), 'We wait one minute')
  assert.equal(asking(), 'Also in winter?')
})
const doubts = /We can’t tell whether (your|this) question was shared\. Look in th/
const endings = {
  'was shared': [(done) => done.resolve(published), /Published to the Space\./],
  'was refused': [
    (done) => done.resolve({ refused: 'Too old. Nothing was shared.', reason: 'expired' }),
    /Too old\. Nothing was shared\. .*Your text isn’t lost/,
  ],
  'got no answer': [(done) => done.reject(Error()), doubts],
}
async function publishing(t) {
  await wonders(t)
  const done = Promise.withResolvers()
  let sent = 0
  reply = publishes(() => {
    sent++
    return done.promise
  })
  await click('Preview')
  await click('Approve and publish')
  return { done, sent: () => sent }
}
for (const [name, [end, says]] of Object.entries(endings))
  test(`the page says it if a question ${name} after its message went away`, async (t) => {
    const { done } = await publishing(t)
    await read(left())
    assert.match(said(), /Your question is being shared…/)
    assert.doesNotMatch(said(), /isn’t shared|Go on writing/)
    await act(async () => end(done))
    assert.match(said(), says)
    if (name === 'was shared') {
      assert.doesNotMatch(said(), /isn’t shared|isn’t lost|Go on writing/)
      await click('← All threads')
      await click('Watering')
      return assert.equal(asking(), undefined)
    }
    await click('Go on writing')
    assert.equal(asking(), 'Also in winter?')
  })
test('after a question without an answer, nothing says that it wasn’t shared', async (t) => {
  const { done } = await publishing(t)
  await act(async () => done.reject(Error()))
  assert.match(said(), doubts)
  await click('Preview')
  assert.match(
    said(),
    /We can’t tell whether you have shared this question before\. If you have, this can make a second one\. Look in this conversation first\./,
  )
  assert.equal(said().match(/We can’t tell/g).length, 1)
  assert.doesNotMatch(said(), denies)
  // "Close" forgets a question, but not one that may be shared.
  await click('Close')
  await click('Ask or copy', document.querySelector('article[aria-current]'))
  assert.equal(asking(), 'Also in winter?')
  assert.match(said(), doubts)
  await read(left())
  assert.doesNotMatch(said(), denies)
  await click('Go on writing')
  assert.match(
    said(),
    /Look in this conversation before you go on\. Your text stays here\. If the question is there, choose Discard this text…\. If it isn’t, you can go on here\. The message on which you started it can’t be read any more, so your question won’t cite it\./,
  )
  assert.equal(said().match(/We can’t tell/g).length, 1)
  await click('Discard this text…')
  assert.match(said(), /If the question was shared, it stays shared\./)
})
test('while a question is on its way, no other form can send it again', async (t) => {
  const { done, sent } = await publishing(t)
  const form = () => document.querySelector(wonder).closest('fieldset')
  await click('Close')
  await click('Ask or copy', document.querySelector('article[aria-current]'))
  assert.equal(asking(), 'Also in winter?')
  assert.ok(form().disabled)
  await read(left())
  await click('← All threads')
  await click('Watering')
  assert.ok(form().disabled)
  assert.match(said(), /Your question is being shared…/)
  assert.ok(button('Discard this text…').disabled)
  assert.equal(sent(), 1)
  await act(async () => done.resolve(published))
  assert.equal(asking(), undefined)
  assert.match(said(), /Published to the Space\./)
  assert.doesNotMatch(said(), /Nothing was shared/)
})
test('“Go on writing” leads to its own question, and the cursor stays there', async (t) => {
  await wonders(t)
  const earlier = document.querySelector('article:not([aria-current])')
  await click('Ask or copy', earlier)
  await write(document.querySelector(wonder), 'And in summer?')
  await read(left(asked))
  const box = [...document.querySelectorAll('[aria-label="Your question"]')].find((one) =>
    one.textContent.includes('And in summer?'),
  )
  await click('Go on writing', box)
  assert.equal(document.querySelectorAll(wonder).length, 2)
  assert.equal(document.activeElement.value, 'And in summer?')
  await drops['a changed connection'](() => answer.resolve(state))
  assert.equal(document.activeElement.value, 'And in summer?')
})
test('somebody who finds an unsure question can end the doubt', async (t) => {
  const { done } = await publishing(t)
  await act(async () => done.reject(Error()))
  // Another kind of text doesn't change what was sent.
  await pick('Action', 'reply')
  await write(document.querySelector(wonder), 'Yes')
  reply = publishes(() => published)
  await click('Preview')
  assert.match(said(), /We can’t tell whether your question was shared\. Look in the conv/)
  assert.doesNotMatch(said(), /shared this|your reply was/)
  await click('Discard this text…')
  assert.match(said(), /If the question was shared, it stays shared\./)
  await click('Discard this text')
  assert.doesNotMatch(said(), doubts)
  await click('Ask or copy', document.querySelector('article[aria-current]'))
  assert.equal(asking(), '')
  assert.ok(!button('Approve and publish') && !button('Discard this text…'))
})
test('an unsure question without a text can be put away too', async (t) => {
  const { done } = await publishing(t)
  await act(async () => done.reject(Error()))
  await write(document.querySelector(wonder), '')
  assert.ok(button('Discard this text…'))
  await read(left())
  assert.match(said(), doubts)
  await click('Discard this text…')
  await click('Discard this text')
  assert.doesNotMatch(said(), /[Yy]our question/)
})
test('an unsure decision can be put away while its message is there', async (t) => {
  const { done } = await sending(t)
  assert.ok(!button('Discard this text…'))
  await ends('got no answer', done)
  await click('Discard this text…')
  assert.match(said(), /If the decision was shared, it stays shared\./)
  await click('Discard this text')
  await click('Write down a decision', document.querySelector('article[aria-current]'))
  assert.equal(typed(), '')
  assert.doesNotMatch(said(), cantTell)
})
test('a question stays in its own Space', async (t) => {
  const orchard = space + '-orchard'
  const other = {
    ...connected,
    account: { ...connected.account, space: orchard },
    snapshot: { space: orchard, records: [] },
    target: { ...connected.target, space: orchard, connectionId: 'other' },
    bindings: [],
  }
  const both = { ...other, spaces: [other, all] }
  await panel(t, both)
  const go = async (at) => {
    path = encodeURIComponent(JSON.stringify(at))
    await act(async () => render())
  }
  await go(newest)
  await click('Ask or copy', document.querySelector('article[aria-current]'))
  await write(document.querySelector(wonder), 'Also in winter?')
  await read({ ...both, spaces: [other, left()] })
  assert.match(said(), /Your question isn’t shared/)
  await go({ ...newest, space: orchard })
  assert.match(said(), /demo-orchard.*This can’t be read here now\./)
  assert.doesNotMatch(said(), /[Yy]our question|Also in winter/)
})
test('a preview that failed after its form was closed says nothing in the next one', async (t) => {
  await wonders(t)
  const done = Promise.withResolvers()
  reply = (method) => (method === 'conversation' ? done.promise : undefined)
  await click('Preview')
  await click('Close')
  await act(async () => done.reject(Error()))
  await click('Ask or copy', document.querySelector('article[aria-current]'))
  assert.doesNotMatch(said(), /Unavailable\. Check access/)
})
test('whoever loses write access reads only once that we can’t tell', async (t) => {
  const { done } = await publishing(t)
  await act(async () => done.reject(Error()))
  await read({ ...all, account: { ...all.account, writer: false } })
  assert.equal(said().match(/We can’t tell/g).length, 1)
  assert.equal(
    document.querySelector('textarea[aria-label="Your text"]').value,
    'Also in winter?',
  )
})
test('a closed question is forgotten, as before', async (t) => {
  await wonders(t)
  await click('Close')
  await click('Ask or copy', document.querySelector('article[aria-current]'))
  assert.equal(asking(), '')
  await click('Close')
  await read(left())
  assert.match(said(), /This can’t be read here now\./)
  assert.doesNotMatch(said(), /[Yy]our (question|text)|Go on writing/)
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

// A mouse or a finger. A press of the keyboard or a screen reader has no count (`detail`).
const tap = (node, detail = 1, clientX = 200) =>
  act(async () =>
    node.dispatchEvent(
      new window.MouseEvent('click', {
        ...{ bubbles: true, cancelable: true, detail },
        ...{ clientX, clientY: 200 },
      }),
    ),
  )
const inDialog = (text) => button(text, dialog())
const box = () => dialog().querySelector('input[type=checkbox]')
const settings = () => click('Settings')
const manage = () => settings().then(() => click('Manage connection'))
const saved = [{ id: 'one', space: space.replace('demo', 'other'), identifier: me }]
const local = { local: { token: 'proof', challenge: 'c'.repeat(64) } }
const setup = (stage) => ({
  ...{ stage, id: 'one', readers: [me], url: 'https://account.example/' },
  details: { identifier: me, space, role: 'writer', profile: 'one', service: 'x' },
})
const [group] = sharing.groups
const since = Date.now() - 60000
// Each place where a press brings something else under the pointer that changes something:
// the way there, the first press, and what the second one must not do.
const twice = {
  'Confirm disconnect': {
    reach: manage,
    first: 'Disconnect Space…',
    next: () => inDialog('Confirm disconnect'),
    call: 'disconnect',
  },
  'the box above it': {
    reach: manage,
    first: 'Disconnect Space…',
    next: () => box().closest('label'),
    did: () => box().checked,
  },
  'Confirm stop sharing': {
    state: sharing,
    reach: settings,
    first: 'Stop sharing…',
    next: () => inDialog('Confirm stop sharing'),
    call: 'stop',
  },
  'the box that turns on sharing': {
    reach: settings,
    first: 'Create shared section…',
    next: () => box().closest('label'),
    did: () => box().checked,
  },
  'what stands behind a dialog': {
    state: {
      ...sharing,
      agreement: { terms: 1, text: 'It can stay readable.', here: true },
      groups: [{ ...group, enabled: false, paused: 'agreement' }],
    },
    reach: () => settings().then(() => click('Stop sharing from Garden…')),
    first: 'Cancel',
    next: () => button('Agree and go on sharing'),
    call: 'agree',
  },
  'what stands behind a menu': {
    state: { ...connected, lookups: [{ projectId: 'garden', space, did: me }] },
    projects: [garden, { id: 'orchard', name: 'Orchard' }],
    reach: async () => {
      await settings()
      await act(async () =>
        document
          .querySelector('[aria-label^="Local project"]')
          .dispatchEvent(
            new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
          ),
      )
    },
    first: () => document.querySelector('[role=menuitemradio][aria-checked=true]'),
    next: () => button('Turn off lookups'),
    call: 'lookups',
  },
  'the next notice': {
    state: {
      ...connected,
      groups: ['garden', 'orchard'].map((projectId) => ({
        ...{ ...group, projectId, sectionId: projectId, since },
      })),
    },
    first: 'Keep it on',
    next: () => button('Keep it on'),
    did: () => !button('Keep it on'),
  },
  'Grant access': {
    reach: async () => {
      const field = await fields['the handle of a teammate']()
      await write(document.querySelector(field), '@guest')
    },
    answers: () => ({
      ...{ stage: 'review', token: 'one', readers: [me] },
      ...{ handle: 'guest', role: 'reader', did: guest },
    }),
    first: 'Review invitation',
    next: () => inDialog('Grant access'),
    call: 'invite',
  },
  'Remove from this list': {
    state: { ...connected, saved },
    reach: fields['a setup link'],
    answers: () => true,
    first: 'Remove shortcut…',
    next: () => inDialog('Remove from this list'),
    call: 'reconnect',
  },
  'Reconnect this Space': {
    state: { ...connected, saved },
    reach: fields['a setup link'],
    answers: () => ({ token: 'x', readers: [me], writer: true, handles: {} }),
    first: 'Review saved access',
    next: () => inDialog('Reconnect this Space'),
    call: 'reconnect',
  },
  'Connect this bb server': {
    reach: async (answer) => {
      const field = await fields['a setup link']()
      answer()
      await write(document.querySelector(field), 'https://console.example/')
      await click('Review connection')
      await click('Prepare sign-in')
    },
    answers: (_, { action }) =>
      action === 'approve'
        ? { stage: 'connected' }
        : setup({ claim: 'review', begin: 'login', poll: 'approve' }[action]),
    first: 'Check approval',
    next: () => inDialog('Connect this bb server'),
    call: 'pair',
  },
  'Share this decision': {
    reach: async () => {
      await write(document.querySelector(await fields['a decision']()), 'Wait.')
    },
    answers: shares(() => ({})),
    first: 'Preview',
    next: () => button('Share this decision'),
    call: 'conversation',
  },
  'Discard this text': {
    state: talked,
    reach: async () => {
      await begins()
      await read(without(newest))
      await click('Go on writing')
    },
    first: 'Discard this text…',
    next: () => button('Keep it') && button('Discard this text'),
    did: () => typed() === undefined,
  },
  'Approve and publish': {
    reach: async () => {
      await write(document.querySelector(await fields['a question']()), 'How long?')
    },
    answers: shares(() => ({})),
    first: 'Preview',
    next: () => button('Approve and publish'),
    call: 'conversation',
  },
}
// Later than all tests before, and it goes on from one test to the next.
let now = 1e9
for (const [name, place] of Object.entries(twice)) {
  const { state = connected, reach, answers, first, next, call } = place
  async function open(t) {
    const calls = []
    const did = place.did ?? (() => calls.includes(call))
    t.mock.method(performance, 'now', () => now)
    window.localStorage.clear()
    window.sessionStorage.clear()
    projects = place.projects ?? [garden]
    await panel(t, state)
    const answer = () => {
      reply = (method, input) => {
        calls.push(method)
        return answers?.(method, input)
      }
    }
    answer()
    await reach?.(answer)
    answer()
    now += 1000
    await tap(first.call ? first() : button(first, dialog() ?? document))
    assert.ok(next(), said())
    calls.length = 0
    return { did, later: (ms) => (now += ms) }
  }
  test(`the second half of a double click does not reach ${name}`, async (t) => {
    const { did, later } = await open(t)
    await tap(next(), 2)
    assert(!did(), 'it went through')
    // A slow one has no count above one.
    later(499)
    // The hand doesn't hold quite still.
    await tap(next(), 1, 212)
    assert(!did(), 'the slow one went through')
    // On a box, the keyboard presses the box itself and not its words.
    await tap(next().control ?? next(), 0)
    assert(did(), 'the keyboard has to wait')
  })
  test(`half a second later, a click reaches ${name}`, async (t) => {
    const { did, later } = await open(t)
    later(500)
    await tap(next())
    assert(did(), 'nothing happened')
  })
  test(`somebody who goes there at once reaches ${name}`, async (t) => {
    const { did } = await open(t)
    await tap(next(), 1, 240)
    assert(did(), 'nothing happened')
  })
}
test('somebody who typed since the last click can press the same button at once', async (t) => {
  t.mock.method(performance, 'now', () => now)
  window.sessionStorage.clear()
  await panel(t)
  const field = await fields['a decision']()
  const texts = []
  reply = (method, input) => {
    if (method === 'conversation') texts.push(input.text)
    throw Error('Too long')
  }
  await write(document.querySelector(field), 'Too long')
  now += 1000
  await tap(button('Preview'))
  assert.equal(texts.length, 1, said())
  await write(document.querySelector(field), 'Short')
  // The panel reads the Space again, and the same form comes back.
  now += 1000
  await drops['a changed connection'](async () => {})
  await tap(button('Preview'))
  assert.equal(texts.length, 2, 'the click was ignored')
})
