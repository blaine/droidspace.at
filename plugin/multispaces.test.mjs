import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cacheKey } from '../src/cache.mjs'
import { identity } from '../src/model.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { AgreementNeeded, agreementText, terms } from '../src/agreement.mjs'
import { HiddenReturns, withChange } from '../src/coming-back.mjs'
import { afterSending, refusal } from '../src/refusal.mjs'
import { SpaceStopped } from '../src/room.mjs'
import { pairing } from './pair.ts'
import { connections, contract, register } from './server.ts'

const config = (name) => ({
  identifier: 'did:web:' + name + '.invalid',
  space: 'at:space/did:web:team.invalid/at.droidspace.project/' + name,
  profile: 'private-' + name,
})
const a = config('alpha'),
  b = config('beta')
const ctx = {
  experimental_caller: { kind: 'client' },
  experimental_signal: new AbortController().signal,
}
function fixture(
  initial = [a, b],
  pair,
  resolveNames = false,
  directory = undefined,
  quick = undefined,
) {
  let quickUpdates = true
  const published = []
  let service
  let connection = JSON.stringify(initial),
    rpc,
    change
  const kv = new Map(),
    sections = [],
    threads = new Map(),
    sent = [],
    events = {}
  const settings = {
    get: async () => ({ connection, quickUpdates }),
    experimental_set: async (value) => {
      const previous = { connection, quickUpdates }
      if ('connection' in value) connection = value.connection ?? undefined
      if ('quickUpdates' in value) quickUpdates = value.quickUpdates
      change({ connection, quickUpdates }, previous)
      await new Promise((resolve) => setImmediate(resolve))
    },
    onChange: (fn) => {
      change = fn
    },
  }
  const scope = { kind: 'turn', turnId: 'turn' }
  const tools = {}
  let sweep, options
  const imports = []
  const bb = {
    background: {
      schedule: (name, cron, task) => {
        assert.equal(name, 'watch-incoming')
        assert.equal(cron, '* * * * *')
        sweep = task
      },
      ...(quick && {
        service: (name, { start }) => {
          assert.equal(name, 'quick-updates')
          service = start
        },
      }),
    },
    providers: {
      register(p) {
        options = p.deriveProviderOptions
      },
    },
    agents: {
      registerTool: (tool) => {
        tools[tool.name] = tool
      },
    },
    cli: {
      register: (cli) => {
        tools.cli = cli
      },
    },
    settings: {
      define: (descriptors) => {
        settings.descriptors = descriptors
        return settings
      },
    },
    onDispose() {},
    realtime: { publish: (name) => published.push(name) },
    events: {
      on(name, fn) {
        const previous = events[name]
        events[name] = previous
          ? (payload) => Promise.all([previous(payload), fn(payload)])
          : fn
      },
    },
    rpc: { register: (_, handlers) => (rpc = handlers) },
    storage: {
      ...(directory && {
        experimental_directory: () => {
          mkdirSync(directory, { recursive: true, mode: 0o700 })
          return directory
        },
      }),
      kv: {
        get: async (id) => kv.get(id),
        set: async (id, v) => {
          await hooks.save?.(id, v)
          kv.set(id, v)
        },
        delete: async (id) => kv.delete(id),
        list: async (prefix) => [...kv.keys()].filter((id) => id.startsWith(prefix)),
      },
    },
    sdk: {
      projects: { get: async ({ projectId }) => ({ name: projectId }) },
      threadSections: {
        list: async () => sections,
        create: async ({ name }) => {
          const section = { name, id: 'section-' + sections.length }
          sections.push(section)
          return section
        },
      },
      threads: {
        get: async ({ threadId }) => threads.get(threadId),
        list: async ({ projectId, archived, offset, limit }) =>
          [...threads.values()]
            .filter(
              (t) =>
                (!projectId || projectId === t.projectId) && !!t.archivedAt === archived,
            )
            .slice(offset, offset + limit),
        experimental_listPluginMetadata: async ({ threadIds }) => ({
          threads: threadIds.map((threadId) => ({
            threadId,
            metadata: threads.get(threadId).pluginMetadata,
          })),
        }),
        send: async ({ threadId, mode, input }) => {
          const thread = threads.get(threadId)
          assert.equal(thread.providerId, 'droidspace-mirror')
          assert.equal(mode, 'start')
          const { exchange } = options({ threadId, projectId: thread.projectId })
          assert.equal(input[0].text, exchange.prompt)
          imports.push({ threadId, ...exchange })
          await events['thread.idle']({ thread, lastAssistantText: exchange.reply })
        },
        spawn: async (input) => {
          const t = {
            ...input,
            id: 'mirror-' + threads.size,
            status: 'idle',
            visibility: 'visible',
            originPluginId: 'droidspace',
          }
          threads.set(t.id, t)
          return t
        },
        events: {
          // The request first, as when the turn starts. It has no other order.
          list: async ({ types, afterSeq = 0 }) =>
            [
              'client/turn/requested',
              'turn/input/accepted',
              'item/completed',
              'turn/completed',
            ]
              .map((type, i) => ({
                type,
                scope,
                seq: i + 1,
                createdAt: Date.now() + 10000,
                data: { status: 'completed', item: { type: 'agentMessage' } },
              }))
              .filter(({ type, seq }) => types.includes(type) && seq > afterSeq),
        },
        message: async ({ threadId, seq }) => ({
          message: {
            threadId,
            kind: 'conversation',
            messageSeq: seq,
            sourceSeqStart: seq,
            sourceSeqEnd: seq,
            text: threadId,
            attachments: null,
            turnId: 'turn',
            role: seq === 1 ? 'user' : 'assistant',
            initiator: 'user',
            senderThreadId: null,
            systemMessageKind: 'unlabeled',
            systemMessageSubject: null,
            mentions: [],
            turnRequest:
              seq === 1 ? { kind: 'message', isGrouped: false, status: 'accepted' } : null,
          },
        }),
      },
    },
  }
  const hooks = {}
  // As every write does.
  function comeBack(returns) {
    const back = hooks.returning
    if (back && (!back.id || back.id !== returns)) throw new HiddenReturns(back)
    hooks.returning = undefined
  }
  register(
    bb,
    async (c, options) => {
      // A reconnect review opens the account before it is connected, uncached.
      if (options) hooks.cache = options.cache
      const notify = options?.registration?.current()
      if (notify) {
        ;(hooks.registered ??= []).push([c.profile, notify])
        options.registration.confirmed()
      }
      hooks.opened = (hooks.opened ?? 0) + 1
      hooks.open?.()
      if (hooks.stopped === c.space) throw new SpaceStopped('did:web:owner.example', false)
      const roster = [{ did: c.identifier, read: true, write: !hooks.reader }]
      roster.push(...(hooks.roster ?? []))
      if (hooks.extra) roster.push({ did: b.identifier, read: true, write: false })
      return {
        did: hooks.wrong === c.space ? a.identifier : c.identifier,
        space: c.space,
        canManage: hooks.manage,
        members: async () => roster,
        registration: async () => hooks.registration(c),
        state: async () => hooks.projectState(c),
        publish: async (rows, allowed) => {
          if (!hooks.publish) throw Error('unexpected write')
          assert.equal(await allowed(roster, hooks.projectState(c)), true)
        },
        history: async () => {
          await hooks.history?.()
          ;(hooks.read ??= []).push(c.profile)
          return {
            space: c.space,
            records: hooks.records ?? [],
            agreement: hooks.found ?? hooks.agreement ?? 'agreed',
            ...(hooks.returning && { returning: hooks.returning }),
            ...(hooks.unavailable && { unavailable: hooks.unavailable }),
            ...(hooks.cannotShare && { cannotShare: hooks.cannotShare }),
          }
        },
        requireRoom: (rows) => hooks.room?.(rows),
        close: async () => hooks.close?.(),
        mayAgree: !hooks.older,
        ownAgreement: async () => {
          if (hooks.silent) throw Error('Connection lost')
          return { state: hooks.agreement ?? 'agreed' }
        },
        returning: async () => {
          if (hooks.silent) throw Error('Connection lost')
          return hooks.back === undefined ? hooks.returning : (hooks.back ?? undefined)
        },
        agree: async ({ returns } = {}) => {
          hooks.tried = true
          if (hooks.older) throw Error('Scope')
          await hooks.agree?.()
          comeBack(returns)
          ;(hooks.agreed ??= []).push(c.space)
          hooks.agreement = 'agreed'
        },
        append: async (draft, allowed, ...more) => {
          await hooks.dispatch?.()
          if (!hooks.confirmed) assert.deepEqual(more, [undefined])
          if (hooks.agreement === 'needed') throw new AgreementNeeded(c.space)
          if (!(await allowed(roster))) throw Error()
          comeBack(more[0]?.returns)
          await hooks.write?.()
          hooks.draft = draft
          sent.push([c.space, draft.prompt])
        },
      }
    },
    resolveNames,
    pair,
    quick,
  )
  function thread(
    id,
    projectId,
    parentThreadId = null,
    sectionId = parentThreadId ? null : kv.get('share:' + projectId)?.sectionId,
  ) {
    const t = {
      id,
      projectId,
      sectionId,
      parentThreadId,
      visibility: 'visible',
      archivedAt: null,
      deletedAt: null,
      status: 'idle',
    }
    threads.set(id, t)
    return t
  }
  const start = (t) => events['thread.active']({ thread: t })
  const idle = (t) => events['thread.idle']({ thread: t, lastAssistantText: t.id })
  return {
    settings,
    service,
    published,
    sweep,
    imports,
    tools,
    kv,
    hooks,
    rpc,
    sent,
    threads,
    thread,
    start,
    idle,
    start,
    idle,
    turn: async (t) => {
      start(t)
      await idle(t)
    },
    state: () => rpc.state(null, ctx),
    enable: (projectId, account) =>
      rpc.enable({ projectId, ...account, consent: true }, ctx),
  }
}
test('legacy object and existing section survive adding a second Space', async () => {
  const f = fixture(a)
  assert.deepEqual(connections(JSON.stringify(a)), [a])
  assert.throws(() => connections(JSON.stringify([a, a])))
  assert.throws(() => connections(JSON.stringify([a, { ...b, profile: a.profile }])))
  assert.ok(await f.enable('one', (await f.state()).account))
  const old = f.kv.get('share:one')
  delete old.connectionId
  await f.settings.experimental_set({ connection: JSON.stringify([b, a]) })
  const result = await f.state()
  assert.equal(JSON.stringify(result).includes(a.profile), false)
  assert.equal(result.account, null)
  assert.equal(result.spaces[0].groups[0].enabled, false)
  assert.equal(result.spaces[1].groups[0].enabled, true)
  await f.turn(f.thread('legacy', 'one'))
  assert.deepEqual(f.sent, [[a.space, 'legacy']])
})
test('two simultaneous projects route by saved consent, including nearest same-project ancestor', async () => {
  const f = fixture()
  const [left, right] = (await f.state()).spaces
  assert.ok(await f.enable('one', left.account))
  assert.equal(await f.enable('one', right.account), false)
  assert.equal(
    await f.enable('two', { ...right.account, connectionId: left.target.connectionId }),
    false,
  )
  assert.ok(await f.enable('two', right.account))
  const parent = f.thread('root', 'one')
  const child = f.thread('child', 'one', parent.id)
  const other = f.thread('other', 'two')
  f.start(child)
  f.start(other)
  await f.state()
  await f.idle(other)
  await f.idle(child)
  await f.turn(f.thread('cross', 'two', parent.id))
  await f.turn(f.thread('override', 'one', parent.id, other.sectionId))
  f.hooks.wrong = b.space
  await f.turn(other)
  const [good, bad] = (await f.state()).spaces
  assert.equal(good.account.space, a.space)
  assert.equal(bad.snapshot, null)
  assert.equal(bad.account, null)
  assert.deepEqual(f.sent, [
    [b.space, 'other'],
    [a.space, 'child'],
  ])
})
test('disconnect vetoes final authorization and never rebinds to the surviving Space', async () => {
  const f = fixture()
  const [left, right] = (await f.state()).spaces
  await f.enable('one', left.account)
  await f.enable('two', right.account)
  f.hooks.dispatch = () => f.rpc.disconnect(left.target, ctx)
  const old = f.thread('old', 'one')
  await f.turn(old)
  delete f.hooks.dispatch
  assert.deepEqual(f.sent, [])
  assert.equal(f.kv.has('share:one'), false)
  assert.deepEqual(JSON.parse((await f.settings.get()).connection), b)
  await f.turn(old)
  await f.turn(f.thread('remaining', 'two'))
  assert.deepEqual(f.sent, [[b.space, 'remaining']])
  assert.equal(await f.enable('one', left.account), false)
  await f.rpc.disconnect(right.target, ctx)
  assert.equal((await f.state()).status, 'setup')
})
test('only a changed connection makes panels drop what they show', async () => {
  const f = fixture()
  const [left] = (await f.state()).spaces
  const { account, target } = left
  // A panel drops everything on `changed`, also the field that somebody types in.
  const told = async (what, step) => {
    f.published.length = 0
    assert.ok(await step(), what)
    return [...new Set(f.published)]
  }
  const project = { ...account, projectId: 'one', consent: true }
  const section = () => f.kv.get('share:one').sectionId
  const lookups = { projectId: 'one', target, writers: account.writers, consent: true }
  const steps = {
    'sharing on': () => f.rpc.enable(project, ctx),
    exchange: async () => (await f.turn(f.thread('first', 'one')), f.sent.length === 1),
    'skipped exchange': async () => {
      f.hooks.dispatch = () => {
        throw Error()
      }
      await f.turn(f.thread('second', 'one'))
      delete f.hooks.dispatch
      return f.sent.length === 1
    },
    scope: () => f.rpc.scope({ ...project, sectionId: section(), anyProject: true }, ctx),
    'sharing off': () => f.rpc.stop({ projectId: 'one', sectionId: section() }, ctx),
    'lookups on': () => f.rpc.lookups({ on: true, ...lookups }, ctx),
    'lookups off': () => f.rpc.lookups({ on: false, projectId: 'one' }, ctx),
  }
  for (const [what, step] of Object.entries(steps))
    assert.deepEqual(await told(what, step), ['updated'], what)
  // An exchange can be the first to find out that access is different, at its start or end.
  for (const [hook, value] of [
    ['extra', true],
    ['stopped', a.space],
  ])
    for (const late of [false, true]) {
      await f.rpc.enable(project, ctx)
      const thread = f.thread(hook + late, 'one')
      const heard = await told(hook, async () => {
        if (!late) f.hooks[hook] = value
        f.start(thread)
        for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve))
        f.hooks[hook] = value
        await f.idle(thread)
        delete f.hooks[hook]
        return f.sent.length === 1
      })
      assert.ok(heard.includes('changed'), hook + (late ? ' at the end' : ' at the start'))
      await f.rpc.stop({ projectId: 'one', sectionId: section() }, ctx)
    }
  const cut = await told('disconnect', () => f.rpc.disconnect(target, ctx))
  assert.ok(cut.includes('changed'))
})
test('refreshes share one memory cache, and any connection change empties it', async () => {
  const f = fixture()
  await f.state()
  const { cache } = f.hooks
  const keep = () => cache.set('kept', { repos: new Map() }, new Set(), cache.generation())
  keep()
  await f.state()
  assert.equal(f.hooks.cache, cache)
  assert.equal(cache.size, 1)
  const started = cache.generation()
  await f.settings.experimental_set({ connection: JSON.stringify([b]) })
  assert.equal(cache.size, 0)
  // A refresh that was already running cannot restore what was dropped.
  cache.set('kept', { repos: new Map() }, new Set(), started)
  assert.equal(cache.size, 0)
})

