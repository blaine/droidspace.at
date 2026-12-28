import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { walkthrough } from '../scripts/demo-trail.mjs'
import { lexicons } from '@atproto/lex-space'
import { dispatch, exitCode, explain } from '../src/dispatch.mjs'
import { recordId } from '../src/collaboration.mjs'
import { isRefusal } from '../src/refusal.mjs'

test('a handoff publishes only citations that resolve, and a successor can check them', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'handoff-'))
  try {
    await walkthrough(async ({ lab, trace }) => {
      const { space, people, signIn, settle } = lab
      const as = async (person, role) => {
        const account = await signIn(person, role)
        const session = { role, space, identifier: person.did, profile: 'test' }
        return (args, text) =>
          dispatch(args, account, session, {
            input: async () => text,
            lenses: async () => [],
            stateDir,
          })
      }
      const writer = await as(people.bob, 'writer')
      const reader = await as(people.carol, 'reader')
      const [thread] = (await writer(['threads'])).items
      const [found] = (await writer(['evidence', 'keep listening for later changes']))
        .matches
      const text = (citation) =>
        [
          'Handoff: reconnect recovery',
          'Result: the client refreshes once after a reconnect.',
          'Evidence: ' + citation + ' is the decision.',
          'Open question: do we need a retry if that refresh fails?',
          'Next action: write a failing test for a refresh that errors.',
        ].join('\n')

      const wrong = 'dsc1_' + '0'.repeat(64)
      await assert.rejects(writer(['handoff', thread.id], text(wrong)), /does not resolve/)
      await assert.rejects(
        writer(['handoff', thread.id], 'Result: done.'),
        /Cite at least one/,
      )
      await assert.rejects(reader(['handoff', thread.id], text(found.citation)), /Writer/)

      const args = ['handoff', thread.id]
      const preview = await writer(args, text(found.citation))
      assert(preview.preview)
      assert.equal(preview.evidence[0].citation, found.citation)
      assert.equal(
        preview.evidence[0].text,
        'Refresh once on reconnect and keep listening for later changes.',
      )
      assert.equal(preview.evidence[0].writer, people.alice.did)
      assert(!('followups' in preview.evidence[0]))
      const sent = await writer(
        [...args, '--approve', preview.approval],
        text(found.citation),
      )
      await settle()

      const [hit] = (await reader(['evidence', 'refresh that errors'])).matches
      assert.equal(hit.id, sent.id)
      const checked = await reader(['handoff', 'check', hit.id])
      assert.equal(checked.writer, people.bob.did)
      assert.equal(checked.evidence[0].status, 'verified')
      assert.equal(checked.evidence[0].messageId, recordId(trace.decision.ref))
      assert.equal(checked.evidence[0].gitLinkIds.length, 1)
      // The handoff cites the decision too, so it is one of its followups.
      assert.deepEqual(checked.evidence[0].followups, {
        total: 1,
        items: [{ id: hit.id, cid: hit.ref.cid, kind: 'observation' }],
      })
      assert.equal(checked.text, text(found.citation))

      // A handoff written by other means can carry a citation that never resolved.
      const note = ['observation', thread.id, found.id]
      const plain = await writer(note, text(wrong))
      const other = await writer([...note, '--approve', plain.approval], text(wrong))
      await settle()
      const gap = await reader(['handoff', 'check', other.id])
      assert.deepEqual(gap.evidence, [
        { citation: wrong, status: 'unavailable-or-changed' },
      ])
      await assert.rejects(reader(['handoff', 'check', thread.id]), /message/)
    })
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('a handoff sign-in leaves a handoff in an existing conversation and nothing else', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'handoff-'))
  try {
    await walkthrough(async ({ lab }) => {
      const { space, people, signIn, settle } = lab
      const { bob, carol } = people
      const account = await signIn(bob, 'handoff')
      const as = (role) => (args, text) =>
        dispatch(
          args,
          account,
          { role, space, identifier: bob.did, profile: 'test' },
          {
            input: async () => (typeof text === 'string' ? text : JSON.stringify(text)),
            lenses: async () => [],
            stateDir,
          },
        )
      const agent = as('handoff')
      const { loginRole, canShare, next, threads } = await agent(['doctor'])
      assert.deepEqual([loginRole, canShare], ['handoff', false])
      assert.match(next, /droidspace handoff THREAD/)
      assert(threads)
      const [thread] = (await agent(['threads'])).items
      const [found] = (await agent(['evidence', 'keep listening for later changes']))
        .matches
      const text = 'Next action: write a failing test for ' + found.citation
      const before = (await agent(['memory'])).total

      const only = /can only leave a handoff in an existing conversation/
      const refused = [
        [['handoff', '--new', 'A conversation'], text],
        [['share', 'garden', 'turn-9'], { title: 'T', prompt: 'P', reply: 'R' }],
        [['link', thread.id, 'https://github.com/o/r', 'a'.repeat(40), found.id]],
        ...['decision', 'alternative', 'observation'].map((kind) => [
          [kind, thread.id, found.id],
          text,
        ]),
        [['ask', thread.id], text],
        [['reply', found.id], text],
      ]
      for (const [args, input] of refused)
        await assert.rejects(agent(args, input), (error) => {
          assert.match(error.message, only, args.join(' '))
          return isRefusal(error)
        })
      await assert.rejects(agent(['grant', carol.did, 'writer']), /Space owner/)
      await assert.rejects(agent(['apps', 'disconnect', 'org.example.note']), /manager/)

      const args = ['handoff', thread.id]
      const { approval } = await agent(args, text)
      const sent = await agent([...args, '--approve', approval], text)
      await settle()
      const checked = await agent(['handoff', 'check', sent.id])
      assert.equal(checked.evidence[0].status, 'verified')
      assert.equal((await agent(['memory'])).total, before + 1)

      // Without the command's own check, the server still refuses to open a
      // conversation. It does accept a decision, since that is a message too.
      const bypass = as('writer')
      const opening = ['handoff', '--new', 'A conversation']
      const wider = await bypass(opening, text)
      await assert.rejects(
        bypass([...opening, '--approve', wider.approval], text),
        (error) => !isRefusal(error),
      )
      const decision = ['decision', thread.id, found.id]
      const kind = await bypass(decision, 'Refresh twice.')
      await bypass([...decision, '--approve', kind.approval], 'Refresh twice.')
      await settle()
      const { items } = await agent(['memory'])
      assert.equal(items.filter((i) => i.title === 'A conversation').length, 0)
      assert(items.some((i) => i.kind === 'decision' && i.title === 'Refresh twice.'))
    })
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('a repeated handoff gives the one that is there, and writes nothing', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'handoff-'))
  try {
    await walkthrough(async ({ lab }) => {
      const { space, people, signIn, settle } = lab
      const as = async (person, role) => {
        const account = await signIn(person, role)
        const session = { role, space, identifier: person.did, profile: 'test' }
        return (args, text) =>
          dispatch(args, account, session, {
            input: async () => text,
            lenses: async () => [],
            stateDir,
          })
      }
      const writer = await as(people.bob, 'writer')
      const agent = await as(people.bob, 'handoff')
      const reader = await as(people.carol, 'reader')
      const [thread] = (await writer(['threads'])).items
      const [found] = (await writer(['evidence', 'keep listening for later changes']))
        .matches
      const text = 'Next action: write a failing test for ' + found.citation
      const total = async () => (await reader(['memory'])).total
      for (const [run, args] of [
        [agent, ['handoff', thread.id]],
        [writer, ['handoff', '--new', 'Reconnect again']],
      ]) {
        const { approval } = await run(args, text)
        const approved = [...args, '--approve', approval]
        const sent = await run(approved, text)
        assert.equal(sent.created, true)
        await settle()
        const before = await total()
        // After a lost answer, or when somebody asks for the same again.
        for (const again of [approved, args]) {
          const { notice, ...repeat } = await run(again, text)
          assert.deepEqual(repeat, { ...sent, created: false })
          assert.match(notice, /already published.*Nothing new was written/)
        }
        await settle()
        // Nobody has to open the record to cite it.
        const { passage, resource } = await reader(['quote', sent.citation])
        assert.deepEqual([passage.text, resource.id], [text, sent.id])
        assert.equal(await total(), before)
        assert.equal((await reader(['handoff', 'check', sent.id])).text, text)
        // Other words are another handoff, and not under the old approval.
        await assert.rejects(run(approved, text + ' Soon.'), isRefusal)
        assert((await run(args, text + ' Soon.')).preview)
      }

      // Withdrawn and wanted again. Its conversation is still there.
      const opening = ['handoff', '--new', 'Reconnect once more']
      const first = await writer(opening, text)
      const { id, threadId } = await writer([...opening, '--approve', first.approval], text)
      await settle()
      const taker = await as(people.bob, 'withdraw:at.droidspace.project.message')
      const { approval: removal } = await taker(['withdraw', id])
      await taker(['withdraw', id, '--approve', removal])
      await settle()
      const { approval } = await writer(opening, text)
      const back = await writer([...opening, '--approve', approval], text)
      assert.deepEqual([back.id, back.threadId, back.created], [id, threadId, true])
      await settle()

      // Something else can have the key, whether or not the Space shows it.
      const { create } = lexicons.com.atproto.space.applyWrites
      const collection = 'at.droidspace.project.message'
      const raw = await lab.app(collection)
      const message = {
        $type: collection,
        thread: {
          space,
          repo: thread.repo,
          collection: 'at.droidspace.project.thread',
          rkey: thread.key,
        },
        createdAt: '2026-01-01T00:00:00.000Z',
        speaker: 'user',
        kind: 'observation',
        text: 'Marmalade',
      }
      for (const [n, value] of [message, { ...message, speaker: undefined }].entries()) {
        const args = ['handoff', thread.id]
        const words = text + ' Part ' + n
        const { approval } = await agent(args, words)
        const rkey = 'review_' + approval
        const stored = JSON.parse(JSON.stringify(value))
        await raw.applyWrites(() => [create.$build({ collection, rkey, value: stored })])
        await settle()
        for (const again of [args, [...args, '--approve', approval]])
          await assert.rejects(agent(again, words), (error) => {
            assert.equal(exitCode(error), 2)
            assert.match(explain(error), /[Aa]nother record.*Nothing was written/)
            const id = recordId({ space, repo: people.bob.did, collection, rkey })
            assert(explain(error).includes(id))
            assert.doesNotMatch(explain(error), /marmalade|already published/i)
            return true
          })
      }
    })
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})
