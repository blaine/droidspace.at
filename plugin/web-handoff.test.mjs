import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { handoff } from '../web/handoff.mjs'
import { landscape } from '../src/landscape.mjs'

const asset = (name) => readFileSync(new URL('../web/ui/' + name, import.meta.url), 'utf8')
// The server answers this one in two lines. A test gives both as one object, or a promise of
// the second as `rest`.
function inTwo(response, { rest = { resources: [] }, ...first }) {
  const line = (data) => new TextEncoder().encode(JSON.stringify(data) + '\n')
  const body = new ReadableStream({
    async start(stream) {
      stream.enqueue(line(first))
      try {
        stream.enqueue(line(await rest))
        stream.close()
      } catch (error) {
        stream.error(error)
      }
    },
  })
  return { ...response, body }
}
async function mount(w) {
  const { fetch } = w
  w.TextDecoder = TextDecoder
  w.fetch = async (path, options) => {
    const response = await fetch(path, options)
    return path === '/api/history' && response.ok
      ? inTwo(response, await response.json())
      : response
  }
  w.landscape = landscape
  w.sourcePanel = w.eval(
    '(() => { ' +
      asset('sources.js').replace('export function sourcePanel', 'function sourcePanel') +
      '\nreturn sourcePanel })()',
  )
  w.renderExplorer = w.eval(
    '(() => { ' +
      asset('../../src/recall.mjs').replaceAll('export ', '') +
      asset('explorer.js')
        .replace(/^import [^]*? from .*\n/m, '')
        .replace('export function renderExplorer', 'function renderExplorer') +
      '\nreturn renderExplorer })()',
  )
  // JSDOM's outside-only mode evaluates classic scripts. Inline the local
  // module in the same realm so its DOM and the shell share a document.
  w.eval(
    asset('app.js')
      .replace("import { sourcePanel } from './sources.js'", '')
      .replace("import { renderExplorer } from './explorer.js'", '')
      .replace("import { landscape } from './landscape.js'", '')
      .replace("import { hiding, renderHides, showRest } from './removal.js'", () =>
        asset('removal.js').replaceAll('export ', ''),
      )
      .replace("import { messagesOf, renderHistory } from './history.js'", () =>
        asset('history.js').replaceAll('export ', ''),
      ),
  )
  await new Promise((resolve) => setImmediate(resolve))
}
for (const role of ['owner', 'writer', 'reader', 'revoked']) {
  test('console agent clipboard · ' + role, async (t) => {
    const dom = new JSDOM(asset('index.html'), {
      url: 'https://console.example.org/',
      runScripts: 'outside-only',
      pretendToBeVisual: role === 'owner',
    })
    const w = dom.window
    t.after(() => w.close())
    const account = {
      identifier: 'did:web:user.example.org',
      space: 'at:space/did:web:team.example.org/at.droidspace.project/garden',
      role: role === 'owner' ? 'owner' : 'writer',
    }
    const members = [
      {
        did: account.identifier,
        read: role !== 'revoked',
        write: ['owner', 'writer'].includes(role),
      },
      { did: 'did:web:private.example.org', read: true, write: false },
    ]
    const plan = handoff(account, members, 'https://pds.example.org', 'bb-abcdef123456')
    let copied
    w.navigator.clipboard = {
      writeText: async (text) => {
        copied = text
      },
    }
    w.fetch = async () => ({
      ok: true,
      json: async () => ({
        mode: 'hosted',
        reader: account.identifier,
        space: account.space,
        items: [],
        memory: { space: account.space, omitted: 0 },
        omitted: 0,
        gaps: 0,
        account,
        members,
        csrf: 'private-csrf',
        setupLink: 'https://example.org/#bb=private-link',
        handoff: plan && { ...plan, token: 'private-token' },
      }),
    })
    await mount(w)
    const button = (text) =>
      [...w.document.querySelectorAll('button')].find((b) => b.textContent === text)
    assert.equal(button('Copy Space link'), undefined)
    if (role === 'owner') {
      button('Copy invite link').click()
      assert.equal(new URLSearchParams(new URL(copied).hash.slice(1)).get('role'), 'writer')
    }
    if (role === 'revoked') {
      assert.ok(!button('Copy agent instructions'))
      return
    }
    button('Copy private setup link').click()
    assert.equal(copied, 'https://example.org/#bb=private-link')
    button('Copy agent instructions').click()
    const prompt = copied
    assert.ok(prompt.includes(plan.login))
    assert.ok(prompt.includes(plan.doctor))
    assert.doesNotMatch(prompt, /private-link|private-csrf|private-token|private\.example/)
    button('Copy setup JSON').click()
    assert.ok(prompt.endsWith(copied))
    const spec = JSON.parse(copied)
    assert.equal(spec.role, role === 'reader' ? 'reader' : 'writer')
    assert.deepEqual(spec.connection, plan.connection)
    assert.equal(spec.automaticSharing, false)
    assert.equal(spec.publish, false)
    button('Copy bb connection').click()
    assert.deepEqual(JSON.parse(copied), plan.connection)
    if (role === 'owner') {
      assert.ok(w.document.querySelector('.mx-root'))
      button('Close').click()
      assert.equal(w.document.querySelector('.mx-root'), null)
      button('Open again').click()
      await new Promise((resolve) => setImmediate(resolve))
      assert.ok(w.document.querySelector('.mx-root'))
      Object.defineProperty(w.document, 'hidden', { value: true })
      w.dispatchEvent(new w.Event('visibilitychange'))
      assert.equal(w.document.querySelector('.mx-root'), null)
    }
  })
}