test('disconnecting one Space deletes its encrypted history and keeps the other', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'droidspace-plugin-'))
  const home = process.env.HOME
  process.env.HOME = root
  t.after(() => {
    process.env.HOME = home
    rmSync(root, { recursive: true, force: true })
  })
  const directory = join(root, 'plugin-files')
  const f = fixture([a, b], undefined, false, directory)
  await f.state()
  const { cache } = f.hooks
  const names = () => readdirSync(join(directory, 'history'))
  const until = async (count) => {
    for (
      let i = 0;
      i < 200 && (!existsSync(join(directory, 'history')) || names().length !== count);
      i++
    )
      await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(names().length, count)
  }
  for (const c of [a, b]) {
    const key = cacheKey(c.identifier, c.space)
    const commit = {
      ver: 1,
      repo: c.identifier,
      space: c.space,
      rev: 'one',
      data: new Uint8Array(32),
    }
    const repos = new Map([[c.identifier, { commit, rows: new Map(), bytes: 0 }]])
    cache.set(key, { repos }, new Set([c.identifier]), cache.generation())
  }
  await until(2)
  await f.settings.experimental_set({ connection: JSON.stringify([b]) })
  await until(1)
  assert.ok(await cache.recall(cacheKey(b.identifier, b.space), b.identifier))
  assert.equal(await cache.recall(cacheKey(a.identifier, a.space), a.identifier), undefined)
})

test('an in-flight snapshot is discarded on removal', async () => {
  const f = fixture()
  const [left] = (await f.state()).spaces
  f.hooks.history = async () => {
    delete f.hooks.history
    await f.rpc.disconnect(left.target, ctx)
  }
  const state = await f.state()
  assert.equal(state.snapshot, null)
  assert.equal(state.spaces, undefined)
  assert.equal((await f.state()).account.space, b.space)
})

test('reviewed pairing appends to legacy settings without enabling another project', async () => {
  const candidate = { ...b, profile: 'bb-0123456789ab' }
  const f = fixture(a, (available, save) =>
    pairing(
      available,
      save,
      async () => ({
        url: 'https://login.invalid/',
        poll: async () => true,
        members: () => [{ did: b.identifier, read: true }],
        approve: async () => candidate,
        cancel: async () => {},
      }),
      async () => ({
        ...candidate,
        service: 'https://service.invalid',
        role: 'writer',
        secret: '0'.repeat(64),
      }),
    ),
  )
  await f.enable('one', (await f.state()).account)
  const link = 'https://setup.invalid/#bb=' + '1'.repeat(64)
  const { id } = await f.rpc.pair({ action: 'claim', link }, ctx)
  for (const action of ['begin', 'poll', 'approve']) {
    const { stage } = await f.rpc.pair({ action, id }, ctx)
    assert.equal(stage, { begin: 'login', poll: 'approve', approve: 'connected' }[action])
  }
  assert.deepEqual(JSON.parse((await f.settings.get()).connection), [a, candidate])
  assert.deepEqual(
    (await f.state()).spaces.map((s) => s.groups.map((g) => g.enabled)),
    [[true], [false]],
  )
  assert.equal((await f.rpc.pair({ action: 'claim', link }, ctx)).stage, 'conflict')
})

test('switching the compiled panel leaves the thread header and sharing destination alone', async (t) => {
  const { JSDOM } = await import('jsdom')
  const React = await import('react')
  const { act, createElement: h } = React
  globalThis.window = new JSDOM('<main></main>', { url: 'https://bb.invalid' }).window
  globalThis.document = window.document
  // bb's menu uses a portaled, focus-managed Radix layer.
  for (const key of [
    'Node',
    'NodeFilter',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'MutationObserver',
    'CustomEvent',
    'Event',
    'getComputedStyle',
  ])
    globalThis[key] = window[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  const f = fixture()
  const [left, right] = (await f.state()).spaces
  await f.enable('one', left.account)
  await f.enable('two', right.account)
  const thread = f.thread('local', 'one')
  const slots = {}
  globalThis.__bbPluginRuntime = {
    reactDom: await import('react-dom'),
    radixDropdownMenu: await import('@radix-ui/react-dropdown-menu'),
    react: React,
    jsxRuntime: await import('react/jsx-runtime'),
    pluginSdkApp: {
      definePluginApp: (fn) => fn,
      useRealtimeConnectionState: () => 'connected',
      useRealtime() {},
      useBbContext: () => ({ projectId: 'one' }),
      useBbNavigate: () => ({ toPluginPanel: (_, options) => render(options.subPath) }),
      experimental_Icon: () => null,
      experimental_useSidebarThreads: () => ({
        threads: [thread],
        projects: [
          { id: 'one', name: 'First' },
          { id: 'two', name: 'Second' },
        ],
      }),
      useRpc: () => ({
        call: async (method) => {
          assert.equal(method, 'state')
          return f.state()
        },
      }),
    },
  }
  ;(await import('./dist/app.js')).default({
    slots: new Proxy({}, { get: (_, k) => (slot) => (slots[k] = slot.component) }),
  })
  const root = createRoot(document.querySelector('main'))
  t.after(() => {
    act(() => root.unmount())
    window.close()
  })
  const render = (subPath) =>
    root.render(
      h(
        React.Fragment,
        null,
        h(slots.navPanel, { subPath }),
        h(slots.experimental_threadHeaderRow, { projectId: 'one', threadId: thread.id }),
      ),
    )
  await act(async () => render(''))
  const picker = () => document.querySelector('h2 button[aria-haspopup="menu"]')
  assert.equal(picker().textContent, 'alpha')
  await act(async () => {
    picker().dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    )
  })
  const items = [...document.querySelectorAll('[role="menuitemradio"]')]
  assert.equal(items.length, 2)
  assert.deepEqual(
    items.map((item) => item.getAttribute('aria-checked')),
    ['true', 'false'],
  )
  assert.match(items[0].textContent, /^alpha/)
  assert.match(items[1].textContent, /^beta/)
  assert.doesNotMatch(
    document.querySelector('[role="menu"]').textContent,
    /Add a Space|did:/,
  )
  await act(async () => items[1].click())
  assert(!document.querySelector('[role="menu"]'))
  assert.match(document.querySelector('h2').textContent, /^beta/)
  assert.match(document.querySelector('.ds-visibility').textContent, /Sharing · alpha/)
  await act(async () =>
    [...document.querySelectorAll('button')]
      .find((b) => b.textContent === 'Settings')
      .click(),
  )
  assert.match(document.body.textContent, /bound to another Space/)
  assert.doesNotMatch(document.body.textContent, /Create shared section/)
  await act(async () =>
    [...document.querySelectorAll('button')]
      .find((b) => b.textContent === 'Switch Space')
      .click(),
  )
  assert.equal(picker().textContent, 'alpha')
  assert.match(document.body.textContent, /Automatic sharing on/)
  await act(async () => render('project-two'))
  assert.equal(picker().textContent, 'beta')
  await act(async () =>
    [...document.querySelectorAll('button')]
      .find((b) => b.textContent === 'History')
      .click(),
  )
  assert.equal(picker().textContent, 'beta')
  assert.match(document.querySelector('.ds-visibility').textContent, /Sharing · alpha/)
  await f.turn(thread)
  assert.deepEqual(f.sent, [[a.space, 'local']])
})

test('rapid removal and restoration cannot resurrect consent', async () => {
  const f = fixture()
  const [left, right] = (await f.state()).spaces
  await f.enable('one', left.account)
  await f.enable('two', right.account)
  await Promise.all([
    f.settings.experimental_set({ connection: JSON.stringify(b) }),
    f.settings.experimental_set({ connection: JSON.stringify([a, b]) }),
  ])
  assert.equal(f.kv.has('share:one'), false)
  assert.equal(f.kv.has('share:two'), true)
})

test('reader RPC uses the exact active connection and client caller', async () => {
  const f = fixture()
  const [left, right] = (await f.state()).spaces
  const target = {
    space: a.space,
    repo: a.identifier,
    collection: 'at.droidspace.project.thread',
    rkey: 'example',
  }
  const request = { action: 'read', me: a.identifier, target }
  let reads = 0
  f.hooks.projectState = (c) => {
    reads++
    assert.equal(c.space, a.space)
    const { space, ...record } = target
    return {
      snapshot: {
        space,
        records: [
          {
            ...record,
            value: {
              $type: target.collection,
              title: 'Demo',
              createdAt: '2026-02-01T00:00:00.000Z',
            },
          },
        ],
      },
      revisions: new Map([[identity(target), 'revision']]),
    }
  }
  const call = (binding, caller = ctx) => f.rpc.conversation({ binding, request }, caller)
  assert.equal(await call(right.target), null)
  assert.equal(
    await call({ ...left.target, connectionId: right.target.connectionId }),
    null,
  )
  assert.equal(
    await call(left.target, { ...ctx, experimental_caller: { kind: 'agent' } }),
    null,
  )
  assert.equal(reads, 0)
  assert.equal((await call(left.target)).item.text, 'Demo')
  // `changed` drops everything that a panel shows, with the answer that somebody waits for.
  const ask = async (approval) =>
    f.rpc.conversation(
      {
        binding: left.target,
        request: { ...request, action: 'ask', to: b.identifier, text: 'Why?', ...approval },
      },
      ctx,
    )
  f.hooks.extra = true
  f.hooks.publish = true
  const { approval } = await ask()
  f.published.length = 0
  assert.equal((await ask({ approval })).published, true)
  assert.deepEqual(f.published, ['updated'])
  const before = reads
  await f.rpc.disconnect(left.target, ctx)
  assert.equal(await call(left.target), null)
  assert.equal(reads, before)
})

test('a receipt belongs to the publishing project and is not a retry grant', async () => {
  const f = fixture()
  const [left] = (await f.state()).spaces
  await f.enable('one', left.account)
  const thread = f.thread('Finding evidence', 'one')
  await f.turn(thread)
  assert.equal(f.hooks.draft.title, 'Finding evidence')
  const [own, other] = (await f.state()).spaces
  assert.equal(own.groups[0].recent[0].state, 'published')
  assert.deepEqual(other.groups[0].recent, [])
  await f.turn(thread)
  assert.equal(f.sent.length, 1)
})

test('only opted-in disconnects offer a local shortcut, with fresh review and no inherited sharing', async () => {
  const f = fixture(a)
  const view = await f.state()
  await f.enable('one', view.account)
  assert.equal(await f.rpc.disconnect({ ...view.target, remember: true }, ctx), true)
  const { saved } = await f.state()
  assert.equal(saved.length, 1)
  assert.ok(!JSON.stringify(saved).includes(a.profile))
  const { id } = saved[0]
  const call = (action, token) => f.rpc.reconnect({ action, id, token }, ctx)
  assert.equal(await call('confirm', 'no'), false)
  const first = await call('review')
  assert.deepEqual(first.readers, [a.identifier])
  f.hooks.extra = true
  assert.equal(await call('confirm', first.token), false)
  const second = await call('review')
  f.hooks.manage = true
  assert.equal(await call('confirm', second.token), false)
  const owner = await call('review')
  assert.equal(owner.manage, true)
  assert.equal(await call('confirm', owner.token), true)
  assert.equal((await f.state()).canManage, true)
  assert.equal(await call('confirm', second.token), false)
  const after = await f.state()
  assert.deepEqual(after.groups, [])
  assert.deepEqual(after.saved, [])
  assert.equal(await f.rpc.disconnect(after.target, ctx), true)
  assert.deepEqual((await f.state()).saved, [])
})

