import test from 'node:test'
import assert from 'node:assert/strict'
import { excerpt } from './excerpt.ts'

const common = { kind: 'conversation', threadId: 't', turnId: 'turn' }
const request = { kind: 'message', isGrouped: false, status: 'accepted' }
const empty = {
  webImages: 0,
  localImages: 0,
  localFiles: 0,
  imageUrls: [],
  localImagePaths: [],
  localFilePaths: [],
  localFileDetails: [],
}

function mock({ thread, user, assistant } = {}) {
  const rows = {
    1: {
      ...common,
      role: 'user',
      initiator: 'user',
      senderThreadId: null,
      systemMessageKind: 'unlabeled',
      systemMessageSubject: null,
      mentions: [],
      attachments: empty,
      turnRequest: request,
      text: 'Question?',
      messageSeq: 1,
      sourceSeqStart: 1,
      sourceSeqEnd: 1,
      ...user,
    },
    9: {
      ...common,
      role: 'assistant',
      turnRequest: null,
      attachments: null,
      messageSeq: 9,
      sourceSeqStart: 5,
      sourceSeqEnd: 9,
      text: 'Answer.',
      ...assistant,
    },
  }
  return {
    sdk: {
      threads: {
        events: {
          async list({ afterSeq }) {
            return afterSeq === 9
              ? [
                  {
                    type: 'turn/completed',
                    scope: { kind: 'turn', turnId: 'turn' },
                    data: { status: 'completed' },
                  },
                ]
              : []
          },
        },
        async get(args) {
          assert.deepEqual(args, { threadId: 't' })
          return {
            id: 't',
            visibility: 'visible',
            deletedAt: null,
            status: 'idle',
            ...thread,
          }
        },
        async message({ threadId, seq }) {
          assert.equal(threadId, 't')
          return { message: rows[seq], before: [], after: [] }
        },
      },
    },
  }
}

test('extracts only the requested text, preserving whitespace', async () => {
  const prompt = ' Question?\n'
  assert.deepEqual(await excerpt(mock({ user: { text: prompt } }), 't', 1, 9), {
    prompt,
    reply: 'Answer.',
    removed: [],
  })
})

test('requires ordered positive integer sequences', async () => {
  for (const [a, b] of [
    [0, 9],
    [1, 1],
    [9, 1],
    [1, 2.5],
    [1, Infinity],
  ])
    await assert.rejects(excerpt(mock(), 't', a, b), /ordered/)
})

test('rejects hidden, incomplete, unrelated or nonplain rows', async () => {
  for (const change of [
    { thread: { visibility: 'hidden' } },
    { thread: { deletedAt: 42 } },
    { user: { turnId: null } },
    { assistant: { turnId: 'other' } },
    { assistant: { threadId: 'other' } },
    { assistant: { messageSeq: 8 } },
    { assistant: { sourceSeqEnd: 10 } },
    { assistant: { role: 'user' } },
    { assistant: { kind: 'tool' } },
    { user: { initiator: 'agent' } },
    { user: { initiator: 'system' } },
    { user: { systemMessageKind: 'ownership-assigned' } },
    { user: { mentions: [{}] } },
    { user: { turnRequest: { ...request, status: 'pending' } } },
    { user: { turnRequest: { ...request, kind: 'steer' } } },
    { user: { attachments: { ...empty, localFiles: 1 } } },
    { assistant: { attachments: { ...empty, imageUrls: ['image'] } } },
    { assistant: { text: '  ' } },
    { user: { text: 'x'.repeat(16001) } },
  ])
    await assert.rejects(excerpt(mock(change), 't', 1, 9), /Expected/)
})

// The thread can be busy with the next message, so only the turn itself tells.
test('needs the end of the turn, whatever the thread does now', async () => {
  const scope = { kind: 'turn', turnId: 'turn' }
  const completed = { type: 'turn/completed', scope, data: { status: 'completed' } }
  for (const end of [
    undefined,
    { ...completed, data: { status: 'failed' } },
    { ...completed, type: 'turn/started' },
    { ...completed, scope: { ...scope, turnId: 'next' } },
  ]) {
    const bb = mock({ thread: { status: 'active' } })
    assert.equal((await excerpt(bb, 't', 1, 9)).reply, 'Answer.')
    bb.sdk.threads.events.list = async () => (end ? [end] : [])
    await assert.rejects(excerpt(bb, 't', 1, 9), { reason: 'incomplete' })
  }
})

