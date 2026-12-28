// Agents shorten citations, or put dsc1_ before an ID. What a reader opens with one is what
// was meant, or nothing. What somebody publishes has whole citations only.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { walkthrough } from '../scripts/demo-trail.mjs'
import { dispatch } from '../src/dispatch.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { builtinLens, cite, recordId } from '../src/model.mjs'
import { collectionsFor } from '../src/namespace.mjs'
import { cutCitation, cutCitations } from '../src/recall.mjs'
import { isRefusal } from '../src/refusal.mjs'
import { forTools } from '../src/signpost.mjs'
import {
  conversation,
  everything,
  issue,
  limitedSpace,
  mapping,
  secret,
} from './limited.mjs'

const owner = 'did:web:project.example.org'
const [bob, eve] = ['bob', 'eve'].map((name) => `did:web:${name}.example.org`)
const space = `at:space/${owner}/at.droidspace.project/lab`
const start = 13

// A Space with an issue that has several passages, and a decision that has one.
async function lab({ choice = everything, rkey } = {}) {
  const s = limitedSpace(space, owner, [bob, eve])
  const install = async (document, what = choice) =>
    s.install(await s.offer(await s.lens(bob, document), [what]), what.id)
  await install(mapping())
  const { ref } = await s.record(bob, issue(), rkey)
  const { at: thread } = await s.say(owner, 'plan', { title: 'Night plans' })
  const text = 'Replace the old breaker.'
  const { id } = await s.say(owner, 'one', { thread, kind: 'decision', text })
  const run = (...args) => memoryCommand(s.project, space, args, [])
  const { item } = await run('memory', id)
  return { s, install, run, thread, id, ref, text, citation: item.passages[0].citation }
}
// Two citations that start alike, one from each. Anybody who can write can look for one.
function twins(a, b) {
  const seen = [new Map(), new Map()]
  for (let n = 0; n < 2 ** 19; n++)
    for (const [i, from] of [a, b].entries()) {
      const rkey = 'k' + n
      const head = from(rkey).slice(0, start)
      const other = seen[1 - i].get(head)
      if (other) return i ? [other, rkey] : [rkey, other]
      seen[i].set(head, rkey)
    }
  throw Error('No twins')
}
// The citation of a message under each key. Its CID depends only on what it says.
async function messages(s, repo, thread, text) {
  const value = { thread, kind: 'decision', text }
  await s.say(repo, 'probe', value)
  const { item } = await memoryCommand(
    s.project,
    space,
    [
      'memory',
      recordId({ space, repo, collection: collectionsFor(space)[1], rkey: 'probe' }),
    ],
    [],
  )
  const say = (rkey) => s.say(repo, rkey, value)
  const citation = (rkey) => {
    const ref = { ...item.ref, rkey }
    const passage = { field: 'decision', anchor: recordId(ref), text }
    return cite(ref, builtinLens('droidspace'), passage)
  }
  assert.equal(citation('probe'), item.passages[0].citation)
  return { say, citation }
}

