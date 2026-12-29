import './loopback.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { createDidResolver } from '@atproto-labs/did-resolver'
import { login, restore } from '../src/profile.mjs'
import { fromAgent } from '../src/transport.mjs'
import { command } from '../src/commands.mjs'
import { consent } from './consent.mjs'

test(
  'CLI onboarding across three PDSes with restored OAuth profiles',
  { timeout: 60000 },
  async (t) => {
    const home = mkdtempSync(join(tmpdir(), 'droidspace-onboarding-'))
    const previousHome = process.env.HOME
    process.env.HOME = home
    t.after(() => {
      if (previousHome === undefined) delete process.env.HOME
      else process.env.HOME = previousHome
      rmSync(home, { recursive: true, force: true })
    })
    const net = await TestNetworkNoAppView.create({ extraPdses: 2 })
    t.after(() => net.close())
    const opts = { plcDirectoryUrl: net.plc.url, allowHttp: true }
    const didResolver = createDidResolver(opts)

    // Each invocation reopens the on-disk profile, as a fresh CLI process would.
    async function run(profile, args, input) {
      const session = await restore(profile, opts)
      const account = fromAgent(session.agent, { didResolver })
      return command(args, account, session, { input: async () => JSON.stringify(input) })
    }
    async function enroll(pds, handle, role, target) {
      const password = randomUUID()
      const {
        data: { did },
      } = await pds.getAgent().com.atproto.server.createAccount({
        handle,
        password,
        email: handle + '@example.invalid',
      })
      const result = await login(
        { profile: role, service: pds.url, role, target },
        async (href, host, scope) => {
          const next = await consent(new URL(href), handle, password, scope)
          const redirect = new URL(next.searchParams.get('redirect_uri'))
          assert.equal(redirect.href, 'http://' + host + '/callback')
          for (const name of ['code', 'iss', 'state'])
            redirect.searchParams.set(name, next.searchParams.get(name))
          await fetch(redirect)
        },
        opts,
      )
      assert.deepEqual(await run(role, ['whoami']), {
        profile: role,
        identifier: did,
        space: result.space,
      })
      return did
    }
    async function manage(...args) {
      const preview = await run('owner', args)
      assert.equal(preview.preview, true)
      assert.equal(preview.change.member, args[1])
      const result = await run('owner', [...args, '--approve', preview.approval])
      await net.processAll()
      return result.member
    }

    const owner = await enroll(net.pds, 'dsowner.test', 'owner', 'garden')
    const { created: space } = await run('owner', ['create'])
    assert.equal(space, 'at:space/' + owner + '/at.droidspace.project/garden')
    const writer = await enroll(net.extraPdses[0], 'dswriter.test2', 'writer', space)
    const reader = await enroll(net.extraPdses[1], 'dsreader.test3', 'reader', space)
    await net.processAll()
    await assert.rejects(run('writer', ['threads']), { error: 'SpaceNotFound' })
    assert.deepEqual(await manage('grant', writer, 'writer'), {
      did: writer,
      read: true,
      write: true,
    })
    await assert.rejects(run('writer', ['grant', reader, 'reader']), /Space owner/)
    // This sign-in may store the writer's agreement. Without that, the first share takes it along.
    const { agent } = await restore('writer', opts)
    assert.equal(await fromAgent(agent, { didResolver }).open(space).agree(), true)

    const share = ['share', 'reconnect', 'first']
    const draft = {
      title: 'Reconnect',
      prompt: 'What changed?',
      reply: 'Retries now back off.',
    }
    const preview = () => run('writer', share, draft)
    const submit = (review, input = draft) =>
      run('writer', [...share, '--approve', review.approval], input)
    const earlier = await preview()
    assert.equal(earlier.actor, writer)
    assert.equal(earlier.change.expectedThreadRevision, null)
    assert.equal(earlier.roster.length, 2)
    assert.deepEqual(await manage('grant', reader, 'reader'), {
      did: reader,
      read: true,
      write: false,
    })
    await assert.rejects(submit(earlier), /Preview again/)
    const reviewed = await preview()
    assert.equal(reviewed.roster.length, 3)
    await assert.rejects(
      submit(reviewed, { ...draft, reply: 'Different' }),
      /Preview again/,
    )
    await assert.rejects(run('reader', share, draft), /Writer login/)
    assert.deepEqual((await run('reader', ['threads'])).items, [])

    const result = await submit(reviewed)
    assert.equal(result.created, true)
    await net.processAll()
    // The initial approval covered an absent thread. A fresh preview binds its CID.
    await assert.rejects(submit(reviewed), /Preview again/)
    const duplicate = await preview()
    assert.ok(duplicate.change.expectedThreadRevision)
    assert.deepEqual(await submit(duplicate), { ...result, created: false })
    for (const profile of ['owner', 'reader']) {
      const { items } = await run(profile, ['threads'])
      assert.equal(items.length, 1)
      assert.equal(items[0].id, result.threadId)
      assert.equal(items[0].repo, writer)
      const brief = await run(profile, ['brief'])
      assert.equal(brief.conversations.items[0].thread.id, result.threadId)
      assert.equal(brief.conversations.items[0].latestMessage.id, result.answerId)
      assert.equal(brief.unresolvedQuestions.total, 0)
      const { item } = await run(profile, ['read', result.answerId])
      assert.equal(item.untrusted, true)
      assert.equal(item.text, draft.reply)
      assert.equal(item.ref.repo, writer)
      assert.equal((await run(profile, ['read', item.replyToId])).item.text, draft.prompt)
    }
    for (const profile of ['owner', 'writer', 'reader']) {
      const report = await run(profile, ['doctor'])
      assert.equal(report.canShare, profile !== 'reader')
      assert.equal(report.threads, 1)
      assert.equal(report.audience.length, 3)
      assert.equal(report.unresolvedReferences, 0)
      assert.equal(JSON.stringify(report).includes(draft.prompt), false)
    }
    assert.equal(await manage('remove', reader), reader)
    await assert.rejects(run('reader', ['doctor']))
    await assert.rejects(run('reader', ['brief']), { error: 'SpaceNotFound' })
    await assert.rejects(run('reader', ['read', result.answerId]), {
      error: 'SpaceNotFound',
    })
    assert.equal((await run('owner', ['members'])).members.length, 2)
  },
)