test('cross-project section requires audience consent and never falls back to another Space', async () => {
  const f = fixture()
  const [left, right] = (await f.state()).spaces
  await f.enable('one', left.account)
  await f.enable('two', right.account)
  const sectionId = f.kv.get('share:one').sectionId
  const root = f.thread('moved', 'two', null, sectionId)
  const child = f.thread('child', 'two', root.id)
  const scope = {
    projectId: 'one',
    ...left.account,
    sectionId,
    anyProject: true,
    consent: true,
  }
  await f.turn(root)
  assert.equal(await f.rpc.scope({ ...scope, consent: false }, ctx), false)
  assert.equal(await f.rpc.scope({ ...scope, readers: [] }, ctx), false)
  assert.deepEqual(f.sent, [])
  // Opening it is a change that a panel tells. Its answer names it.
  const opened = await f.rpc.scope(scope, ctx)
  assert.equal(typeof opened, 'string')
  assert.equal((await f.state()).spaces[0].groups[0].opened.id, opened)
  await f.turn(root)
  await f.turn(child)
  await f.turn(f.thread('unrelated', 'third', null, null))
  await f.turn(f.thread('private', 'two', root.id, 'private'))
  await f.turn(f.thread('another', 'third', root.id))
  assert.deepEqual(f.sent, [
    [a.space, 'moved'],
    [a.space, 'child'],
  ])
  for (const thread of [root, child]) {
    const status = JSON.parse(
      await f.tools.droidspace_status.execute(
        {},
        {
          threadId: thread.id,
          projectId: thread.projectId,
          signal: new AbortController().signal,
        },
      ),
    )
    assert.equal(status.sharing, 'configured')
    assert.equal(status.recent.length, 1)
  }
  assert.equal(await f.rpc.scope({ ...scope, anyProject: false }, ctx), true)
  await f.turn(f.thread('later', 'two', null, sectionId))
  assert.equal(f.sent.length, 2)
})

test('sharing says when it was turned on, and no other change moves that time', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 })
  const f = fixture(a)
  const { account } = await f.state()
  const id = await f.enable('one', account)
  const group = async () => (await f.state()).groups[0]
  // The answer names the change, so that the panel knows its own.
  assert.equal(id, (await group()).sectionId)
  assert.equal((await group()).since, 1_700_000_000_000)
  const change = { projectId: 'one', ...account, sectionId: id, consent: true }
  const policy = { secret: 'skip', 'private-address': 'skip', 'local-path': 'share' }
  t.mock.timers.tick(60_000)
  assert.equal(await f.rpc.filter({ ...change, policy }, ctx), true)
  assert.ok(await f.rpc.scope({ ...change, anyProject: true }, ctx))
  assert.ok(f.kv.get('share:one').started >= 1_700_000_060_000)
  assert.equal((await group()).since, 1_700_000_000_000)
  // It is told, and can be stopped, while nobody can reach the Space.
  f.hooks.stopped = a.space
  assert.equal((await f.state()).account, null)
  assert.equal((await group()).since, 1_700_000_000_000)
  assert.equal(await f.rpc.stop({ projectId: 'one', sectionId: id }, ctx), true)
  assert.deepEqual((await f.state()).groups, [])
  delete f.hooks.stopped
  t.mock.timers.tick(60_000)
  assert.notEqual(await f.enable('one', account), id)
  assert.equal((await group()).since, 1_700_000_120_000)
  // From before this was recorded. An edit doesn't make up a time.
  const { since, ...old } = f.kv.get('share:one')
  f.kv.set('share:one', old)
  assert.equal(since, 1_700_000_120_000)
  const edit = { ...change, sectionId: old.sectionId, policy }
  assert.equal(await f.rpc.filter(edit, ctx), true)
  assert.equal('since' in (await group()), false)
})

async function widening(t) {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 })
  const f = fixture(a)
  const { account } = await f.state()
  const sectionId = await f.enable('one', account)
  const change = { projectId: 'one', ...account, sectionId, consent: true }
  return {
    ...f,
    change,
    tick: () => t.mock.timers.tick(60_000),
    // As the panel gets it, with the check that drops what the contract lacks.
    group: async () =>
      contract.sharing.output.parse(await f.rpc.sharing(null, ctx)).groups[0],
    scope: async (anyProject) =>
      contract.scope.output.parse(await f.rpc.scope({ ...change, anyProject }, ctx)),
    filter: async (more) => {
      const all = { secret: 'redact', 'private-address': 'share', 'local-path': 'share' }
      const policy = { ...all, ...more }
      return contract.filter.output.parse(await f.rpc.filter({ ...change, policy }, ctx))
    },
  }
}

test('a section opened to other projects says since when, until it is limited', async (t) => {
  const f = await widening(t)
  assert.equal('opened' in (await f.group()), false)
  f.tick()
  const id = await f.scope(true)
  assert.equal(typeof id, 'string')
  assert.deepEqual((await f.group()).opened, { id, at: 1_700_000_060_000 })
  // Neither the same setting again nor a filter is a new opening.
  f.tick()
  assert.equal(await f.scope(true), true)
  assert.equal(await f.filter({ secret: 'skip' }), true)
  assert.deepEqual((await f.group()).opened, { id, at: 1_700_000_060_000 })
  assert.equal(await f.scope(false), true)
  assert.equal('opened' in (await f.group()), false)
  assert.equal('opened' in f.kv.get('share:one'), false)
  const again = await f.scope(true)
  assert.notEqual(again, id)
  assert.equal((await f.group()).opened.id, again)
  // It is told while nobody can reach the Space.
  f.hooks.stopped = a.space
  assert.equal((await f.state()).groups[0].opened.id, again)
})

test('a filter that lets more through says what, and what it was before', async (t) => {
  const f = await widening(t)
  assert.equal(await f.filter({ secret: 'skip', 'local-path': 'redact' }), true)
  assert.equal('loosened' in (await f.group()), false, 'stricter is no news')
  f.tick()
  const first = await f.filter({ secret: 'skip' })
  assert.equal(typeof first, 'string')
  const path = { id: first, at: 1_700_000_060_000, from: { 'local-path': 'redact' } }
  assert.deepEqual((await f.group()).loosened, [path])
  // A second change doesn't hide the first.
  f.tick()
  const second = await f.filter({})
  const secret = { id: second, at: 1_700_000_120_000, from: { secret: 'skip' } }
  assert.deepEqual((await f.group()).loosened, [path, secret])
  // One stricter and one looser at the same time is still a looser one.
  f.tick()
  assert.equal(await f.filter({ 'private-address': 'skip' }), true)
  const third = await f.filter({ 'private-address': 'redact', 'local-path': 'skip' })
  assert.equal(typeof third, 'string')
  const loosened = [
    secret,
    { id: third, at: 1_700_000_180_000, from: { 'private-address': 'skip' } },
  ]
  assert.deepEqual((await f.group()).loosened, loosened)
  // Nothing is looser than it was, so nothing is left to tell.
  const strict = { secret: 'skip', 'private-address': 'skip', 'local-path': 'skip' }
  assert.equal(await f.filter(strict), true)
  assert.equal('loosened' in (await f.group()), false)
  assert.equal('loosened' in f.kv.get('share:one'), false)
})

test('a filter that goes two steps looser goes back to the strictest', async (t) => {
  const f = await widening(t)
  await f.filter({ 'local-path': 'skip' })
  const one = await f.filter({ 'local-path': 'redact' })
  const two = await f.filter({})
  const loosened = async () =>
    (await f.group()).loosened?.map(({ id, from }) => [id, from['local-path']])
  assert.deepEqual(await loosened(), [
    [one, 'skip'],
    [two, 'redact'],
  ])
  // Half the way back ends the second change only.
  assert.equal(await f.filter({ 'local-path': 'redact' }), true)
  assert.deepEqual(await loosened(), [[one, 'skip']])
})

test('taking a change of the filter back never loosens what is stored', async (t) => {
  const f = await widening(t)
  const send = async (more) => {
    const input = contract.filter.input.parse({ ...f.change, ...more })
    return contract.filter.output.parse(await f.rpc.filter(input, ctx))
  }
  const stored = () => f.kv.get('share:one').policy
  await f.filter({ 'local-path': 'redact' })
  await f.filter({})
  // The panel still shows this when another browser makes the other kinds stricter.
  assert.equal(await f.filter({ secret: 'skip', 'private-address': 'skip' }), true)
  const back = { policy: { 'local-path': 'redact' }, tighten: true }
  assert.equal(await send(back), true)
  const all = { secret: 'skip', 'private-address': 'skip', 'local-path': 'redact' }
  assert.deepEqual(stored(), all)
  assert.equal('loosened' in (await f.group()), false)
  // Also not for the same kind, and not by a panel that sends every kind.
  await send({ policy: { 'local-path': 'skip' } })
  assert.equal(await send(back), true)
  const old = { secret: 'redact', 'private-address': 'share', 'local-path': 'redact' }
  assert.equal(await send({ policy: old, tighten: true }), true)
  assert.deepEqual(stored(), { ...all, 'local-path': 'skip' })
  // Without that word, only the kinds that are named change, in both directions.
  assert.equal(typeof (await send({ policy: { secret: 'redact' } })), 'string')
  assert.deepEqual(stored(), { ...all, secret: 'redact', 'local-path': 'skip' })
  // Nothing to change is not a change that was saved.
  const { started } = f.kv.get('share:one')
  assert.equal(await send({ policy: {} }), false)
  assert.equal(await send({ policy: {}, tighten: true }), false)
  assert.equal(f.kv.get('share:one').started, started)
  // Limiting a section leaves its filter alone.
  await f.scope(true)
  await f.scope(false)
  assert.deepEqual(stored(), { ...all, secret: 'redact', 'local-path': 'skip' })
})

test('sections from before widening was recorded still load, share and change', async (t) => {
  const f = await widening(t)
  await f.scope(true)
  await f.filter({ 'local-path': 'skip' })
  await f.filter({})
  // An older version keeps what it doesn't know, and changes the rest.
  const newer = f.kv.get('share:one')
  const policy = { ...newer.policy, 'local-path': 'skip' }
  f.kv.set('share:one', { ...newer, anyProject: false, policy })
  let group = await f.group()
  assert.equal('opened' in group || 'loosened' in group, false)
  const { opened, loosened, ...older } = newer
  assert.ok(opened && loosened)
  f.kv.set('share:one', older)
  group = (await f.state()).groups[0]
  assert.equal(group.enabled, true)
  assert.equal(group.anyProject, true)
  assert.equal('opened' in group || 'loosened' in group, false)
  await f.turn(f.thread('old', 'one'))
  assert.deepEqual(f.sent, [[a.space, 'old']])
  // It was open already. Nobody opened it now.
  assert.equal(await f.scope(true), true)
  assert.equal('opened' in (await f.group()), false)
  assert.equal(await f.scope(false), true)
})

async function onAndOff(t) {
  const f = await widening(t)
  const { sectionId } = f.kv.get('share:one')
  const { account } = await f.state()
  return {
    ...f,
    sectionId,
    enable: (projectId) => f.enable(projectId, account),
    stop: async () => {
      f.tick()
      return f.rpc.stop({ projectId: 'one', sectionId }, ctx)
    },
    ended: async () => contract.sharing.output.parse(await f.rpc.sharing(null, ctx)).ended,
  }
}

test('sharing that was on and is off again says when, and how much was sent', async (t) => {
  const f = await onAndOff(t)
  assert.deepEqual(await f.ended(), [])
  await f.turn(f.thread('first', 'one'))
  await f.turn(f.thread('second', 'one'))
  assert.deepEqual(await f.ended(), [], 'it is still on')
  assert.equal(await f.stop(), true)
  const [{ last, ...row }] = await f.ended()
  assert.deepEqual(row, {
    projectId: 'one',
    sectionId: f.sectionId,
    space: a.space,
    did: a.identifier,
    since: 1_700_000_000_000,
    until: 1_700_000_060_000,
    confirmed: true,
    count: 2,
  })
  assert.match(last, /^group_[a-f0-9]{32}:\d{16}$/)
  // Another section is another matter.
  await f.enable('one')
  assert.equal((await f.ended()).length, 1)
  // Nobody else is told, and after 14 days nobody at all.
  const other = { ...ctx, experimental_caller: { kind: 'plugin', pluginId: 'other' } }
  assert.equal((await f.rpc.sharing(null, other)).ended, undefined)
  const day = 24 * 60 * 60_000
  t.mock.timers.tick(14 * day - 1000)
  assert.equal((await f.ended()).length, 1)
  t.mock.timers.tick(2000)
  assert.deepEqual(await f.ended(), [])
  const next = f.kv.get('share:one').sectionId
  assert.equal(await f.rpc.stop({ projectId: 'one', sectionId: next }, ctx), true)
  assert.deepEqual(
    [...f.kv.keys()].filter((id) => id.startsWith('ended:')),
    ['ended:' + next],
    'old ones are removed',
  )
})

test('on and off again without a message says nothing', async (t) => {
  const f = await onAndOff(t)
  // Skipped by the filter, so it stayed here.
  await f.filter({ secret: 'skip' })
  f.tick()
  await f.turn(f.thread('password=hunter2', 'one'))
  assert.equal(f.sent.length, 0)
  assert.equal(await f.stop(), true)
  assert.deepEqual(await f.ended(), [])
})

