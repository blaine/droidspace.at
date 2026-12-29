import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { renderExplorer } from '../web/ui/explorer.js'
import { messagesOf, renderHistory } from '../web/ui/history.js'
import { sourcePanel } from '../web/ui/sources.js'
import { memory, quoteMemory } from '../src/memory.mjs'
import { cut, identity } from '../src/model.mjs'
import { collections } from '../src/wire.mjs'
import {
  conversation,
  everything,
  issue,
  limitedSpace,
  mapping,
  promised,
  reference,
  secret,
} from './limited.mjs'

// A minimal DOM keeps the core suite independent of the plugin's browser
// dependencies. No markup parser, storage or network is available here.
class Element {
  constructor(tag) {
    this.tag = tag
  }
  get tagName() {
    return this.tag
  }
  children = []
  attrs = new Map()
  className = ''
  value = ''
  classList = {
    add: (name) => {
      this.className += ' ' + name
    },
    remove: (name) => {
      this.className = this.className
        .split(' ')
        .filter((c) => c !== name)
        .join(' ')
    },
  }
  setAttribute(key, value) {
    this.attrs.set(key, value)
  }
  append(...children) {
    this.children.push(...children)
  }
  prepend(child) {
    this.children.unshift(child)
  }
  replaceChildren(...children) {
    this.children = children
  }
  set textContent(text) {
    this.replaceChildren(text)
  }
  get textContent() {
    return this.children.map((child) => child.textContent ?? child).join('')
  }
  isConnected = true
  get childElementCount() {
    return this.children.length
  }
  scrollIntoView() {}
  querySelector(tag) {
    return [...this.descendants()].find((el) => el.tag === tag)
  }
  querySelectorAll(tag) {
    return [...this.descendants()].filter((el) => el.tag === tag)
  }
  contains(other) {
    return [...this.descendants()].includes(other)
  }
  focus() {
    document.activeElement = this
  }
  select() {
    this.focus()
  }
  *descendants() {
    yield this
    for (const child of this.children)
      if (child instanceof Element) yield* child.descendants()
  }
}
const all = (root, cls) =>
  [...root.descendants()].filter((el) => el.className.split(' ').includes('mx-' + cls))
const find = (root, cls) => all(root, cls)[0]
const click = (root, text) =>
  [...root.descendants()]
    .find((el) => el.tag === 'button' && el.textContent === text)
    .onclick()
const change = (el, value) => {
  el.value = value
  ;(el.oninput ?? el.onchange)()
}
const space = 'at:space/did:web:lab.example.org/at.droidspace.project/trial'
const quote = '<img src="https://example.org/"> Ｓample'
const specimen = (id) => ({
  id,
  kind: 'Specimen',
  title: 'Find ' + id,
  ref: {
    space,
    repo: 'did:web:tester.example.org',
    collection: 'org.example.seeds.item',
    rkey: id,
    cid: 'revision-' + id,
  },
  lens: { version: 7, digest: 'abcdef' },
  itemActor: 'Source observer',
  revision: 'Observed Monday',
  losses: ['Omitted illustrations'],
  passages: ['north', 'south'].map((anchor) => ({
    anchor,
    field: 'Soil',
    text: quote,
    citation: id + '-' + anchor,
  })),
  relations: [],
})
function mountCatalog(t, catalog, ...resources) {
  globalThis.document = { createElement: (tag) => new Element(tag) }
  t.after(() => {
    delete globalThis.document
  })
  return renderExplorer({ space, resources, catalog })
}
function mount(t, ...resources) {
  return mountCatalog(t, undefined, ...resources)
}