test('a cut citation has at least 8 characters after dsc1_', () => {
  const whole = 'dsc1_' + '0123456789abcdef'.repeat(4)
  for (const cut of [
    whole.slice(0, 13),
    whole.slice(0, 68),
    whole.slice(0, 13) + '…',
    whole.slice(0, 13) + '...',
    whole.slice(0, 13) + '..',
    whole.slice(0, 13) + '…cdef',
    whole.slice(0, 13) + '...def',
  ]) {
    assert.equal(cutCitation(cut)(whole), true, cut)
    assert.equal(cutCitation(cut)(whole.replace('_0', '_1')), false, cut)
  }
  assert.equal(cutCitation(whole.slice(0, 13) + '…0000')(whole), false)
  for (const none of [
    ...[whole, whole + '0', whole + '…', whole.slice(0, 12), whole.slice(0, 9) + '…cdef'],
    ...[whole.slice(5, 20), 'dsc1_…', 'dsc1_CITATION', whole.slice(0, 13) + 'x', ''],
    // As many characters as a whole one has, and not one.
    whole.slice(0, 60) + '…' + whole.slice(-9),
  ])
    assert.equal(cutCitation(none), undefined, none)
  const [a, b] = [whole.slice(0, 13), whole.slice(0, 20) + '…cdef']
  assert.deepEqual(cutCitations(`[${a}…], (${b}) and ${a}, not ${whole} or dsc1_….`), [
    a,
    b,
  ])
  // Only its end is left. Dots alone are a placeholder, and so are words after them.
  const end = 'dsc1_…' + whole.slice(-8)
  assert.deepEqual(cutCitations(`See [${end}] or dsc1_...cde0.`), [end, 'dsc1_...cde0'])
  // Some words have no other letters than a to f.
  for (const word of ['decided', 'added', 'decade', 'effaced'])
    assert.deepEqual(cutCitations(`Write dsc1_…, dsc1_... or dsc1_...${word}.`), [], word)
  assert.deepEqual(cutCitations('dsc1_…abcdefab'), ['dsc1_…abcdefab'])
  assert.equal(cutCitation(end), undefined)
  // Too few or too many.
  assert.deepEqual(cutCitations(`dsc1_012… ${whole}0`), ['dsc1_012', whole + '0'])
})

test('a cut citation opens what the whole one opens, and the answer has the whole one', async () => {
  const { run, id, text, citation } = await lab()
  const forms = [
    citation.slice(0, start),
    citation.slice(0, 40),
    citation.slice(0, start) + '…',
    citation.slice(0, start) + '…' + citation.slice(-4),
    citation.slice(0, start) + '...' + citation.slice(-6),
  ]
  for (const cut of forms) {
    const { corrected, ...quoted } = await run('quote', cut)
    assert.deepEqual(quoted, await run('quote', citation), cut)
    assert.deepEqual(corrected.citations, { [cut]: citation })
    assert.match(corrected.about, /cut short.* only one .*check .* right words.*Cite only/)
    // It stands right after the words, before anything that a display may cut off.
    assert.deepEqual(Object.keys(await run('quote', cut)).slice(0, 3), [
      'untrusted',
      'passage',
      'corrected',
    ])
    for (const op of ['memory', 'conversation']) {
      const { corrected, ...opened } = await run(op, cut)
      assert.deepEqual(opened, await run(op, citation), op)
      assert.deepEqual(corrected.citations, { [cut]: citation })
    }
  }
  assert.equal((await run('quote', citation)).corrected, undefined)
  // Several, some of them the same.
  const [body] = (await run('search', 'midnight')).matches
  const { items, corrected, showing } = await run(
    'quote',
    forms[0],
    citation,
    body.citation,
  )
  assert.deepEqual(
    items.map((item) => item.passage.citation),
    [citation, body.citation],
  )
  assert.match(showing, /^Shows 2 citations/)
  assert.deepEqual(corrected.citations, { [forms[0]]: citation })
  assert.deepEqual((await run('memory', forms[0], body.id)).items.length, 2)
  // A search says so too.
  const { note } = await run('search', forms[3])
  assert(
    note.endsWith(
      `Only ${citation} fits here, so open it with: droidspace quote ${citation}`,
    ),
  )
  assert.equal((await run('memory', id)).item.passages[0].text, text)
})

