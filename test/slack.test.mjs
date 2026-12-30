import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { slack, slackConnector } from '../src/slack.mjs'
import { evidence } from '../src/evidence.mjs'
import { loginTarget, profileTarget } from '../src/profile.mjs'
import {
  demo,
  slackFixture,
  slackRoot,
  slackReply,
  slackURL,
  paragraph,
  duplicate,
} from '../scripts/demo-sources.mjs'

const inspect = (options, link = slackURL, ...flags) =>
  slack(['inspect', link, ...flags], undefined, undefined, options)
test('inspect one reply by default, or the paginated thread by choice', async () => {
  const { options, reply, root, calls } = slackFixture()
  reply.attachments = [{ text: 'hidden' }]
  reply.files = [{ url_private: 'hidden' }]
  reply.blocks = [{ text: 'hidden' }]
  reply.edited = { ts: '1796126402.000001' }
  const { source, automaticSharing, untrusted } = await inspect(options)
  assert.equal(automaticSharing, false)
  assert.equal(untrusted, true)
  assert.deepEqual(source, {
    teamId: 'TEXAMPLE',
    channelId: 'CEXAMPLE',
    threadTs: slackRoot,
    messageTs: slackReply,
    capture: {
      wholeThread: false,
      messages: [
        {
          ts: slackReply,
          authorId: reply.user,
          text: reply.text,
          editedAt: reply.edited.ts,
        },
      ],
    },
  })
  assert.equal(calls.length, 3)
  root.text = reply.text
  const thread = (await inspect(options, slackURL, '--thread')).source
  assert.deepEqual(
    thread.capture.messages.map((m) => m.ts),
    [slackRoot, slackReply],
  )
  assert(thread.capture.wholeThread)
  const single = await inspect(
    options,
    slackURL.split('?')[0].replace(slackReply.replace('.', ''), slackRoot.replace('.', '')),
  )
  assert.equal(single.source.messageTs, slackRoot)
  assert.equal(calls.length, 8)
})
test('reply link without thread_ts still requires the selected reply in the returned thread', async () => {
  const { options, root, reply } = slackFixture()
  const permalink = slackURL.split('?')[0]
  const fetch = options.fetch
  options.fetch = (address, init) => {
    if (address.endsWith('auth.test')) return fetch(address, init)
    assert.equal(new URL(address).searchParams.get('ts'), slackReply)
    return Response.json({ ok: true, messages: [root, reply] })
  }
  const { source } = await inspect(options, permalink)
  assert.equal(source.threadTs, slackRoot)
  assert.deepEqual(
    source.capture.messages.map((m) => m.ts),
    [slackReply],
  )
  reply.ts = '1796126402.000001'
  await assert.rejects(inspect(options, permalink), /unavailable/)
})
test('CLI inspect requires only the source token, with no Space profile', () => {
  const read = spawnSync(
    process.execPath,
    ['bin/droidspace.mjs', 'slack', 'inspect', slackURL],
    { env: { PATH: process.env.PATH }, encoding: 'utf8' },
  )
  assert.equal(read.status, 1)
  assert.match(read.stderr, /SLACK_TOKEN/)
  assert.equal(read.stdout, '')
})
test('reject ambiguous links, mismatched workspaces and unsupported flags before reading messages', async () => {
  const { options, auth, calls } = slackFixture()
  for (const bad of [
    slackURL.replace('https', 'http'),
    slackURL.replace('.com/', '.com.example/'),
    slackURL + '&cid=CBAD',
    slackURL + '&thread_ts=' + slackRoot,
    slackURL.replace(slackRoot, 'yesterday'),
    slackURL.replace('example', 'user@example'),
  ])
    await assert.rejects(inspect(options, bad), /link/)
  await assert.rejects(inspect(options, slackURL, '--comments'), /Slack/)
  assert.equal(calls.length, 0)
  auth.url = 'https://other.slack.com'
  await assert.rejects(inspect(options), /workspace/)
  assert.equal(calls.length, 1)
})
test('reject unavailable, unthreaded, duplicated and incomplete results and bound API errors', async () => {
  const { options, root, reply } = slackFixture()
  const thread = () => inspect(options, slackURL, '--thread')
  root.reply_count = 9
  await assert.rejects(thread(), /count changed/)
  root.reply_count = 1
  reply.thread_ts = '1796126400.000002'
  await assert.rejects(thread(), /Incomplete/)
  reply.thread_ts = slackRoot
  reply.subtype = 'tombstone'
  await assert.rejects(thread(), /unavailable/)
  delete reply.subtype
  reply.ts = slackRoot
  await assert.rejects(thread(), /unavailable/)
  const original = options.fetch
  for (const response of [
    () => new Response('hidden', { status: 429 }),
    () => Response.json({ ok: false, error: 'hidden' }),
    () => Response.json({ ok: true, messages: [root], has_more: true }),
    () =>
      Response.json({
        ok: true,
        messages: [root],
        response_metadata: { next_cursor: 'cycle' },
      }),
    () => new Response('hidden'.repeat(350000)),
  ]) {
    options.fetch = (url, init) =>
      url.endsWith('auth.test') ? original(url, init) : response()
    await assert.rejects(
      thread(),
      (err) => /Slack/.test(err.message) && !err.message.includes('hidden'),
    )
  }
})
test(
  'one authorized scan links three sources, keeps independent revisions and respects revocation',
  { timeout: 360000 },
  async () => {
    await demo(
      async ({
        lab,
        reader,
        profile,
        chats,
        issues,
        discussion,
        chat,
        message,
        search,
      }) => {
        const { space, bob, admin, carol, settle } = lab
        const { options, auth, root, reply } = discussion
        const send = (...args) =>
          slack(args, chats, { space, identifier: bob, role: 'slack' }, options)
        const read = (...args) => slack(args, reader, profile, options)
        assert.throws(() => loginTarget(space, 'slack'))
        assert.throws(() =>
          profileTarget(space.replace('at.droidspace', 'app.getbb'), 'slack'),
        )
        assert.match(
          profileTarget(space, 'slack').scope,
          /collection=at\.droidspace\.source\.slack&action=read&action=create$/,
        )
        const reference = await send('reference', slackURL, message)
        assert(!reference.value.capture)
        assert(!JSON.stringify(reference.value).includes(reply.text))
        await assert.rejects(
          issues
            .open(space)
            .createAdditional(slackConnector.schema, 'denied', reference.value, () => true),
          { status: 403, error: 'ScopeMissingError' },
        )
        await assert.rejects(send('reference', slackURL, message, '--thread'), /Slack/)
        const ref = await send(
          'reference',
          slackURL,
          message,
          '--approve',
          reference.approval,
        )
        await settle()
        assert.equal((await read('list', ref.id)).items[0].mode, 'reference')
        const saved = search.matches.find((x) => x.id === chat)
        assert.equal(saved.ref.repo, bob)
        assert.equal(saved.authorId, reply.user)
        assert(saved.gitLinkIds.length)
        assert.deepEqual(
          search.matches
            .filter((m) => m.field === 'block')
            .map((m) => m.anchor)
            .sort(),
          [paragraph, duplicate],
        )
        const args = ['capture', slackURL, message, '--thread']
        const stale = await send(...args)
        reply.text = 'Changed after review.'
        await assert.rejects(send(...args, '--approve', stale.approval), /Review/)
        const review = await send(...args)
        const updated = await send(...args, '--approve', review.approval)
        await settle()
        assert.equal((await send(...args, '--approve', review.approval)).created, false)
        assert.equal(
          (await read('list', chat)).items[0].capture.messages[0].text,
          saved.text,
        )
        assert.equal(
          (await read('list', updated.id)).items[0].capture.messages[0].text,
          root.text,
        )
        assert.equal(
          (await read('resolve', chat)).live.capture.messages[0].text,
          reply.text,
        )
        auth.team_id = 'TOTHER'
        await assert.rejects(read('resolve', chat), /workspace/)
        let scans = 0
        const before = discussion.calls.length
        const result = await evidence(
          {
            snapshotWithCollections: async (schemas) => {
              scans++
              assert.equal(schemas.length, 3)
              return lab.open().snapshotWithCollections(schemas)
            },
          },
          space,
          'DEMO-42',
        )
        assert.equal(scans, 1)
        assert.equal(discussion.calls.length, before)
        assert.equal(result.contexts[0].id, message)
        assert.equal(result.contexts[0].sources.find((s) => s.source === 'slack').total, 3)
        assert.equal(
          (await evidence(lab.open(), space, 'after changed')).matches[0].id,
          updated.id,
        )
        await admin.remove(carol)
        await settle()
        await assert.rejects(evidence(lab.open(), space, 'reconnect'), {
          error: 'SpaceNotFound',
        })
      },
    )
  },
)