test('reports why a message is not shared, without echoing it', async () => {
  const added = { ...request, kind: 'steer' }
  const policy = { secret: 'skip', 'local-path': 'skip', 'private-address': 'skip' }
  for (const [change, reason] of [
    [{ text: 'password=hunter2' }, 'secret'],
    [{ text: 'Bearer abc' }, 'secret'],
    [{ text: 'https://github.com/team/project?code=example' }, 'secret'],
    [{ text: 'http://127.0.0.1:50100/droidspace-repair?state=x&code=example' }, 'secret'],
    [{ text: '/Users/example/file' }, 'local-path'],
    [{ text: 'http://wiki.internal/page' }, 'private-address'],
    [{ text: 'x'.repeat(4097) }, 'too-long'],
    [{ text: '\u{1f600}'.repeat(4097) }, 'too-long'],
    [{ text: '  ' }, 'empty'],
    [{ attachments: { ...empty, localFiles: 1 } }, 'attachment'],
  ])
    for (const role of ['user', 'assistant'])
      await assert.rejects(
        excerpt(mock({ [role]: change }), 't', 1, 9, { policy }),
        (error) => {
          assert.equal(error.reason, reason)
          if (change.text?.trim())
            assert.ok(!(error.message + error.stack).includes(change.text.slice(0, 20)))
          return true
        },
      )
  for (const [user, reason] of [
    // One that was added while the agent worked.
    [{ turnRequest: added }, 'incomplete'],
    [{ turnRequest: { ...request, isGrouped: true } }, 'grouped'],
    [{ mentions: [{}] }, 'mention'],
    [{ initiator: 'agent', mentions: [{}] }, 'automatic'],
    [{ initiator: 'system' }, 'automatic'],
    [{ senderThreadId: 'other' }, 'automatic'],
    [{ systemMessageKind: 'ownership-assigned' }, 'automatic'],
    [{ systemMessageSubject: {} }, 'automatic'],
  ])
    await assert.rejects(excerpt(mock({ user }), 't', 1, 9), { reason })
  for (const change of [
    { assistant: { turnId: 'other' } },
    { user: { turnRequest: { ...request, status: 'pending' } } },
  ])
    await assert.rejects(excerpt(mock(change), 't', 1, 9), { reason: 'incomplete' })
})

test('first prompt requires the matching acceptance event', async () => {
  const bb = mock({ user: { turnId: null } })
  const events = bb.sdk.threads.events
  const end = events.list
  let linked = 'req1'
  events.list = async (opts) =>
    opts.afterSeq === 9
      ? end(opts)
      : [
          {
            type: 'client/turn/requested',
            seq: 1,
            data: { requestId: 'req1' },
          },
          {
            type: 'turn/input/accepted',
            scope: { kind: 'turn', turnId: 'turn' },
            data: { clientRequestId: linked },
          },
        ]
  assert.equal((await excerpt(bb, 't', 1, 9)).reply, 'Answer.')
  linked = 'req2'
  await assert.rejects(excerpt(bb, 't', 1, 9), /matching initial/)
})

import { groups, sharedKey } from './group.ts'
const destination = {
  space: 'at:space/did:web:team.invalid/at.droidspace.project/demo',
  did: 'alice',
  readers: ['alice', 'bob'],
  writer: true,
}
const roster = () => destination.readers.map((did) => ({ did, read: true, write: true }))

