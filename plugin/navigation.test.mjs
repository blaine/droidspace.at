import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'

test('compiled reader follows sources in context and returns to filtered results', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://bb.test' })
  globalThis.window = dom.window
  globalThis.document = window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  const space = 'at:space/did:web:test.invalid/at.droidspace.project/demo'
  const me = 'did:web:writer.invalid'
  const guest = 'did:web:guest.invalid'
  const ref = (rkey, type = 'message', repo = me) => ({
    space,
    repo,
    collection: 'at.droidspace.project.' + type,
    rkey,
  })
  const a = ref('first', 'thread')
  const b = ref('second', 'thread', guest)
  const prompt = ref('ask')
  const answer = ref('response')
  const decision = ref('choice')
  const source = ref('prior', 'message', guest)
  const git = ref('change', 'gitLink')
  const foreign = { ...prompt, space: space + '2' }
  const records = []
  function add({ space, ...id }, value) {
    records.push({
      ...id,
      value: { createdAt: new Date(records.length * 1000).toISOString(), ...value },
    })
  }
  add(a, { title: 'Planning' })
  add(b, { title: 'Research' })
  const message = { thread: a, speaker: 'user', kind: 'exchange' }
  add(prompt, { ...message, text: 'Which tree?' })
  add(answer, { ...message, speaker: 'assistant', replyTo: prompt, text: 'Try a pear.' })
  add(decision, {
    ...message,
    kind: 'decision',
    text: 'Plant Bartlett',
    citations: [source, foreign, ref('gone')],
  })
  add(git, { thread: a, repository: 'garden', oid: 'a'.repeat(40), citations: [decision] })
  add(source, { ...message, thread: b, text: 'Harvest notes' })
  add(ref('later', 'message', guest), {
    ...message,
    thread: b,
    text: 'Later observation',
    kind: 'observation',
    replyTo: source,
  })
  const state = {
    account: { did: me, space, readers: [me, guest], writer: true },
    handles: { [me]: '@writer.test', [guest]: '@guest.test' },
    groups: [],
    status: 'connected',
    snapshot: { space, records },
    bindings: [{ projectId: 'garden', id: 'local', target: a }],
  }
  let path = ''
  let scrolled
  window.HTMLElement.prototype.scrollIntoView = function () {
    scrolled = this
  }
  const jumps = []
  const slots = {}
  const events = new Set()
  globalThis.__bbPluginRuntime = {
    reactDom: await import('react-dom'),
    radixDropdownMenu: await import('@radix-ui/react-dropdown-menu'),
    react: React,
    jsxRuntime,
    pluginSdkApp: {
      definePluginApp: (f) => f,
      useRealtimeConnectionState: () => 'connected',
      useRealtime: (_, fn) =>
        React.useEffect(() => {
          events.add(fn)
          return () => events.delete(fn)
        }, [fn]),
      useBbContext: () => ({ projectId: 'garden' }),
      experimental_Icon: () => null,
      experimental_useSidebarThreads: () => ({
        threads: [],
        projects: [{ id: 'garden', name: 'Garden' }],
      }),
      useRpc: () => ({
        call: async (method) => {
          assert.equal(method, 'state')
          return state
        },
      }),
      useBbNavigate: () => ({
        toPluginPanel(panel, options) {
          assert.equal(panel, 'droidspace')
          path = options?.subPath ?? ''
          render()
        },
        toThread: (id) => jumps.push(id),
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
  function render() {
    root.render(React.createElement(slots.navPanel.component, { subPath: path }))
  }
  const button = (text) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent.includes(text))
  const click = async (text) => {
    const el = button(text)
    assert.ok(el, text)
    await act(async () => el.click())
  }
  function focused(text) {
    const target = document.querySelector('article[aria-current="location"]')
    assert.ok(target?.textContent.includes(text), text)
    assert.equal(document.activeElement, target)
    assert.equal(scrolled, target)
    assert.ok(target.style.outline)
    assert.doesNotMatch(document.body.textContent, /did:web:/)
  }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await act(async () => render())
  await click('History')
  await click('Decisions')
  await act(async () => {
    const input = document.querySelector('input[type=search]')
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(
      input,
      'Bartlett',
    )
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  await click('Plant Bartlett')
  focused('Plant Bartlett')
  const articles = [...document.querySelectorAll('article')]
  assert.equal(articles.length, 4)
  assert.match(articles[0].textContent, /Prompt.*@writer.test.*Which tree/)
  assert.match(articles[1].textContent, /Assistant.*Shared by @writer.test.*Try a pear/)
  assert.doesNotMatch(document.body.textContent, /Reply/)
  assert.equal(articles[2].textContent.match(/Source unavailable/g)?.length, 2)
  await click('Open local')
  assert.deepEqual(jumps, ['local'])
  await click('Harvest notes')
  focused('Harvest notes')
  assert.match(document.body.textContent, /Research.*Cited by.*Reply.*Later observation/s)
  assert.equal(button('Open local'), undefined)
  await click('← Back')
  focused('Plant Bartlett')
  await click('Commit aaaaa')
  focused('garden')
  assert.match(document.body.textContent, /Which tree/)
  await click('Plant Bartlett')
  focused('Plant Bartlett')
  add(ref('newer', 'message', guest), {
    ...message,
    thread: b,
    kind: 'decision',
    text: 'New Bartlett harvest',
  })
  await act(async () => t.mock.timers.tick(30000))
  focused('Plant Bartlett')
  await click('← Results')
  assert.ok(button('New Bartlett harvest'))
  assert.equal(document.querySelector('input[type=search]').value, 'Bartlett')
  assert.equal(button('Decisions').getAttribute('aria-pressed'), 'true')
  assert.equal(document.activeElement, button('Plant Bartlett'))

  for (const bad of [
    '%ZZ',
    JSON.stringify(foreign),
    encodeURIComponent(JSON.stringify(ref('missing'))),
  ]) {
    path = bad
    await act(async () => render())
    assert.match(document.body.textContent, /Source unavailable/)
    assert.equal(document.querySelector('article'), null)
    assert.equal(button('Open local'), undefined)
  }
  path = encodeURIComponent(encodeURIComponent(JSON.stringify(answer)))
  await act(async () => render())
  focused('Try a pear')
  state.snapshot = { space, records: records.filter((r) => r.rkey !== answer.rkey) }
  await act(async () => events.forEach((fn) => fn()))
  assert.match(document.body.textContent, /Source unavailable/)
  assert.doesNotMatch(document.body.textContent, /Try a pear|Which tree/)
})
