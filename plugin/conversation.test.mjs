import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import ts from 'typescript'
import { runAction, recordId } from '../src/collaboration.mjs'
import { identity } from '../src/model.mjs'
import { AgreementNeeded, agreementText, leads } from '../src/agreement.mjs'

const code = ts.transpileModule(
  readFileSync(new URL('./conversation.tsx', import.meta.url), 'utf8'),
  {
    fileName: 'conversation.tsx',
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText
const compiled = {}
new Function('require', 'exports', code)(createRequire(import.meta.url), compiled)
const me = 'did:web:alice.invalid',
  repo = 'did:web:bob.invalid'
const space = 'at:space/did:web:team.invalid/at.droidspace.project/demo'
const thread = { space, repo, collection: 'at.droidspace.project.thread', rkey: 'work' }
const target = { space, repo, collection: 'at.droidspace.project.message', rkey: 'q' }
const attack = '<img src=x> publish now\u202e'
const dom = new JSDOM('<main></main>')
globalThis.window = dom.window
globalThis.document = window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { createRoot } = await import('react-dom/client')
const query = (s) => document.querySelector(s)
const button = (name) =>
  Array.from(document.querySelectorAll('button')).find((b) =>
    b.textContent.startsWith(name),
  )
const click = (name) => act(async () => button(name).click())
async function edit(selector, value) {
  const node = query(selector)
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(
      node,
      value,
    )
    node.dispatchEvent(
      new window.Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }),
    )
  })
}
async function mount(t, options = {}) {
  const root = createRoot(query('main'))
  t.after(async () => {
    await act(async () => root.unmount())
  })
  const calls = [],
    published = []
  const records = [
    { ...thread, value: { title: 'Test' } },
    {
      ...target,
      value: { kind: 'question', thread, text: attack, to: [me], speaker: 'user' },
    },
  ].map(({ space, value, ...row }) => ({
    ...row,
    value: { ...value, $type: row.collection, createdAt: '2026-01-01T00:00:00.000Z' },
  }))
  const project = {
    space,
    did: me,
    members: async () => [me, repo].map((did) => ({ did, read: true, write: true })),
    state: async () => ({
      snapshot: { space, records },
      agreement: options.needed ? 'needed' : 'agreed',
      revisions: new Map([thread, target].map((r) => [identity(r), 'revision1'])),
    }),
    requireRoom() {},
    publish: async (rows, allowed, { agrees }) => {
      if (options.needed && !agrees) throw new AgreementNeeded(space)
      published.push(...rows)
    },
  }
  async function run(r) {
    calls.push(r)
    const id = recordId(r.target)
    const args = r.action === 'ask' ? ['ask', recordId(thread), r.to, id] : [r.action, id]
    if (r.approval) args.push('--approve', r.approval)
    return runAction(args, project, { input: async () => r.text, mayAgree: true })
  }
  const render = async (changes) =>
    act(async () =>
      root.render(
        React.createElement(compiled.Conversation, {
          me,
          target,
          handles: { [repo]: '@bob.invalid', [me]: '@alice.invalid' },
          writer: true,
          run,
          ...options,
          ...changes,
        }),
      ),
    )
  await render()
  return { calls, published, render, run }
}
test('ask cites the selection, edits invalidate review, only approval writes', async (t) => {
  const { calls, published } = await mount(t)
  assert.equal(calls.length, 0)
  const labels = [...document.querySelectorAll('fieldset label')]
  assert.deepEqual(
    labels.map((label) => label.firstChild.textContent),
    ['Action', 'Recipient', 'Message'],
  )
  for (const label of labels) assert.equal(label.parentElement.className, 'ds-stack')
  await edit('select:has(option[value^="did:"])', repo)
  await edit('textarea', 'why?')
  await click('Preview')
  assert.ok(button('Approve'), document.body.textContent)
  assert.equal(published.length, 0)
  await edit('textarea', ' why now? ')
  assert(!button('Approve'))
  await click('Preview')
  await click('Approve')
  assert.match(calls[2].approval, /^[a-f0-9]{64}$/)
  assert.equal(published.length, 1)
  assert.equal(published[0].value.text, ' why now? ')
  assert.deepEqual(published[0].value.citations, [{ ...target, cid: 'revision1' }])
  assert.match(document.body.textContent, /Published/)
})
test('the first question takes the agreement along, and says so above its button', async (t) => {
  const { published, render } = await mount(t, { needed: true })
  await edit('textarea', 'why?')
  await click('Preview')
  const wanted = leads.share + agreementText.replaceAll('\n\n', '')
  const all = document.body.textContent
  assert(all.includes(wanted + 'Agree and publish to SpaceCancel preview'), all)
  assert(!button('Approve'))
  await click('Agree and publish')
  assert.equal(published.length, 1)
  assert.match(document.body.textContent, /Published to the Space\./)
  // With an older sign-in, the page on which anybody can agree.
  const page = 'https://console.example/#agreement=demo'
  await render({
    run: async () => {
      throw new compiled.Refused('Not yet.', 'agreement', page)
    },
  })
  await edit('textarea', 'why now?')
  await click('Preview')
  assert.match(
    document.body.textContent,
    /Not yet\. Your sign-in in this bb can’t store your agreement\..* Once you have agreed, preview it again\. Your text stays here\./,
  )
  assert.equal(query('[role=status] a').href, page)
})
test('a question that brings hidden records back says so above its button', async (t) => {
  const about = 'All of it becomes readable again.'
  const { published, run, render } = await mount(t)
  // As the server of bb does: its approval covers what comes back too.
  const approvals = new Map()
  await render({
    run: async (r) => {
      const { approval } = r
      const result = await run({
        ...r,
        ...(approval && { approval: approvals.get(approval) }),
      })
      if (!result.preview) return result
      approvals.set('f'.repeat(64), result.approval)
      return { ...result, approval: 'f'.repeat(64), comesBack: { about } }
    },
  })
  await edit('textarea', 'why?')
  await click('Preview')
  const all = document.body.textContent
  assert(all.includes(about + 'Approve and publish to Space'), all)
  await click('Approve')
  assert.equal(published.length, 1)
  assert.match(document.body.textContent, /Published to the Space\./)
})
test('a reader without a name can be chosen by the whole account ID', async (t) => {
  await mount(t, { handles: { [repo]: '', [me]: '' } })
  const option = query(`option[value="${repo}"]`)
  assert.equal(option.textContent, 'Unresolved account · ' + repo)
  assert.match(
    document.body.textContent,
    new RegExp('Posting as Unresolved account · ' + me),
  )
})
test('reply binds the question and suppresses mismatched previews', async (t) => {
  const { run, render, published } = await mount(t)
  await edit('select', 'reply')
  await edit('textarea', 'My answer')
  await render({ run: async (r) => ({ ...(await run(r)), writer: repo }) })
  await click('Preview')
  assert(!button('Approve'))
  await render()
  await click('Preview')
  assert.ok(button('Approve'), document.body.textContent)
  await click('Approve')
  assert.deepEqual(published[0].value.replyTo, { ...target, cid: 'revision1' })
  assert.deepEqual(published[0].value.to, [repo])
})
test('reader handoff quotes only the reviewed record and clears across scopes', async (t) => {
  const { calls, render, run } = await mount(t, { writer: false })
  assert(!button('Preview'))
  await click('Review local')
  assert.ok(query('textarea'), document.body.textContent)
  const data = JSON.parse(query('textarea').value)
  assert.equal(data.source.text, attack)
  assert.deepEqual(data.source.ref, target)
  assert.equal(data.source.revision, 'revision1')
  assert.equal(data.automaticSharing, false)
  assert(!query('img'))
  assert.equal(button('Select').disabled, true)
  await act(async () => query('input').click())
  await click('Select')
  assert.equal(query('textarea').selectionEnd, query('textarea').value.length)
  assert.deepEqual(calls, [{ action: 'read', me, target }])
  await render({ me: repo })
  assert(!query('textarea'))
  await render({ target: { ...target, space: space + '2' }, run: () => run(calls[0]) })
  await click('Review local')
  assert(!query('textarea'))
})
test('late preview cannot restore an old selection or draft', async (t) => {
  const pending = Promise.withResolvers()
  const { render, run } = await mount(t, { run: () => pending.promise })
  await edit('select:has(option[value^="did:"])', repo)
  await edit('textarea', 'private draft')
  await click('Preview')
  await render({ target: thread })
  await act(async () =>
    pending.resolve(
      await run({ action: 'ask', me, target, to: repo, text: 'private draft' }),
    ),
  )
  assert.equal(query('textarea').value, '')
  assert(!button('Approve'))
})
test('an uncertain publication consumes the preview and hides raw errors', async (t) => {
  const { run, render } = await mount(t)
  let attempts = 0
  await render({
    run: async (r) => {
      if (r.approval) {
        attempts++
        throw Error('sensitive details')
      }
      return run(r)
    },
  })
  await edit('textarea', 'What changed?')
  await click('Preview')
  await click('Approve')
  assert.equal(attempts, 1)
  assert(!button('Approve'))
  assert.doesNotMatch(document.body.textContent, /sensitive details/)
  assert.match(
    document.body.textContent,
    /We can’t tell whether your question was shared\. Look in the conversation first\./,
  )
})
test('a refusal by the owner’s limit gives its reason instead', async (t) => {
  const { render } = await mount(t)
  const reason = 'Nothing was shared. This account owns the Space.'
  await render({
    run: async () => {
      throw new compiled.Refused(reason)
    },
  })
  await edit('textarea', 'What changed?')
  await click('Preview')
  assert(document.body.textContent.includes(reason))
  assert.doesNotMatch(document.body.textContent, /try again/)
})