test('a write that was under way when sharing stopped still counts', async (t) => {
  for (const fails of [false, true]) {
    t.mock.timers.reset()
    const f = await onAndOff(t)
    const reached = Promise.withResolvers()
    const go = Promise.withResolvers()
    f.hooks.write = () => (reached.resolve(), go.promise)
    const turn = f.turn(f.thread('late', 'one'))
    await reached.promise
    assert.equal(await f.stop(), true)
    let [row] = await f.ended()
    assert.equal(row.confirmed, false)
    assert.equal('count' in row, false)
    assert.ok(row.last)
    if (fails) go.reject(Error('lost'))
    else go.resolve()
    await turn
    ;[row] = await f.ended()
    assert.deepEqual([row.confirmed, row.count], fails ? [false, undefined] : [true, 1])
  }
})

test('what was sent is not forgotten when other sections send much more', async (t) => {
  const f = await onAndOff(t)
  await f.turn(f.thread('first', 'one'))
  assert.equal(await f.stop(), true)
  const receipts = 'publication:receipts:v1'
  const [mine] = f.kv.get(receipts)
  const others = (updatedAt) =>
    Array.from({ length: 100 }, (_, i) => ({
      scope: 'f'.repeat(64),
      turnKey: `group_${'e'.repeat(32)}:${String(i).padStart(16, '0')}`,
      state: 'published',
      updatedAt,
    }))
  const now = Date.now()
  f.kv.set(receipts, others(now))
  const [row] = await f.ended()
  assert.deepEqual([row.confirmed, row.count, row.last], [true, 1, mine.turnKey])
  // Receipts were lost while it was on, so nobody knows the number.
  const id = await f.enable('one')
  f.tick()
  await f.turn(f.thread('next', 'one'))
  f.kv.set(receipts, [...f.kv.get(receipts).slice(0, 1), ...others(now + 1).slice(1)])
  assert.equal(await f.rpc.stop({ projectId: 'one', sectionId: id }, ctx), true)
  const second = (await f.ended()).find((ended) => ended.sectionId === id)
  assert.deepEqual([second.confirmed, second.count], [true, undefined])
  // A full list lost nothing of this section if it still has older ones.
  f.tick()
  const full = await f.enable('one')
  await f.turn(f.thread('last', 'one'))
  f.kv.set(receipts, [...f.kv.get(receipts).slice(0, 1), ...others(now).slice(1)])
  assert.equal(await f.rpc.stop({ projectId: 'one', sectionId: full }, ctx), true)
  const third = (await f.ended()).find((ended) => ended.sectionId === full)
  assert.deepEqual([third.confirmed, third.count], [true, 1])
})

test('sharing stops although nothing can be noted about it', async (t) => {
  const f = await onAndOff(t)
  await f.turn(f.thread('first', 'one'))
  f.kv.set('publication:receipts:v1', 'broken')
  assert.equal(await f.stop(), true)
  assert.equal(f.kv.has('share:one'), false)
  assert.deepEqual((await f.rpc.sharing(null, ctx)).groups, [])
  // Turned on before the time was recorded: there is nothing to say either.
  f.kv.delete('publication:receipts:v1')
  const id = await f.enable('one')
  const { since, ...older } = f.kv.get('share:one')
  assert.ok(since)
  f.kv.set('share:one', older)
  await f.turn(f.thread('second', 'one'))
  assert.equal(await f.rpc.stop({ projectId: 'one', sectionId: id }, ctx), true)
  assert.deepEqual(
    (await f.ended()).filter((row) => row.sectionId === id),
    [],
  )
})

test('what is turned on is told without asking a Space, even while one never answers', async () => {
  const f = fixture()
  const [left] = (await f.state()).spaces
  const id = await f.enable('one', left.account)
  const opened = f.hooks.opened
  const never = Promise.withResolvers()
  f.hooks.history = () => never.promise
  const waiting = f.state()
  const [group] = (await f.rpc.sharing(null, ctx)).groups
  assert.deepEqual([group.projectId, group.sectionId, group.name], ['one', id, group.name])
  assert.ok(group.since)
  assert.deepEqual((await f.rpc.sharing(null, ctx)).lookups, [])
  assert.ok(f.hooks.opened <= opened + 1, 'only the read that waits')
  const other = { ...ctx, experimental_caller: { kind: 'plugin', pluginId: 'other' } }
  assert.deepEqual(await f.rpc.sharing(null, other), { groups: [], lookups: [] })
  never.resolve()
  delete f.hooks.history
  await waiting
  // The reason for a pause comes with the state.
  f.hooks.extra = true
  assert.equal((await f.state()).spaces[0].groups[0].paused, 'readers')
})

test('only the person’s page learns what a thread didn’t share', async () => {
  const f = fixture(a)
  assert.ok(await f.enable('one', (await f.state()).account))
  await f.turn(f.thread('normal', 'one'))
  const ask = (caller) =>
    f.rpc.unshared(
      { threadId: 'normal', texts: true },
      { ...ctx, experimental_caller: caller },
    )
  assert.deepEqual(await ask(ctx.experimental_caller), { automatic: false, rows: [] })
  for (const caller of [{ kind: 'plugin', pluginId: 'other' }, { kind: 'agent' }, {}])
    assert.equal(await ask(caller), null)
})

test('mirror turns never publish, even inside an enabled section', async () => {
  const f = fixture(a)
  assert.ok(await f.enable('one', (await f.state()).account))
  const mirror = f.thread('viewer', 'one')
  mirror.providerId = 'droidspace-mirror'
  await f.turn(mirror)
  const changed = f.thread('changed', 'one')
  f.start(changed)
  changed.providerId = 'droidspace-mirror'
  await f.idle(changed)
  await f.turn(f.thread('normal', 'one'))
  assert.deepEqual(f.sent, [[a.space, 'normal']])
})

test('native mirrors reauthorize, deduplicate, respect archives and never copy transcript data', async () => {
  const f = fixture([a, b])
  const ref = {
    repo: b.identifier,
    rkey: 'same-key',
    collection: 'at.droidspace.project.thread',
  }
  f.hooks.records = [
    { ...ref, value: { title: 'Personal text' } },
    { ...ref, repo: a.identifier },
  ]
  const [left, right] = (await f.state()).spaces
  const input = {
    binding: left.target,
    projectId: 'garden',
    repo: ref.repo,
    rkey: ref.rkey,
    title: 'Local title',
    consent: true,
  }
  const run = (changes = {}) => f.rpc.mirror({ ...input, ...changes }, ctx)
  assert.equal(await run({ repo: a.identifier }), null)
  assert.equal(await run({ rkey: 'unknown' }), null)
  assert.equal(await run({ binding: right.target }), null)
  assert.equal(
    await f.rpc.mirror(input, { ...ctx, experimental_caller: { kind: 'plugin' } }),
    null,
  )
  assert.equal(f.threads.size, 0)
  const [first, second] = await Promise.all([run(), run()])
  assert.equal(first.created, true)
  assert.equal(second.created, false)
  assert.equal(first.id, second.id)
  const t = f.threads.get(first.id)
  assert.equal(t.title, 'Shared · Local title')
  assert.equal(t.prompt, 'Open shared conversation')
  assert.equal(t.providerId, 'droidspace-mirror')
  assert.doesNotMatch(JSON.stringify(t), /Personal text|did:|same-key/)
  t.archivedAt = Date.now()
  assert.equal((await run()).archived, true)
  assert.equal(f.threads.size, 1)
  const next = await run({ projectId: 'garden2' })
  assert.notEqual(next.id, first.id)
  const [one, two] = (await f.state()).spaces
  assert.equal(one.mirrors.length, 2)
  assert.equal(two.mirrors.length, 0)
  f.hooks.records = []
  assert.equal(await run(), null)
  assert.deepEqual((await f.state()).spaces[0].mirrors, [])
  assert.deepEqual(f.sent, [])
})

test('disconnect during a mirror request cancels creation', async () => {
  const f = fixture(a)
  const binding = (await f.state()).target
  const repo = b.identifier,
    rkey = 'remote'
  f.hooks.records = [{ repo, rkey, collection: 'at.droidspace.project.thread' }]
  f.hooks.history = () => f.settings.experimental_set({ connection: '' })
  assert.equal(
    await f.rpc.mirror(
      { binding, projectId: 'garden', repo, rkey, title: 'Local title', consent: true },
      ctx,
    ),
    null,
  )
  assert.equal(f.threads.size, 0)
})

test('shared exchanges use native prompts and scoped bridge replies with durable receipts', async () => {
  const { registerMirror, timelinePairs } = await import('./mirrors.ts')
  const repo = b.identifier
  const target = {
    repo,
    space: a.space,
    collection: 'at.droidspace.project.thread',
    rkey: 'thread',
  }
  const common = { thread: target, kind: 'exchange', createdAt: '2026-01-02T00:00:00Z' }
  const collection = 'at.droidspace.project.message'
  const prompt = {
    repo,
    collection,
    rkey: 'question',
    value: { ...common, speaker: 'user', text: 'Hello' },
  }
  const answer = {
    repo,
    collection,
    rkey: 'answer',
    value: {
      ...common,
      speaker: 'assistant',
      replyTo: { ...target, collection, rkey: 'question' },
      text: '**Markdown**\n```ui\nhello\n```',
    },
  }
  const pairs = timelinePairs(
    target,
    [answer, prompt, { ...answer, repo: a.identifier }],
    '@bob.test',
  )
  assert.equal(pairs.length, 1)
  assert.equal(pairs[0].reply, '**Markdown**\n```text\nhello\n```')
  assert.equal(timelinePairs(target, [answer], 'Bob').length, 0)
  const calls = [],
    kv = new Map()
  const thread = {
    id: 'mirror',
    projectId: 'garden',
    providerId: 'droidspace-mirror',
    originPluginId: 'droidspace',
    status: 'idle',
  }
  let idle, options
  const bb = {
    events: {
      on(_, fn) {
        idle = fn
      },
    },
    providers: {
      register(p) {
        options = p.deriveProviderOptions
      },
    },
    storage: { kv },
    sdk: {
      threads: {
        get: async () => thread,
        send: async (command) => {
          calls.push(command)
          const context = { threadId: thread.id, projectId: thread.projectId }
          assert.equal(options({ ...context, projectId: 'other' }).exchange, null)
          const { exchange } = options(context)
          assert.equal(exchange.prompt, command.input[0].text)
          idle({ thread, lastAssistantText: exchange.reply })
        },
      },
    },
  }
  const run = () =>
    registerMirror(bb)(thread.id, thread.projectId, 'digest', pairs, () => true)
  assert.equal(await run(), 'ready')
  assert.equal(await run(), 'ready')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].input[0].text, '@bob.test · Shared prompt\n\nHello')
  assert.deepEqual(calls[0].input[0].mentions, [])
  assert.equal(options({ threadId: thread.id, projectId: thread.projectId }).exchange, null)
  kv.clear()
  bb.sdk.threads.send = async () => idle({ thread, lastAssistantText: 'wrong' })
  assert.equal(await run(), 'interrupted')
  assert.equal(await run(), 'interrupted')
})

test('thread diagnostics distinguish uncertain delivery from matching records without disclosure or retry', async () => {
  const f = fixture(a)
  await f.enable('one', (await f.state()).account)
  const thread = f.thread('privateText', 'one')
  const context = {
    threadId: thread.id,
    projectId: 'one',
    signal: new AbortController().signal,
  }
  const call = async (name) => JSON.parse(await f.tools[name].execute({}, context))
  await f.turn(f.thread('sibling', 'one'))
  f.hooks.dispatch = () => {
    throw Error('sensitive server detail')
  }
  await f.turn(thread)
  let reads = 0
  f.hooks.history = () => {
    reads++
  }
  const local = await call('droidspace_status')
  assert.equal(local.recent.length, 1)
  assert.equal(local.recent[0].state, 'unconfirmed')
  assert.equal(local.recent[0].failedAt, 'append')
  assert.deepEqual(JSON.parse((await f.tools.cli.run(['status'], context)).stdout), local)
  assert.equal(reads, 0)
  const missing = await call('droidspace_check')
  assert.equal(missing.linked, false)
  assert.equal(missing.recent[0].replyFound, false)
  const turn = f.kv.get('publication:receipts:v1')[0].turnKey
  const ref = {
    space: a.space,
    repo: a.identifier,
    collection: 'at.droidspace.project.thread',
    rkey: turn.split(':')[0],
  }
  const message = {
    repo: a.identifier,
    collection: 'at.droidspace.project.message',
    value: { thread: ref, kind: 'exchange', text: 'untrusted remote content' },
  }
  f.hooks.records = [
    { ...ref, value: {} },
    { ...message, rkey: turn + ':q' },
    { ...message, repo: b.identifier, rkey: turn + ':r' },
  ]
  const partial = await call('droidspace_check')
  assert.equal(partial.linked, true)
  assert.equal(partial.recent[0].promptFound, true)
  assert.equal(partial.recent[0].replyFound, false)
  f.hooks.records.push({ ...message, rkey: turn + ':r' })
  const remote = await call('droidspace_check')
  assert.equal(remote.recent[0].replyFound, true)
  assert.doesNotMatch(
    JSON.stringify([local, remote]),
    /privateText|sibling|sensitive|untrusted|did:|private-alpha/,
  )
  assert.deepEqual(await call('droidspace_status'), local)
  assert.deepEqual(f.sent, [[a.space, 'sibling']])
  f.hooks.extra = true
  assert.deepEqual(await call('droidspace_check'), { access: 'unverified' })
  assert.equal(reads, 3)
  assert.equal((await f.tools.cli.run(['check', 'other'], context)).exitCode, 2)
})