function groupFixture(prompt = 'Question?', reply = 'Answer.') {
  const bb = mock({ user: { text: prompt }, assistant: { text: reply } })
  const handlers = {},
    sent = []
  const storage = new Map()
  const section = { id: 'new', name: '' }
  const current = {
    id: 't',
    status: 'idle',
    sectionId: 'new',
    projectId: 'proj_personal',
    parentThreadId: null,
    visibility: 'visible',
    archivedAt: null,
    deletedAt: null,
  }
  bb.events = { on: (name, fn) => (handlers[name] = fn) }
  bb.onDispose = () => {}
  bb.storage = {
    kv: {
      list: async (prefix) => [...storage.keys()].filter((k) => k.startsWith(prefix)),
      get: async (key) => storage.get(key),
      set: async (key, v) => storage.set(key, v),
      delete: async (key) => storage.delete(key),
    },
  }
  bb.sdk.projects = { get: async () => ({ name: 'Example' }) }
  bb.sdk.threadSections = {
    create: async ({ name }) => {
      section.name = name
      return section
    },
    list: async () => {
      if (state.dispatching) await state.check?.()
      return [section]
    },
  }
  const threads = bb.sdk.threads
  threads.get = async ({ threadId }) =>
    threadId === 'parent'
      ? {
          ...current,
          id: 'parent',
          parentThreadId: null,
          projectId: 'proj_personal',
          sectionId: 'new',
        }
      : { ...current }
  const scope = { kind: 'turn', turnId: 'turn' }
  const state = {
    author: 'alice',
    time: Date.now() + 1000,
    read: 0,
    request: 1,
  }
  const message = threads.message
  threads.message = async ({ seq }) => {
    state.read++
    const local = seq - state.request + 1
    const result = await message({ seq: local, threadId: 't' })
    return {
      message: {
        ...result.message,
        messageSeq: seq,
        sourceSeqStart: seq,
        sourceSeqEnd: seq,
      },
    }
  }
  threads.events.list = async ({ types, afterSeq = 0, beforeSeq = Infinity }) => {
    const seq = state.request
    const requested = { type: 'client/turn/requested', seq, createdAt: state.time }
    const rows = [
      { ...requested, data: { initiator: 'user', senderThreadId: null } },
      { type: 'turn/input/accepted', seq: seq + 1, scope },
      {
        ...{ type: 'item/completed', seq: seq + 8, scope },
        data: { item: { type: 'agentMessage' } },
      },
      {
        ...{ type: 'turn/completed', seq: seq + 9, scope },
        data: { status: 'completed' },
      },
    ]
    return rows.filter(
      (row) => types.includes(row.type) && row.seq > afterSeq && row.seq < beforeSeq,
    )
  }
  const group = groups(
    bb,
    async (run) =>
      run({
        ...destination,
        did: state.author,
        ...state.access,
        requireRoom() {},
        needsAgreement: async () => false,
        returning: async () => undefined,
        append: async (draft, allowed) => {
          state.dispatching = true
          if (await allowed(state.roster ?? roster())) sent.push(draft)
          else throw Error()
        },
      }),
    () => {},
  )
  const start = (sectionId = 'new') =>
    handlers['thread.active']({
      thread: { ...current, status: 'active', sectionId },
    })
  const idle = (sectionId = 'new') =>
    handlers['thread.idle']({
      thread: { ...current, sectionId },
      lastAssistantText: reply,
    })
  return { start, idle, state, sent, current, group, section, storage }
}
test('one opt-in, successive exchanges share a thread and duplicate idle is ignored', async () => {
  const { group, state, sent, start, idle } = groupFixture()
  start()
  await idle()
  assert.equal(state.read, 0)
  await group.enable('proj_personal', destination)
  await idle()
  assert.equal(sent.length, 0)
  start()
  await idle()
  await idle()
  state.request = 100
  start()
  await idle()
  assert.equal(sent.length, 2)
  assert.equal(sent[0].threadKey, sent[1].threadKey)
  assert.notEqual(sent[0].turnKey, sent[1].turnKey)
  assert.equal(sent[1].reply, 'Answer.')
  assert.equal(JSON.stringify(sent).includes('threadId'), false)
})
test('no backfill, no mid-turn join, no publication after a move, account switch or disconnect', async () => {
  const { group, state, current, sent, start, idle, section } = groupFixture()
  await group.enable('proj_personal', destination)
  state.time = 1
  start()
  await idle()
  state.time = Date.now() + 100
  start(null)
  await idle()
  start('lookalike')
  await idle()
  start()
  await idle(null)
  assert.equal(state.read, 0)
  current.sectionId = null
  start()
  await idle()
  current.sectionId = 'new'
  state.author = 'bob'
  start()
  await idle()
  state.author = 'alice'
  section.name = 'Private'
  start()
  await idle()
  assert.equal(sent.length, 0)
  await group.stop('proj_personal')
  start()
  await idle()
  assert.equal(sent.length, 0)
})

test('a nested thread inherits only within the bound project', async () => {
  const { group, current, start, idle, sent } = groupFixture()
  await group.enable('proj_personal', destination)
  current.parentThreadId = 'parent'
  current.sectionId = null
  start(null)
  await idle(null)
  assert.equal(sent.length, 1)
  current.projectId = 'elsewhere'
  start(null)
  await idle(null)
  start('new')
  await idle('new')
  assert.equal(sent.length, 1)
})

