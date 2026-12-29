// Bob's records are hidden, and Bob gets write access back, on real servers. The next write by
// Bob brings all of them back, whatever it is. So nothing goes out before Bob has confirmed it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HiddenReturns, withChange, withShare } from '../src/coming-back.mjs'
import { dispatch, exitCode, refused } from '../src/dispatch.mjs'
import { agreement, agreementKey, formerList, formerNote } from '../src/former.mjs'
import { recordId } from '../src/model.mjs'
import { collectionsForType, namespace } from '../src/namespace.mjs'
import { version, withApp } from './app-space.mjs'
import { listing } from './former-note.mjs'
import { collection } from './limited.mjs'

const [, messages] = collectionsForType(namespace)
const all = ['create', 'update', 'delete']
const exchange = (n) => ({ title: 'Plan', prompt: `Question ${n}?`, reply: `Answer ${n}.` })
const returns = (state) => (error) => {
  assert(error instanceof HiddenReturns, String(error?.stack ?? error))
  assert.equal(error.returning.state, state)
  assert.equal(error.needs, 'returning')
  return true
}

// Bob has shared a conversation and an issue with an app. `found` is how many of Bob's records
// Carol can read, and `run` is a command by Bob with its own folder on this computer.
async function shared(app, work) {
  const { lab, as, capture } = app
  const { space, people, settle, admin } = lab
  const { bob, carol } = people
  const writer = await as(bob, 'writer')
  await writer.approve(['share', 'a', 'b'], exchange(1))
  await capture(version(1))
  await settle()
  const dir = mkdtempSync(join(tmpdir(), 'droidspace-back-'))
  const at = (person, role, account) => (args, input) =>
    dispatch(
      args,
      account,
      { role, space, identifier: person.did, profile: role },
      {
        input: async () => (typeof input === 'string' ? input : JSON.stringify(input)),
        lenses: async () => [],
        stateDir: join(dir, role.replaceAll(':', '-')),
      },
    )
  const found = async () => {
    const { items } = await app.reader.run(['memory', '--all'])
    return items.filter(({ ref }) => ref.repo === bob.did).length
  }
  const [run, worker] = [
    at(bob, 'writer', writer.account),
    at(bob, 'worker:' + collection, app.worker.account),
  ]
  const back = async () => {
    await admin.grant(bob.did, 'writer')
    await settle()
  }
  const more = { space, bob, carol, admin, settle, writer, found, run, worker, back, dir }
  try {
    assert.equal(await found(), 4)
    return await work({ ...app, ...more })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('nothing by somebody whose records are hidden goes out unconfirmed', async () => {
  await withApp((app) =>
    shared(app, async (s) => {
      const { space, bob, carol, admin, settle, writer, found, run, worker, back } = s
      const project = writer.account.open(space)
      assert.equal(await project.returning(), undefined)
      assert.equal((await project.snapshot()).returning, undefined)

      await admin.remove(bob.did)
      await settle()
      assert.equal(await found(), 0)
      // What the owner reads before the yes.
      const past = async (who) => (await admin.membersAnd(who.did)).past
      assert.deepEqual([await past(bob), await past(carol)], ['hidden', undefined])
      await back()
      assert.equal(await found(), 0)

      const { state, id } = await project.returning()
      assert.equal(state, 'hidden')
      assert.deepEqual((await project.snapshot()).returning, { state, id })
      // Only for the account itself.
      const theirs = await s.reader.account.open(space).snapshot()
      assert.equal(theirs.returning, undefined)

      // The core refuses whoever doesn't know of it, for every kind of write.
      const row = {
        ...{ repo: bob.did, collection: messages, rkey: 'new' },
        value: {
          ...{ $type: messages, speaker: 'user', text: 'New.', kind: 'exchange' },
          thread: {
            space,
            repo: bob.did,
            collection: messages.replace('message', 'thread'),
          },
          createdAt: '2026-01-02T00:00:00.000Z',
        },
      }
      row.value.thread.rkey = 'a'
      const yes = () => true
      const no = returns('hidden')
      await assert.rejects(project.publish([row], yes), no)
      await assert.rejects(project.publish([row], yes, { agrees: true }), no)
      await assert.rejects(project.publish([row], yes, { returns: 'f'.repeat(32) }), no)
      await assert.rejects(project.withdraw(messages, ['b:r'], yes), no)

      // An app that knows nothing of this approves whatever its own preview says.
      const issue = JSON.stringify(version(2))
      const capture = ['apps', 'capture', await s.installation()]
      const app = async () => {
        const { approval } = await worker(capture, issue)
        return worker([...capture, '--approve', approval], issue)
      }
      const report = { at: new Date().toISOString(), processed: 1, failed: 0, remaining: 0 }
      for (const work of [
        app,
        () => worker(['apps', 'list']),
        () => worker(['apps', 'report', capture[2]], JSON.stringify(report)),
      ])
        await assert.rejects(work, (error) => {
          no(error)
          assert.equal(exitCode(error), 2)
          const { refused: reason, needs } = refused(error)
          assert.equal(needs, 'returning')
          const command = `To go on: droidspace --profile worker:${collection} show-again`
          assert(reason.endsWith(command), reason)
          return true
        })
      await settle()
      assert.equal(await found(), 0)

      // Bob confirms for the app alone. That itself writes nothing.
      const asked = await worker(['show-again'])
      assert.equal(asked.preview, true)
      assert.deepEqual(asked.readers, [s.lab.alice, bob.did, carol.did].sort())
      const { confirmed } = await worker(['show-again', '--approve', asked.approval])
      assert.equal(confirmed, true)
      await settle()
      assert.equal(await found(), 0)
      const share = ['share', 'a', 'c']
      const first = await run(share, exchange(2))
      assert.equal(first.comesBack.about, withShare)
      assert.equal(Object.keys(first)[0], 'comesBack')
      // The approval as it was before doesn't count.
      const plain = first.approval.split('-')[0]
      await assert.rejects(run([...share, '--approve', plain], exchange(2)), no)

      // Somebody else can read it now, which is another question. Without them, the first
      // answer counts again.
      await admin.grant('did:web:dave.example', 'reader')
      await settle()
      await assert.rejects(app, no)
      await admin.remove('did:web:dave.example')
      await settle()
      await app()
      await settle()
      assert.equal(await found(), 5)
      assert.equal(await project.returning(), undefined)
      assert.equal((await worker(['show-again'])).waiting, false)
      // From here on, everything is as it always was.
      const next = await run(share, exchange(2))
      assert.equal(next.comesBack, undefined)
      await run([...share, '--approve', next.approval], exchange(2))
      await settle()
      assert.equal(await found(), 7)
    }),
  )
})

test('a person confirms with the approval of the change itself', async () => {
  await withApp((app) =>
    shared(app, async (s) => {
      const { space, bob, admin, settle, found, run, back } = s
      await admin.grant(bob.did, 'reader')
      await settle()
      await back()
      const taker = await s.as(bob, 'withdraw:agreement')
      const list = await taker.run(['withdraw', 'agreement'])
      assert.equal(list.comesBack.about, withChange)
      const share = ['share', 'a', 'c']
      const { approval } = await run(share, exchange(2))
      assert.match(approval, /^[0-9a-f]{64}-[0-9a-f]{32}$/)
      await run([...share, '--approve', approval], exchange(2))
      await settle()
      assert.equal(await found(), 6)
      assert.equal(await s.writer.account.open(space).returning(), undefined)
    }),
  )
})

// What the words tell the person to do, after a removal and as a reader.
for (const access of ['none', 'reader'])
  test(`taking back brings nothing back with the access ${access}`, async () => {
    await withApp((app) =>
      shared(app, async (s) => {
        const { space, bob, admin, settle, found, as } = s
        if (access === 'none') await admin.remove(bob.did)
        else await admin.grant(bob.did, 'reader')
        await settle()
        assert.equal(await found(), 0)
        const taker = await as(bob, 'withdraw:' + messages)
        const at = { space, repo: bob.did, collection: messages, rkey: 'b:r' }
        const item = await taker.run(['withdraw', recordId(at)])
        assert.equal(item.comesBack, undefined)
        await taker.approve(['withdraw', recordId(at)])
        const consent = await as(bob, 'withdraw:agreement')
        await consent.approve(['withdraw', 'agreement'])
        await settle()
        assert.equal(await found(), 0)
        const kinds = []
        for await (const { ref } of s.writer.account.open(space).ownPages())
          kinds.push(ref.collection + '/' + ref.rkey)
        assert(!kinds.includes(messages + '/b:r'))
        assert(!kinds.includes(agreement + '/' + agreementKey))
        // The rest still waits for the person.
        await admin.grant(bob.did, 'writer')
        await settle()
        assert.equal(await found(), 0)
        assert.equal((await s.writer.account.open(space).returning()).state, 'hidden')
        // The owner learns once nothing is left. `asks` is what Bob's own server is asked, and
        // `answers` is false while it says nothing.
        if (access === 'none') await admin.remove(bob.did)
        else await admin.grant(bob.did, 'reader')
        await settle()
        let answers = true
        const asks = []
        const fetch = (input, init) => {
          const url = decodeURIComponent(String(input?.url ?? input))
          if (!url.includes('listRecords')) return globalThis.fetch(input, init)
          asks.push(url)
          return answers ? globalThis.fetch(input, init) : new Promise(() => {})
        }
        const { alice, carol } = s.lab.people
        const owner = await s.lab.signIn(alice, 'owner', undefined, { fetch })
        const past = async (who) => (await owner.open(space).membersAnd(who.did)).past
        assert.equal(await past(bob), 'hidden')
        for await (const { ref } of s.writer.account.open(space).ownPages())
          if (ref.collection !== agreement)
            await (
              await s.lab.app(ref.collection, all, bob)
            ).deleteRecord(ref.collection, ref.rkey)
        await settle()
        assert.equal(await past(bob), undefined)
        assert.equal(asks.length, 2)
        // Without an answer it says what it said before, and soon.
        answers = false
        const start = Date.now()
        assert.equal(await past(bob), 'hidden')
        assert(Date.now() - start < 5000)
        // Nobody asks the server of somebody who never shared here.
        assert.equal(await past(carol), undefined)
        assert.equal(asks.length, 3)
        await admin.grant(bob.did, 'writer')
        await settle()
        assert.equal(await s.writer.account.open(space).returning(), undefined)
      }),
    )
  })

test('what the owner kept readable stops nothing, unless something isn’t on it', async () => {
  await withApp((app) =>
    shared(app, async (s) => {
      const { lab, space, bob, admin, settle, found, back, writer } = s
      const { alice } = lab.people
      const theirs = []
      for await (const { ref } of writer.account.open(space).ownPages()) theirs.push(ref)
      await admin.grant(bob.did, 'reader')
      const [notes, parts] = [
        await lab.app(formerNote, all, alice),
        await lab.app(formerList, all, alice),
      ]
      for (const { collection, rkey, record } of await listing(space, bob.did, theirs))
        await (collection === formerNote ? notes : parts).putRecord(record, rkey)
      await settle()
      assert.equal(await found(), 4)
      assert.equal((await admin.membersAnd(bob.did)).past, 'kept')
      await back()
      const project = writer.account.open(space)
      assert.equal(await project.returning(), undefined)
      // Without the agreement, nobody sees it any more.
      const agreeing = await lab.app(agreement, all, bob)
      const { body } = await agreeing.getRecord(agreement, agreementKey)
      await admin.grant(bob.did, 'reader')
      await settle()
      await agreeing.deleteRecord(agreement, agreementKey)
      await settle()
      assert.equal((await admin.membersAnd(bob.did)).past, 'hidden')
      await back()
      assert.equal((await project.returning()).state, 'hidden')
      await assert.rejects(project.agree(), returns('hidden'))
      const signedIn = await s.as(bob, 'agreement')
      assert.equal((await signedIn.run(['agree'])).comesBack.about, withChange)
      assert.equal(await found(), 0)
      await admin.grant(bob.did, 'reader')
      await agreeing.createRecord(body.value, agreementKey)
      await back()
      // The same agreement again, so readers see all of it, and nothing waits.
      assert.equal(await found(), 4)
      assert.equal(await project.returning(), undefined)
      // Something that the owner's list doesn't have. Bob's own server took it meanwhile.
      await admin.grant(bob.did, 'reader')
      const words = await lab.app(messages, all, bob)
      const { value } = (await words.getRecord(messages, 'b:r')).body
      await words.createRecord({ ...value, text: 'And one more thing.' }, 'more')
      await back()
      assert.equal(await found(), 4)
      assert.equal((await project.returning()).state, 'hidden')
      await assert.rejects(
        project.withdraw(messages, ['more'], () => true),
        returns('hidden'),
      )
    }),
  )
})

// The owner moved to another server, which doesn't know who was removed.
test('a removal that the server forgot is asked all the same', async (t) => {
  await withApp((app) =>
    shared(app, async (s) => {
      const { space, bob, admin, settle, found, back } = s
      await admin.remove(bob.did)
      await settle()
      await back()
      const fetch = async (input, init) => {
        const answer = await globalThis.fetch(input, init)
        if (!String(input?.url ?? input).includes('listWriters')) return answer
        const body = await answer.json()
        body.repos = body.repos.filter((entry) => !/repoRemoved$/.test(entry.$type))
        return Response.json(body, { status: answer.status })
      }
      const moved = await s.as(bob, 'writer', undefined, { fetch })
      const project = moved.account.open(space)
      // This looks like a first write that the server hasn't heard of yet, for some minutes.
      assert.equal(await project.returning(), undefined)
      // An hour later, only for the age of the last change: its commit can't be changed, because
      // the client verifies it, and sign-ins don't work with another clock.
      const now = Date.now
      t.mock.method(Date, 'now', () =>
        Error().stack.includes('justWritten') ? now() + 3600000 : now(),
      )
      const { state, id } = await project.returning()
      assert.equal(state, 'hidden')
      const real = await s.writer.account.open(space).returning()
      assert.notEqual(real.id, id)
      const share = ['share', 'a', 'c']
      await assert.rejects(
        project.withdraw(messages, ['b:r'], () => true),
        returns('hidden'),
      )
      const { approval, comesBack } = await moved.run(share, exchange(2))
      assert.equal(comesBack.about, withShare)
      await moved.run([...share, '--approve', approval], exchange(2))
      await settle()
      assert.equal(await found(), 6)
    }),
  )
})
