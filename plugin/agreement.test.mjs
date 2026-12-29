// What bb shows of the agreement: the dialog for automatic sharing, the pause and the
// invitation. Previews of one message are in decision.test.mjs and conversation.test.mjs.
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import test from 'node:test'
import assert from 'node:assert/strict'
import { agreementText, terms } from '../src/agreement.mjs'

const me = 'did:web:me.invalid'
const leo = 'did:web:leo.invalid'
const space = 'at:space/did:web:owner.invalid/at.droidspace.project/lab'
const account = { did: me, space, readers: [leo, me], writers: [me], writer: true }
const target = { space, did: me, connectionId: 'local' }
const here = { here: true, terms, text: agreementText }
const page = 'https://console.example/#agreement=lab'
const older = { ...here, here: false, page }
const paused = (projectId, more) => ({
  ...{ projectId, space, did: me, name: 'Shared · ' + projectId, sectionId: projectId },
  ...{ enabled: false, paused: 'agreement', note: '', ...more },
})
const view = (more = {}) => ({
  ...{ status: 'connected', target, account, groups: [], bindings: [], lookups: [] },
  handles: { [me]: '@me.example.org', [leo]: '@leo.example.org' },
  snapshot: { space, records: [] },
  ...more,
})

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
let state, answers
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
      threads: [
        { id: 't', projectId: 'garden', parentThreadId: null, sectionId: 'garden' },
      ],
      projects: [
        { id: 'garden', name: 'Garden' },
        { id: 'orchard', name: 'Orchard' },
        { id: 'shed', name: 'Shed' },
      ],
    }),
    useRpc: () => ({
      call: async (method, input) => {
        if (method === 'state') return state
        // Without the Space, bb doesn't know about this pause.
        if (method === 'sharing')
          return { groups: state.groups.map(({ paused, ...g }) => g), lookups: [] }
        if (method === 'unshared') return { automatic: false, rows: [] }
        if (method === 'pair')
          return (
            answers.pair?.(input) ?? {
              stage: 'waiting',
              local: { token: 'x', challenge: 'c'.repeat(64) },
            }
          )
        calls.push([method, input])
        return answers[method]?.() ?? true
      },
    }),
  },
}
const { default: install } = await import('./dist/app.js')

const said = () => {
  const all = document.body.cloneNode(true)
  all.querySelectorAll('style').forEach((style) => style.remove())
  return all.textContent
}
const button = (name) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === name)
const click = (name) => act(async () => button(name).click())
const box = () => document.querySelector('dialog input[type=checkbox]')
const read = (next) =>
  act(async () => {
    state = next
    updated.forEach((fn) => fn())
  })
async function open(t, first, tab = 'Settings') {
  state = first
  answers = {}
  calls.length = 0
  window.localStorage.clear()
  const slots = {}
  install({ slots: new Proxy({}, { get: (_, k) => (slot) => (slots[k] = slot) }) })
  const root = createRoot(document.querySelector('#root'))
  t.after(() => act(async () => root.unmount()))
  await act(async () =>
    root.render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(slots.navPanel.component, { subPath: '' }),
        React.createElement(slots.experimental_threadHeaderRow.component, {
          ...{ projectId: 'garden', threadId: 't' },
        }),
      ),
    ),
  )
  if (tab) await click(tab)
}
const plain = agreementText.replaceAll('\n\n', '')
const lead = 'If you turn on sharing, you also agree to this:'

test('the dialog that turns on sharing shows what you agree to, above its checkbox', async (t) => {
  await open(t, view({ agreement: here }))
  await click('Create shared section…')
  const text = document.querySelector('dialog').textContent
  assert(text.includes(lead + plain), text)
  assert(text.indexOf(plain) < text.indexOf('I verified who can read this Space'))
  const go = 'Agree and create shared section'
  assert.equal(button(go).disabled, true)
  assert(!button('Create shared section'))
  await act(async () => box().click())
  answers.enable = () => false
  await click(go)
  assert.match(said(), /Could not save/)
  assert(document.querySelector('dialog'))
  await act(async () => box().click())
  answers.enable = () => 'section'
  await click(go)
  const wanted = { ...account, projectId: 'garden', consent: true, agrees: terms }
  assert.deepEqual(calls, [
    ['enable', wanted],
    ['enable', wanted],
  ])
  assert(!document.querySelector('dialog'))
})

