// An answer that finds nothing for a reason that has nothing to do with the question has to
// say so, and give what does find it. Each test then uses exactly what the answer gives.
import test from 'node:test'
import assert from 'node:assert/strict'
import { dispatch, exitCode, explain } from '../src/dispatch.mjs'
import { recordId } from '../src/model.mjs'
import { filesFirst } from '../src/recall.mjs'
import { everything, issue, limitedSpace, mapping } from './limited.mjs'

const owner = 'did:web:owner.example'
const bob = 'did:web:bob.example'
const space = 'at:space/' + owner + '/at.droidspace.project/lab'

// A Space in which only an app has shared the issue DEMO-42.
async function lab() {
  const world = limitedSpace(space, owner, [bob])
  await world.install(
    await world.offer(await world.lens(bob, mapping()), [everything]),
    everything.id,
  )
  const url = 'https://tracker.example.org/DEMO-42'
  const { ref } = await world.record(bob, issue({ id: 'DEMO-42', url }))
  const { at: thread } = await world.say(owner, 'plan', { title: 'Night plans' })
  const said = { thread, kind: 'decision', text: 'Replace the old breaker.' }
  const { id: message } = await world.say(owner, 'one', said)
  const read = (schemas, discover = () => []) =>
    world.project.snapshotWithCollections(schemas, discover)
  const project = {
    snapshotWithCollections: read,
    snapshot: async () => (await read([])).result,
    members: async () => world.members,
  }
  const account = { did: owner, open: () => project }
  const session = { role: 'owner', space, identifier: owner, profile: 'test' }
  const run = (args, options = {}, role = 'owner') =>
    dispatch(args, account, { ...session, role }, { lenses: async () => [], ...options })
  const say = (rkey, text, more) =>
    world.say(owner, rkey, { thread, kind: 'decision', text, ...more })
  return { run, say, message, issueId: recordId(ref), world }
}
// The command at the end of a note, as a person would copy it.
const given = (note) => /with: droidspace ([^\n]+)$/.exec(note)[1].split(' ')

test('a connector says that its list lacks what an app shared, and how to find that', async () => {
  const { run, message, issueId } = await lab()
  for (const name of ['linear', 'slack', 'notion']) {
    const { total, note } = await run([name, 'list', 'DEMO-42'])
    assert.equal(total, 0)
    assert.match(note, new RegExp(`only what the built-in ${name} connector shared`))
    assert.deepEqual(given(note), ['search', 'DEMO-42'])
    assert.equal((await run(given(note))).matches[0].id, issueId)

    // Everything, one message, and words that a shell would change.
    const all = await run([name, 'list'])
    assert.deepEqual(given(all.note), ['memory'])
    assert((await run(given(all.note))).items.some((item) => item.id === issueId))
    const about = await run([name, 'list', message])
    assert.deepEqual(given(about.note), ['memory', message])
    assert.equal((await run(given(about.note))).item.id, message)
    const odd = await run([name, 'list', '$(id) it’s'])
    assert.deepEqual(given(odd.note), ['search', 'WORDS'])
  }
})

// In a check, agents followed a decision about another service, and changed the project's
// own files to match.
test('wherever a record is shown, the note says once what goes before it', async () => {
  const { run, say, message, issueId } = await lab()
  const cite = async (words) => (await run(['search', words])).matches[0].citation
  const [decision, comment] = [await cite('old breaker'), await cite('breaker trips')]
  await say('two', 'Agreed, because of ' + comment)
  const times = (answer) => JSON.stringify(answer).split(filesFirst).length - 1
  for (const [args, outcome] of [
    [['search', 'breaker'], 'match'],
    [['search', 'why does the breaker trip quietly'], 'partial'],
    [['evidence', 'breaker old lamp ladder kettle carpet window'], 'none'],
    [['search', comment], 'match'],
    [['memory', message]],
    [['memory', issueId]],
    [['memory', decision]],
    [['memory', message, issueId]],
    [['quote', comment]],
    [['quote', comment, decision]],
    [['read', message]],
  ]) {
    const answer = await run(args)
    assert.equal(answer.outcome, outcome, args.join(' '))
    assert.equal(times(answer), 1, args.join(' '))
    assert(answer.note.includes(filesFirst), args.join(' '))
  }
  // Nothing is shown, or only a list to choose from.
  for (const args of [
    ['search', 'zeppelin'],
    ['search', 'dsc1_' + '0'.repeat(64)],
    ['memory'],
    ['memory', '--kind', 'decision'],
  ])
    assert.equal(times(await run(args)), 0, args.join(' '))
  // What the note said before is still there.
  const leads = await run(['search', 'breaker old lamp ladder kettle carpet window'])
  assert.match(leads.note, /treat the question as unanswered\.$/)
  const citing = await run(['search', comment])
  assert.match(citing.note, /open a citation with: droidspace quote dsc1_[0-9a-f]{64}$/)
})