test('setup link only suggests a key, keeps account choice local and never submits', async (t) => {
  for (const [hash, expected] of [
    ['#create=orchard', 'orchard'],
    ['#create=bad%20key', null],
    ['#create=other&role=owner', null],
    ['#create=one&create=two', null],
  ]) {
    const dom = new JSDOM(asset('index.html'), {
      url: 'https://console.example.org/' + hash,
      runScripts: 'outside-only',
    })
    const w = dom.window
    t.after(() => w.close())
    const requests = []
    w.fetch = async (path) => {
      requests.push(path)
      return { ok: true, json: async () => ({ mode: 'hosted', services: [], spaces: [] }) }
    }
    await mount(w)
    const project = w.document.querySelector('input[placeholder=garden]')
    assert.equal(project?.value ?? null, expected)
    assert.deepEqual(requests, ['/api/state'])
    if (expected) {
      assert.equal(w.document.querySelector('input[placeholder^="@"]').value, '')
      const back = [...w.document.querySelectorAll('button')].find(
        (b) => b.textContent === '← Home',
      )
      back.click()
      assert.equal(w.location.hash, '')
      assert.equal(w.document.querySelector('input[placeholder=garden]'), null)
    }
  }
})

test('a setup suggestion cannot switch or read the active Space without confirmation', async (t) => {
  const dom = new JSDOM(asset('index.html'), {
    url: 'https://console.example.org/#create=orchard',
    runScripts: 'outside-only',
  })
  const w = dom.window
  t.after(() => w.close())
  const requests = []
  let account = {
    space: 'at:space/did:web:team.example.org/at.droidspace.project/other',
    identifier: 'did:web:team.example.org',
    role: 'owner',
  }
  w.fetch = async (path) => {
    requests.push(path)
    if (path === '/api/switch') account = null
    return {
      ok: true,
      json: async () => ({
        mode: 'hosted',
        services: [],
        spaces: [],
        directory: true,
        account,
      }),
    }
  }
  await mount(w)
  assert.deepEqual(requests, ['/api/state'])
  const go = [...w.document.querySelectorAll('button')].find(
    (b) => b.textContent === 'Go to setup',
  )
  go.click()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(requests, ['/api/state', '/api/switch', '/api/state'])
  assert.equal(w.document.querySelector('input[placeholder=garden]').value, 'orchard')
})

test('popup transfers only the setup link, to the verified opening bb tab after consent', async (t) => {
  const dom = new JSDOM(asset('connect.html'), {
    url: 'https://droidspace.at/pair/connect',
    runScripts: 'outside-only',
  })
  const w = dom.window
  t.after(() => w.close())
  const opener = { postMessage() {} }
  w.opener = opener
  let reads = 0
  const setupLink = 'https://droidspace.at/#bb=' + 'a'.repeat(64)
  w.fetch = async () => {
    reads++
    return {
      ok: true,
      json: async () => ({
        setupLink,
        csrf: 'private',
        handoff: { access: 'writer' },
        account: {
          identifier: 'me',
          space: 'at:space/did:web:team.invalid/at.droidspace.project/demo',
        },
        handles: { me: '@tester.invalid' },
      }),
    }
  }
  w.eval(asset('connect.js'))
  const sent = []
  const port = { postMessage: (data) => sent.push(data), close() {} }
  const hello = (origin, source = opener) =>
    w.dispatchEvent(
      new w.MessageEvent('message', {
        origin,
        source,
        data: { type: 'droidspace.connect' },
        ports: [port],
      }),
    )
  hello('https://team.getbb.app.attacker.invalid')
  hello('https://team.getbb.app', w)
  assert.equal(reads, 0)
  hello('https://team.getbb.app')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(reads, 1)
  assert.match(w.document.body.textContent, /demo as @tester.invalid.*team.getbb.app/)
  assert.deepEqual(sent, [])
  w.document.querySelector('#send').click()
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [
    { type: 'droidspace.setup', link: setupLink },
  ])
})

test('mobile handoff checks referrer or requires a code from the app', async (t) => {
  for (const [referrer, prefix, mode] of [
    ['https://team.getbb.app/', '', 'web'],
    ['https://team.getbb.app/', 'team.getbb.app:', 'web'],
    ['https://team.getbb.app.attacker.invalid/', 'team.getbb.app:', 'reject'],
    ['https://other.getbb.app/', 'team.getbb.app:', 'reject'],
    [undefined, '', 'reject'],
    [undefined, 'team.getbb.app:', 'app'],
    ['android-app://com.example.bb/', 'team.getbb.app:', 'app'],
  ]) {
    const challenge = 'c'.repeat(64),
      code = 'd'.repeat(64)
    const dom = new JSDOM(asset('connect.html'), {
      url: 'https://droidspace.at/pair/connect#request=' + prefix + challenge,
      referrer,
      runScripts: 'outside-only',
    })
    const w = dom.window
    t.after(w.close.bind(w))
    w.close = () => {}
    const posts = []
    w.fetch = async (path, options) => {
      if (path === '/api/transfer') posts.push(options)
      return {
        ok: true,
        json: async () => ({
          csrf: 'token',
          setupLink: 'https://droidspace.at/#bb=' + code,
          account: {
            identifier: 'me',
            space: 'at:space/did:web:team.invalid/at.droidspace.project/demo',
          },
          handles: { me: '@tester.invalid' },
          handoff: { access: 'writer' },
        }),
      }
    }
    w.eval(asset('connect.js'))
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(w.location.hash, '')
    assert.equal(posts.length, 0)
    const send = w.document.querySelector('#send')
    if (mode === 'reject') {
      assert.ok(send.hidden)
      assert.match(w.document.body.textContent, /private setup link/)
    } else {
      assert.equal(send.hidden, false)
      assert.equal(w.document.querySelector('#verification').hidden, mode !== 'app')
      if (mode === 'app') {
        assert.ok(!w.document.body.textContent.includes('cccccc'))
        const field = w.document.querySelector('#match')
        for (const value of ['', 'cccccb', 'CCcccc']) {
          field.value = value
          field.dispatchEvent(new w.Event('input'))
          assert.equal(send.disabled, value !== 'CCcccc')
          if (send.disabled) send.click()
        }
        assert.equal(posts.length, 0)
      }
      send.click()
      await new Promise((resolve) => setImmediate(resolve))
      assert.deepEqual(JSON.parse(posts[0].body), {
        challenge,
        code,
        host: 'team.getbb.app',
      })
      assert.equal(posts[0].headers['x-csrf-token'], 'token')
      assert.match(w.document.body.textContent, /Confirmed/)
    }
    w.dispatchEvent(new w.Event('pagehide'))
  }
})

