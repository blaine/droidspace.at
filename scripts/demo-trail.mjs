// All approvals and changes here are for this disposable network only.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { collections, pin } from '../src/wire.mjs'
import { why } from '../src/why.mjs'
import { withProject } from '../test/trail-network.mjs'
import { withFix } from '../test/git.mjs'
import { checkAudience, digest, documents, questions, readTrail } from './trail.mjs'

const repository = 'https://example.invalid/reconnect.git'
const passage = 'A reconnect may follow a missed notification. Refresh the snapshot once.'
const [threads, messages, links] = collections

export async function walkthrough(check = async () => {}) {
  return withFix(async (cwd, oid) =>
    withProject(async (lab) => {
      const { space, admin, alice, bob, app, open, settle } = lab
      const issues = await app(questions)
      const captures = await app(documents)
      const at = (collection, rkey) => ({ space, repo: alice, collection, rkey })
      const thread = at(threads, 'watch')
      const observation = at(messages, 'result')
      const decision = at(messages, 'decision')
      const row = ({ collection, rkey }, minute, value) => ({
        repo: alice,
        collection,
        rkey,
        value: {
          $type: collection,
          createdAt: '2026-12-01T12:0' + minute + ':00.000Z',
          ...value,
        },
      })
      const prompt = at(messages, 'prompt')
      await admin.publish([
        row(thread, 0, { title: 'Recovery after a lost notification' }),
        row(prompt, 1, {
          thread,
          kind: 'exchange',
          speaker: 'user',
          text: 'Can we rely on change events alone?',
        }),
      ])
      const reviewed = async (value) => pin(value, (await admin.snapshot()).revisions)
      await admin.publish([
        row(
          observation,
          2,
          await reviewed({
            thread,
            kind: 'exchange',
            speaker: 'assistant',
            replyTo: prompt,
            text: 'Disconnecting during a write left the view stale until the next change.',
          }),
        ),
      ])
      await admin.publish([
        row(
          decision,
          3,
          await reviewed({
            thread,
            kind: 'decision',
            speaker: 'user',
            citations: [prompt, observation],
            text: 'Refresh once on reconnect and keep listening for later changes.',
          }),
        ),
      ])
      const {
        citations: [target],
      } = await reviewed({ citations: [decision] })
      const capture = {
        $type: documents,
        title: 'Reconnect test log',
        author: 'QA team',
        source: { format: 'markdown', id: 'test-log', revision: 'r1' },
        markdown: '# Recovery\n' + passage,
      }
      const create = async (agent, value, rkey) => {
        const { body } = await agent.createRecord(value, rkey)
        return {
          space,
          repo: agent.did,
          collection: value.$type,
          rkey,
          cid: body.cid.toString(),
        }
      }
      const approvedReaders = [alice, bob, lab.carol]
      checkAudience(await admin.members(), approvedReaders)
      const document = await create(captures, capture, 'log')
      const issue = {
        $type: questions,
        text: 'How do we recover if an update happens while offline?',
        status: 'open',
        decision: target,
        passage: {
          document,
          source: capture.source,
          lens: 'markdown-lines/1',
          anchor: 'L2',
          digest: digest(passage),
        },
      }
      const question = await create(issues, issue, 'reconnect')
      await settle()
      // Existing native clients must still be able to publish after both foreign writes.
      const link = row(at(links, 'fix'), 4, {
        thread,
        repository,
        oid,
        citations: [target],
      })
      await admin.publish([link])
      await settle()
      const { commit } = await why(['--line', 'watch.mjs', '3'], null, null, { cwd })
      assert.equal(commit.status, 'verified')
      assert.equal(commit.oid, oid)
      const config = { space, approvedReaders, question, importer: bob, repository, commit }
      const trace = await readTrail(open(), config)
      assert.equal(trace.status, 'linked', trace.reason)
      assert.equal(trace.evidence.text, passage)
      assert.equal(trace.question.sourceStatus, 'open')
      assert.equal(trace.decision.ref.cid, target.cid)
      assert.equal(trace.changes[0].oid, oid)
      await check({ lab, issues, captures, capture, issue, create, config, trace, link })
      return { trace, commit }
    }),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { trace, commit } = await walkthrough()
  if (process.argv.includes('--json'))
    console.log(JSON.stringify({ trace, commit }, null, 2))
  else {
    const { question, conversation, decision, evidence } = trace
    console.log(
      [
        'Reconnect lab · Synthetic data · Local OAuth',
        '',
        'Question (' + question.sourceStatus + ')  ' + question.text,
        'Conversation  ' + conversation.title,
        ...conversation.discussion.map((item) => '  ' + item.speaker + '  ' + item.text),
        'Decision  ' + decision.text,
        'Evidence  ' +
          evidence.title +
          ' · ' +
          evidence.source.revision +
          ' · ' +
          evidence.anchor,
        '  “' + evidence.text + '”',
        'Code  watch.mjs line ' +
          commit.line +
          ' · ' +
          commit.oid.slice(0, 12) +
          ' · ' +
          commit.subject,
        '',
        'The question references this decision. Its author still has it open.',
        'The disposable accounts, servers and Git repository have been removed.',
      ].join('\n'),
    )
  }
}