const pin = {
  collection: 'org.example.seeds.item',
  status: 'enabled',
  version: 7,
  digest: 'abcd'.repeat(16),
  publisher: 'did:web:mappings.example.org',
}
test('lenses distinguish owner choices, local mappings and unusable pins without records', (t) => {
  const entries = [
    { ...pin, losses: ['Dimensions omitted'] },
    { ...pin, status: 'local', publisher: undefined, collection: 'org.example.lab.plot' },
    { ...pin, status: 'unavailable', version: 6 },
    { ...pin, status: 'disabled', version: 5 },
    { ...pin, status: 'overridden', collection: 'org.example.lab.plot' },
  ]
  const root = mountCatalog(t, { entries, invalid: 2 })
  assert.match(root.textContent, /No resources/)
  const catalog = find(root, 'catalog')
  assert.match(
    catalog.children[0].textContent,
    /Lenses.*1 unavailable pin.*2 catalog errors/,
  )
  assert.match(catalog.textContent, /Invalid releases and pins/)
  const [enabled, local, missing, disabled, overridden] = all(catalog, 'lens')
  assert.match(enabled.textContent, /Enabled by the Space owner/)
  for (const value of [pin.collection, pin.publisher, pin.digest, 'Dimensions omitted'])
    assert(enabled.textContent.includes(value))
  assert.match(local.textContent, /Local mapping/)
  assert.match(local.textContent, /org\.example\.lab\.plot/)
  assert.doesNotMatch(local.textContent, /publisher|undefined/i)
  assert.match(missing.textContent, /Unavailable pin.*Version 6/)
  assert.match(disabled.textContent, /Disabled pin.*Version 5/)
  assert.match(overridden.textContent, /overridden by a local mapping/)
  assert(
    ![...catalog.descendants()].some((el) => ['button', 'input', 'a'].includes(el.tag)),
  )
})
test('empty catalogs add nothing and invalid pins cannot interrupt browsing', (t) => {
  const plain = mount(t, specimen('42'))
  assert(!find(plain, 'catalog'))
  const empty = mountCatalog(t, { entries: [], invalid: 0 }, specimen('42'))
  assert.equal(empty.textContent, plain.textContent)
  const invalid = mountCatalog(t, { entries: [], invalid: 1 })
  assert.equal(find(invalid, 'catalog').children[0].textContent, 'Lenses · 1 catalog error')
  const entries = [null, { ...pin, status: 'constructor' }, { ...pin, losses: 'bad' }]
  const root = mountCatalog(t, { entries, invalid: 0 }, specimen('42'))
  assert.equal(all(root, 'lens').length, 1)
  assert.match(find(root, 'catalog').textContent, /2 catalog errors/)
  change(find(root, 'controls').children[0], '42')
  assert.equal(all(root, 'result').length, 1)
})
test('mapping metadata stays inert and distinct from record provenance', (t) => {
  const item = specimen('42')
  delete item.losses
  const publisher = 'did:web:example.org:<a href="bad">link</a>'
  item.lens = { ...item.lens, origin: 'project', publisher }
  const entries = [{ ...pin, publisher, collection: quote, digest: quote, losses: [quote] }]
  const root = mountCatalog(t, { entries, invalid: 0 }, item)
  const catalog = find(root, 'catalog')
  assert.match(catalog.textContent, /publisher may differ from the record author/)
  assert.equal(catalog.textContent.split(quote).length - 1, 3)
  assert(catalog.textContent.includes(publisher))
  assert(![...root.descendants()].some((el) => ['img', 'a', 'script'].includes(el.tag)))
  const source = find(root, 'source').textContent
  assert(source.includes('Record publisher' + item.ref.repo))
  assert(source.includes('Mapping publisher' + publisher))
  assert.match(source, /Mapping originProject/)
  item.lens = { version: 7, digest: 'abcdef', origin: 'local' }
  const local = find(mount(t, item), 'source').textContent
  assert.match(local, /Mapping originLocal/)
  assert.doesNotMatch(local, /Mapping publisher/)
})
test('native keyboard disclosure survives filtering and mobile list–reader navigation', (t) => {
  const root = mountCatalog(t, { entries: [pin], invalid: 0 }, specimen('42'))
  const catalog = all(root, 'bar')
    .map((bar) => find(bar, 'catalog'))
    .find(Boolean)
  assert.equal(catalog.tag, 'details')
  assert(!catalog.open)
  // The browser supplies Enter/Space activation for the first summary.
  const summary = catalog.children[0]
  assert.equal(summary.tag, 'summary')
  assert.equal(summary.textContent, 'Lenses')
  assert.notEqual(summary.tabIndex, -1)
  summary.focus()
  catalog.open = true
  change(find(root, 'controls').children[0], 'missing')
  assert.equal(document.activeElement, summary)
  assert(catalog.open)
  click(root, 'Clear filters')
  find(root, 'result').onclick()
  assert.match(root.className, /mx-open/)
  assert.equal(find(root, 'catalog'), catalog)
  assert(!find(find(root, 'layout'), 'catalog'))
  click(root, '← Results')
  assert.equal(document.activeElement, find(root, 'result'))
  assert(catalog.open)
  const css = readFileSync(new URL('../web/ui/explorer.css', import.meta.url), 'utf8')
  assert.match(css, /\.mx-root\s*\{[^}]*overflow-wrap: anywhere/)
  assert.match(css, /\.mx-catalog\[open\][^{]*\{[^}]*flex-basis: 100%/)
})

test('unknown kinds, fields and actors are searchable and record data stays inert', (t) => {
  const other = specimen('other')
  other.kind = 'Control'
  other.passages = [
    {
      anchor: 'long',
      field: 'Outcome',
      text: 'x'.repeat(16000) + ' unseen',
      citation: 'long',
    },
  ]
  const root = mount(t, specimen('42'), other)
  assert.equal(all(root, 'result').length, 2)
  assert.equal(all(root, 'text')[0].textContent, quote)
  assert(![...root.descendants()].some((el) => el.tag === 'img'))
  assert.match(find(root, 'source').textContent, /tester\.example\.org/)
  assert.match(find(root, 'source').textContent, /Omitted illustrations/)
  assert.match(find(root, 'source').textContent, /abcdef/)
  const [search, kind, field] = find(root, 'controls').children
  change(kind, 'Specimen')
  change(search, 'Sample')
  assert.equal(all(root, 'selected').length, 2)
  change(field, 'Outcome')
  assert.equal(all(root, 'result').length, 0)
  assert.match(root.textContent, /Nothing here matches “sample”/)
  click(root, 'Clear filters')
  change(search, 'unseen')
  assert.match(find(root, 'snippet').textContent, /unseen/)
  assert.equal(find(root, 'text').textContent.length, 16007)
  change(search, 'revision-42')
  assert.equal(all(root, 'result').length, 1)
})
test('a passage names its writer, and a search does not find the name', (t) => {
  const item = specimen('42')
  item.passages = [
    {
      anchor: 'c1',
      field: 'comment',
      text: 'The breaker trips.',
      citation: 'one',
      authorId: 'app:Relay',
      authorLabel: 'Site warden',
    },
    {
      anchor: 'c2',
      field: 'comment',
      text: 'The fuse is old.',
      citation: 'two',
      authorId: 'U_bo',
      authorName: 'Bo Tern',
      createdAt: '2026-01-02T08:00:00.000Z',
      updatedAt: '2026-01-05T08:00:00.000Z',
    },
    { anchor: 'c1', field: 'authorLabel', text: 'Site warden', citation: 'three' },
    { anchor: 'U_bo', field: 'authorName', text: 'Bo Tern', citation: 'four' },
  ]
  const root = mount(t, item)
  const text = root.textContent
  assert.match(
    text,
    /Source author · app:Relay · “Site warden”, a label that nobody checked/,
  )
  assert.match(text, /Source author · U_bo · Bo Tern, the name that the app gives/)
  const at = (day) => new Date(`2026-01-0${day}T08:00:00.000Z`).toLocaleString()
  assert(text.includes(`Written ${at(2)} · Changed ${at(5)}`))
  assert.equal(text.match(/Written/g).length, 1)
  const [search, , field] = find(root, 'controls').children
  for (const words of ['warden', 'tern', 'warden breaker']) {
    change(search, words)
    for (const found of all(root, 'selected'))
      assert.match(found.textContent, /breaker trips/)
    if (words !== 'warden breaker') assert.equal(all(root, 'result').length, 0, words)
  }
  // Someone who picks the field wants to see it.
  change(field, 'authorLabel')
  change(search, 'warden')
  assert.equal(all(root, 'result').length, 1)
})

test('paste resolves the exact passage across filters and fails closed on stale, foreign or ambiguous citations', (t) => {
  const other = specimen('foreign')
  other.ref.space = 'elsewhere'
  const duplicate = specimen('00')
  duplicate.passages[0].citation = '42-north'
  const root = mount(t, specimen('42'), duplicate, other)
  assert(!root.textContent.includes('foreign'))
  change(find(root, 'controls').children[0], '00')
  const resolve = (token) => {
    find(root, 'paste').children[0].value = token
    click(root, 'Find passage')
  }
  resolve('42-south')
  assert.equal(all(root, 'selected').length, 1)
  assert.equal(document.activeElement, find(root, 'selected'))
  assert.match(find(root, 'selected').textContent, /Exact citation.*south/)
  for (const token of ['42-south-old', 'foreign-north', '42-north']) {
    resolve(token)
    assert(!find(root, 'reader').textContent.includes('Exact citation'))
    assert.match(find(root, 'lookup').textContent, /unavailable|Ambiguous/)
  }
})
test('a citation that was cut short is called incomplete, and nobody is asked about it', async (t) => {
  mount(t)
  const asked = []
  const ask = async (token) => void asked.push(token)
  const root = renderExplorer({ space, resources: [specimen('42')], ask })
  const look = async (token) => {
    find(root, 'paste').children[0].value = token
    await click(root, 'Find passage')
    return find(root, 'lookup').textContent
  }
  const short = 'dsc1_' + 'a'.repeat(15)
  for (const token of [short, short + '…']) {
    const said = await look(token)
    assert.match(
      said,
      /isn’t a whole citation.*15 of 64 characters after dsc1_.*Copy it again/,
    )
    assert.doesNotMatch(said, /[Tt]ry again/)
  }
  assert.match(await look('dsc1_' + 'a'.repeat(65)), /isn’t a whole citation\. Copy/)
  assert.deepEqual(asked, [])
  const whole = 'dsc1_' + 'a'.repeat(64)
  assert.match(await look(whole), /exact citation is unavailable/)
  assert.deepEqual(asked, [whole])
})
test('the field for a citation offers what a cut one fits, and opens it on a click only', async (t) => {
  mount(t)
  const [one, two] = [specimen('42'), specimen('43')]
  const start = 'dsc1_' + 'a'.repeat(10)
  for (const [n, item] of [one, two].entries())
    item.passages[0].citation = start + String(n).repeat(54)
  const root = renderExplorer({ space, resources: [one, two] })
  const look = async (token) => {
    find(root, 'paste').children[0].value = token
    await click(root, 'Find passage')
    return find(root, 'lookup')
  }
  const both = (await look(start)).textContent
  assert.match(both, /It has 10 of 64.* what fits here has the words that you mean: /)
  assert.match(both, /Find 42.*Find 43/)
  const first = await look(start + '…00')
  assert.match(first.textContent, /Find 42/)
  assert.doesNotMatch(first.textContent, /Find 43|Exact citation/)
  click(first, 'Find 42')
  assert.equal(find(root, 'paste').children[0].value, '')
  assert.doesNotMatch(find(root, 'lookup').textContent, /whole citation/)
  assert.match(find(root, 'reader').textContent, /Find 42/)
  assert.doesNotMatch(find(root, 'reader').textContent, /Exact citation/)
})
test('a cut citation that fits an older version shows none of its old words before a click', async (t) => {
  mount(t)
  const body = (text, end) => ({
    ...specimen('42').passages[0],
    ...{ field: 'body', text, citation: 'dsc1_' + 'a'.repeat(10) + end.repeat(54) },
  })
  const [old, now] = [specimen('old'), specimen('now')]
  old.title = 'Bill from Ostrander'
  old.observation = {
    ...{ status: 'superseded', total: 2 },
    newer: [{ id: now.id, cid: now.ref.cid }],
  }
  old.passages = [body('Ostrander sent it.', '0')]
  now.title = 'Bill'
  now.passages = [body('It is paid.', '1')]
  const root = renderExplorer({ space, resources: [old, now] })
  find(root, 'paste').children[0].value = 'dsc1_' + 'a'.repeat(10)
  await click(root, 'Find passage')
  const offered = find(root, 'lookup')
  assert.doesNotMatch(offered.textContent, /Ostrander/)
  const names = offered.querySelectorAll('button').map((el) => el.textContent)
  assert.deepEqual(names.slice(-2).sort(), ['Bill', 'Bill (superseded)'])
  // The search box lists them the same way, with the current one first.
  const box = openSpace(t, { ...empty, resources: [old, now] })
  box.type('dsc1_' + 'a'.repeat(10))
  assert.doesNotMatch(box.seen(), /Ostrander/)
  assert.equal(all(box.root, 'result').length, 2)
  // Also if nothing else fits.
  box.type('dsc1_' + 'a'.repeat(10) + '00')
  assert.doesNotMatch(box.seen(), /Ostrander/)
  const [row] = all(box.root, 'result')
  assert.match(row.textContent, /Bill \(superseded\)/)
  row.onclick()
  assert.match(box.seen(), /Ostrander sent it/)
  // Whoever chooses it reads it.
  click(offered, 'Bill (superseded)')
  assert.match(find(root, 'reader').textContent, /Ostrander sent it/)
})
test('clipboard failure provides the exact selected token for manual copy', async (t) => {
  const root = mount(t, specimen('42'))
  await all(root, 'copy')[1].onclick()
  assert.equal(document.activeElement.value, '42-south')
  assert(document.activeElement.readOnly)
})
test('relations require available targets, retain filters and page, and support reverse navigation', (t) => {
  const items = Array.from({ length: 9 }, (_, i) => specimen(String(i)))
  items[7].relations = [
    { status: 'linked', id: '2', cid: 'revision-2', kind: 'tests' },
    { status: 'linked', id: '2', kind: 'unpinned' },
    { status: 'linked', id: '2', cid: 'stale', kind: 'edited' },
    { status: 'unavailable-or-changed', id: '3', kind: 'contradicts' },
    { status: 'linked', id: 'foreign', kind: 'missing' },
  ]
  const root = mount(t, ...items)
  click(root, 'Next')
  assert.equal(all(root, 'result').length, 2)
  assert.equal(document.activeElement, find(root, 'result'))
  assert.match(find(root, 'links').textContent, /contradicts · can’t be read here/)
  assert.match(find(root, 'links').textContent, /missing · can’t be read here/)
  assert.match(find(root, 'links').textContent, /unpinned · can’t be read here/)
  assert.match(find(root, 'links').textContent, /edited · can’t be read here/)
  click(root, 'tests → Find 2')
  const reverse = [...find(root, 'reader').descendants()].find((el) => el.ontoggle)
  assert.match(reverse.textContent, /^Other records that link to this one \(1\)/)
  reverse.open = true
  reverse.ontoggle()
  click(root, 'Find 7 · tests')
  click(root, '← Back')
  assert.equal(document.activeElement.textContent, 'Find 2')
  click(root, '← Results')
  assert.equal(document.activeElement, find(root, 'result'))
  click(root, 'Previous')
  assert.equal(all(root, 'result').length, 7)
})
test('an issue shows the decisions that cite it in their text, and they show the issue', (t) => {
  const make = (id, kind, more) => ({ ...specimen(id), kind, ...more })
  const newer = [{ id: 'now', cid: 'revision-now' }]
  const old = make('old', 'issue', {
    observation: { status: 'superseded', total: 2, newer },
  })
  const now = make('now', 'issue', { observation: { status: 'latest', total: 2 } })
  const items = [old, now, make('choice', 'decision'), make('note', 'exchange')]
  const cited = [
    { message: 'choice', resource: 'old' },
    { message: 'note', resource: 'now' },
    { message: 'choice', resource: 'gone' },
    { message: 'gone', resource: 'now' },
  ]
  mount(t)
  const root = renderExplorer({ space, resources: items, cited })
  const open = (title) =>
    all(root, 'result')
      .find((r) => r.textContent.includes(title))
      .onclick()
  open('Find now')
  const lists = [...find(root, 'reader').descendants()].filter((el) => el.ontoggle)
  assert.equal(lists.length, 1)
  assert.match(lists[0].textContent, /Cited by \(1\)/)
  lists[0].open = true
  lists[0].ontoggle()
  click(root, 'decision · Find choice')
  // It leads to the version that it cites, under the title that the issue has now.
  click(root, 'cites in its text → Find now')
  assert.match(find(root, 'reader').textContent, /Superseded.*Cited by \(1\)/)
})
test('a decision shows words of an older version only if the newest still has them', (t) => {
  const passage = (field, text, citation) => ({ field, anchor: field, text, citation })
  const [paid, bill, trips] = ['a', 'b', 'c'].map((c) => 'dsc1_' + c.repeat(64))
  const old = {
    ...specimen('old'),
    kind: 'issue',
    title: 'Bill from Ostrander',
    observation: {
      ...{ status: 'superseded', total: 2 },
      newer: [{ id: 'now', cid: 'revision-now' }],
    },
    passages: [
      passage('title', 'Bill from Ostrander', bill),
      passage('body', 'Ostrander was paid.', paid),
      passage('comment', 'The breaker trips.', trips),
    ],
  }
  const now = {
    ...specimen('now'),
    kind: 'issue',
    title: 'The bill',
    observation: { status: 'latest', total: 2 },
    passages: [passage('comment', 'The breaker trips.', 'd')],
  }
  const text = `Done, see ${paid} and ${trips}.`
  const choice = {
    ...specimen('choice'),
    ...{ source: 'droidspace', kind: 'decision', messageId: 'choice', title: 'Done' },
    ...{ createdAt: '2026-02-01T00:00:00.000Z', relations: [] },
    passages: [{ field: 'decision', anchor: 'choice', text, citation: 'e' }],
  }
  mount(t)
  const cited = [{ message: 'choice', resource: 'old' }]
  const root = renderExplorer({ space, resources: [old, now, choice], cited })
  all(root, 'result')
    .find((r) => r.textContent.includes('Done'))
    .onclick()
  const said = () => find(root, 'reader').textContent
  assert.match(said(), /What this decision cited.*The bill.*The breaker trips.*Superseded/)
  assert.doesNotMatch(root.textContent, /Ostrander/)
  click(root, 'Open this record')
  assert.match(said(), /Bill from Ostrander.*Superseded.*Ostrander was paid/)
})
test('empty projections and resources with no passages can be browsed', (t) => {
  const empty = mount(t)
  assert.match(empty.textContent, /No resources/)
  const reference = specimen('link')
  reference.passages = []
  assert.match(renderExplorer({ space, resources: [reference] }).textContent, /No passages/)
})
test('questions report full, partial and missing matches with the shared search rule', (t) => {
  const ferry = specimen('ferry')
  ferry.title = 'Ferry stop missing offline'
  ferry.passages = [
    { anchor: 'title', field: 'title', text: ferry.title, citation: 'a' },
    { anchor: 'c1', field: 'comment', text: 'The printer is fine.', citation: 'b' },
  ]
  const root = mount(t, specimen('42'), ferry)
  const [search] = find(root, 'controls').children
  const summary = () => find(root, 'summary').textContent
  change(search, 'why is the ferry stop missing offline?')
  assert.equal(summary(), '1 result')
  assert(!find(root, 'coverage'))
  change(search, 'why is the ferry stop missing online near the printer?')
  assert.equal(summary(), '1 partial match')
  assert.equal(all(root, 'result').length, 1)
  assert.equal(
    find(root, 'coverage').textContent,
    'Partial match · Found ferry, stop, missing · Elsewhere in this record printer · Missing online, near',
  )
  assert.match(find(root, 'result').textContent, /Missing online, near/)
  assert.equal(all(root, 'selected').length, 1)
  change(search, 'why is the coffee machine missing a filter?')
  assert.equal(summary(), '0 results')
  assert.match(
    find(root, 'empty').textContent,
    /^Nothing here matches your question\.That doesn’t mean that nobody decided it\./,
  )
  assert.match(
    find(root, 'empty').textContent,
    /Try the words that the source would use\.$/,
  )
  assert(!find(root, 'coverage'))
})
test('the reader keeps leads beside matches, leaves older copies out and flags a title', (t) => {
  const make = (id, title, comment, observation) => ({
    ...specimen(id),
    title,
    observation,
    passages: [
      { anchor: 'title', field: 'title', text: title, citation: id + 'a' },
      { anchor: 'c1', field: 'comment', text: comment, citation: id + 'b' },
    ],
  })
  const old = make('old', 'Ferry stop missing', 'Older.', {
    status: 'superseded',
    total: 2,
  })
  const now = make('2', 'Ferry stop missing', 'It dropped the cache.', {
    status: 'latest',
    total: 2,
  })
  const leads = [3, 4, 5, 6, 7, 8].map((n) => make(String(n), 'Ferry stop ' + n, 'Fine.'))
  // The words say more about a record if not every record has them.
  const others = Array.from({ length: 20 }, (_, n) => make('c' + n, 'Chair ' + n, 'Fine.'))
  const root = mount(t, ...leads, old, now, ...others)
  const [search] = find(root, 'controls').children
  change(search, 'why is the ferry stop missing')
  const summary = () => find(root, 'summary').textContent
  assert.equal(summary(), '1 result · 5 partial matches')
  const rows = all(root, 'result').map((row) => row.textContent)
  assert.equal(rows.length, 6)
  assert.match(rows[0], /Only the title matches/)
  assert.doesNotMatch(rows[0], /Superseded/)
  for (const row of rows.slice(1)) assert.match(row, /Partial match/)
  // Words that only the older one has find nothing. Its ID does.
  change(search, 'older')
  assert.equal(summary(), '0 results')
  change(search, 'old')
  assert.match(find(root, 'result').textContent, /Superseded/)
})
test('a reply is found by the words of its question, also with a filter', (t) => {
  const message = (id, kind, text, relations = {}) => ({
    ...specimen(id),
    ...{ source: 'droidspace', kind, title: text, messageId: id },
    passages: [{ anchor: id, field: kind, text, citation: 'c' + id }],
    relations: Object.entries(relations).map(([kind, id]) => ({
      kind,
      status: 'linked',
      id,
    })),
  })
  const root = mount(
    t,
    { ...message('t', 'thread', 'Night shift'), messageId: undefined },
    message('q', 'question', 'Why does the pump stall at dawn?', { thread: 't' }),
    message('a', 'answer', 'The float is stuck.', { thread: 't', replyTo: 'q' }),
    ...Array.from({ length: 20 }, (_, n) => message('c' + n, 'observation', 'Chair ' + n)),
  )
  const [search, kind, field] = find(root, 'controls').children
  const shown = () => all(root, 'result').map((row) => row.textContent)
  change(search, 'What makes a pump stall during the night?')
  assert.equal(shown().length, 1)
  assert.match(shown()[0], /The float is stuck/)
  assert.match(shown()[0], /Replies to: Why does the pump stall at dawn\?/)
  assert.match(
    shown()[0],
    /In its question or the title of its conversation pump, stall, night · Missing makes, during/,
  )
  kind.value = 'question'
  kind.onchange()
  assert.match(shown()[0], /^question/)
  assert.doesNotMatch(shown()[0], /Replies to/)
  // The answer stands for a later remark, unless only remarks are asked for.
  const talk = mount(
    t,
    message('q', 'question', 'Why does the pump stall at dawn?'),
    message('a', 'answer', 'The float is stuck.', { replyTo: 'q' }),
    { ...message('r', 'observation', 'Interesting!', { replyTo: 'q' }), createdAt: '2099' },
    ...Array.from({ length: 20 }, (_, n) => message('c' + n, 'observation', 'Chair ' + n)),
  )
  const [box, only] = find(talk, 'controls').children
  const rows = () => all(talk, 'result').map((row) => row.textContent)
  change(box, 'What makes a pump stall?')
  assert.equal(rows().length, 1)
  assert.match(rows()[0], /The float is stuck.*One of 2 replies to: Why does the pump/)
  only.value = 'observation'
  only.onchange()
  assert.equal(rows().length, 1)
  assert.match(rows()[0], /Interesting!/)
  kind.value = ''
  field.value = 'question'
  field.onchange()
  assert.deepEqual([shown().length, /^question/.test(shown()[0])], [1, true])
})
// A long question with a few of the words of these, and seven that nobody wrote.
const long = 'Which lantern fuse did amber birch cedar daisy elder fern grass?'
const fuses = (total) =>
  Array.from({ length: total }, (_, n) => ({
    ...specimen('fuse' + n),
    title: `Boat shed ${n}`,
    passages: [
      {
        anchor: 'c',
        field: 'comment',
        text: `Lantern fuse of day ${n}.`,
        citation: 'r' + n,
      },
    ],
  }))
const strangers = Array.from({ length: 30 }, (_, n) => specimen('other' + n))
test('without a result, records that share a few words stand apart, and none is opened', (t) => {
  const root = mount(t, ...fuses(6), ...strangers)
  const [search, kind] = find(root, 'controls').children
  const summary = () => find(root, 'summary').textContent
  const reader = find(root, 'reader')
  search.focus()
  change(search, long)
  assert.equal(summary(), '0 results · 5 records share some of the words')
  // A result is something else, also for whoever counts them.
  assert.deepEqual([all(root, 'result').length, all(root, 'lead').length], [0, 5])
  assert.match(find(root, 'empty').textContent, /^Nothing here matches your question\./)
  const part = find(root, 'leads')
  assert.equal(
    part.querySelector('h3').textContent,
    'These 5 records only share some of its words',
  )
  assert.match(part.textContent, /If none of them answers your question, treat it as not/)
  assert.equal(part.querySelector('ul').attrs.get('role'), 'list')
  const [row] = all(root, 'lead')
  assert.match(row.textContent, /^Shares only “lantern”, “fuse”Boat shed \dLantern fuse of/)
  assert.doesNotMatch(root.textContent, /Partial match|Next/)
  assert.deepEqual([reader.children.length, document.activeElement], [0, search])

  // Opened, it says so before anything else.
  row.onclick()
  assert.match(
    reader.textContent,
    /^← Results.*This record only shares “lantern”, “fuse” with your question\. If it doesn’t answer it, treat the question as not answered here\.Boat shed/,
  )
  assert.doesNotMatch(reader.textContent, /Partial match/)
  assert.equal(row.attrs.get('aria-current'), 'true')
  click(root, '← Results')
  assert.equal(document.activeElement, row)

  // A better question has results, and then nothing else.
  change(search, 'Which lantern fuse?')
  assert.deepEqual([all(root, 'result').length, all(root, 'lead').length], [6, 0])
  assert.equal(summary(), '6 results')
  change(search, long)
  change(kind, 'Specimen')
  assert.match(find(root, 'empty').textContent, /You can also clear the filters\.$/)
  assert.equal(all(root, 'lead').length, 5)
})
test('one record that shares a few words, and an older copy that does not count', (t) => {
  const [now, old] = fuses(2)
  old.observation = {
    status: 'superseded',
    newer: [{ id: now.id, cid: now.ref.cid }],
    total: 2,
  }
  now.observation = { status: 'latest', total: 2 }
  const root = mount(t, old, now, ...strangers)
  const [search, kind] = find(root, 'controls').children
  change(search, long)
  assert.equal(
    find(root, 'summary').textContent,
    '0 results · 1 record shares some of the words',
  )
  const { textContent } = find(root, 'leads')
  assert.match(textContent, /^This record only shares some of its wordsIt is often about/)
  assert.match(textContent, /If it doesn’t answer your question, treat it as not answered/)
  assert.match(textContent, /Boat shed 0/)
  // The filter counts here, too.
  now.kind = 'Fuse'
  const filtered = mount(t, now, ...strangers)
  const [box, only] = find(filtered, 'controls').children
  change(box, long)
  assert.equal(all(filtered, 'lead').length, 1)
  change(only, 'Specimen')
  assert.equal(all(filtered, 'lead').length, 0)
  assert.equal(find(filtered, 'summary').textContent, '0 results')
})
test('a superseded observation says so and leads to the newer one from the same writer', (t) => {
  const old = specimen('old')
  const next = specimen('next')
  const newer = [{ id: 'next', cid: 'revision-next', revision: 'later' }]
  old.observation = { status: 'superseded', total: 2, newer }
  next.observation = { status: 'latest', total: 2 }
  const named = (...items) => {
    const root = mount(t, ...items)
    change(find(root, 'controls').children[0], 'old')
    return root
  }
  const root = named(old, next)
  assert.match(find(root, 'result').textContent, /Superseded/)
  assert.match(find(root, 'observation').textContent, /Superseded.*newer observation/)
  find(root, 'paste').children[0].value = 'old-north'
  click(root, 'Find passage')
  assert.match(find(root, 'reader').textContent, /Exact citation/)
  assert.match(find(root, 'observation').textContent, /Superseded/)
  click(root, 'Open newer observation')
  assert.equal(document.activeElement.textContent, 'Find next')
  assert.match(find(root, 'observation').textContent, /Latest of 2 observations/)
  // Never follow a claim to another writer or revision.
  for (const change of [
    (o) => (o.ref.repo = 'did:web:other.example.org'),
    (o) => (o.ref.cid = 'stale'),
  ]) {
    const target = specimen('next')
    change(target)
    const { textContent } = find(named(old, target), 'observation')
    assert.match(textContent, /Superseded/)
    assert.doesNotMatch(textContent, /Open newer/)
  }
  const odd = specimen('odd')
  odd.observation = { status: 'unordered', total: 2, reason: 'tie' }
  assert.match(
    find(mount(t, odd), 'observation').textContent,
    /order of 2 observations is unknown.*same revision/,
  )
  odd.observation = { status: 'only', total: 1 }
  assert(!find(mount(t, odd), 'observation'))
})
test('any reader sees the status and last report of installed apps as inert text', (t) => {
  const app = {
    collection: 'org.example.seeds.item',
    publisher: 'did:web:tester.example.org',
    name: '<b>Seed log</b>',
    version: 2,
    status: 'installed',
    report: { at: '2026-03-02T00:00:00.000Z', processed: 4, failed: 1, remaining: 3 },
  }
  const quiet = { ...app, name: null, version: null, status: 'disconnected', report: null }
  globalThis.document = { createElement: (tag) => new Element(tag) }
  t.after(() => delete globalThis.document)
  const root = renderExplorer({ space, resources: [], apps: [app, quiet] })
  const panel = find(root, 'apps')
  assert.equal(panel.children[0].textContent, 'Apps (2)')
  const [first, second] = all(panel, 'app')
  assert.match(first.textContent, /<b>Seed log<\/b> v2 · installed/)
  assert.match(
    first.textContent,
    /Last run .* · 4 checked and up to date · 1 failed · 3 waiting/,
  )
  assert.match(second.textContent, /org\.example\.seeds\.item · disconnected/)
  assert.match(second.textContent, /No run reported/)
  assert.match(panel.textContent, /reported by the app/)
  const ended = { ...quiet, report: { ...app.report, ended: true } }
  const past = renderExplorer({ space, resources: [], apps: [ended] })
  assert.match(
    find(past, 'apps').textContent,
    /Last run of the ended installation .*4 checked/,
  )
  const halted = { ...app, stopped: '2026-03-03T00:00:00.000Z' }
  const still = renderExplorer({ space, resources: [], apps: [halted] })
  assert.match(
    find(still, 'apps').textContent,
    /· installed · stopped by its operator .*4 checked/,
  )
  assert(![...panel.descendants()].some((el) => ['b', 'a', 'button'].includes(el.tag)))
  assert(!find(renderExplorer({ space, resources: [], apps: [] }), 'apps'))
  // The reader repeats it beside the app's own records, never another writer's.
  const stranger = specimen('43')
  stranger.ref.repo = 'did:web:other.example.org'
  const items = renderExplorer({ space, resources: [specimen('42')], apps: [app] })
  assert.match(
    find(items, 'run').textContent,
    /<b>Seed log<\/b> · installed · Last run .*1 failed.*not this item/,
  )
  assert(!find(renderExplorer({ space, resources: [stranger], apps: [app] }), 'run'))
  assert.doesNotMatch(find(items, 'result').textContent, /disconnected/i)
  const stopped = renderExplorer({ space, resources: [specimen('42')], apps: [quiet] })
  assert.match(find(stopped, 'result').textContent, /App disconnected/)
  assert.match(find(stopped, 'run').textContent, /before or after/)
  // A status that only says what happened leaves a reader to guess what it means.
  const changed = { ...app, status: 'audience changed' }
  const paused = renderExplorer({ space, resources: [specimen('42')], apps: [changed] })
  for (const place of ['app', 'run'])
    assert.match(
      find(paused, place).textContent,
      /audience changed.*Access to this Space changed after the owner approved.*nothing new until the owner reviews it again/,
      place,
    )
  assert.doesNotMatch(find(items, 'run').textContent, /reviews it again/)
})
test('the offline walkthrough page holds a script that parses', async () => {
  const { walkthroughHTML } = await import('../scripts/walkthrough-html.mjs')
  const html = await walkthroughHTML({ space, resources: [] }, { space, resources: [] })
  const [, script] = /<script type="module">([^]*)<\/script>/.exec(html)
  assert.doesNotThrow(() => new Function(script.replace(/^export /gm, '')))
})

// The owner's Sources panel, with the console's own helpers reduced to what a
// reader sees. Answers stand in for the server.
const team = 'at:space/did:web:owner.example/at.droidspace.project/harbour'
const people = { 'did:web:owner.example': 'Alice', 'did:web:bob.example': 'Bob' }
function helpers(t) {
  globalThis.document = { hidden: false, createElement: (tag) => new Element(tag) }
  t.after(() => {
    delete globalThis.document
  })
  const el = (tag, cls, ...children) => {
    const node = new Element(tag)
    node.className = cls
    node.append(...children.filter((child) => child != null))
    return node
  }
  return {
    el,
    button: (label, onclick) => Object.assign(el('button', '', label), { onclick }),
    stack: (...children) => el('div', 'stack', ...children),
    line: (...children) => el('div', 'line', ...children),
    small: (text) => el('small', '', text),
    field: (label, control) => el('label', '', label, control),
    input: () => el('input', ''),
    accountName: (did) => people[did] ?? 'Handle unavailable',
  }
}
async function sources(t, answers) {
  const tools = helpers(t)
  const { el } = tools
  const calls = []
  const opened = []
  const { panel, hide, refresh } = sourcePanel({
    ...tools,
    openRecord: (id) => opened.push(id),
    select: (options) =>
      Object.assign(
        el('select', '', ...options.map(([value, text]) => el('option', '', text))),
        { value: options[0][0], options },
      ),
    api: async (path, { action, ...rest }) => {
      calls.push({ action, ...rest })
      return structuredClone(answers[action])
    },
    run: (fn) => fn(),
    session: { account: { space: team, identifier: 'did:web:owner.example' } },
    spaceName: () => 'Alice / harbour',
  })
  const press = (text) => click(panel, text)
  await press('Manage sources')
  return { panel, press, calls, opened, hide, refresh }
}
// What someone sees without opening any details.
const visible = (node) =>
  (node.children ?? [])
    .filter((child) => child?.tag !== 'details' && !child?.hidden)
    .map((child) => (child instanceof Element ? visible(child) : child))
    .join(' ')
const release = {
  app: 'example.harbour.issues',
  version: 1,
  name: 'Issue notebook',
  summary: 'Issues of one repository.',
  collection: 'example.harbour.issue',
  publisher: 'did:web:bob.example',
  key: 'one',
  cid: 'release-one',
  choices: [
    { id: 'talk', label: 'Description and comments', description: 'No reviews.' },
    { id: 'all', label: 'Everything', description: 'Also reviews.' },
  ],
}
const everyone = [
  ['did:web:owner.example', true, true],
  ['did:web:bob.example', true, true],
]
const listed = (apps) => ({
  sources: [],
  canManage: true,
  apps: { releases: [release], installations: [], invalid: 0, partial: false, ...apps },
})
const reviewed = (more) => ({
  key: 'review',
  release,
  value: { publisher: release.publisher, collection: release.collection, choice: 'talk' },
  document: mapping(),
  audience: everyone,
  previousLens: null,
  existing: { total: 0, truncated: false, sample: [] },
  ...more,
})
test('the approval says who runs an app, where, and what holds it to the choice', async (t) => {
  const { panel, press } = await sources(t, { list: listed(), install: reviewed() })
  await press('Review app')
  const text = visible(panel)
  assert.match(text, /Bob runs this app on their own computer/)
  assert(text.includes('did:web:bob.example'))
  assert.match(text, /Description and comments/)
  assert.match(text, /Only the app keeps to this choice\. The Space does not check it/)
  assert.doesNotMatch(text, /operator/i, 'say the name')
  // Without a known handle, the DID stands in and is not said twice.
  delete people['did:web:bob.example']
  t.after(() => (people['did:web:bob.example'] = 'Bob'))
  const other = await sources(t, { list: listed(), install: reviewed() })
  await other.press('Review app')
  assert.match(visible(other.panel), /did:web:bob\.example runs this app/)
  assert.doesNotMatch(visible(other.panel), /unavailable/)
})
const selected = {
  collection: release.collection,
  publisher: release.publisher,
  offer: { key: release.key, cid: release.cid },
  choice: 'talk',
  status: 'installed',
  enabled: true,
  report: null,
  recent: [],
}
const count = (text, words) => text.split(words).length - 1
test('an installed app has one card with its choice, and changes start there', async (t) => {
  const { panel, press, calls } = await sources(t, {
    list: listed({ installations: [selected] }),
    install: reviewed(),
  })
  const text = visible(panel)
  assert.equal(count(text, 'Issue notebook'), 1)
  assert.doesNotMatch(text, /Offered|Everything/)
  assert.match(text, /Shares: Description and comments/)
  assert.match(text, /Bob runs it/)
  await press('Change what it shares…')
  const chooser = visible(panel)
  assert.match(chooser, /Now: Description and comments/)
  assert.match(chooser, /Everything .*Also reviews/)
  await press('Review change')
  assert.deepEqual(calls.at(-1), {
    ...{ action: 'install', space: team, publisher: release.publisher },
    ...{ key: 'one', choice: 'all' },
  })
})
test('versions and states of an app stay on its one card', async (t) => {
  const next = { ...release, version: 2, key: 'two', cid: 'release-two' }
  const releases = [release, next]
  const only = async (apps) => {
    const shown = await sources(t, { list: listed(apps), install: reviewed() })
    assert.equal(count(visible(shown.panel), 'Issue notebook'), 1)
    return shown
  }
  const newer = await only({ releases, installations: [selected] })
  assert.match(visible(newer.panel), /Version 2 is offered/)
  await newer.press('Change what it shares…')
  const options = visible(newer.panel)
  for (const each of [
    'v1 · Everything',
    'v2 · Description and comments',
    'v2 · Everything',
  ])
    assert(options.includes(each), each)
  assert(!options.includes('v1 · Description'), 'not what it already is')

  const offered = await only({ releases })
  assert.match(visible(offered.panel), /Offered/)
  await offered.press('Review app')
  assert.equal(offered.calls.at(-1).key, 'two', 'the newest version comes first')

  // After a disconnect or a change of readers, the same choice needs a review.
  for (const [state, action] of [
    [{ enabled: false, status: 'disconnected' }, 'Install again…'],
    [{ status: 'audience changed' }, 'Review again…'],
  ]) {
    const shown = await only({ installations: [{ ...selected, ...state }] })
    await shown.press(action)
    await shown.press(state.enabled === false ? 'Review app' : 'Review change')
    assert.equal(shown.calls.at(-1).choice, 'talk')
  }
  const viewer = { ...listed({ installations: [selected] }), canManage: false }
  const { panel } = await sources(t, { list: viewer })
  assert.doesNotMatch(visible(panel), /…/)
})
test('another person’s app for the same records says what it would replace', async (t) => {
  const publisher = 'did:web:carol.example'
  const other = {
    ...release,
    publisher,
    key: 'three',
    cid: 'release-three',
    name: 'Tracker',
  }
  const { panel } = await sources(t, {
    list: listed({ releases: [release, other], installations: [selected] }),
  })
  const text = visible(panel)
  assert.equal(count(text, 'Offered'), 1)
  assert.match(text, /Tracker .*Installing it replaces Issue notebook/)
})

test('an app without a report says what it has shared all the same', async (t) => {
  const card = async (records, more, apps) => {
    const installations = [
      { ...selected, ...(records !== undefined && { records }), ...more },
    ]
    const { panel } = await sources(t, { list: listed({ installations, ...apps }) })
    return visible(panel)
  }
  assert.match(await card(3), /shared 3 records.*no report of a run/)
  assert.match(await card(1), /shared 1 record,/)
  assert.match(await card(0), /shared nothing yet.*Bob starts it/)
  assert.match(await card(2, { enabled: false }), /shared 2 records.*stay searchable/)
  const unreadable = [{ repo: release.publisher, reason: 'unavailable' }]
  assert.match(await card(0, {}, { partial: true, unreadable }), /Bob.*cannot be read now/)
  assert.doesNotMatch(await card(undefined), /shared (nothing|undefined)/, 'not counted')
})
// Messages as a read of the Space gives them, so that who cites whom is the real thing.
const handles = Object.fromEntries(
  ['mira', 'jonas'].map((n) => [`did:web:${n}.example.org`, `@${n}.example.org`]),
)
async function messages(rows, incomplete) {
  const [thread, message] = collections
  const [mira] = Object.keys(handles)
  const at = (rkey, repo = rows[rkey]?.by ?? mira) => ({
    space,
    repo,
    collection: message,
    rkey,
  })
  const home = { repo: mira, collection: thread, rkey: 'home' }
  const records = [
    { ...home, value: { title: 'Greenhouse', createdAt: '2026-01-01T00:00:00Z' } },
    ...Object.entries(rows).map(([rkey, { by, cites, changed, answers, ...value }]) => ({
      ...at(rkey, by),
      ...(value.oid && { collection: collections[2] }),
      value: {
        ...{ kind: 'observation', speaker: 'user', thread: { space, ...home }, ...value },
        // As the reader gives them if the message there isn't the one that was named.
        ...((cites || changed) && {
          citations: [
            ...(changed ?? []).map((key) => cut(at(key))),
            ...(cites ?? []).map((key) => at(key)),
          ],
        }),
        ...(answers && { replyTo: cut(at(answers)) }),
      },
    })),
  ]
  const revisions = new Map(
    records.map((row) => [identity({ space, ...row }), 'cid-' + row.rkey]),
  )
  const view = await memory(
    {
      snapshotWithCollections: async () => ({
        ...{ additional: [], invalid: 0, members: [] },
        result: { snapshot: { space, records }, revisions },
      }),
    },
    space,
  )
  return { ...view, ...(incomplete && { incomplete }) }
}
const day = (n) => new Date(Date.UTC(2026, 0, n, 12)).toISOString()
const dated = (iso) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'long' })
const timed = (iso) =>
  dated(iso) + ', ' + new Date(iso).toLocaleTimeString(undefined, { timeStyle: 'short' })