test('whoever agreed or shared here before sees the dialog as it was', async (t) => {
  await open(t, view())
  await click('Create shared section…')
  assert.doesNotMatch(said(), /agree/i)
  await act(async () => box().click())
  assert.equal(box().checked, true)
  // Taken back on another device: nobody has confirmed the text that appears now.
  await read(view({ agreement: here }))
  assert(said().includes(plain))
  assert.equal(box().checked, false)
  assert.equal(button('Agree and create shared section').disabled, true)
  // What stands there now was confirmed.
  await read(view())
  assert.equal(box().checked, true)
  await click('Create shared section')
  assert.deepEqual(calls, [['enable', { ...account, projectId: 'garden', consent: true }]])
})

const other =
  'Your sign-in in this bb can’t store your agreement. The web console asks you to sign in once, only for this. Your connection here stays as it is. Once you have agreed, '
const link = () => document.querySelector(`a[href="${page}"]`)

test('with an older sign-in, the dialog leads to the page and goes on after that', async (t) => {
  await open(t, view({ agreement: older }))
  await click('Create shared section…')
  assert(said().includes(other + 'you can go on here within about half a minute.'), said())
  assert.equal(link().previousSibling.textContent, 'Cancel')
  assert.equal(link().textContent, 'Agree in the web console ↗')
  assert(!box())
  assert(!button('Agree and create shared section'))
  assert.doesNotMatch(said(), /disconnect/i)
  await read(view())
  assert(!link())
  assert.equal(box().checked, false)
  assert(button('Create shared section'))
})

test('paused sharing names its projects, the text and both ways on', async (t) => {
  const groups = [
    paused('garden'),
    paused('orchard'),
    // An agreement alone doesn't help these.
    paused('shed', { paused: 'readers' }),
    paused('barn', { space: space + '2' }),
  ]
  await open(t, view({ agreement: here, groups }))
  assert(
    said().includes(
      'Sharing is paused until you agreeNothing new is shared from Garden and Orchard. If you agree, sharing goes on there, also for messages that still wait in the queue. And this applies:' +
        plain,
    ),
    said(),
  )
  assert.match(
    document.querySelector('summary').textContent,
    /^Sharing was paused when we last checked\. Your next message stays here unless that has changed\. You haven’t agreed to what stays readable if you are removed or made a reader\. Open Droidspace to read it\. Sharing starts again by itself once you agree\./,
  )
  answers.agree = () => 'unsaved'
  await click('Agree and go on sharing')
  assert.match(
    said(),
    /Your agreement could not be saved\. Sharing stays paused\. Try again\./,
  )
  // Either answer can get lost: that of the account's server, and that of bb.
  for (const answer of [() => 'unknown', () => Promise.reject(Error('Offline'))]) {
    answers.agree = answer
    await click('Agree and go on sharing')
    assert.match(
      said(),
      /bb can’t tell whether your agreement was saved\. If it was, sharing goes on by itself\. If this still says that sharing is paused in a minute, try again\./,
    )
    assert.doesNotMatch(said(), /could not be saved/)
  }
  answers.agree = () => 'agreed'
  await click('Agree and go on sharing')
  const call = ['agree', { binding: target, agrees: terms }]
  assert.deepEqual(calls, [call, call, call, call])
  assert.match(
    said(),
    /You agreed\. Sharing goes on with the next message that the agent gets\./,
  )
  assert(!button('Agree and go on sharing'))
  await read(view({ groups: [paused('garden', { enabled: true, paused: undefined })] }))
  assert.match(said(), /Automatic sharing on/)
  assert.doesNotMatch(said(), /until you agree/)
})

