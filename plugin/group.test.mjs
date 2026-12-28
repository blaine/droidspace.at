import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { afterSending } from '../src/refusal.mjs'
import { OwnerFull, SpaceStopped, WriterFull } from '../src/room.mjs'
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
    delete: async (key) => data.delete(key),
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
  const sharing = groups(
    {
      onDispose() {},
      storage: { kv },
      events: { on: (name, fn) => (handlers[name] = fn) },
      sdk: {
        threads,
        threadSections: {
          list: async () => {
            await hooks.section?.()
            return hooks.sections ?? [{ id: 's', name: 'Shared' }]
          },
        },
      },
    },
    async (fn) => {
      await hooks.connect?.()
      return fn({
        ...account,
        requireRoom: (rows) => hooks.room?.(rows),
        async append(draft, allowed) {
          await hooks.append?.(draft)
          if (!(await allowed([{ did: 'me', read: true, write: true }]))) throw Error()
          sent.push(draft.prompt)
        },
      })
    },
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
    rows: () => data.get('publication:receipts:v1') ?? [],
    recent: () =>
      (data.get('publication:receipts:v1') ?? []).map((r) => [r.state, r.reason]),
    note: async () => (await sharing.list())[0].note,
    paused: async (client) => (await sharing.list(client))[0].paused,
    stop: () => sharing.stop('p', 's'),
    account,
    last: () => events.findLast((e) => e.type === 'client/turn/requested').seq,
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

// The README says so. bb tells the plugin about a queued message only on delivery.
test('a queued message is checked when the agent gets it, not when it was written', async () => {
  for (const [over, sent] of [
    [true, ['Prompt 1', 'Prompt 5']],
    [false, ['Prompt 1']],
  ]) {
    const f = fixture()
    f.request()
    f.active()
    await settle()
    // Sharing pauses while the agent works, and somebody writes a message that has to wait.
    f.account.writer = false
    await settle()
    f.account.writer = true
    f.complete()
    await f.idle()
    f.account.writer = over
    f.request()
    f.active()
    await settle()
    // What the agent got during the pause stays here, also if the pause ends now.
    f.account.writer = true
    f.complete()
    await f.idle()
    assert.deepEqual(f.sent, sent)
  }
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
  assert.deepEqual(times, [
    [11, 13],
    [15, 17],
    [19, 21],
  ])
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

test('an owner without room skips exchanges, says so once and goes on when there is room', async () => {
  const f = fixture()
  const turn = async () => {
    f.request()
    f.active()
    await settle()
    f.complete()
    await f.idle()
    await settle()
  }
  await turn()
  assert.deepEqual(f.recent(), [['published', undefined]])
  let asked = 0
  f.hooks.room = (rows) => {
    asked++
    // Everything that the exchange adds, and more, because the write adds links and times.
    assert.equal(rows.length, 3)
    assert(JSON.stringify(rows).includes('Prompt '))
    assert(JSON.stringify(rows).length > 8000)
    throw new OwnerFull()
  }
  for (let i = 0; i < 3; i++) await turn()
  // Each new exchange asks afresh. None is sent, and none is tried again.
  assert.equal(asked, 3)
  assert.equal(f.sent.length, 1)
  assert.deepEqual(f.recent(), [
    ['skipped', 'owner-full'],
    ['published', undefined],
  ])
  assert.match(await f.note(), /owns the Space.*droidspace withdraw list/)
  f.hooks.room = undefined
  await turn()
  assert.equal(asked, 3)
  assert.equal(f.sent.length, 2)
  assert.deepEqual(f.recent()[0], ['published', undefined])
  assert.match(await f.note(), /^Last exchange published/)
  // The same if the Space stopped, which shows before anything else can be checked.
  f.request()
  f.active()
  await settle()
  f.complete()
  f.hooks.connect = () => {
    throw new SpaceStopped('did:web:owner.example', false)
  }
  await f.idle()
  await settle()
  assert.deepEqual(f.recent()[0], ['skipped', 'stopped'])
  assert.match(await f.note(), /nobody can read this Space now.*Only its owner/)
  await turn()
  assert.match(await f.note(), /nobody can read this Space now/)
  assert.equal(f.recent().length, 3 + 1)
  assert.equal(f.sent.length, 2)
})

test('the panel says how many exchanges were lost, also if none could start', async () => {
  const f = fixture()
  const turn = async () => {
    f.request()
    f.active()
    await settle()
    f.complete()
    await f.idle()
    await settle()
  }
  const counted = () => f.rows().map((r) => [r.state, r.reason, r.more])
  await turn()
  f.hooks.room = () => {
    throw new OwnerFull()
  }
  for (let i = 0; i < 5; i++) await turn()
  const [lost] = f.rows()
  assert.deepEqual(counted(), [
    ['skipped', 'owner-full', 4],
    ['published', undefined, undefined],
  ])
  // Its time and exchange are those of the last one.
  assert.equal(Number(lost.turnKey.split(':')[1]), f.last())
  f.hooks.room = undefined
  await turn()
  assert.match(await f.note(), /^Last exchange published, but the 5 before it were skipped/)
  await turn()
  assert.equal(await f.note(), 'Last exchange published.')

  // The Space had stopped before the prompt.
  f.hooks.connect = () => {
    throw new SpaceStopped('did:web:owner.example', false)
  }
  for (let i = 0; i < 3; i++) await turn()
  assert.deepEqual(counted()[0], ['skipped', 'stopped', 2])
  // A denied start leaves a receipt as well, each one for itself.
  f.hooks.connect = () => {
    throw Error('denied')
  }
  await turn()
  await turn()
  assert.deepEqual(counted().slice(0, 3), [
    ['skipped', 'access', undefined],
    ['skipped', 'access', undefined],
    ['skipped', 'stopped', 2],
  ])
  assert.equal(f.sent.length, 3)
  // Once the Space can be read again, sharing goes on by itself.
  f.hooks.connect = undefined
  await turn()
  assert.equal(f.sent.length, 4)
})

test('an exchange that the write refused before sending is skipped, not unconfirmed', async () => {
  const f = fixture()
  const turn = async () => {
    f.request()
    f.active()
    await settle()
    f.complete()
    await f.idle()
    await settle()
  }
  for (const [error, reason] of [
    [new OwnerFull(), 'owner-full'],
    [new WriterFull(), 'writer-full'],
    [new SpaceStopped('did:web:owner.example', false), 'stopped'],
  ]) {
    f.hooks.append = () => {
      throw error
    }
    await turn()
    assert.deepEqual(f.recent()[0], ['skipped', reason])
    assert.match(await f.note(), /^Exchange skipped/)
  }
  // After it was sent, nobody can tell.
  f.hooks.append = () => {
    throw afterSending(new OwnerFull())
  }
  await turn()
  assert.deepEqual(f.recent()[0], ['unconfirmed', undefined])
  assert.match(await f.note(), /unconfirmed/)
})

const complete = async (f, before = () => {}) => {
  f.request()
  f.active()
  await settle()
  await before()
  f.complete()
  await f.idle()
  await settle()
}

test('a message in a renamed section is skipped with a note, and sharing goes on with the old name', async () => {
  const f = fixture()
  await complete(f)
  f.hooks.sections = [{ id: 's', name: 'Ours' }]
  await complete(f)
  assert.equal(f.sent.length, 1)
  assert.deepEqual(f.recent()[0], ['skipped', 'section-renamed'])
  assert.match(
    await f.note(),
    /^Exchange skipped: the section was renamed\. It won’t be sent later/,
  )
  await complete(f)
  // In one line, or they would push out what was shared.
  assert.equal(f.rows().length, 2)
  assert.equal(f.rows()[0].more, 1)
  // Renamed after the prompt, before the reply was complete.
  f.hooks.sections = undefined
  await complete(f, () => (f.hooks.sections = [{ id: 's', name: 'Ours' }]))
  assert.deepEqual(f.recent()[0], ['skipped', 'section-renamed'])
  assert.equal(f.sent.length, 1)
  f.hooks.sections = undefined
  await complete(f)
  assert.equal(f.sent.length, 2)
  assert.match(await f.note(), /^Last exchange published, but the 3 before it were skipped/)
})

test('a thread that shared says so when its section was deleted, and a private one says nothing', async () => {
  const f = fixture()
  await complete(f)
  // bb deletes a section and takes its threads out of it.
  const remove = () => {
    f.hooks.sections = []
    f.thread.sectionId = null
  }
  const restore = () => {
    f.hooks.sections = undefined
    f.thread.sectionId = 's'
  }
  await complete(f, remove)
  assert.deepEqual(f.recent()[0], ['skipped', 'section-deleted'])
  assert.match(
    await f.note(),
    /^Exchange skipped: the section was deleted\. It won’t be sent later/,
  )
  await complete(f)
  assert.equal(f.rows()[0].more, 1)
  assert.equal(f.sent.length, 1)
  // Moved to a section of its own, it is private because somebody wanted that.
  f.thread.sectionId = 'private'
  await complete(f)
  f.thread.sectionId = null
  f.thread.id = 'never-shared'
  await complete(f)
  assert.equal(f.rows()[0].more, 1)
  // Taken out while the section is still there: somebody's choice, too.
  f.thread.id = 't'
  restore()
  f.thread.sectionId = null
  await complete(f)
  assert.equal(f.rows()[0].more, 1)
  // After sharing was stopped there is nothing to miss.
  remove()
  await f.stop()
  await complete(f)
  assert.equal(f.rows()[0].more, 1)
})

test('the panel gets the reason for a pause, also without asking the Space', async () => {
  const f = fixture()
  const { account } = f
  assert.equal(await f.paused(account), undefined)
  assert.equal(await f.paused(), undefined)
  assert.equal(await f.paused({ ...account, readers: ['me', 'new'] }), 'readers')
  assert.equal(await f.paused({ ...account, writer: false }), 'writer')
  // Another Space's client can't tell.
  assert.equal(await f.paused({ ...account, space: 'other' }), undefined)
  f.hooks.sections = [{ id: 's', name: 'Ours' }]
  assert.equal(await f.paused(), 'section-renamed')
  assert.equal(await f.paused({ ...account, writer: false }), 'section-renamed')
  f.hooks.sections = []
  assert.equal(await f.paused(), 'section-deleted')
  f.hooks.section = () => {
    throw Error('bb is busy')
  }
  assert.equal(await f.paused(), undefined)
})
