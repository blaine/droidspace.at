// A decision shows its evidence: messages, or what an app shares, cited in its text.
import test from 'node:test'
import assert from 'node:assert/strict'
import { dispatch } from '../src/dispatch.mjs'
import { isRefusal } from '../src/refusal.mjs'
import { collection, everything, issue, mapping } from './limited.mjs'
import { withProject } from './trail-network.mjs'

const messages = 'at.droidspace.project.message'

test('a decision can cite an app record in its text', { timeout: 180000 }, async () => {
  await withProject(async (lab) => {
    const { space, people, settle } = lab
    const { alice, bob } = people
    const as = async (person, role) => {
      const account = await lab.signIn(person, role)
      const session = { role, space, identifier: account.did, profile: 'test' }
      const run = (args, input) =>
        dispatch(args, account, session, {
          input: async () => (typeof input === 'string' ? input : JSON.stringify(input)),
          lenses: async () => [],
        })
      const approve = async (args, input) => {
        const { approval } = await run(args, input)
        const sent = await run([...args, '--approve', approval], input)
        await settle()
        return sent
      }
      return { account, run, approve }
    }
    const provider = await as(bob, 'provider')
    const { ref: lens } = await provider.approve(['catalog', 'publish'], mapping())
    const names = { app: 'org.example.tracker.app', name: 'Tracker', summary: 'Issues.' }
    const offer = { ...names, version: 1, choices: [everything] }
    const { ref } = await provider.approve(['apps', 'offer', lens.rkey], offer)
    const manager = await as(alice, 'manager')
    const { ref: installed } = await manager.approve(
      ['apps', 'install', bob.did, ref.rkey, everything.id],
      '',
    )
    const worker = await as(bob, 'worker:' + collection)
    await worker.approve(['apps', 'capture', installed.cid], issue())

    const { account, run, approve } = await as(bob, 'writer')
    const [found] = (await run(['evidence', 'the breaker trips first'])).matches
    const text = `Replace the breaker. ${found.citation} says why.`

    // One command opens the conversation and shows what the decision rests on.
    const opening = ['decision', '--new', 'Turbine plans']
    const preview = await run(opening, text)
    assert.deepEqual(
      [preview.draft.kind, preview.opens.title, preview.draft.citations],
      ['decision', 'Turbine plans', undefined],
    )
    const [shown] = preview.evidence
    assert.deepEqual(
      [shown.status, shown.text, shown.title, shown.authorId],
      ['verified', 'The breaker trips first.', 'Turbine stops at night', 'U_bo'],
    )
    const first = await approve(opening, text)
    const again = await run(opening, text)
    assert.deepEqual([again.id, again.created], [first.id, false])

    // Then in that conversation. A message in the text is linked as well.
    const [spoken] = (await run(['memory', first.id])).item.passages
    const thread = first.threadId
    const both = `Order it today: ${found.citation}, after ${spoken.citation}`
    const second = await approve(['decision', thread], both)
    const { item } = await run(['read', second.id])
    assert.deepEqual([item.kind, item.citationIds], ['decision', [first.id]])
    const other = await approve(['alternative', thread], `Repair it: ${found.citation}`)
    const note = await approve(['decision', thread, other.id], 'Neither yet.')
    assert.equal((await run(['read', note.id])).item.kind, 'decision')

    // Nothing of an older reader's format changed.
    const { snapshot } = await account.open(space).snapshot()
    const said = snapshot.records.filter((r) => r.collection === messages)
    assert.equal(said.length, 4)
    const known = ['$type', 'createdAt', 'thread', 'kind', 'speaker', 'text', 'citations']
    for (const { value } of said) {
      assert.deepEqual(
        Object.keys(value).filter((k) => !known.includes(k)),
        [],
      )
      assert((value.citations ?? []).every((c) => c.collection === messages))
    }

    const wrong = 'dsc1_' + '0'.repeat(64)
    for (const [args, input, reason] of [
      [['decision', thread], 'Just do it.', /Cite at least one passage.*or give the ID/],
      [opening, 'Just do it.', /Cite at least one passage/],
      // One refusal names all that is missing.
      [opening, ' \n', /^The text is empty, and .*or give the ID.*search WORDS.*< FILE$/],
      [['decision', thread], '', /^The text is empty, and .*or give the ID.*< FILE$/],
      [['handoff', thread], '', /^The text is empty, and .*in the handoff text\..*< FILE$/],
      // The message is the source, so only the text is missing.
      [['decision', thread, first.id], '', /^The text is empty\. Pass the text.*< FILE$/],
      [['decision', thread], 'See ' + wrong, /does not resolve/],
      [['decision', thread, first.id], 'See ' + wrong, /does not resolve/],
      [['decision', '--new', ' '], text, /title/],
      [['decision'], text, /decision THREAD/],
    ])
      await assert.rejects(run(args, input), (error) => {
        assert.match(error.message, reason, args.join(' '))
        return isRefusal(error)
      })
    const reader = await as(bob, 'reader')
    await assert.rejects(reader.run(['decision', thread], text), /Writer login/)
    const { citedBy } = await run(['related', found.id])
    assert.equal(citedBy.total, 4)
  })
})
