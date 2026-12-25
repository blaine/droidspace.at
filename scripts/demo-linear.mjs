// Only synthetic input, credentials and loopback accounts. The production
// CLI never loads this fixture or automatically approves a request.
import assert from 'node:assert/strict'
import { linear } from '../src/linear.mjs'
import { recordId, runAction } from '../src/collaboration.mjs'
import { walkthrough } from './demo-trail.mjs'

export const uuid = (n) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0')
const updatedAt = '2026-12-01T12:34:56.000Z'
export const data = {
  organization: { id: uuid(1) },
  issue: {
    id: uuid(2),
    identifier: 'DEMO-42',
    url: 'https://linear.app/example/issue/DEMO-42',
    title: 'Reconnect after a missed event',
    description: 'The view stays stale.',
    updatedAt,
    state: { id: uuid(3), name: 'Fixed', type: 'completed' },
    comments: {
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: uuid(4),
          body: 'Reproduced on reconnect.',
          updatedAt,
          user: { id: uuid(5) },
          parent: null,
        },
      ],
    },
  },
}

if (import.meta.main) {
  await walkthrough(async ({ lab, trace }) => {
    const writer = await lab.linearWriter()
    const { space, bob, carol } = lab
    const config = { space, identifier: bob, role: 'linear' }
    const source = structuredClone(data)
    const options = {
      env: { LINEAR_API_KEY: 'fixture' },
      fetch: async () => Response.json({ data: source }),
    }
    const target = recordId(trace.decision.ref)
    const reader = { did: carol, open: () => lab.open() }
    const profile = { space, identifier: carol, role: 'reader' }
    const save = async (mode) => {
      const args = [mode, source.issue.identifier, target]
      const review = await linear(args, writer, config, options)
      assert(review.preview)
      const result = await linear(
        [...args, '--approve', review.approval],
        writer,
        config,
        options,
      )
      await lab.settle()
      return result.id
    }
    const reference = await save('reference')
    const first = await save('capture')
    source.issue.state = { id: uuid(6), name: 'Reopened', type: 'started' }
    source.issue.updatedAt = '2026-12-02T12:34:56.000Z'
    const second = await save('capture')
    // Carol has no Linear credential. She reads only what Bob shared.
    const { items } = await linear(['list', source.issue.identifier], reader, profile, {
      env: {},
    })
    const find = (id) => items.find((item) => item.id === id)
    assert.equal(find(reference).capture, undefined)
    const earlier = find(first),
      later = find(second)
    assert.equal(earlier.messageId, later.messageId)
    const read = async (id) =>
      (
        await runAction(['read', id], {
          did: carol,
          space,
          state: () => lab.open().snapshot(),
        })
      ).item
    const decision = await read(later.messageId)
    const evidence = await read(decision.citationIds[1])
    const git = await read(later.gitLinkIds[0])
    assert.equal(git.oid, trace.changes[0].oid)
    const demo = {
      issue: later.identifier,
      title: later.capture.title,
      states: [earlier.capture.state.name, later.capture.state.name],
      evidence: evidence.text,
      decision: decision.text,
      commit: git.oid,
    }
    if (process.argv.includes('--json')) console.log(JSON.stringify(demo, null, 2))
    else
      console.log(
        [
          'Linear fixture · Disposable Space · Verified Git commit',
          demo.issue + '  ' + demo.title + '  (' + demo.states.join(' → ') + ')',
          'Evidence  ' + demo.evidence,
          'Decision  ' + demo.decision,
          'Commit  ' + demo.commit,
          'Carol read both observations from the Space without a Linear login.',
        ].join('\n'),
      )
  })
}
