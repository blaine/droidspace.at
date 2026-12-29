// Exercise the real command handlers on a disposable three-server network.
// Only synthetic, fixed inputs may be approved programmatically in this demo.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { archive } from '../src/archive.mjs'
import { why } from '../src/why.mjs'
import { dispatch } from '../src/dispatch.mjs'
import { profileTarget } from '../src/profile.mjs'
import { network } from '../test/network.mjs'
import { withFix } from '../test/git.mjs'

console.log('Starting three local PDSes and a disposable Git repository…')
const net = await network()
const dir = mkdtempSync(join(tmpdir(), 'droidspace-demo-'))
const { alice, bob, carol } = net
const space = 'at:space/' + alice.did + '/at.droidspace.project/reconnect'
const repo = 'https://example.invalid/reconnect.git'
try {
  await withFix(async (cwd, oid) => {
    const act = (person, args, text = '') => {
      const role = person === alice ? 'owner' : person === bob ? 'writer' : 'reader'
      const { scope } = profileTarget(space, role)
      return dispatch(
        args,
        person,
        { space, identifier: person.did, role, scope },
        {
          cwd,
          stateDir: join(dir, person === alice ? 'a' : person === bob ? 'b' : 'c'),
          input: async () => text,
          lenses: async () => [],
        },
      )
    }
    async function publish(person, args, text) {
      const preview = await act(person, args, text)
      assert.equal(preview.preview, true)
      if (preview.agreement)
        console.log('Bob also agrees that it can stay readable after a removal.')
      const result = await act(person, [...args, '--approve', preview.approval], text)
      await net.processAll()
      return result
    }
    const create = await act(alice, ['create'])
    assert.equal(create.created, space)
    await publish(alice, ['grant', bob.did, 'writer'])
    console.log('1. Alice creates a private project. Bob joins from his own PDS.')
    const first = await publish(
      alice,
      ['share', 'investigation', 'first'],
      JSON.stringify({
        title: 'A stale view',
        prompt: 'Should we poll every five seconds?',
        reply: 'A dropped notification leaves the view stale until another change arrives.',
      }),
    )
    const prior = await act(bob, ['prior', 'dropped', 'notification'])
    assert.equal(prior.items[0].thread.id, first.threadId)
    const found = await act(bob, ['search', 'dropped', 'notification'])
    assert.equal(found.matches[0].id, first.answerId)
    console.log('2. Bob finds Alice’s evidence:', found.matches[0].text)
    const fix = await publish(
      bob,
      ['share', 'fix', 'first'],
      JSON.stringify({
        title: 'Recovering on reconnect',
        prompt: 'How should the client recover?',
        reply: 'Refresh the snapshot on reconnect. This avoids constant polling.',
      }),
    )
    const question = await publish(
      bob,
      ['ask', fix.threadId, alice.did, first.answerId],
      'Which fixture covers it?',
    )
    const [item] = (await act(alice, ['inbox'])).items
    assert.equal(item.id, question.id)
    const context = await act(alice, ['include', item.id, '--approve', item.approval])
    assert.equal(context.automaticSharing, false)
    assert.deepEqual((await act(alice, ['inbox'])).items, [])
    await publish(alice, ['reply', item.id, first.answerId], 'Use the reconnect fixture.')
    const [response] = (await act(bob, ['inbox'])).items
    assert.equal(response.replyToId, item.id)
    console.log('3. After review, Alice replies:', response.text)
    const chosen = await publish(
      bob,
      ['decision', fix.threadId, first.answerId, fix.answerId],
      'Refresh the snapshot on reconnect. This avoids constant polling.',
    )
    for (const [writer, thread] of [
      [alice, first],
      [bob, fix],
    ]) {
      await publish(writer, ['link', thread.threadId, repo, oid, thread.answerId])
    }
    console.log('4. Each writer links the same Git commit:', oid)
    await assert.rejects(act(carol, ['threads']))
    await publish(alice, ['grant', carol.did, 'reader'])
    const previous = await act(carol, ['threads-for', repo, oid])
    assert.deepEqual(
      previous.items.map((x) => x.id).sort(),
      [first.threadId, fix.threadId].sort(),
    )
    execFileSync('git', ['config', '--local', 'droidspace.repository', repo], {
      cwd,
      env: { PATH: process.env.PATH },
    })
    const config = { space, identifier: carol.did }
    const trace = await why(['--line', 'watch.mjs', '3', '--space'], carol, config, { cwd })
    assert.equal(trace.commit.oid, oid)
    assert.equal(trace.history.threads.length, 2)
    assert.equal(trace.history.decisions[0].id, chosen.id)
    const decision = await act(carol, ['read', chosen.id])
    assert.equal(decision.item.ref.repo, bob.did)
    assert.equal(
      (await act(carol, ['read', question.id])).item.citationIds[0],
      first.answerId,
    )
    console.log(
      '5. Carol joins later. Starting from Git she finds both conversations and the decision:',
    )
    console.log('  ', decision.item.text)
    const file = join(dir, 'history.json')
    const review = await archive(['export', file], carol, config)
    const saved = await archive(
      ['export', file, '--approve', review.approval],
      carol,
      config,
    )
    await publish(alice, ['remove', carol.did])
    await assert.rejects(act(carol, ['threads']))
    await assert.rejects(archive(['export', join(dir, 'new.json')], carol, config))
    const recovered = await archive(['reconstruct', file, '--sha256', saved.sha256])
    assert.equal(recovered.snapshot.records.length, review.records)
    assert.ok(
      recovered.snapshot.records.some(
        (r) => r.rkey === chosen.ref.rkey && r.repo === bob.did,
      ),
    )
    console.log(
      '6. Removal blocks fresh reads. Carol can still verify her approved local copy.',
    )
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
  await net.close()
}
console.log(
  'Demo complete. The temporary accounts, project, receipts and Git repository are gone.',
)
