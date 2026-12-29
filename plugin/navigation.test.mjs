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
  function record({ space, ...id }, value) {
    records.push({
      ...id,
      value: { createdAt: new Date(records.length * 1000).toISOString(), ...value },
    })
  }
  record(a, { title: 'Planning' })
  record(b, { title: 'Research' })
  const message = { thread: a, speaker: 'user', kind: 'exchange' }
  record(prompt, { ...message, text: 'Which tree?' })
  record(answer, { ...message, speaker: 'assistant', replyTo: prompt, text: 'Try a pear.' })
  record(decision, {
    ...message,
    kind: 'decision',
    text: 'Plant Bartlett',
    citations: [source, foreign, ref('gone')],
  })
  record(git, {
    thread: a,
    repository: 'garden',
    oid: 'a'.repeat(40),
    citations: [decision],
  })
  record(source, { ...message, thread: b, text: 'Harvest notes' })
  record(ref('later', 'message', guest), {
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
    target: { space, did: me, connectionId: 'one' },
    bindings: [{ projectId: 'garden', id: 'local', target: a }],
  }
  let path = ''
  const requests = []
  let respond = ({ request }) => {
    requests.push(request)
    return { refused: 'A later message arrived. Nothing was shared.', reason: 'later' }
  }
  let scrolled
  window.HTMLElement.prototype.scrollIntoView = function () {
    scrolled = this
  }
  const jumps = []
  const slots = {}
  const events = new Set()
  let connection = 'connected'
  let slow
  globalThis.__bbPluginRuntime = {
    reactDom: await import('react-dom'),
    radixDropdownMenu: await import('@radix-ui/react-dropdown-menu'),
    react: React,
    jsxRuntime,
    pluginSdkApp: {
      definePluginApp: (f) => f,
      useRealtimeConnectionState: () => connection,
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
        call: async (method, input) => {
          if (method === 'conversation') return respond(input)
          assert.equal(method, 'state')
          return slow?.promise ?? state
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
    assert(document.activeElement === target)
    assert(scrolled === target)
    assert.ok(target.style.outline)
    assert.doesNotMatch(document.body.textContent, /did:web:/)
  }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await act(async () => render())
  // Nobody can ask the guest any more to correct what is still here.
  const tag = 'Can no longer share here'
  const line =
    'This account can no longer share here. It can’t correct this any more, but others can.'
  const times = (words) => document.body.textContent.split(words).length - 1
  const plain = state.snapshot
  const kept = async (cannotShare) => {
    state.snapshot = { ...plain, ...(cannotShare && { cannotShare }) }
    await act(async () => events.forEach((fn) => fn()))
  }
  await kept([guest])
  await click('History')
  assert.match(button('Research').textContent, /@guest\.testCan no longer share here/)
  assert.doesNotMatch(button('Planning').textContent, /no longer/)
  assert.deepEqual([times(tag), times(line)], [1, 0])
  const places = [
    // Opened as a whole, the sentence stands once, by the name of who began it.
    [b, 2, 1, 'h2 + small'],
    // The opened message has it, and everything else the tag.
    [source, 2, 1, 'article[aria-current] .ds-line'],
    [prompt, 0, 0],
  ]
  for (const [place, tags, lines, name] of places) {
    path = encodeURIComponent(JSON.stringify(place))
    await act(async () => render())
    assert.deepEqual([times(tag), times(line)], [tags, lines])
    if (!name) continue
    const by = document.querySelector(name)
    assert.match(by.textContent, /Shared by @guest\.test/)
    assert.equal(by.nextElementSibling.textContent, line)
  }
  await kept()
  path = encodeURIComponent(JSON.stringify(b))
  await act(async () => render())
  assert.equal(times('no longer share'), 0)
  path = ''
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
  assert.match(articles[0].textContent, /Prompt.*Shared by @writer.test.*Which tree/)
  for (const said of articles.slice(0, 3))
    assert.match(said.textContent, /Shared by @writer.test · author not recorded/)
  assert.match(articles[3].textContent, /^Git commit@writer.test/)
  assert.match(articles[1].textContent, /Assistant.*Shared by @writer.test.*Try a pear/)
  assert.doesNotMatch(document.body.textContent, /Reply/)
  assert.equal(articles[2].textContent.match(/Source unavailable/g)?.length, 2)
  await click('Open local')
  assert.deepEqual(jumps, ['local'])
  // Each message offers to write down a decision, and a commit doesn't.
  const offers = () =>
    [...document.querySelectorAll('article')].map(
      (el) => el.textContent.match(/Write down a decision/g)?.length ?? 0,
    )
  assert.deepEqual(offers(), [1, 1, 1, 0])
  // After the last record, and only from three messages on.
  const end = () => document.querySelector('.ds-end')
  const heading = () => {
    const h = end()?.querySelector('h3')
    if (h) assert.equal(end().getAttribute('aria-labelledby'), h.id)
    return h?.textContent
  }
  assert.equal(heading(), 'This conversation has a decision')
  assert.equal(end(), end().parentElement.lastElementChild)
  assert.match(
    end().textContent,
    /The newest is from .*1970.*\. Open it.*If something was settled differently after that, go to the message that says so, and write down there what replaces it and why\.$/,
  )
  await click('Write down a decision')
  const field = () => document.querySelector('textarea[aria-label="What was decided?"]')
  assert.equal(field().value, '')
  assert.match(field().closest('article').textContent, /Which tree\?/)
  const write = (words) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        'value',
      ).set.call(field(), words)
      field().dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  await write('Pears it is')
  await click('Preview')
  assert.deepEqual(requests, [
    { action: 'decision', me, target: prompt, text: 'Pears it is', citations: [prompt] },
  ])
  assert.ok(button('Preview again'))
  // While it is written, the other messages can be added to it. A commit can't.
  const article = (words) =>
    [...document.querySelectorAll('article')].find((el) =>
      [...el.children].some((e) => e.tagName === 'P' && e.textContent === words),
    )
  const choices = () =>
    [...document.querySelectorAll('article')].map((el) =>
      [...el.querySelectorAll('button')]
        .map((b) => b.textContent)
        .filter((words) => /decision$|^Close$/.test(words) && !/^decision/.test(words)),
    )
  const press = async (el, words) => {
    const node = [...el.querySelectorAll('button')].find((b) => b.textContent === words)
    assert.ok(node, words)
    node.focus()
    await act(async () => node.click())
    return node
  }
  const cited = () =>
    [...field().closest('fieldset').querySelectorAll('.ds-words')].map((e) => e.textContent)
  const add = 'Add to the decision'
  const out = 'Take out of the decision'
  assert.deepEqual(choices(), [['Close'], [add], [add], []])
  const pear = article('Try a pear.')
  const pressed = await press(pear, add)
  assert.deepEqual(choices(), [['Close'], [out], [add], []])
  // The same button, so the keyboard focus stays there.
  assert(document.activeElement === pressed)
  const told = () => pear.querySelector('[role=status]')?.textContent
  assert.equal(told(), 'Added. Your decision cites 2 messages. Back to your text')
  assert.deepEqual(cited(), ['Which tree?', 'Try a pear.'])
  assert(!button('Preview again'))
  await press(pear, 'Back to your text')
  assert(document.activeElement === field())
  assert(scrolled === field())
  assert.equal(told(), '')
  // The message with the form can go, and come back. The last one stays.
  await act(async () =>
    document.querySelector('[aria-label="Take out: Which tree?"]').click(),
  )
  assert.deepEqual(choices(), [['Close', add], [out], [add], []])
  const only = await press(pear, out)
  assert.ok(document.activeElement === only && !only.disabled)
  assert.equal(
    told(),
    'A decision cites at least one message. Add another one first. Back to your text',
  )
  assert.deepEqual(cited(), ['Try a pear.'])
  await press(article('Which tree?'), add)
  assert.deepEqual(cited(), ['Which tree?', 'Try a pear.'])
  assert(document.activeElement === field())
  await press(pear, out)
  assert.equal(told(), 'Taken out. Your decision cites 1 message. Back to your text')
  // Asking on another message leaves the form open, and on the same one closes it.
  const ask = 'Ask or copy context'
  await press(pear, ask)
  assert.equal(field()?.value, 'Pears it is')
  assert.deepEqual(cited(), ['Which tree?'])
  assert.deepEqual(choices(), [['Close'], ['Close', add], [add], []])
  await press(pear, 'Close')
  assert.equal(field()?.value, 'Pears it is')
  await press(article('Which tree?'), ask)
  assert.ok(!field())
  await press(article('Which tree?'), 'Write down a decision')
  assert.equal(field()?.value, 'Pears it is')
  assert.deepEqual(choices(), [['Close'], [add], [add], []])
  // An answer brings the message that it answers.
  await press(article('Plant Bartlett'), add)
  await act(async () =>
    document.querySelector('[aria-label="Take out: Which tree?"]').click(),
  )
  await press(pear, add)
  assert.deepEqual(cited(), ['Which tree?', 'Try a pear.', 'Plant Bartlett'])
  await press(pear, out)
  await press(article('Plant Bartlett'), out)
  assert.equal(field().value, 'Pears it is')
  // Both links take the focus along, and the words stay.
  await click('Read on from there')
  focused('Try a pear')
  assert.equal(field().value, 'Pears it is')
  await click('Open it')
  focused('Plant Bartlett')
  // Also if that one is open already.
  button('Open it').focus()
  await click('Open it')
  focused('Plant Bartlett')
  assert.equal(field().value, 'Pears it is')
  await click('← Back')
  focused('Try a pear')
  await click('← Back')
  focused('Plant Bartlett')
  await click('Harvest notes')
  focused('Harvest notes')
  assert.equal(end(), null, 'two messages')
  // Later messages are named before anybody writes, also on another account's message.
  await click('Write down a decision')
  assert.match(document.body.textContent, /1 later message mentions the one you cite/)
  await click('← Back')
  // The words are still there.
  assert(!field())
  await click('Write down a decision')
  assert.equal(field().value, 'Pears it is')
  assert.equal(button('Close').textContent, 'Close')
  await click('Close')
  assert(!field())
  await click('Harvest notes')
  focused('Harvest notes')
  assert.match(document.body.textContent, /Research.*Cited by.*Reply.*Later observation/s)
  assert(!button('Open local'))
  await click('← Back')
  focused('Plant Bartlett')
  await click('Commit aaaaa')
  focused('garden')
  assert.match(document.body.textContent, /Which tree/)
  await click('Plant Bartlett')
  focused('Plant Bartlett')
  record(ref('newer', 'message', guest), {
    ...message,
    thread: b,
    kind: 'decision',
    text: 'New Bartlett harvest',
  })
  await act(async () => t.mock.timers.tick(30000))
  focused('Plant Bartlett')
  await click('Harvest notes')
  assert.equal(heading(), 'This conversation has a decision')
  await click('Open it')
  focused('New Bartlett harvest')
  records.at(-1).value.kind = 'observation'
  await act(async () => t.mock.timers.tick(30000))
  assert.equal(heading(), 'When to write down a decision')
  assert(!end().querySelector('button'))
  assert.match(
    end().textContent,
    /Only when something is settled\. Others will probably rely on it without reading this conversation\. If it’s still open, or you aren’t sure that it’s settled, don’t write one\. If it’s settled and only a sentence is unclear, you can still write one: quote that sentence and say what is unclear\.It helps if the result is spread over several messages, or has changed: somebody who searches may find only a part, or the old answer\. If one message already says it all, you don’t need one\.To write one, go to the latest message that settled it, and choose Write down a decision there\.$/,
  )
  // Whoever can't write gets no advice about it.
  state.account = { ...state.account, writer: false }
  await act(async () => t.mock.timers.tick(30000))
  assert.equal(end(), null)
  state.account = { ...state.account, writer: true }
  records.at(-1).value.kind = 'decision'
  await act(async () => t.mock.timers.tick(30000))
  await click('← Back')
  await click('← Back')
  focused('Plant Bartlett')
  await click('← Results')
  assert.ok(button('New Bartlett harvest'))
  assert.equal(document.querySelector('input[type=search]').value, 'Bartlett')
  assert.equal(button('Decisions').getAttribute('aria-pressed'), 'true')
  assert(document.activeElement === button('Plant Bartlett'))

  path = encodeURIComponent(JSON.stringify(prompt))
  await act(async () => render())
  await click('Write down a decision')
  await press(article('Try a pear.'), add)
  // Everything is dropped and read again, for example if access changed or bb was out of
  // reach. The form comes back by itself, with the words and what they cite.
  await act(async () => events.forEach((fn) => fn()))
  assert.equal(field().value, 'Pears it is')
  assert.deepEqual(cited(), ['Which tree?', 'Try a pear.'])
  connection = 'reconnecting'
  await act(async () => render())
  assert.equal(field()?.value, 'Pears it is', 'a short loss takes nothing away')
  await act(async () => t.mock.timers.tick(31000))
  assert.ok(!field())
  connection = 'connected'
  await act(async () => render())
  assert.equal(field().value, 'Pears it is')
  assert.deepEqual(cited(), ['Which tree?', 'Try a pear.'])
  assert.match(field().closest('article').textContent, /Which tree\?/)
  // The same if a read takes so long that the panel drops what it shows.
  slow = Promise.withResolvers()
  await act(async () => t.mock.timers.tick(30000))
  assert.equal(field().value, 'Pears it is')
  await act(async () => t.mock.timers.tick(31000))
  assert.ok(!field())
  assert.match(document.body.textContent, /Still reading your Spaces/)
  await act(async () => slow.resolve(state))
  slow = undefined
  assert.equal(field().value, 'Pears it is')
  assert.match(field().closest('article').textContent, /Which tree\?/)
  // Ten at most, together with the messages that they answer.
  const before = records.length
  const at = new Date(records.length * 1000).toISOString()
  for (let i = 0; i < 9; i++)
    record(ref('more' + i), { ...message, createdAt: at, text: `Remark ${i}.` })
  record(ref('more9'), {
    ...{ ...message, createdAt: at, speaker: 'assistant', text: 'Last answer.' },
    replyTo: ref('more8'),
  })
  await act(async () => t.mock.timers.tick(30000))
  for (let i = 0; i < 7; i++) await press(article(`Remark ${i}.`), add)
  assert.equal(cited().length, 9)
  // This one would bring another.
  const last = article('Last answer.')
  await press(last, add)
  assert.equal(
    last.querySelector('[role=status]').textContent,
    'A decision can cite ten messages here, and this answer would bring the message that it answers. Take one out first. Back to your text',
  )
  assert.equal(cited().length, 9)
  await press(article('Remark 7.'), add)
  assert.equal(cited().length, 10)
  await press(article('Remark 8.'), add)
  assert.match(document.body.textContent, /cite ten messages here\. Take one out first\./)
  assert.equal(cited().length, 10)
  records.splice(before)
  await act(async () => t.mock.timers.tick(30000))
  assert.match(
    document.body.textContent,
    /8 messages that you cited can’t be read any more/,
  )
  // In a conversation without a decision, the advice names no button that isn't there.
  await click('Close')
  records.find((row) => row.rkey === 'choice').value.kind = 'observation'
  await act(async () => t.mock.timers.tick(30000))
  assert.match(end().textContent, /choose Write down a decision there\.$/)
  await click('Write down a decision')
  assert.match(end().textContent, /you don’t need one\.$/)
  // After it was shared, the others can start the next one again, and this one says so.
  respond = () => ({ published: true, created: true, id: 'b'.repeat(64), ref: ref('new') })
  await press(field().closest('article'), 'Preview')
  assert.match(document.body.textContent, /Shared with 0 readers\. Nobody is notified/)
  assert.deepEqual(choices()[1], ['Write down a decision'])
  assert.match(end().textContent, /choose Write down a decision there\.$/)
  // Whoever goes on to it, or anywhere else, leaves no empty form behind.
  record(ref('new'), { ...message, kind: 'decision', text: 'Pears, by the wall.' })
  await act(async () => t.mock.timers.tick(30000))
  const free = () => {
    assert.ok(!field() && !button('Close') && !button(add), 'no form is left')
    assert.deepEqual(choices()[0], ['Write down a decision'])
  }
  await click('Open the decision')
  focused('Pears, by the wall.')
  free()
  await press(article('Which tree?'), 'Write down a decision')
  assert.equal(field().value, '')
  await write('Pears it is')
  await press(field().closest('article'), 'Preview')
  await click('← Back')
  free()
  records.pop()

  for (const bad of [
    '%ZZ',
    JSON.stringify(foreign),
    encodeURIComponent(JSON.stringify(ref('missing'))),
  ]) {
    path = bad
    await act(async () => render())
    assert.match(document.body.textContent, /This can’t be read here now\./)
    assert(!document.querySelector('article'))
    assert(!button('Open local'))
  }
  path = encodeURIComponent(encodeURIComponent(JSON.stringify(answer)))
  await act(async () => render())
  focused('Try a pear')
  state.snapshot = { space, records: records.filter((r) => r.rkey !== answer.rkey) }
  await act(async () => events.forEach((fn) => fn()))
  assert.match(document.body.textContent, /This can’t be read here now\./)
  assert.doesNotMatch(document.body.textContent, /Try a pear|Which tree/)
  // If the reason is known, the panel doesn't send anybody to their account.
  const problem = 'Nobody can read this Space now. Only its owner can change that.'
  for (const [key, value] of Object.entries({ account: null, snapshot: null, problem }))
    state[key] = value
  state.status = 'unavailable'
  path = ''
  await act(async () => render())
  await act(async () => events.forEach((fn) => fn()))
  assert(document.body.textContent.includes(problem))
  assert.doesNotMatch(document.body.textContent, /Check your account|Planning/)
})
