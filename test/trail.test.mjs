import test from 'node:test'
import assert from 'node:assert/strict'
import { walkthrough } from '../scripts/demo-trail.mjs'
import { schemas, readTrail, documents, questions } from '../scripts/trail.mjs'
import { project } from '../src/wire.mjs'
import { snapshotCache } from '../src/cache.mjs'

test(
  'one evidence trail on three PDSes with independent OAuth clients',
  { timeout: 360000 },
  async (t) => {
    await walkthrough(
      async ({ lab, capture, issue, issues, captures, config, trace, create, link }) => {
        const { native, reader, open, admin, settle, app, bob, alice, carol } = lab
        const cache = snapshotCache()
        t.after(() => cache.clear())
        const client = open(cache)
        const read = (overrides = {}) => readTrail(client, { ...config, ...overrides })
        const unresolved = (result, reason) => {
          assert.deepEqual(result, { status: 'unresolved', reason, untrusted: true })
        }
        await t.test(
          'grants are enforced by the PDS, independent of client validation',
          async () => {
            for (const [writer, value] of [
              [native, issue],
              [reader, issue],
              [issues, capture],
              [captures, issue],
              [issues, link.value],
            ]) {
              await assert.rejects(writer.createRecord(value, 'denied'), {
                status: 403,
                error: 'ScopeMissingError',
              })
            }
            await assert.rejects(captures.deleteRecord(documents, 'log'), {
              status: 403,
              error: 'ScopeMissingError',
            })
          },
        )
        await t.test(
          'native projection stays isolated and the new reader preserves provenance',
          async () => {
            const state = await client.snapshot()
            assert.equal(state.snapshot.records.length, 5)
            assert(!state.omitted)
            await assert.rejects(
              client.snapshotWithCollections(project.collections),
              /distinct/,
            )
            await assert.rejects(
              client.snapshotWithCollections([...schemas, ...schemas]),
              /distinct/,
            )
            const mixed = await client.snapshotWithCollections(schemas)
            assert.equal(mixed.additional.length, 2)
            mixed.additional[0].value.title = 'untrusted mutation'
            assert.deepEqual(await read(), trace)
            assert.equal(trace.evidence.ref.repo, bob)
            assert.equal(trace.evidence.reportedAuthor, 'QA team')
            assert.equal(trace.question.ref.repo, bob)
            assert.equal(trace.decision.ref.repo, alice)
            assert.deepEqual(
              trace.conversation.discussion.map((m) => m.speaker),
              ['user', 'assistant'],
            )
            assert.equal(trace.omitted, 0)
          },
        )
        await t.test(
          'scope, pin, importer, repository and commit must all match',
          async () => {
            await assert.rejects(read({ space: config.space + '2' }), /scope/)
            await assert.rejects(read({ approvedReaders: [alice, bob] }), /audience/)
            unresolved(
              await read({ question: { ...config.question, repo: alice } }),
              'question unavailable or changed',
            )
            unresolved(
              await read({ question: { ...config.question, cid: trace.decision.ref.cid } }),
              'question unavailable or changed',
            )
            unresolved(await read({ importer: alice }), 'unexpected document source')
            unresolved(
              await read({ repository: config.repository + '2' }),
              'no exact Git link',
            )
            unresolved(
              await read({ commit: { status: 'verified', oid: '0'.repeat(40) } }),
              'no exact Git link',
            )
            unresolved(
              await read({ commit: { status: 'commit-unavailable' } }),
              'local commit unavailable',
            )
          },
        )
        await t.test('only the question source accepts or reopens it', async () => {
          const editor = await app(questions, ['update'])
          const original = await create(issues, issue, 'lifecycle')
          const revise = async (status, text) => {
            const { body } = await editor.putRecord(
              { ...issue, status, text },
              original.rkey,
            )
            await settle()
            return { ...original, cid: body.cid.toString() }
          }
          const accepted = await revise('accepted', issue.text)
          unresolved(await read({ question: original }), 'question unavailable or changed')
          const answer = await read({ question: accepted })
          assert.equal(answer.question.sourceStatus, 'accepted')
          const reopened = await revise('open', 'What if reconnect happens twice?')
          unresolved(await read({ question: accepted }), 'question unavailable or changed')
          const again = await read({ question: reopened })
          assert.equal(again.question.sourceStatus, 'open')
          assert.deepEqual(again.decision, answer.decision)
          assert.deepEqual(again.changes, answer.changes)
        })
        await t.test('a second native format works through the same reader', async () => {
          const alt = { ...capture, source: { ...capture.source, format: 'blocks' } }
          delete alt.markdown
          alt.blocks = [{ id: 'result', text: trace.evidence.text }]
          const document = await create(captures, alt, 'blocks')
          const passage = {
            ...issue.passage,
            document,
            source: alt.source,
            lens: 'blocks/1',
            anchor: 'result',
          }
          const question = await create(issues, { ...issue, passage }, 'blocks')
          await settle()
          const result = await read({ question })
          assert.equal(result.evidence.text, trace.evidence.text)
          assert.equal(result.evidence.lens, 'blocks/1')
          assert.deepEqual(result.changes, trace.changes)
        })
        await t.test(
          'invalid foreign rows are isolated and wrong passage pins never retarget',
          async () => {
            await create(issues, { $type: questions, text: 'malformed' }, 'broken')
            const wrong = []
            for (const patch of [
              { anchor: 'L1' },
              { lens: 'markdown-lines/2' },
              { digest: 'wrong' },
              { source: { ...capture.source, revision: 'r2' } },
            ]) {
              wrong.push(
                await create(
                  issues,
                  { ...issue, passage: { ...issue.passage, ...patch } },
                  'mismatch-' + wrong.length,
                ),
              )
            }
            const other = await create(
              issues,
              { ...issue, decision: { ...issue.decision, space: config.space + '2' } },
              'foreign',
            )
            await settle()
            for (const question of wrong)
              unresolved(await read({ question }), 'passage mismatch')
            unresolved(await read({ question: other }), 'decision unavailable or changed')
            assert.deepEqual(await read(), { ...trace, omitted: 1 })
          },
        )
        await t.test(
          'edits, deletion and late replay cannot substitute a byte-identical copy',
          async () => {
            const copy = await create(captures, capture, 'duplicate')
            assert.equal(copy.cid, issue.passage.document.cid)
            const maintenance = await app(documents, ['update', 'delete'])
            await maintenance.putRecord(
              {
                ...capture,
                markdown: 'Changed',
                source: { ...capture.source, revision: 'r2' },
              },
              'log',
            )
            await settle()
            unresolved(await read(), 'document unavailable or changed')
            await maintenance.deleteRecord(documents, 'log')
            await settle()
            // Replay the same old request against both the warm and a restarted reader.
            unresolved(await read(), 'document unavailable or changed')
            unresolved(await readTrail(open(), config), 'document unavailable or changed')
          },
        )
        await t.test(
          'writer demotion drops even cached claims, removal blocks the reader',
          async () => {
            await admin.grant(bob, 'reader')
            await settle()
            unresolved(await read(), 'question unavailable or changed')
            assert.equal(
              (await client.snapshotWithCollections(schemas)).additional.length,
              0,
            )
            await admin.remove(carol)
            await settle()
            await assert.rejects(readTrail(admin, config), /audience/)
            await assert.rejects(read(), { error: 'SpaceNotFound' })
            assert.equal(cache.size, 0)
            await assert.rejects(readTrail(open(), config), { error: 'SpaceNotFound' })
          },
        )
      },
    )
  },
)