test('a search for a citation or an ID gives the command that opens it', async () => {
  const { run, say, issueId } = await lab()
  const { citation } = (await run(['search', 'breaker trips'])).matches[0]
  const opened = async (note) => {
    const { passage, item } = await run(given(note))
    return passage?.text ?? item.id
  }
  const words = 'The breaker trips first.'
  const alone = await run(['search', citation])
  assert.equal(alone.outcome, 'none')
  assert.equal(await opened(alone.note), words)
  assert.doesNotMatch(alone.note, /Try the words/)
  const asked = await run(['evidence', `What does [${citation}], say?`])
  assert.equal(asked.total, 0)
  assert.equal(await opened(asked.note), words)
  const byId = await run(['search', 'see ' + issueId])
  assert.equal(await opened(byId.note), issueId)
  // The hash of a file looks the same.
  const hash = 'c0ffee00'.repeat(8)
  const image = await run(['search', 'which image is ' + hash])
  assert.match(image.note, /If this is the ID of a record, open it with: droidspace memory/)
  await assert.rejects(run(['quote', hash]), /isn't a citation.*If it is the ID of a rec/)

  // Cut short, it leads to the one that fits. If none does, the command is there with what
  // is missing.
  const fits = await run(['search', citation.slice(0, 20)])
  assert.deepEqual(given(fits.note), ['quote', citation])
  const cut = await run(['search', 'dsc1_00000000'])
  assert.match(cut.note, /cut short.*64 characters after dsc1_/)
  assert.deepEqual(given(cut.note), ['quote', 'CITATION'])
  const start = await run(['search', issueId.slice(0, 10)])
  assert.match(start.note, /If this is the start of an ID.*64 characters/)
  assert.deepEqual(given(start.note), ['memory', 'ID'])

  // Messages that cite it are still found, and an ID still finds its record.
  const { id } = await say('two', 'Agreed, because of ' + citation)
  const citing = await run(['search', citation])
  assert.deepEqual([citing.outcome, citing.matches[0].id], ['match', id])
  assert.equal(await opened(citing.note), words)
  const found = await run(['search', issueId])
  assert.deepEqual([found.matches[0].id, found.note], [issueId, filesFirst])
  // Seven or 40 characters are a commit.
  const commits = ['3f9c2d1', '3f9c2d1e'.repeat(5)]
  for (const question of [
    'zeppelin',
    'decade 42',
    'facade',
    '20260101',
    'breaker',
    ...commits,
  ])
    assert.doesNotMatch(
      (await run(['search', question])).note ?? '',
      /droidspace/,
      question,
    )
})

test('what memory and quote cannot open is named, without the whole manual', async () => {
  const { run, issueId } = await lab()
  const { citation } = (await run(['search', 'breaker trips'])).matches[0]
  const refused = (...args) =>
    run(args).then(
      () => assert.fail('opened'),
      (error) => {
        assert.equal(exitCode(error), 2)
        assert(explain(error).length < 250, args.join(' '))
        return explain(error)
      },
    )
  const short = issueId.slice(0, 8)
  for (const args of [[short], [issueId, short], [short, '--cid', 'bafy'], [short + '…']])
    assert.match(
      await refused('memory', ...args),
      new RegExp(`"${short}…?" isn't a whole ID, which has 64 characters.* Copy it again`),
    )
  assert.deepEqual(given(await refused('memory', 'turbine')), ['search', 'turbine'])
  assert.deepEqual(given(await refused('memory', 'why', 'it’s so')), ['search', 'WORDS'])
  assert.match(await refused('memory', citation.slice(0, 12)), /7 of 64 characters after/)

  assert.deepEqual(given(await refused('quote', issueId)), ['memory', issueId])
  assert.match(await refused('quote', short), /isn't a citation, which has dsc1_ and 64/)
  // Arguments that fit no command still get the list of commands.
  for (const args of [['memory', '--what'], ['quote']])
    await assert.rejects(run(args), /^Error: Project memory/)
})

// A result has an ID and citations, and it is easy to take the wrong one.
test('a citation opens its record and its conversation, as the ID does', async () => {
  const { run, message, issueId, world } = await lab()
  const cited = async (words) => (await run(['search', words])).matches[0].citation
  const [issued, said] = [await cited('breaker trips'), await cited('old breaker')]
  assert.deepEqual(await run(['memory', issued]), await run(['memory', issueId]))
  assert.deepEqual(await run(['conversation', said]), await run(['conversation', message]))
  // One record is opened once, however it is named.
  const { items } = await run(['memory', issued, message, issueId])
  assert.deepEqual(
    items.map(({ item }) => item.id),
    [issueId, message],
  )
  // One of another Space opens nothing, and nothing else in its place.
  const foreign = 'dsc1_' + '0'.repeat(64)
  assert.deepEqual((await run(['memory', message, foreign])).missing.ids, [foreign])
  for (const args of [
    ['memory', foreign],
    ['memory', foreign, 'dsc1_' + '1'.repeat(64)],
    ['conversation', foreign],
  ])
    await assert.rejects(run(args), (error) => {
      assert.equal(exitCode(error), 2)
      assert.match(explain(error), /Citation unavailable.*of this Space.*ID of the record/)
      return true
    })
  // An earlier mapping made this one. The record opens as the present mapping reads it.
  await world.enable(await world.lens(bob, mapping({ version: 2 })))
  assert.deepEqual(await run(['memory', issued]), await run(['memory', issueId]))
})

// Reading every record with every earlier mapping takes seconds in a large Space.
test('citations that need an earlier mapping are looked for together', async () => {
  const { run, say, world } = await lab()
  const [{ citation }] = (await run(['search', 'breaker trips'])).matches
  for (const version of [2, 3])
    await world.enable(await world.lens(bob, mapping({ version })))
  // Each conversion looks at the format of the record first.
  let conversions = 0
  const row = await world.record(bob, issue({ id: 'DEMO-43' }))
  row.value = new Proxy(row.value, {
    getOwnPropertyDescriptor(target, key) {
      if (key === 'format') conversions++
      return Reflect.getOwnPropertyDescriptor(target, key)
    },
  })
  const cost = async (args) => {
    conversions = 0
    const value = await run(args)
    return { value, conversions }
  }
  const unknown = Array.from(
    { length: 12 },
    (_, n) => 'dsc1_' + String(n).padStart(64, '0'),
  )
  const few = await cost(['quote', citation, unknown[0]])
  assert.equal(few.value.items[0].earlierMapping.version, 1)
  assert(few.conversions > 1)
  const many = await cost(['quote', citation, ...unknown])
  assert.deepEqual(many.value.missing.citations, unknown)
  assert.equal(many.conversions, few.conversions)

  // A handoff is checked and written the same way.
  const text = (cited) => 'Result: ' + cited.join(' ')
  const { id: short } = await say('few', text(unknown.slice(0, 1)))
  const { id: long } = await say('many', text([citation, ...unknown]))
  const [one, all] = [
    await cost(['handoff', 'check', short]),
    await cost(['handoff', 'check', long]),
  ]
  assert.equal(all.value.evidence[0].status, 'verified')
  assert.equal(all.conversions, one.conversions)
})

// Whoever cites a decision could otherwise slow down every search that finds it.
test('a search looks for no earlier mapping because of a message beside a result', async () => {
  const { run, say, world } = await lab()
  for (const version of [2, 3])
    await world.enable(await world.lens(bob, mapping({ version })))
  let conversions = 0
  const row = await world.record(bob, issue({ id: 'DEMO-43' }))
  row.value = new Proxy(row.value, {
    getOwnPropertyDescriptor(target, key) {
      if (key === 'format') conversions++
      return Reflect.getOwnPropertyDescriptor(target, key)
    },
  })
  const search = async () => {
    conversions = 0
    const { matches } = await run(['search', 'old breaker'])
    return { hit: matches.find((m) => m.source === 'droidspace'), conversions }
  }
  const before = await search()
  const { ref } = before.hit
  const text = 'Not needed. dsc1_' + '0'.repeat(64)
  await say('two', text, { kind: 'observation', citations: [ref] })
  const after = await search()
  assert.equal(after.hit.followups.items[0].text, text)
  assert(before.conversions > 0)
  assert.equal(after.conversions, before.conversions)
})

test('an opened record names the accounts behind it on request only', async () => {
  const { run, say, message, issueId } = await lab()
  const { citation } = (await run(['search', 'breaker trips'])).matches[0]
  const { id } = await say('two', 'Ordered it. ' + citation)
  const asked = []
  const resolve = async (did) => {
    asked.push(did)
    if (did !== bob) throw Error('unreachable')
    return { did, handle: 'bob.example' }
  }
  const all = [
    ['memory', issueId],
    ['memory', issueId, message],
    ['quote', citation],
    // The accounts of what links to it count too.
    ['memory', id],
    ['read', message],
    ['conversation', message],
  ]
  // The server of somebody's domain would learn when a person read their record.
  const plain = []
  for (const args of all) plain.push(await run(args, { resolve }))
  assert.deepEqual(asked, [])
  for (const answer of plain) assert.equal(answer.names, undefined)
  for (const [n, [op, ...rest]] of all.entries())
    for (const args of [
      [op, ...rest, '--names'],
      [op, '--names', ...rest],
    ]) {
      asked.length = 0
      const { names, ...answer } = await run(args, { resolve })
      // The name is beside the answer, and changes nothing in it.
      assert.deepEqual(answer, plain[n])
      assert.equal(new Set(asked).size, asked.length)
      // Nobody else has a name that can be verified now, and it opens all the same.
      if (['read', 'conversation'].includes(op)) {
        assert.deepEqual([names, asked], [undefined, [owner]])
        continue
      }
      assert.deepEqual(names, { [bob]: '@bob.example' }, args.join(' '))
      assert.match(JSON.stringify(answer), new RegExp(`"sharedBy":"${bob}"`))
    }
})

test('every command that takes an ID says that one was cut short', async () => {
  const { run, message } = await lab()
  const { citation } = (await run(['search', 'breaker trips'])).matches[0]
  const refused = (args) =>
    run(args, { input: async () => 'Text.', stateDir: '/nowhere' }).then(
      () => assert.fail(args.join(' ')),
      (error) => {
        assert.equal(exitCode(error), 2, args.join(' '))
        return explain(error)
      },
    )
  const { threadId } = (await run(['read', message])).item
  const short = message.slice(0, 12)
  const whole = `"${short}" isn't a whole ID, which has 64 characters. Copy it again from the result.`
  for (const args of [
    ['read', short],
    ['related', short],
    ['commits', short],
    ['handoff', 'check', short],
    ['conversation', short],
    ['conversation', message, '--after', short],
    ['reply', short],
    ['decision', threadId, short],
    ['decision', short, message],
  ])
    assert.equal(await refused(args), whole, args.join(' '))
  for (const op of ['read', 'related', 'conversation'])
    assert.deepEqual(given(await refused([op, 'turbine'])), ['search', 'turbine'])
  for (const op of ['read', 'related'])
    assert.deepEqual(given(await refused([op, citation])), ['quote', citation])
  // A whole one that isn't there is something else.
  assert.match(await refused(['read', '0'.repeat(64)]), /^Record missing or wrong type/)
})

test('the title of a message is its first words, and says so if they are cut', async () => {
  const { run, say } = await lab()
  const start = 'We use the big breaker in the lab, and in the hall, '.repeat(3)
  const long = start + 'but not before the electrician has seen it, which nobody has done.'
  const whole = 'Keep the spare fuses in the drawer below the board. '
    .repeat(3)
    .slice(0, 140)
  await say('long', long)
  await say('whole', whole)
  const titleOf = (answer, text) => {
    const { items, matches = items } = answer
    return matches.find((row) => row.title.startsWith(text.slice(0, 40))).title
  }
  // Its words stand beside it here, so a mark is enough.
  const found = await run(['search', 'electrician'])
  assert.equal(titleOf(found, long), long.slice(0, 140) + '…')
  assert.equal(titleOf(await run(['search', 'fuses']), whole), whole)
  // Nothing stands beside it in the list.
  const list = await run(['memory'])
  assert.match(titleOf(list, long), /\w,?… \[cut off: open it before you rely on this\]$/)
  assert.equal(titleOf(list, whole), whole)
  assert(list.items.some((row) => row.title === 'Night plans'))
  // Never half of a character.
  const { id } = await say('odd', 'x'.repeat(139) + '😀'.repeat(60))
  assert.equal((await run(['memory', id])).item.title, 'x'.repeat(139) + '…')
})