async function openMessage(t, rows, { incomplete, rkey = 'rule' } = {}) {
  const view = await messages(rows, incomplete)
  mount(t)
  const { id } = view.resources.find((r) => r.ref.rkey === rkey)
  const accountName = (did) => handles[did] ?? 'Handle unavailable'
  const root = renderExplorer({ ...view, record: id, accountName })
  const reader = find(root, 'reader')
  const entries = all(reader, 'later-message')
  return {
    ...{ view, root, reader, entries, notice: find(reader, 'notice') },
    list: find(reader, 'later'),
    words: (el) => find(el, 'text').textContent,
  }
}
const rule = {
  ...{ kind: 'decision', text: 'Water by the clock.', createdAt: day(1) },
  by: 'did:web:jonas.example.org',
}
const linking = 'Other records that link to this one'
const judging = [
  'These messages cite this one. Droidspace doesn’t judge whether they change it.',
  'Times are what each account reported.',
].join(' ')
// The whole page: the box, and below it what a person browses while it is empty.
function openSpace(t, view, more = {}) {
  const tools = helpers(t)
  const accountName = (did) => handles[did] ?? people[did] ?? 'Handle unavailable'
  const items = view.resources
    .filter((r) => r.source === 'droidspace')
    .map((r) => {
      const to = (kind) =>
        r.relations.filter((e) => e.kind === kind).map((e) => e.id ?? null)
      const [{ text }] = r.passages
      const [repository, oid] = r.kind === 'gitLink' ? text.split(' ') : []
      return {
        ...{
          id: r.id,
          ref: r.ref,
          createdAt: r.createdAt,
          kind: r.kind,
          speaker: r.speaker,
        },
        ...{ text: r.kind === 'gitLink' ? undefined : text, repository, oid },
        ...{
          threadId: to('thread')[0],
          citationIds: to('cites'),
          ...more.items?.[r.ref.rkey],
        },
      }
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const { shared = [], leftOut, ...rest } = more
  const memory = { ...view, ...rest }
  const { omitted, incomplete } = memory
  const reader = Object.keys(handles)[0]
  const data = { items, reader, omitted, incomplete, leftOut, memory }
  const root = renderExplorer({
    ...{ ...view, ...rest, accountName, unread: shared === null },
    browse: (page) =>
      renderHistory({ ...data, gaps: 0, shared }, { ...tools, ...page, accountName }),
  })
  const query = root.querySelector('input')
  const type = (text) => change(query, text)
  const press = (text) => {
    const action = [...root.descendants()].find(
      (el) => el.tag === 'button' && el.textContent === text && showing(root, el),
    )
    assert(action, text)
    action.onclick()
    return action
  }
  return { root, query, type, press, seen: () => shown(root), tools }
}
// What a person sees, and what is there but hidden.
const shown = (node) =>
  node.hidden
    ? ''
    : (node.children ?? [])
        .map((c) => (c instanceof Element ? shown(c) : String(c)))
        .join('')
const showing = (root, el) =>
  root === el ||
  (!root.hidden && root.children.some((c) => c instanceof Element && showing(c, el)))
const appRows = (total) => [
  {
    name: 'Issue notebook',
    repo: release.publisher,
    kind: 'issue',
    total,
    collection: 'c',
  },
]
const empty = { space, resources: [], omitted: 0 }
test('the page of a Space has one box, with the list below while it is empty', async (t) => {
  const note = { text: 'The valve was open.', createdAt: day(2) }
  const { root, query, type, press, seen } = openSpace(t, await messages({ rule, note }))
  assert.equal(root.querySelectorAll('input').length, 1)
  const hint = [...root.descendants()].find(
    (el) => el.id === query.attrs.get('aria-describedby'),
  )
  assert.equal(hint.textContent, 'Words, a name, a repository or a commit ID')
  const label = root.querySelector('label')
  assert.equal(label.textContent, 'Search what was shared here')
  assert.equal(label.htmlFor, query.id)
  assert(!query.placeholder)
  // Filters are for results.
  assert.match(seen(), /Conversations.*Decisions.*Greenhouse/)
  assert.doesNotMatch(seen(), /All kinds|All fields|Open citation|result/)
  press('Decisions')
  query.focus()
  type('valve')
  assert.match(seen(), /All kinds.*1 result.*The valve was open/)
  assert.doesNotMatch(seen(), /Conversations/)
  assert.equal(document.activeElement, query)
  press('Clear filters')
  assert.equal(document.activeElement, query)
  // On the same tab as before.
  assert.match(seen(), /Decisions.*Water by the clock/)
  assert.doesNotMatch(seen(), /The valve was open|result/)
  type('nothing like it')
  assert.match(seen(), /Nothing here matches “nothing”, “like”\.That doesn’t mean/)
  type('  ')
  assert.match(seen(), /Water by the clock/)
})
test('every message opens from the list on its own page, and Back returns to the entry', async (t) => {
  const later = { text: 'It drowned them.', createdAt: day(3), cites: ['rule'] }
  const { root, press, seen } = openSpace(t, await messages({ rule, later }))
  press('Decisions')
  assert.match(seen(), /Water by the clock\..*1 later message mentions this/)
  assert.doesNotMatch(seen(), /before you rely/)
  const entry = press('Water by the clock.')
  assert.match(seen(), /1 later message mentions this\. Read it before you rely on this/)
  assert.match(seen(), /The record doesn’t say who wrote it.*It drowned them/)
  assert.doesNotMatch(seen(), /Conversations|All kinds/)
  assert.equal(document.activeElement.textContent, 'Water by the clock.')
  // Further on, and back by the same way.
  press('Open this message')
  assert.equal(document.activeElement.textContent, 'It drowned them.')
  press('← Back')
  assert.match(seen(), /Read it before you rely/)
  press('← Back')
  assert.equal(document.activeElement, entry)
  assert.match(seen(), /Decisions/)
  assert.equal(find(root, 'reader').children.length, 0)
})
test('a conversation opens in reading order, and keeps its place', async (t) => {
  const rows = {}
  for (let n = 1; n <= 17; n++)
    rows['m' + n] = {
      text: 'Remark ' + n + '.',
      createdAt: day(n),
      ...(n === 17 && { cites: ['m16'] }),
    }
  const { press, seen } = openSpace(t, await messages(rows))
  const opened = press('Greenhouse')
  assert.match(seen(), /17 entries.*Remark 1\..*Remark 2\..*Remark 15\./)
  assert.doesNotMatch(seen(), /Remark 16|Other records that link/)
  press('Next')
  assert.match(seen(), /Remark 16\..*1 later message mentions this.*Remark 17\./)
  const line = press('1 later message mentions this')
  assert.match(seen(), /Read it before you rely/)
  press('← Back')
  // The second page is still there, with the focus on what led away.
  assert.match(seen(), /Remark 16/)
  assert.equal(document.activeElement, line)
  press('← Back')
  assert.equal(document.activeElement, opened)
})
test('what a conversation names says when it was shared', async (t) => {
  const reason = { text: 'The probe reads wet.', createdAt: day(1) }
  const { press, seen } = openSpace(
    t,
    await messages({ reason, rule: { ...rule, createdAt: day(2), cites: ['reason'] } }),
  )
  press('Greenhouse')
  const at = 'Shared from @mira.example.org’s account on ' + timed(day(1))
  assert(seen().includes('Source · The probe reads wet.' + at))
})
test('a conversation that a search finds opens in reading order, too', async (t) => {
  const { type, press, seen } = openSpace(t, await messages({ rule }))
  type('Greenhouse')
  assert.match(seen(), /1 result.*1 entry.*Water by the clock/)
  press('Open this message')
  assert.match(seen(), /The record doesn’t say who wrote it/)
  press('thread → Greenhouse')
  assert.match(seen(), /1 entry.*Water by the clock/)
})
test('lists name the account and the time, and say that nobody recorded the writer', async (t) => {
  const git = {
    ...{ repository: 'https://example.org/glasshouse/mistline', oid: 'a'.repeat(40) },
    speaker: undefined,
    ...{ by: 'did:web:jonas.example.org', createdAt: day(3), cites: [] },
  }
  const [mira] = Object.keys(handles)
  const items = { rule: { to: [mira] } }
  const { press, seen } = openSpace(t, await messages({ rule, git }), { items })
  const from = 'Shared from @jonas.example.org’s account on '
  press('Decisions')
  assert(seen().includes(from + timed(day(1)) + '. Writer not recorded.'))
  assert.doesNotMatch(seen(), /T12:00|Author not recorded|only a role/)
  press('Water by the clock.')
  assert(seen().includes('Addressed to @mira.example.org · ' + mira))
  press('← Back')
  press('Git')
  assert(seen().includes(from + timed(day(3)) + '.'))
  assert.doesNotMatch(seen(), /Writer not recorded/)
  press(git.repository + ' · ' + git.oid)
  assert(seen().includes(from + timed(day(3)) + '.'))
  assert.match(seen(), /Writer-supplied Git reference/)
  assert.doesNotMatch(seen(), /Writer not recorded|doesn’t say who wrote/)
})
test('of messages that match equally well, the newest comes first', async (t) => {
  const { resources, ...view } = await messages({
    old: { text: 'The valve was open.', createdAt: day(2) },
    new: { text: 'The valve was shut.', createdAt: day(3) },
  })
  // As the server sends them, oldest first.
  const items = resources
    .map((r) => ({ ...r, revision: r.ref.cid, text: r.passages[0].text, citationIds: [] }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const { root, type } = openSpace(t, { ...view, resources: messagesOf({ items }) })
  type('valve')
  assert.deepEqual(
    all(root, 'result').map((row) => row.children[1].textContent),
    ['The valve was shut.', 'The valve was open.'],
  )
})
test('a result says that later messages mention it', async (t) => {
  const later = { text: 'It drowned them.', createdAt: day(3), cites: ['rule'] }
  const { root, type } = openSpace(t, await messages({ rule, later }))
  type('clock')
  assert.match(find(root, 'result').textContent, /1 later message mentions this$/)
  type('drowned')
  assert.doesNotMatch(find(root, 'result').textContent, /later message/)
})
test('a citation in the box opens its passage, or says why it does not', async (t) => {
  const view = await messages({ rule })
  const [{ citation }] = view.resources.find((r) => r.kind === 'decision').passages
  const asked = []
  let answer = null
  const ask = async (token) => (asked.push(token), answer)
  const { query, root, type, seen } = openSpace(t, view, { ask })
  query.focus()
  type(' ' + citation + ' ')
  assert.match(seen(), /1 result.*Exact citation/)
  assert.equal(document.activeElement, query)
  // A start lists what fits, and never says that this is the one that was meant.
  type(citation.slice(0, 20))
  assert.match(
    seen(),
    /This isn’t a whole citation\. It has 15 of 64 characters after dsc1_\. Check that what fits here has the words that you mean · 1 result/,
  )
  assert.equal(all(root, 'result').length, 1)
  assert.doesNotMatch(seen(), /Exact citation/)
  type('dsc1_00000000')
  assert.match(seen(), /This isn’t a whole citation\. It has 8 of 64.*Copy it again/)
  assert.doesNotMatch(seen(), /Nothing found/)
  const { id } = view.resources.find((r) => r.kind === 'decision')
  type('dsc1_' + id)
  assert.match(seen(), /This has the ID of a record after dsc1_, so it is no citation\./)
  assert.equal(all(root, 'result').length, 1)
  assert.deepEqual(asked, [])
  const gone = 'dsc1_' + '0'.repeat(64)
  type(gone)
  assert.match(seen(), /Checking this citation/)
  await new Promise(setImmediate)
  assert.match(seen(), /That exact citation is unavailable here/)
  assert.deepEqual(asked, [gone])
  // An answer that comes too late says nothing about what stands there now.
  type(gone.replace('_0', '_1'))
  type('clock')
  await new Promise(setImmediate)
  assert.match(seen(), /1 result/)
  assert.doesNotMatch(seen(), /unavailable here/)
  answer = { id: view.resources[0].id, heldBack: { choice: 'brief', fields: ['x'] } }
  type(gone)
  await new Promise(setImmediate)
  assert.match(
    find(root, 'list').textContent,
    /owner’s choice “brief” holds back this passage/,
  )
})
test('the list leads to what apps shared and is never called empty beside it', async (t) => {
  const { type, press, seen, root } = openSpace(
    t,
    { ...empty, resources: [{ ...specimen('a'), kind: 'issue' }] },
    { shared: appRows(3) },
  )
  for (const tab of ['Conversations', 'Activity', 'Decisions', 'Git']) {
    press(tab)
    assert.doesNotMatch(seen(), /No \w+ here yet\. Share.*here yet/)
    assert.match(seen(), /3 records from apps and linked sources/)
  }
  press('See them under Sources')
  assert.match(seen(), /Issue notebook.*3 records · Shared from Bob’s account/)
  assert.match(seen(), /No cited messages here yet/)
  press('Show them')
  const [, kind] = find(root, 'controls').children
  assert.equal(kind.value, 'issue')
  assert.match(seen(), /1 result.*Find a/)
  assert.equal(document.activeElement, find(root, 'result'))
  press('Clear filters')
  assert.match(seen(), /Issue notebook/)
  type('')

  const none = openSpace(t, empty)
  assert.match(none.seen(), /No conversations here yet\. Share project history/)
  none.press('Sources')
  assert.match(none.seen(), /Nothing from apps or linked sources yet/)
  // The server could not read them. Say so rather than claim that there are none.
  const unknown = openSpace(t, empty, { shared: null })
  assert.match(
    unknown.seen(),
    /Records from apps can’t be read now, so a search doesn’t find them/,
  )
  unknown.press('Sources')
  assert.doesNotMatch(unknown.seen(), /Nothing from apps/)
})
test('the console says whose records a read lacks, and why', (t) => {
  const repo = 'did:web:carol.example'
  const row = { repo, reason: 'too-many-requests', retryAfter: 200 }
  const about = 'A limit hides 1 writer. Wait about 4 minutes.'
  const incomplete = { about, writers: [row] }
  const { type, press, seen } = openSpace(
    t,
    { ...empty, resources: [specimen('a')] },
    {
      ...{ omitted: 1, incomplete, leftOut: [row] },
    },
  )
  assert.equal(seen().split(about).length, 2, 'once')
  assert.match(seen(), /too many requests.*Nothing by this writer/)
  // An empty list is no sign that there is nothing.
  assert.match(seen(), /No conversations in this read/)
  assert.doesNotMatch(seen(), /here yet|Share project history/)
  press('Sources')
  assert.match(seen(), /Nothing from apps or linked sources in this read/)
  type('zeppelin')
  // Above the results, so that nobody takes an empty list for an answer.
  assert(seen().indexOf(about) >= 0 && seen().indexOf(about) < seen().indexOf('0 results'))
  const whole = openSpace(t, { ...empty, omitted: 1, resources: [specimen('a')] })
  assert(!whole.seen().includes('limit'))
})
test('the page says apart that somebody who shared here lost write access', (t) => {
  const about = '1 account that shared here lost write access. Nothing it shared is shown.'
  const open = (formerWriters) =>
    openSpace(t, { ...empty, resources: [specimen('a')] }, { formerWriters })
  const { type, press, seen } = open({ total: 1, about })
  assert.equal(seen().split(about).length, 2, 'once')
  // What it shared may have been here, so nobody says that there is nothing yet.
  for (const [tab, none] of [
    ['Conversations', 'No conversations in this read.'],
    ['Git', 'No Git commits in this read.'],
    ['Sources', 'Nothing from apps or linked sources in this read.'],
  ]) {
    press(tab)
    assert(seen().includes(none), none)
    assert.doesNotMatch(seen(), /yet|Share project history/)
  }
  assert.doesNotMatch(seen(), /incomplete|again/i)
  type('zeppelin')
  assert(seen().indexOf(about) >= 0 && seen().indexOf(about) < seen().indexOf('0 results'))
  // Only the owner's answer has them, by name if there is one.
  const accounts = ['did:web:bob.example', 'did:web:eve.example']
  const owner = open({ total: 7, about, accounts }).seen()
  assert.match(owner, /Bob · did:web:bob\.example · did:web:eve\.example · and 5 more/)
  assert.doesNotMatch(open({ total: 2, about, accounts }).seen(), /and \d+ more/)
  assert.doesNotMatch(open(undefined).seen(), /write access/)
})
const removed = 'Can no longer share here'
const line =
  'This account can no longer share here. It can’t correct this any more, but others can.'
test('whoever can no longer share has a tag beside their name, and a line on the page', async (t) => {
  const [mira, jonas] = [Object.keys(handles)[0], rule.by]
  const more = {
    ...rule,
    by: mira,
    text: 'Mulch the beds.',
    cites: ['rule'],
    createdAt: day(2),
  }
  const view = await messages({ rule, more })
  const { press, seen, type } = openSpace(t, view, { cannotShare: [jonas] })
  const from = (at) => 'Shared from @jonas.example.org’s account on ' + timed(day(at)) + '.'
  press('Decisions')
  assert(seen().includes(from(1) + ' Writer not recorded.' + removed))
  assert.equal(seen().split(removed).length, 2, 'only beside theirs')
  press('Water by the clock.')
  // One line in place of the tag.
  assert.equal(seen().split(line).length, 2)
  assert(seen().indexOf(from(1)) < seen().indexOf(line))
  assert(!seen().includes(removed))
  press('← Back')
  press('Mulch the beds.')
  assert(!seen().includes(line))
  // What it rests on is theirs.
  assert.equal(seen().split(removed).length, 2)
  type('clock')
  assert.match(seen(), /This account can no longer share here/)
  const plain = openSpace(t, view)
  plain.press('Decisions')
  assert(!plain.seen().includes(removed))
})
test('a later message by somebody who can no longer share has the tag', async (t) => {
  const after = { ...rule, text: 'Now by the sun.', cites: ['rule'], createdAt: day(2) }
  const view = await messages({ rule: { ...rule, by: Object.keys(handles)[0] }, after })
  mount(t)
  const { id } = view.resources.find((r) => r.ref.rkey === 'rule')
  const root = renderExplorer({ ...view, record: id, cannotShare: [rule.by] })
  const [entry] = all(find(root, 'reader'), 'later-message')
  assert(entry.textContent.includes(removed))
  // The line is about the account above it, so nobody else may be named in between.
  const both = renderExplorer({
    ...{ ...view, record: id, accountName: (did) => handles[did] },
    cannotShare: [Object.keys(handles)[0]],
  }).textContent
  const at = both.indexOf(line)
  assert(at > both.indexOf('@mira') && at < both.indexOf('Later messages that mention'))
})
test('a record of an app names the account before it says that it can no longer share', (t) => {
  const { ref } = specimen('a')
  const open = (more) =>
    openSpace(t, { ...empty, resources: [specimen('a')] }, { record: 'a', ...more })
  const told = open({ cannotShare: [ref.repo], shared: appRows(1) })
  assert(told.seen().includes(`Shared from ${ref.repo}’s account.` + line))
  assert(
    !open()
      .seen()
      .includes('Shared from ' + ref.repo),
  )
  // The list says who shared the records of an app.
  const gone = { cannotShare: [release.publisher], shared: appRows(1) }
  const list = openSpace(t, empty, gone)
  list.press('Sources')
  assert.equal(list.seen().split(removed).length, 2)
})
test('the page says above the list that somebody who left can’t be read now', async (t) => {
  const about =
    "1 account that shared here no longer can, and what it shared can't be read now."
  const keptWriters = { total: 0, unread: 1, about }
  const { type, press, seen } = openSpace(
    t,
    { ...empty, resources: [specimen('a')] },
    { keptWriters },
  )
  assert.equal(seen().split(about).length, 2, 'once')
  // An empty list is no sign that there is nothing.
  assert.match(seen(), /No conversations in this read/)
  press('Sources')
  assert.match(seen(), /Nothing from apps or linked sources in this read/)
  type('zeppelin')
  assert(seen().indexOf(about) >= 0 && seen().indexOf(about) < seen().indexOf('0 results'))
  // A later message can be theirs, and so can a passage that nobody finds.
  const { rule: view } = { rule: await messages({ rule }) }
  const { id } = view.resources.find((r) => r.kind === 'decision')
  const ask = async () => null
  const page = openSpace(t, view, { keptWriters, record: id, ask })
  assert.match(page.seen(), /records are missing from this read, so later messages can be/)
  page.type('dsc1_' + '0'.repeat(64))
  await new Promise(setImmediate)
  assert.match(
    page.seen(),
    /That exact citation is unavailable here.*1 account that shared/,
  )
})
const loadingText = 'Still loading. More can be found in a moment.'
// The messages come first. What apps shared follows, from the same read.
async function inTwo(t, more = {}) {
  const ready = Promise.withResolvers()
  const issue = { ...specimen('leak'), kind: 'issue', title: 'The valve leaks' }
  const words = 'Close the valve. As in ' + issue.passages[0].citation
  const view = await messages({ choice: { ...rule, text: words } })
  const { id } = view.resources.find((r) => r.kind === 'decision')
  const page = openSpace(t, view, { shared: appRows(1), rest: ready.promise, ...more })
  const arrive = async (rest = {}) => {
    ready.resolve({
      ...{ resources: [issue], cited: [{ message: id, resource: issue.id }] },
      ...{ catalog: { entries: [pin] }, apps: [], ...rest },
    })
    await new Promise(setImmediate)
  }
  const fail = async () => {
    ready.reject(Error('Connection lost'))
    await new Promise(setImmediate)
  }
  return { ...page, arrive, fail, issue, id }
}
test('a search before everything has loaded says so, and finds the rest by itself', async (t) => {
  const { type, seen, arrive, query, press, root } = await inTwo(t)
  assert.match(seen(), /Conversations.*Greenhouse/)
  query.focus()
  type('leaks')
  assert(seen().includes(loadingText))
  type('zebra')
  assert.equal(seen().split(loadingText).length, 2)
  assert.doesNotMatch(seen(), /0 results|Nothing here matches/)
  assert.match(seen(), /Nothing found yet for “zebra”\./)
  type('valve')
  assert(seen().includes('1 result · ' + loadingText))
  await arrive()
  assert.match(seen(), /2 results.*The valve leaks/)
  assert(!seen().includes(loadingText))
  assert.equal(document.activeElement, query)
  // What came later can be chosen, too.
  const [, kind] = find(root, 'controls').children
  assert(kind.children.some((option) => option.value === 'issue'))
  press('Clear filters')
  assert.match(seen(), /Conversations.*Greenhouse/)
  type('zeppelin')
  assert.match(seen(), /0 results.*Nothing here matches “zeppelin”/)
})
test('a whole question typed before everything has loaded also finds what apps shared', async (t) => {
  const { type, seen, arrive, root, issue } = await inTwo(t)
  const found = () =>
    all(root, 'result').map((row) => row.querySelector('strong').textContent)
  const wet = { ...issue, title: 'Water on the floor' }
  wet.passages = [{ ...issue.passages[0], text: 'The gasket of the pump was worn.' }]
  const others = Array.from({ length: 20 }, (_, n) => specimen('c' + n))
  type('Which gasket did the pump lose when it dripped?')
  assert.deepEqual(found(), [])
  assert(seen().includes(loadingText))
  assert.match(seen(), /Nothing found yet for “/)
  assert.doesNotMatch(seen(), /0 results/)
  await arrive({ resources: [wet, ...others] })
  assert.deepEqual(found(), ['Water on the floor'])
  assert.match(seen(), /1 partial match(?!es)/)
  assert.match(seen(), /Partial match · Found gasket, pump · Missing/)
  assert(!seen().includes(loadingText))
})
test('while the rest loads, no record that shares a few words is offered', async (t) => {
  const words = { ...rule, text: 'The lantern fuse of the day.' }
  const notes = Object.fromEntries(
    Array.from({ length: 30 }, (_, n) => [
      'n' + n,
      { text: 'Chair ' + n, createdAt: day(1) },
    ]),
  )
  const view = await messages({ choice: words, ...notes })
  const ready = Promise.withResolvers()
  const { type, seen, root } = openSpace(t, view, { rest: ready.promise })
  type(long)
  assert.match(seen(), /Nothing found yet/)
  assert.equal(all(root, 'lead').length, 0)
  ready.resolve({ resources: [], cited: [], catalog: { entries: [] }, apps: [] })
  await new Promise(setImmediate)
  assert.match(seen(), /0 results · 1 record shares some of the words/)
  assert.match(seen(), /Shares only “lantern”, “fuse”The lantern fuse of the day\.Decision/)
})
test('a list says that later messages mention a reply before it repeats the question', async (t) => {
  const [repo] = Object.keys(handles)
  const asked = { space, repo, collection: collections[1], rkey: 'asked' }
  const text = 'Who counted the boats? ' + 'Please look in both sheds. '.repeat(9)
  const rows = {
    asked: { kind: 'question', text, createdAt: day(1) },
    said: {
      ...{ kind: 'answer', text: 'The lantern fuse of the day.', createdAt: day(2) },
      replyTo: asked,
    },
    later: { text: 'Nobody did.', createdAt: day(3), cites: ['said'] },
    ...Object.fromEntries(
      Array.from({ length: 30 }, (_, n) => [
        'n' + n,
        { text: 'Chair ' + n, createdAt: day(1) },
      ]),
    ),
  }
  const { type, root } = openSpace(t, await messages(rows))
  type(long)
  assert.equal(all(root, 'lead').length, 1)
  // The row cuts its last line, and a question can be long.
  const last = find(root, 'lead').children.at(-1).textContent
  assert.match(last, /^Answer · 1 later message mentions this · Replies to: Who counted/)
})
test('what somebody opened stays open while the rest loads, and gains what it cited', async (t) => {
  const { press, seen, arrive, issue, type } = await inTwo(t)
  press('Decisions')
  const [entry] = [press('Close the valve. As in ' + issue.passages[0].citation)]
  assert(seen().includes(loadingText))
  assert.doesNotMatch(seen(), /The valve leaks/)
  const heading = document.activeElement.textContent
  await arrive()
  assert.match(seen(), /What this decision cited.*The valve leaks/)
  assert.equal(document.activeElement.textContent, heading)
  assert(!seen().includes(loadingText))
  press('← Back')
  assert.equal(document.activeElement, entry)
  type('leaks')
  assert.match(seen(), /The valve leaks/)
})
test('if the rest never comes, the messages stay and the page says what it lacks', async (t) => {
  const lost = /Records from apps can’t be read now, so a search doesn’t find them\./g
  const reading = await inTwo(t)
  reading.press('Decisions')
  reading.press('Close the valve. As in ' + reading.issue.passages[0].citation)
  const heading = document.activeElement.textContent
  assert.doesNotMatch(reading.seen(), lost)
  await reading.fail()
  assert.equal(document.activeElement.textContent, heading)
  assert.match(reading.seen(), /Close the valve/)
  assert(!reading.seen().includes(loadingText))
  assert.equal(reading.seen().match(lost).length, 1)
  reading.type('zeppelin')
  assert.match(reading.seen(), /0 results.*Nothing here matches “zeppelin”/)
  // The page may have said so from the start.
  const known = await inTwo(t, { shared: null })
  await known.fail()
  assert.equal(known.seen().match(lost).length, 1)
})
test('a result that somebody opened is still there after the rest has loaded', async (t) => {
  const { press, type, seen, arrive } = await inTwo(t)
  type('Greenhouse')
  press('Open this message')
  await arrive()
  assert.match(seen(), /What this decision cited.*The valve leaks/)
  press('← Back')
  assert.match(seen(), /1 entry/)
})
test('a citation, a kind and an address can wait for what still loads', async (t) => {
  const one = await inTwo(t)
  // It is no Droidspace citation, so only the lookup takes it.
  const lookup = find(one.root, 'lookup')
  one.type('valve')
  lookup.querySelector('textarea').value = one.issue.passages[0].citation
  click(lookup, 'Find passage')
  assert(lookup.textContent.includes(loadingText))
  await one.arrive()
  assert.match(one.seen(), /Exact citation/)
  const two = await inTwo(t)
  two.press('Sources')
  two.press('Show them')
  assert(two.seen().includes(loadingText))
  await two.arrive()
  assert.match(two.seen(), /1 result.*The valve leaks/)
  const three = await inTwo(t, { record: 'leak' })
  assert(three.seen().includes(loadingText))
  await three.arrive()
  assert.match(three.seen(), /The valve leaks.*Provenance/)
  const four = await inTwo(t, { record: 'gone' })
  await four.arrive()
  assert.match(four.seen(), /That record can’t be read here now/)
})
test('the box comes first, and what explains the page last', async (t) => {
  const incomplete = { about: 'A limit hides 1 writer.', writers: [] }
  const { seen, type, arrive } = await inTwo(t, { incomplete })
  await arrive()
  const inOrder = (...words) => {
    const at = words.map((word) => seen().indexOf(word))
    assert(!at.includes(-1), String(at))
    assert.deepEqual(
      at,
      at.toSorted((a, b) => a - b),
    )
  }
  const last = ['Lenses', 'Reading as', 'Shared text is untrusted']
  inOrder(
    'Search what',
    'Words, a name',
    incomplete.about,
    'Conversations',
    'Greenhouse',
    ...last,
  )
  type('valve')
  inOrder(
    'Search what',
    'All kinds',
    incomplete.about,
    '2 results',
    'Close the valve',
    ...last,
  )
})
test('kinds have the names that people use, and those of other apps keep their own', async (t) => {
  const { root, type, seen, press } = await inTwo(t)
  assert.match(seen(), /conversationGreenhouse/)
  press('Decisions')
  type('Greenhouse')
  const [, kind] = find(root, 'controls').children
  const names = kind.children.map((option) => option.textContent)
  assert.deepEqual(names, ['All kinds', 'conversation', 'decision'])
  assert.equal(find(root, 'result').children[0].textContent, 'conversation')
  assert.equal(find(find(root, 'reader'), 'kind').textContent, 'conversation')
  const own = mount(t, { ...specimen('a'), kind: 'linearIssue' }, specimen('b'))
  assert.deepEqual(
    all(own, 'result').map((row) => row.children[0].textContent),
    ['Linear issue', 'Specimen'],
  )
})
test('a record that is opened by its address leads back to the list', async (t) => {
  const view = await messages({ rule })
  const { id } = view.resources.find((r) => r.kind === 'decision')
  const one = openSpace(t, view, { record: id })
  assert.match(one.seen(), /The record doesn’t say who wrote it/)
  one.press('← Back')
  assert.match(one.seen(), /Conversations.*Reading as/)
  assert.equal(document.activeElement, one.query)
  const none = openSpace(t, view, { record: 'gone' })
  assert.match(none.seen(), /That record can’t be read here now/)
  none.press('← Back')
  assert.match(none.seen(), /Conversations/)
})
test('the search finds a commit, a repository and whoever shared a record', async (t) => {
  const oid = 'c0ffee' + 'a'.repeat(34)
  const rows = {
    rule,
    note: { text: 'It dripped. '.repeat(30) + 'The valve was open.', createdAt: day(2) },
    git: {
      ...{ repository: 'https://example.org/glasshouse/mistline', oid },
      ...{ by: 'did:web:jonas.example.org', createdAt: day(3), cites: [] },
    },
  }
  const { root, view } = await openMessage(t, rows)
  const idOf = (rkey) => view.resources.find((r) => r.ref.rkey === rkey).title
  const titles = { rule: idOf('rule'), note: idOf('note'), git: idOf('git') }
  const query = find(root, 'controls').children[0]
  const ask = (text) => {
    query.value = text
    query.oninput()
    const found = all(root, 'result').map((row) => row.children[1].textContent)
    return Object.keys(titles).filter((key) => found.includes(titles[key]))
  }
  for (const text of [oid, 'C0FFEE', 'glasshouse/mistline', rows.git.repository])
    assert.deepEqual(ask(text), ['git'], text)
  assert.deepEqual(ask('@jonas'), ['rule', 'git'])
  assert.deepEqual(ask('jonas.example.org'), ['rule', 'git'])
  // Name and words together, also if the words stand far behind the start.
  assert.deepEqual(ask('@mira valve'), ['note'])
  assert.deepEqual(ask('@jonas commit'), ['git'])
  // Whoever is found only by name says so.
  ask('@jonas')
  for (const row of all(root, 'result'))
    assert.match(row.textContent, /Shared from @jonas\.example\.org’s account/)
  ask('clock')
  assert.doesNotMatch(find(root, 'result').textContent, /Shared from/)
  assert.deepEqual(ask('unavailable'), [])
})
test('an opened message says who shared it and when, and no more than it knows', async (t) => {
  const { reader, notice, list } = await openMessage(t, { rule })
  const said = `Shared from @jonas.example.org’s account on ${timed(day(1))}. The record doesn’t say who wrote it.`
  assert(reader.textContent.includes(said))
  assert.doesNotMatch(reader.textContent, /Author not recorded|only a role/)
  // A later message can have been taken back, so its absence says nothing.
  assert.deepEqual([notice, list], [undefined, undefined])
  assert.doesNotMatch(reader.textContent, /[Ll]ater|current|up to date/)
  // A record of an app has its own words for this.
  assert.doesNotMatch(find(mount(t, specimen('a')), 'reader').textContent, /Shared from/)
})
test('whatever a page links to says when it was shared, and from which account', async (t) => {
  const rows = {
    reason: { text: 'The probe reads wet.', createdAt: day(1) },
    rule: { ...rule, createdAt: day(2), cites: ['reason'] },
    later: { text: 'The probe is fixed.', createdAt: 'soon', cites: ['rule'] },
  }
  // What stands beside the button that opens each one.
  const beside = (root) =>
    all(root, 'link').map((link) => {
      // Heard with the button, too.
      assert.equal(link.children[0].attrs.get('aria-describedby'), link.children[1].id)
      return link.children.map((c) => c.textContent)
    })
  const { reader } = await openMessage(t, rows)
  const from = (name, iso) => `Shared from @${name}.example.org’s account on ${timed(iso)}`
  assert.deepEqual(beside(reader), [
    ['thread → Greenhouse', from('mira', '2026-01-01T00:00:00Z')],
  ])
  // The other direction, and a time that is none.
  const { root } = await openMessage(t, rows, { rkey: 'home' })
  const list = root.querySelectorAll('details').at(-1)
  list.open = true
  list.ontoggle()
  const named = 'Shared from @mira.example.org’s account. No date given.'
  assert(
    beside(list).some(
      ([label, text]) => /^The probe is fixed/.test(label) && text === named,
    ),
  )
})
test('what a decision cited stands below the later messages, whole and with its age', async (t) => {
  const long = 'The probe reads wet and stays there for an hour. '.repeat(4).trim()
  const rows = {
    reason: { text: long, createdAt: day(1) },
    weights: { text: 'The trays were dry.', createdAt: day(3), by: rule.by },
    rule: { ...rule, createdAt: day(3), cites: ['reason', 'weights'] },
    later: { text: 'The probe is fixed.', createdAt: day(5), cites: ['rule', 'reason'] },
    question: { text: 'Is it?', kind: 'question', createdAt: day(6), cites: ['reason'] },
  }
  const { root, reader } = await openMessage(t, rows)
  const text = reader.textContent
  const heading = 'What this decision cited'
  assert(text.indexOf('Later messages that mention this') < text.indexOf(heading))
  const [first, second] = all(find(reader, 'cited'), 'passage')
  assert.deepEqual(
    first.children.map((c) => c.textContent),
    [
      dated(day(1)) + ', 2 days before this decision',
      long,
      'Shared from @mira.example.org’s account, in “Greenhouse”. Writer not recorded.',
      '1 message after this decision mentions it, too. Open it to read that.',
      'Open this message',
    ],
  )
  assert.equal(
    second.children[0].textContent,
    dated(day(3)) + ', at the same time as this decision',
  )
  assert.doesNotMatch(second.textContent, /mentions it/)
  const open = [...first.descendants()].find((el) => el.tag === 'button')
  assert.equal(
    open.attrs.get('aria-label'),
    `Open this message, shared from @mira.example.org’s account on ${timed(day(1))}`,
  )
  open.onclick()
  assert.equal(
    find(root, 'reader').querySelector('h3').textContent,
    long.slice(0, 140) + '…',
  )
  // Other messages say "message", and what cites nothing has no such part.
  assert.match(
    (await openMessage(t, rows, { rkey: 'later' })).reader.textContent,
    /What this message cited/,
  )
  assert.equal(
    find((await openMessage(t, rows, { rkey: 'weights' })).reader, 'cited'),
    undefined,
  )
})
test('a cited version that is gone leaves its place, and never the words there now', async (t) => {
  const rows = {
    reason: { text: 'The probe was replaced.', createdAt: day(4), by: rule.by },
    weights: { text: 'The trays were dry.', createdAt: day(2) },
    rule: { ...rule, createdAt: day(3), changed: ['reason'], cites: ['weights'] },
    reply: { kind: 'answer', text: 'It is.', createdAt: day(5), answers: 'reason' },
    lost: { text: 'It leaks.', createdAt: day(5), changed: ['nowhere'] },
  }
  const { root, reader } = await openMessage(t, rows)
  assert.doesNotMatch(reader.textContent, /The probe was replaced|can’t be read here/)
  const [kept, gone, ...rest] = all(find(reader, 'cited'), 'passage')
  assert.equal(rest.length, 0)
  assert.match(kept.textContent, /The trays were dry/)
  // Nothing that belongs to the message there now stands where the cited one is described.
  const button = 'Open the version that is here now'
  assert.deepEqual(
    gone.children.map((c) => c.textContent),
    [
      'The version of the message that this decision cites isn’t here, so its words can’t be shown. The message that is here now may say something else.',
      button,
    ],
  )
  assert.equal(gone.attrs.get('aria-label'), 'A cited version that isn’t here')
  const open = [...gone.descendants()].find((el) => el.tag === 'button')
  const label = `${button}, shared from @jonas.example.org’s account on ${timed(day(4))}`
  assert.equal(open.attrs.get('aria-label'), label)
  open.onclick()
  const opened = find(root, 'reader').textContent
  assert.match(opened, /The probe was replaced/)
  assert.doesNotMatch(opened, /Later messages that mention this/)
  // A reply, and a message whose source can't be opened here at all.
  const reply = find((await openMessage(t, rows, { rkey: 'reply' })).reader, 'links')
  assert.match(reply.textContent, /replyTo · the version it names isn’t here/)
  const there = [...reply.descendants()].find((el) => el.textContent === button)
  assert.equal(there.attrs.get('aria-label'), label)
  const lost = (await openMessage(t, rows, { rkey: 'lost' })).reader
  assert.match(find(lost, 'links').textContent, /cites · can’t be read here/)
  assert.equal(find(lost, 'cited'), undefined)
})
test('the page makes the same links to a changed source as the commands', async () => {
  const { resources } = await messages({
    reason: { text: 'Wet.', createdAt: day(4) },
    rule: { ...rule, changed: ['reason', 'nowhere'], answers: 'reason' },
  })
  const { id, ref, relations } = resources.find((r) => r.ref.rkey === 'rule')
  const [{ id: threadId }] = relations
  const home = resources.find((r) => r.id === threadId)
  const item = (r, more) => ({
    ...{ id: r.id, ref: r.ref, revision: r.ref.cid, citationIds: [], text: 'x' },
    ...more,
  })
  const changedSources = relations
    .filter((e) => e.changed)
    .map(({ status, ...edge }) => edge)
  const made = messagesOf({
    items: [
      item(home, { kind: 'thread' }),
      item(
        { id, ref },
        { threadId, replyToId: null, citationIds: [null, null], changedSources },
      ),
    ],
  })
  assert.deepEqual(made.find((r) => r.id === id).relations, relations)
})
test('an age is never guessed, and says if the cited record is the newer one', async (t) => {
  const at = async (reason, decision) => {
    const rows = {
      reason: { text: 'The probe reads wet.', createdAt: reason },
      rule: { ...rule, createdAt: decision, cites: ['reason'] },
    }
    const { reader } = await openMessage(t, rows)
    return find(find(reader, 'cited'), 'passage').children[0].textContent
  }
  const iso = (days, hours = 0, minutes = 0) =>
    new Date(2026, 0, 10 + days, 12 + hours, 0, minutes * 60).toISOString()
  const age = async (...ago) => (await at(iso(...ago), iso(0))).split(/\d{4}, /).at(-1)
  assert.equal(await age(0, 0, -1), '1 minute before this decision')
  assert.equal(await age(0, 0, -0.5), 'less than a minute before this decision')
  assert.equal(await age(0, -3), '3 hours before this decision')
  // By the dates that stand there, not by full days.
  assert.equal(await age(-2, 9), '2 days before this decision')
  assert.equal(await age(-1), '1 day before this decision')
  assert.equal(await age(-400), '13 months before this decision')
  assert.equal(await age(-1200), '3 years before this decision')
  assert.equal(await age(2), '2 days after this decision')
  assert.equal(await at('soon', iso(0)), 'No date given.')
  assert.equal(await at(iso(-2), 'soon'), dated(iso(-2)))
})
test('a decision shows the words of an app that it cited, and if they changed since', (t) => {
  const make = (id, revision, more) => ({ ...specimen(id), revision, ...more })
  const newer = [{ id: 'now', cid: 'revision-now' }]
  const old = make('old', day(1), {
    observation: { status: 'superseded', total: 2, newer },
  })
  const words = 'As decided: old-south'
  const choice = {
    ...{
      ...specimen('choice'),
      kind: 'decision',
      messageId: 'choice',
      source: 'droidspace',
    },
    ...{
      title: words,
      createdAt: day(3),
      passages: [{ field: 'decision', anchor: 'x', text: words }],
    },
  }
  mount(t)
  const items = [old, make('now', day(9)), choice]
  const open = (cited, resources = items) =>
    find(renderExplorer({ space, resources, cited, record: 'choice' }), 'cited')
  const [entry] = all(open([{ message: 'choice', resource: 'old' }]), 'passage')
  const lines = entry.children.map((c) => c.textContent)
  assert.deepEqual(lines, [
    'Updated at the source on ' + dated(day(1)) + ', 2 days before this decision',
    'Find now',
    quote,
    'Shared from did:web:tester.example.org’s account.',
    'Superseded. The same writer shared a newer observation of this item.',
    'Open this record',
  ])
  // The text cites a passage that isn't shown now, so its words are not made up.
  const [other] = all(open([{ message: 'choice', resource: 'now' }]), 'passage')
  assert.match(other.textContent, /6 days after this decisionFind nowShared/)
})
test('a title that is cut says so in results and on its page', async (t) => {
  const long = 'The probe reads wet and stays there for an hour. '.repeat(4).trim()
  const cut = long.slice(0, 140) + '…'
  const rows = {
    reason: { text: long, createdAt: day(1) },
    rule: { ...rule, cites: ['reason'] },
  }
  const { root, reader } = await openMessage(t, rows)
  assert(
    root.querySelectorAll('strong').some((el) => el.textContent === cut),
    'result',
  )
  assert(reader.textContent.includes(long))
  const { reader: other } = await openMessage(t, rows, { rkey: 'reason' })
  assert.equal(other.querySelector('h3').textContent, cut)
  assert(!root.textContent.includes(rule.text + '…'))
})
test('a quoted record of an app says its own time, or that it has none', (t) => {
  const at = day(5)
  const from = 'Shared from did:web:tester.example.org’s account'
  const issue = (id, revision, ...links) => ({
    ...{ ...specimen(id), revision },
    relations: links.map((to) => ({
      ...{ kind: 'tests', status: 'linked', id: to, cid: 'revision-' + to },
    })),
  })
  const root = mount(t, issue('a', at, 'b', 'c'), issue('b', at), issue('c', 'Monday'))
  assert.deepEqual(
    all(find(root, 'reader'), 'link').map((link) =>
      link.children.map((c) => c.textContent),
    ),
    [
      ['tests → Find b', `${from}. Updated at the source on ${timed(at)}`],
      ['tests → Find c', from + '. No date given.'],
    ],
  )
})
test('a record of an app that is linked to a message is no message', (t) => {
  // memory() gives such a record the ID of the message that it is linked to.
  const issue = { ...specimen('a'), messageId: 'choice', createdAt: day(1) }
  const text = visible(find(mount(t, issue), 'reader'))
  assert.doesNotMatch(text, /Shared from|wrote it|…/)
  assert(text.indexOf('Whole item attributed to') < text.indexOf('north'))
})
test('a name that nobody could verify leaves the account ID, and a bad time is left out', async (t) => {
  const by = 'did:web:gone.example.org'
  const { reader } = await openMessage(t, { rule: { ...rule, by, createdAt: 'soon' } })
  assert(reader.textContent.includes(`Shared from ${by}’s account. The record`))
  assert.doesNotMatch(reader.textContent, /Handle unavailable|Invalid Date/)
})
test('an opened decision shows the later message that mentions it, before and after its words', async (t) => {
  // It starts like praise. Whoever sees only the start takes the decision for good.
  const text =
    'Good call, and thank you!\n\n' +
    'It kept bench four alive. '.repeat(60) +
    '\nIt ended.'
  assert(text.length > 1300)
  const change = { text, createdAt: day(2), cites: ['rule'] }
  const { reader, notice, list, entries, words } = await openMessage(t, { rule, change })
  assert.equal(
    notice.textContent,
    '1 later message mentions this. Read it before you rely on this.',
  )
  const order = [...reader.descendants()]
  const [heading] = order.filter((el) => el.tag === 'h3')
  const [later] = order.filter((el) => el.tag === 'h4')
  assert(order.indexOf(notice) < order.indexOf(heading))
  assert(order.indexOf(heading) < order.indexOf(list))
  // Focus starts below the line, so the heading has to lead back to it.
  const described = order.find((el) => el.id === heading.attrs.get('aria-describedby'))
  assert.equal(described.textContent, notice.textContent)
  assert.equal(later.textContent, 'Later messages that mention this')
  // The record scrolls in its own box, so the page alone must not do it.
  const seen = []
  t.mock.method(Element.prototype, 'scrollIntoView', function (how) {
    seen.push([this, how.block])
  })
  const link = notice.querySelector('button')
  link.onclick()
  assert.equal(document.activeElement, later)
  assert.deepEqual(seen, [[later, 'start']])
  assert.equal(entries.length, 1)
  const [entry] = entries
  assert.equal(entry.children[0].textContent, 'About this decision')
  assert.equal(words(entry), text)
  const shared = `Shared from @mira.example.org’s account on ${timed(day(2))}`
  assert(entry.textContent.includes(shared + ', in “Greenhouse”. Writer not recorded.'))
  assert(list.textContent.endsWith(judging))
  assert(!reader.textContent.includes(linking))
  const open = entry.querySelector('button')
  assert.equal(open.textContent, 'Open this message')
  assert.match(
    open.attrs.get('aria-label'),
    /^Open this message, shared from @mira.example.org’s account on /,
  )
  open.onclick()
  // The heading has only the start, so it says so, and the whole words follow once.
  assert.equal(document.activeElement.tag, 'h3')
  assert(document.activeElement.textContent.endsWith('…'))
  const [before, ...more] = reader.textContent.split(text)
  assert.equal(more.length, 1)
  assert(!before.includes('Shared from'))
  assert.match(more[0], /^.*Shared from @mira/)
  // Back at the decision, the line stands above the heading, so the last scroll is for it.
  click(reader, '← Back')
  assert.equal(document.activeElement.textContent, rule.text)
  assert.equal(seen.at(-1)[0].className, 'mx-actions')
  assert.equal(reader.scrollTop, 0)
})
test('a later message leaves out a conversation that this read lacks', async (t) => {
  const lost = {
    thread: { space, repo: rule.by, collection: collections[0], rkey: 'lost' },
  }
  const change = { text: 'No.', createdAt: day(2), cites: ['rule'], ...lost }
  const [entry] = (await openMessage(t, { rule, change })).entries
  assert(entry.textContent.includes(`on ${timed(day(2))}. Writer not recorded.`))
})
test('a later message that was itself reversed stands below the one that did it', async (t) => {
  const rows = {
    rule,
    change: { text: 'The clock is not enough.', createdAt: day(2), cites: ['rule'] },
    undo: { ...rule, text: 'Back to the clock.', createdAt: day(3), cites: ['change'] },
  }
  const { notice, entries, words, list } = await openMessage(t, rows)
  assert(
    list.textContent.endsWith(
      judging.replace('this one.', 'this one, directly or through another message.'),
    ),
  )
  assert.equal(
    notice.textContent,
    '2 later messages mention this, directly or through another message. Read them before you rely on this.',
  )
  assert.deepEqual(entries.map(words), [rows.undo.text, rows.change.text])
  const [about] = entries[0].children
  assert.equal(
    about.textContent,
    `About the message shared from @mira.example.org’s account on ${dated(day(2))}`,
  )
  about.querySelector('button').onclick()
  assert.equal(document.activeElement, entries[1])
  assert.equal(entries[1].children[0].textContent, 'About this decision')

  const longer = {
    ...rows,
    why: { text: 'Why?', createdAt: day(4), cites: ['undo'] },
    then: { text: 'Agreed.', createdAt: day(5), cites: ['why'] },
  }
  const chain = await openMessage(t, longer)
  assert.match(chain.notice.textContent, /^4 later messages mention this, directly or/)
  assert.deepEqual(chain.entries.map(chain.words), ['Agreed.', rows.change.text])
  const [, between] = chain.entries[0].children
  assert.equal(
    between.textContent,
    '2 more messages lie between. Open that message to read them.',
  )
  delete longer.why
  longer.then.cites = ['undo']
  const one = (await openMessage(t, longer)).entries[0].children[1]
  assert.equal(
    one.textContent,
    '1 more message lies between. Open that message to read it.',
  )
})
test('a reversal is shown beside another answer that is in the list already', async (t) => {
  const rows = {
    rule,
    change: { text: 'No.', createdAt: day(2), cites: ['rule'] },
    undo: { text: 'Yes, after all.', createdAt: day(3), cites: ['change'] },
    // Later than the reversal, and about both. It must not push the reversal off the page.
    both: { text: 'Noted.', createdAt: day(4), cites: ['rule', 'change'] },
  }
  const { entries, words } = await openMessage(t, rows)
  assert.deepEqual(entries.map(words), ['Noted.', 'Yes, after all.', 'No.'])
  const about = /^About the message shared from @mira.example.org’s account on/
  assert.match(entries[1].children[0].textContent, about)
  assert.match(entries[0].children[1].textContent, about)
  assert.doesNotMatch(entries.map((e) => e.textContent).join(), /between/)
})
test('a list that is cut says so, also if all that it names is on the page', async (t) => {
  const rows = {
    rule,
    change: { text: 'No.', createdAt: day(2), cites: ['rule'] },
    undo: { text: 'UNDO', createdAt: day(3), cites: ['change'] },
    last: { text: 'Last', createdAt: day(8), cites: ['change'] },
  }
  // A list names five, so these and the last one push the reversal out of it.
  for (const n of [4, 5, 6, 7])
    rows['n' + n] = { text: 'Note ' + n, createdAt: day(n), cites: ['rule', 'change'] }
  const { entries, words, reader, view } = await openMessage(t, rows)
  assert(!entries.map(words).includes('UNDO'))
  const missing =
    'More messages about it can be missing here. Open that message to find them.'
  assert(entries[0].textContent.includes(missing))
  assert.equal(reader.textContent.split(missing).length, 2)
  // A list from elsewhere can name a message that isn't here.
  const resources = view.resources.filter((r) => !['n7', 'last'].includes(r.ref.rkey))
  const lacking = renderExplorer({
    ...view,
    resources,
    record: view.resources.find((r) => r.ref.rkey === 'rule').id,
  })
  assert(all(lacking, 'later-message').length)
  assert(lacking.textContent.includes('More messages about it can be missing here.'))
})
test('a message that is opened from a search leads to the line above it', async (t) => {
  const change = { text: 'No.', createdAt: day(2), cites: ['rule'] }
  const { root, reader } = await openMessage(t, { rule, change })
  const query = find(root, 'controls').children[0]
  query.value = 'clock'
  query.oninput()
  find(root, 'result').onclick()
  // Focus goes to the words that were found, not to the heading.
  const part = document.activeElement
  assert(part.className.includes('mx-selected'))
  const described = [...reader.descendants()].find(
    (el) => el.id && el.id === part.attrs.get('aria-describedby'),
  )
  assert.match(described.textContent, /^1 later message mentions this/)
})
test('a message that is about two others is listed once and names both', async (t) => {
  const rows = {
    rule: { ...rule, kind: 'observation' },
    change: { text: 'No.', createdAt: day(2), cites: ['rule'] },
    both: { text: 'Yes.', createdAt: day(3), cites: ['rule', 'change'] },
  }
  const { notice, entries, words } = await openMessage(t, rows)
  assert.match(notice.textContent, /^2 later messages mention this\. Read them/)
  assert.deepEqual(entries.map(words), ['Yes.', 'No.'])
  const [first, second] = entries[0].children
  assert.equal(first.textContent, 'About this message')
  assert.match(
    second.textContent,
    /^About the message shared from @mira.example.org’s account on/,
  )
})
test('six later messages show five and say where the rest is', async (t) => {
  const rows = { rule }
  for (let n = 2; n < 8; n++)
    rows['n' + n] = { text: 'Note ' + n, createdAt: day(n), cites: ['rule'] }
  const { notice, list, entries, reader, words } = await openMessage(t, rows)
  assert.match(notice.textContent, /^6 later messages mention this\. Read them/)
  assert.deepEqual(
    entries.map(words),
    [7, 6, 5, 4, 3].map((n) => 'Note ' + n),
  )
  const older = (what, it) =>
    `${what} under “${linking}”. Open ${it} to see what was said about ${it} later.`
  assert(list.textContent.includes(older('1 older one is', 'it')))
  // Only the one that isn't above. Naming the others again would look like more of them.
  assert(reader.textContent.includes(linking + ' (1)'))
  const [rest] = [...reader.descendants()].filter((el) => el.ontoggle)
  rest.open = true
  rest.ontoggle()
  assert.match(rest.textContent, /\(1\)Note 2 · citesShared from @mira[^(]*$/)
  rows.n8 = { text: 'Note 8', createdAt: day(8), cites: ['rule'] }
  const more = (await openMessage(t, rows)).list
  assert(more.textContent.includes(older('2 older ones are', 'them')))
})
test('messages that cite each other in a loop, and a crowd of them, cost little', async (t) => {
  const loop = {
    rule: { ...rule, cites: ['b'] },
    a: { text: 'A', createdAt: day(2), cites: ['rule', 'b'] },
    b: { text: 'B', createdAt: day(3), cites: ['a'] },
  }
  // The opened message is itself later than one of them. It is never in its own list.
  const { entries, words, notice } = await openMessage(t, loop)
  assert.deepEqual(entries.map(words), ['B', 'A'])
  assert.match(notice.textContent, /^2 later messages/)
  assert.doesNotMatch(entries[0].textContent, /between/)
  const crowd = { rule }
  for (let n = 0; n < 80; n++)
    crowd['n' + n] = {
      text: 'N' + n,
      createdAt: day(2),
      cites: [n ? 'n' + (n - 1) : 'rule'],
    }
  const { notice: many, entries: few } = await openMessage(t, crowd)
  assert.match(many.textContent, /^At least 50 later messages mention this, directly or/)
  assert.equal(few.length, 2)
  assert.match(
    few.map((e) => e.textContent).join(),
    /At least \d+ more messages lie between/,
  )
})
test('an incomplete read says so where later messages would stand', async (t) => {
  const incomplete = { about: 'Everything by 1 writer is missing here.', writers: [] }
  const said =
    'Somebody’s records are missing from this read, so later messages can be missing too.'
  const alone = await openMessage(t, { rule }, { incomplete })
  assert(alone.reader.textContent.includes(said))
  assert.equal(alone.notice, undefined)
  const change = { text: 'No.', createdAt: day(2), cites: ['rule'] }
  const { list, reader } = await openMessage(t, { rule, change }, { incomplete })
  assert(list.textContent.endsWith(judging + said))
  assert.equal(reader.textContent.split(said).length, 2)
  const app = renderExplorer({ space, resources: [specimen('a')], incomplete })
  assert(!app.textContent.includes(said))
})
test('the words of others stay text, and an exact citation still marks them', async (t) => {
  const text = '<a href="https://example.org/">Click</a>\n[here](https://example.org/)'
  const later = { text, createdAt: day(2), cites: ['rule'] }
  const { view, reader, entries, words } = await openMessage(t, { rule, later })
  assert.equal(words(entries[0]), text)
  const tags = new Set([...reader.descendants()].map((el) => el.tag))
  for (const tag of ['a', 'img', 'script', 'iframe']) assert(!tags.has(tag), tag)

  const root = renderExplorer({ ...view })
  const { citation } = view.resources.find((r) => r.ref.rkey === 'rule').passages[0]
  find(root, 'paste').children[0].value = citation
  click(root, 'Find passage')
  const part = document.activeElement
  assert.match(part.textContent, /^Exact citation/)
  const order = [...find(root, 'reader').descendants()]
  assert(order.indexOf(find(root, 'notice')) < order.indexOf(part))
  assert(order.indexOf(part) < order.indexOf(find(root, 'later')))
})
test('project memory can open on one kind, and counts an app without a report', (t) => {
  globalThis.document = { createElement: (tag) => new Element(tag) }
  t.after(() => {
    delete globalThis.document
  })
  const apps = [
    {
      ...{ publisher: 'did:web:tester.example.org', collection: 'org.example.seeds.item' },
      ...{ name: 'Seeds', version: 1, status: 'installed', report: null },
    },
  ]
  const other = { ...specimen('b'), kind: 'Note' }
  const root = renderExplorer({
    ...{ space, resources: [specimen('a'), other], apps },
    kind: 'Note',
  })
  assert.match(find(root, 'summary').textContent, /1 result/)
  assert.match(find(root, 'apps').textContent, /Shared 2 records.*no report of a run/)
  assert.doesNotMatch(root.textContent, /No run reported/)
})

// What the owner reads about the limit of a choice, from the visible text alone.
const held = { ...conversation, label: 'Description and comments', id: 'talk' }
const limited = { ...release, choices: [held, { ...everything, id: 'all' }, promised] }
const limit = { fields: conversation.fields }
test('the approval says what Droidspace holds back, and what it cannot do', async (t) => {
  const install = (more) => reviewed({ release: limited, limit, ...more })
  const review = async (answer) => {
    const { panel, press } = await sources(t, {
      list: listed({ releases: [limited] }),
      install: answer,
    })
    await press('Review app')
    return visible(panel)
  }
  const text = await review(install())
  assert.match(text, /Droidspace holds back everything else/)
  assert.match(text, /readers see the title and these 3 parts:\s+source\s+body\s+comment\s/)
  assert.match(text, /title always shows, even one shared under an earlier choice/)
  assert.match(
    text,
    /can’t stop an app that deliberately puts other text in an allowed part/,
  )
  assert.match(text, /stays in its writer’s own repository/)
  assert.doesNotMatch(text, /Only the app keeps|can’t hold this limit/)
  const { value } = install()
  const open = await review(
    install({ limit: null, value: { ...value, choice: 'promised' } }),
  )
  assert.match(open, /What it may share · Promise Droidspace can’t hold this limit/)
  assert.match(open, /Only the app keeps to this choice/)
  assert.doesNotMatch(open, /holds back everything else/)
})
test('the limit stands next to the choice before and after the install', async (t) => {
  const { panel } = await sources(t, { list: listed({ releases: [limited] }) })
  assert.match(visible(panel), /Droidspace holds back everything else/)
  const setting = panel.querySelector('select')
  setting.value = '2'
  setting.onchange()
  assert.match(visible(panel), /No reviews\. Droidspace can’t hold this limit/)
  assert.doesNotMatch(visible(panel), /holds back everything else/)
  const card = async (more) => {
    const installations = [{ ...selected, ...more }]
    const shown = await sources(t, { list: listed({ releases: [limited], installations }) })
    if (more.limit?.fields.length)
      assert.match(shown.panel.textContent, /Which partssourcebodycomment/)
    return visible(shown.panel)
  }
  assert.match(
    await card({ limit }),
    /readers see the title and 3 parts\. Droidspace holds back everything else/,
  )
  assert.match(
    await card({ limit: null, choice: 'promised' }),
    /Shares: Promise .*Droidspace can’t hold this limit/,
  )
  assert.match(await card({ limit: { fields: [] } }), /offer is gone.*holds back all of it/)
})
test('a wider choice says in how many records text becomes readable', async (t) => {
  const effect = async (existing, more) => {
    const { panel, press } = await sources(t, {
      list: listed({ releases: [limited], installations: [{ ...selected, limit }] }),
      install: reviewed({
        ...{ release: limited, limit: null, previousLens: 'before' },
        existing: { total: 12, truncated: false, sample: [], ...existing },
        ...more,
      }),
    })
    await press('Change what it shares…')
    await press('Review change')
    return visible(panel)
  }
  const opens = { total: 3, truncated: false }
  const wider = await effect({ alreadyReadable: false, opens })
  assert.match(wider, /12 matching records are already in this Space/)
  assert.match(wider, /In 3 of them, text .*readable as soon as you confirm/)
  assert.doesNotMatch(wider, /become searchable as soon/)
  assert.match(
    await effect({ alreadyReadable: false, opens: { total: 1, truncated: true } }),
    /In more than 1 of them/,
  )
  const same = await effect({ alreadyReadable: true, opens: { total: 0 } }, { limit })
  assert.match(
    same,
    /searchable now and will stay so, in the parts that this choice allows/,
  )
  const first = { total: 12, truncated: false }
  assert.match(
    await effect({ alreadyReadable: false, opens: first }, { previousLens: null }),
    /12 matching records already in this Space become searchable/,
  )
})
test('held-back words are in no part of project memory, and a citation says why', async (t) => {
  globalThis.document = { createElement: (tag) => new Element(tag) }
  t.after(() => {
    delete globalThis.document
  })
  const lab = limitedSpace(team, 'did:web:owner.example', ['did:web:bob.example'])
  const lens = await lab.lens('did:web:bob.example', mapping())
  const offer = await lab.offer(lens, [conversation, everything])
  await lab.record('did:web:bob.example', issue())
  await lab.record('did:web:bob.example', issue({ id: 'ISSUE-8', title: secret }))
  const asked = []
  const show = async () =>
    renderExplorer({
      ...(await memory(lab.project, team, [])),
      ask: async (citation) => {
        asked.push(citation)
        const { hit } = await quoteMemory(lab.project, team, [], citation)
        return hit?.heldBack && { id: hit.resource.id, heldBack: hit.heldBack }
      },
    })
  const words = /quagmire|falsified|invoice/i
  const type = (root, text) => {
    const query = find(root, 'controls').querySelector('input')
    query.value = text
    query.oninput()
    return find(root, 'summary').textContent
  }
  await lab.install(offer, 'everything')
  const open = await show()
  assert.match(open.textContent, words, 'the words are there to hold back')
  assert.match(type(open, 'quagmire forecast'), /^2 results/)
  const { resources } = await memory(lab.project, team, [])
  const { citation } = resources
    .flatMap((r) => r.passages)
    .find((p) => p.field === 'review')

  await lab.install(offer, 'conversation')
  const root = await show()
  const everywhere = () => {
    for (const row of all(root, 'result')) {
      row.onclick()
      assert.doesNotMatch(root.textContent, words)
    }
  }
  everywhere()
  assert.match(root.textContent, /The owner’s choice “conversation” holds back.*review/)
  assert.doesNotMatch(find(root, 'controls').textContent, /review/, 'no such filter')
  for (const text of ['quagmire', 'quagmire forecast', 'review'])
    assert.equal(type(root, text), '0 results', text)
  assert.equal(type(root, 'breaker trips invoice'), '2 partial matches')
  assert.match(root.textContent, /Found breaker, trips · Missing invoice/)
  type(root, '')
  const paste = find(root, 'paste').querySelector('textarea')
  paste.value = citation
  await click(root, 'Find passage')
  assert.deepEqual(asked, [citation])
  const said = find(root, 'lookup').textContent
  assert.match(said, /owner’s choice “conversation” holds back this passage \(review\)/)
  assert.doesNotMatch(said, /unavailable|broken/i)
  assert.doesNotMatch(root.textContent, words)
  click(root, 'Open its record')
  assert.match(find(root, 'reader').textContent, /holds back/)
  paste.value = citation.slice(0, -4) + '0000'
  await click(root, 'Find passage')
  assert.match(find(root, 'lookup').textContent, /exact citation is unavailable/)

  // Its writer may only be out of reach for now, in the first read or in this one.
  const lacking = (n) => ({ about: 'A limit hides ' + n + ' writer.', writers: [] })
  const view = await memory(lab.project, team, [])
  for (const [more, answer, about] of [
    [{ incomplete: lacking(1) }, null, /unavailable.*A limit hides 1 writer/],
    [{}, { incomplete: lacking(2) }, /unavailable.*A limit hides 2 writer/],
  ]) {
    const root = renderExplorer({ ...view, ...more, ask: async () => answer })
    find(root, 'paste').querySelector('textarea').value = paste.value
    await click(root, 'Find passage')
    assert.match(find(root, 'lookup').textContent, about)
  }
})

// A run names what it could not refresh, by records that readers already have.
const failed = (failed, failing) => ({
  ...{ at: '2026-03-02T00:00:00.000Z', processed: 3, failed, remaining: 0 },
  ...(failing && { failing }),
})
const pump = { id: 'a', title: '<b>Pump</b> trips' }
const others = [
  [failed(1, [pump]), null],
  [failed(3, [pump]), /and 2 more that the app didn’t name or that can’t be read here/],
  [failed(1), /The app didn’t say which, or its record can’t be read here/],
  [failed(2), /The app didn’t say which, or their records can’t be read here/],
]
test('the owner sees which shared item failed, and opens its record', async (t) => {
  const card = (report, more) =>
    sources(t, {
      list: listed({ installations: [{ ...selected, report, ...more }] }),
    })
  for (const [report, rest] of others) {
    const { panel, press, opened } = await card(report)
    const text = visible(panel)
    assert.match(text, /Last run .* · 3 checked and up to date · \d failed · 0 waiting/)
    assert.doesNotMatch(text, /processed|queued|undefined/)
    assert.equal(/Not refreshed\s*<b>Pump<\/b> trips/.test(text), !!report.failing)
    if (rest) assert.match(text, rest)
    else assert.doesNotMatch(text, /more that|didn’t say/)
    if (!report.failing) continue
    await press('Open its record')
    assert.deepEqual(opened, ['a'])
  }
  const well = visible((await card(failed(0))).panel)
  assert.match(well, /0 failed/)
  assert.doesNotMatch(well, /Not refreshed|didn’t say/)
  const ended = visible((await card({ ...failed(1, [pump]), ended: true })).panel)
  assert.match(ended, /Last run of the ended installation/)
})
test('project memory names what a run failed to refresh, and opens on one record', (t) => {
  globalThis.document = { createElement: (tag) => new Element(tag) }
  t.after(() => {
    delete globalThis.document
  })
  const app = {
    ...{ publisher: 'did:web:tester.example.org', collection: 'org.example.seeds.item' },
    ...{ name: 'Seeds', version: 1, status: 'installed' },
  }
  const resources = [specimen('b'), specimen('a')]
  const show = (report, more) =>
    renderExplorer({ space, resources, apps: [{ ...app, report }], ...more })
  for (const [report, rest] of others) {
    const root = show(report)
    const text = find(root, 'apps').textContent
    assert.equal(/Not refreshed\s*<b>Pump<\/b> trips/.test(text), !!report.failing)
    if (rest) assert.match(text, rest)
    if (!report.failing) continue
    assert.doesNotMatch(find(root, 'reader').textContent, /couldn’t refresh this item/)
    click(root, 'Open its record')
    assert.match(find(root, 'reader').textContent, /Find a/)
    assert.match(
      find(root, 'reader').textContent,
      /The last run couldn’t refresh this item/,
    )
  }
  // The snapshot may no longer hold it. Then there is nothing to open.
  const gone = show(failed(1, [{ id: 'elsewhere', title: 'Valve' }]))
  assert.match(find(gone, 'apps').textContent, /Not refreshedValve/)
  assert.doesNotMatch(gone.textContent, /Open its record/)

  assert.match(find(show(null, { record: 'a' }), 'reader').textContent, /Find a/)
  const missing = find(show(null, { record: 'elsewhere' }), 'reader').textContent
  assert.match(missing, /That record can’t be read here now/)
})

// The same mapping before and after a change, as the list of offers tells it.
const same = { ...limited, digest: 'same' }
const reviewing = async (t, answer, installed, action = 'Review app') => {
  const shown = await sources(t, {
    list: listed({ releases: [same], installations: installed ? [installed] : [] }),
    install: reviewed({ release: same, limit, ...answer }),
    stopApp: { key: 'stop', value: reviewed().value, audience: everyone },
    confirm: {},
  })
  await shown.press(action)
  if (action === 'Change what it shares…') await shown.press('Review change')
  return shown
}
test('before an install the owner learns what a later disconnect does and does not do', async (t) => {
  const { panel } = await reviewing(t)
  const text = visible(panel)
  const [before, after] = text.split('If you disconnect it later')
  assert(after, 'a heading of its own')
  assert.doesNotMatch(before, /Install app/, 'said before the button')
  const [said] = after.split('Install app')
  assert.match(said, /already shared stay readable and searchable/)
  assert.match(said, /Droidspace still holds back what this choice doesn’t allow/)
  assert.match(said, /app stops at its next run/)
  assert.match(said, /Bob can still publish .* until you change their access under Members/)
  const open = visible((await reviewing(t, { limit: null })).panel)
  assert.doesNotMatch(open, /still holds back/)
  assert.match(open, /already shared stay readable and searchable/)
  // The disconnect itself says the same.
  const card = { ...selected, limit }
  const ending = visible((await reviewing(t, {}, card, 'Disconnect app…')).panel)
  for (const each of [
    /already shared stay readable and searchable/,
    /still holds back what this choice doesn’t allow/,
    /app stops at its next run/,
    /Bob can still publish .* until you change their access under Members/,
  ])
    assert.match(ending, each)
})
test('the approval says who can take a shared record back, and who cannot', async (t) => {
  for (const more of [{}, { limit: null }]) {
    const { panel } = await reviewing(t, more)
    const [before] = visible(panel).split('Install app')
    assert.match(before, /writer can withdraw what they shared/)
    assert.match(before, /copies that people already made may remain/)
    assert.match(before, /You can’t withdraw another writer’s record/)
    assert.match(before, /choose less/)
    // A disconnect leaves records readable, so it is not what turns them off.
    assert.match(before, /turn .* off with catalog disable/)
    assert.match(before, /already shared stay readable and searchable/)
    const buttons = [...panel.descendants()].filter((each) => each.tag === 'button')
    assert(!buttons.some((each) => /withdraw/i.test(each.textContent)))
  }
  const changed = await reviewing(t, {}, { ...selected, limit }, 'Change what it shares…')
  assert.match(visible(changed.panel), /writer can withdraw what they shared/)
})
test('a choice limits what readers see, not what the app takes', async (t) => {
  const text = visible((await reviewing(t)).panel)
  assert.match(text, /limits what readers see/)
  assert.match(text, /refuses to write a record that goes beyond it/)
  assert.match(text, /reads from its source .* is the app’s own promise.*can’t check/)
  const open = visible((await reviewing(t, { limit: null })).panel)
  assert.match(open, /reads from its source .* is the app’s own promise.*can’t check/)
  assert.doesNotMatch(open, /refuses to write/)
  for (const each of [text, open]) assert.doesNotMatch(each, /What you allow/)
})
test('a change of the choice is confirmed, not installed', async (t) => {
  const card = { ...selected, limit }
  const { panel, press } = await reviewing(t, {}, card, 'Change what it shares…')
  assert.doesNotMatch(visible(panel), /install/i)
  await press('Confirm change')
  assert.match(visible(panel), /Change confirmed\. .*nothing new until Bob starts it again/)
  assert.doesNotMatch(visible(panel), /App installed/)
  // After a change of readers the owner confirms the same choice again.
  const stale = { ...card, status: 'audience changed' }
  const again = await reviewing(t, {}, stale, 'Review again…')
  await again.press('Review change')
  assert.doesNotMatch(visible(again.panel), /Install app/)
  const first = await reviewing(t)
  await first.press('Install app')
  assert.match(visible(first.panel), /App installed/)
})
test('going back keeps what the owner had chosen', async (t) => {
  const { panel, press, calls } = await sources(t, {
    list: listed({ releases: [limited] }),
    install: reviewed({ release: limited, limit }),
    confirm: {},
  })
  const menu = () => panel.querySelector('select')
  const pick = (value) => {
    menu().value = value
    menu().onchange()
  }
  pick('2')
  await press('Review app')
  assert.equal(calls.at(-1).choice, 'promised')
  await press('Back to sources')
  assert.equal(menu().value, '2')
  assert.match(visible(panel), /No reviews\. Droidspace can’t hold this limit/)
  await press('Refresh apps')
  assert.equal(menu().value, '2')
  await press('Review app')
  assert.equal(calls.at(-1).choice, 'promised')
  // A decision ends it. The next one starts from the beginning.
  await press('Install app')
  assert.equal(menu().value, '0')

  const changing = await sources(t, {
    list: listed({ releases: [limited], installations: [{ ...selected, limit }] }),
    install: reviewed({ release: limited, limit }),
  })
  await changing.press('Change what it shares…')
  const select = () => changing.panel.querySelector('select')
  select().value = '1'
  select().onchange()
  await changing.press('Review change')
  await changing.press('Back to sources')
  await changing.press('Change what it shares…')
  assert.equal(select().value, '1')
})
test('going back keeps the menus of a source on this console', async (t) => {
  const { panel, press } = await sources(t, {
    list: {
      ...listed({ releases: [] }),
      sources: [{ kind: 'github', items: ['a/one', 'a/two'] }],
    },
  })
  const menus = () => [...panel.descendants()].filter((each) => each.tag === 'select')
  await press('Connect')
  const [item, mode] = menus()
  item.value = 'a/two'
  item.onchange()
  mode.value = 'all'
  mode.onchange()
  await press('Back to sources')
  await press('Connect')
  assert.deepEqual(
    menus().map((each) => each.value),
    ['a/two', 'all'],
  )
})
test('known parts have words beside their raw names, for the app they belong to', async (t) => {
  const review = async (collection, fields) => {
    const own = { ...limited, collection }
    const value = { ...reviewed().value, collection }
    const answer = { release: own, value, limit: { fields } }
    return visible((await reviewing(t, answer)).panel)
  }
  const github = ['source', 'scope', 'revisionBasis', 'hidden', 'comment', 'novel']
  const text = await review('at.droidspace.github.conversation', github)
  assert.match(text, /which choice the app used \(scope\)/)
  assert.match(text, /where its time comes from.* could not refresh it \(revisionBasis\)/)
  assert.match(text, /hidden on GitHub.*not its words \(hidden\)/)
  assert.match(text, /\scomment\s/)
  assert.match(text, /\snovel\s/, 'an unknown name shows as it is')
  assert.match(text, /what each part should hold.*app decides what it puts there/)
  assert.match(
    await review('at.droidspace.github.conversation', ['authorName']),
    /login of who wrote.* \(authorName\)/,
  )
  const credits = ['authorLabel', 'authorName']
  const by = await review('at.droidspace.linear.issue', credits)
  assert.match(by, /label that an app gave.*nobody checks it \(authorLabel\)/)
  assert.match(by, /display name of who wrote.* \(authorName\)/)
  const linear = await review('at.droidspace.linear.issue', ['scope', 'observed', 'hidden'])
  assert.match(linear, /which choice the app used \(scope\)/)
  assert.match(linear, /\(observed\)/)
  assert.match(linear, /\shidden\s/)
  assert.doesNotMatch(linear, /\(hidden\)/)
  // Another app can mean something else by the same name.
  const other = await review(release.collection, ['scope', 'hidden', 'constructor'])
  assert.match(other, /\sscope\s+hidden\s+constructor\s/)
  assert.doesNotMatch(other, /\(scope\)|\(hidden\)|should hold/)
})

// A choice may name a part that readers see in place of every title.
const linear = 'at.droidspace.linear.issue'
const key = { fields: ['identifier'], title: 'identifier' }
const listing = { ...limited, collection: linear }
const nameless = (more) => ({
  previousLens: 'before',
  limit: key,
  release: listing,
  value: { ...reviewed().value, collection: linear },
  ...more,
})
const found = (title, more) => ({
  existing: {
    ...{ total: 1, truncated: false, alreadyReadable: true },
    sample: [{ title, kind: 'issue', writer: 'did:web:bob.example' }],
    ...more,
  },
})
const card = { ...selected, collection: linear }
// The review of a change from an installed choice, or of a first install.
const narrowing = async (t, before, more) => {
  const installations = before ? [before] : []
  const { panel, press } = await sources(t, {
    list: listed({ releases: [listing], installations }),
    install: reviewed(nameless(more)),
  })
  if (before?.publisher === release.publisher) await press('Change what it shares…')
  await press(before ? 'Review change' : 'Review app')
  return visible(panel)
}
test('a choice that hides titles says what readers see instead', async (t) => {
  const review = (more) => narrowing(t, null, more)
  const text = await review(found('MAP-42'))
  assert.match(text, /readers see only this part:\s+the issue key, such as ABC-1 \(identif/)
  assert.match(
    text,
    /Titles don’t show, .*In place of every title, readers see the issue key/,
  )
  assert.match(text, /readers see only\s+MAP-42\s+in place of the title/)
  assert.doesNotMatch(text, /see the title|title always shows/)
  assert.doesNotMatch(text, /(see|see only)\s+identifier/, 'a name is not the text')
  assert.match(text, /A record without it gets a neutral title/)
  // Without a record there is nothing to give as an example.
  assert.doesNotMatch(await review(), /in place of the title/)
  // Nor is the neutral title of core, which says that there is no such part.
  const byComment = { ...held, title: 'comment' }
  const did = 'did:web:project.example.org'
  const s = limitedSpace('at:space/' + did + '/at.droidspace.project/lab', did, [])
  await s.install(await s.offer(await s.lens(did, mapping()), [byComment]), 'talk')
  await s.record(did, issue({ comments: [] }))
  const [{ title: neutral }] = (await memory(s.project, s.space)).resources
  assert.match(neutral, /holds this title back/)
  assert.doesNotMatch(await review(found(neutral)), /in place of the title/)
  // The page has no words for the parts of another app.
  const own = { release: limited, value: reviewed().value }
  const other = await review({
    ...own,
    limit: { fields: ['source', 'body'], title: 'source' },
  })
  assert.match(other, /readers see only these 2 parts:/)
  assert.match(other, /readers see the text of its part “source”/)

  const { panel } = await sources(t, {
    list: listed({
      releases: [{ ...limited, choices: [reference, held] }],
      installations: [{ ...card, limit: key }],
    }),
  })
  const shown = visible(panel)
  assert.match(shown, /readers see only 1 part\. In place of every title, .*issue key/)
  assert.doesNotMatch(shown, /see the title/)
  // The menu says so before the review.
  assert.match(shown, /Titles don’t show\. Droidspace holds back everything else/)
  const setting = panel.querySelector('select')
  setting.value = '1'
  setting.onchange()
  assert.doesNotMatch(visible(panel), /Titles don’t show/)
})
test('the owner learns that earlier titles disappear, and that copies may remain', async (t) => {
  const review = (before, more) => narrowing(t, before, more)
  const gone =
    /Titles shared earlier disappear from Droidspace as soon as you (confirm|install)/
  const some = found('MAP-42')
  const wide = { ...card, limit }
  for (const before of [wide, { ...card, limit: null }]) {
    const text = await review(before, some)
    assert.match(text, gone)
    assert.match(text, /Copies that people made.* may remain/)
  }
  // Also from another person's app, or from a lens alone.
  const theirs = { ...wide, publisher: 'did:web:carol.example' }
  assert.match(await review(theirs, some), gone)
  assert.match(await review(null, some), gone)
  // Records that can't be read now may have titles too.
  const away = found('', { total: 0, sample: [], unchecked: ['did:web:bob.example'] })
  assert.match(await review(wide, away), gone)
  // Nothing disappears if titles were hidden, or if there was nothing to see.
  assert.doesNotMatch(await review({ ...card, limit: key }, some), gone)
  assert.doesNotMatch(await review({ ...card, limit: { fields: [] } }, some), gone)
  assert.doesNotMatch(await review(wide), gone)
  assert.doesNotMatch(await review(wide, { ...some, limit }), gone)
  const first = { ...some, previousLens: null }
  assert.doesNotMatch(await review(null, first), gone)
})
test('the owner learns that a change shows titles that are hidden now', async (t) => {
  const opens = { total: 3, truncated: false }
  const more = found('MAP-42', { total: 12, alreadyReadable: false, opens })
  const review = (before, answer) => narrowing(t, before, { ...more, ...answer })
  const hidden = { ...card, limit: key }
  for (const next of [limit, null]) {
    const text = await review(hidden, { limit: next })
    assert.match(text, /In 3 of them, text .*becomes readable as soon as you confirm/)
    assert.match(text, /That can include titles that are hidden now/)
  }
  assert.doesNotMatch(await review({ ...card, limit }, { limit: null }), /hidden now/)
  assert.doesNotMatch(await review(hidden), /hidden now/)
})

// What an old citation opens after a change, as the page says it and as core does it.
const words = async (s, citation) => {
  const { hit } = await quoteMemory(s.project, s.space, [], citation)
  return hit && (hit.heldBack ? 'held back' : hit.passage.text)
}
test('a change says what old citations open, and core agrees', async (t) => {
  const bob = release.publisher
  const wide = { ...everything, id: 'wide' }
  const mixed = { id: 'mixed', label: 'Mixed', description: '.', fields: ['review'] }
  const choices = [conversation, everything, wide, reference, mixed, promised]
  const limitOf = ({ fields, title }) => fields && { fields, ...(title && { title }) }
  const leaves = /citations of a part that this choice leaves out no longer show its words/
  const adds = /citations of a part that this choice adds will show its words again/
  const cases = [
    [everything, conversation, true, false],
    [conversation, everything, false, true],
    [everything, wide, false, false],
    [conversation, mixed, true, true],
    [everything, reference, true, false],
    [reference, everything, false, true],
    [promised, conversation, true, false],
    [conversation, promised, false, true],
    [promised, everything, false, false],
  ]
  for (const [from, to, less, more] of cases) {
    const s = limitedSpace(team, 'did:web:owner.example', [bob])
    const offer = await s.offer(await s.lens(bob, mapping()), choices)
    await s.record(bob, issue())
    // Someone cited every part while the project allowed all of them.
    await s.install(offer, 'everything')
    const [{ passages }] = (await memory(s.project, team, [])).resources
    const open = async () =>
      new Set(
        (
          await Promise.all(
            passages.map(async (p) => (await words(s, p.citation)) === p.text && p.field),
          )
        ).filter(Boolean),
      )
    await s.install(offer, from.id)
    const before = await open()
    await s.install(offer, to.id)
    const after = await open()
    const name = from.id + ' to ' + to.id
    assert.equal(
      [...before].some((f) => !after.has(f)),
      less,
      name,
    )
    assert.equal(
      [...after].some((f) => !before.has(f)),
      more,
      name,
    )

    const text = visible(
      (
        await reviewing(
          t,
          { limit: limitOf(to) ?? null, previousLens: 'before', release: same },
          { ...selected, limit: limitOf(from) ?? null },
          'Change what it shares…',
        )
      ).panel,
    )
    assert.equal(leaves.test(text), less, name)
    assert.equal(adds.test(text), more, name)
    assert.equal(/Old citations show the same as now/.test(text), !less && !more, name)
    assert.doesNotMatch(text, /still resolve|mapping change/, name)
  }
})
test('a change of the mapping says where its old citations open', async (t) => {
  const bob = release.publisher
  const s = limitedSpace(team, 'did:web:owner.example', [bob])
  const old = await s.offer(await s.lens(bob, mapping()), [everything])
  await s.record(bob, issue())
  await s.install(old, 'everything')
  const [{ passages }] = (await memory(s.project, team, [])).resources
  const next = await s.lens(bob, mapping({ version: 2 }))
  await s.install(await s.offer(next, [conversation]), 'conversation')
  for (const { field, citation, text } of passages)
    assert.equal(await words(s, citation), field === 'review' ? 'held back' : text, field)

  const change = { limit, previousLens: 'before' }
  const from = { ...selected, limit: { fields: everything.fields } }
  const said = async (digest) => {
    const answer = { ...change, release: { ...same, digest } }
    return visible((await reviewing(t, answer, from, 'Change what it shares…')).panel)
  }
  assert.match(
    await said('another'),
    /mapping changes too, so only quote in the CLI opens them, and only if you chose their/,
  )
  assert.doesNotMatch(await said(same.digest), /mapping changes/)
})
test('the page says that readers see update times and author IDs', async (t) => {
  const s = limitedSpace(team, 'did:web:owner.example', [release.publisher])
  const offer = await s.offer(await s.lens(release.publisher, mapping()), [
    reference,
    conversation,
  ])
  await s.record(release.publisher, issue())
  for (const choice of [reference, conversation]) {
    await s.install(offer, choice.id)
    const [{ revision, passages }] = (await memory(s.project, team, [])).resources
    assert.equal(revision, '2026-01-01T00:00:00Z')
    const authors = passages.some((p) => p.authorId)
    assert.equal(authors, choice === conversation)
    const { fields, title } = choice
    const { panel } = await reviewing(t, { limit: { fields, ...(title && { title }) } })
    const text = visible(panel)
    assert.match(text, /Beside each record, readers also see the update time/)
    assert.equal(/update time and author IDs that the app gives/.test(text), authors)
  }
  // An actor is said of the whole item, whatever the choice allows.
  const actor = { document: mapping({ actor: 'author' }), limit: { fields: ['source'] } }
  assert.match(visible((await reviewing(t, actor)).panel), /update time and author IDs/)
  const timed = mapping()
  timed.lenses[0].passages.find((p) => p.field === 'comment').updatedAt = 'at'
  for (const fields of [['source'], ['source', 'comment']]) {
    const text = visible((await reviewing(t, { document: timed, limit: { fields } })).panel)
    const said = /update time, author IDs and the times of its parts that the app gives/
    assert.equal(said.test(text), fields.length === 2)
  }
  const bare = { document: mapping({ revision: undefined }), limit: { fields: ['source'] } }
  assert.doesNotMatch(visible((await reviewing(t, bare)).panel), /Beside each record/)
  const { panel } = await sources(t, {
    list: listed({ releases: [limited], installations: [{ ...selected, limit }] }),
  })
  assert.match(
    panel.textContent,
    /Beside each record.*author IDs and the times of its parts, if the app gives them/,
  )
})
test('a record says when it was updated at its source', (t) => {
  globalThis.document = { createElement: (tag) => new Element(tag) }
  t.after(() => {
    delete globalThis.document
  })
  const read = (revision) => {
    const root = renderExplorer({
      ...{ space, resources: [{ ...specimen('a'), revision }], record: 'a' },
    })
    return visible(find(root, 'reader'))
  }
  const at = '2026-01-01T12:00:00Z'
  assert(read(at).includes('Updated at the source · ' + new Date(at).toLocaleString()))
  assert.doesNotMatch(read('Observed Monday'), /Updated at/)
  assert.doesNotMatch(read(undefined), /Updated at/)
})

// The list keeps itself current, and never at the cost of what someone does.
test('the list becomes current without a press, and only while someone looks', async (t) => {
  const answers = { list: listed({ installations: [{ ...selected, records: 0 }] }) }
  const { panel, press, calls, hide, refresh } = await sources(t, answers)
  assert.match(visible(panel), /shared nothing yet/)
  const [, body] = [...panel.children].slice(-2)
  const drawn = body.children
  await refresh()
  assert.equal(body.children, drawn, 'nothing changed, so nothing is drawn')
  answers.list = listed({ installations: [{ ...selected, report: failed(0) }] })
  await refresh()
  assert.match(visible(panel), /3 checked and up to date/)
  assert.doesNotMatch(visible(panel), /shared nothing yet/)

  // Hidden: off the screen and no request. Then the list is back.
  document.hidden = true
  hide()
  hide()
  assert(body.hidden)
  const asked = calls.length
  await refresh()
  assert.equal(calls.length, asked)
  document.hidden = false
  await refresh()
  assert.match(visible(panel), /3 checked and up to date/)
  // Closed by hand, it stays closed.
  await press('Close sources')
  const closed = calls.length
  await refresh()
  hide()
  await refresh()
  assert.equal(calls.length, closed)
})
test('a refresh gives way to what the owner does', async (t) => {
  const answers = {
    list: listed({ releases: [limited], installations: [{ ...selected, limit }] }),
    install: reviewed({ release: limited, limit }),
  }
  const { panel, press, calls, refresh } = await sources(t, answers)
  const menu = () => panel.querySelector('select')
  // A form and a review are never replaced, and nothing is asked meanwhile.
  await press('Change what it shares…')
  menu().value = '1'
  menu().onchange()
  const asked = calls.length
  answers.list = listed({ releases: [limited] })
  await refresh()
  assert.equal(calls.length, asked)
  assert.equal(menu().value, '1')
  await press('Review change')
  await refresh()
  assert.match(visible(panel), /Confirm change/)
  await press('Back to sources')
  // An answer that comes after the owner went on is dropped.
  menu().value = '1'
  menu().onchange()
  answers.list = listed({ releases: [limited, { ...limited, key: 'x', name: 'Late' }] })
  const late = refresh()
  await press('Review app')
  await late
  assert.match(visible(panel), /Install app/)
  await press('Back to sources')
  // Redrawn with news, the list keeps the choice, the opened details and the focus.
  const parts = () => panel.querySelector('details')
  const offers = { releases: [limited, { ...limited, publisher: 'did:web:carol.example' }] }
  const installed = (more) =>
    listed({ ...offers, installations: [{ ...selected, limit, ...more }] })
  answers.list = installed()
  await refresh()
  parts().open = true
  parts().ontoggle()
  menu().value = '1'
  menu().onchange()
  menu().focus()
  answers.list = installed({ report: failed(0) })
  await refresh()
  assert.match(visible(panel), /3 checked/)
  assert.equal(parts().open, true)
  assert.equal(menu().value, '1')
  assert.equal(document.activeElement, menu(), 'not the one that is gone')

  // A failure says nothing and changes nothing. After a failed action by the owner
  // the list is still there and still refreshed.
  const { list, install } = answers
  answers.list = answers.install = undefined
  await refresh()
  assert.match(visible(panel), /3 checked/)
  await assert.rejects(press('Disconnect app…'))
  Object.assign(answers, { list: installed({ report: failed(2) }), install })
  assert.notDeepEqual(answers.list, list)
  await refresh()
  assert.match(visible(panel), /2 failed/)
})

test('the card says why a change of access stops the app, and what to do', async (t) => {
  const report = { ...failed(0), at: '2026-05-01T12:00:00.000Z' }
  const installations = [{ ...selected, report, status: 'audience changed' }]
  const mine = visible((await sources(t, { list: listed({ installations }) })).panel)
  assert.match(mine, /Access to this Space changed after you approved this app/)
  assert.match(mine, /nothing new until you review it again/)
  assert.match(mine, /If it shared by itself, Bob then has to start that again/)
  // An owner can run the app themself.
  const own = { ...installations[0], publisher: 'did:web:owner.example' }
  const run = (await sources(t, { list: listed({ installations: [own] }) })).panel
  assert.match(visible(run), /You run it\./)
  assert.match(visible(run), /If it shared by itself, you then have to start that again/)
  const theirs = { ...listed({ installations }), canManage: false }
  const seen = visible((await sources(t, { list: theirs })).panel)
  assert.match(seen, /after the owner approved.*until the owner reviews it again/)
  const { panel } = await sources(t, { list: listed({ installations: [selected] }) })
  assert.doesNotMatch(visible(panel), /Access to this Space changed/)
})

// Whose word it is that an app shares by itself, and what a silent app means.
test('the card says what the app says about sharing by itself', async (t) => {
  const at = '2026-05-01T12:00:00.000Z'
  const until = '2026-05-03T12:00:00.000Z'
  const say = async (standing, more) => {
    const report = {
      ...failed(0),
      at,
      ...(standing && { standing: { until, ...standing } }),
    }
    const installations = [{ ...selected, report, ...more }]
    return visible((await sources(t, { list: listed({ installations }) })).panel)
  }
  const date = new Date(at).toLocaleDateString(undefined, { dateStyle: 'long' })
  const now = await say({ state: 'current', source: 'Ferry <b>stops</b>' })
  assert.match(
    now,
    /The app says that it shares automatically from “Ferry <b>stops<\/b>”\./,
  )
  assert.match(now, /Last run .*Bob runs it|Bob runs it.*Last run/)
  assert.match(
    await say({ state: 'current', heldBack: ['source'] }),
    /from one source, which this choice doesn’t name\. Ask Bob\./,
  )
  assert.match(
    await say({ state: 'current' }),
    /from one source, which the app doesn’t name\. Ask Bob\./,
  )
  const silent = await say({ state: 'overdue', source: 'Ferry stops' })
  assert(silent.includes('No word from Bob’s app since ' + date))
  assert.match(silent, /may have stopped, or it may start again.*until you disconnect it/)
  assert.doesNotMatch(silent, /shares automatically|Bob stopped/)
  assert.match(await say({ state: 'unclear' }), /clock.*nobody can tell/)
  const none = await say(null)
  assert.match(none, /The app hasn’t said that it shares automatically\./)
  assert.doesNotMatch(none, /stopped|No word/)
  const stopped = await say(null, { stopped: { at, cid: 'stop' } })
  assert(stopped.includes('Bob stopped it on ' + date + ', the app says.'))
  assert.doesNotMatch(stopped, /hasn’t said/)
  for (const more of [
    { enabled: false, status: 'disconnected' },
    { status: 'audience changed' },
  ])
    assert.doesNotMatch(await say(null, more), /automatically/)
  const partly = await say(null, { note: 'A part can’t be shown.' })
  assert.match(partly, /A part can’t be shown\./)
})
test('the owner learns that nothing here names the Linear project yet', async (t) => {
  const review = (more) => narrowing(t, null, more)
  const text = await review()
  const [before] = text.split('Install app')
  assert.match(before, /Which Linear project\s+Bob chooses it after you install this/)
  assert.match(before, /so this page can’t/)
  assert.match(before, /Ask Bob before you install\. .*can’t hold Bob to the answer/)
  const naming = { ...listing, choices: [{ ...held, namesSource: true }] }
  assert.match(await review({ release: naming }), /before the app’s first run/)
  const changed = await narrowing(t, card)
  assert.match(changed, /Bob chooses it\. .*Ask Bob before you confirm/)
  // Once the app has said it, that is the app's word, not the page's.
  const standing = { until: 'later', state: 'current', source: 'Ferry stops' }
  const known = await narrowing(t, { ...card, report: { ...failed(0), standing } })
  assert.match(known, /Bob chose it\. The app says that it is “Ferry stops”/)
  assert.doesNotMatch(known, /Ask Bob before/)
  assert.doesNotMatch(visible((await reviewing(t)).panel), /Which Linear project/)
})
// The page is about somebody else's app, unless the owner runs it. Then it must
// not send them to themself, or ask whether they trust themself.
test('an owner who runs the app themself is not named as somebody else', async (t) => {
  const me = 'did:web:owner.example'
  const own = { ...listing, publisher: me }
  const mine = { ...card, publisher: me }
  const at = '2026-05-01T12:00:00.000Z'
  const others = (text) => {
    const rest = text.replaceAll('Alice / harbour', '').replaceAll('Alice, Bob', '')
    assert.doesNotMatch(rest, /Alice|their own computer|Ask /)
    return text
  }
  const open = async (installed, press = [], more = {}, apps = {}) => {
    const value = { ...reviewed().value, publisher: me, collection: linear }
    const answers = {
      list: listed({
        releases: [own],
        installations: installed ? [installed] : [],
        ...apps,
      }),
      install: reviewed(nameless({ release: own, value, ...more })),
      stopApp: { key: 'stop', value, audience: everyone },
      confirm: {},
    }
    const shown = await sources(t, answers)
    for (const label of press) await shown.press(label)
    return others(visible(shown.panel))
  }
  assert.match(await open(), /Run by you/)
  const review = await open(null, ['Review app'])
  assert.match(review, /You run this app on your own computer/)
  assert(review.includes(me), 'the ID stays')
  assert.match(review, /You choose it after you install this\. .*so this page can’t/)
  assert.doesNotMatch(review, /hold you to/)
  assert.match(review, /only if you trust the app with that/)
  assert.match(review, /The app adds its own once you start it\./)
  assert.match(review, /You can still publish records here in other ways\./)
  const seen = await open(null, ['Review app'], found('MAP-42', { alreadyReadable: false }))
  assert.match(seen, /as soon as you install, before you start the app/)
  const all = await open(null, ['Review app'], { limit: null })
  assert.match(all, /If the app sends more, readers can see it/)
  const change = ['Change what it shares…', 'Review change']
  const standing = { until: 'later', state: 'current', source: 'Ferry stops' }
  const run = (more) => ({ ...mine, report: { ...failed(0), at, ...more } })
  assert.match(await open(run({ standing }), change), /You chose it\. The app says/)
  assert.match(await open(mine, change), /You choose it\. .*once you start it again/)
  const done = await open(null, ['Review app', 'Install app'])
  assert.match(done, /shares nothing new until you start it\./)
  assert.match(await open(mine, ['Disconnect app…']), /Run by you.*You can still publish/)
  const card0 = await open({ ...mine, records: 0 })
  assert.match(card0, /shared nothing yet\. You start it on your own computer/)
  const unreadable = [{ repo: me, reason: 'unavailable' }]
  const none = await open({ ...mine, records: 0 }, [], {}, { partial: true, unreadable })
  assert.match(none, /Your records cannot be read now/)
  const silent = await open(run({ standing: { ...standing, state: 'overdue' } }))
  assert.match(silent, /No word from your app since/)
  const unnamed = await open(run({ standing: { until: 'later', state: 'current' } }))
  assert.match(unnamed, /which the app doesn’t name\./)
  const stopped = await open({ ...run(), stopped: { at, cid: 'stop' } })
  assert.match(stopped, /You stopped it on .*, the app says/)
})
