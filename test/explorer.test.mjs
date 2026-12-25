import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { renderExplorer } from '../web/ui/explorer.js'
import { renderHistory } from '../web/ui/history.js'
import { sourcePanel } from '../web/ui/sources.js'
import { memory, quoteMemory } from '../src/memory.mjs'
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
  const catalog = find(find(root, 'bar'), 'catalog')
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
  assert.match(root.textContent, /No matching/)
  click(root, 'Clear filters')
  change(search, 'unseen')
  assert.match(find(root, 'snippet').textContent, /unseen/)
  assert.equal(find(root, 'text').textContent.length, 16007)
  change(search, 'revision-42')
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
  assert.match(find(root, 'links').textContent, /contradicts · unavailable or changed/)
  assert.match(find(root, 'links').textContent, /missing · unavailable or changed/)
  assert.match(find(root, 'links').textContent, /unpinned · unavailable or changed/)
  assert.match(find(root, 'links').textContent, /edited · unavailable or changed/)
  click(root, 'tests → Find 2')
  const reverse = [...find(root, 'reader').descendants()].find((el) => el.ontoggle)
  assert.match(reverse.textContent, /Linked from \(1\)/)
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
    /No matching.*coffee, machine, missing, filter/,
  )
  assert.match(find(root, 'empty').textContent, /Try the words the source would use/)
  assert(!find(root, 'coverage'))
})
test('the reader keeps leads beside matches, puts superseded ones last and flags a title', (t) => {
  const make = (id, title, comment, observation) => ({
    ...specimen(id),
    title,
    observation,
    passages: [
      { anchor: 'title', field: 'title', text: title, citation: id + 'a' },
      { anchor: 'c1', field: 'comment', text: comment, citation: id + 'b' },
    ],
  })
  const old = make('1', 'Ferry stop missing', 'Older.', { status: 'superseded', total: 2 })
  const now = make('2', 'Ferry stop missing', 'It dropped the cache.', {
    status: 'latest',
    total: 2,
  })
  const leads = [3, 4, 5, 6, 7, 8].map((n) => make(String(n), 'Ferry stop ' + n, 'Fine.'))
  const root = mount(t, ...leads, old, now)
  const [search] = find(root, 'controls').children
  change(search, 'why is the ferry stop missing')
  assert.equal(find(root, 'summary').textContent, '2 results · 5 partial matches')
  const rows = all(root, 'result').map((row) => row.textContent)
  assert.equal(rows.length, 7)
  assert.match(rows[0], /Only the title matches/)
  assert.doesNotMatch(rows[0], /Superseded/)
  assert.match(rows[1], /Superseded/)
  for (const row of rows.slice(2)) assert.match(row, /Partial match/)
})
test('a superseded observation says so and leads to the newer one from the same writer', (t) => {
  const old = specimen('old')
  const next = specimen('next')
  const newer = [{ id: 'next', cid: 'revision-next', revision: 'later' }]
  old.observation = { status: 'superseded', total: 2, newer }
  next.observation = { status: 'latest', total: 2 }
  const root = mount(t, old, next)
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
    const { textContent } = find(mount(t, old, target), 'observation')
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
    session: { account: { space: team } },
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
test('history leads to what apps shared and is never called empty beside it', async (t) => {
  const opened = []
  const show = (items, shared) =>
    renderHistory(
      { items, reader: 'did:web:owner.example', omitted: 0, gaps: 0, shared },
      { ...helpers(t), explore: (...args) => opened.push(args) },
    )
  const shared = [
    {
      ...{ name: 'Issue notebook', repo: release.publisher, kind: 'issue', total: 3 },
      collection: release.collection,
    },
  ]
  const root = show([], shared)
  for (const tab of ['Conversations', 'Activity', 'Decisions', 'Git']) {
    click(root, tab)
    assert.doesNotMatch(root.textContent, /No entries here yet/)
    assert.match(root.textContent, /3 records from apps and linked sources/)
  }
  click(root, 'See them under Sources')
  assert.match(root.textContent, /Issue notebook.*3 records.*Bob/)
  assert.match(root.textContent, /No cited messages here yet/)
  click(root, 'Open in project memory')
  assert.deepEqual(opened, [['', 'issue']])

  const empty = show([], [])
  assert.match(empty.textContent, /No conversations here yet\. Share project history/)
  click(empty, 'Sources')
  assert.match(empty.textContent, /Nothing from apps or linked sources yet/)
  // The server could not count. Say nothing about it rather than claim none.
  const unknown = show([], null)
  click(unknown, 'Sources')
  assert.doesNotMatch(unknown.textContent, /Nothing from apps/)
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
  const bare = { document: mapping({ revision: undefined }), limit: { fields: ['source'] } }
  assert.doesNotMatch(visible((await reviewing(t, bare)).panel), /Beside each record/)
  const { panel } = await sources(t, {
    list: listed({ releases: [limited], installations: [{ ...selected, limit }] }),
  })
  assert.match(panel.textContent, /Beside each record.*author IDs, if the app gives them/)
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
    /from one project, which this choice doesn’t name\. Ask Bob\./,
  )
  assert.match(
    await say({ state: 'current' }),
    /from one project, which the app doesn’t name\. Ask Bob\./,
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