test('sharing that would bring back hidden records waits for a confirmation, once for all projects', async (t) => {
  const back = (projectId, more) => paused(projectId, { paused: 'returning', ...more })
  const groups = [back('garden'), back('orchard'), back('shed', { paused: 'readers' })]
  await open(t, view({ returning: 'first', groups }))
  assert(
    said().includes(
      'Sharing is paused until you confirmNothing new is shared from Garden and Orchard. You can share here again, but what you shared here before is hidden now. If you confirm, sharing goes on, also for messages that still wait in the queue. Confirming alone shows nothing yet. The next message that is shared makes everything you shared here before readable again for everyone who can read the Space.To keep it hidden, don’t confirm. Nothing is shared by itself then. Ask the owner for read access only, and until you have it, share or change nothing here. After that, you can take back single items or your agreement without making anything readable.Make it readable and go on sharingStop sharing from Garden…',
    ),
    said(),
  )
  assert.doesNotMatch(said(), /until you agree/)
  assert.match(
    document.querySelector('summary').textContent,
    /^Sharing was paused when we last checked\. Your next message stays here unless that has changed\. What you shared here before is hidden now, and your next shared message would make all of it readable again\. Open Droidspace to decide\. Sharing starts again once you confirm\./,
  )
  const stops = [...document.querySelectorAll('.ds-hub button')].filter((b) =>
    b.textContent.startsWith('Stop'),
  )
  assert.equal(stops.length, 1)
  const go = 'Make it readable and go on sharing'
  for (const answer of [() => false, () => Promise.reject(Error('Offline'))]) {
    answers.confirm = answer
    await click(go)
    assert.match(
      said(),
      /Your answer could not be saved\. Sharing stays paused\. Try again\./,
    )
  }
  answers.confirm = () => true
  await click(go)
  const call = ['confirm', { binding: target, returns: 'first' }]
  assert.deepEqual(calls, [call, call, call])
  assert.match(
    said(),
    /Confirmed\. Sharing goes on with the next message that the agent gets\. That message makes what you shared before readable again\./,
  )
  // Hidden and given back once more, while this page stayed open.
  await read(view({ returning: 'second', groups }))
  await click(go)
  assert.deepEqual(calls.at(-1), ['confirm', { binding: target, returns: 'second' }])
})

test('the card for hidden records says what its stop button covers', async (t) => {
  const back = (more) => paused('garden', { paused: 'returning', ...more })
  await open(t, view({ returning: 'first', groups: [back({ anyProject: true })] }))
  assert(button('Stop sharing from this section…'))
  await read(view({ returning: 'first', groups: [back()] }))
  await click('Stop sharing from Garden…')
  await click('Confirm stop sharing')
  assert.deepEqual(calls, [['stop', { projectId: 'garden', sectionId: 'garden' }]])
})

test('turning on sharing says that it stays paused while records are hidden', async (t) => {
  const words =
    'Sharing stays paused at first. What you shared here before is hidden now, and your next shared message would make all of it readable again. You decide about that right after this.'
  await open(t, view())
  await click('Create shared section…')
  const dialog = () => document.querySelector('dialog').textContent
  assert(!dialog().includes('stays paused'))
  await act(async () => box().click())
  assert.equal(box().checked, true)
  // Only since then. Nobody has read that yet.
  await read(view({ returning: 'first' }))
  assert(dialog().includes(words + 'I verified who can read this Space'), dialog())
  assert.equal(box().checked, false)
  await act(async () => box().click())
  await click('Create shared section')
  assert.deepEqual(calls, [['enable', { ...account, projectId: 'garden', consent: true }]])
})

test('with an agreement missing too, there is one card, and agreeing covers both', async (t) => {
  const about = 'It is hidden now. Then all of it is readable. To prevent that, wait.'
  const agreement = { ...here, comesBack: { id: 'first', about } }
  await open(t, view({ agreement, groups: [paused('garden')] }))
  const words = about.replace(' To', 'To') + plain
  assert(said().includes(words), said())
  const what = 'It is hidden now. Then all of it is readable.'
  assert([...document.querySelectorAll('strong')].some((b) => b.textContent === what))
  assert.doesNotMatch(said(), /until you confirm/)
  answers.agree = () => 'agreed'
  await click('Agree and go on sharing')
  const both = { agrees: terms, returns: 'first' }
  assert.deepEqual(calls, [['agree', { binding: target, ...both }]])
  // Turning on sharing is the same.
  await read(view({ agreement }))
  await click('Create shared section…')
  assert(document.querySelector('dialog').textContent.includes(words.slice(0, 50)))
  assert.doesNotMatch(said(), /stays paused at first/)
  await act(async () => box().click())
  // A box that was checked for one return doesn't count for another.
  await read(view({ agreement: { ...agreement, comesBack: { id: 'second', about } } }))
  assert.equal(box().checked, false)
  await act(async () => box().click())
  await click('Agree and create shared section')
  const wanted = { ...account, projectId: 'garden', consent: true, ...both }
  assert.deepEqual(calls.at(-1), ['enable', { ...wanted, returns: 'second' }])
})

