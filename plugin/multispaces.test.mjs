import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cacheKey } from '../src/cache.mjs'
import { identity } from '../src/model.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { AgreementNeeded, agreementText, terms } from '../src/agreement.mjs'
import { HiddenReturns, withChange } from '../src/coming-back.mjs'
import { afterSending, NotApproved, refusal } from '../src/refusal.mjs'
import { SpaceStopped } from '../src/room.mjs'
import { due, turn } from '../src/turns.mjs'
import { asBbDoes } from '../test/rpc-answers.mjs'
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
  // What bb still has after a restart: another fixture.
  before = undefined,
) {
  let quickUpdates = true
  const published = []
  let service
  // With `connection` in it, it is the setting itself, which can also fail to load.
  let connection = 'connection' in initial ? initial.connection : JSON.stringify(initial),
    rpc,
    change
  const kv = before?.kv ?? new Map(),
    sections = before?.all ?? [],
    threads = before?.threads ?? new Map(),
    sent = [],
    events = {}
  const settings = {
    get: async () => {
      if (initial.fails) throw Error('The disk is away')
      return { connection, quickUpdates }
    },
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
    rpc: { register: (c, handlers) => (rpc = asBbDoes(c, handlers)) },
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
      await hooks.server?.(c.space, 'open')
      if (hooks.stopped === c.space) throw new SpaceStopped('did:web:owner.example', false)
      const roster = [{ did: c.identifier, read: true, write: !hooks.reader }]
      roster.push(...(hooks.roster ?? []))
      if (hooks.extra) roster.push({ did: b.identifier, read: true, write: false })
      return {
        did: hooks.wrong === c.space ? a.identifier : c.identifier,
        space: c.space,
        canManage: hooks.manage,
        members: async () => {
          await hooks.members?.(c.space)
          return roster
        },
        registration: async () => hooks.registration(c),
        state: async () => hooks.projectState(c),
        publish: async (rows, allowed) => {
          if (!hooks.publish) throw Error('unexpected write')
          assert.equal(await allowed(roster, hooks.projectState(c)), true)
        },
        history: async () => {
          await hooks.history?.(c.space)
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
          await hooks.server?.(c.space, 'asking')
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
          await hooks.server?.(c.space, 'write')
          if (!hooks.confirmed) assert.deepEqual(more, [undefined])
          if (hooks.agreement === 'needed') throw new AgreementNeeded(c.space)
          if (!(await allowed(roster))) throw new NotApproved()
          comeBack(more[0]?.returns)
          await hooks.write?.()
          await hooks.server?.(c.space, 'sending')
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
    all: sections,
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
  const never = Promise.withResolvers()
  let reads = 0
  f.hooks.history = () => (reads++, never.promise)
  const waiting = f.state()
  await until(() => reads === 2)
  const opened = f.hooks.opened
  const [group] = (await f.rpc.sharing(null, ctx)).groups
  assert.deepEqual([group.projectId, group.sectionId, group.name], ['one', id, group.name])
  assert.ok(group.since)
  assert.deepEqual((await f.rpc.sharing(null, ctx)).lookups, [])
  const other = { ...ctx, experimental_caller: { kind: 'plugin', pluginId: 'other' } }
  assert.deepEqual(await f.rpc.sharing(null, other), { groups: [], lookups: [] })
  assert.equal(f.hooks.opened, opened, 'asks no Space')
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
    message('say', 'assistant', {
      replyTo: { ...thread, collection: message().collection, rkey: 'ask' },
    }),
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

test('a Space whose server is silent says so, and one that refuses does not', async () => {
  const f = fixture([a, b])
  const lost = Object.assign(Error('fetch failed'), {
    cause: Object.assign(Error('secret'), { code: 'ECONNREFUSED' }),
  })
  for (const [error, silent] of [
    [new DOMException('Timed out', 'TimeoutError'), true],
    [lost, true],
    [Object.assign(Error('Down'), { status: 503 }), true],
    [Object.assign(Error('No'), { status: 403 }), undefined],
    [Error('Something else'), undefined],
  ]) {
    f.hooks.history = async (space) => {
      if (space === a.space) throw error
    }
    const answer = await f.state()
    const [first, second] = contract.state.output.parse(answer).spaces
    assert.deepEqual(
      [first.status, first.silent, second.status, second.silent],
      ['unavailable', silent, 'connected', undefined],
      String(error),
    )
    assert.doesNotMatch(JSON.stringify(first), /secret/)
  }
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

test('a confirmation ends with the write access, also if the history can’t be read then', async () => {
  const f = fixture([a])
  await f.enable('one', (await f.state()).account)
  f.hooks.returning = { state: 'hidden', id: 'r1' }
  const { target: binding } = await f.state()
  assert.equal(await f.rpc.confirm({ binding, returns: 'r1' }, ctx), true)
  const confirmed = () => [...f.kv.keys()].filter((key) => key.startsWith('returns:'))
  assert.equal(confirmed().length, 1)
  f.hooks.history = () => {
    throw Error('Connection lost')
  }
  // A failed read alone says nothing about the access.
  await f.state()
  assert.equal(confirmed().length, 1)
  f.hooks.reader = true
  await f.state()
  assert.deepEqual(confirmed(), [])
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
    /^Exchange skipped: the people who can read this Space had changed, and you hadn’t confirmed them yet\. Do that in Settings → Project sharing\. The skipped exchange isn’t sent later\.$/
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

// Two Spaces, each with a project that shares there. From `at` on, the server of the one on the
// right never answers, unless the test lets it in the end.
async function twoSpaces(t, at = 'open', other = b) {
  const f = fixture([other, a])
  const [right, left] = (await f.state()).spaces
  const sections = {
    two: await f.enable('two', right.account),
    one: await f.enable('one', left.account),
  }
  const never = Promise.withResolvers()
  const asked = Promise.withResolvers()
  f.hooks.server = (space, step) => {
    if (space !== b.space || step !== at) return
    asked.resolve()
    return never.promise
  }
  t.after(() => never.resolve())
  return Object.assign(f, {
    ...{ sections, left: left.target, right: right.target },
    accounts: { left: left.account, right: right.account },
    asked: asked.promise,
    answer: () => never.resolve(),
    // A change of the settings in the Space whose server hangs.
    change: (projectId = 'two', { account } = right) =>
      f.rpc.filter(
        {
          ...{ projectId, sectionId: sections[projectId], ...account },
          ...{ policy: { 'local-path': 'redact' }, consent: true },
        },
        ctx,
      ),
    changeLeft: () => f.change('one', left),
  })
}
// Nothing else here takes time, so a second means that it waits for the other server.
async function soon(work, what) {
  const late = Symbol()
  let timer
  const limit = new Promise((resolve) => (timer = setTimeout(resolve, 1000, late)))
  const result = await Promise.race([work, limit])
  clearTimeout(timer)
  assert.notEqual(result, late, what + ' waits for the server that hangs')
  return result
}

for (const at of ['open', 'write'])
  test(`a server that hangs at the ${at} holds up no message to another Space`, async (t) => {
    const f = await twoSpaces(t, at)
    const waiting = f.turn(f.thread('to the right', 'two'))
    await f.asked
    await soon(f.turn(f.thread('to the left', 'one')), 'The message')
    assert.deepEqual(f.sent, [[a.space, 'to the left']])
    f.answer()
    await waiting
    assert.deepEqual(f.sent, [
      [a.space, 'to the left'],
      [b.space, 'to the right'],
    ])
  })

test('a server that hangs holds up nobody who reads a conversation of another Space', async (t) => {
  const f = await twoSpaces(t)
  void f.turn(f.thread('to the right', 'two'))
  await f.asked
  const read = f.rpc.syncMirror(
    { binding: f.left, id: 'missing', projectId: 'one', upgrade: false },
    ctx,
  )
  await soon(read, 'The conversation')
})

test('sharing stops at once, whichever server hangs', async (t) => {
  for (const projectId of ['one', 'two'])
    for (const work of ['change', 'message'])
      await t.test(`${projectId}, while a ${work} waits`, async (t) => {
        const f = await twoSpaces(t)
        const message = f.thread('to the right', 'two')
        const waiting = work === 'change' ? f.change() : f.turn(message)
        await f.asked
        const stop = { projectId, sectionId: f.sections[projectId] }
        assert.equal(await soon(f.rpc.stop(stop, ctx), 'Stop sharing'), true)
        // Also after a restart.
        assert.equal(f.kv.has('share:' + projectId), false)
        f.answer()
        await waiting
        assert.equal(f.kv.has('share:' + projectId), false)
        assert.deepEqual(
          f.sent,
          projectId === 'one' && work === 'message' ? [[b.space, 'to the right']] : [],
        )
      })
})

test('a confirmation that was still waiting counts for nothing after Stop sharing', async (t) => {
  const f = await twoSpaces(t)
  f.hooks.returning = { state: 'hidden', id: 'first' }
  const waiting = f.rpc.confirm({ binding: f.right, returns: 'first' }, ctx)
  await f.asked
  const stop = { projectId: 'two', sectionId: f.sections.two }
  assert.equal(await soon(f.rpc.stop(stop, ctx), 'Stop sharing'), true)
  f.answer()
  assert.equal(await waiting, false)
  // Whoever turns sharing on again is asked again.
  assert.deepEqual(
    [...f.kv.keys()].filter((key) => key.startsWith('returns:')),
    [],
  )
})

test('a server that hangs holds up no change of the settings for another Space', async (t) => {
  for (const work of ['change', 'message'])
    await t.test(`while a ${work} waits`, async (t) => {
      const f = await twoSpaces(t)
      const waiting = work === 'change' ? f.change() : f.turn(f.thread('right', 'two'))
      await f.asked
      assert.ok(await soon(f.changeLeft(), 'The filter'))
      assert.equal(f.kv.get('share:one').policy['local-path'], 'redact')
      f.answer()
      await waiting
    })
})

test('a Space whose server hangs can be disconnected, and the other goes on', async (t) => {
  const f = await twoSpaces(t)
  const waiting = f.change()
  await f.asked
  const gone = f.rpc.disconnect(f.right, ctx)
  assert.equal(await soon(gone, 'Disconnect'), true)
  await soon(f.turn(f.thread('to the left', 'one')), 'The message')
  assert.deepEqual(f.sent, [[a.space, 'to the left']])
  assert.equal(f.kv.has('share:two'), false)
  f.answer()
  assert.equal(await waiting, false)
  assert.equal(f.kv.has('share:two'), false)
})

// What the order is for.
test('messages to one Space go out in order and once, however late its server answers', async (t) => {
  const f = await twoSpaces(t, 'write')
  const [first, second] = ['first', 'second'].map((id) => f.thread(id, 'two'))
  const waiting = [f.turn(first)]
  await f.asked
  waiting.push(f.turn(second), f.idle(first))
  f.answer()
  await Promise.all(waiting)
  assert.deepEqual(f.sent, [
    [b.space, 'first'],
    [b.space, 'second'],
  ])
})

test('two accounts in one Space take turns there', async () => {
  const other = { ...b, space: a.space }
  const f = fixture([a, other])
  const { spaces } = await f.state()
  assert.equal(spaces.length, 2)
  let open = 0
  let most = 0
  f.hooks.server = async () => {
    most = Math.max(most, ++open)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  f.hooks.close = () => open--
  await Promise.all(
    spaces.map(({ target }) =>
      f.rpc.syncMirror(
        { binding: target, id: 'missing', projectId: 'one', upgrade: false },
        ctx,
      ),
    ),
  )
  assert.deepEqual([most, open], [1, 0])
})

test('Stop sharing during a write says what became of it, and nothing follows', async (t) => {
  const states = (f) =>
    f.kv.get('publication:receipts:v1').map(({ state, reason }) => [state, reason])
  for (const [at, sent, receipt] of [
    // The check right before the write says no.
    ['write', [], ['skipped', 'sharing-stopped']],
    // Nobody can call back what is on its way.
    ['sending', [[b.space, 'first']], ['published', undefined]],
  ])
    await t.test(at, async (t) => {
      const f = await twoSpaces(t, at)
      const [first, second] = ['first', 'second'].map((id) => f.thread(id, 'two'))
      const waiting = f.turn(first)
      await f.asked
      f.start(second)
      const stop = { projectId: 'two', sectionId: f.sections.two }
      assert.equal(await soon(f.rpc.stop(stop, ctx), 'Stop sharing'), true)
      assert.deepEqual(states(f), [['unconfirmed', undefined]])
      f.answer()
      await Promise.all([waiting, f.idle(second)])
      assert.deepEqual(f.sent, sent)
      // The second was only being answered.
      assert.deepEqual(
        states(f).toSorted(),
        [receipt, ['skipped', 'sharing-stopped']].toSorted(),
      )
      await f.turn(f.thread('to the left', 'one'))
      assert.deepEqual(f.sent, [...sent, [a.space, 'to the left']])
    })
})

test('one account in two Spaces waits, pauses and stops in each by itself', async (t) => {
  const f = await twoSpaces(t, 'open', { ...b, identifier: a.identifier })
  assert.equal(f.left.did, f.right.did)
  const waiting = f.turn(f.thread('to the right', 'two'))
  await f.asked
  await soon(f.turn(f.thread('to the left', 'one')), 'The message')
  // What they confirm in one Space says nothing about the other.
  f.hooks.returning = { state: 'hidden', id: 'first' }
  const { started } = f.kv.get('share:two')
  const confirm = f.rpc.confirm({ binding: f.left, returns: 'first' }, ctx)
  assert.equal(await soon(confirm, 'The confirmation'), true)
  assert.equal(f.kv.get('share:two').started, started)
  const confirmed = [...f.kv.keys()].filter((key) => key.startsWith('returns:'))
  assert.equal(confirmed.length, 1)
  delete f.hooks.returning
  const stop = { projectId: 'one', sectionId: f.sections.one }
  assert.equal(await soon(f.rpc.stop(stop, ctx), 'Stop sharing'), true)
  assert.deepEqual([f.kv.has('share:one'), f.kv.has('share:two')], [false, true])
  f.answer()
  await waiting
  await f.turn(f.thread('too late', 'one', null, f.sections.one))
  assert.deepEqual(f.sent, [
    [a.space, 'to the left'],
    [b.space, 'to the right'],
  ])
})

test('the messages of a thread stay in order, also if it moves to another Space in between', async (t) => {
  for (const [at, arrives] of [
    ['sending', true],
    // It has left the section before anything was sent.
    ['write', false],
  ])
    await t.test(at, async (t) => {
      const f = await twoSpaces(t, at)
      const scope = { projectId: 'one', sectionId: f.sections.one, anyProject: true }
      assert.ok(
        await f.rpc.scope({ ...f.accounts.left, ...scope, consent: true }, ctx),
        'open to any project',
      )
      const moved = f.thread('moved', 'two')
      const first = f.turn(moved)
      await f.asked
      moved.sectionId = f.sections.one
      const second = f.turn(moved)
      // Another thread there waits for neither.
      await soon(f.turn(f.thread('to the left', 'one')), 'The message')
      assert.deepEqual(f.sent, [[a.space, 'to the left']])
      f.answer()
      await Promise.all([first, second])
      assert.deepEqual(f.sent, [
        [a.space, 'to the left'],
        ...(arrives ? [[b.space, 'moved']] : []),
        [a.space, 'moved'],
      ])
    })
})

// Whoever stops doesn't wait for a server any more, so its answer can come after that.
// What somebody can change in the settings of the Space on the right.
const consent = true
const settings = {
  filter: (f) => f.change(),
  scope: (f) =>
    f.rpc.scope(
      {
        ...{ ...f.accounts.right, projectId: 'two', sectionId: f.sections.two },
        ...{ anyProject: true, consent },
      },
      ctx,
    ),
  readers: (f) => {
    f.hooks.roster = [{ did: 'did:web:new.invalid', read: true, write: false }]
    const { sectionId, started } = f.kv.get('share:two')
    return f.rpc.confirmReaders(
      {
        binding: f.right,
        readers: [b.identifier, 'did:web:new.invalid'],
        projects: [{ projectId: 'two', sectionId, started }],
      },
      ctx,
    )
  },
  agree: (f) => {
    f.hooks.agreement = 'needed'
    return f.rpc.agree({ binding: f.right, agrees: terms }, ctx)
  },
  confirm: (f) => {
    f.hooks.returning = { state: 'hidden', id: 'first' }
    return f.rpc.confirm({ binding: f.right, returns: 'first' }, ctx)
  },
  lookups: (f) =>
    f.rpc.lookups(
      { on: true, projectId: 'two', target: f.right, writers: [b.identifier], consent },
      ctx,
    ),
  // Stopped before there is anything to delete.
  enable: (f) => {
    f.hooks.agreement = 'needed'
    return f.rpc.enable(
      { projectId: 'three', ...f.accounts.right, consent, agrees: terms },
      ctx,
    )
  },
}

test('nothing is saved or written once sharing has stopped, whatever was waiting', async (t) => {
  const notSaved = {
    readers: ({ saved, id }) => assert.deepEqual([saved, id], [[], undefined]),
    agree: (answer) => assert.equal(answer, 'unsaved'),
  }
  for (const [name, change] of Object.entries(settings))
    for (const at of ['open', 'asking']) {
      // These ask nothing more once they are connected.
      if (at === 'asking' && ['filter', 'scope', 'lookups'].includes(name)) continue
      await t.test(`${name}, while the server hangs at ${at}`, async (t) => {
        const f = await twoSpaces(t, at)
        const waiting = change(f)
        await f.asked
        const projectId = name === 'enable' ? 'three' : 'two'
        const stop =
          name === 'lookups'
            ? f.rpc.lookups({ on: false, projectId }, ctx)
            : f.rpc.stop(
                { projectId, sectionId: f.kv.get('share:' + projectId)?.sectionId },
                ctx,
              )
        assert.equal(await soon(stop, 'Stopping'), true)
        f.answer()
        const answer = await soon(waiting, 'The change')
        ;(notSaved[name] ?? ((answer) => assert.equal(answer, false)))(answer)
        const left = [...f.kv.keys()].filter((key) => /^(share|returns|lookup):/.test(key))
        assert.deepEqual(
          left,
          name === 'lookups'
            ? ['share:two', 'share:one']
            : [...(name === 'enable' ? ['share:two'] : []), 'share:one'],
        )
        assert.deepEqual(
          [f.hooks.agreed ?? [], f.hooks.tried ?? false, f.sent],
          [[], false, []],
        )
      })
    }
})

test('sharing can be turned on again right after it was stopped', async (t) => {
  const f = await twoSpaces(t)
  const stopping = f.rpc.stop({ projectId: 'one', sectionId: f.sections.one }, ctx)
  const again = f.enable('one', f.accounts.left)
  assert.equal(await stopping, true)
  const id = await again
  assert.equal(f.kv.get('share:one').sectionId, id)
  assert.notEqual(id, f.sections.one)
})

test('nobody agrees in a Space for a project that another window has turned on elsewhere', async (t) => {
  const f = await twoSpaces(t, 'asking')
  const turnOn = (account) =>
    f.rpc.enable({ projectId: 'three', ...account, consent: true, agrees: terms }, ctx)
  f.hooks.agreement = 'needed'
  const waiting = turnOn(f.accounts.right)
  await f.asked
  assert.ok(await soon(turnOn(f.accounts.left), 'Turning on'))
  f.hooks.agreement = 'needed'
  f.answer()
  assert.equal(await waiting, false)
  assert.deepEqual(f.hooks.agreed, [a.space])
  assert.equal(f.kv.get('share:three').space, a.space)
})

test('the window that turned sharing on first decides where a project shares', async (t) => {
  const f = await twoSpaces(t)
  const waiting = f.enable('three', f.accounts.right)
  await f.asked
  const id = await soon(f.enable('three', f.accounts.left), 'Turning on')
  f.answer()
  assert.equal(await waiting, false)
  const { space, sectionId } = f.kv.get('share:three')
  assert.deepEqual([space, sectionId], [a.space, id])
})

test('a panel that shows an old section hears so without waiting for the server', async (t) => {
  const f = await twoSpaces(t)
  void f.turn(f.thread('to the right', 'two'))
  await f.asked
  const old = { ...f.accounts.right, projectId: 'two', sectionId: 'old' }
  const change = f.rpc.scope({ ...old, anyProject: true, consent: true }, ctx)
  assert.equal(await soon(change, 'The scope'), false)
})

test('the minute check leaves out only the Space whose server hangs', async (t) => {
  const f = fixture([b, a])
  const spaces = (await f.state()).spaces
  const ref = { rkey: 'thread', collection: 'at.droidspace.project.thread' }
  const repos = [a.identifier, b.identifier]
  f.hooks.records = repos.map((repo) => ({ ...ref, repo, value: { title: 'Example' } }))
  for (const [i, { target: binding }] of spaces.entries()) {
    const watch = { projectId: 'garden', repo: repos[i], rkey: ref.rkey, title: 'Example' }
    assert.ok(await f.rpc.mirror({ ...watch, binding, consent: true, watch: true }, ctx))
  }
  let never = Promise.withResolvers()
  let asked = []
  f.hooks.server = (space, step) => {
    if (step !== 'open') return
    asked.push(space)
    if (space === b.space) return never.promise
  }
  f.hooks.read = []
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const turns = async (ready) => {
    for (let i = 0; i < 1000 && !ready(); i++) await new Promise(setImmediate)
    assert.ok(ready())
  }
  // bb starts the next one only once this one has ended.
  const minute = async (reads) => {
    const check = f.sweep()
    // Reported later, once it has failed.
    check.catch(() => {})
    await turns(() => f.hooks.read.length === reads)
    t.mock.timers.tick(30000)
    await check
  }
  await minute(1)
  await minute(2)
  assert.deepEqual(asked, [b.space, a.space, a.space])
  assert.deepEqual(f.hooks.read, [a.profile, a.profile])
  const ended = never
  never = Promise.withResolvers()
  never.resolve()
  ended.reject(Error('Timed out'))
  for (let i = 0; i < 100; i++) await new Promise(setImmediate)
  assert.equal(asked.length, 3, 'no second check of it has waited')
  // Its error is reported once, and it takes part again.
  asked = []
  await assert.rejects(minute(4), /Could not refresh/)
  assert.deepEqual(asked, [b.space, a.space])
  await minute(6)
})

// What is read of a large Space stays in memory, and the check of its members already loads the
// owner's part. The other half of this is in line.test.mjs.
for (const [name, read] of [
  ['the panel', (f) => f.state()],
  ['the minute check', (f) => f.sweep()],
])
  test(`${name} reads one large Space at a time from its first step, and none that hangs keeps its place`, async (t) => {
    const spaces = ['one', 'two', 'three'].map(config)
    const f = fixture(spaces)
    const theirs = { repo: 'did:web:kim.invalid', rkey: 'thread' }
    const collection = 'at.droidspace.project.thread'
    f.hooks.records = [{ ...theirs, collection, value: { title: 'Example' } }]
    const watch = { ...theirs, projectId: 'garden', title: 'Example', watch: true }
    for (const { target: binding } of (await f.state()).spaces)
      assert.ok(await f.rpc.mirror({ ...watch, binding, consent: true }, ctx))
    const [hangs] = spaces
    const never = Promise.withResolvers()
    t.after(() => never.resolve())
    const steps = []
    const work = async (space) => {
      for (let i = 0; i < 50; i++) {
        const from = performance.now()
        while (performance.now() - from < 2);
        steps.push(space)
        if (due()) await turn()
      }
    }
    f.hooks.members = work
    f.hooks.history = async (space) => {
      await work(space)
      if (space === hangs.space) await never.promise
      await work(space)
    }
    const waiting = read(f)
    const others = spaces.slice(1).map(({ space }) => space)
    const done = (space) => steps.filter((step) => step === space).length === 150
    for (let i = 0; i < 2000 && !others.every(done); i++)
      await new Promise((resolve) => setTimeout(resolve, 10))
    assert.ok(others.every(done), 'The others wait for the one that hangs')
    const order = steps.filter((space, i) => space !== steps[i - 1])
    assert.deepEqual(order, [hangs.space, ...others], 'two were read at the same time')
    never.resolve()
    await waiting
  })

test('a Space that was disconnected while its read was in line is not read', async (t) => {
  const f = fixture([a, b])
  const never = Promise.withResolvers()
  t.after(() => never.resolve())
  const [first, asked] = [Promise.withResolvers(), []]
  f.hooks.members = (space) => {
    asked.push(space)
    first.resolve()
    return never.promise
  }
  const waiting = f.state()
  await first.promise
  assert.deepEqual(asked, [a.space], 'the other one is in line')
  await f.settings.experimental_set({ connection: JSON.stringify([a]) })
  never.resolve()
  await waiting
  assert.ok(!asked.includes(b.space))
})

test('a small Space is not behind a large one, and one that has grown gets in line', async () => {
  const spaces = ['large', 'small', 'grown'].map(config)
  const f = fixture(spaces)
  await f.state()
  const { cache } = f.hooks
  for (const [i, bytes] of [40e6, 1e6, 1e6].entries()) {
    const { identifier, space } = spaces[i]
    const repos = new Map([[identifier, { bytes }]])
    cache.set(cacheKey(identifier, space), { repos }, new Set(), cache.generation())
  }
  const steps = []
  const took = { large: 500, small: 10, grown: 500 }
  f.hooks.history = async (space) => {
    const name = space.split('/').at(-1)
    for (let i = 0; i < took[name]; i++) {
      const from = performance.now()
      while (performance.now() - from < 2);
      steps.push(name)
      if (due()) await turn()
    }
  }
  await f.state()
  const end = (name) => steps.lastIndexOf(name)
  assert.ok(end('small') < end('large') / 4, 'the small one waited')
  // From then on it no longer alternates with the large one.
  const own = steps.flatMap((step, i) => (step === 'grown' ? [i] : []))
  assert.ok(own.at(-100) > end('large'), 'both were read at the same time')
})

test('bb names whose sign-in may manage members, without asking the Space', async () => {
  const f = fixture([{ ...a, manage: true }, b])
  const { spaces } = contract.sharing.output.parse(await f.rpc.sharing(null, ctx))
  assert.deepEqual(
    spaces.map(({ target, manage }) => [target.space, manage]),
    [
      [a.space, true],
      [b.space, undefined],
    ],
  )
})

test('what is turned on is still listed if bb can’t read which Spaces there are', async (t) => {
  const f = await twoSpaces(t)
  t.mock.method(f.settings, 'get', async () => {
    throw Error()
  })
  const { groups, spaces } = await f.rpc.sharing(null, ctx)
  assert.equal(groups.length, 2)
  assert.equal(spaces, undefined)
})

test('the panel can ask for one Space, and bb says itself which there are', async (t) => {
  const f = await twoSpaces(t)
  const { spaces, groups } = contract.sharing.output.parse(await f.rpc.sharing(null, ctx))
  assert.deepEqual(
    spaces.map(({ target }) => target),
    [f.right, f.left],
  )
  assert.equal(groups.length, 2)
  const one = ({ connectionId }) =>
    f.rpc.state(contract.state.input.parse({ connectionId }), ctx)
  const waiting = one(f.right)
  await f.asked
  const left = await soon(one(f.left), 'The panel')
  assert.deepEqual([left.status, left.target], ['connected', f.left])
  assert.equal(left.spaces, undefined)
  // One that is no longer connected, and somebody who isn't a person's page.
  const gone = await one({ connectionId: 'gone' })
  assert.deepEqual(
    [gone.status, gone.account, gone.target],
    ['unavailable', null, undefined],
  )
  const other = { ...ctx, experimental_caller: { kind: 'plugin', pluginId: 'other' } }
  assert.equal((await f.rpc.sharing(null, other)).spaces, undefined)
  assert.equal(
    (await f.rpc.state({ connectionId: f.left.connectionId }, other)).account,
    null,
  )
  f.answer()
  assert.equal((await waiting).status, 'connected')
})

// What a person sees who disconnects or adds a Space while an agent answers elsewhere.
// `during` is that change, and each of these puts it at another moment of the message.
const moments = {
  'is being answered': async (f, t, during) => {
    await f.start(t)
    await settled()
    await during()
    await f.idle(t)
  },
  'was just begun': async (f, t, during) => {
    const begun = f.start(t)
    const done = during()
    await begun
    await done
    await f.idle(t)
  },
  'is being sent': async (f, t, during) => {
    await f.start(t)
    let done = false
    f.hooks.server = async (space, step) => {
      if (done || step !== 'write') return
      done = true
      await during()
    }
    await f.idle(t)
    delete f.hooks.server
  },
  // Whether it may be shared at all.
  'is asked about': async (f, t, during) => {
    let done = false
    f.hooks.server = async (space, step) => {
      if (done || step !== 'asking') return
      done = true
      await during()
    }
    await f.start(t)
    await settled()
    delete f.hooks.server
    assert.ok(done)
    await f.idle(t)
  },
  'begins meanwhile': async (f, t, during) => {
    const done = during()
    await f.start(t)
    await done
    await f.idle(t)
  },
}
async function settled() {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve))
}
const connect = (f, ...configs) =>
  f.settings.experimental_set({ connection: JSON.stringify(configs) })
const told = async (f, thread) =>
  (await f.rpc.unshared({ threadId: thread.id, texts: false }, ctx)).rows.map((row) => [
    row.reason,
    row.count,
  ])
const c = config('gamma')
// The same account in the same Space, with another sign-in.
const again = { ...b, profile: 'another' }
// Another account in the Space on the right.
const second = { ...b, identifier: 'did:web:second.invalid', profile: 'private-second' }

for (const [when, message] of Object.entries(moments)) {
  for (const [what, change] of [
    ['disconnecting another Space', (f) => f.rpc.disconnect(f.right, ctx)],
    ['adding a Space', (f) => connect(f, b, a, c)],
    [
      'disconnecting one and adding another',
      async (f) => {
        await f.rpc.disconnect(f.right, ctx)
        await connect(f, a, c)
      },
    ],
    [
      'a change that can’t be saved',
      async (f) => {
        const save = f.settings.experimental_set
        f.settings.experimental_set = async () => {
          throw Error('The disk is full')
        }
        assert.equal(await f.rpc.disconnect(f.right, ctx), false)
        f.settings.experimental_set = save
      },
    ],
  ])
    test(`a message that ${when} is shared in spite of ${what}`, async (t) => {
      const f = await twoSpaces(t, 'none')
      // As in sections from before connections had an ID.
      if (when === 'is being answered') delete f.kv.get('share:one').connectionId
      const left = f.thread('to the left', 'one')
      await message(f, left, () => change(f))
      assert.deepEqual(f.sent, [[a.space, 'to the left']])
      assert.deepEqual(await told(f, left), [])
      // The next one too, and what Settings say about the last one is still there.
      await f.turn(f.thread('next', 'one'))
      assert.equal(f.sent.length, 2)
      const [group] = (await f.rpc.sharing(null, ctx)).groups.filter(
        (g) => g.space === a.space,
      )
      assert.match(group.note, /^Last exchange published\./)
    })

  for (const [what, end, reason] of [
    ['its Space is disconnected', (f) => f.rpc.disconnect(f.right, ctx), 'disconnected'],
    [
      'its Space is disconnected and added again',
      async (f) => {
        await f.rpc.disconnect(f.right, ctx)
        await connect(f, a, b)
      },
      'disconnected',
    ],
    [
      'its Space is added again with another sign-in',
      async (f) => {
        await connect(f, a)
        await connect(f, a, again)
      },
      'disconnected',
    ],
    ['its sign-in is replaced at once', (f) => connect(f, a, again), 'disconnected'],
    ['sharing is stopped', (f) => f.stop(), 'sharing-stopped'],
    [
      'sharing is stopped and turned on again',
      async (f) => {
        await f.stop()
        // Not waited for here, because the message may have the Space's turn.
        f.enabled = f.enable('two', f.accounts.right)
      },
      'sharing-stopped',
    ],
    [
      'the settings can’t be read',
      async (f) => {
        await f.settings.experimental_set({ connection: 'nothing' })
        await connect(f, a, b)
      },
      'access',
    ],
    [
      'only the rights of its sign-in change',
      (f) => connect(f, a, { ...b, manage: true }),
      'access',
    ],
  ])
    for (const old of [false, true])
      test(`a message that ${when} stays here if ${what}${old ? ', in an old section' : ''}`, async (t) => {
        const f = await twoSpaces(t, 'none')
        f.stop = () => f.rpc.stop({ projectId: 'two', sectionId: f.sections.two }, ctx)
        if (old) delete f.kv.get('share:two').connectionId
        const right = f.thread('to the right', 'two')
        await message(f, right, () => end(f))
        if (f.enabled) assert.ok(await f.enabled)
        await settled()
        assert.deepEqual(f.sent, [])
        assert.deepEqual(await told(f, right), [[reason, 1]])
        // Nothing sends it later.
        await f.idle(right)
        assert.deepEqual(f.sent, [])
        assert.equal((await told(f, right)).length, 1)
      })
}

test('a message that bb reports twice keeps what it had when it began', async (t) => {
  for (const [end, reason] of [
    [(f) => f.rpc.disconnect(f.right, ctx), 'disconnected'],
    [
      (f) => f.rpc.stop({ projectId: 'two', sectionId: f.sections.two }, ctx),
      'sharing-stopped',
    ],
  ]) {
    const f = await twoSpaces(t, 'none')
    const [left, right] = [f.thread('left', 'one'), f.thread('right', 'two')]
    await Promise.all([f.start(left), f.start(right)])
    await settled()
    await end(f)
    f.start(left)
    f.start(right)
    await settled()
    await Promise.all([f.idle(left), f.idle(right)])
    assert.deepEqual(f.sent, [[a.space, 'left']])
    assert.deepEqual(await told(f, right), [[reason, 1]])
  }
})

test('of two accounts in one Space, only the one that is disconnected stops', async (t) => {
  for (const [end, sent] of [
    [(f) => f.rpc.disconnect(f.left, ctx), ['two']],
    [(f) => f.rpc.disconnect(f.right, ctx), ['one']],
  ]) {
    const f = fixture([a, { ...second, space: a.space }])
    const [left, right] = (await f.state()).spaces
    Object.assign(f, { left: left.target, right: right.target })
    assert.ok(await f.enable('one', left.account))
    assert.ok(await f.enable('two', right.account))
    const rows = ['one', 'two'].map((id) => f.thread(id, id))
    rows.map(f.start)
    await settled()
    assert.equal(await end(f), true)
    await Promise.all(rows.map(f.idle))
    assert.deepEqual(
      f.sent,
      sent.map((id) => [a.space, id]),
    )
    for (const row of rows)
      assert.deepEqual(
        await told(f, row),
        sent.includes(row.id) ? [] : [['disconnected', 1]],
      )
  }
})

test('what a person asked of another Space goes on while one is disconnected', async (t) => {
  const f = await twoSpaces(t, 'none')
  const during = (space, step) => {
    let done = false
    f.hooks.server = async (at, what) => {
      if (done || at !== space || what !== step) return
      done = true
      await f.rpc.disconnect(f.right, ctx)
      await connect(f, a, b)
    }
  }
  f.hooks.agreement = 'needed'
  during(a.space, 'asking')
  assert.equal(await f.rpc.agree({ binding: f.left, agrees: terms }, ctx), 'agreed')
  f.hooks.returning = { state: 'hidden', id: 'first' }
  f.hooks.confirmed = true
  during(a.space, 'asking')
  assert.equal(await f.rpc.confirm({ binding: f.left, returns: 'first' }, ctx), true)
  during(a.space, 'open')
  assert.ok(await f.changeLeft())
  during(a.space, 'open')
  assert.ok(await f.enable('three', f.accounts.left))
  // Of the Space itself, nothing is saved.
  for (const step of ['open', 'asking']) {
    f.hooks.agreement = 'needed'
    assert.ok(await f.enable('two', f.accounts.right).then(() => true))
    during(b.space, step)
    assert.equal(await f.rpc.agree({ binding: f.right, agrees: terms }, ctx), 'unsaved')
  }
})

test('a disconnect sends no notice that sharing was turned off', async (t) => {
  const f = await twoSpaces(t, 'none')
  const right = f.thread('right', 'two')
  await f.turn(right)
  f.start(right)
  await settled()
  await f.rpc.disconnect(f.right, ctx)
  await f.idle(right)
  assert.deepEqual((await f.rpc.sharing(null, ctx)).ended, [])
})

test('sharing that can’t be forgotten after a disconnect stays refused until it can', async (t) => {
  const f = await twoSpaces(t, 'none')
  const { delete: remove } = f.kv
  f.kv.delete = function (id) {
    if (id === 'share:two') throw Error('The disk is full')
    return remove.call(this, id)
  }
  await connect(f, a)
  await connect(f, a, b)
  await settled()
  // Its old section is still stored, and must not be used again.
  assert.ok(f.kv.has('share:two'))
  await f.turn(f.thread('right', 'two'))
  await f.turn(f.thread('left', 'one'))
  assert.deepEqual(f.sent, [[a.space, 'left']])
  f.kv.delete = remove
  await connect(f, b, a)
  await settled()
  assert.equal(f.kv.has('share:two'), false)
  assert.ok(await f.enable('two', f.accounts.right))
  await f.turn(f.thread('again', 'two'))
  assert.equal(f.sent.length, 2)
})

// The store can't delete what was turned on in the Space on the right. `heal` repairs it.
async function forgetful(t) {
  const f = await twoSpaces(t, 'none')
  f.kv.set('lookup:two', { projectId: 'two', ...f.right, id: 'old', since: 1 })
  const { delete: remove } = f.kv
  f.kv.delete = function (id) {
    if (/^(share|lookup):two$/.test(id)) throw Error('The disk is full')
    return remove.call(this, id)
  }
  return Object.assign(f, { heal: () => (f.kv.delete = remove) })
}
const restarted = async (f, ...configs) => {
  const next = fixture(configs, undefined, false, undefined, undefined, f)
  await settled()
  return next
}
// Nothing goes to the Space on the right for what was turned on before it was disconnected.
async function nothingCounts(f) {
  await f.turn(f.thread('to the right', 'two', null, f.kv.get('share:two')?.sectionId))
  assert.deepEqual(f.sent, [])
  const lookup = await f.tools.droidspace_evidence.execute(
    { question: 'pump' },
    { threadId: 'to the right', projectId: 'two', signal: new AbortController().signal },
  )
  assert.equal(f.hooks.read, undefined, JSON.stringify(lookup))
}
for (const [name, steps] of Object.entries({
  'a restart before the Space is back, and the store still fails': async (f) => {
    await connect(f, a)
    await settled()
    const next = await restarted(f, a)
    await connect(next, a, b)
    return next
  },
  'a restart after which the store works, and a change while bb is off': async (f) => {
    await connect(f, a)
    await settled()
    f.heal()
    await restarted(f, a)
    return restarted(f, a, b)
  },
  'a restart with a store that works again a minute later': async (f) => {
    await connect(f, a)
    await settled()
    const next = await restarted(f, a)
    f.heal()
    await next.sweep()
    return restarted(f, a, b)
  },
  'a restart after the Space is back, a minute after the store works again': async (f) => {
    await connect(f, a)
    await connect(f, a, b)
    await settled()
    f.heal()
    await f.sweep()
    return restarted(f, a, b)
  },
}))
  test('what couldn’t be forgotten doesn’t count again after ' + name, async (t) => {
    const f = await forgetful(t)
    const next = await steps(f)
    await nothingCounts(next)
    f.heal()
    await next.sweep()
    await settled()
    assert.deepEqual(
      [...f.kv.keys()].filter((key) => /^(share|lookup):/.test(key)),
      ['share:one'],
    )
    // And it can be turned on anew.
    const account = (await next.state()).spaces.find((s) => s.target.space === b.space)
    assert.ok(await next.enable('two', account.account))
    await next.turn(next.thread('anew', 'two'))
    assert.deepEqual(next.sent, [[b.space, 'anew']])
  })

// What is stored as turned on, by the project.
const stored = (f) => [...f.kv.keys()].filter((key) => /^(share|lookup):/.test(key)).sort()
for (const [name, setting] of Object.entries({
  'fails to load': () => ({ fails: true, connection: JSON.stringify([a, b]) }),
  'isn’t valid JSON': () => ({ connection: '[{' }),
}))
  test(`a list of connections that ${name} deletes nothing that was turned on`, async (t) => {
    const f = await twoSpaces(t, 'none')
    f.kv.set('lookup:two', { projectId: 'two', ...f.right, id: 'on', since: 1 })
    const before = stored(f)
    assert.deepEqual(before, ['lookup:two', 'share:one', 'share:two'])
    const next = fixture(setting(), undefined, false, undefined, undefined, f)
    await settled()
    assert.deepEqual(stored(next), before)
    await next.sweep()
    await settled()
    assert.deepEqual(stored(next), before)
    // Once it can be read again, sharing goes on.
    const well = await restarted(f, a, b)
    await well.turn(well.thread('later', 'two'))
    assert.deepEqual(well.sent, [[b.space, 'later']])
  })

for (const connection of [undefined, ''])
  test(`a start with ${connection === '' ? 'an empty' : 'no'} setting forgets what the store kept`, async (t) => {
    const f = fixture([b])
    const { account } = await f.state()
    const section = await f.enable('two', account)
    const { delete: remove } = f.kv
    f.kv.delete = () => {
      throw Error('The disk is full')
    }
    await connect(f)
    await settled()
    assert.deepEqual(stored(f), ['share:two'])
    f.kv.delete = remove
    const next = fixture({ connection }, undefined, false, undefined, undefined, f)
    await settled()
    assert.deepEqual(stored(next), [])
    // The connection comes back while bb is off.
    const back = await restarted(f, b)
    await back.turn(back.thread('back', 'two', null, section))
    assert.deepEqual(back.sent, [])
  })

test('one row that the store can’t delete keeps no other', async (t) => {
  for (const kind of ['share', 'lookup']) {
    const f = await twoSpaces(t, 'none')
    for (const id of ['one', 'two'])
      f.kv.set('lookup:' + id, {
        ...{ projectId: id, ...f[id === 'one' ? 'left' : 'right'] },
        ...{ id: 'on', since: 1 },
      })
    const { delete: remove } = f.kv
    // Whichever comes first.
    const stuck = stored(f).find((key) => key.startsWith(kind))
    f.kv.delete = function (id) {
      if (id === stuck) throw Error('The disk is full')
      return remove.call(this, id)
    }
    await connect(f)
    await settled()
    assert.deepEqual(stored(f), [stuck])
    f.kv.delete = remove
    await f.sweep()
    await settled()
    assert.deepEqual(stored(f), [])
  }
})

test('while the store still fails, panels keep what somebody types, and other Spaces share', async (t) => {
  const f = await forgetful(t)
  await connect(f, a)
  await connect(f, a, b)
  await settled()
  f.published.length = 0
  await f.sweep()
  assert.deepEqual(f.published, [])
  await f.turn(f.thread('left', 'one'))
  assert.deepEqual(f.sent, [[a.space, 'left']])
  f.heal()
  f.published.length = 0
  await f.sweep()
  // The second time once it can be used again.
  assert.deepEqual(f.published, ['updated', 'updated'])
  // And then there is nothing left to do.
  f.published.length = 0
  await f.sweep()
  assert.deepEqual(f.published, [])
})

test('a thread still tells what stayed here before its Space was disconnected', async (t) => {
  for (const [name, end] of Object.entries({
    'by Disconnect': (f) => f.rpc.disconnect(f.right, ctx),
    'in the settings': (f) => connect(f, a),
  }))
    await t.test(name, async (t) => {
      const f = await twoSpaces(t, 'none')
      const lost = f.thread('lost', 'two')
      const [fine] = [f.thread('fine', 'two')]
      await f.turn(fine)
      f.hooks.reader = true
      await f.turn(lost)
      f.hooks.reader = false
      const before = await told(f, lost)
      assert.deepEqual(before, [['access', 1]])
      await end(f)
      await settled()
      assert.deepEqual(await told(f, lost), before)
      assert.deepEqual(await told(f, fine), [])
      // Another Space's section is still on, and this is no notice.
      const rows = [...f.kv.keys()].filter((key) => /^(stopped|ended):/.test(key))
      assert.deepEqual(rows, ['stopped:' + f.kv.get(rows[0]).sectionId])
    })
})

test('nothing is saved or written for a Space that was disconnected, also if it is back', async (t) => {
  const message = (f) => f.turn(f.thread('to the right', 'two')).then(() => false)
  for (const [name, change] of Object.entries({ ...settings, message }))
    for (const at of ['open', 'asking'])
      for (const waits of [false, true]) {
        if (at === 'asking' && (waits || ['filter', 'scope', 'lookups'].includes(name)))
          continue
        const when = waits ? 'behind another one' : 'while the server hangs at ' + at
        await t.test(`${name}, ${when}`, async (t) => {
          const f = await twoSpaces(t, at)
          const first = waits && f.turn(f.thread('first', 'two'))
          const waiting = change(f)
          await f.asked
          await settled()
          const { opened } = f.hooks
          assert.equal(await soon(f.rpc.disconnect(f.right, ctx), 'Disconnect'), true)
          await connect(f, a, b)
          await settled()
          f.answer()
          const answer = await soon(waiting, name)
          await first
          if (name === 'readers') assert.equal(answer.id, undefined)
          else if (name === 'agree') assert.equal(answer, 'unsaved')
          else assert.equal(answer, false)
          // Nobody asks the server for something that counts for nothing.
          assert.equal(f.hooks.opened, opened)
          assert.deepEqual(
            [...f.kv.keys()].filter((key) => /^(share|returns|lookup):/.test(key)),
            ['share:one'],
          )
          assert.deepEqual(
            [f.hooks.agreed ?? [], f.hooks.tried ?? false, f.sent],
            [[], false, []],
          )
        })
      }
})

test('what Settings say about the last message stays when another Space goes', async (t) => {
  const f = await twoSpaces(t, 'none')
  await f.turn(f.thread('left', 'one'))
  await f.rpc.disconnect(f.right, ctx)
  const [group] = (await f.rpc.sharing(null, ctx)).groups
  assert.equal(group.note, 'Last exchange published.')
})

test('who begins to copy a conversation gets no copy once its Space was disconnected', async (t) => {
  const f = await twoSpaces(t, 'none')
  const [repo, rkey] = [a.identifier, 'remote']
  f.hooks.records = [{ repo, rkey, collection: 'at.droidspace.project.thread' }]
  f.hooks.history = async () => {
    f.hooks.history = undefined
    await f.rpc.disconnect(f.right, ctx)
    await connect(f, a, b)
  }
  const copy = (binding) =>
    f.rpc.mirror(
      { binding, projectId: 'garden', repo, rkey, title: 'A title', consent: true },
      ctx,
    )
  assert.equal(await copy(f.right), null)
  assert.equal(f.threads.size, 0)
  // Of another Space, it goes on.
  const g = await twoSpaces(t, 'none')
  g.hooks.records = [{ ...f.hooks.records[0], repo: b.identifier }]
  g.hooks.history = async () => {
    g.hooks.history = undefined
    await g.rpc.disconnect(g.right, ctx)
  }
  const made = await g.rpc.mirror(
    {
      ...{ binding: g.left, projectId: 'garden', repo: b.identifier, rkey },
      ...{ title: 'A title', consent: true },
    },
    ctx,
  )
  assert.equal(made?.created, true)
})

test('a Space that is disconnected while bb opens it is asked nothing more', async (t) => {
  const f = await twoSpaces(t)
  const asked = []
  f.hooks.members = (space) => asked.push(space)
  const waiting = f.turn(f.thread('to the right', 'two'))
  await f.asked
  assert.equal(await f.rpc.disconnect(f.right, ctx), true)
  f.answer()
  await waiting
  assert.deepEqual(asked, [])
  assert.deepEqual(f.sent, [])
})

test('a copy gets nothing new once its Space was disconnected, also if it is back', async (t) => {
  const f = await twoSpaces(t, 'none')
  const [repo, rkey] = [a.identifier, 'remote']
  f.hooks.records = [{ repo, rkey, collection: 'at.droidspace.project.thread' }]
  const what = { binding: f.right, projectId: 'garden' }
  const { id } = await f.rpc.mirror(
    { ...what, repo, rkey, title: 'A title', consent: true },
    ctx,
  )
  const sync = () => f.rpc.syncMirror({ ...what, id }, ctx)
  assert.notEqual(await sync(), 'unavailable')
  f.hooks.history = async () => {
    f.hooks.history = undefined
    await f.rpc.disconnect(f.right, ctx)
    await connect(f, a, b)
  }
  assert.equal(await sync(), 'unavailable')
  assert.notEqual(await sync(), 'unavailable')
})

test('nothing begins in a Space while its disconnect is being saved', async (t) => {
  const f = await twoSpaces(t, 'none')
  const [saving, saved] = [Promise.withResolvers(), Promise.withResolvers()]
  const save = f.settings.experimental_set
  f.settings.experimental_set = async (value) => {
    saving.resolve()
    await saved.promise
    return save(value)
  }
  const gone = f.rpc.disconnect(f.right, ctx)
  await saving.promise
  const { opened } = f.hooks
  assert.equal(await f.enable('three', f.accounts.right), false)
  assert.equal(await settings.agree(f), 'unsaved')
  assert.equal(await settings.lookups(f), false)
  assert.equal(f.hooks.opened, opened)
  delete f.hooks.agreement
  assert.ok(await f.enable('three', f.accounts.left))
  saved.resolve()
  assert.equal(await gone, true)
})

// A page asks something of a conversation, first for a preview and then with its approval.
async function asking(t) {
  const f = await twoSpaces(t, 'none')
  f.hooks.publish = f.hooks.extra = true
  f.hooks.projectState = (c) => {
    const target = {
      ...{ space: c.space, repo: c.identifier, rkey: 'example' },
      collection: 'at.droidspace.project.thread',
    }
    const { space, ...record } = target
    const value = {
      ...{ $type: target.collection, title: 'Demo' },
      createdAt: '2026-02-01T00:00:00.000Z',
    }
    return {
      snapshot: { space, records: [{ ...record, value }] },
      revisions: new Map([[identity(target), 'revision']]),
    }
  }
  const to = 'did:web:reader.invalid'
  f.hooks.roster = [{ did: to, read: true, write: false }]
  delete f.hooks.extra
  f.ask = ({ connectionId, space, did }, approval) => {
    const target = { space, repo: did, rkey: 'example' }
    return f.rpc.conversation(
      {
        binding: { connectionId, space, did },
        request: {
          ...{ action: 'ask', me: did, to, text: 'Why?', ...(approval && { approval }) },
          target: { ...target, collection: 'at.droidspace.project.thread' },
        },
      },
      ctx,
    )
  }
  return f
}
test('a preview from before a disconnect counts for nothing, and for another Space it does', async (t) => {
  const f = await asking(t)
  const [left, right] = [await f.ask(f.left), await f.ask(f.right)]
  assert.ok(left.approval && right.approval)
  await f.rpc.disconnect(f.right, ctx)
  await connect(f, a, b)
  await settled()
  assert.equal((await f.ask(f.left, left.approval)).published, true)
  assert.notEqual((await f.ask(f.right, right.approval))?.published, true)
})

test('an answer that is being shared stops if its Space is disconnected', async (t) => {
  for (const side of ['left', 'right']) {
    const f = await asking(t)
    const { approval } = await f.ask(f[side])
    const look = f.hooks.projectState
    let done = false
    f.hooks.projectState = async (c) => {
      if (!done) {
        done = true
        await f.rpc.disconnect(f.right, ctx)
        await connect(f, a, b)
      }
      // The check right before the write gets the same.
      f.hooks.projectState = look
      return look(c)
    }
    const answer = await f.ask(f[side], approval)
    assert.equal(answer?.published === true, side === 'left', side)
  }
})

test('a disconnect that can’t be saved is not told as one', async (t) => {
  const f = await twoSpaces(t, 'none')
  const right = f.thread('to the right', 'two')
  await f.start(right)
  await settled()
  f.settings.experimental_set = async () => {
    throw Error('The disk is full')
  }
  assert.equal(await f.rpc.disconnect(f.right, ctx), false)
  await f.idle(right)
  assert.deepEqual(f.sent, [])
  // Its section is off all the same, and the thread still says it.
  assert.equal(f.kv.has('share:two'), false)
  assert.deepEqual(await told(f, right), [['access', 1]])
  assert.ok(await f.enable('two', f.accounts.right))
})

test('panels hear when a replaced sign-in can be asked again', async (t) => {
  const f = await twoSpaces(t, 'none')
  const lookups = { projectId: 'two', target: f.right, writers: [b.identifier] }
  assert.ok(await f.rpc.lookups({ on: true, ...lookups, consent: true }, ctx))
  const slow = Promise.withResolvers()
  const { delete: remove } = f.kv
  f.kv.delete = async function (id) {
    if (id === 'lookup:two') await slow.promise
    return remove.call(this, id)
  }
  await connect(f, a, again)
  await settled()
  const right = async () => (await f.state()).spaces[1].status
  assert.equal(await right(), 'unavailable')
  f.published.length = 0
  slow.resolve()
  await settled()
  assert.deepEqual(f.published, ['updated'])
  assert.equal(await right(), 'connected')
})
