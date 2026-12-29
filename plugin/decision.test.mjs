import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import ts from 'typescript'
import { cidForLex } from '@atproto/lex-cbor'
import { conversationActions, difference } from './actions.ts'
import { collections, readProject } from '../src/wire.mjs'
import { ref } from '../src/model.mjs'
import { AgreementNeeded, agreementText, leads, terms } from '../src/agreement.mjs'
import { requireConfirmed, withShare } from '../src/coming-back.mjs'

const space = 'at:space/did:web:team.invalid/at.droidspace.project/garden'
const [mira, leo, sam] = ['mira', 'leo', 'sam'].map((n) => `did:web:${n}.invalid`)
const [thread, message] = collections
const day = (n) => `2026-05-0${n}T12:00:00.000Z`
// A Space in memory. Leo settled something, and Mira writes it down.
function garden() {
  const rows = []
  const roster = [mira, leo, sam].map((did) => ({ did, read: true, write: true }))
  const add = (repo, collection, rkey, createdAt, value) => {
    const row = {
      repo,
      collection,
      rkey,
      value: { $type: collection, createdAt, ...value },
    }
    rows.push(row)
    return ref(space, row)
  }
  const home = add(leo, thread, 'home', day(1), { title: 'Watering stops' })
  const say = (rkey, n, text, more) =>
    add(leo, message, rkey, day(n), {
      ...{ thread: home, kind: 'exchange', speaker: 'user', text, ...more },
    })
  const source = say('settled', 2, 'Leo said: wait a minute, and log it.')
  const pinned = async (at) => {
    const row = rows.find((r) => r.rkey === at.rkey)
    return { ...at, cid: (await cidForLex(row.value)).toString() }
  }
  const mention = async (rkey, n, text, at = source) =>
    say(rkey, n, text, { kind: 'observation', citations: [await pinned(at)] })
  const silent = new Set()
  const state = async (extra = []) => {
    const result = await readProject({
      uri: space,
      authorize: async () => {},
      async *allRecords() {
        for (const { value, ...row } of [...rows, ...extra])
          if (!silent.has(row.repo))
            yield { ...row, record: value, valid: true, cid: await cidForLex(value) }
      },
    })
    if (box.former) result.former = box.former
    if (box.kept) result.kept = box.kept
    result.agreement = box.standing
    if (box.returning) result.returning = box.returning
    if (!silent.size) return result
    const excluded = [...silent].map((repo) => ({ repo, reason: 'unavailable' }))
    const others = excluded.filter(({ repo }) => !box.kept?.unread.includes(repo))
    return { ...result, excluded, ...(others.length && { omitted: others.length }) }
  }
  const box = {
    rows,
    roster,
    source,
    home,
    say,
    mention,
    silent,
    pinned,
    before() {},
    after() {},
    // Whether Mira agreed to what stays readable, how often, and if this sign-in can say so.
    standing: 'agreed',
    agreed: 0,
    mayAgree: true,
  }
  const project = {
    ...{ space, did: mira, state: () => state(), requireRoom() {} },
    members: async () => roster,
    get mayAgree() {
      return box.mayAgree
    },
    async publish(records, allowed, { agrees = false, returns } = {}) {
      await box.before()
      requireConfirmed(box.returning, returns)
      box.returning = undefined
      // As the write does: again after a conflict, and each time it asks for the agreement
      // before anything else.
      for (let conflict = box.conflict; ; conflict = undefined) {
        if (box.standing === 'needed' && !agrees) throw new AgreementNeeded(space)
        if ((await allowed(structuredClone(roster), await state(records))) !== true)
          throw Error('Publication was not approved')
        if (!conflict) break
        conflict()
      }
      if (box.standing === 'needed') {
        box.agreed++
        box.standing = 'agreed'
      }
      rows.push(...records)
      await box.after()
    },
  }
  const perform = conversationActions()
  box.live = true
  box.send = (r, writer = true, connection = 'one') =>
    perform(
      { me: mira, target: source, action: 'decision', text, ...r },
      ...[project, writer, connection, async () => box.live],
    )
  box.confirm = async (p, r) => box.send({ approval: p.approval, ...r })
  return box
}
const text =
  'After a restart, wait one minute before the skipped watering. Leo decided this.'
const unreadable =
  "1 account that shared here no longer can, and what it shared can't be read now. So a later correction may be missing. Another try later can help."
const stops = (reason, says) => (error) => {
  assert.equal(error.reason, reason, error.stack)
  assert.match(error.message, says)
  assert.match(error.message, /Nothing was shared\.$/)
  return true
}
// Whoever gets this can't say that nothing was shared.
const unsure = (error) => {
  assert.equal(error.reason, undefined)
  assert.doesNotMatch(error.message, /Nothing was shared/)
  return true
}