test('a filtered reply reaches status and panel state as a category only', async () => {
  const f = fixture(a)
  const { account } = await f.state()
  await f.enable('one', account)
  const policy = { secret: 'skip', 'local-path': 'redact', 'private-address': 'share' }
  const { sectionId } = f.kv.get('share:one')
  const change = { ...account, projectId: 'one', sectionId, policy, consent: true }
  assert.equal(await f.rpc.filter(change, { ...ctx, experimental_caller: {} }), false)
  assert.equal(await f.rpc.filter({ ...change, readers: [] }, ctx), false)
  assert.equal(await f.rpc.filter(change, ctx), true)
  const input = contract.filter.input
  assert.ok(input.safeParse(change).success)
  assert.ok(!input.safeParse({ ...change, policy: { ...policy, secret: 'share' } }).success)
  const thread = f.thread('password=hunter2', 'one')
  await f.turn(thread)
  assert.deepEqual(f.sent, [])
  const context = { threadId: thread.id, projectId: 'one' }
  const { stdout } = await f.tools.cli.run(['status'], context)
  const [recent] = JSON.parse(stdout).recent
  assert.equal(recent.state, 'skipped')
  assert.equal(recent.reason, 'secret')
  assert.match(recent.explanation, /password, key or token/)
  const state = contract.state.output.parse(await f.state())
  const [group] = (state.spaces?.[0] ?? state).groups
  assert.equal(group.recent[0].reason, 'secret')
  assert.deepEqual(group.policy, policy)
  assert.ok(!(stdout + JSON.stringify([state, ...f.kv])).includes('hunter2'))
})

test('thread diagnostics discard results after a move during a read', async () => {
  const f = fixture(a)
  await f.enable('one', (await f.state()).account)
  const t = f.thread('private', 'one')
  const context = { threadId: t.id, projectId: 'one' }
  f.hooks.history = () => {
    t.sectionId = 'elsewhere'
  }
  const result = JSON.parse(await f.tools.droidspace_check.execute({}, context))
  assert.ok(result.error)
  assert.equal(result.recent, undefined)
  assert.equal(
    JSON.parse(await f.tools.droidspace_status.execute({}, context)).sharing,
    'outside-section',
  )
})

test('write diagnostics retain only safe HTTP and RPC details, in both tools', async () => {
  const f = fixture(a)
  await f.enable('one', (await f.state()).account)
  for (const code of ['Forbidden', 'sensitive payload']) {
    const thread = f.thread(code, 'one')
    f.hooks.write = () => {
      throw Object.assign(Error('private prompt'), {
        response: { status: 403, headers: { authorization: 'private token' } },
        error: code,
      })
    }
    await f.turn(thread)
    const ctx = { threadId: thread.id, projectId: 'one' }
    const expected = { code: code === 'Forbidden' ? code : 'Unknown', status: 403 }
    for (const name of ['droidspace_status', 'droidspace_check']) {
      const result = JSON.parse(await f.tools[name].execute({}, ctx))
      assert.equal(result.recent[0].failedAt, 'write')
      assert.deepEqual(result.recent[0].failure, expected)
    }
    assert.doesNotMatch(
      JSON.stringify(f.kv.get('publication:receipts:v1')),
      /private|sensitive/,
    )
  }
})

test('repair checks only the selected writer from the panel and rejects stale approvals', async () => {
  const f = fixture()
  const [left, right] = (await f.state()).spaces
  const binding = left.target
  const checked = []
  f.hooks.registration = ({ space }) => {
    checked.push(space)
    return { state: 'removed' }
  }
  const external = { ...ctx, experimental_caller: { kind: 'plugin', pluginId: 'external' } }
  assert.equal((await f.rpc.repair({ binding }, external)).status, 'denied')
  const mixed = { ...binding, connectionId: right.target.connectionId }
  assert.equal((await f.rpc.repair({ binding: mixed }, ctx)).status, 'unavailable')
  const approval = { id: 'stale', callback: 'private' }
  assert.equal((await f.rpc.repair({ binding, approval }, ctx)).status, 'expired')
  assert.deepEqual(checked, [])
  assert.deepEqual(await f.rpc.repair({ binding }, ctx), { status: 'removed' })
  assert.deepEqual(checked, [a.space])
  assert.deepEqual(f.sent, [])
})

test('repair preflight reports only the stage and never runs outside the section', async () => {
  const f = fixture(a)
  await f.enable('one', (await f.state()).account)
  const thread = f.thread('test', 'one')
  const run = (threadId) =>
    f.tools.cli.run(['check-repair'], {
      threadId,
      projectId: 'one',
      signal: ctx.experimental_signal,
    })
  let calls = 0
  f.hooks.registration = () => {
    calls++
    throw new TypeError('private')
  }
  assert.deepEqual(JSON.parse((await run('unknown')).stdout), {
    sharing: 'outside-section',
  })
  assert.deepEqual(JSON.parse((await run(thread.id)).stdout), {
    status: 'registration-TypeError',
  })
  assert.equal(calls, 1)
})

test('watch delivers new exchanges through native idle turns with the panel closed and never replays old or local activity', async () => {
  const f = fixture(a)
  const binding = (await f.state()).target
  const repo = b.identifier,
    projectId = 'garden'
  const ref = {
    space: a.space,
    repo,
    rkey: 'thread',
    collection: 'at.droidspace.project.thread',
  }
  const msg = 'at.droidspace.project.message'
  const records = (f.hooks.records = [{ ...ref, value: { title: 'Example' } }])
  const input = {
    binding,
    projectId,
    repo,
    rkey: ref.rkey,
    title: 'Example',
    consent: true,
  }
  function addPair(key) {
    const q = { space: a.space, repo, collection: msg, rkey: key + '-q' }
    const common = { thread: ref, kind: 'exchange', createdAt: '2026-01-01T00:00:00Z' }
    records.push({ ...q, value: { ...common, speaker: 'user', text: 'prompt ' + key } })
    records.push({
      ...q,
      rkey: key + '-a',
      value: { ...common, speaker: 'assistant', text: 'reply ' + key, replyTo: q },
    })
  }
  addPair('old')
  const { id } = await f.rpc.mirror(input, ctx)
  let reads = 0
  f.hooks.history = () => {
    reads++
  }
  await f.sweep()
  assert.equal(reads, 0)
  assert.equal((await f.rpc.mirror({ ...input, watch: true }, ctx)).id, id)
  assert.equal((await f.state()).mirrors[0].watching, true)
  assert.doesNotMatch(
    JSON.stringify(f.kv.get('watch:' + id)),
    /title|prompt|reply|did:web:/,
  )
  await f.sweep()
  assert.deepEqual(f.imports, [])
  records.push({
    repo: a.identifier,
    rkey: 'my-reply',
    collection: msg,
    value: { thread: ref, kind: 'answer', text: 'Mine' },
  })
  await f.sweep()
  assert.deepEqual(f.imports, [])
  addPair('new')
  await f.sweep()
  await f.sweep()
  assert.deepEqual(
    f.imports.map((i) => [i.threadId, i.reply]),
    [[id, 'reply new']],
  )
  assert.deepEqual(f.sent, [])
  const t = f.threads.get(id)
  t.archivedAt = Date.now()
  addPair('later')
  await f.sweep()
  t.archivedAt = null
  const metadata = t.pluginMetadata
  t.pluginMetadata = { ...metadata, mirror: 'unrelated' }
  await f.sweep()
  t.pluginMetadata = metadata
  assert.equal(f.imports.length, 1)
  assert.equal(await f.rpc.stopWatching({ binding, id, projectId: 'other' }, ctx), false)
  assert.equal(await f.rpc.stopWatching({ binding, id, projectId }, ctx), true)
  await f.sweep()
  assert.equal(f.imports.length, 1)
  assert.ok(f.threads.has(id))
  assert.ok(!(await f.state()).mirrors[0].watching)
})

test('a reply watch never sends to the local agent and disconnect cancels an in-flight check', async () => {
  const f = fixture(a)
  const binding = (await f.state()).target
  const local = f.thread('real', 'garden')
  const repo = a.identifier
  const ref = {
    space: a.space,
    repo,
    rkey: 'mine',
    collection: 'at.droidspace.project.thread',
  }
  const records = (f.hooks.records = [{ ...ref, value: { title: 'Example' } }])
  const reply = {
    repo: b.identifier,
    rkey: 'existing',
    collection: 'at.droidspace.project.message',
    value: { kind: 'answer', thread: ref, text: 'private reply' },
  }
  const input = {
    binding,
    projectId: local.projectId,
    repo,
    rkey: ref.rkey,
    title: 'Example',
    consent: true,
    watch: true,
  }
  assert.equal(await f.rpc.mirror(input, ctx), null)
  records.push(reply)
  const { id } = await f.rpc.mirror(input, ctx)
  assert.notEqual(id, local.id)
  await f.sweep()
  assert.deepEqual(f.imports, [])
  records.push({ ...reply, rkey: 'another' })
  await f.sweep()
  assert.equal(f.imports.length, 1)
  assert.equal(f.imports[0].threadId, id)
  assert.doesNotMatch(f.imports[0].reply, /private reply/)
  records.push({ ...reply, rkey: 'late' })
  f.hooks.history = () => f.settings.experimental_set({ connection: '' })
  await f.sweep()
  assert.equal(f.imports.length, 1)
  assert.equal(f.kv.has('watch:' + id), false)
  assert.deepEqual(f.sent, [])
})

// A console that answers a wait only when the test says so.
function fakeConsole() {
  const waits = []
  const issued = []
  let closed = 0
  return {
    waits,
    issued,
    closed: () => closed,
    open: () => waits.filter((w) => w.open),
    pairedConsole: (profile) =>
      profile === 'private-alone' ? undefined : 'https://console.example.org',
    consoleRequest: () => ({
      async request(url, body, signal) {
        if (url === 'https://console.example.org/notify/token') {
          issued.push(body.space)
          return { token: 'token-' + issued.length }
        }
        assert.equal(url, 'https://console.example.org/notify/wait')
        return new Promise((resolve, reject) => {
          const wait = { ...body, open: true }
          const end = (fn, value) => {
            wait.open = false
            fn(value)
          }
          wait.changed = (...changed) => end(resolve, { changed, expired: [] })
          wait.fail = () => end(reject, Error('offline'))
          signal.addEventListener('abort', () => end(reject, signal.reason))
          waits.push(wait)
        })
      },
      close: async () => void closed++,
    }),
  }
}
async function until(ready, message = 'timed out') {
  const deadline = performance.now() + 5000
  while (!ready()) {
    assert.ok(performance.now() < deadline, message)
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}
const idle = () => new Promise((resolve) => setTimeout(resolve, 30))
async function running(t, initial, { watch = true, pair } = {}) {
  const console = fakeConsole()
  const f = fixture(initial, pair, false, undefined, console)
  const controller = new AbortController()
  const done = f.service(controller.signal)
  const stop = () => (controller.abort(), done)
  t.after(stop)
  const ref = {
    space: a.space,
    repo: b.identifier,
    rkey: 'thread',
    collection: 'at.droidspace.project.thread',
  }
  const records = (f.hooks.records = [{ ...ref, value: { title: 'Example' } }])
  let mirror
  const state = await f.state()
  const binding = state.target ?? state.spaces[0].target
  const input = { projectId: 'garden', repo: ref.repo, rkey: ref.rkey, title: 'Example' }
  if (watch)
    mirror = await f.rpc.mirror({ ...input, binding, consent: true, watch: true }, ctx)
  function add(key) {
    const q = { ...ref, collection: 'at.droidspace.project.message', rkey: key + '-q' }
    const common = { thread: ref, kind: 'exchange', createdAt: '2026-01-01T00:00:00Z' }
    records.push(
      { ...q, value: { ...common, speaker: 'user', text: 'prompt ' + key } },
      {
        ...q,
        rkey: key + '-a',
        value: { ...common, speaker: 'assistant', text: 'reply ' + key, replyTo: q },
      },
    )
  }
  const updates = () => f.published.filter((name) => name === 'updated').length
  let revision = 100
  // Answer the open request. The first answer only gives the starting number.
  async function change() {
    await until(() => console.open().length)
    const before = updates()
    const wait = console.open()[0]
    revision++
    wait.changed(...wait.tokens.map((_, i) => [i, revision]))
    await until(() => updates() >= before + wait.tokens.length)
    await until(() => console.open().length)
  }
  return { ...f, console, stop, binding, mirror, add, change, updates }
}

test('a change replays a watched reply at once and refreshes panels', async (t) => {
  const f = await running(t, a)
  assert.equal(f.settings.descriptors.quickUpdates.type, 'boolean')
  assert.equal(f.settings.descriptors.quickUpdates.default, true)
  await f.change()
  assert.deepEqual(f.hooks.registered.at(-1), [
    a.profile,
    { endpoint: 'https://console.example.org', token: 'token-1' },
  ])
  assert.deepEqual(f.imports, [])
  f.add('new')
  const cleared = f.published.filter((name) => name === 'changed').length
  await f.change()
  assert.deepEqual(
    f.imports.map((i) => i.reply),
    ['reply new'],
  )
  assert.equal(f.published.filter((name) => name === 'changed').length, cleared)
  await f.stop()
  assert.equal(f.console.closed(), 1)
})

test('without a watched conversation a change still registers and refreshes panels', async (t) => {
  const f = await running(t, [a, b], { watch: false })
  f.hooks.registered = []
  await f.change()
  assert.deepEqual(f.hooks.registered.map(([profile]) => profile).sort(), [
    a.profile,
    b.profile,
  ])
  assert.deepEqual(f.imports, [])
})

test('the minute check is skipped only while updates are proven, and at most five minutes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 })
  const f = await running(t, a)
  let reads = 0
  f.hooks.history = () => void reads++
  const sweep = async () => {
    const before = reads
    await f.sweep()
    return reads - before
  }
  assert.equal(await sweep(), 1)
  await f.change()
  assert.equal(await sweep(), 1, 'the first answer proves nothing')
  t.mock.timers.setTime(Date.now() + 5000)
  await f.change()
  for (let minute = 1; minute <= 4; minute++) {
    t.mock.timers.setTime(Date.now() + 60_000)
    assert.equal(await sweep(), 0, 'minute ' + minute)
  }
  t.mock.timers.setTime(Date.now() + 60_000)
  assert.equal(await sweep(), 1)
  t.mock.timers.setTime(Date.now() + 60_000)
  assert.equal(await sweep(), 0)
  // This check finds an exchange that no notification announced.
  f.add('unannounced')
  t.mock.timers.setTime(Date.now() + 5 * 60_000)
  assert.equal(await sweep(), 1)
  assert.equal(f.imports.length, 1)
  assert.equal(await sweep(), 1)
  await f.change()
  assert.equal(await sweep(), 0)
  f.console.open()[0].fail()
  await idle()
  assert.equal(await sweep(), 1)
})