test('reader changes veto publication and settings reset removes consent', async () => {
  const { group, state, start, idle, sent } = groupFixture()
  await group.enable('proj_personal', destination)
  state.roster = [...roster(), { did: 'later', read: true, write: false }]
  start()
  await idle()
  assert.equal(sent.length, 0)
  assert.equal(
    (await group.list({ ...destination, readers: ['alice', 'bob', 'later'] }))[0].enabled,
    false,
  )
  await group.reset()
  assert.deepEqual(await group.list(), [])
})

test('changed reader list during consent cannot enable automatic sharing', async () => {
  const { group, start, idle, sent } = groupFixture()
  await assert.rejects(
    group.enable('proj_personal', { ...destination, readers: ['alice'] }),
  )
  await assert.rejects(group.enable('proj_personal', { ...destination, writer: false }))
  start()
  await idle()
  assert.equal(sent.length, 0)
})

test('restoring access at idle cannot publish a turn begun while paused', async () => {
  const { group, state, start, idle, sent } = groupFixture()
  await group.enable('proj_personal', destination)
  for (const access of [
    { readers: ['alice', 'bob', 'new'] },
    { did: 'other' },
    { writer: false },
    { space: 'different' },
  ]) {
    state.access = access
    start()
    await new Promise((resolve) => setImmediate(resolve))
    state.access = {}
    await idle()
  }
  assert.equal(sent.length, 0)
  assert.equal(state.read, 0)
  state.request = 100
  start()
  await idle()
  assert.equal(sent.length, 1)
})

test('stop during the final section check blocks the pending dispatch', async () => {
  const { group, state, start, idle, sent } = groupFixture()
  await group.enable('proj_personal', destination)
  const entered = Promise.withResolvers()
  const resume = Promise.withResolvers()
  state.check = () => {
    entered.resolve()
    return resume.promise
  }
  start()
  const writing = idle()
  await entered.promise
  await group.stop('proj_personal')
  await group.enable('proj_personal', destination)
  resume.resolve()
  await writing
  assert.equal(sent.length, 0)
})

test('matching a published copy survives a pause, stop and reset without consent', async () => {
  const { group, start, idle, sent, current } = groupFixture()
  await group.enable(current.projectId, destination)
  start()
  await idle()
  const paused = { ...destination, writer: false }
  assert.equal((await group.list(paused))[0].enabled, false)
  const [source] = await group.sources(paused)
  assert.equal(sharedKey(source, current.id), sent[0].threadKey)
  assert.deepEqual(Object.keys(source).sort(), ['did', 'projectId', 'sectionId', 'space'])
  await group.stop(current.projectId)
  await group.reset()
  assert.deepEqual(await group.sources(destination), [source])
  assert.deepEqual(await group.sources({ ...destination, did: 'other' }), [])
  assert.deepEqual(await group.sources({ ...destination, space: 'other' }), [])
  assert.deepEqual(await group.list(destination), [])
  start()
  await idle()
  assert.equal(sent.length, 1)
})

test('shares clean GitHub links and prose intact without admitting Steer prompts', async () => {
  const cases = [
    ['commit and push', 'See [commit](https://github.com/team/project/commit/abc123).'],
    [
      'merge this',
      'Merged [here](https://github.com/team/project/tree/main) in `team/project`.',
    ],
    ['Are we publishing to my pds/atomosphere?', 'Yes, PDS/Atmosphere is read/write.'],
    ['and/or', 'See https://github.com/team/project/pull/42.'],
    // Only a decision or a handoff has to hold whole ones.
    ['What is dsc1_0a0a0a0a…?', 'A citation that was cut short, [dsc1_0a0a0a0a…].'],
    ['Why does src/app.ts fail?', 'Fixed in `src/app.ts:42`. See https://example.com/a.'],
  ]
  for (const [prompt, reply] of cases) {
    const { group, sent, start, idle } = groupFixture(prompt, reply)
    await group.enable('proj_personal', destination)
    start()
    await idle()
    assert.equal(sent.length, 1)
    assert.equal(sent[0].prompt, prompt)
    assert.equal(sent[0].reply, reply)
  }
  const bb = mock({ user: { turnRequest: { ...request, kind: 'steer' } } })
  await assert.rejects(excerpt(bb, 't', 1, 9), /plain user message/)
})