test('a decision cites one message, and goes into its conversation', async () => {
  const s = garden()
  const p = await s.send()
  assert.equal(s.rows.length, 2)
  assert.deepEqual(p.draft.thread, s.home)
  assert.equal(p.draft.kind, 'decision')
  assert.equal(p.draft.text, text)
  assert.equal(p.draft.to, undefined)
  assert.deepEqual(
    p.draft.citations.map((c) => c.rkey),
    ['settled'],
  )
  assert.deepEqual(p.later, { total: 0, through: false, items: [], missing: false })
  assert.equal(p.goesOn, undefined)
  const done = await s.confirm(p)
  assert.equal(done.published, true)
  assert.deepEqual(s.rows.at(-1).value.text, text)
  // It counts once. Whoever repeats it can't tell what the first one did.
  await assert.rejects(s.confirm(p), unsure)
  assert.equal(s.rows.length, 3)
  // The same words again find the record, although it now mentions the message itself.
  const again = await s.send()
  assert.equal(again.published, true)
  assert.equal(again.created, false)
  assert.equal(s.rows.length, 3)
})
test('a decision cites several messages, always in the order of the conversation', async () => {
  const s = garden()
  const price = s.say('price', 1, 'A firing costs 12 euros.')
  const now = s.say('now', 4, 'From January it costs 15.')
  const chat = s.say('chat', 3, 'Thanks.')
  await s.mention('about', 5, 'Only for big shelves.', price)
  const p = await s.send({ citations: [now, price] })
  const cited = p.draft.citations.map((c) => c.rkey)
  assert.deepEqual(cited, ['price', 'now'])
  assert.deepEqual(
    p.sources.map((x) => x.ref.rkey),
    ['home', 'price', 'now'],
  )
  assert.deepEqual(
    p.later.items.map((m) => m.ref.rkey),
    ['about'],
  )
  // It goes on after the last one, and not after the one that the form is on.
  assert.deepEqual([p.goesOn.total, p.goesOn.next.rkey], [1, 'about'])
  // The same choice in another order is the same decision.
  assert.equal((await s.send({ citations: [price, now] })).approval, p.approval)
  await assert.rejects(
    s.confirm(p, { citations: [price, now, chat] }),
    stops('changed', /Something changed/),
  )
  const next = await s.send({ citations: [price, now] })
  const done = await s.confirm(next, { citations: [now, price] })
  assert.equal(done.published, true)
  assert.deepEqual(
    s.rows.at(-1).value.citations.map((c) => c.rkey),
    ['price', 'now'],
  )
  const again = await s.send({ citations: [now, price] })
  assert.deepEqual([again.published, again.created], [true, false])
})
test('it cites one to ten messages of one conversation, each one once', async () => {
  const s = garden()
  const many = Array.from({ length: 11 }, (_, i) => s.say('m' + i, 3, 'Message ' + i))
  const other = { ...s.home, rkey: 'other' }
  s.rows.push({
    ...{ repo: leo, collection: thread, rkey: 'other' },
    value: { $type: thread, createdAt: day(1), title: 'Something else' },
  })
  const elsewhere = s.say('elsewhere', 3, 'From another conversation.', { thread: other })
  const count = s.rows.length
  for (const [name, citations] of Object.entries({
    none: [],
    eleven: many,
    twice: [many[0], many[0]],
    elsewhere: [many[0], elsewhere],
    missing: [many[0], { ...many[0], rkey: 'gone' }],
    'a conversation': [many[0], s.home],
    'another Space': [many[0], { ...many[1], space: space + '2' }],
  }))
    await assert.rejects(s.send({ citations }), name)
  // Who can't be read at the moment can't be cited.
  s.silent.add(leo)
  await assert.rejects(s.send({ citations: [many[0]] }))
  s.silent.clear()
  assert.equal(s.rows.length, count)
  const p = await s.send({ citations: many.slice(1) })
  assert.equal(p.draft.citations.length, 10)
  assert.equal((await s.confirm(p, { citations: many.slice(1) })).published, true)
  // A question or an answer takes no list.
  await assert.rejects(s.send({ action: 'ask', to: leo, citations: [many[0]] }))
})
test('a change to any of several cited messages, or a later one about any, voids it', async () => {
  const changes = {
    changed: (s) => (s.rows.find((r) => r.rkey === 'price').value.text = 'It costs 13.'),
    withdrawn: (s) =>
      s.rows.splice(
        s.rows.findIndex((r) => r.rkey === 'price'),
        1,
      ),
    unreadable: (s) => s.silent.add(leo),
    later: (s) =>
      s.mention('about', 5, 'Only for big shelves.', { ...s.source, rkey: 'price' }),
  }
  for (const [name, change] of Object.entries(changes))
    for (const during of [false, true]) {
      const s = garden()
      const citations = [s.say('price', 1, 'A firing costs 12 euros.'), s.source]
      const p = await s.send({ citations })
      if (during) s.before = () => change(s)
      else await change(s)
      const reason = name === 'later' ? 'later' : 'changed'
      await assert.rejects(s.confirm(p, { citations }), stops(reason, /./), name)
      assert(!s.rows.some((r) => r.value.kind === 'decision'), name)
    }
})
test('only a writer can share a decision, and only on a message', async () => {
  const s = garden()
  await assert.rejects(s.send({}, false))
  await assert.rejects(s.send({ target: s.home }))
  await assert.rejects(s.send({ thread: s.home }))
  await assert.rejects(s.send({ action: 'alternative' }))
  await assert.rejects(s.send({ action: 'observation' }))
  await assert.rejects(s.send({ text: 'token=test' }), stops('secret', /password or key/))
  assert.equal(s.rows.length, 2)
})
test('the preview has the later messages, and says how the conversation goes on', async () => {
  const s = garden()
  const first = await s.mention('pump', 3, 'The pump now waits by itself.')
  await s.mention('again', 4, 'It does not, after all.', first)
  s.say('chat', 5, 'Thanks.')
  const { later, goesOn } = await s.send()
  assert.deepEqual(
    later.items.map((m) => [m.text, m.createdAt, m.title]),
    [
      ['It does not, after all.', day(4), 'Watering stops'],
      ['The pump now waits by itself.', day(3), 'Watering stops'],
    ],
  )
  assert.equal(later.total, 2)
  assert.equal(later.through, true)
  assert.equal(goesOn.total, 3)
  assert.equal(goesOn.last, day(5))
  assert.equal(goesOn.next.rkey, 'pump')
})
test('a later message voids the confirmation, whenever it arrives', async () => {
  for (const when of ['earlier', 'before']) {
    const s = garden()
    const p = await s.send()
    // Between the preview and the confirmation, or during the write.
    const arrive = () => s.mention('pump', 3, 'The pump now waits by itself.')
    if (when === 'before') s.before = arrive
    else await arrive()
    await assert.rejects(s.confirm(p), stops('later', /A later message arrived/))
    assert.equal(s.rows.length, 3)
    s.before = () => {}
    const next = await s.send()
    assert.equal(next.later.total, 1)
    // The preview from before doesn't count for the message that only this one showed.
    await assert.rejects(s.confirm(p), unsure)
    assert.equal((await s.confirm(next)).published, true)
  }
})
test('two previews of the same words each count for what they showed', async () => {
  const s = garden()
  const old = await s.send()
  await s.mention('pump', 3, 'The pump now waits by itself.')
  const next = await s.send()
  assert.notEqual(old.approval, next.approval)
  await assert.rejects(s.confirm(old), stops('later', /later message/))
  assert.equal((await s.confirm(next)).published, true)
})
test('an ordinary message does not void it', async () => {
  const s = garden()
  const p = await s.send()
  s.say('chat', 5, 'Thanks.')
  assert.equal((await s.confirm(p)).published, true)
})
test('changed readers, words or sources void it', async () => {
  const changes = {
    reader: (s) => s.roster.push({ did: 'did:web:jo.invalid', read: true, write: false }),
    source: (s) => (s.rows[1].value.text = 'Leo said: do not wait.'),
    withdrawn: (s) => s.rows.splice(1, 1),
  }
  for (const [name, change] of Object.entries(changes))
    for (const during of [false, true]) {
      const s = garden()
      const p = await s.send()
      if (during) s.before = () => change(s)
      else change(s)
      const count = s.rows.length
      await assert.rejects(s.confirm(p), stops('changed', /Something changed/), name)
      assert.equal(s.rows.length, name === 'withdrawn' && during ? count - 1 : count)
    }
  const s = garden()
  const p = await s.send()
  await assert.rejects(
    s.confirm(p, { text: 'Something else.' }),
    stops('changed', /changed/),
  )
  // One that was taken back is no message that arrived.
  await s.mention('pump', 3, 'The pump now waits by itself.')
  const next = await s.send()
  s.rows.pop()
  await assert.rejects(s.confirm(next), stops('changed', /Something changed/))
})
test('a writer who cannot be read any more voids it, but not one that the preview named', async () => {
  const s = garden()
  const p = await s.send()
  s.silent.add(sam)
  await assert.rejects(s.confirm(p), stops('changed', /Something changed/))
  const next = await s.send()
  assert.equal(next.later.missing, true)
  assert.equal((await s.confirm(next)).published, true)
  // Who can be read again, and has shared nothing about it, changes nothing.
  const other = garden()
  other.silent.add(sam)
  const missing = await other.send()
  other.silent.clear()
  assert.equal((await other.confirm(missing)).published, true)
})
test('the preview says if an account that shared here lost write access', async () => {
  const s = garden()
  s.former = { total: 1, accounts: [leo] }
  const p = await s.send()
  assert.deepEqual(p.formerWriters, {
    total: 1,
    about:
      '1 account that shared here lost write access. Nothing it shared is shown, so a later correction may be missing.',
  })
  // It lasts, so a new preview would only say the same.
  assert.equal((await s.confirm(p)).published, true)
  assert.equal((await garden().send()).formerWriters, undefined)
})
// They can share nothing new, and their server may never answer again.
test('a former writer who can’t be read stops no decision, and the preview says it', async () => {
  const s = garden()
  s.kept = { accounts: [], unread: [sam] }
  s.silent.add(sam)
  const p = await s.send()
  assert.deepEqual(p.keptWriters, { total: 0, about: unreadable, unread: 1 })
  assert.equal(p.later.missing, false)
  assert.equal((await s.confirm(p)).published, true)
  // Also if that begins only after the preview.
  const late = garden()
  late.kept = { accounts: [sam], unread: [] }
  const before = await late.send()
  assert.equal(before.keptWriters, undefined)
  late.kept = { accounts: [], unread: [sam] }
  late.silent.add(sam)
  assert.equal((await late.confirm(before)).published, true)
  // Whoever may write again can have shared something since.
  const back = garden()
  back.kept = { accounts: [sam], unread: [], writing: [sam] }
  const plain = await back.send()
  back.kept = { accounts: [], unread: [sam], writing: [sam] }
  back.silent.add(sam)
  await assert.rejects(back.confirm(plain), stops('changed', /changed since your preview/))
})
test('a text over the limit gets the limit as its reason', async () => {
  const s = garden()
  const long = stops('too-long', /too long.* 4,096 characters and 16,384 bytes\./)
  await assert.rejects(s.send({ text: 'a'.repeat(4097) }), long)
  await assert.rejects(s.send({ text: '👩‍👩‍👧‍👦'.repeat(700) }), long)
  assert.equal((await s.send({ text: 'a'.repeat(4096) })).preview, true)
})
test('a decision with a cut citation gets that as its reason, and a question does not', async () => {
  const s = garden()
  const whole = 'dsc1_' + '0a'.repeat(32)
  const cut = whole.slice(0, 13)
  const refused = stops('cut-citation', /cut short.* 64 characters after dsc1_/)
  for (const text of [`So we wait [${cut}…].`, `So we wait [${cut}], see ${whole}.`])
    await assert.rejects(s.send({ text }), refused)
  // At the approval too, whatever was approved.
  const p = await s.send()
  await assert.rejects(s.confirm(p, { text: `So we wait [${cut}…].` }), refused)
  assert.equal(s.rows.length, 2)
  assert.equal((await s.send({ text: `So we wait [${whole}].` })).preview, true)
  const ask = { action: 'ask', to: leo, text: `Which one is ${cut}…?` }
  assert.equal((await s.send(ask)).preview, true)
})
test('one writer cannot hold up bb with very many later messages', () => {
  const mentions = Array.from({ length: 20000 }, (_, i) => String(i).padStart(120, 'm'))
  const seen = { mentions, missing: [] }
  const now = {
    mentions: mentions.map((id) => id.slice(0, 60) + id.slice(60)),
    missing: [],
  }
  const start = performance.now()
  assert.equal(difference(seen, now), undefined)
  // Over six seconds if each one is looked up in a list.
  assert(performance.now() - start < 1000)
  assert.equal(difference(seen, { mentions: [...mentions, 'new'], missing: [] }), 'later')
})
test('an old preview says so, and shares nothing', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(day(9)) })
  const s = garden()
  const p = await s.send()
  t.mock.timers.tick(300000)
  await assert.rejects(s.confirm(p), stops('expired', /too old/))
  assert.equal(s.rows.length, 2)
  // Another connection never saw it.
  const next = await s.send()
  await assert.rejects(s.send({ approval: next.approval }, true, 'two'), unsure)
})
test('it says that nothing was shared only while that is certain', async () => {
  const s = garden()
  let p = await s.send()
  s.before = () => {
    throw Error('Connection lost')
  }
  await assert.rejects(s.confirm(p), stops('unchecked', /could not be checked/))
  s.before = () => {}
  // After the last check, the write may have arrived, whatever the error is.
  s.after = () => {
    throw Error('Connection lost')
  }
  p = await s.send()
  await assert.rejects(s.confirm(p), unsure)
  const ended = garden()
  p = await ended.send()
  ended.after = () => (ended.live = false)
  await assert.rejects(ended.confirm(p), unsure)
  assert.equal(ended.rows.length, 3)
})