test('paused sharing can be stopped instead, also with an older sign-in', async (t) => {
  await open(t, view({ agreement: older, groups: [paused('garden')] }))
  assert.match(said(), /Nothing new is shared from Garden\. If you agree, /)
  assert(said().includes(plain))
  assert(
    said().includes(
      other +
        'sharing goes on by itself within about half a minute, also for messages that still wait in the queue.',
    ),
    said(),
  )
  assert.equal(link().nextSibling.textContent, 'Stop sharing from Garden…')
  assert(!button('Agree and go on sharing'))
  const stops = [...document.querySelectorAll('.ds-hub button')].filter((b) =>
    b.textContent.startsWith('Stop'),
  )
  assert.equal(stops.length, 1)
  // The dialog stops one section, so the button names what that covers.
  await read(view({ agreement: older, groups: [paused('garden', { anyProject: true })] }))
  assert(button('Stop sharing from this section…'))
  await read(view({ agreement: older, groups: [paused('garden')] }))
  await click('Stop sharing from Garden…')
  await click('Confirm stop sharing')
  assert.deepEqual(calls, [['stop', { projectId: 'garden', sectionId: 'garden' }]])
})

test('without a console, bb names the commands', async (t) => {
  const { page, ...rest } = older
  await open(t, view({ agreement: rest, groups: [paused('garden')] }))
  assert(
    said().includes(
      `Your sign-in in this bb can’t store your agreement. Agree on the command line: droidspace --profile agree login HTTPS_PDS ${space} agreement, and then droidspace --profile agree agree. Put the address of your account’s server in place of HTTPS_PDS. Your connection here stays as it is. Once you have agreed, sharing goes on by itself`,
    ),
    said(),
  )
})

async function join() {
  await click('＋Add a Space')
  // What to choose appears after the browser has made a key, in its own time.
  const end = performance.now() + 10_000
  while (!button('Join')) {
    assert(performance.now() < end, 'No way to join appeared')
    await act(() => new Promise((resolve) => setImmediate(resolve)))
  }
  await click('Join')
}
test('an invitation tells writers that it can stay readable, and readers nothing', async (t) => {
  const about =
    'What you share here can stay readable if you are removed or made a reader. You will be asked to agree before you share anything, and you can take that back at any time.'
  await open(t, view())
  await join()
  for (const [role, times] of [
    ['writer', 2],
    ['reader', 1],
  ]) {
    if (button('Change invitation')) await click('Change invitation')
    const field = document.querySelector('[data-field=invitation]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(
        field,
        'https://droidspace.at/#' + new URLSearchParams({ space, role }),
      )
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    assert.match(said(), role === 'writer' ? /Read and contribute/ : /View only/)
    assert.equal(said().split(about).length, times)
  }
})

test('if the console is too old for a writer, bb says so and not that the sign-in failed', async (t) => {
  await open(t, view())
  await join()
  const type = (name, value) =>
    act(async () => {
      const field = document.querySelector(`[data-field=${name}]`)
      const { set } = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )
      set.call(field, value)
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  const link = new URLSearchParams({ space, role: 'writer' })
  await type('invitation', 'https://droidspace.at/#' + link)
  await type('handle', 'me.example.org')
  answers.pair = ({ action }) => (action === 'join' ? { stage: 'console' } : undefined)
  window.open = () => null
  await click('Continue as @me.example.org ↗')
  assert.match(
    document.querySelector('[role=alert]').textContent,
    /^The web console has to be updated first\. It doesn’t know a permission that bb asks for\. If it was just updated, try again later\.$/,
  )
})
