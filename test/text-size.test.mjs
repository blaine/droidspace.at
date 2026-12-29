// A message holds only so much. Whoever writes more has to hear how much is too much, before
// anything is read or sent.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { dispatch, exitCode, refused, statusOf } from '../src/dispatch.mjs'
import { checkDraft } from '../src/draft.mjs'
import { reconstruct } from '../src/model.mjs'
import { refuseTooLong } from '../src/text-size.mjs'
import { walkthrough } from '../scripts/demo-trail.mjs'

const most = 'and one message can have at most 4,096 characters and 16,384 bytes.'
// One character for people, and 11 bytes.
const farmer = '👩‍🌾'
const wide = (bytes) => farmer.repeat(bytes / 11) + 'a'.repeat(bytes % 11)
const fits = ['a'.repeat(4096), 'é'.repeat(4096), wide(16384)]
const long = [
  ['a'.repeat(4097), 'has 4,097 characters, ' + most],
  // People count without the last line break, and the record has it.
  ['a'.repeat(4096) + '\n', 'has 4,097 characters, ' + most],
  [wide(16385), 'has 16,385 bytes, ' + most],
  ['é'.repeat(9000), 'has 9,000 characters and 18,000 bytes, ' + most],
]

test('the limits are those of a record, and the refusal has the numbers', () => {
  const space = 'at:space/did:web:owner.invalid/at.droidspace.project/garden'
  const repo = 'did:web:owner.invalid'
  const at = (name) => ({ repo, collection: 'at.droidspace.project.' + name, rkey: 'a' })
  const createdAt = '2026-01-01T00:00:00.000Z'
  const record = (text) => {
    const thread = { space, ...at('thread') }
    const value = { $type: at('message').collection, thread, text, createdAt }
    return reconstruct({
      space,
      records: [
        { ...at('message'), value: { ...value, kind: 'question', speaker: 'user' } },
      ],
    })
  }
  for (const text of fits) {
    record(text)
    refuseTooLong({ 'the text': text })
  }
  for (const [text, said] of long) {
    assert.throws(() => record(text), /Invalid project record/)
    assert.throws(
      () => refuseTooLong({ 'the text': text }),
      (error) => error.message === 'Nothing was shared, because the text ' + said,
    )
  }
  assert.throws(
    () => refuseTooLong({ 'the prompt': long[0][0], 'the reply': wide(16385) }),
    /because the prompt has 4,097 characters and the reply has 16,385 bytes, and one/,
  )
})

test('a text that is too long is refused before any record is read', async () => {
  const space = 'at:space/did:web:owner.invalid/at.droidspace.project/garden'
  const did = 'did:web:owner.invalid'
  const account = {
    did,
    open: () => ({
      snapshot: () => assert.fail('The Space was read'),
      // An exchange needs to know first who may write.
      members: async () => [{ did, read: true, write: true }],
    }),
  }
  const session = { role: 'writer', space, identifier: did, profile: 'test' }
  const run = (args, text) =>
    dispatch(args, account, session, {
      input: async () => text,
      lenses: async () => [],
      stateDir: tmpdir(),
      cwd: tmpdir(),
    })
  const id = 'a'.repeat(64)
  const exchange = (reply) => JSON.stringify({ title: 'Pump', prompt: 'Why?', reply })
  const citation = 'dsc1_' + id + ' '
  // Made here, so that no scanner takes this file for a leak.
  const secret = ' ghp_' + 'a1B2c3D4e5F6'.repeat(3)
  for (const [args, given = (text) => text] of [
    [['reply', id]],
    [['ask', id, did]],
    [['handoff', id]],
    [['handoff', '--new', 'Pump']],
    [['decision', id]],
    [['alternative', id]],
    [['share', 'pump', 'one'], exchange],
  ]) {
    const long = citation.padEnd(4097, 'a')
    await assert.rejects(
      run(args, given(long)),
      /^Error: Nothing was shared, because the \w+ has 4,097 characters/,
      args.join(' '),
    )
    // Whoever shortens it first could miss that it has a secret too.
    await assert.rejects(
      run(args, given(long + secret)),
      /^Error: Nothing was shared.* line 1 of /s,
      args.join(' '),
    )
  }
})

test('every way to share from the command line says how much is too much', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'text-size-'))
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
      const thread = (await run(['threads'])).items[0].id
      const [hit] = (await run(['search', 'keep listening for later changes'])).matches
      const { citation, messageId: proof } = hit
      const bob = people.bob.did
      const upTo = (size) => (citation + ' ').padEnd(size, 'a')
      const no = async (run, args, text, said) => {
        // At the approval too, whatever was approved.
        for (const rest of [[], ['--approve', 'a'.repeat(64)]])
          await assert.rejects(run([...args, ...rest], text), (error) => {
            assert.equal(error.message, `Nothing was shared, because ${said}`)
            assert.equal(exitCode(error), 2)
            assert.equal(refused(error).refused, error.message)
            return true
          })
      }
      const said = 'the text has 4,097 characters, ' + most
      for (const args of [
        ['ask', thread, bob, proof],
        ['decision', thread],
        ['decision', '--new', 'Pump'],
        ['alternative', thread],
        ['observation', thread, proof],
        ['handoff', thread],
        ['handoff', '--new', 'Pump'],
      ]) {
        await no(run, args, upTo(4097), said)
        assert.equal((await run(args, upTo(4096))).preview, true, args.join(' '))
      }
      const ask = ['ask', thread, bob]
      const { approval } = await run(ask, 'Which one?')
      const question = await run([...ask, '--approve', approval], 'Which one?')
      const answers = await as(people.bob)
      await no(answers, ['reply', question.id], upTo(4097), said)

      const share = ['share', 'pump', 'one']
      const exchange = (parts) =>
        JSON.stringify({ title: 'Pump', prompt: 'Why?', reply: 'Air.', ...parts })
      for (const part of ['prompt', 'reply'])
        await no(
          run,
          share,
          exchange({ [part]: upTo(4097) }),
          `the ${part} has 4,097 characters, ${most}`,
        )
      const title = 'the title has 301 bytes, and a title can have at most 300.'
      await no(run, share, exchange({ title: 'a'.repeat(301) }), title)

      const draft = await run(['check-draft'], upTo(4097))
      assert.match(draft.tooLong, /^This text has 4,097 characters\. /)
      assert.equal(statusOf(draft), 0)
    })
  } finally {
    rmSync(cwd, { recursive: true })
  }
})

test('a check of a draft names its length only if no message can hold it', () => {
  const check = (text) => checkDraft(text, new Map())
  for (const text of fits) assert(!('tooLong' in check(text)))
  const found = check(long[0][0])
  assert.equal(
    found.tooLong,
    'This text has 4,097 characters. One message can have at most 4,096 characters and 16,384 bytes, so it would be refused as a handoff, a decision, a question or a reply. For anything else, ignore this.',
  )
  // It is no fault of a text that goes elsewhere. It stands where nobody can miss it.
  assert.equal(found.outcome, 'nothing-to-check')
  assert.deepEqual(found.problems, [])
  assert.deepEqual(Object.keys(found).slice(0, 2), ['outcome', 'tooLong'])
})