test('the first share takes the agreement along, and only as the preview showed it', async () => {
  const s = garden()
  s.standing = 'needed'
  const p = await s.send()
  assert.deepEqual([p.agreement.text, p.agreement.terms], [agreementText, terms])
  assert.equal(s.agreed, 0)
  assert.equal((await s.confirm(p)).published, true)
  assert.deepEqual([s.agreed, s.rows.length], [1, 3])
  assert.equal((await s.send({ text: 'Another one.' })).agreement, undefined)
  // Agreed elsewhere since the preview. What it showed still counts.
  const other = garden()
  other.standing = 'needed'
  const first = await other.send()
  other.standing = 'agreed'
  assert.equal((await other.confirm(first)).published, true)
  assert.equal(other.agreed, 0)
  // Taken back since the preview, which said nothing about it.
  const back = garden()
  const plain = await back.send()
  back.standing = 'needed'
  await assert.rejects(back.confirm(plain), stops('changed', /changed since your preview/))
  assert.deepEqual([back.agreed, back.rows.length], [0, 2])
})
test('a share that brings hidden records back says so first, and only that approval counts', async () => {
  const hidden = (id) => ({ state: 'hidden', id })
  const s = garden()
  s.returning = hidden('first')
  const p = await s.send()
  assert.deepEqual(p.comesBack, { about: withShare })
  assert.equal((await s.confirm(p)).published, true)
  assert.equal(s.returning, undefined)
  const next = await s.send({ text: 'Another one.' })
  assert.equal(next.comesBack, undefined)
  // Only true since the preview, or another return than the one that it told of.
  for (const before of [undefined, hidden('first')]) {
    const s = garden()
    s.returning = before
    const p = await s.send()
    s.returning = hidden('second')
    // Another page shows what is true now. That doesn't count for this one.
    const other = await s.send()
    assert.notEqual(other.approval, p.approval)
    await assert.rejects(s.confirm(p), stops('changed', /changed since your preview/))
    assert.equal(s.rows.length, 2)
    assert.equal((await s.confirm(other)).published, true)
  }
  // With the agreement, both are there, and one approval covers them.
  const both = garden()
  Object.assign(both, { standing: 'needed', returning: hidden('first') })
  const all = await both.send()
  assert.deepEqual([all.comesBack.about, all.agreement.text], [withShare, agreementText])
  assert.equal((await both.confirm(all)).published, true)
  assert.equal(both.agreed, 1)
  // If nobody can tell, there is no preview that could be wrong.
  const unknown = garden()
  unknown.returning = { state: 'unknown' }
  const unchecked = stops('unchecked', /could not be checked/)
  await assert.rejects(unknown.send(), unchecked)
  unknown.returning = undefined
  const plain = await unknown.send()
  unknown.before = () => (unknown.returning = { state: 'unknown' })
  await assert.rejects(unknown.confirm(plain), unchecked)
  assert.equal(unknown.rows.length, 2)
})
test('a sign-in that can’t save the agreement is refused before the preview', async () => {
  const s = garden()
  Object.assign(s, { standing: 'needed', mayAgree: false })
  await assert.rejects(s.send(), AgreementNeeded)
  assert.deepEqual([s.agreed, s.rows.length], [0, 2])
})
test('an agreement that was taken back since the preview is told as what it is', async () => {
  const back = (s) => () => (s.standing = 'needed')
  const ways = {
    'before the approval': (s) => back(s)(),
    'just before the write': (s) => (s.before = back(s)),
    // The first attempt was refused as a whole, so nothing was sent.
    'before the second attempt': (s) => (s.conflict = back(s)),
  }
  for (const [name, change] of Object.entries(ways))
    for (const mayAgree of [true, false]) {
      const s = garden()
      s.mayAgree = mayAgree
      const p = await s.send()
      change(s)
      // Another preview shows the text, if this sign-in can save the agreement.
      const says = mayAgree
        ? stops('changed', /changed since your preview/)
        : AgreementNeeded
      await assert.rejects(s.confirm(p), says, name)
      assert.deepEqual([s.agreed, s.rows.length], [0, 2], name)
    }
})

