import assert from 'node:assert/strict'
import test from 'node:test'
import { renderApps, renderHides, showRest } from '../web/ui/removal.js'

// A minimal DOM, as in explorer.test.mjs. The core suite has no browser.
class Node {
  constructor(tag, className = '') {
    Object.assign(this, { tag, className, children: [], attrs: {} })
  }
  append(...children) {
    this.children.push(...children)
  }
  prepend(...children) {
    this.children.unshift(...children)
  }
  setAttribute(name, value) {
    this.attrs[name] = value
  }
  toggleAttribute(name, on) {
    if (on) this.attrs[name] = ''
    else delete this.attrs[name]
  }
  removeAttribute(name) {
    delete this.attrs[name]
  }
  get lastElementChild() {
    return this.children.at(-1)
  }
  get textContent() {
    return this.children.map((child) => child.textContent ?? child).join('')
  }
  all(fits) {
    const nodes = this.children.filter((child) => child instanceof Node)
    return nodes.flatMap((node) => [...(fits(node) ? [node] : []), ...node.all(fits)])
  }
}
const el = (tag, cls, ...children) => {
  const node = new Node(tag, cls)
  node.append(...children.flat().filter((child) => child != null && child !== false))
  return node
}
const tools = { el, small: (text) => el('small', '', text), accountName: (did) => did }
const owner = 'did:web:owner.example'
const shown = (text) => {
  const item = { text, sharedBy: owner, createdAt: '2026-05-01T12:00:00.000Z' }
  const decisions = { total: 1, heading: '1 decision disappears', items: [item] }
  return el('div', '', ...renderHides({ total: 1, about: 'About', decisions }, tools))
}
const folded = (text) => shown(text).all(({ tag }) => tag === 'details').length === 1

test('a message is folded only if that hides something worth reading', () => {
  const sentence = 'Water the beds twice a week, and never in the sun at noon. '
  const at = (length) => sentence.repeat(20).slice(0, length - 1) + '.'
  for (const text of [
    'Short.',
    at(160),
    // Only the last full stop, or a few words, were behind it.
    at(161),
    at(200),
    'Water less.\nThe roots rot.',
  ]) {
    assert.ok(!folded(text), text.length + ' characters')
    assert.ok(shown(text).textContent.includes(text), 'all of it is there')
  }
  for (const text of [at(300), at(2000), 'Water less.\n' + 'Look at this.\n'.repeat(12)]) {
    assert.ok(folded(text), text.length + ' characters')
    assert.ok(shown(text).textContent.includes(text.trim()), 'and can be read to the end')
  }
})

function review(height) {
  const [count, first, second] = [
    el('p', 'hides-count', '4 records disappear'),
    el('h3', '', 'Decisions that stay, but lose messages about them'),
    el('h3', '', '1 decision disappears'),
  ]
  const cancel = el('button', '', 'Cancel')
  const confirm = el('button', 'primary', 'Remove member and hide 4 records')
  const actions = el('div', 'line review-actions', cancel, confirm)
  const content = el('div', 'stack', count, first, second, actions)
  const dialog = el('dialog', '', content)
  Object.assign(dialog, { clientHeight: 500, scrollHeight: height, scrollTop: 0 })
  dialog.querySelectorAll = () => [count, first, second]
  dialog.firstElementChild = content
  const events = {}
  dialog.addEventListener = (name, fn, { signal } = {}) => {
    events[name] = fn
    signal?.addEventListener('abort', () => delete events[name])
  }
  return { dialog, actions, confirm, marks: [count, first, second], events }
}
test('the buttons of a review show that more follows, until its end', (t) => {
  let resized,
    watched = 0
  globalThis.ResizeObserver = class {
    constructor(fn) {
      resized = fn
    }
    observe() {
      watched++
    }
    disconnect() {
      watched = 0
    }
  }
  t.after(() => delete globalThis.ResizeObserver)
  const { dialog, actions, confirm, marks, events } = review(1400)
  showRest(dialog, actions, tools)
  const more = () => 'data-more' in actions.attrs
  assert.equal(more(), true)
  dialog.scrollTop = 890
  events.scroll()
  assert.equal(more(), true)
  dialog.scrollTop = 899.5
  events.scroll()
  assert.equal(more(), false, 'also with a zoom that gives half pixels')
  // Somebody opens a long message above.
  dialog.scrollHeight = 1700
  resized()
  assert.equal(more(), true)
  // The words are for the eye. Whoever hears the page gets its own headings at the button.
  const [sign] = actions.children
  assert.equal(sign.textContent, 'More below')
  assert.equal(sign.attrs['aria-hidden'], 'true')
  assert.notEqual(sign.tag, 'button')
  const ids = marks.map(({ id }) => id)
  assert.equal(new Set(ids).size, 3)
  assert.equal(dialog.attrs['aria-describedby'], ids.join(' '))
  assert.equal(confirm.attrs['aria-describedby'], ids.slice(1).join(' '))
  assert.equal(watched, 2)
  events.close()
  assert.equal(watched, 0)
})
test('a review that fits has no sign', (t) => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  t.after(() => delete globalThis.ResizeObserver)
  const { dialog, actions } = review(500)
  showRest(dialog, actions, tools)
  assert.ok(!('data-more' in actions.attrs))
})

test('what happens to apps stands there as text, and only if there are any', () => {
  assert.deepEqual(renderApps(undefined, tools), [])
  const [note, ...more] = renderApps({ about: 'First <b>one</b>.\n\nSecond.' }, tools)
  assert.deepEqual(more, [])
  assert.deepEqual(
    note.children.map(({ children }) => children),
    [['First <b>one</b>.'], ['Second.']],
  )
})