test('an import that has to wait is retried by the next minute check', async (t) => {
  const f = await running(t, a)
  await f.change()
  f.threads.get(f.mirror.id).status = 'active'
  f.add('new')
  await f.change()
  assert.equal(f.imports.length, 0)
  f.threads.get(f.mirror.id).status = 'idle'
  await f.sweep()
  assert.equal(f.imports.length, 1)
  // That exchange had been announced, so updates are still trusted.
  let reads = 0
  f.hooks.history = () => void reads++
  await f.sweep()
  assert.equal(reads, 0)
})

test('a check that could not read every writer is repeated by the next minute check', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 })
  const f = await running(t, a)
  await f.change()
  f.hooks.unavailable = 1
  t.mock.timers.setTime(Date.now() + 5000)
  await f.change()
  assert.equal(f.imports.length, 0)
  // The writer's server answers again. Nothing announces that.
  delete f.hooks.unavailable
  f.add('missing')
  t.mock.timers.setTime(Date.now() + 60_000)
  await f.sweep()
  assert.equal(f.imports.length, 1)
})

test('a clock that is set back does not postpone the minute check', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 })
  const f = await running(t, a)
  await f.change()
  t.mock.timers.setTime(Date.now() + 5000)
  await f.change()
  // The registration is confirmed again after the step, so updates stay proven.
  t.mock.timers.setTime(Date.now() - 60_000)
  await f.state()
  f.hooks.read = []
  await f.sweep()
  assert.deepEqual(f.hooks.read, [a.profile])
})

test('a change to one Space checks only that Space', async (t) => {
  const f = await running(t, [a, b])
  const { spaces } = await f.state()
  // b wrote the fixture's records, so b watches a conversation of a's.
  const thread = {
    repo: a.identifier,
    rkey: 'other',
    collection: 'at.droidspace.project.thread',
  }
  f.hooks.records.push({ ...thread, value: { title: 'Other' } })
  const second = await f.rpc.mirror(
    {
      projectId: 'garden',
      repo: thread.repo,
      rkey: thread.rkey,
      title: 'Other',
      binding: spaces[1].target,
      consent: true,
      watch: true,
    },
    ctx,
  )
  assert.ok(second)
  await f.change()
  await f.sweep()
  f.hooks.read = []
  const before = f.updates()
  const [wait] = f.console.open()
  assert.equal(wait.tokens.length, 2)
  wait.changed([0, 900])
  await until(() => f.updates() > before)
  assert.deepEqual(f.hooks.read, [a.profile])
})

test('changing only quick updates keeps the history cache and an open review', async (t) => {
  let resets = 0
  const pair = () => ({ run: async () => ({}), reset: async () => void resets++ })
  const f = await running(t, a, { pair })
  const { cache } = f.hooks
  cache.set('kept', { repos: new Map() }, new Set(), cache.generation())
  await f.settings.experimental_set({ quickUpdates: false })
  assert.equal(cache.size, 1)
  assert.equal(resets, 0)
  await f.settings.experimental_set({ connection: JSON.stringify([a, b]) })
  assert.equal(cache.size, 0)
  assert.equal(resets, 1)
})

test('turning the setting off, disconnecting or replacing a Space stops requests for it', async (t) => {
  await t.test('setting', async (t) => {
    const f = await running(t, a)
    await f.change()
    const [wait] = f.console.open()
    const { length } = f.console.waits
    await f.settings.experimental_set({ quickUpdates: false })
    await until(() => !wait.open)
    f.hooks.registered = []
    f.add('new')
    await f.sweep()
    assert.equal(f.imports.length, 1, 'watching continues every minute')
    await idle()
    assert.equal(f.console.waits.length, length)
    assert.equal(f.console.issued.length, 1)
    assert.deepEqual(f.hooks.registered, [])
    await f.settings.experimental_set({ quickUpdates: true })
    await until(() => f.console.open().length)
    assert.equal(f.console.issued.length, 2)
  })
  await t.test('disconnect', async (t) => {
    const f = await running(t, [a, b])
    await f.change()
    const [wait] = f.console.open()
    assert.equal(wait.tokens.length, 2)
    f.hooks.registered = []
    assert.equal(await f.rpc.disconnect(f.binding, ctx), true)
    assert.equal(wait.open, false)
    await until(() => f.console.open().length)
    assert.deepEqual(f.console.issued.slice(2), [b.space])
    await f.change()
    assert.deepEqual([...new Set(f.hooks.registered.map(([p]) => p))], [b.profile])
  })
  await t.test('replace', async (t) => {
    const f = await running(t, a)
    await f.change()
    const [wait] = f.console.open()
    await f.settings.experimental_set({ connection: JSON.stringify(b) })
    await until(() => !wait.open && f.console.open().length)
    assert.deepEqual(f.console.issued, [a.space, b.space])
  })
  await t.test('while a check is running', async (t) => {
    const f = await running(t, a)
    f.add('late')
    f.hooks.history = () => f.settings.experimental_set({ connection: '' })
    const before = f.updates()
    await until(() => f.console.open().length)
    f.console.open()[0].changed([0, 100])
    await until(() => !f.kv.has('watch:' + f.mirror.id))
    await idle()
    assert.deepEqual(f.imports, [])
    // Only what was turned on for the old connection got reset. The check announces nothing.
    assert.equal(f.updates(), before + 1)
    assert.equal(f.console.open().length, 0)
  })
})

test('a connection signed in without a console never contacts one', async (t) => {
  const f = await running(t, { ...a, profile: 'private-alone' })
  await idle()
  assert.deepEqual([f.console.issued, f.console.waits], [[], []])
  f.add('new')
  await f.sweep()
  assert.equal(f.imports.length, 1)
})

test('a host without background services still checks every minute', async () => {
  const f = fixture(a)
  assert.equal(f.service, undefined)
  const binding = (await f.state()).target
  const ref = { repo: b.identifier, rkey: 'thread' }
  f.hooks.records = [
    { ...ref, collection: 'at.droidspace.project.thread', value: { title: 'Example' } },
  ]
  const input = { binding, projectId: 'garden', title: 'Example', consent: true }
  await f.rpc.mirror({ ...input, ...ref, watch: true }, ctx)
  let reads = 0
  f.hooks.history = () => void reads++
  for (let i = 0; i < 3; i++) await f.sweep()
  assert.equal(reads, 3)
})

test('member names ignore oversized identity documents', async (t) => {
  // A valid document, so only the limit can reject it. See src/bounded.mjs.
  let aliases = 0
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input.url ?? input)
    const host = url.hostname
    if (url.pathname === '/.well-known/atproto-did') return new Response('did:web:' + host)
    return Response.json({
      id: 'did:web:' + host,
      alsoKnownAs: [
        'at://' + host,
        ...Array.from({ length: aliases }, (_, i) => 'https://a.test/' + i),
      ],
    })
  })
  const { rpc } = fixture([], undefined, true)
  const name = async (host) => {
    const space = 'at:space/did:web:' + host + '/at.droidspace.project/garden'
    return (await rpc.pair({ action: 'describe', space }, ctx)).handles['did:web:' + host]
  }
  assert.equal(await name('small.droidspace.test'), '@small.droidspace.test')
  aliases = 1100
  assert.equal(await name('large.droidspace.test'), '')
})

test('whoever can no longer share keeps their name, also beside many members', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input) => {
    const { hostname: host, pathname } = new URL(input.url ?? input)
    if (pathname === '/.well-known/atproto-did') return new Response('did:web:' + host)
    return Response.json({ id: 'did:web:' + host, alsoKnownAs: ['at://' + host] })
  })
  const f = fixture(a, undefined, true)
  const at = (n) => `did:web:${n}.droidspace.test`
  const gone = at('gone')
  f.hooks.roster = Array.from({ length: 30 }, (_, i) => ({
    ...{ did: at('r' + i), read: true, write: false },
  }))
  const thread = {
    ...{ space: a.space, repo: gone, rkey: 'pears' },
    collection: 'at.droidspace.project.thread',
  }
  const message = (rkey, speaker, more) => ({
    ...{ repo: gone, rkey, collection: 'at.droidspace.project.message' },
    value: {
      ...{ thread, kind: 'exchange', speaker, text: 'About pears.', ...more },
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  })
  f.hooks.records = [
    { ...thread, value: { title: 'Pears' } },
    message('ask', 'user'),
    message('say', 'assistant', { replyTo: { ...thread, ...message('ask') } }),
  ]
  const named = async () => (await f.state()).handles
  assert(!(gone in (await named())))
  f.hooks.cannotShare = [gone]
  const handles = await named()
  assert.equal(handles[gone], '@gone.droidspace.test')
  assert.equal(handles[at('r0')], '@r0.droidspace.test')
  // And in the copy that bb keeps.
  const binding = (await f.state()).target
  const place = { binding, projectId: 'garden' }
  const { id } = await f.rpc.mirror(
    { ...place, repo: gone, rkey: 'pears', title: 'Pears', consent: true },
    ctx,
  )
  assert.equal(await f.rpc.syncMirror({ ...place, id, upgrade: false }, ctx), 'ready')
  assert.match(f.imports[0].prompt, /^@gone\.droidspace\.test · Shared prompt/)
})

test('people whose name can’t be looked up don’t stop the panel', async (t) => {
  // bb drops an answer that the contract refuses, and the panel then has nothing.
  t.mock.method(globalThis, 'fetch', async () => {
    throw Error('offline')
  })
  const f = fixture(a, undefined, true)
  f.hooks.extra = true
  const state = contract.state.output.parse(await f.state())
  assert.equal(state.status, 'connected')
  // The writer, a reader and the owner.
  const owner = a.space.split('/')[1]
  assert.deepEqual(state.account.readers, [a.identifier, b.identifier])
  assert.deepEqual(state.account.writers, [a.identifier])
  assert.deepEqual(state.handles, { [a.identifier]: '', [b.identifier]: '', [owner]: '' })
  // The review before reconnecting names them as well.
  assert.equal(await f.rpc.disconnect({ ...state.target, remember: true }, ctx), true)
  const { id } = (await f.state()).saved[0]
  const review = contract.reconnect.output.parse(
    await f.rpc.reconnect({ action: 'review', id }, ctx),
  )
  assert.deepEqual(review.readers, [a.identifier, b.identifier])
  assert.equal(review.handles[b.identifier], '')
})

test('a Space that has stopped says why, and the others stay readable', async () => {
  const f = fixture([a, b])
  f.hooks.stopped = a.space
  const { spaces } = await f.state()
  const [stopped, other] = spaces
  assert.equal(stopped.status, 'unavailable')
  assert.match(stopped.problem, /nobody can read this Space now.*Only its owner/)
  assert.deepEqual([other.status, other.problem], ['connected', undefined])
  const target = { space: a.space, repo: a.identifier, collection: 'x', rkey: 'y' }
  const request = { action: 'read', me: a.identifier, target }
  const answer = await f.rpc.conversation({ binding: stopped.target, request }, ctx)
  assert.deepEqual(answer, { refused: stopped.problem })
})

test('sharing is turned on only with the agreement, if the account has to agree', async () => {
  const f = fixture([a])
  const project = (more) => ({ projectId: 'one', consent: true, ...more })
  f.hooks.agreement = 'needed'
  const { account, agreement, snapshot } = await f.state()
  assert.deepEqual(agreement, { terms, text: agreementText, here: true })
  assert.equal(snapshot.agreement, undefined)
  const enable = (more) => f.rpc.enable(project({ ...account, ...more }), ctx)
  assert.equal(await enable(), false)
  f.hooks.agree = () => {
    throw Error('Connection lost')
  }
  assert.equal(await enable({ agrees: terms }), false)
  assert.deepEqual((await f.state()).groups, [])
  f.hooks.agree = undefined
  assert.ok(await enable({ agrees: terms }))
  assert.deepEqual(f.hooks.agreed, [a.space])
  const { groups, agreement: rest } = await f.state()
  assert.deepEqual(
    [groups[0].enabled, groups[0].paused, rest],
    [true, undefined, undefined],
  )
  // The dialog of another version shows another text.
  const { enable: on, agree } = contract
  assert(on.input.safeParse(project({ ...account, agrees: terms })).success)
  assert(!on.input.safeParse(project({ ...account, agrees: terms + 1 })).success)
  const binding = { connectionId: 'c', space: a.space, did: a.identifier }
  assert(agree.input.safeParse({ binding, agrees: terms }).success)
  assert(!agree.input.safeParse({ binding, agrees: terms + 1 }).success)
  assert(!agree.input.safeParse({ binding }).success)
})

