import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { groups } from './group.ts'

function fixture() {
  const handlers = {},
    events = [],
    sent = []
  const thread = {
    id: 't',
    projectId: 'p',
    sectionId: 's',
    visibility: 'visible',
    archivedAt: null,
    deletedAt: null,
    status: 'idle',
  }
  const account = { space: 'space', did: 'me', readers: ['me'], writer: true }
  const data = new Map([
    ['share:p', { ...account, projectId: 'p', sectionId: 's', name: 'Shared', started: 1 }],
  ])
  const kv = {
    get: async (key) => data.get(key),
    set: async (key, value) => data.set(key, value),
    list: async (prefix) => [...data.keys()].filter((key) => key.startsWith(prefix)),
  }
  const hooks = {}
  const threads = {
    get: async () => thread,
    events: {
      async list({ types, afterSeq = 0, beforeSeq = Infinity, order, limit }) {
        const rows = events.filter(
          (e) => types.includes(e.type) && e.seq > afterSeq && e.seq < beforeSeq,
        )
        return (order === 'desc' ? rows.reverse() : rows).slice(0, limit)
      },
    },
    async message({ seq }) {
      const { scope, type } = events.find((e) => e.seq === seq)
      const user = type === 'client/turn/requested'
      return {
        message: {
          kind: 'conversation',
          threadId: thread.id,
          messageSeq: seq,
          sourceSeqStart: seq,
          sourceSeqEnd: seq,
          attachments: null,
          turnId: scope.turnId,
          role: user ? 'user' : 'assistant',
          text: user ? 'Prompt ' + seq : 'Answer',
          initiator: 'user',
          senderThreadId: null,
          systemMessageKind: 'unlabeled',
          systemMessageSubject: null,
          mentions: [],
          turnRequest: user
            ? { kind: 'message', status: 'accepted', isGrouped: false }
            : null,
        },
      }
    },
  }
  groups(
    {
      onDispose() {},
      storage: { kv },
      events: { on: (name, fn) => (handlers[name] = fn) },
      sdk: {
        threads,
        threadSections: {
          list: async () => {
            await hooks.section?.()
            return [{ id: 's', name: 'Shared' }]
          },
        },
      },
    },
    async (fn) =>
      fn({
        ...account,
        async append(draft, allowed) {
          await hooks.append?.(draft)
          if (!(await allowed([{ did: 'me', read: true, write: true }]))) throw Error()
          sent.push(draft.prompt)
        },
      }),
    () => {},
  )
  let scope
  function add(type, data = {}) {
    const seq = events.length + 1
    thread.updatedAt = hooks.time ?? 10 + seq
    events.push({ type, data, scope, seq, createdAt: thread.updatedAt })
  }
  return {
    hooks,
    thread,
    sent,
    account,
    request() {
      scope = { kind: 'turn', turnId: 'turn-' + events.length }
      add('client/turn/requested')
      add('turn/input/accepted')
    },
    complete() {
      add('item/completed', { item: { type: 'agentMessage' } })
      add('turn/completed', { status: 'completed' })
    },
    active: () => handlers['thread.active']({ thread: { ...thread, status: 'active' } }),
    idle: (updatedAt = thread.updatedAt) =>
      handlers['thread.idle']({
        thread: { ...thread, updatedAt },
        lastAssistantText: 'Answer',
      }),
  }
}

test('slow section lookup cannot adopt another request whose active was missed', async () => {
  const f = fixture()
  const gate = Promise.withResolvers()
  // Distinct events can share a millisecond. Sequence identity must still hold.
  f.hooks.time = 20
  f.hooks.section = () => gate.promise
  f.request()
  f.active()
  await settle()
  f.complete()
  f.request()
  gate.resolve()
  await settle()
  f.complete()
  await f.idle()
  assert.deepEqual(f.sent, [])
})

test('duplicate active cannot retry a denied start after access returns', async () => {
  const f = fixture()
  f.account.writer = false
  f.request()
  f.active()
  await settle()
  f.account.writer = true
  f.active()
  await settle()
  f.complete()
  await f.idle()
  assert.deepEqual(f.sent, [])
})

test('idle captures its completion before a blocked earlier write drains', async () => {
  const f = fixture()
  const gate = Promise.withResolvers()
  const times = []
  f.hooks.append = ({ promptCreatedAt, replyCreatedAt }) => {
    times.push([promptCreatedAt, replyCreatedAt])
    return gate.promise
  }
  const writes = []
  for (let i = 0; i < 3; i++) {
    f.request()
    f.active()
    await settle()
    f.complete()
    writes.push(f.idle())
    await settle()
  }
  gate.resolve()
  await Promise.all(writes)
  assert.deepEqual(f.sent, ['Prompt 1', 'Prompt 5', 'Prompt 9'])
  // Request and agent item completion, excluding acceptance and turn completion.
  assert.deepEqual(times, [[11, 13], [15, 17], [19, 21]])
})

test('an older idle snapshot does not consume a new active', async () => {
  const f = fixture()
  f.request()
  f.active()
  await settle()
  await f.idle(9)
  f.complete()
  await f.idle()
  assert.deepEqual(f.sent, ['Prompt 1'])
})

test('missing active or idle never causes a later turn to backfill', async () => {
  const f = fixture()
  f.request()
  f.complete()
  await f.idle()
  f.request()
  f.active()
  await settle()
  f.complete()
  f.request()
  f.active()
  await settle()
  f.complete()
  await f.idle()
  assert.deepEqual(f.sent, ['Prompt 9'])
})

test('a request already complete before the start check stays private', async () => {
  const f = fixture()
  f.request()
  f.active()
  f.complete()
  await f.idle()
  assert.deepEqual(f.sent, [])
})

test('identical replies cannot bridge a missing idle and missing active', async () => {
  const f = fixture()
  f.request()
  f.active()
  await settle()
  f.complete()
  f.request()
  f.complete()
  await f.idle()
  assert.deepEqual(f.sent, [])
})

test('an idle without a completion cannot borrow one from later in the queue', async () => {
  const f = fixture()
  f.request()
  f.active()
  await settle()
  f.hooks.time = 12
  const writing = f.idle()
  f.complete()
  await writing
  await f.idle()
  assert.deepEqual(f.sent, [])
})

test('leaving and returning cannot renew consent for the same request', async () => {
  const f = fixture()
  f.account.writer = false
  f.request()
  f.active()
  await settle()
  f.thread.sectionId = null
  f.active()
  f.account.writer = true
  f.thread.sectionId = 's'
  f.active()
  await settle()
  f.complete()
  await f.idle()
  assert.deepEqual(f.sent, [])
  f.request()
  f.active()
  await settle()
  f.complete()
  await f.idle()
  assert.equal(f.sent.length, 1)
})
