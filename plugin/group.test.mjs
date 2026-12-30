import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { AgreementNeeded } from '../src/agreement.mjs'
import { HiddenReturns } from '../src/coming-back.mjs'
import { afterSending, NotApproved } from '../src/refusal.mjs'
import { OwnerFull, SpaceStopped, WriterFull } from '../src/room.mjs'
import { accountId, endings } from './ends.ts'
import { groups } from './group.ts'
import { skipNote, skipReasons } from './skip-reason.ts'

// With the storage of another one, it is bb after a restart.
function fixture(before) {
  const handlers = {},
    events = before?.events ?? [],
    sent = [],
    replies = [],
    agreed = []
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
  const data =
    before?.data ??
    new Map([
      [
        'share:p',
        { ...account, projectId: 'p', sectionId: 's', name: 'Shared', started: 1 },
      ],
    ])
  const kv = {
    get: async (key) => data.get(key),
    set: async (key, value) => data.set(key, value),
    delete: async (key) => data.delete(key),
    list: async (prefix) => [...data.keys()].filter((key) => key.startsWith(prefix)),
  }
  const hooks = {}
  const ends = endings()
  const threads = {
    get: async () => thread,
    events: {
      async list({ types, afterSeq = 0, beforeSeq = Infinity, order, limit }) {
        const rows = events.filter(
          (e) => types.includes(e.type) && e.seq > afterSeq && e.seq < beforeSeq,
        )
        const found = (order === 'desc' ? rows.reverse() : rows).slice(0, limit)
        await hooks.events?.()
        return found
      },
    },
    async message({ seq }) {
      await hooks.message?.()
      const { scope, type, data } = events.find((e) => e.seq === seq)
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
          text: user ? 'Prompt ' + seq : data.item.text,
          initiator: 'user',
          senderThreadId: null,
          systemMessageKind: 'unlabeled',
          systemMessageSubject: null,
          mentions: [],
          ...(user && data),
          turnRequest: user
            ? { kind: 'message', status: 'accepted', isGrouped: !!data?.isGrouped }
            : null,
        },
      }
    },
  }
  // As every write does: what was hidden comes back with it, and only by the right ID.
  function comeBack({ returns } = {}) {
    if (!hooks.returning) return
    if (hooks.returning.id !== returns || !returns) throw new HiddenReturns(hooks.returning)
    hooks.returning = undefined
  }
  const sharing = groups(
    {
      onDispose() {},
      storage: { kv },
      events: { on: (name, fn) => (handlers[name] = fn) },
      sdk: {
        threads,
        projects: { get: async () => ({ name: 'Garden' }) },
        threadSections: {
          create: async ({ name }) => {
            const section = { id: 's', name }
            hooks.sections = [section]
            return section
          },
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
        async needsAgreement() {
          await hooks.standing?.()
          return hooks.needed === true
        },
        async returning() {
          await hooks.asked?.()
          return hooks.returning
        },
        async agree(options) {
          await hooks.agree?.()
          comeBack(options)
          agreed.push(hooks.needed)
          hooks.needed = false
        },
        // As the write does: without an agreement, it sends nothing. Whoever wants to agree
        // here has to say so.
        async append(draft, allowed, ...more) {
          // Whoever has nothing hidden notices nothing of all this.
          if (
            !hooks.returning &&
            ![...data.keys()].some((key) => key.startsWith('returns:'))
          )
            assert.deepEqual(more, [])
          await hooks.append?.(draft)
          if (hooks.needed) throw new AgreementNeeded(account.space)
          const roster = hooks.roster ?? [{ did: 'me', read: true, write: true }]
          if (!(await allowed(roster))) throw new NotApproved()
          comeBack(...more)
          await hooks.write?.(draft)
          sent.push(draft.prompt)
          replies.push(draft.reply)
        },
      })
    },
    () => {},
    undefined,
    ends,
  )
  let scope
  function add(type, data = {}) {
    const seq = (events.at(-1)?.seq ?? 0) + 1
    thread.updatedAt = hooks.time ?? 10 + seq
    events.push({ type, data, scope, seq, createdAt: thread.updatedAt })
  }
  return {
    hooks,
    ends,
    thread,
    sent,
    replies,
    agreed,
    data,
    events,
    sharing,
    rows: () => data.get('publication:receipts:v1') ?? [],
    recent: () =>
      (data.get('publication:receipts:v1') ?? []).map((r) => [r.state, r.reason]),
    note: async () => (await sharing.list())[0].note,
    paused: async (client) => (await sharing.list(client))[0].paused,
    stop: () => sharing.stop('p', 's'),
    account,
    last: () => events.findLast((e) => e.type === 'client/turn/requested').seq,
    request(data) {
      scope = { kind: 'turn', turnId: 'turn-' + events.length }
      thread.status = 'active'
      add('client/turn/requested', data)
      add('turn/input/accepted')
    },
    // A message that joins the turn that runs.
    join(data) {
      add('client/turn/requested', data)
      add('turn/input/accepted')
    },
    complete(text = 'Answer') {
      add('item/completed', { item: { type: 'agentMessage', text } })
      add('turn/completed', { status: 'completed' })
      thread.status = 'idle'
    },
    fail() {
      add('turn/completed', { status: 'failed' })
      thread.status = 'error'
      handlers['thread.failed']({ thread: { ...thread } })
    },
    // As bb does it: the old turn goes, and no number is used again.
    edit() {
      const old = events.findLastIndex((e) => e.type === 'client/turn/requested')
      const [cutoffSequence, oldMaxSequence] = [events[old].seq, events.at(-1).seq]
      const metadata = { cutoffSequence, oldMaxSequence }
      add('system/operation', { operation: 'edit_message', metadata })
      events.splice(old, events.length - 1 - old)
      this.request()
    },
    active: () => handlers['thread.active']({ thread: { ...thread, status: 'active' } }),
    idle: (updatedAt = thread.updatedAt) =>
      handlers['thread.idle']({
        thread: { ...thread, updatedAt },
        lastAssistantText: events.findLast((e) => e.type === 'item/completed')?.data.item
          .text,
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

test('the messages of a thread go out in order, although the first takes longer to read', async () => {
  const f = fixture()
  const gate = Promise.withResolvers()
  f.hooks.message = () => {
    delete f.hooks.message
    return gate.promise
  }
  const writes = []
  for (const text of ['One', 'Two']) {
    f.request()
    f.active()
    await settle()
    f.complete(text)
    writes.push(f.idle())
    await settle()
  }
  assert.deepEqual(f.sent, [])
  gate.resolve()
  await Promise.all(writes)
  assert.deepEqual(f.sent, ['Prompt 1', 'Prompt 5'])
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
    /^Exchange skipped: the section was renamed\. New exchanges .* The skipped exchange isn’t sent later\.$/,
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
    /^Exchange skipped: the section was deleted\. To share again, .* The skipped exchange isn’t sent later\.$/,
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

test('an automatic share never agrees for anybody, and nothing that was skipped is sent later', async () => {
  const f = fixture()
  const skipped = ['skipped', 'agreement']
  // Whether it is needed all the time, or only at one end of the exchange.
  f.hooks.needed = true
  await complete(f)
  await complete(f)
  assert.deepEqual(f.recent(), [skipped])
  assert.equal(f.rows()[0].more, 1)
  assert.match(
    await f.note(),
    /^Exchange skipped: you hadn’t agreed to what stays readable if you are removed or made a reader\. The skipped exchange isn’t sent later\.$/,
  )
  // Somebody agrees elsewhere while the agent answers. The prompt was written before that.
  await complete(f, () => (f.hooks.needed = false))
  assert.deepEqual(f.sent, [])
  assert.deepEqual(f.recent(), [skipped])
  await complete(f)
  const first = 'Prompt ' + f.last()
  assert.deepEqual(f.sent, [first])
  assert.match(await f.note(), /^Last exchange published, but the 3 before it were skipped/)
  // Taken back while the agent answers: the write refuses, and nobody has to check anything.
  await complete(f, () => (f.hooks.needed = true))
  assert.deepEqual(f.recent()[0], skipped)
  assert.match(await f.note(), /^Exchange skipped: you hadn’t agreed/)
  assert.deepEqual(f.sent, [first])
  f.hooks.needed = false
  await complete(f)
  assert.deepEqual(f.sent, [first, 'Prompt ' + f.last()])
  // If nobody can tell, it stays here too.
  f.hooks.standing = () => {
    throw Error('Connection lost')
  }
  await complete(f, () => (f.hooks.standing = undefined))
  assert.deepEqual(f.recent()[0], ['skipped', 'access'])
  assert.equal(f.sent.length, 2)
  assert.deepEqual(f.agreed, [])
})

test('without an agreement, the panel says that sharing is paused for it', async () => {
  const f = fixture()
  const { account } = f
  const now = { ...account, needsAgreement: true }
  assert.equal(await f.paused(now), 'agreement')
  assert.equal((await f.sharing.list(now))[0].enabled, false)
  assert.equal((await f.sharing.list(account))[0].enabled, true)
  // An agreement alone wouldn't help here.
  assert.equal(await f.paused({ ...now, readers: ['me', 'new'] }), 'readers')
  assert.equal(await f.paused({ ...now, writer: false }), 'writer')
  assert.equal(await f.paused({ ...now, did: 'other' }), undefined)
  f.hooks.sections = []
  assert.equal(await f.paused(now), 'section-deleted')
})

test('whoever agrees goes on in all projects of the Space, from the next message on', async () => {
  const f = fixture()
  const { account, data } = f
  const other = { ...data.get('share:p'), projectId: 'q', sectionId: 'r' }
  data.set('share:q', other)
  data.set('share:z', { ...other, projectId: 'z', space: 'elsewhere' })
  f.hooks.needed = true
  // Not even a prompt that nobody has checked yet when somebody agrees.
  f.request()
  f.hooks.agree = () => {
    assert(data.get('share:p').started > 1)
    f.active()
  }
  await f.sharing.agree(account)
  await settle()
  f.complete()
  await f.idle()
  await settle()
  assert.deepEqual(f.agreed, [true])
  assert.deepEqual(f.sent, [])
  assert(data.get('share:q').started > 1)
  assert.equal(data.get('share:z').started, 1)
  assert.equal(data.get('share:p').since, undefined)
  f.hooks.time = Date.now() + 1000
  await complete(f)
  assert.equal(f.sent.length, 1)
  // A second click, or somebody who agreed elsewhere meanwhile: nothing under way is lost.
  const { started } = data.get('share:p')
  await f.sharing.agree(account)
  assert.deepEqual(f.agreed, [true])
  assert.equal(data.get('share:p').started, started)
})

test('an agreement that can’t be saved leaves sharing paused', async () => {
  const f = fixture()
  f.hooks.needed = true
  f.hooks.agree = () => {
    throw Error('Connection lost')
  }
  await assert.rejects(f.sharing.agree(f.account), /Connection lost/)
  await complete(f)
  assert.deepEqual(f.sent, [])
  f.hooks.agree = undefined
  await assert.rejects(f.sharing.agree({ ...f.account, did: 'other' }))
  await assert.rejects(f.sharing.agree({ ...f.account, space: 'other' }))
  // An agreement from after the access is gone would have no effect.
  f.account.writer = false
  await assert.rejects(f.sharing.agree(f.account))
  assert.deepEqual(f.agreed, [])
})

test('turning on sharing writes the agreement first, or stays off', async () => {
  const f = fixture()
  const { account, data } = f
  const on = () => data.has('share:p')
  const enable = (agrees) => f.sharing.enable('p', account, undefined, agrees)
  await f.stop()
  f.hooks.needed = true
  // The dialog didn't show the text, because nobody knew then that it is needed.
  await assert.rejects(enable())
  assert.deepEqual([on(), f.agreed], [false, []])
  f.hooks.agree = () => {
    throw Error('Connection lost')
  }
  await assert.rejects(enable(true), /Connection lost/)
  assert.deepEqual([on(), f.agreed, f.hooks.sections], [false, [], undefined])
  f.hooks.agree = () => assert.equal(on(), false)
  assert.equal(await enable(true), 's')
  assert.deepEqual([on(), f.agreed], [true, [true]])
  // Whoever doesn't need it writes nothing, whatever the dialog showed.
  await f.sharing.stop('p', 's')
  assert.equal(await enable(true), 's')
  assert.deepEqual([on(), f.agreed], [true, [true]])
})

const hidden = (id) => ({ state: 'hidden', id })
test('nothing goes out by itself if it would make hidden records readable again', async () => {
  const f = fixture()
  const skipped = ['skipped', 'returning']
  await complete(f)
  assert.equal(f.sent.length, 1)
  // Removed, and back with the same access. The section fits again.
  f.hooks.returning = hidden('first')
  await complete(f)
  assert.equal(f.sent.length, 1)
  assert.deepEqual(f.recent()[0], skipped)
  assert.match(
    await f.note(),
    /^Exchange skipped: what you shared here before is hidden, and sharing this would have made all of it readable again\. Confirm that first in Settings → Project sharing\. The skipped exchange isn’t sent later\.$/,
  )
  const again = fixture(f)
  again.hooks.returning = hidden('first')
  await complete(again)
  assert.deepEqual(again.sent, [])
  assert.deepEqual(again.recent()[0], skipped)
  await again.sharing.confirm(again.account, 'first')
  again.hooks.time = Date.now() + 1000
  await complete(again)
  assert.deepEqual(again.sent, ['Prompt ' + again.last()])
  assert.equal(again.hooks.returning, undefined)
})

test('a confirmation is still there after a restart, and counts for one return', async () => {
  const f = fixture()
  f.hooks.returning = hidden('first')
  await f.sharing.confirm(f.account, 'first')
  const again = fixture(f)
  again.hooks.returning = hidden('first')
  again.hooks.time = Date.now() + 1000
  await complete(again)
  assert.equal(again.sent.length, 1)
  again.hooks.returning = hidden('second')
  await complete(again)
  assert.equal(again.sent.length, 1)
  assert.deepEqual(again.recent()[0], ['skipped', 'returning'])
  // What another page still showed doesn't count for what is there now.
  await assert.rejects(again.sharing.confirm(again.account, 'first'))
  await complete(again)
  assert.equal(again.sent.length, 1)
})

test('what comes back only while the agent answers stays here, and so does what nobody can tell', async () => {
  const f = fixture()
  await complete(f, () => (f.hooks.returning = hidden('first')))
  assert.deepEqual(f.sent, [])
  // The write refused, so nobody has to check anything.
  assert.deepEqual(f.recent()[0], ['skipped', 'returning'])
  // The write can't tell. It refused too, so this isn't unconfirmed.
  f.hooks.returning = undefined
  await complete(f, () => (f.hooks.returning = { state: 'unknown' }))
  assert.deepEqual(f.recent()[0], ['skipped', 'access'])
  assert.match(await f.note(), /^Exchange skipped: Space access/)
  await complete(f, () => (f.hooks.returning = undefined))
  assert.deepEqual(f.sent, [])
  assert.deepEqual(f.recent()[0], ['skipped', 'access'])
  f.hooks.returning = { state: 'unknown' }
  await assert.rejects(f.sharing.confirm(f.account, undefined))
})

test('whoever confirms goes on in all projects of the Space, from the next message on', async () => {
  const f = fixture()
  const { account, data } = f
  const other = { ...data.get('share:p'), projectId: 'q', sectionId: 'r' }
  data.set('share:q', other)
  data.set('share:z', { ...other, projectId: 'z', space: 'elsewhere' })
  f.hooks.returning = hidden('first')
  // A prompt from before that stays here.
  f.request()
  await f.sharing.confirm(account, 'first')
  f.active()
  await settle()
  f.complete()
  await f.idle()
  assert.deepEqual(f.sent, [])
  assert(data.get('share:q').started > 1)
  assert.equal(data.get('share:z').started, 1)
  f.hooks.time = Date.now() + 1000
  await complete(f)
  assert.equal(f.sent.length, 1)
  await assert.rejects(f.sharing.confirm({ ...account, did: 'other' }, 'first'))
  await assert.rejects(f.sharing.confirm({ ...account, space: 'other' }, 'first'))
})

test('a prompt from the pause stays here, also if somebody confirms before the answer', async () => {
  const f = fixture()
  f.hooks.returning = hidden('first')
  await complete(f, () => f.sharing.confirm(f.account, 'first'))
  assert.deepEqual(f.sent, [])
  // The check at the prompt says why. Later, bb could only say that something changed.
  assert.deepEqual(f.recent(), [['skipped', 'returning']])
})

test('a confirmation ends with the access, and when nothing shares here any more', async () => {
  for (const end of [
    // The ID can stay the same if nothing was written in between.
    (f) => f.sharing.list({ ...f.account, writer: false }),
    (f) => f.sharing.forget(f.account),
    async (f) => {
      await f.stop()
      await f.sharing.enable('p', f.account)
    },
  ]) {
    const f = fixture()
    f.hooks.returning = hidden('first')
    await f.sharing.confirm(f.account, 'first')
    const now = { ...f.account, returning: 'first' }
    assert.equal(await f.paused(now), undefined)
    await end(f)
    assert.equal(await f.paused(now), 'returning')
  }
  const f = fixture()
  f.hooks.returning = hidden('first')
  f.account.writer = false
  await assert.rejects(f.sharing.confirm(f.account, 'first'))
})

test('the panel says that sharing is paused until somebody confirms, once', async () => {
  const f = fixture()
  const { account } = f
  const now = { ...account, returning: 'first' }
  assert.equal(await f.paused(now), 'returning')
  assert.equal((await f.sharing.list(now))[0].enabled, false)
  assert.equal(await f.sharing.waits(account, 'first'), true)
  // Never two at once. The agreement is the confirmation then.
  assert.equal(await f.paused({ ...now, needsAgreement: true }), 'agreement')
  assert.equal(await f.paused({ ...now, readers: ['me', 'new'] }), 'readers')
  f.hooks.returning = hidden('first')
  await f.sharing.confirm(account, 'first')
  assert.equal(await f.paused(now), undefined)
  assert.equal((await f.sharing.list(now))[0].enabled, true)
  assert.equal(await f.sharing.waits(account, 'first'), false)
  assert.equal(await f.paused({ ...now, returning: 'second' }), 'returning')
})

test('an agreement takes along what comes back, only as it was shown', async () => {
  const f = fixture()
  f.hooks.needed = true
  f.hooks.returning = hidden('first')
  await assert.rejects(f.sharing.confirm(f.account, 'first'), AgreementNeeded)
  await assert.rejects(f.sharing.agree(f.account), HiddenReturns)
  await assert.rejects(f.sharing.agree(f.account, 'earlier'), HiddenReturns)
  assert.deepEqual(f.agreed, [])
  await f.sharing.agree(f.account, 'first')
  assert.deepEqual([f.agreed, f.hooks.returning], [[true], undefined])
  // Turning on sharing with an agreement is the same.
  await f.stop()
  f.hooks.needed = true
  f.hooks.returning = hidden('second')
  await assert.rejects(f.sharing.enable('p', f.account, undefined, true), HiddenReturns)
  assert.equal(f.data.has('share:p'), false)
  assert.equal(await f.sharing.enable('p', f.account, undefined, true, 'second'), 's')
})

// bb starts a waiting message about a tenth of a second after the answer before it.
async function begin(f, data) {
  f.request(data)
  f.active()
  await settle()
}
const again = async (f, data) => {
  await begin(f, data)
  f.complete()
  await f.idle()
  await settle()
}
// The states of the messages in their order, without those who are still running.
const states = (f) =>
  f
    .rows()
    .toSorted((a, b) => a.turnKey.localeCompare(b.turnKey))
    .map((r) => (r.reason ? r.state + ': ' + r.reason : r.state))

test('messages in a row all arrive, each with its own answer', async () => {
  const f = fixture()
  const writes = []
  await begin(f)
  for (const text of ['One', 'Two', 'Three']) {
    f.complete(text)
    // The next one has begun before the plugin reads the answer.
    writes.push(f.idle())
    if (text !== 'Three') await begin(f)
  }
  await Promise.all(writes)
  assert.deepEqual(f.sent, ['Prompt 1', 'Prompt 5', 'Prompt 9'])
  assert.deepEqual(f.replies, ['One', 'Two', 'Three'])
  assert.deepEqual(states(f), ['published', 'published', 'published'])
  assert.equal(await f.note(), 'Last exchange published.')
})

test('a message arrives although the next begins while the write asks whether it may', async () => {
  for (const during of ['append', 'section']) {
    const f = fixture()
    let asked = false
    const next = () => {
      f.hooks[during] = undefined
      f.request()
      f.active()
    }
    f.hooks.append = () => {
      asked = true
      if (during === 'append') next()
      else f.hooks.section = next
    }
    await begin(f)
    f.complete('One')
    await f.idle()
    assert(asked)
    f.hooks.append = undefined
    f.complete('Two')
    await f.idle()
    assert.deepEqual(f.sent, ['Prompt 1', 'Prompt 5'])
    assert.deepEqual(f.replies, ['One', 'Two'])
  }
})

test('a message arrives although the next is recorded before the plugin hears of its answer', async () => {
  const f = fixture()
  await begin(f)
  f.complete('One')
  const { updatedAt } = f.thread
  f.request()
  const writing = f.idle(updatedAt)
  f.active()
  await writing
  f.complete('Two')
  await f.idle()
  assert.deepEqual(f.sent, ['Prompt 1', 'Prompt 5'])
  assert.deepEqual(f.replies, ['One', 'Two'])
})

test('a message that somebody writes right after an answer changes nothing for that answer', async () => {
  const f = fixture()
  const gate = Promise.withResolvers()
  f.hooks.append = () => gate.promise
  await begin(f)
  f.complete('One')
  const writing = f.idle()
  await settle()
  await settle()
  await begin(f)
  gate.resolve()
  await writing
  f.complete('Two')
  await f.idle()
  assert.deepEqual(f.replies, ['One', 'Two'])
})

test('a text that was edited before the write never goes out', async () => {
  for (const finished of [false, true]) {
    const f = fixture()
    f.hooks.append = () => {
      f.hooks.append = undefined
      f.edit()
      if (finished) f.complete('New')
    }
    await begin(f)
    f.complete('Old')
    await f.idle()
    assert.deepEqual(f.sent, [])
    assert.deepEqual(states(f), ['skipped: edited'])
    // The person knows, and the new text has its own exchange.
    assert.equal(await f.note(), '')
    assert.deepEqual((await f.sharing.unshared('t', true)).rows, [])
  }
  // Also while the plugin reads the text, or before it does.
  for (const during of ['message', 'connect']) {
    const f = fixture()
    await begin(f)
    f.complete('Old')
    f.hooks[during] = () => {
      f.hooks[during] = undefined
      f.edit()
      if (during === 'message') throw Error('No such message')
    }
    await f.idle()
    assert.deepEqual(f.sent, [])
    assert.deepEqual(states(f), ['skipped: edited'], during)
  }
  const waiting = fixture()
  const gate = Promise.withResolvers()
  waiting.hooks.append = () => gate.promise
  await begin(waiting)
  waiting.complete()
  const first = waiting.idle()
  await begin(waiting)
  waiting.complete()
  const second = waiting.idle()
  waiting.edit()
  gate.resolve()
  await Promise.all([first, second])
  assert.deepEqual(waiting.sent, ['Prompt 1'])
  assert.deepEqual(states(waiting), ['published', 'skipped: edited'])
  // The new text has its own turn.
  const f = fixture()
  f.hooks.append = () => {
    f.hooks.append = undefined
    f.edit()
    f.active()
  }
  await begin(f)
  f.complete('Old')
  await f.idle()
  f.complete('New')
  await f.idle()
  assert.deepEqual(f.sent, ['Prompt 6'])
  assert.deepEqual(f.replies, ['New'])
})

test('while the next message runs, everything that stops the one before it still does', async () => {
  const stops = {
    stop: [(f) => f.stop(), 'sharing-stopped'],
    move: [(f) => (f.thread.sectionId = 'elsewhere'), 'thread-changed'],
    archive: [(f) => (f.thread.archivedAt = 1), 'thread-changed'],
    delete: [(f) => (f.thread.deletedAt = 1), 'thread-changed'],
    hide: [(f) => (f.thread.visibility = 'hidden'), 'thread-changed'],
    rename: [(f) => (f.hooks.sections = [{ id: 's', name: 'Other' }]), 'section-renamed'],
    filter: [
      (f) => f.sharing.filter('p', 's', f.account, { 'local-path': 'skip' }),
      'access',
    ],
    readers: [
      (f) =>
        (f.hooks.roster = ['me', 'new'].map((did) => ({ did, read: true, write: true }))),
      'readers',
    ],
  }
  for (const [name, [stop, reason]] of Object.entries(stops)) {
    const f = fixture()
    f.hooks.append = async () => {
      f.hooks.append = undefined
      f.request()
      f.active()
      await stop(f)
    }
    await begin(f)
    f.complete()
    await f.idle()
    assert.deepEqual(f.sent, [], name)
    // Nothing went out, so nobody has to check anything.
    assert.deepEqual(states(f)[0], 'skipped: ' + reason, name)
    if (name !== 'stop') assert.match(await f.note(), /^Exchange skipped: /, name)
  }
})

test('what stops an exchange after its receipt began and before the write leaves it skipped', async () => {
  for (const [name, stop, reason] of [
    ['stop', (f) => void f.stop(), 'sharing-stopped'],
    ['rename', (f) => (f.hooks.sections = [{ id: 's', name: 'Other' }]), 'section-renamed'],
  ]) {
    const f = fixture()
    const { set } = f.data
    f.data.set = function (key, rows) {
      set.call(this, key, rows)
      if (key.startsWith('publication:') && rows[0].state === 'unconfirmed') stop(f)
    }
    await again(f)
    assert.deepEqual(f.sent, [], name)
    assert.deepEqual(states(f), ['skipped: ' + reason], name)
  }
})

test('stopping during the last question before the write still stops it', async () => {
  const f = fixture()
  f.hooks.append = () => {
    f.hooks.events = () => void f.stop()
  }
  await again(f)
  assert.deepEqual(f.sent, [])
  assert.deepEqual(states(f), ['skipped: sharing-stopped'])
})

test('an answer that belongs to a later message is never taken for this one', async () => {
  const f = fixture()
  await begin(f)
  f.complete()
  f.request()
  f.complete()
  await f.idle()
  assert.deepEqual(states(f), ['skipped: incomplete'])
})

test('what may have arrived stays unconfirmed', async () => {
  for (const error of [
    afterSending(Error('No answer')),
    afterSending(new NotApproved()),
    Error('Nobody knows'),
  ]) {
    const f = fixture()
    f.hooks.write = () => {
      throw error
    }
    await again(f)
    assert.deepEqual(states(f), ['unconfirmed'])
    assert.match(await f.note(), /^Last exchange unconfirmed/)
  }
})

test('nobody reads that all is well if the next message was refused during a write', async () => {
  const f = fixture()
  const gate = Promise.withResolvers()
  f.hooks.append = () => gate.promise
  await begin(f)
  f.complete()
  const writing = f.idle()
  await settle()
  await settle()
  // Access is gone when the agent gets the second one.
  f.account.writer = false
  await begin(f)
  f.account.writer = true
  f.complete()
  const second = f.idle()
  gate.resolve()
  await Promise.all([writing, second])
  await settle()
  assert.deepEqual(f.sent, ['Prompt 1'])
  assert.deepEqual(states(f), ['published', 'skipped: access'])
  assert.match(await f.note(), /^Exchange skipped: Space access/)
  // The panel takes the first of these if it was started again since.
  const [{ recent }] = await f.sharing.list(f.account)
  assert.deepEqual(
    recent.map((r) => r.state),
    ['skipped', 'published'],
  )
  await again(f)
  assert.deepEqual(f.sent, ['Prompt 1', 'Prompt 9'])
  assert.match(
    await f.note(),
    /^Last exchange published, but the one before it was skipped/,
  )
})

test('a success names every message that was skipped just before it, whatever the reason', async () => {
  const f = fixture()
  await f.sharing.filter('p', 's', f.account, { secret: 'skip' })
  f.hooks.time = Date.now() + 1000
  await again(f, { text: 'password=hunter2' })
  await again(f, { mentions: [{}] })
  assert.deepEqual(states(f), ['skipped: secret', 'skipped: mention'])
  await again(f)
  assert.match(
    await f.note(),
    /published, but the 2 before it were skipped and won’t be sent/,
  )
  await again(f)
  assert.equal(await f.note(), 'Last exchange published.')
})

test('a message from before or during a pause stays here, also if the next has begun after it', async () => {
  const f = fixture()
  const { account } = f
  const confirm = async (...readers) => {
    account.readers = readers
    const [{ projectId, sectionId, asks }] = await f.sharing.list(account)
    const asked = [{ projectId, sectionId, started: asks.started }]
    assert.equal((await f.sharing.readers(account, readers, asked)).state, 'confirmed')
    f.hooks.roster = readers.map((did) => ({ did, read: true, write: true }))
    f.hooks.time = Date.now() + 1000
  }
  // Somebody came and went again while the agent worked, so the same people read it as before.
  await begin(f)
  await confirm('me', 'new')
  await confirm('me')
  f.complete()
  const before = f.idle()
  await begin(f)
  await before
  f.complete()
  await f.idle()
  assert.deepEqual(f.sent, ['Prompt 5'])
  assert.deepEqual(states(f), ['skipped: access', 'published'])
  // The agent got this one during the pause.
  account.readers = ['me', 'new']
  await begin(f)
  await confirm('me', 'new')
  f.complete()
  const during = f.idle()
  await begin(f)
  await during
  f.complete()
  await f.idle()
  assert.deepEqual(f.sent, ['Prompt 5', 'Prompt 13'])
  assert.deepEqual(states(f).slice(2), ['skipped: readers', 'published'])
})

// bb has two kinds of it: "Please continue.", or the same text if the agent never took it.
test('neither a failed turn nor the one that runs it again goes out, and it says so', async () => {
  for (const text of ['Please continue.', 'Prompt 1']) {
    const f = fixture()
    await begin(f, { requestId: 'first' })
    f.fail()
    const retry = { text, initiator: 'system', retryOfRequestId: 'first' }
    await again(f, retry)
    assert.deepEqual(f.sent, [])
    assert.deepEqual(states(f), ['skipped: retried'])
    await again(f)
    assert.match(await f.note(), /published, but the one before it was skipped/)
  }
})

const automatic = {
  agent: { initiator: 'agent', senderThreadId: 'other' },
  bb: { initiator: 'system' },
  notice: { systemMessageKind: 'ownership-assigned' },
  // bb says that a person wrote it. `sent` below has the whole event.
  automation: { initiator: 'user', originPluginId: 'automations' },
}

test('messages that no person wrote have one receipt, and are no loss', async () => {
  for (const [name, data] of Object.entries(automatic)) {
    const f = fixture()
    await again(f, { mentions: [{}] })
    for (let i = 0; i < 120; i++) await again(f, data)
    // They push nothing out.
    assert.deepEqual(states(f), ['skipped: mention', 'skipped: automatic'], name)
    assert.equal(f.rows()[0].more, 119)
    await again(f)
    assert.match(await f.note(), /published, but the one before it was skipped/, name)
    // Still one of them, on whichever side of the shared one.
    await again(f, data)
    assert.deepEqual(states(f), ['skipped: mention', 'published', 'skipped: automatic'])
    assert.equal(f.rows()[0].more, 120)
    await again(f)
    assert.equal(await f.note(), 'Last exchange published.', name)
  }
})

test('a pause doesn’t turn a message that no person wrote into a loss', async () => {
  const f = fixture()
  f.account.writer = false
  for (const data of Object.values(automatic)) await again(f, data)
  await again(f)
  assert.deepEqual(states(f), ['skipped: automatic', 'skipped: access'])
})

test('a person’s message counts however often it is run again', async () => {
  const f = fixture()
  await begin(f, { requestId: 'first' })
  f.fail()
  await begin(f, { requestId: 'second', initiator: 'system', retryOfRequestId: 'first' })
  f.fail()
  await again(f, { initiator: 'system', retryOfRequestId: 'second' })
  assert.deepEqual(states(f), ['skipped: retried'])
})

test('running an agent’s message again makes it no person’s message', async () => {
  const f = fixture()
  await begin(f, { requestId: 'first', ...automatic.agent })
  f.fail()
  await begin(f, { requestId: 'second', initiator: 'system', retryOfRequestId: 'first' })
  f.fail()
  await again(f, { initiator: 'system', retryOfRequestId: 'second' })
  assert.deepEqual(states(f), ['skipped: automatic'])
  // If the first one is out of reach, nobody knows, and then it counts.
  await again(f, { initiator: 'system', retryOfRequestId: 'gone' })
  assert.deepEqual(states(f), ['skipped: automatic', 'skipped: retried'])
})

test('a message that a person adds while the agent answers another agent is a loss', async () => {
  for (const [data, state] of [
    [{ initiator: 'user' }, 'skipped: incomplete'],
    [automatic.agent, 'skipped: automatic'],
  ]) {
    const f = fixture()
    await begin(f, automatic.agent)
    // bb adds it to the running turn and tells the plugin nothing.
    f.request(data)
    f.complete()
    await f.idle()
    assert.deepEqual(states(f), [state])
  }
})

// The request as bb 0.51.0 writes it. Only `originPluginId` says that an automation sent it.
const sent = (originPluginId) => ({
  direction: 'outbound',
  source: 'tell',
  initiator: 'user',
  senderThreadId: null,
  ...(originPluginId && { originPluginId }),
  systemMessageKind: 'unlabeled',
  systemMessageSubject: null,
  input: [{ type: 'text', text: '[bb automation due:auto_1]\n\nPrompt 1', mentions: [] }],
  target: { kind: 'new-turn' },
  request: { method: 'turn/start', params: {} },
})
test('what an automation sends stays here, also as the first message of a thread', async () => {
  for (const data of [sent('automations'), { ...sent('automations'), source: 'spawn' }]) {
    const f = fixture()
    await again(f, data)
    assert.deepEqual(f.sent, [])
    assert.deepEqual(states(f), ['skipped: automatic'])
    // The person's next message is shared as always.
    await again(f, sent())
    assert.equal(f.sent.length, 1)
  }
})
// bb gives a group the sender of its first message, so a person's own may be in it.
test('a group that begins with a message from an automation stays here, and is a loss', async () => {
  const f = fixture()
  await again(f, { ...sent('automations'), inputGroups: [[], []], isGrouped: true })
  assert.deepEqual(f.sent, [])
  assert.deepEqual(states(f), ['skipped: grouped'])
})
test('nothing that begins with a message from an automation is shared, whatever bb says of groups', async () => {
  for (const [inputGroups, reason] of [
    [[], 'automatic'],
    [[[]], 'automatic'],
    [[[], []], 'grouped'],
  ])
    for (const isGrouped of [false, true]) {
      const f = fixture()
      await again(f, { ...sent('automations'), inputGroups, isGrouped })
      assert.deepEqual(f.sent, [])
      assert.deepEqual(states(f), ['skipped: ' + reason])
    }
})
test('nor if a person adds a message to the same turn', async () => {
  const f = fixture()
  await begin(f, sent('automations'))
  f.join(sent())
  f.complete()
  await f.idle()
  assert.deepEqual(f.sent, [])
  assert.deepEqual(states(f), ['skipped: incomplete'])
})
// Another plugin can pass on what a person wrote. The text itself decides nothing: anybody can
// write the words with which an automation begins.
test('without a sender, or with one that the plugin doesn’t know, a message is shared', async () => {
  for (const plugin of [undefined, 'pending-questions', 'something-new']) {
    const f = fixture()
    await again(f, sent(plugin))
    assert.deepEqual(f.sent, ['Prompt 1'], plugin)
  }
})

test('a thread tells which of its last messages weren’t shared, and why', async () => {
  const f = fixture()
  const tell = async (texts) => {
    const { automatic, rows } = await f.sharing.unshared('t', texts)
    return [
      automatic,
      rows.map(({ reason, count, text, at }) => [reason, count, text, at ?? 'gone']),
    ]
  }
  await again(f)
  assert.deepEqual(await tell(), [false, []])
  await again(f, automatic.agent)
  // Nobody misses it, but whoever looks reads the rule.
  assert.deepEqual(await tell(true), [true, []])
  await again(f, { text: '  Please check\nthe ' + 'pump '.repeat(20), mentions: [{}] })
  await again(f, { text: 'And the valve', mentions: [{}] })
  // Without the text until somebody asks for it.
  assert.deepEqual(await tell(), [true, [['mention', 2, undefined, 'gone']]])
  const both = ['mention', 2, 'And the valve', 10 + f.last()]
  assert.deepEqual(await tell(true), [true, [both]])
  // One that was shared, or that may have arrived, stands between them.
  await again(f)
  f.hooks.write = () => {
    throw afterSending(Error())
  }
  await again(f)
  f.hooks.write = undefined
  await again(f, { text: 'x'.repeat(50), mentions: [{}] })
  const long = f.last()
  await begin(f, { requestId: 'first', text: 'Where is the leak?' })
  const written = f.last()
  f.fail()
  const go = { text: 'Please continue.', initiator: 'system' }
  await begin(f, { ...go, requestId: 'second', retryOfRequestId: 'first' })
  f.fail()
  await again(f, { ...go, retryOfRequestId: 'second' })
  assert.deepEqual((await tell(true))[1], [
    // What the person wrote, and when. Not what bb wrote to try it again.
    ['retried', 1, 'Where is the leak?', 10 + written],
    ['mention', 1, 'x'.repeat(40) + '…', 10 + long],
    both,
  ])
  // Only the last ten count, and ten were shared since.
  for (let i = 0; i < 10; i++) await again(f)
  assert.deepEqual(await tell(true), [true, []])
})

test('what a thread tells survives a gap, a move and the end of sharing', async () => {
  const f = fixture()
  f.data.get('share:p').since = 1
  await again(f, { mentions: [{}] })
  // Gone, and nothing says why.
  f.events.splice(0)
  const [row] = (await f.sharing.unshared('t', true)).rows
  assert.equal(row.count, 1)
  assert.deepEqual([row.at, row.text], [undefined, undefined])
  assert(row.skippedAt > 1e12)
  // Nor does it take the time of the message that came in its place.
  const other = fixture()
  await begin(other, { requestId: 'first' })
  other.fail()
  await again(other, { initiator: 'system', retryOfRequestId: 'first' })
  // Without the person's message, the row has only the time of the last attempt.
  other.events.splice(
    0,
    other.events.findIndex((e) => e.seq === other.last()),
  )
  const [tried] = (await other.sharing.unshared('t', true)).rows
  assert.deepEqual([tried.at, tried.text], [10 + other.last(), undefined])
  other.events.splice(0, other.events.length - 1)
  other.request()
  assert.equal((await other.sharing.unshared('t', true)).rows[0].at, undefined)
  f.thread.sectionId = 'elsewhere'
  assert.equal((await f.sharing.unshared('t')).rows.length, 1)
  await f.stop()
  assert.equal((await f.sharing.unshared('t')).rows.length, 1)
  assert.deepEqual(await f.sharing.unshared('other'), { automatic: false, rows: [] })
})

test('a thread also tells of what an older or a newer version stored without a reason it knows', async () => {
  const f = fixture()
  const left = async (message) => {
    await again(f, message)
    return f.rows()[0]
  }
  // As a version leaves it that didn't know the reason, once it has saved receipts itself.
  const forgotten = await left({ text: 'Where is the valve?', mentions: [{}] })
  delete forgotten.reason
  await again(f)
  const unknown = await left({ text: 'And the pump?', mentions: [{}] })
  unknown.reason = 'from-a-later-version'
  const known = await left({ text: 'And the hose?', mentions: [{}] })
  assert.equal(known.reason, 'mention')

  const { rows } = await f.sharing.unshared('t', true)
  assert.deepEqual(
    rows.map(({ reason, count, text }) => [reason, count, text]),
    [
      ['mention', 1, 'And the hose?'],
      [undefined, 1, 'And the pump?'],
      [undefined, 1, 'Where is the valve?'],
    ],
  )
  // bb refuses the whole answer if a field in it is undefined.
  for (const texts of [true, false]) {
    const answer = await f.sharing.unshared('t', texts)
    assert.deepEqual(answer, JSON.parse(JSON.stringify(answer)))
  }
  const listed = await f.sharing.list()
  assert.deepEqual(listed, JSON.parse(JSON.stringify(listed)))
})

test('a message that no person wrote doesn’t replace what Settings say about one that is lost', async () => {
  const f = fixture()
  await again(f, { mentions: [{}] })
  const before = await f.note()
  assert.match(before, /^Exchange skipped: it mentions something with @/)
  await again(f, automatic.agent)
  assert.equal(await f.note(), before)
})

test('a message that somebody edited after it was skipped is no loss any more', async () => {
  const f = fixture()
  await again(f)
  await again(f, { mentions: [{}] })
  await again(f, { text: '  ' })
  assert.equal((await f.sharing.unshared('t')).rows.length, 2)
  // They follow the advice, and write it anew in its place.
  f.edit()
  f.active()
  await settle()
  f.complete()
  await f.idle()
  assert.equal(f.sent.length, 2)
  assert.deepEqual(
    (await f.sharing.unshared('t')).rows.map((r) => r.reason),
    ['mention'],
  )
  assert.match(await f.note(), /published, but the one before it was skipped/)
  // The activity keeps what happened.
  assert(states(f).includes('skipped: empty'))
})

test('of several in one receipt, an edit takes away only the last', async () => {
  const f = fixture()
  f.account.readers = ['me', 'new']
  for (let i = 0; i < 3; i++) await again(f)
  assert.equal((await f.sharing.unshared('t')).rows[0].count, 3)
  f.edit()
  assert.equal((await f.sharing.unshared('t')).rows[0].count, 2)
})

test('a message that is gone without an edit is a loss', async () => {
  const f = fixture()
  f.hooks.append = () => {
    f.hooks.append = undefined
    f.events.splice(0, f.events.length)
  }
  await again(f)
  assert.deepEqual(f.sent, [])
  assert.deepEqual(states(f), ['skipped: thread-changed'])
  assert.match(
    await f.note(),
    /^Exchange skipped: the thread was moved, archived or changed before the message could be shared\. The skipped exchange isn’t sent later\.$/,
  )
  assert.equal((await f.sharing.unshared('t')).rows.length, 1)
})

test('the note says that a message isn’t sent later, and the reason itself doesn’t', () => {
  for (const text of Object.values(skipReasons)) assert.doesNotMatch(text, /sent later/)
  for (const reason of [
    ...['sharing-stopped', 'disconnected', 'thread-changed', 'section-renamed'],
    ...['section-deleted', 'agreement', 'returning', 'readers'],
  ]) {
    assert.match(skipNote(reason), /[^.]\. The skipped exchange isn’t sent later\.$/)
    assert.match(skipNote(reason, 2), /[^.]\. The skipped exchanges aren’t sent later\.$/)
  }
})

test('a message says so if its thread was moved out before the answer was there', async () => {
  const reasons = async (f) => (await f.sharing.unshared('t')).rows.map((r) => r.reason)
  const f = fixture()
  await begin(f)
  f.complete()
  f.thread.sectionId = 'elsewhere'
  await f.idle()
  assert.deepEqual(f.sent, [])
  assert.deepEqual(await reasons(f), ['thread-changed'])
  // Moving it back doesn't renew what it had, also if bb reports the same message twice.
  for (const back of [true, false]) {
    const g = fixture()
    await begin(g)
    g.thread.sectionId = 'elsewhere'
    g.active()
    await settle()
    if (back) g.thread.sectionId = 's'
    g.active()
    await settle()
    g.complete()
    await g.idle()
    assert.deepEqual(g.sent, [])
    assert.deepEqual(await reasons(g), ['thread-changed'])
  }
  // Nobody misses what no person wrote.
  const other = fixture()
  await begin(other, automatic.agent)
  other.complete()
  other.thread.sectionId = 'elsewhere'
  await other.idle()
  assert.deepEqual(await reasons(other), [])
})

test('a thread that was moved out tells for 14 days what stayed here, and one inside longer', async () => {
  const f = fixture()
  await begin(f)
  f.complete()
  f.thread.sectionId = 'elsewhere'
  await f.idle()
  const day = 24 * 60 * 60000
  const [row] = f.rows()
  for (const [days, section, count] of [
    [13, 'elsewhere', 1],
    [15, 'elsewhere', 0],
    [15, 's', 1],
  ]) {
    row.updatedAt = Date.now() - days * day
    f.thread.sectionId = section
    assert.equal((await f.sharing.unshared('t')).rows.length, count, days + section)
  }
})

test('what was stopped is known for 14 days after its section is off, and no longer', async () => {
  const f = fixture()
  await begin(f)
  await f.stop()
  f.complete()
  await f.idle()
  assert.deepEqual(
    (await f.sharing.unshared('t')).rows.map(({ reason, count }) => [reason, count]),
    [['sharing-stopped', 1]],
  )
  // Only this names the section, because nobody recorded when it was turned on.
  const [key] = [...f.data.keys()].filter((id) => !id.startsWith('publication:'))
  assert.deepEqual(Object.keys(f.data.get(key)).sort(), [
    ...['at', 'did', 'projectId', 'sectionId', 'space'],
  ])
  // That is no notice that sharing has ended.
  assert.deepEqual(await f.sharing.ended(), [])
  f.data.get(key).at -= 15 * 24 * 60 * 60000
  assert.deepEqual((await f.sharing.unshared('t')).rows, [])
  assert.equal(f.data.has(key), false)
})

test('what stayed here is still told after its section is off, but only if there is something', async () => {
  for (const end of ['stop', 'reset'])
    for (const [message, count] of [
      [{ mentions: [{}] }, 1],
      [undefined, 0],
      [automatic.agent, 0],
    ]) {
      const f = fixture()
      await again(f, message)
      await (end === 'stop' ? f.stop() : f.sharing.reset(() => false))
      assert.equal((await f.sharing.unshared('t')).rows.length, count, end)
      const kept = [...f.data.keys()].filter((id) => /^(stopped|ended):/.test(id))
      assert.equal(kept.length, count, end)
      if (!count) continue
      f.rows()[0].updatedAt -= 15 * 24 * 60 * 60000
      assert.equal((await f.sharing.unshared('t')).rows.length, 0)
      f.data.get(kept[0]).at -= 15 * 24 * 60 * 60000
      await f.sharing.unshared('t')
      assert.equal(f.data.has(kept[0]), false)
    }
})

test('sharing that can’t be turned off in the store shares nothing, and the thread says why', async () => {
  const f = fixture()
  const { delete: remove } = f.data
  f.data.delete = () => {
    throw Error('The disk is full')
  }
  await assert.rejects(f.stop())
  f.data.delete = remove
  await again(f)
  assert.deepEqual(f.sent, [])
  assert.deepEqual(f.recent(), [['skipped', 'sharing-stopped']])
})

test('a stop that names another section says no more than it knows', async () => {
  const f = fixture()
  await begin(f)
  await assert.rejects(f.sharing.stop('p', 'old'))
  f.complete()
  await f.idle()
  assert.deepEqual(f.recent(), [['skipped', 'access']])
  await again(f)
  assert.equal(f.sent.length, 1)
})

test('while a Space is being disconnected, nothing about sharing there changes or counts', async () => {
  const f = fixture()
  f.hooks.returning = { state: 'hidden', id: 'first' }
  const change = () => f.sharing.filter('p', 's', f.account, { secret: 'skip' })
  const confirm = () => f.sharing.confirm(f.account, 'first')
  const release = f.ends.end([accountId(f.account)])
  await assert.rejects(change())
  await assert.rejects(confirm())
  assert.equal(f.data.get('share:p').policy, undefined)
  assert.equal(
    [...f.data.keys()].some((key) => key.startsWith('returns:')),
    false,
  )
  release()
  assert.ok(await change())
  await confirm()
})

test('what ended a message counts more than what happened to it afterwards', async () => {
  const f = fixture()
  await begin(f)
  f.ends.end([accountId(f.account)])()
  f.thread.sectionId = 'elsewhere'
  f.complete('')
  await f.idle()
  assert.deepEqual(f.recent(), [['skipped', 'disconnected']])
})

test('a message that ends at the first question to bb opens no connection', async () => {
  const f = fixture()
  let opened = 0
  f.hooks.connect = () => opened++
  f.hooks.events = () => f.ends.end([accountId(f.account)])()
  f.request()
  f.active()
  await settle()
  delete f.hooks.events
  f.complete()
  await f.idle()
  assert.equal(opened, 0)
  assert.deepEqual(f.sent, [])
  assert.deepEqual(f.recent(), [['skipped', 'disconnected']])
})
test('a message that ends right after it began asks no server, also if bb reports it twice', async () => {
  const f = fixture()
  let asked = 0
  f.hooks.standing = () => asked++
  f.hooks.connect = () => f.ends.end([accountId(f.account)])()
  f.request()
  f.active()
  await settle()
  assert.equal(asked, 0)
  delete f.hooks.connect
  f.active()
  await settle()
  f.complete()
  await f.idle()
  assert.equal(asked, 0)
  assert.deepEqual(f.sent, [])
  assert.deepEqual(f.recent(), [['skipped', 'disconnected']])
})