test('sharing pauses until the account agrees, and then goes on in every project of the Space', async () => {
  const f = fixture([a, b])
  let [left, right] = (await f.state()).spaces
  await f.enable('one', left.account)
  await f.enable('two', left.account)
  await f.enable('three', right.account)
  const [one, two] = [f.thread('first', 'one'), f.thread('second', 'two')]
  f.hooks.agreement = 'needed'
  await f.turn(one)
  assert.deepEqual(f.sent, [])
  ;[left] = (await f.state()).spaces
  const shown = left.groups.filter((g) => g.space === a.space)
  assert.deepEqual(
    shown.map((g) => [g.projectId, g.enabled, g.paused]),
    [
      ['one', false, 'agreement'],
      ['two', false, 'agreement'],
    ],
  )
  assert.deepEqual(shown[0].recent[0].reason, 'agreement')
  const agree = (caller = ctx) =>
    f.rpc.agree({ binding: left.target, agrees: terms }, caller)
  // No program can agree for somebody.
  const program = { ...ctx, experimental_caller: { kind: 'plugin', pluginId: 'other' } }
  assert.equal(await agree(program), 'unsaved')
  const gone = { ...ctx, experimental_signal: AbortSignal.abort() }
  assert.equal(await agree(gone), 'unsaved')
  f.hooks.agree = () => {
    throw Error('Connection lost')
  }
  assert.equal(await agree(), 'unsaved')
  // The account's server may have saved it, and its answer got lost.
  f.hooks.agree = () => {
    throw afterSending(Error('Connection lost'))
  }
  assert.equal(await agree(), 'unknown')
  assert.equal(f.hooks.agreed, undefined)
  f.hooks.agree = undefined
  // It is there by then, so an error after that changes nothing.
  f.hooks.close = () => {
    throw Error('Connection lost')
  }
  assert.equal(await agree(), 'agreed')
  f.hooks.close = undefined
  assert.deepEqual(f.hooks.agreed, [a.space])
  ;[left] = (await f.state()).spaces
  assert.equal(left.agreement, undefined)
  assert(left.groups.filter((g) => g.space === a.space).every((g) => g.enabled))
  await f.turn(two)
  assert.deepEqual(f.sent, [[a.space, 'second']])
})

test('an older sign-in can’t save the agreement, so bb names the page', async () => {
  const page = 'https://console.example/#agreement=' + encodeURIComponent(a.space)
  const quick = { consoleRequest() {}, pairedConsole: () => 'https://console.example' }
  const f = fixture([a], undefined, false, undefined, quick)
  const { account } = await f.state()
  await f.enable('one', account)
  Object.assign(f.hooks, { agreement: 'needed', older: true })
  const { agreement, target, groups } = await f.state()
  assert.deepEqual([agreement.here, agreement.page], [false, page])
  assert.equal(groups[0].paused, 'agreement')
  assert.equal(await f.rpc.agree({ binding: target, agrees: terms }, ctx), 'unsaved')
  assert.equal(f.hooks.tried, undefined)
  f.hooks.projectState = () => {
    throw new AgreementNeeded(a.space)
  }
  const place = { space: a.space, repo: a.identifier, rkey: 'y' }
  const at = { ...place, collection: 'at.droidspace.project.message' }
  const request = { action: 'reply', me: a.identifier, target: at, text: 'Yes.' }
  assert.deepEqual(await f.rpc.conversation({ binding: target, request }, ctx), {
    refused:
      'You haven’t agreed to what stays readable if you are removed or made a reader. Nothing was shared.',
    reason: 'agreement',
    page,
  })
  // Signed in without a console. The command line can do it.
  const other = fixture([a])
  Object.assign(other.hooks, { agreement: 'needed', older: true })
  assert.deepEqual((await other.state()).agreement, {
    ...{ terms, text: agreementText, here: false },
  })
})

test('bb knows the page on which somebody takes their agreement back, also without access', async () => {
  const quick = { consoleRequest() {}, pairedConsole: () => 'https://console.example' }
  const with_ = (space, more) =>
    fixture([{ ...a, space, ...more }], undefined, false, undefined, quick)
  const page = 'https://console.example/#take-back=' + encodeURIComponent(a.space)
  const f = with_(a.space)
  assert.equal((await f.state()).takeBack, page)
  // Whoever was removed needs it most.
  f.hooks.history = () => {
    throw Error('No access')
  }
  const { status, takeBack } = await f.state()
  assert.deepEqual([status, takeBack], ['unavailable', page])
  // Nobody asks the owner, or anybody in a Space of an early version.
  const legacy = a.space.replace('at.droidspace.project', 'app.getbb.project')
  for (const other of [
    with_(a.space, { identifier: a.space.split('/')[1] }),
    with_(legacy),
    // Signed in without a console.
    fixture([a]),
  ])
    assert.equal((await other.state()).takeBack, undefined)
})

test('if a read can’t tell, the account’s own server says whether it has to agree', async () => {
  const f = fixture([a])
  f.hooks.found = 'unknown'
  assert.equal((await f.state()).agreement, undefined)
  f.hooks.agreement = 'needed'
  assert.equal((await f.state()).agreement.here, true)
  // Without its answer, the history stays readable, and nothing can be turned on.
  f.hooks.silent = true
  const view = await f.state()
  assert.deepEqual([view.status, view.agreement], ['connected', undefined])
  assert.equal(await f.enable('one', view.account), false)
  for (const state of ['before', 'not-asked']) {
    Object.assign(f.hooks, { agreement: state, silent: false, found: undefined })
    assert.equal((await f.state()).agreement, undefined)
  }
  // Readers share nothing, so nobody asks them.
  Object.assign(f.hooks, { agreement: 'needed', reader: true })
  assert.equal((await f.state()).agreement, undefined)
})

test('hidden records stay hidden until a person confirms, and only while the access lasts', async () => {
  const f = fixture([a, b])
  let [left, right] = (await f.state()).spaces
  await f.enable('one', left.account)
  await f.enable('two', left.account)
  await f.enable('three', right.account)
  const [one, two] = [f.thread('first', 'one'), f.thread('second', 'two')]
  f.hooks.returning = { state: 'hidden', id: 'r1' }
  await f.turn(one)
  assert.deepEqual(f.sent, [])
  ;[left] = (await f.state()).spaces
  assert.deepEqual([left.returning, left.agreement], ['r1', undefined])
  assert.equal(left.snapshot.returning, undefined)
  const here = left.groups.filter((g) => g.space === a.space)
  assert(here.length === 2 && here.every((g) => g.paused === 'returning' && !g.enabled))
  assert.equal(here[0].recent[0].reason, 'returning')
  const confirm = (returns = 'r1', caller = ctx) =>
    f.rpc.confirm({ binding: left.target, returns }, caller)
  // No program can confirm for somebody.
  const program = { ...ctx, experimental_caller: { kind: 'plugin', pluginId: 'other' } }
  assert.equal(await confirm('r1', program), false)
  assert.equal(
    await confirm('r1', { ...ctx, experimental_signal: AbortSignal.abort() }),
    false,
  )
  assert.equal(await confirm('r0'), false)
  await f.turn(two)
  assert.deepEqual(f.sent, [])
  f.hooks.confirmed = await confirm()
  assert.equal(f.hooks.confirmed, true)
  ;[left] = (await f.state()).spaces
  assert.equal(left.returning, undefined)
  assert(left.groups.filter((g) => g.space === a.space).every((g) => g.enabled))
  // The owner takes the access away, and gives it back before anything was written.
  f.hooks.reader = true
  await f.state()
  f.hooks.reader = false
  ;[left] = (await f.state()).spaces
  assert.equal(left.returning, 'r1')
  await f.turn(two)
  assert.deepEqual(f.sent, [])
  assert.equal(await confirm(), true)
  // Removed altogether, so not even the members can be read.
  f.hooks.open = () => {
    throw refusal(Error('Read access denied'))
  }
  await f.state()
  f.hooks.open = undefined
  ;[left] = (await f.state()).spaces
  assert.equal(left.returning, 'r1')
  assert.equal(await confirm(), true)
  // Being out of reach says nothing about the access.
  f.hooks.open = () => {
    throw Error('Connection lost')
  }
  await f.state()
  f.hooks.open = undefined
  // What was skipped isn't sent later.
  await f.turn(two)
  assert.deepEqual(f.sent, [])
  await f.turn(f.thread('third', 'two'))
  assert.deepEqual(f.sent, [[a.space, 'third']])
})

test('with an agreement missing too, bb shows only that, with what comes back', async () => {
  const f = fixture([a])
  await f.enable('one', (await f.state()).account)
  Object.assign(f.hooks, {
    agreement: 'needed',
    returning: { state: 'hidden', id: 'r1' },
  })
  const { agreement, returning, groups, target } = await f.state()
  assert.deepEqual(agreement.comesBack, { id: 'r1', about: withChange })
  assert.deepEqual([returning, groups[0].paused], [undefined, 'agreement'])
  const agree = (more) => f.rpc.agree({ binding: target, agrees: terms, ...more }, ctx)
  assert.equal(await agree(), 'unsaved')
  assert.equal(await agree({ returns: 'r1' }), 'agreed')
  assert.equal((await f.state()).groups[0].enabled, true)
})

test('if nobody can tell whether something comes back, bb sends nothing', async () => {
  const f = fixture([a])
  await f.enable('one', (await f.state()).account)
  f.hooks.returning = { state: 'unknown' }
  await f.turn(f.thread('first', 'one'))
  assert.deepEqual(f.sent, [])
  // The history couldn't tell, and the question of its own can.
  f.hooks.back = { state: 'hidden', id: 'r1' }
  assert.equal((await f.state()).returning, 'r1')
})

// Who can read a Space changed, and one confirmation lets sharing go on.
const reads = (name) => ({ did: `did:web:${name}.invalid`, read: true, write: false })
const [jo, kim, mika] = ['jo', 'kim', 'mika'].map(reads)
const dids = (...people) => people.map(({ did }) => did)
async function shared(spaces = [a], projects = ['garden', 'orchard'], people = [kim]) {
  const f = fixture(spaces)
  f.hooks.roster = people
  const see = async (space = a.space) => {
    const state = await f.state()
    const all = state.spaces ?? [state]
    const view = all.find((s) => s.target?.space === space)
    const groups = view.groups.filter((g) => g.space === space)
    return { view, groups, of: (id) => groups.find((g) => g.projectId === id) }
  }
  for (const id of projects) assert(await f.enable(id, (await see()).view.account))
  // What the card sends: everybody that it showed, and each project that it named.
  const card = async (...only) => {
    const { view, groups } = await see()
    const asking = groups.filter(
      (g) => g.asks && (!only.length || only.includes(g.projectId)),
    )
    return {
      binding: view.target,
      readers: view.account.readers,
      projects: asking.map(({ projectId, sectionId, asks }) => ({
        ...{ projectId, sectionId, started: asks.started },
      })),
    }
  }
  // Its ID only tells a browser which change was its own.
  let last
  const confirm = async (request, caller = ctx) => {
    const { id, ...answer } = await f.rpc.confirmReaders(request, caller)
    last = id
    return answer
  }
  const stored = () =>
    structuredClone([...f.kv].filter(([id]) => id.startsWith('share:')).sort())
  let turns = 0
  const turn = async (projectId = 'garden') => {
    const t = f.thread('turn-' + ++turns, projectId)
    await f.turn(t)
    return f.sent.some(([, prompt]) => prompt === t.id)
  }
  return { ...f, see, card, confirm, stored, turn, last: () => last }
}
const confirmed = (saved, more = {}) => ({
  ...{ state: 'confirmed', saved, failed: [], next: 'nothing', ...more },
})

test('whoever joins or leaves pauses sharing, and one confirmation lets it go on', async () => {
  for (const [people, added, gone] of [
    [[kim, mika], [mika], []],
    [[], [], [kim]],
    [[mika], [mika], [kim]],
  ]) {
    const f = await shared()
    assert.equal(await f.turn(), true)
    f.hooks.roster = people
    assert.equal(await f.turn(), false)
    const { groups } = await f.see()
    for (const g of groups) {
      assert.deepEqual([g.paused, g.enabled], ['readers', false])
      const { started, ...asks } = g.asks
      assert.equal(typeof started, 'number')
      assert.deepEqual(asks, {
        added: dids(...added),
        gone: dids(...gone),
        next: 'nothing',
      })
    }
    const answer = await f.confirm(await f.card())
    assert.deepEqual(answer, confirmed(['garden', 'orchard']))
    const now = await f.see()
    for (const [i, g] of now.groups.entries()) {
      assert.deepEqual([g.paused, g.enabled, g.asks], [undefined, true, undefined])
      // The section, its name and when it was turned on stay as they were.
      for (const name of ['sectionId', 'name', 'since', 'policy', 'anyProject'])
        assert.deepEqual(g[name], groups[i][name])
      assert.equal(typeof g.confirmed.id, 'string')
      assert.equal(typeof g.confirmed.at, 'number')
    }
    assert.equal(await f.turn('garden'), true)
    assert.equal(await f.turn('orchard'), true)
  }
})