test('a start that fits nothing opens nothing', async () => {
  const { run, citation } = await lab()
  const none = citation.slice(0, start) + '…' + (citation.endsWith('0') ? '1' : '0')
  for (const op of ['quote', 'memory', 'conversation'])
    await assert.rejects(run(op, none), (error) => {
      assert.match(
        error.message,
        /is cut short, and no citation here fits\. Copy the whole/,
      )
      return isRefusal(error)
    })
  const { items, missing } = await run('quote', none, citation)
  assert.equal(items.length, 1)
  assert.deepEqual(missing.citations, [none])
  assert.match(missing.about, /no citation here fits/)
  // Too short to say anything.
  const short = citation.slice(0, 12)
  await assert.rejects(run('quote', short), /isn't a whole citation\. It has 7 of 64/)
  await assert.rejects(run('memory', short), /isn't a whole citation\. It has 7 of 64/)
})

const refusedAsSeveral = async (run, cut) => {
  for (const op of ['quote', 'memory', 'conversation'])
    await assert.rejects(run(op, cut), (error) => {
      assert.match(error.message, /is cut short, and more than one citation here fits\./)
      return isRefusal(error)
    })
  assert.doesNotMatch((await run('search', cut)).note, /Only dsc1_/)
}
test('a second record with the same start stops the start, and takes over nothing', async () => {
  const { s, run, thread } = await lab()
  const ours = await messages(s, bob, thread, 'Keep the north vents shut.')
  const theirs = await messages(s, eve, thread, 'Open the north vents.')
  const [our, their] = twins(ours.citation, theirs.citation)
  await ours.say(our)
  const cut = ours.citation(our).slice(0, start)
  assert.equal((await run('quote', cut)).passage.text, 'Keep the north vents shut.')
  await theirs.say(their)
  await refusedAsSeveral(run, cut)
  // A few more characters, or its end, tell them apart.
  const longer = [ours.citation(our).slice(0, 30), cut + '…' + ours.citation(our).slice(-6)]
  for (const start of [...longer, ours.citation(our)])
    assert.equal((await run('quote', start)).passage.text, 'Keep the north vents shut.')
  const { items, missing } = await run('quote', cut, ours.citation(our))
  assert.equal(items.length, 1)
  assert.match(missing.about, /more than one citation here fits/)
})
// The words are not shown, but the citation is good, so a start of it isn't free.
test('a start of what is held back leads to no other record', async () => {
  const probe = await lab()
  const held = (rkey) => {
    const ref = { ...probe.ref, rkey }
    return cite(ref, digest, { field: 'review', anchor: 'r1', text: secret })
  }
  const { item } = await probe.run('memory', recordId(probe.ref))
  const digest = item.lens
  assert.equal(
    held(probe.ref.rkey),
    item.passages.find((p) => p.field === 'review').citation,
  )
  const theirs = await messages(probe.s, eve, probe.thread, 'The review was fine.')
  const [our, their] = twins(held, theirs.citation)
  const { s, run } = await lab({ choice: conversation, rkey: our })
  const cut = held(our).slice(0, start)
  const { status, corrected } = await run('quote', cut)
  assert.deepEqual([status, corrected.citations], ['held-back', { [cut]: held(our) }])
  await s.say(eve, their, {
    thread: probe.thread,
    kind: 'decision',
    text: 'The review was fine.',
  })
  await refusedAsSeveral(run, cut)
  assert.equal((await run('quote', held(our))).status, 'held-back')
})
test('a start of what an earlier mapping read leads to no other record', async () => {
  const probe = await lab()
  const { item } = await probe.run('memory', recordId(probe.ref))
  const words = item.passages.find((p) => p.field === 'body')
  const old = (rkey) => cite({ ...probe.ref, rkey }, item.lens, words)
  assert.equal(old(probe.ref.rkey), words.citation)
  const theirs = await messages(probe.s, eve, probe.thread, 'It never stops.')
  const [our, their] = twins(old, theirs.citation)
  const { s, install, run } = await lab({ rkey: our })
  await install(mapping({ version: 2 }))
  const cut = old(our).slice(0, start)
  const { passage, earlierMapping } = await run('quote', cut)
  assert.deepEqual([passage.text, earlierMapping.version], [words.text, 1])
  await s.say(eve, their, {
    thread: probe.thread,
    kind: 'decision',
    text: 'It never stops.',
  })
  await refusedAsSeveral(run, cut)
  assert.equal((await run('quote', old(our))).passage.text, words.text)
})

test('a start opens nothing while the read lacks a writer', async () => {
  const { s, citation } = await lab()
  const project = {
    async snapshotWithCollections(...args) {
      const all = await s.project.snapshotWithCollections(...args)
      all.result.excluded = [{ repo: eve, reason: 'unavailable' }]
      all.result.omitted = 1
      return all
    },
  }
  const run = (...args) => memoryCommand(project, space, args, [])
  const cut = citation.slice(0, 20)
  for (const op of ['quote', 'memory', 'conversation'])
    await assert.rejects(run(op, cut), (error) => {
      assert.match(
        error.message,
        /^Everything by 1 writer is missing here.*is cut short, and nobody can tell which/,
      )
      assert(!error.message.includes(citation))
      // Another try can work.
      return !isRefusal(error)
    })
  assert.equal((await run('quote', citation)).passage.citation, citation)
  assert.doesNotMatch((await run('search', cut)).note, /Only dsc1_/)
})

test('an ID with dsc1_ before it gives the right citation back', async () => {
  const { run, id, ref, text, citation } = await lab()
  const wrong = 'dsc1_' + id
  const { passage, corrected } = await run('quote', wrong)
  assert.deepEqual([passage.text, passage.citation], [text, citation])
  assert.deepEqual(corrected.citations, { [wrong]: citation })
  assert.match(corrected.about, /^An ID of a record had dsc1_ before it/)
  assert.equal((await run('memory', wrong)).item.id, id)
  assert.equal((await run('conversation', wrong)).corrected.citations[wrong], citation)
  // An issue has several passages, and nobody can tell which one was meant.
  const several = 'dsc1_' + recordId(ref)
  await assert.rejects(run('quote', several), (error) => {
    assert(
      error.message.endsWith(`open the record with: droidspace memory ${recordId(ref)}`),
    )
    return isRefusal(error)
  })
  // The same words for an agent that has tools.
  const { message } = await run('quote', several).catch((error) => error)
  assert.match(
    forTools(message, { memory: 'resource' }),
    / the record with the tool resource\.$/,
  )
  const opened = await run('memory', several)
  assert.equal(opened.item.id, recordId(ref))
  assert.deepEqual(opened.corrected.citations, { [several]: null })
  assert.match(
    opened.corrected.about,
    /null stands for a record with more than one passage/,
  )
})

test('what somebody publishes needs whole citations', async () => {
  const { s, run: look, thread, id, ref, citation } = await lab()
  const project = {
    ...s.project,
    snapshot: async () => (await s.project.snapshotWithCollections([], () => [])).result,
  }
  const account = { did: owner, open: () => project }
  const session = { role: 'owner', space, identifier: owner, profile: 'test' }
  const run = (args, text) =>
    dispatch(args, account, session, {
      input: async () => text,
      lenses: async () => [],
      stateDir: '/nowhere',
    })
  const { threadId } = (await look('quote', citation)).resource
  const talk = threadId ?? recordId(thread)
  const cut = citation.slice(0, start)
  for (const [op, text, reason] of [
    ['decision', `So we wait [${cut}…].`, `Only ${citation} fits here`],
    ['handoff', `So we wait [${cut}].`, `Only ${citation} fits here`],
    ['decision', `So we wait [${cut}…0000].`, 'Copy the whole one'],
    // A whole one beside it doesn't make up for it.
    [
      'decision',
      `Wait [dsc1_…${citation.slice(-8)}], see ${citation}.`,
      'Copy the whole one',
    ],
    ['decision', `Wait [dsc1_00000000], see ${citation}.`, 'Copy the whole one'],
    ['decision', `So we wait [dsc1_${id}].`, `Put ${citation} in its place`],
    [
      'decision',
      `So we wait [dsc1_${recordId(ref)}].`,
      `droidspace memory ${recordId(ref)}`,
    ],
  ])
    await assert.rejects(run([op, talk], text), (error) => {
      assert(error.message.includes(reason), error.message)
      return isRefusal(error)
    })
  // Also if a whole one in the same text completes it, or if it is too short to open.
  for (const cut of [citation.slice(0, start), citation.slice(0, 7)])
    await assert.rejects(run(['decision', talk], `[${cut}…] is ${citation}.`), (error) => {
      assert.match(error.message, /has a citation that is cut short, "dsc1_/)
      return isRefusal(error)
    })
  // A placeholder is no citation, so only the whole one counts here.
  await assert.rejects(
    run(['decision', talk], `Write dsc1_… or dsc1_CITATION, not dsc1_${'0'.repeat(64)}.`),
    /Citation does not resolve: dsc1_0{64}/,
  )
})

// People quote cut citations when they talk about them. Only what others will rely on is strict.
test('each command for a record that stays refuses a cut citation, and talk goes through', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'cut-'))
  try {
    await walkthrough(async ({ lab }) => {
      const { space, people, signIn } = lab
      const as = async (person) => {
        const account = await signIn(person, 'writer')
        const session = { role: 'writer', space, identifier: account.did, profile: 'test' }
        return (args, text) =>
          dispatch(args, account, session, {
            input: async () => text,
            lenses: async () => [],
            stateDir: cwd,
            cwd,
          })
      }
      const run = await as(people.alice)
      const confirm = async (run, args, text) => {
        const { approval } = await run(args, text)
        return run([...args, '--approve', approval], text)
      }
      const [{ id: talk }] = (await run(['threads'])).items
      const [hit] = (await run(['search', 'keep listening for later changes'])).matches
      const cut = `They wrote [${hit.citation.slice(0, start)}…], see ${hit.citation}.`
      for (const args of [
        ['decision', talk],
        ['decision', talk, hit.messageId],
        ['alternative', talk],
        ['observation', talk, hit.messageId],
        ['handoff', talk],
      ])
        // At the approval too, whatever was approved.
        for (const rest of [[], ['--approve', 'a'.repeat(64)]])
          await assert.rejects(run([...args, ...rest], cut), (error) => {
            assert.match(error.message, /has a citation that is cut short, "dsc1_/, args[0])
            return isRefusal(error)
          })
      const question = await confirm(run, ['ask', talk, people.bob.did], cut)
      assert.equal(question.published, true)
      const answer = await confirm(await as(people.bob), ['reply', question.id], cut)
      assert.equal(answer.published, true)
      // What bb shares by itself takes the same way.
      const shared = JSON.stringify({ title: 'Pump', prompt: cut, reply: cut })
      const exchange = await confirm(run, ['share', 'pump', 'one'], shared)
      assert.equal(exchange.created, true)
    })
  } finally {
    rmSync(cwd, { recursive: true })
  }
})

test('a check of a draft names the whole citation, and compares the words with it', async () => {
  const { s, id, ref, citation } = await lab()
  const account = { did: owner, open: () => s.project }
  const session = { role: 'reader', space, identifier: owner, profile: 'test' }
  const check = async (text) =>
    (
      await dispatch(['check-draft'], account, session, {
        input: async () => text,
        lenses: async () => [],
      })
    ).problems.map(({ problem, use, about }) => [problem, use, about])
  const cut = citation.slice(0, start)
  for (const form of [cut, cut + '…', cut + '…' + citation.slice(-4)]) {
    const [first, ...more] = await check(`"Replace the old breaker" [${form}]`)
    assert.deepEqual([first.slice(0, 2), more], [['incomplete-citation', citation], []])
    assert.match(first[2], /Only the citation in use fits here/)
  }
  const wrong = await check(`"Replace the new breaker" [${cut}…]`)
  assert.deepEqual(
    wrong.map(([problem]) => problem),
    ['incomplete-citation', 'words-not-found'],
  )
  const [[, use, about]] = await check(`See [${cut}…${citation.endsWith('0') ? 1 : 0}].`)
  assert.equal(use, undefined)
  assert.match(about, /not a whole citation/)
  const byId = await check(`"Replace the new breaker" [dsc1_${id}]`)
  assert.deepEqual(
    byId.map((row) => row.slice(0, 2)),
    [
      ['unavailable-citation', citation],
      ['words-not-found', undefined],
    ],
  )
  const [[problem, none, why]] = await check(`See dsc1_${recordId(ref)}.`)
  assert.deepEqual([problem, none], ['unavailable-citation', undefined])
  assert.match(why, /See them with: droidspace memory [0-9a-f]{64}$/)
  // One that the text completes itself is no problem.
  assert.deepEqual(await check(`See ${cut}… below.\n\n- ${citation}`), [])
})