for (const host of ['team.getbb.app', 'local-bb'])
  test('guided browser requires code for ' + host, async (t) => {
    const challenge = 'b'.repeat(64),
      code = 'c'.repeat(64)
    const dom = new JSDOM(asset('connect.html'), {
      url:
        'https://droidspace.at/pair/connect#request=' + host + ':' + challenge + '&flow=2',
      runScripts: 'outside-only',
    })
    const w = dom.window
    t.after(() => w.close())
    const calls = []
    const delay = w.setTimeout.bind(w)
    w.setTimeout = (fn, ms) => delay(fn, ms === 1000 ? 0 : ms)
    w.fetch = async (path, options) => {
      if (path === '/api/state')
        return {
          ok: true,
          json: async () => ({
            csrf: 'token',
            setupLink: 'https://droidspace.at/#bb=' + code,
            account: {
              identifier: 'me',
              space: 'at:space/did:web:demo.invalid/at.droidspace.project/demo',
            },
            handles: { me: '@example.invalid' },
            handoff: { access: 'reader' },
          }),
        }
      calls.push([path, JSON.parse(options.body), options.headers['x-csrf-token']])
      return { ok: true, json: async () => ({ expired: true }) }
    }
    w.eval(asset('connect.js'))
    await new Promise((resolve) => setImmediate(resolve))
    const send = w.document.querySelector('#send'),
      field = w.document.querySelector('#match')
    assert.equal(send.textContent, 'Continue to sign in')
    assert.equal(send.disabled, true)
    assert.equal(calls.length, 0)
    field.value = 'abcdef'
    field.dispatchEvent(new w.Event('input'))
    send.click()
    assert.equal(calls.length, 0)
    field.value = challenge.slice(-6)
    field.dispatchEvent(new w.Event('input'))
    send.click()
    await new Promise((resolve) => delay(resolve, 25))
    assert.deepEqual(calls, [
      ['/api/transfer', { code, challenge, host }, 'token'],
      ['/api/continue', { challenge }, 'token'],
    ])
    assert.match(w.document.querySelector('#status').textContent, /Switch back to bb/)
  })

test('guest invitation survives switching and preserves invited role on open or paste', async (t) => {
  const space = 'at:space/did:web:team.example.org/at.droidspace.project/garden'
  const invitation =
    'https://console.example.org/#' + new URLSearchParams({ space, role: 'writer' })
  for (const paste of [true, false]) {
    const dom = new JSDOM(asset('index.html'), {
      url: paste ? 'https://console.example.org/' : invitation,
      runScripts: 'outside-only',
    })
    const w = dom.window
    t.after(() => w.close())
    let account = paste
      ? null
      : { space: space + '2', identifier: 'did:web:other.example.org' }
    const requests = []
    w.fetch = async (path) => {
      requests.push(path)
      if (path === '/api/switch') account = null
      return {
        ok: true,
        json: async () =>
          path === '/api/invitation'
            ? { handle: '@team.example.org' }
            : {
                mode: 'hosted',
                account,
                directory: true,
                spaces: [],
                services: [],
                identity: 'did:web:guest.example.org',
                handles: { 'did:web:guest.example.org': '@guest.example.org' },
              },
      }
    }
    await mount(w)
    assert.deepEqual(requests, paste ? ['/api/state'] : ['/api/state', '/api/invitation'])
    const click = (label) =>
      [...w.document.querySelectorAll('button')]
        .find((b) => b.textContent === label)
        .click()
    if (!paste) click('Switch from garden2 to open on the web')
    else {
      click('Join by invitation')
      const field = w.document.querySelector(
        'input[placeholder="Paste your invitation link"]',
      )
      field.value = invitation
      field.dispatchEvent(new w.Event('input'))
    }
    await new Promise((resolve) => setImmediate(resolve))
    const role = w.document.querySelector('select')
    assert.equal(role.value, 'writer')
    assert.equal(role.disabled, true)
    assert.match(w.document.body.textContent, /Owned by @team.example.org/)
    // A part of the form that isn't there must not be written out as a word.
    assert.doesNotMatch(w.document.body.textContent, /null|undefined/)
    assert.equal(
      w.document.querySelector('input[placeholder="@you.example.org"]').value,
      '@guest.example.org',
    )
    assert.equal(requests.includes('/api/login'), false)
  }
})

test('postcard ignores untrusted destinations, remembers a valid host and keeps manual fallback', async (t) => {
  const space = 'at:space/did:web:mira.example.org/at.droidspace.project/Firefly'
  const fragment = new URLSearchParams({ space, role: 'reader' })
  const dom = new JSDOM(asset('index.html'), {
    url: 'https://droidspace.at/#' + fragment + '&host=malicious.getbb.app',
    runScripts: 'outside-only',
  })
  const w = dom.window
  t.after(() => w.close())
  const calls = []
  w.localStorage.setItem('droidspace.bb.host', 'jo.getbb.app')
  w.fetch = async (path) => {
    calls.push(path)
    return {
      ok: true,
      json: async () =>
        path === '/api/invitation'
          ? { handle: '@mira.example.org' }
          : { mode: 'hosted', services: [], spaces: [] },
    }
  }
  let copied
  Object.defineProperty(w.navigator, 'clipboard', {
    value: {
      writeText: async (s) => {
        copied = s
      },
    },
  })
  await mount(w)
  assert.match(w.document.body.textContent, /jo.getbb.app/)
  assert.doesNotMatch(w.document.body.textContent, /malicious/)
  const click = (s) =>
    [...w.document.querySelectorAll('button')].find((b) => b.textContent === s).click()
  click('Change server')
  const field = w.document.querySelector('input[placeholder="your-team.getbb.app"]')
  field.value = 'jo.getbb.app.evil.org'
  click('Open in bb ↗')
  assert.equal(field.validity.customError, true)
  click('Copy invitation for local bb')
  assert.equal(copied, 'https://droidspace.at/#' + fragment)
  assert.deepEqual(calls, ['/api/state', '/api/invitation'])
})