test('exactly the people from before let sharing go on without a confirmation', async () => {
  const f = await shared()
  const before = f.stored()
  f.hooks.roster = []
  assert.equal(await f.turn(), false)
  f.hooks.roster = [kim]
  assert.equal(await f.turn(), true)
  assert.deepEqual(f.stored(), before)
  // Once somebody has confirmed a list without Kim, Kim's return asks again.
  f.hooks.roster = []
  assert.equal((await f.confirm(await f.card())).state, 'confirmed')
  f.hooks.roster = [kim]
  assert.equal(await f.turn(), false)
  assert.deepEqual((await f.see()).of('garden').asks.added, dids(kim))
})

test('only the list that was on the screen is confirmed', async () => {
  const f = await shared()
  f.hooks.roster = [kim, mika]
  const card = await f.card()
  const before = f.stored()
  // Somebody else joined, or left, between the card and the button.
  for (const people of [[kim, mika, jo], [mika], [kim, jo]]) {
    f.hooks.roster = people
    assert.deepEqual(await f.confirm(card), { state: 'changed' })
  }
  f.hooks.roster = [kim, mika]
  // Half a list, none, or somebody twice.
  for (const readers of [
    card.readers.slice(1),
    [],
    [...card.readers, card.readers[0]],
    [...card.readers.slice(1), jo.did],
  ])
    assert.deepEqual(await f.confirm({ ...card, readers }), { state: 'changed' })
  assert.deepEqual(f.stored(), before)
  assert.equal(await f.turn(), false)
})

test('a card from before another confirmation counts no more, also with the right list', async () => {
  const f = await shared()
  f.hooks.roster = [kim, mika]
  const old = await f.card()
  assert.equal((await f.confirm(old)).state, 'confirmed')
  f.hooks.roster = [kim]
  assert.equal((await f.confirm(await f.card())).state, 'confirmed')
  const before = f.stored()
  f.hooks.roster = [kim, mika]
  assert.deepEqual(await f.confirm(old), confirmed([], { failed: ['garden', 'orchard'] }))
  assert.deepEqual(f.stored(), before)
  assert.equal(await f.turn(), false)
})

test('if the readers can’t be read, nothing is confirmed', async () => {
  const f = await shared()
  f.hooks.roster = [kim, mika]
  const card = await f.card()
  const before = f.stored()
  f.hooks.open = () => {
    throw Error('Connection lost')
  }
  assert.deepEqual(await f.confirm(card), { state: 'unsaved' })
  f.hooks.open = undefined
  // Whoever can't write here has nothing to confirm.
  f.hooks.reader = true
  assert.equal((await f.see()).of('garden').asks, undefined)
  assert.deepEqual(await f.confirm(card), { state: 'unsaved' })
  f.hooks.reader = false
  assert.deepEqual(f.stored(), before)
})

test('no program confirms the readers, and nobody who has gone', async () => {
  const f = await shared()
  f.hooks.roster = [kim, mika]
  const card = await f.card()
  const before = f.stored()
  for (const caller of [
    { ...ctx, experimental_caller: { kind: 'plugin', pluginId: 'other' } },
    { ...ctx, experimental_signal: AbortSignal.abort() },
  ])
    assert.deepEqual(await f.confirm(card, caller), { state: 'unsaved' })
  assert.deepEqual(f.stored(), before)
  // Agents have no tool for it, and no command.
  assert.doesNotMatch(Object.keys(f.tools).join(' '), /confirm/i)
})

test('what the agent got before the confirmation is never shared after it', async () => {
  const f = await shared()
  // One from before the pause, and one from the pause itself.
  const [before, during] = [f.thread('before', 'garden'), f.thread('during', 'garden')]
  f.start(before)
  await idle()
  f.hooks.roster = [kim, mika]
  f.start(during)
  await idle()
  assert.equal((await f.confirm(await f.card())).state, 'confirmed')
  await f.idle(before)
  await f.idle(during)
  assert.deepEqual(f.sent, [])
  assert.equal(await f.turn(), true)
})

test('nor is it if everybody from then can read again, after two confirmations', async () => {
  const f = await shared()
  const working = f.thread('working', 'garden')
  f.start(working)
  await idle()
  for (const people of [[kim, mika], [kim]]) {
    f.hooks.roster = people
    assert.deepEqual(await f.confirm(await f.card()), confirmed(['garden', 'orchard']))
  }
  // The readers are the same as when the agent got it, but Mika could read in between.
  await f.idle(working)
  assert.deepEqual(f.sent, [])
  assert.equal(await f.turn(), true)
})

test('a message reaches nobody who came while the agent was working on it', async () => {
  const f = await shared()
  const [away, joined] = [f.thread('away', 'garden'), f.thread('joined', 'garden')]
  // Kim is away when the agent gets it, and back before the answer is complete.
  f.hooks.roster = []
  f.start(away)
  await idle()
  f.hooks.roster = [kim]
  await f.idle(away)
  f.start(joined)
  await idle()
  f.hooks.roster = [kim, mika]
  await f.idle(joined)
  assert.deepEqual(f.sent, [])
})

test('sharing that was stopped stays off, however late a confirmation arrives', async () => {
  const f = await shared()
  f.hooks.roster = [kim, mika]
  const card = await f.card()
  const stop = () => f.rpc.stop({ projectId: 'garden' }, ctx)
  assert.equal(await stop(), true)
  assert.deepEqual(await f.confirm(card), confirmed(['orchard']))
  assert.equal(f.kv.has('share:garden'), false)
  // Turned on again meanwhile, that is another section.
  assert(await f.enable('garden', (await f.see()).view.account))
  const again = f.kv.get('share:garden')
  assert.deepEqual(await f.confirm(card), confirmed(['orchard']))
  assert.deepEqual(f.kv.get('share:garden'), again)
  // Stopped while the confirmation is being saved.
  f.hooks.roster = [kim]
  const next = await f.card()
  let stopping
  f.hooks.save = (id) => {
    if (id === 'share:garden') stopping ??= stop()
  }
  assert.deepEqual(await f.confirm(next), confirmed(['orchard']))
  assert.equal(await stopping, true)
  f.hooks.save = undefined
  assert.equal(f.kv.has('share:garden'), false)
  assert.deepEqual(
    (await f.see()).groups.map((g) => g.projectId),
    ['orchard'],
  )
})

test('a project that can’t be saved is named, and the others go on', async () => {
  const f = await shared()
  f.hooks.roster = [kim, mika]
  f.hooks.save = (id) => {
    if (id === 'share:orchard') throw Error('Disk full')
  }
  const card = await f.card()
  const answer = await f.confirm(card)
  assert.deepEqual(answer, confirmed(['garden'], { failed: ['orchard'] }))
  const { of } = await f.see()
  assert.deepEqual([of('garden').enabled, of('orchard').paused], [true, 'readers'])
  f.hooks.save = undefined
  // The card has only this one now, and the other can still be pressed in an old one.
  assert.deepEqual(
    (await f.card()).projects.map((p) => p.projectId),
    ['orchard'],
  )
  assert.deepEqual(await f.confirm(card), confirmed(['garden', 'orchard']))
})

test('only the projects on the card go on, and none that waits for something else', async () => {
  const f = await shared()
  f.hooks.roster = [kim, mika]
  assert.deepEqual(await f.confirm(await f.card('garden')), confirmed(['garden']))
  assert.equal((await f.see()).of('orchard').paused, 'readers')
  // Its section was renamed since the card was shown.
  const card = await f.card()
  const binding = f.kv.get('share:orchard')
  f.kv.set('share:orchard', { ...binding, name: 'Another name' })
  assert.equal((await f.see()).of('orchard').asks, undefined)
  assert.deepEqual(await f.confirm(card), confirmed([], { failed: ['orchard'] }))
  assert.deepEqual(f.kv.get('share:orchard').readers, binding.readers)
  // Also with the right list, it doesn't go on.
  f.hooks.roster = [kim]
  const { readers } = f.kv.get('share:orchard')
  assert.deepEqual(
    await f.confirm({ ...card, readers }),
    confirmed([], { failed: ['orchard'] }),
  )
})

test('a confirmation counts for one account in one Space', async () => {
  const f = await shared([a, b], ['garden'])
  assert(await f.enable('field', (await f.see(b.space)).view.account))
  f.hooks.roster = [kim, mika]
  const field = f.kv.get('share:field')
  const card = await f.card()
  const other = (await f.see(b.space)).of('field')
  const { projectId, sectionId, asks } = other
  const projects = [...card.projects, { projectId, sectionId, started: asks.started }]
  assert.deepEqual(await f.confirm({ ...card, projects }), confirmed(['garden']))
  assert.deepEqual(f.kv.get('share:field'), field)
  assert.equal((await f.see(b.space)).of('field').paused, 'readers')
})

test('a second press changes nothing, and a message in progress still goes out', async () => {
  const f = await shared()
  f.hooks.roster = [kim, mika]
  const card = await f.card()
  assert.equal((await f.confirm(card)).state, 'confirmed')
  const after = f.stored()
  const working = f.thread('working', 'garden')
  f.start(working)
  await idle()
  assert.deepEqual(await f.confirm(card), confirmed(['garden', 'orchard']))
  assert.deepEqual(f.stored(), after)
  await f.idle(working)
  assert.deepEqual(f.sent, [[a.space, 'working']])
})

test('what else waits is said before the confirmation, and after it as it is then', async () => {
  const waits = {
    something: [{ agreement: 'needed' }, { returning: { state: 'hidden', id: 'r1' } }],
    unknown: [{ found: 'unknown', silent: true }, { returning: { state: 'unknown' } }],
  }
  for (const [next, all] of Object.entries(waits))
    for (const hooks of all) {
      const f = await shared()
      Object.assign(f.hooks, { roster: [kim, mika], ...hooks })
      const { of } = await f.see()
      assert.deepEqual([of('garden').paused, of('garden').asks.next], ['readers', next])
      const card = await f.card()
      assert.deepEqual(await f.confirm(card), confirmed(['garden', 'orchard'], { next }))
      assert.equal(await f.turn(), false)
    }
  // The answer comes from the read that confirmed, not from the card.
  const f = await shared()
  f.hooks.roster = [kim, mika]
  const card = await f.card()
  f.hooks.agreement = 'needed'
  assert.equal((await f.confirm(card)).next, 'something')
  // The history couldn't tell, and the account's own server says that nothing waits.
  const h = await shared()
  Object.assign(h.hooks, { roster: [kim, mika], found: 'unknown', back: null })
  h.hooks.returning = { state: 'unknown' }
  assert.equal((await h.see()).of('garden').asks.next, 'nothing')
  // What a person confirmed before doesn't wait any more.
  const g = await shared()
  g.hooks.returning = { state: 'hidden', id: 'r1' }
  assert.equal(await g.rpc.confirm({ binding: card.binding, returns: 'r1' }, ctx), true)
  g.hooks.roster = [kim, mika]
  assert.equal((await g.see()).of('garden').asks.next, 'nothing')
  assert.equal((await g.confirm(await g.card())).next, 'nothing')
})

test('who was let in stays known, by one ID for all projects, until they are gone', async () => {
  const f = await shared()
  // The projects are saved one after the other, and it is still one moment.
  f.hooks.save = () => new Promise((resolve) => setTimeout(resolve, 3))
  const letIn = async (...people) => {
    f.hooks.roster = people
    assert.deepEqual(await f.confirm(await f.card()), confirmed(['garden', 'orchard']))
    const { groups } = await f.see()
    assert.deepEqual(groups[0].joined, groups[1].joined)
    assert.equal(groups[0].confirmed.id, f.last())
    return groups[0].joined?.map(({ readers }) => readers)
  }
  assert.deepEqual(await letIn(kim, mika), [dids(mika)])
  const [first] = (await f.see()).groups[0].joined
  assert.equal(first.id, f.last())
  assert.equal(typeof first.at, 'number')
  // Whoever hasn't seen the first one still has to hear of it after the second.
  assert.deepEqual(await letIn(kim, mika, jo), [dids(mika), dids(jo)])
  assert.deepEqual((await f.see()).groups[0].joined[0], first)
  assert.deepEqual(await letIn(mika, jo), [dids(mika), dids(jo)])
  assert.deepEqual(await letIn(jo), [dids(jo)])
  assert.deepEqual(await letIn(), undefined)
  // A second press changed nothing, so there is nothing new to know.
  const card = await f.card()
  f.hooks.roster = []
  const projects = (await f.see()).groups.map(({ projectId, sectionId }) => ({
    ...{ projectId, sectionId, started: 1 },
  }))
  const { readers } = (await f.see()).view.account
  await f.confirm({ ...card, readers, projects })
  assert.equal(f.last(), undefined)
})

test('a message from the pause says that nobody had confirmed the readers', async () => {
  const f = await shared()
  const recent = async () => (await f.see()).of('garden').recent[0]
  const words =
    /^Exchange skipped: the people who can read this Space had changed, and you hadn’t confirmed them yet\. Do that in Settings → Project sharing\. It isn’t sent later\.$/
  f.hooks.roster = [kim, mika]
  assert.equal(await f.turn(), false)
  assert.equal((await recent()).reason, 'readers')
  assert.match((await f.see()).of('garden').note, words)
  // Mika came while the agent was working.
  f.hooks.roster = [kim]
  const working = f.thread('working', 'garden')
  f.start(working)
  await idle()
  f.hooks.roster = [kim, mika]
  await f.idle(working)
  assert.equal((await recent()).reason, 'readers')
  // Whoever can't write has nothing to confirm.
  f.hooks.reader = true
  await f.turn()
  f.hooks.reader = false
  assert.equal((await recent()).reason, 'access')
})