test('a skipped exchange keeps its reason, and no other trace of the text', async () => {
  const policy = { secret: 'skip', 'local-path': 'skip', 'private-address': 'skip' }
  const cases = [
    ['Question?', 'Use password=hunter2 there.', 'secret', /password, key or token/],
    ['Open /home/example/notes', 'Done.', 'local-path', /file path/],
    ['Question?', 'x'.repeat(4097), 'too-long', /the message or its answer is too long/],
  ]
  for (const [prompt, reply, reason, note] of cases) {
    const { group, sent, start, idle, storage } = groupFixture(prompt, reply)
    await group.enable('proj_personal', destination, policy)
    start()
    await idle()
    assert.equal(sent.length, 0)
    const [shown] = await group.list(destination)
    assert.match(shown.note, note)
    assert.equal(shown.recent[0].state, 'skipped')
    assert.equal(shown.recent[0].reason, reason)
    const status = await group.inspect('proj_personal', 't', false)
    assert.equal(status.recent[0].reason, reason)
    assert.match(status.recent[0].explanation, note)
    const kept = JSON.stringify([shown, status, ...storage])
    for (const text of ['hunter2', '/home/example', 'xxxx']) assert.ok(!kept.includes(text))
  }
})

test('a skip for lost access or an unfinished turn says so', async () => {
  const lost = groupFixture()
  await lost.group.enable('proj_personal', destination)
  lost.start()
  await new Promise((resolve) => setImmediate(resolve))
  lost.state.access = { writer: false }
  await lost.idle()
  assert.equal((await lost.group.list(destination))[0].recent[0].reason, 'access')

  const cut = groupFixture('Question?', '')
  await cut.group.enable('proj_personal', destination)
  cut.start()
  await cut.idle()
  assert.equal((await cut.group.list(destination))[0].recent[0].reason, 'incomplete')
})

test('by default a secret is removed from both sides and the rest is published', async () => {
  const { group, sent, start, idle, storage } = groupFixture(
    'Why does password=hunter2 fail in /srv/app?',
    'The server rejects hunter2. See http://10.0.0.8/x.',
  )
  await group.enable('proj_personal', destination)
  start()
  await idle()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].prompt, 'Why does password=[secret removed] fail in /srv/app?')
  assert.equal(sent[0].reply, 'The server rejects [secret removed]. See http://10.0.0.8/x.')
  assert.equal('removed' in sent[0], false)
  const [shown] = await group.list(destination)
  assert.equal(shown.recent[0].state, 'published')
  assert.deepEqual(shown.recent[0].removed, ['secret'])
  assert.match(shown.note, /published.*passwords, keys and tokens/i)
  const status = await group.inspect('proj_personal', 't', false)
  assert.deepEqual(status.recent[0].removed, ['secret'])
  assert.deepEqual(status.filter, shown.policy)
  assert.ok(!JSON.stringify([shown, status, sent, ...storage]).includes('hunter2'))
})

test('a section keeps its own filter settings and a running turn never uses old ones', async () => {
  const policy = { secret: 'redact', 'local-path': 'share', 'private-address': 'share' }
  const { group, sent, start, idle, state } = groupFixture('Question?', 'See /srv/app.')
  await group.enable('proj_personal', destination)
  const [{ sectionId, policy: initial }] = await group.list(destination)
  assert.deepEqual(initial, policy)
  start()
  await new Promise((resolve) => setImmediate(resolve))
  const next = { ...policy, 'local-path': 'redact' }
  await group.filter('proj_personal', sectionId, destination, next)
  await idle()
  assert.equal(sent.length, 0)
  assert.deepEqual((await group.list(destination))[0].policy, next)
  state.request = 100
  state.time = Date.now() + 5000
  start()
  await idle()
  assert.equal(sent[0].reply, 'See [path removed].')
  await assert.rejects(group.filter('proj_personal', 'other', destination, next))
  await assert.rejects(
    group.filter(
      'proj_personal',
      sectionId,
      { ...destination, readers: ['alice'] },
      policy,
    ),
  )
  // Changing which projects can share keeps the filter.
  await group.scope('proj_personal', sectionId, destination, true)
  assert.deepEqual((await group.list(destination))[0].policy, next)
})