test('web invitation holds history until confirmation and hides creation during an outage', async (t) => {
  const did = 'did:web:jo.example.org',
    owner = 'did:web:mira.example.org'
  const space = 'at:space/' + owner + '/at.droidspace.project/Firefly'
  for (const scenario of ['owner', 'mismatch', 'review']) {
    const dom = new JSDOM(asset('index.html'), {
      url: 'https://droidspace.at/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    })
    const w = dom.window
    t.after(() => w.close())
    const requests = []
    const data = {
      mode: 'hosted',
      account: {
        identifier: scenario === 'owner' ? owner : did,
        role: scenario === 'owner' ? 'owner' : 'writer',
        space,
      },
      members:
        scenario === 'owner'
          ? null
          : [
              { did: owner, read: true, write: true },
              { did, read: true, write: scenario === 'review' },
            ],
      handles: { [did]: '@jo.example.org', [owner]: '@mira.example.org' },
      missing: false,
    }
    if (scenario !== 'owner')
      Object.assign(data, { invitation: scenario, approval: 'current' })
    w.fetch = async (path, opts) => {
      requests.push(path)
      if (path === '/api/accept') {
        assert.deepEqual(JSON.parse(opts.body), { approval: 'current' })
        delete data.invitation
      }
      return { ok: true, json: async () => structuredClone(data) }
    }
    await mount(w)
    const button = (label) =>
      [...w.document.querySelectorAll('button')].find((b) => b.textContent === label)
    assert.equal(button('Create private Space'), undefined)
    assert.deepEqual(requests, ['/api/state'])
    if (scenario === 'review') {
      assert.match(w.document.body.textContent, /@mira.example.org/)
      button('View shared history').click()
      await new Promise((resolve) => setImmediate(resolve))
      assert.deepEqual(requests.slice(0, 4), [
        '/api/state',
        '/api/accept',
        '/api/state',
        '/api/history',
      ])
    } else assert.equal(button('View shared history'), undefined)
  }
})

for (const identity of [null, 'did:web:user.example.org']) {
  test(
    'home with no saved Spaces · ' + (identity ? 'signed in' : 'signed out'),
    async (t) => {
      const dom = new JSDOM(asset('index.html'), {
        url: 'https://console.example.org/',
        runScripts: 'outside-only',
      })
      const w = dom.window
      t.after(() => w.close())
      const intro = w.document.querySelector('#intro')
      const view = w.document.querySelector('#view')
      assert.equal(intro.hidden, true)
      w.fetch = async () => ({
        ok: true,
        json: async () => ({
          mode: 'hosted',
          services: [],
          account: null,
          identity,
          spaces: [],
        }),
      })
      await mount(w)
      const checkHome = () => {
        assert.equal(intro.hidden, true)
        assert.equal(
          view.querySelector('h1')?.textContent,
          identity ? 'Your Spaces' : 'Share your agent threads.',
        )
        assert.equal(Boolean(view.querySelector('.example')), !identity)
        assert.match(w.document.body.textContent, /Join by invitation/)
      }
      checkHome()
      const click = (text) =>
        [...view.querySelectorAll('button')].find((b) => b.textContent === text).click()
      click('Create a Space')
      click(identity ? '← Your Spaces' : '← Home')
      checkHome()
    },
  )
}

test('signed-out visitors can explore the example offline and reach each account flow', async (t) => {
  const dom = new JSDOM(asset('index.html'), {
    url: 'https://console.example.org/',
    runScripts: 'outside-only',
  })
  const w = dom.window
  t.after(() => w.close())
  const requests = []
  w.fetch = async (path) => {
    requests.push(path)
    return { ok: true, json: async () => ({ mode: 'hosted', services: [], spaces: [] }) }
  }
  await mount(w)
  const doc = w.document
  const click = (text) =>
    [...doc.querySelectorAll('button')].find((b) => b.textContent === text).click()
  assert.equal(doc.querySelector('input'), null)
  for (const id of ['share', 'recall', 'history']) {
    const panel = doc.getElementById(id)
    assert.equal(panel.hidden, false)
    assert.equal(
      doc.querySelector('.trail [aria-pressed=true]').getAttribute('aria-controls'),
      id,
    )
    panel.querySelector('button').click()
  }
  assert.equal(doc.querySelector('#share').hidden, false)
  doc.querySelector('#start-team').click()
  assert.equal(doc.querySelector('.switch [aria-pressed=true]').textContent, 'Create')
  click('← Home')
  click('Sign in')
  assert.match(doc.querySelector('#view').textContent, /Sign in with AT Protocol/)
  click('Open by project key')
  assert.equal(doc.querySelector('.switch [aria-pressed=true]').textContent, 'Manage')
  click('← Home')
  click('Join by invitation')
  assert.equal(doc.querySelector('.switch [aria-pressed=true]').textContent, 'Join')
  click('← Home')
  assert.equal(doc.querySelectorAll('.hero').length, 1)
  assert.deepEqual(requests, ['/api/state'])
})

test('a pending bb connection still goes directly to the account picker', async (t) => {
  const dom = new JSDOM(asset('index.html'), {
    url: 'https://console.example.org/',
    runScripts: 'outside-only',
  })
  const w = dom.window
  t.after(() => w.close())
  w.sessionStorage.setItem(
    'ds.choose',
    JSON.stringify({
      host: 'local-bb',
      challenge: 'a'.repeat(64),
      until: Date.now() + 60000,
    }),
  )
  w.fetch = async () => ({
    ok: true,
    json: async () => ({ mode: 'hosted', services: [], spaces: [] }),
  })
  await mount(w)
  assert.equal(w.document.querySelector('.hero'), null)
  assert.match(w.document.body.textContent, /Cancel setup/)
  assert.match(w.document.querySelector('#view').textContent, /Sign in with AT Protocol/)
})

test('source management previews before connecting, renders inert data and clears on hide', async (t) => {
  const dom = new JSDOM(asset('index.html'), {
    url: 'https://console.example.org/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const w = dom.window,
    d = w.document
  t.after(() => w.close())
  const identifier = 'did:web:team.example.org',
    space = 'at:space/' + identifier + '/at.droidspace.project/garden'
  const calls = []
  const operator = '<img src="x">'
  w.fetch = async (path, opts) => ({
    ok: true,
    json: async () => {
      if (path === '/api/state')
        return {
          mode: 'hosted',
          account: { identifier, space, role: 'owner' },
          members: [{ did: identifier, read: true, write: true }],
          csrf: 'test',
        }
      if (path === '/api/history')
        return {
          reader: identifier,
          space,
          items: [],
          memory: { space },
          members: [{ did: identifier, read: true, write: true }],
        }
      const body = JSON.parse(opts.body)
      const route = body.action === 'list' ? 'sources' : 'integrations'
      assert.equal(path, '/api/' + route)
      calls.push(body)
      if (body.action === 'list')
        return { sources: [{ kind: 'github', items: ['orchard/maps'] }] }
      return {
        key: 'proof',
        source: { repository: 'orchard/maps', visibility: 'PRIVATE', viewer: operator },
        counts: { issues: 1, pullRequests: 0, discussions: 0 },
        readers: [identifier],
        writer: identifier,
        notice: 'Full copies',
        initial: 'No backfill',
      }
    },
  })
  await mount(w)
  const click = async (name) => {
    const b = [...d.querySelectorAll('.ds-sources button')].find(
      (x) => x.textContent === name,
    )
    assert(b, name)
    b.click()
    await new Promise((resolve) => setImmediate(resolve))
  }
  await click('Manage sources')
  await click('Connect')
  await click('Review')
  assert.deepEqual(calls, [
    { space, action: 'list' },
    {
      space,
      action: 'preview',
      kind: 'github',
      item: 'orchard/maps',
      mode: 'future',
      message: 'none',
    },
  ])
  assert(d.querySelector('.ds-sources').textContent.includes(operator))
  assert(!d.querySelector('.ds-sources img'))
  Object.defineProperty(d, 'hidden', { value: true })
  d.dispatchEvent(new w.Event('visibilitychange', { bubbles: true }))
  assert(!d.querySelector('.ds-sources').textContent.includes(operator))
})

test('an unfamiliar app is discovered and reviewed through a fixed, inert management UI', async (t) => {
  const dom = new JSDOM(asset('index.html'), {
    url: 'https://console.example.org/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const w = dom.window,
    d = w.document
  t.after(() => w.close())
  const identifier = 'did:web:team.example.org',
    space = 'at:space/' + identifier + '/at.droidspace.project/garden'
  const publisher = 'did:web:garden.example.org'
  const release = {
    name: '<img src=x> Almanac',
    version: 7,
    publisher,
    collection: 'org.example.garden.note',
    key: 'offer',
    cid: 'revision',
    summary: '<script>throw 1</script>',
    choices: [
      { id: 'first', label: 'One', description: 'One entry' },
      { id: 'other', label: 'All', description: 'All entries' },
    ],
  }
  const requests = []
  let installed = false
  w.fetch = async (path, opts) => ({
    ok: true,
    json: async () => {
      const members = [{ did: identifier, read: true, write: true }]
      if (path === '/api/state')
        return {
          mode: 'hosted',
          account: { identifier, space, role: 'owner' },
          members,
          csrf: 'test',
        }
      if (path === '/api/history')
        return {
          reader: identifier,
          space,
          items: [],
          members,
          memory: { space },
        }
      const body = JSON.parse(opts.body)
      const route = body.action === 'list' ? 'sources' : 'integrations'
      assert.equal(path, '/api/' + route)
      requests.push(body)
      const value = { choice: 'other', collection: release.collection, publisher }
      if (body.action === 'list')
        return {
          sources: [],
          canManage: true,
          apps: {
            releases: [release],
            installations: installed
              ? [
                  {
                    ...value,
                    enabled: true,
                    status: 'installed',
                    offer: { cid: 'revision' },
                  },
                ]
              : [],
          },
        }
      if (body.action === 'confirm') {
        installed = !installed
        return {}
      }
      return {
        key: 'review',
        release,
        value,
        audience: [[identifier, true, true]],
        ...(body.action === 'install' && {
          existing: {
            total: 12,
            truncated: false,
            alreadyReadable: false,
            sample: [{ writer: publisher, title: '<img src=x> Seeds', kind: 'note' }],
          },
        }),
      }
    },
  })
  await mount(w)
  const panel = d.querySelector('.ds-sources')
  const click = async (text) => {
    const btn = [...panel.querySelectorAll('button')].find((b) => b.textContent === text)
    assert(btn, text)
    btn.click()
    await new Promise((resolve) => setImmediate(resolve))
  }
  await click('Manage sources')
  assert(panel.textContent.includes(release.name))
  assert(!panel.querySelector('img,script'))
  const select = panel.querySelector('select')
  select.value = [...select.options].find((o) => o.textContent === 'All').value
  select.dispatchEvent(new w.Event('change'))
  assert.match(panel.textContent, /All entries/)
  await click('Review app')
  assert.deepEqual(requests.at(-1), {
    space,
    action: 'install',
    key: 'offer',
    publisher,
    choice: 'other',
  })
  assert(!installed)
  assert.match(
    panel.textContent,
    /12 matching records already in this Space become searchable as soon as you install/,
  )
  assert(panel.textContent.includes('<img src=x> Seeds · note'))
  assert.doesNotMatch(panel.textContent, /can share data once its operator starts/)
  assert(panel.textContent.includes(release.name))
  assert(!panel.querySelector('img,script'))
  await click('Install app')
  assert.deepEqual(requests.at(-2), { space, action: 'confirm', key: 'review' })
  assert.match(panel.textContent, /No run reported/)
  await click('Disconnect app…')
  assert(installed)
  assert.doesNotMatch(panel.textContent, /null|undefined/)
  assert.match(panel.textContent, /can still publish.*change their access/)
  await click('Disconnect app')
  assert(!installed)
})
test('the review of a removal says what disappears, before its button', async (t) => {
  const dom = new JSDOM(asset('index.html'), {
    url: 'https://console.example.org/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const w = dom.window,
    d = w.document
  t.after(() => w.close())
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false
    this.dispatchEvent(new w.Event('close'))
  }
  w.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  const [owner, bob] = ['did:web:owner.example.org', 'did:web:bob.example.org']
  const space = 'at:space/' + owner + '/at.droidspace.project/garden'
  const members = [owner, bob].map((did) => ({ did, read: true, write: true }))
  const createdAt = '2026-02-05T12:00:00.000Z'
  const long =
    '<img src=x onerror=alert(1)>\nNot in **hot** weather. ' + 'Really. '.repeat(40)
  const hides = {
    ...{ total: 12, about: '12 records disappear.', again: 'Not undone at once.' },
    stay: 'Decisions of others stay.',
    mapping: { kinds: ['a.b.c'], others: 2, about: 'No tickets any more.' },
    pairs: {
      ...{ total: 13, heading: 'Decisions that stay', about: 'Read each pair.' },
      items: [
        {
          stays: {
            ...{ id: 'd', kind: 'decision', conversation: 'Plan', text: 'By the clock.' },
            ...{ createdAt: '2026-02-01T12:00:00.000Z', sharedBy: owner },
          },
          disappears: [
            {
              ...{ id: 'm', kind: 'observation', conversation: 'Heat', createdAt },
              ...{ text: long, sharedBy: bob, through: 'about it through another message' },
              others: 'It is about 1 more decision that stays.',
            },
            { id: 'n', kind: 'observation', createdAt, text: 'Read it.', sharedBy: bob },
          ],
          after: 'After that, nothing is left.',
        },
      ],
      more: 'and 11 more messages about decisions that stay',
    },
    unfollowed: 'One cites too many.',
    conversations: { total: 1, about: 'One conversation loses its start.' },
    decisions: {
      ...{ total: 11, heading: '11 decisions disappear' },
      items: [{ id: 'e', kind: 'decision', createdAt: 'never', text: 'Weigh the trays.' }],
    },
  }
  let answer = hides
  w.fetch = async (path, options) => ({
    ok: true,
    json: async () => {
      if (path !== '/api/preview')
        return {
          ...{ mode: 'hosted', csrf: 'test', members, reader: owner, space, items: [] },
          account: { identifier: owner, space, role: 'owner' },
          handles: { [bob]: '@bob.example.org', [owner]: '@owner.example.org' },
        }
      const { member, access } = JSON.parse(options.body)
      const change = { member, access }
      return { space, roster: members, change, hides: answer, notice: 'Copies remain.' }
    },
  })
  await mount(w)
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  await tick()
  const open = async (label) => {
    const opener = [...d.querySelectorAll('button')].find((b) => b.textContent === label)
    opener.focus()
    opener.click()
    await tick()
    await tick()
    return d.querySelector('dialog')
  }
  const dialog = await open('Remove')
  const text = dialog.textContent
  const order = [
    ...['12 records disappear.', 'Decisions of others stay.', 'No tickets any more.'],
    ...['Decisions that stay', 'Read each pair.'],
    'Stays · Decision, shared from @owner.example.org’s account on ',
    'By the clock.',
    'Disappears · Shared from @bob.example.org’s account on ',
    ', in “Heat”, about it through another message',
    ...['<img', 'It is about 1 more decision that stays.', 'Read it.'],
    ...['After that, nothing is left.', 'and 11 more messages about decisions that stay'],
    ...['One cites too many.', '11 decisions disappear', 'Weigh the trays.', 'and 10 more'],
    ...['One conversation loses its start.', 'Not undone at once.'],
    ...['Copies remain.', 'Cancel', 'Remove member and hide 14 records'],
  ].map((words) => text.indexOf(words))
  assert(!order.includes(-1), JSON.stringify(order))
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b),
  )
  assert.deepEqual(
    [...dialog.querySelectorAll('h3')].map((h) => h.textContent),
    ['Decisions that stay', '11 decisions disappear'],
  )
  // What stays and what goes are said in words, and nothing sets one apart from the other.
  const pair = dialog.querySelector('.hides-pair')
  assert.deepEqual(
    [...pair.querySelectorAll('strong')].map((b) => b.textContent),
    ['Stays', 'Disappears', 'Disappears'],
  )
  assert.equal(d.activeElement.textContent, 'Cancel')
  // Whoever hears the page gets its headings at the button, with nothing added to it.
  const described = dialog.querySelector('.primary').getAttribute('aria-describedby')
  assert.deepEqual(
    described.split(' ').map((id) => d.getElementById(id).textContent),
    ['Decisions that stay', '11 decisions disappear'],
  )
  assert.doesNotMatch(text, /Invalid Date/)
  // The whole words open there, and none of them is markup.
  assert.equal(dialog.querySelector('img'), null)
  assert(dialog.querySelector('details .hides-text').textContent === long)
  // Its start can sound harmless, so it says that there is more.
  const summary = dialog.querySelector('summary')
  assert.match(summary.textContent, /^<img .*…This message goes on\. Read it to the end\.$/)
  // Direction marks in the words of others stay in there.
  const quoted = [...dialog.querySelectorAll('bdi')].map((b) => b.textContent)
  for (const words of ['Heat', '@owner.example.org']) assert(quoted.includes(words), words)
  assert(quoted.some((words) => words.startsWith('<img')))
  dialog.close()
  assert.equal(d.activeElement.textContent, 'Remove')
  answer = { ...hides, incomplete: 'This count is incomplete.' }
  const partly = await open('Make reader')
  assert.match(partly.textContent, /This count is incomplete\..*12 records disappear/)
  assert.equal(partly.querySelector('h2').textContent, 'Make reader')
  assert.match(partly.textContent, /Make reader and hide at least 14 records$/)
  partly.close()
  answer = {
    total: 0,
    about: 'Nothing.',
    mapping: { kinds: ['a.b.c'], others: 1, about: '' },
  }
  const others = await open('Remove')
  assert.match(others.textContent, /Remove member and hide 1 record$/)
  others.close()
  answer = { total: 0, about: 'No records disappear.' }
  const harmless = await open('Remove')
  assert.match(harmless.textContent, /Remove member$/)
  assert.equal(harmless.querySelector('.primary').getAttribute('aria-describedby'), null)
})

test('the box of a Space searches what apps shared, and its answers name the account', async (t) => {
  const dom = new JSDOM(asset('index.html'), {
    url: 'https://console.example.org/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const w = dom.window,
    d = w.document
  t.after(() => w.close())
  const identifier = 'did:web:reader.example.org',
    space = 'at:space/did:web:team.example.org/at.droidspace.project/garden'
  const members = [{ did: identifier, read: true, write: false }]
  const view = { reader: identifier, space, members, omitted: 0, gaps: 0 }
  const resource = {
    id: 'ticket',
    kind: 'ticket',
    title: 'Night pump trips the breaker',
    ref: { space, repo: identifier, collection: 'org.example.ticket', rkey: 'a', cid: 'b' },
    passages: [{ field: 'note', anchor: '1', text: 'The breaker is fine.' }],
    relations: [],
    // Only a message has this, and so the page names who shared it.
    messageId: 'ticket',
  }
  const data = {
    '/api/state': {
      mode: 'hosted',
      account: { identifier, space, role: 'reader' },
      members,
      csrf: 'test',
      handles: { [identifier]: '@reader.example.org' },
    },
    '/api/history': {
      ...view,
      items: [],
      omitted: 30,
      leftOut: [
        { repo: identifier, reason: 'unavailable' },
        { repo: identifier, collection: 'c', rkey: 'broken', id: '1', reason: 'invalid' },
      ],
      memory: { space },
      rest: { resources: [resource] },
    },
  }
  w.fetch = async (path) => ({ ok: true, json: async () => data[path] })
  await mount(w)
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  await tick()
  const panel = d.querySelector('.ds-history')
  const left = panel.querySelector('.mx-browse details').textContent
  assert.match(left, /Server cannot be read now/)
  assert.match(left, /Malformed record.*broken.*The first 2 of 30/)
  const search = panel.querySelector('input[type=search]')
  assert.equal(search.labels[0].textContent, 'Search what was shared here')
  assert(panel.querySelector('.mx-layout').hidden)
  search.value = 'breaker'
  search.dispatchEvent(new w.Event('input'))
  assert(panel.querySelector('.mx-browse').hidden)
  assert.equal(panel.querySelector('.mx-summary').textContent, '1 result')
  panel.querySelector('.mx-result').click()
  const reader = panel.querySelector('.mx-reader')
  assert.match(
    reader.textContent,
    /Shared from @reader\.example\.org’s account\. The record/,
  )
})

test('the page is there before the rest has loaded, and stays if that fails', async (t) => {
  const dom = new JSDOM(asset('index.html'), {
    url: 'https://console.example.org/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const w = dom.window
  t.after(() => w.close())
  const identifier = 'did:web:reader.example.org',
    space = 'at:space/did:web:team.example.org/at.droidspace.project/garden'
  const members = [{ did: identifier, read: true, write: false }]
  const account = { identifier, space, role: 'reader' }
  let rest
  const view = { reader: identifier, space, members, items: [], memory: { space } }
  w.fetch = async (path) => ({
    ok: true,
    json: async () =>
      path === '/api/history'
        ? { ...view, rest: rest.promise }
        : { mode: 'hosted', account, members, csrf: 'test' },
  })
  rest = Promise.withResolvers()
  await mount(w)
  const settled = () => new Promise((resolve) => setTimeout(resolve, 20))
  await settled()
  const panel = w.document.querySelector('.ds-history')
  const type = (text) => {
    const box = panel.querySelector('input[type=search]')
    box.value = text
    box.dispatchEvent(new w.Event('input'))
    return panel.querySelector('.mx-summary').textContent
  }
  assert.match(type('zeppelin'), /^Still loading/)
  rest.resolve({ resources: [] })
  await settled()
  assert.equal(panel.querySelector('.mx-summary').textContent, '0 results')
  rest = Promise.withResolvers()
  const press = (name) =>
    [...panel.querySelectorAll('button')].find((b) => b.textContent === name).click()
  press('Reload')
  await settled()
  assert.match(type('zeppelin'), /^Still loading/)
  rest.reject(Error('Connection lost'))
  await settled()
  assert.equal(panel.querySelector('.mx-summary').textContent, '0 results')
  assert.match(panel.textContent, /Records from apps can’t be read now/)
  assert.doesNotMatch(panel.textContent, /Could not load this Space/)
})
test('a limit is named with the time to wait, and ends no session', async (t) => {
  const dom = new JSDOM(asset('index.html'), {
    url: 'https://console.example.org/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const w = dom.window,
    d = w.document
  t.after(() => w.close())
  const identifier = 'did:web:reader.example.org',
    space = 'at:space/did:web:team.example.org/at.droidspace.project/garden'
  const members = [{ did: identifier, read: true, write: false }]
  const memory = { space }
  const view = {
    reader: identifier,
    space,
    members,
    omitted: 0,
    gaps: 0,
    items: [],
    memory,
  }
  const account = { identifier, space, role: 'reader' }
  const error = 'A server got too many requests. Wait about 4 minutes, then repeat this.'
  const limited = { status: 503, body: { error } }
  const answers = {
    '/api/state': { body: { mode: 'hosted', account, members, csrf: 'test' } },
    '/api/history': limited,
    '/api/access': limited,
  }
  w.fetch = async (path) => {
    const { status = 200, body } = answers[path] ?? { body: view }
    return { ok: status === 200, status, json: async () => body }
  }
  // jsdom has neither.
  w.HTMLDialogElement.prototype.close = () => {}
  w.HTMLElement.prototype.scrollIntoView = () => {}
  const timers = []
  const { setTimeout: real } = w
  w.setTimeout = (run, wait) => (wait === 30000 ? timers.push(run) : real(run, wait))
  await mount(w)
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  await tick()
  const panel = d.querySelector('.ds-history')
  assert(panel.textContent.includes(error))
  assert.doesNotMatch(panel.textContent, /Refresh/)

  answers['/api/history'] = { body: { ...view, reader: identifier } }
  const button = (name) =>
    [...panel.querySelectorAll('button')].find((b) => b.textContent === name)
  button('Open again').click()
  await tick()
  assert.match(panel.textContent, /No conversations here yet/)
  // Nobody can confirm the access now, so the history goes, but not the session.
  await timers.at(-1)()
  assert(d.contains(panel) && panel.textContent.includes(error))
  assert.doesNotMatch(panel.textContent, /No conversations here yet/)
  // Someone whose review is gone learns what to do.
  const again = 'Refresh the page and review the audience before opening history.'
  answers['/api/history'] = { status: 409, body: { error: again } }
  button('Open again').click()
  await tick()
  assert(panel.textContent.includes(again))
  answers['/api/history'] = { body: view }
  // Any other failed check still ends it.
  answers['/api/access'] = { status: 502, body: { error: 'Request unsuccessful.' } }
  button('Open again').click()
  await tick()
  await timers.at(-1)()
  assert(!d.contains(panel))
})

test('a citation check never moves the next access check', async (t) => {
  const identifier = 'did:web:reader.example.org',
    space = 'at:space/did:web:team.example.org/at.droidspace.project/garden'
  const members = [{ did: identifier, read: true, write: false }]
  const view = { reader: identifier, space, members, omitted: 0, gaps: 0 }
  const account = { identifier, space, role: 'reader' }
  const error = 'A server got too many requests. Wait about 4 minutes, then repeat this.'
  const dom = new JSDOM(asset('index.html'), {
    url: 'https://console.example.org/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const w = dom.window,
    d = w.document
  t.after(() => w.close())
  w.HTMLDialogElement.prototype.close = () => {}
  w.HTMLElement.prototype.scrollIntoView = () => {}
  const refused = (status) => ({ status, body: { error } })
  const found = { body: { ...view, found: null } }
  const answers = {
    '/api/state': { body: { mode: 'hosted', account, members, csrf: 'test' } },
    '/api/history': { body: { ...view, items: [], memory: { space } } },
    '/api/access': refused(502),
  }
  w.fetch = async (path) => {
    const { status = 200, body } = await answers[path]
    return { ok: status === 200, status, json: async () => body }
  }
  let now = 0
  w.performance.now = () => now
  const timers = []
  // Only the access checks. Every request has a time limit of its own.
  w.setTimeout = (run, wait) => run.name === 'check' && timers.push({ run, wait })
  w.clearTimeout = () => {}
  await mount(w)
  const settled = () => new Promise((resolve) => setTimeout(resolve, 20))
  await settled()
  const panel = d.querySelector('.ds-history')
  const button = (name) =>
    [...panel.querySelectorAll('button')].find((b) => b.textContent === name)
  const cite = async (answer) => {
    answers['/api/quote'] = answer
    panel.querySelector('textarea').value = 'dsc1_' + '0'.repeat(64)
    button('Find passage').click()
    await settled()
    return timers.at(-1).wait
  }
  const open = async () => {
    button('Open again')?.click()
    await settled()
    assert.equal(timers.at(-1).wait, 30000)
  }
  await open()
  // Whatever the answer is. Another tab can be loading, which refuses this one with 409.
  now = 10000
  assert.equal(await cite(refused(409)), 20000)
  now = 24000
  assert.equal(await cite(found), 6000)
  now = 25000
  assert.equal(await cite(refused(502)), 5000)
  assert(panel.querySelector('textarea'))
  // One that takes longer than that is followed by the access check at once.
  now = 31000
  assert.equal(await cite(refused(409)), 0)
  // While that check runs, this one gets 409 and must not start another.
  const access = answers['/api/access']
  let answer
  answers['/api/access'] = new Promise((resolve) => (answer = resolve))
  const before = timers.length
  const running = timers.at(-1).run()
  await cite(refused(409))
  assert.equal(timers.length, before)
  answer({ body: view })
  await running
  assert.deepEqual([timers.length, timers.at(-1).wait], [before + 1, 30000])
  answers['/api/access'] = access
  // A limit clears the page, also if someone tries again and again.
  await cite(refused(503))
  assert(d.contains(panel) && panel.textContent.includes(error))
  assert.equal(panel.querySelector('textarea'), null)
  await open()
  now += 30000
  await timers.at(-1).run()
  assert(!d.contains(panel))
})