// The form, compiled as in conversation.test.mjs.
const compiled = {}
function load(name) {
  if (compiled[name]) return compiled[name]
  const code = ts.transpileModule(readFileSync(new URL(name, import.meta.url), 'utf8'), {
    fileName: name,
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText
  const real = createRequire(import.meta.url)
  const from = (path) => (path.endsWith('.tsx') ? load(path) : real(path))
  new Function('require', 'exports', code)(from, (compiled[name] = {}))
  return compiled[name]
}
const { Decision } = load('./decision.tsx')
const { Refused } = load('./conversation.tsx')
const page = 'https://console.example/#agreement=garden'
const dom = new JSDOM('<main></main>')
globalThis.window = dom.window
globalThis.document = window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { createRoot } = await import('react-dom/client')
const said = () => document.body.textContent
// Compare elements only as a boolean. A failed `equal` prints them with everything that they
// refer to, until the memory runs out.
const button = (name) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent.startsWith(name))
const round = () => new Promise((resolve) => setImmediate(resolve))
const press = (name) =>
  act(async () => {
    button(name).focus()
    button(name).click()
  })
const working = () => said().includes('Working…')
// The preview, the result or the error. Reading the Space takes as many rounds of the event
// loop as it needs, so only the form knows when it has one.
async function answered() {
  const end = performance.now() + 10_000
  while (working()) {
    assert(performance.now() < end, 'The form got no answer')
    await act(round)
  }
}
async function click(name) {
  await press(name)
  await answered()
}
const focused = () => document.activeElement
const write = (value) =>
  act(async () => {
    const node = document.querySelector('textarea')
    const { set } = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value',
    )
    set.call(node, value)
    node.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
async function form(t, s, options = {}) {
  const root = createRoot(document.querySelector('main'))
  t.after(() => act(async () => root.unmount()))
  const calls = []
  const opened = []
  const names = { [mira]: '@mira.invalid', [leo]: '@leo.invalid', [sam]: '@sam.invalid' }
  // What the server's route makes of an error.
  async function run(request) {
    calls.push(request)
    // Later than `act` waits by itself, so a test that doesn't wait for the answer fails.
    for (let i = 0; i < 5; i++) await round()
    // Unlike jsdom, a browser takes the focus from a button that gets disabled.
    if (document.activeElement.matches('fieldset :disabled')) document.activeElement.blur()
    try {
      return JSON.parse(JSON.stringify(await s.send(request)))
    } catch (error) {
      if (error.reason) throw new Refused(error.message, error.reason)
      if (error instanceof AgreementNeeded) throw new Refused('Not yet.', 'agreement', page)
      throw Error('sensitive details')
    }
  }
  const rows = () => s.rows.map((row) => ({ ...ref(space, row), value: row.value }))
  let given = { ...options }
  const box = { shared: undefined, cites: options.cites ?? [s.source] }
  const draw = (more) => {
    given = { ...given, ...more }
    if (more?.cites) box.cites = more.cites
    root.render(
      React.createElement(Decision, {
        ...{ me: mira, target: s.source, run, names, rows: rows() },
        ...given,
        cites: box.cites,
        onCite: (cites) => draw({ cites }),
        onShared: (is) => (box.shared = is),
        onOpen: (at) => opened.push(at.rkey),
        canOpen: (at) => s.rows.some((row) => row.rkey === at.rkey),
      }),
    )
  }
  const render = (more) => act(async () => draw(more))
  await render()
  return { calls, opened, render, box }
}

test('the form shows the words, the source and the readers before it shares', async (t) => {
  const s = garden()
  const { calls, opened } = await form(t, s)
  assert.equal(document.querySelector('textarea').value, '')
  assert.match(said(), /What was decided\?/)
  assert.match(said(), /The record only shows whose account shared it\./)
  assert.match(said(), /Leave out passwords, private paths/)
  assert.equal(button('Preview').disabled, true)
  assert.equal(calls.length, 0)
  await write(text)
  await click('Preview')
  assert(!document.querySelector('textarea'))
  assert.match(
    said(),
    /Nothing is shared until this preview is confirmed\. Read it first\./,
  )
  assert(said().includes('What will be shared' + text))
  assert.match(said(), /What it cites.*Leo said: wait a minute, and log it\./)
  assert.match(
    said(),
    /log it\.Shared from @leo\.invalid’s account\. Writer not recorded\./,
  )
  assert.match(
    said(),
    /What it citesCompare each part of your text with this message\. Take out what it doesn’t say, or add the message that says it\./,
  )
  assert.match(
    said(),
    /Who can read itYou, @leo\.invalid and @sam\.invalid now, and everybody who is added later\./,
  )
  assert.match(said(), /shows whose account shared it, not who pressed the button\./)
  assert.match(
    said(),
    /You can take a decision back only on the command line, with droidspace withdraw\. Copies that people made remain\./,
  )
  assert.doesNotMatch(said(), /later message|goes on|missing/i)
  await click('Change the text')
  assert.equal(document.querySelector('textarea').value, text)
  await click('Preview')
  assert.equal(s.rows.length, 2)
  await click('Share this decision with 3 readers')
  assert.equal(s.rows.length, 3)
  assert.match(said(), /Shared with 3 readers\. Nobody is notified\./)
  // The form doesn't ask for the same again.
  assert(!document.querySelector('textarea'))
  await click('Open the decision')
  assert.deepEqual(opened, [s.rows[2].rkey])
})
test('the preview of the first share shows what you agree to, right above the button', async (t) => {
  const s = garden()
  s.standing = 'needed'
  await form(t, s)
  await write(text)
  await click('Preview')
  const all = said()
  const wanted = leads.share + agreementText.replaceAll('\n\n', '')
  assert(all.includes(wanted + 'Agree and share this decision with 3 readers'), all)
  assert(!button('Share this decision'))
  assert.equal(s.agreed, 0)
  await click('Agree and share this decision with 3 readers')
  assert.match(said(), /Shared with 3 readers\./)
  assert.deepEqual([s.agreed, s.rows.length], [1, 3])
})
test('the preview says above the button that hidden records become readable again', async (t) => {
  const s = garden()
  s.returning = { state: 'hidden', id: 'first' }
  await form(t, s)
  await write(text)
  await click('Preview')
  const [what, rest] = withShare.split(/ (?=To prevent)/)
  assert(said().includes(what + rest + 'Share this decision with 3 readers'), said())
  assert([...document.querySelectorAll('strong')].some((b) => b.textContent === what))
  await click('Share this decision with 3 readers')
  assert.match(said(), /Shared with 3 readers\./)
})
test('an older sign-in is led to the page, and the text stays', async (t) => {
  const s = garden()
  Object.assign(s, { standing: 'needed', mayAgree: false })
  await form(t, s)
  await write(text)
  await click('Preview')
  assert.match(
    said(),
    /Not yet\. Your sign-in in this bb can’t store your agreement\..* Once you have agreed, preview it again\. Your text stays here\./,
  )
  const link = document.querySelector('[role=status] a')
  assert.deepEqual([link.href, link.textContent], [page, 'Agree in the web console ↗'])
  assert.equal(document.querySelector('textarea').value, text)
  s.standing = 'agreed'
  await click('Preview again')
  assert(button('Share this decision with 3 readers'))
  assert(!document.querySelector('[role=status] a'))
})
test('who can read a decision names people without a name by their account ID', async (t) => {
  const s = garden()
  await form(t, s, {
    names: { [leo]: '@leo.invalid', [sam]: '' },
  })
  await write(text)
  await click('Preview')
  assert.ok(
    said().includes(`Who can read itYou, @leo.invalid and ${sam} now, and everybody`),
    said(),
  )
})

test('later messages stand whole after the words and the source', async (t) => {
  const s = garden()
  const long = 'The pump now waits by itself. '.repeat(40) + 'Do not add a pause.'
  const pump = await s.mention('pump', 4, long)
  s.say('chat', 5, 'Thanks.')
  const rows = () => s.rows.map((row) => ({ ...ref(space, row), value: row.value }))
  const { opened, render } = await form(t, s, { rows: rows() })
  // Already above the empty field, so that nobody writes for nothing.
  assert.match(said(), /1 later message mentions the one you cite\. Read it before/)
  await write(text)
  await click('Preview')
  const all = said()
  const order = [text, 'What it cites', '1 later message mentions', long].map((x) =>
    all.indexOf(x),
  )
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b),
  )
  assert(!order.includes(-1))
  assert.match(all, /2 days after the message you cite/)
  assert.match(
    all,
    /This conversation goes on: 2 messages after the one you cite, the last on /,
  )
  assert.equal(button('Share this decision').disabled, false)
  await click('Read on from there')
  await click('Open this message')
  assert.deepEqual(opened, ['pump', 'pump'])
  await click('Change the text')
  await s.mention('again', 5, 'It does not.', pump)
  s.silent.add(sam)
  await render()
  await click('Preview')
  assert.match(
    said(),
    /2 later messages mention the one you cite, directly or through another message\. Read them before you share this\./,
  )
  assert.match(said(), /More later messages may be missing here\./)
  await click('Change the text')
  s.former = { total: 2 }
  await click('Preview')
  assert.match(
    said(),
    /What it cites.*2 accounts that shared here lost write access\. Nothing they shared is shown, so a later correction may be missing\./,
  )
})
test('the form shows who can no longer share, and what can’t be read', async (t) => {
  const s = garden()
  await s.mention('pump', 4, 'The pump now waits by itself.')
  const rows = () => s.rows.map((row) => ({ ...ref(space, row), value: row.value }))
  const tag = 'Can no longer share here'
  const { render } = await form(t, s, { rows: rows(), cannotShare: [leo] })
  const tags = () => said().split(tag).length - 1
  assert.equal(tags(), 2, 'the later message and the source')
  assert.match(
    said(),
    /Shared from @leo\.invalid’s account[^.]*\. Writer not recorded\.Can no/,
  )
  await write(text)
  await click('Preview')
  assert.equal(tags(), 2)
  assert(!said().includes(unreadable))
  await click('Change the text')
  s.kept = { accounts: [], unread: [sam] }
  s.silent.add(sam)
  await click('Preview')
  assert(said().includes(unreadable))
  assert.doesNotMatch(said(), /messages may be missing here/)
  await render({ cannotShare: undefined })
  assert.equal(tags(), 0)
})
test('the first step says when a decision is worth it, and that the conversation goes on', async (t) => {
  const s = garden()
  const rows = () => s.rows.map((row) => ({ ...ref(space, row), value: row.value }))
  const { calls, opened, render } = await form(t, s, { rows: rows() })
  const settled =
    'Only write down what is settled. Others will probably rely on it without opening this conversation.'
  const enough = ' If this message already says it all, you don’t need a decision.'
  const whole =
    'Put the whole result in one place: what holds now, and what changed. Use the words that somebody would search for. If it matters who decided, say so. The record only shows whose account shared it.'
  assert(said().includes(settled + enough + whole))
  // Nothing follows yet.
  assert.doesNotMatch(said(), /goes on/)
  s.say('chat', 5, 'Thanks.')
  await render({ rows: rows() })
  assert.match(
    said(),
    /goes on: 1 message after this one, on [^.]*5[^.]*\. It may have changed the result\. Read on from there/,
  )
  const pump = await s.mention('pump', 6, 'The pump now waits by itself.')
  await render({ rows: rows() })
  // Only the panel's own records, so no request.
  assert.equal(calls.length, 0)
  const all = said()
  const order = [
    '1 later message mentions the one you cite',
    'This conversation goes on: 2 messages after this one, the last on ',
    '. One of them may have changed the result. Read on from there',
    settled + enough,
    whole,
    'Leave out passwords',
  ].map((words) => all.indexOf(words))
  assert(!order.includes(-1), all)
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b),
  )
  await write(text)
  await click('Read on from there')
  assert.deepEqual(opened, ['chat'])
  assert.equal(document.querySelector('textarea').value, text)
  // On a decision, the advice against writing one makes no sense.
  await render({ rows: rows(), target: pump, changing: true })
  assert(
    said().includes(
      'To change this decision, say what replaces it and why.' + settled + whole,
    ),
  )
})
// Two prices, a question about one, and what was said in between.
async function kiln() {
  const s = garden()
  s.rows.splice(1, 1)
  const say = (rkey, n, words, more) => s.say(rkey, n, words, more)
  const old = say('old', 2, 'A firing costs 12 euros.')
  const noted = say('noted', 2, 'Noted.', {
    speaker: 'assistant',
    replyTo: await s.pinned(old),
  })
  const door = say('door', 3, 'The door sticks.')
  const now = say('now', 4, 'From January it costs 15.', { kind: 'decision' })
  const done = say('done', 5, 'Done.', {
    speaker: 'assistant',
    replyTo: await s.pinned(now),
  })
  return Object.assign(s, { source: done, old, noted, door, now, done })
}
const inOrder = (...words) => {
  const at = words.map((x) => said().indexOf(x))
  assert(!at.includes(-1), JSON.stringify([words[at.indexOf(-1)], said()]))
  assert.deepEqual(
    at,
    at.toSorted((a, b) => a - b),
    said(),
  )
}
test('the cited messages stand above the field, and what was skipped is counted', async (t) => {
  const s = await kiln()
  const { opened, box, render } = await form(t, s, { cites: [s.done, s.now] })
  inOrder(
    ...['The record only shows whose account shared it.', 'What it cites'],
    ...['May 4, 2026 · Decision', 'From January it costs 15.'],
    ...['May 5, 2026 · Assistant', 'Done.'],
    'All shared from @leo.invalid’s account. Writer not recorded.',
    '3 earlier messages aren’t cited. Go to the first. If one of them says a part of the result, or what held before, choose Add to the decision there. Whoever finds that message later also finds your decision.',
    'Copy numbers, limits and conditions word for word from these messages. If a sentence is unclear to you, quote it and say what is unclear. Don’t guess, and share the rest all the same.',
    'Leave out passwords',
  )
  assert.doesNotMatch(said(), /goes on|can’t be read/)
  await click('Go to the first')
  assert.deepEqual(opened, ['old'])
  await write(text)
  const outs = () => [...document.querySelectorAll('button[aria-label^="Take out: "]')]
  assert.deepEqual(
    outs().map((b) => b.getAttribute('aria-label')),
    ['Take out: From January it costs 15.', 'Take out: Done.'],
  )
  // The one that the form is on can go too. One has to stay.
  await act(async () => outs()[1].click())
  assert.deepEqual(box.cites, [s.now])
  assert.equal(outs().length, 0)
  assert(focused() === document.querySelector('textarea'))
  assert.equal(focused().value, text)
  inOrder(
    'goes on: 1 message after the one you cite, on',
    'From January it costs 15.Shared from @leo.invalid’s account.',
    'word for word from this message.',
  )
  await render({ cites: [s.old, s.noted, s.now] })
  assert.match(said(), /goes on: 1 message after the latest one you cite, on/)
  assert.match(
    said(),
    /1 earlier message isn’t cited\. Go to it\. If it says a part of the result, or what held before, choose/,
  )
  await render({ cites: [s.old, s.noted, s.door, s.now, s.done] })
  assert.doesNotMatch(said(), /earlier message|goes on/)
  s.say('thanks', 6, 'Thanks.')
  await render()
  assert.match(said(), /goes on: 1 message after this one, on/)
})
test('the preview puts the sources right below the text, and another choice ends it', async (t) => {
  const s = await kiln()
  await s.mention('about', 6, 'Only for big shelves.', s.old)
  await s.mention('other', 7, 'And only in winter.', s.now)
  const { calls, render } = await form(t, s, { cites: [s.now, s.old] })
  assert.match(
    said(),
    /2 later messages mention ones that you cite\. Read them before you share this\./,
  )
  await write(text)
  await click('Preview')
  assert.deepEqual(calls[0].citations, [s.now, s.old])
  inOrder(
    ...['What will be shared', text, 'What it cites'],
    'Compare each part of your text with these messages. Take out what none of them says, or add the message that says it.',
    ...['A firing costs 12 euros.', 'From January it costs 15.', 'All shared from'],
    ...[
      '2 later messages mention ones that you cite',
      'And only in winter.',
      'Only for big',
    ],
    ...['goes on: 3 messages after the latest one you cite', 'Who can read it'],
  )
  assert.doesNotMatch(said(), /earlier message|the message you cite|Copy numbers/)
  assert(!button('Take out'))
  // The text stays.
  await render({ cites: [s.old, s.now, s.done] })
  assert.equal(document.querySelector('textarea').value, text)
  assert(!button('Share'))
  await click('Preview')
  await click('Share this decision with 3 readers')
  assert.match(said(), /Shared with 3 readers/)
  assert.deepEqual(
    s.rows.at(-1).value.citations.map((c) => c.rkey),
    ['old', 'now', 'done'],
  )
  // The next choice doesn't take away what was said.
  await render({ cites: [s.done] })
  assert.match(said(), /Shared with 3 readers/)
})
test('one later message about several sources, also through another one', async (t) => {
  const s = await kiln()
  await s.mention('about', 6, 'Only for big shelves.', s.old)
  await form(t, s, { cites: [s.old, s.now] })
  assert.match(
    said(),
    /1 later message mentions one that you cite\. Read it before you share this\./,
  )
  assert.doesNotMatch(said(), /days after/)
  // It is in this conversation, so nobody can write from there now.
  assert.match(
    said(),
    /Open this message to add it to the decision, if it changes what you want to say\./,
  )
})
test('a later message in another conversation is where another decision can start', async (t) => {
  const s = await kiln()
  const other = { ...s.home, rkey: 'other' }
  s.rows.push({
    ...{ repo: leo, collection: thread, rkey: 'other' },
    value: { $type: thread, createdAt: day(1), title: 'Something else' },
  })
  const about = await s.mention('about', 6, 'Only for big shelves.', s.old)
  s.rows.find((row) => row.rkey === 'about').value.thread = other
  await s.mention('again', 7, 'After all, for all.', about)
  await form(t, s, { cites: [s.old, s.now] })
  assert.match(
    said(),
    /2 later messages mention ones that you cite, directly or through another message\./,
  )
  assert.match(said(), /Open this message to write the decision from there, if it changes/)
  assert.match(said(), /Open this message to add it to the decision, if it changes/)
})
test('a cited message that was taken back is named, and returns by itself', async (t) => {
  const s = await kiln()
  const { box, render } = await form(t, s, { cites: [s.old, s.now, s.done] })
  await write(text)
  const take = (rkey) =>
    s.rows.splice(
      s.rows.findIndex((row) => row.rkey === rkey),
      1,
    )[0]
  const old = take('old')
  await render()
  const status = () => document.querySelector('fieldset [role=status]').textContent
  assert.equal(
    status(),
    '1 message that you cited can’t be read any more, so it isn’t cited now. Take out what only that message said.',
  )
  inOrder('All shared from', '1 message that you cited', '2 earlier messages aren’t cited')
  assert.equal(document.querySelector('textarea').value, text)
  const now = take('now')
  await render()
  assert.equal(
    status(),
    '2 messages that you cited can’t be read any more, so they aren’t cited now. Take out what only they said.',
  )
  assert.match(said(), /Done\.The message that this one answers can’t be read here\./)
  assert.equal(button('Preview').disabled, false)
  const done = take('done')
  await render()
  assert.equal(button('Preview').disabled, true)
  assert.match(status(), /^3 messages/)
  s.rows.push(old, now, done)
  await render()
  assert.equal(status(), '')
  assert.equal(box.cites.length, 3)
  await click('Preview')
  assert.match(said(), /A firing costs 12 euros\..*From January it costs 15\..*Done\./)
  assert.ok(button('Share'), said())
  // In the preview, the server stops it, because it was shown with that message.
  take('old')
  await render()
  await click('Share this decision')
  assert.match(said(), /Something changed since your preview\. Nothing was shared\./)
  assert.match(status(), /^1 message that you cited/)
})
test('sources of several accounts each say whose they are', async (t) => {
  const s = await kiln()
  s.rows.find((row) => row.rkey === 'now').repo = sam
  const now = { ...s.now, repo: sam }
  await form(t, s, { cites: [s.old, now] })
  assert.match(
    said(),
    /12 euros\.Shared from @leo\.invalid’s account\. Writer not recorded\.Take out.*costs 15\.Shared from @sam\.invalid’s account\. Writer not recorded\./,
  )
  assert.doesNotMatch(said(), /All shared/)
})
test('a preview for another choice that arrives late is not shown', async (t) => {
  const s = await kiln()
  const made = Promise.withResolvers()
  const wait = Promise.withResolvers()
  const run = async (request) => {
    const p = JSON.parse(JSON.stringify(await s.send(request)))
    made.resolve()
    await wait.promise
    return p
  }
  const { render } = await form(t, s, { cites: [s.now], run })
  await write(text)
  await press('Preview')
  await made.promise
  await render({ cites: [s.old, s.now] })
  assert(working())
  wait.resolve()
  await answered()
  assert(!button('Share'))
  assert.equal(document.querySelector('textarea').value, text)
  await click('Preview')
  assert.ok(button('Share'))
})
test('what went wrong is said, the text stays, and a new preview is one click away', async (t) => {
  const s = garden()
  await form(t, s)
  await write('token=test')
  await click('Preview')
  assert.match(said(), /looks like a password or key\. Nothing was shared\./)
  assert(!button('Preview again'))
  assert.equal(document.querySelector('textarea').value, 'token=test')
  await write(text)
  assert.doesNotMatch(said(), /password or key\./)
  // The same words would only fail again.
  await write('a'.repeat(5000))
  await click('Preview')
  assert.match(said(), /This is too long\. The limit is 4,096 characters/)
  assert(!button('Preview again'))
  assert.equal(document.querySelector('textarea').value.length, 5000)
  await write('So we wait [dsc1_0a0a0a0a…].')
  await click('Preview')
  assert.match(said(), /A citation in your text is cut short\..*Nothing was shared\./)
  assert(!button('Preview again'))
  assert.equal(document.querySelector('textarea').value, 'So we wait [dsc1_0a0a0a0a…].')
  await write(text)
  await click('Preview')
  await s.mention('pump', 3, 'The pump now waits by itself.')
  await click('Share this decision')
  assert.match(said(), /A later message arrived since your preview\. Nothing was shared\./)
  assert(!button('Share'))
  assert.equal(document.querySelector('textarea').value, text)
  await click('Preview again')
  assert.match(said(), /1 later message mentions/)
  s.after = () => {
    throw Error('Connection lost')
  }
  await click('Share this decision')
  assert.match(
    said(),
    /We can’t tell whether your decision was shared\. Look under Decisions first\./,
  )
  assert.doesNotMatch(said(), /Nothing was shared|sensitive/)
  assert.equal(document.querySelector('textarea').value, text)
  // It was. The same words find it, and nothing new is written.
  const count = s.rows.length
  await click('Preview')
  assert.match(said(), /This decision is already shared\. Nothing new was written\./)
  assert.ok(button('Open the decision'))
  assert.equal(s.rows.length, count)
})
test('a preview that failed shared nothing, and one for something else is not shown', async (t) => {
  const s = garden()
  const { render } = await form(t, s)
  await write(text)
  for (const run of [
    async () => {
      throw Error('sensitive details')
    },
    async (r) => ({ ...(await s.send(r)), writer: leo }),
    async (r) => {
      const p = await s.send(r)
      return { ...p, draft: { ...p.draft, text: 'Something else.' } }
    },
    async (r) => {
      const p = await s.send(r)
      return { ...p, sources: [p.sources[0], { ...p.sources[1], ref: s.home }] }
    },
  ]) {
    await render({ run })
    await click('Preview')
    assert.match(said(), /The preview could not be made\. Nothing was shared\. Try again\./)
    assert.doesNotMatch(said(), /sensitive/)
    assert(!button('Share'))
  }
})
test('the keyboard focus goes to what comes next', async (t) => {
  const s = garden()
  const field = () => document.querySelector('textarea')
  await form(t, s)
  await write('token=test')
  await click('Preview')
  assert(focused() === field())
  await write(text)
  await click('Preview')
  assert.match(focused().textContent, /^Nothing is shared until this preview is confirmed/)
  await click('Change the text')
  assert(focused() === field())
  await click('Preview')
  await s.mention('pump', 3, 'The pump now waits by itself.')
  await click('Share this decision')
  assert(focused() === button('Preview again'))
  await click('Preview again')
  // Not from where somebody put it meanwhile.
  const other = document.body.appendChild(document.createElement('button'))
  t.after(() => other.remove())
  s.before = () => other.focus()
  await click('Share this decision')
  assert(focused() === other)
})
test('after a share, the focus is on the result', async (t) => {
  const s = garden()
  await form(t, s)
  await write(text)
  await click('Preview')
  await click('Share this decision')
  assert.match(focused().textContent, /^Shared with 3 readers\. Nobody is notified\./)
})
test('a decision about a decision asks for what replaces it', async (t) => {
  const s = garden()
  s.rows[1].value.kind = 'decision'
  await form(t, s, { changing: true })
  assert.match(said(), /To change this decision, say what replaces it and why\./)
})
