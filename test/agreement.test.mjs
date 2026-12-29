// Nobody new shares without agreeing that it can stay readable. Whoever shared before goes on
// as before, and everybody can take their agreement back. On real servers, with invented
// accounts.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AgreementNeeded,
  agreementState,
  agreementText,
  askedKey,
  leads,
  rule,
  ruleBack,
  terms,
} from '../src/agreement.mjs'
import { dispatch, exitCode, explain, refused } from '../src/dispatch.mjs'
import { agreement, agreementKey, formerList, formerNote } from '../src/former.mjs'
import { bindProject } from '../src/client.mjs'
import { release } from '../src/catalog.mjs'
import { collectionsForType, namespace } from '../src/namespace.mjs'
import { profileTarget } from '../src/profile.mjs'
import { mayHaveWritten } from '../src/refusal.mjs'
import { rowPath } from '../src/room.mjs'
import { version, withApp } from './app-space.mjs'
import { listing } from './former-note.mjs'
import { collection, everything, mapping } from './limited.mjs'
import { withProject } from './trail-network.mjs'

const [threads, messages] = collectionsForType(namespace)
const all = ['create', 'update', 'delete']
const exchange = {
  title: 'Marigold order',
  prompt: 'Who pays for the marigolds?',
  reply: 'The nursery does.',
}
const share = (key) => ['share', key, key + '-turn']
const needed = (space) => (error) => {
  assert(error instanceof AgreementNeeded, explain(error))
  assert.equal(exitCode(error), 2)
  // An app shows this to its operator, so it has to be one line with both commands.
  const { refused: text, needs } = refused(error)
  assert.equal(needs, 'agreement')
  assert.match(text, /^Nothing was shared, because this account first has to agree to /)
  assert.match(text, /Only the person whose account this is can do that/)
  assert(text.includes(`login HTTPS_PDS ${space} agreement, and then droidspace`))
  return true
}
const stale = (error) => {
  assert.equal(exitCode(error), 2, explain(error))
  assert(!(error instanceof AgreementNeeded))
  return true
}

// People agree to exactly these words. If the meaning changes, `terms` has to rise. For any
// other change, ask first.
test('the text that people agree to stays the same', () => {
  assert.deepEqual(
    [terms, ...agreementText.split('\n\n')],
    [
      1,
      'If you are removed from this Space or made a reader, everything you shared here can stay readable, also what you shared before you agreed. Everyone who can read the Space can read it, also people who join later. The owner can hide it at that moment or later: all of it, not single items.',
      'You can take back single items at any time, which deletes them. You can also take back your agreement at any time. Both also work when you can no longer share here.',
      'If you take back your agreement while you can still share here, nothing disappears yet, but everything you shared is hidden once you can no longer share here. If you take it back after that, everything is hidden immediately. People can keep copies.',
    ],
  )
})

test('whether somebody has to agree comes from their own repository', () => {
  const rows = (...found) =>
    new Map(found.map((row) => [rowPath(row), { ...row, record: {} }]))
  const [agreed, asked] = [agreementKey, askedKey].map((rkey) => ({
    collection: agreement,
    rkey,
  }))
  const message = { collection: messages, rkey: 'a' }
  for (const [state, ...found] of [
    ['needed'],
    ['needed', asked],
    ['needed', asked, message],
    ['before', message],
    ['before', { collection, rkey: 'issue' }],
    // Also one that this version can't read. A later version may have written it.
    ['agreed', agreed],
    ['agreed', agreed, asked, message],
    ['agreed', agreed, message],
  ])
    assert.equal(agreementState(rows(...found)), state)
  assert.equal(leads.agree(1).match(/the item that/)?.length, 1)
  assert.match(leads.agree(12), /the 12 items that/)
  assert.equal(leads.agreed('2026-12-28T23:59:59.000Z').slice(-17), '28 December 2026:')
})

// A sign-in, and what its commands say. `wrap` is between the account and its own server.
const signedIn = (lab) => async (person, role, wrap) => {
  const account = await lab.signIn(person, role, wrap)
  // An older sign-in as a writer has less than the name of its role says.
  const { scope } = profileTarget(lab.space, role)
  const session = { role, scope, space: lab.space, identifier: account.did, profile: 'p' }
  const run = (args, input = exchange, with_ = session) =>
    dispatch(args, account, with_, {
      input: async () => (typeof input === 'string' ? input : JSON.stringify(input)),
      lenses: async () => [],
    })
  const approve = async (args, input) =>
    run([...args, '--approve', (await run(args, input)).approval], input)
  return { account, session, run, approve }
}
// Everything that this account has here, by its own server.
async function own({ account, session }) {
  const found = {}
  for await (const { ref, value } of account.open(session.space).ownPages())
    found[ref.collection.split('.').at(-1) + '/' + ref.rkey] = value
  return found
}
const lost = () => Error('The answer got lost')
const isWrite = (path) => path.includes('space.applyWrites')

test('the first share takes the agreement along', { timeout: 120000 }, async () => {
  const setup = { agrees: false }
  await withProject(
    async (lab) => {
      const { space, people } = lab
      const { bob, alice, carol } = people
      const as = signedIn(lab)
      // The answer to the first write gets lost, after the server has done it.
      let losing = true
      const writer = await as(bob, 'writer', (agent) => ({
        did: agent.did,
        async fetchHandler(path, init) {
          const answer = await agent.fetchHandler(path, init)
          if (!isWrite(path) || !losing) return answer
          losing = false
          throw lost()
        },
      }))
      const doctor = async (by) => (await by.run(['doctor'])).agreement
      assert.equal((await doctor(writer)).state, 'needed')
      assert.match((await doctor(writer)).about, /preview of your first share/)

      // Whoever can't store it is refused at the preview, also with an older sign-in.
      const { scope: _, ...session } = writer.session
      const older = (args) => writer.run(args, exchange, session)
      await assert.rejects(older(share('a')), needed(space))
      assert.match((await older(['doctor'])).agreement.about, /--profile agree login/)

      const preview = await writer.run(share('a'))
      const { lead, text, terms, rule: said } = preview.agreement
      assert.deepEqual([lead, text, terms, said], [leads.share, agreementText, 1, rule])
      assert.deepEqual(await own(writer), {})
      // An approval that doesn't cover the text is none.
      const { run } = writer
      const args = [...share('a'), '--approve']
      await assert.rejects(run([...args, '0'.repeat(64)]), stale)
      const done = await run([...args, preview.approval])
      assert.equal(done.created, true)
      const after = await own(writer)
      assert.deepEqual(Object.keys(after).sort(), [
        'agreement/after-removal',
        'agreement/asked',
        'message/a-turn:q',
        'message/a-turn:r',
        'thread/a',
      ])
      const { createdAt } = after['agreement/after-removal']
      const base = { $type: agreement, space, createdAt }
      assert.deepEqual(after['agreement/after-removal'], { ...base, terms: 1 })
      assert.deepEqual(after['agreement/asked'], base)
      assert.equal(new Date(createdAt).toISOString(), createdAt)
      // The person repeats it, because they may not have seen an answer.
      assert.deepEqual(await run([...args, preview.approval]), { ...done, created: false })
      assert.deepEqual(await own(writer), after)
      assert.equal((await doctor(writer)).state, 'agreed')

      // From now on, a preview is as it was, and so is the key of a record.
      const plain = await run(share('b'))
      assert(!('agreement' in plain))
      assert.notEqual(plain.approval, preview.approval)
      const words = 'The nursery pays.'
      const decision = ['decision', done.threadId, done.answerId]
      const once = await run(decision, words)
      const { ref } = await run([...decision, '--approve', once.approval], words)
      assert.equal(ref.rkey, 'review_' + once.approval)

      // Taking it back hides nothing yet, but nothing new can be shared.
      const taker = await as(bob, 'withdraw:agreement')
      const notYet = await taker.run(['withdraw', 'agreement'])
      assert.match(notYet.notice, /^If you take it back, nothing disappears now\./)
      // An agent has to ask here too, because this can hide everything later.
      assert.equal(notYet.rule, ruleBack)
      const list = await taker.run(['withdraw', 'list'])
      assert.equal(list.agreement.at, createdAt)
      assert.deepEqual([list.total.records, list.items.length], [4, 4])
      assert(!list.collections.some((row) => row.collection === agreement))
      const gone = await taker.approve(['withdraw', 'agreement'])
      assert.equal(gone.status, 'withdrawn')
      assert.match(gone.notice, /A small record stays/)
      const again = await taker.run(['withdraw', 'agreement'])
      assert.equal(again.status, 'nothing-left')
      assert.equal((await doctor(writer)).state, 'needed')
      assert('agreement/asked' in (await own(writer)))
      assert.equal(
        (await writer.run(['agree'])).about,
        "You took back your agreement. You can't share anything new here until you agree again.",
      )
      await assert.rejects(run([...share('b'), '--approve', plain.approval]), stale)
      const other = await run(decision, 'The nursery pays twice.')
      assert.equal(other.agreement.text, agreementText)
      // What is there already can be repeated. It writes nothing.
      assert.equal((await run(decision, words)).created, false)
      assert.equal((await run(share('a'))).agreement, undefined)
      const second = await run(
        [...decision, '--approve', other.approval],
        'The nursery pays twice.',
      )
      assert.notEqual(second.ref.rkey, 'review_' + other.approval)
      const now = await own(writer)
      assert.equal(now['agreement/asked'].createdAt, createdAt)
      assert.notEqual(now['agreement/after-removal'].createdAt, createdAt)

      // The owner of the Space is never asked, and somebody who only reads can't agree.
      const owner = await as(alice, 'writer')
      assert.equal((await doctor(owner)).state, 'not-asked')
      assert.equal((await owner.approve(share('c'))).created, true)
      const reader = await as(carol, 'reader')
      assert.match((await doctor(reader)).about, /^You can only read here/)
      const agreeing = await as(carol, 'agreement')
      await assert.rejects(agreeing.run(['agree']), /You can't share here now/)
    },
    'lab',
    setup,
  )
})

test('two devices agree at the same time', { timeout: 120000 }, async () => {
  await withProject(
    async (lab) => {
      const { bob } = lab.people
      const as = signedIn(lab)
      const other = await as(bob, 'agreement')
      let before = () => other.approve(['agree'])
      let writes = 0
      const writer = await as(bob, 'writer', (agent) => ({
        did: agent.did,
        async fetchHandler(path, init) {
          if (isWrite(path)) {
            writes++
            const first = before
            before = undefined
            await first?.()
          }
          return agent.fetchHandler(path, init)
        },
      }))
      const preview = await other.run(['agree'])
      assert.deepEqual([preview.lead, preview.items], [leads.agree(0), 0])
      assert(!('about' in preview))
      // The server refuses the first one as a whole. The second has only the exchange.
      assert.equal((await writer.approve(share('a'))).created, true)
      assert.equal(writes, 2)
      assert.equal(Object.keys(await own(writer)).length, 5)
      const there = await other.run(['agree', '--approve', preview.approval])
      assert.deepEqual([there.created, there.text], [false, agreementText])
      assert.match(there.lead, /^You agreed to this on /)
    },
    'lab',
    { agrees: false },
  )
})

test(
  'if the answer gets lost, nobody says that nothing was saved',
  { timeout: 120000 },
  async () => {
    await withProject(
      async (lab) => {
        const { bob } = lab.people
        let way = 'refused'
        let late
        const answers = []
        const { account } = await signedIn(lab)(bob, 'agreement', (agent) => ({
          did: agent.did,
          async fetchHandler(path, init) {
            if (way === 'offline') throw lost()
            if (!way || !isWrite(path)) return agent.fetchHandler(path, init)
            if (way === 'refused')
              return Response.json({ error: 'InvalidRequest' }, { status: 400 })
            if (way === 'late') {
              const send = () => agent.fetchHandler(path, init)
              if (!late) {
                late = send
                throw lost()
              }
              // The first one arrives only now, so the server refuses the second.
              for (const request of [late, send]) answers.push((await request()).clone())
              way = 'offline'
              return answers[1]
            }
            await agent.fetchHandler(path, init)
            way = 'offline'
            throw lost()
          },
        }))
        const project = account.open(lab.space)
        // This decides what bb says, see `agree` in plugin/server.ts.
        const agreeing = (may) =>
          assert.rejects(project.agree(), (error) => {
            assert.equal(mayHaveWritten(error), may, error.stack)
            return true
          })
        await agreeing(false)
        assert.equal((await project.ownAgreement()).state, 'needed')
        way = 'lost'
        await agreeing(true)
        way = undefined
        assert.equal((await project.ownAgreement()).state, 'agreed')
        assert.equal(await project.agree(), false)

        // The look for what is there fails too, and must not hide what happened before.
        await (
          await signedIn(lab)(bob, 'withdraw:agreement')
        ).approve(['withdraw', 'agreement'])
        assert.equal((await project.ownAgreement()).state, 'needed')
        way = 'late'
        await agreeing(true)
        assert.deepEqual(
          answers.map(({ status }) => status),
          [200, 400],
        )
        way = undefined
        assert.equal((await project.ownAgreement()).state, 'agreed')
      },
      'lab',
      { agrees: false },
    )
  },
)

test(
  'no command shares without it, and an app can still say that it stopped',
  {
    timeout: 240000,
  },
  async () => {
    await withApp(async ({ lab, as, provider, worker, capture, installation }) => {
      const { space } = lab
      const { bob } = lab.people
      const { schema } = release(space, JSON.stringify(mapping())).lens
      const writer = await as(bob, 'writer')
      const handoff = await as(bob, 'handoff')
      const linear = await as(bob, 'linear')
      const { threadId, answerId } = await writer.approve(share('a'), exchange)
      await capture(version(1))
      const decided = ['decision', threadId, answerId]
      const { citation: cite } = await writer.approve(decided, 'The nursery pays.')
      const names = ['withdraw:agreement', 'agreement']
      const [taker, agreeing] = await Promise.all(names.map((role) => as(bob, role)))
      await taker.approve(['withdraw', 'agreement'])
      const before = await own(writerOf(writer, space))

      const cid = await installation()
      const lens = (await provider.run(['catalog', 'list'])).releases[0]
      const offer = {
        app: 'org.example.other',
        name: 'Other',
        summary: 'Issues.',
        version: 1,
      }
      const preset = { ...offer, choices: [everything] }
      const refusing = [
        [handoff, ['handoff', threadId], `Done. ${cite}`],
        [linear, ['linear', 'reference', 'https://linear.app/x/issue/X-1/y', answerId]],
        [provider, ['catalog', 'publish'], mapping()],
        [provider, ['apps', 'offer', lens.digest], preset],
        [worker, ['apps', 'capture', cid], version(2)],
      ]
      for (const [by, args, input] of refusing)
        await assert.rejects(by.run(args, input), needed(space), args.join(' '))
      // Nor does the transport, whatever a program does around the commands.
      const project = writer.account.open(space)
      const row = {
        ...{ repo: bob.did, collection: threads, rkey: 'new' },
        value: { $type: threads, title: 'New', createdAt: '2026-01-01T00:00:00.000Z' },
      }
      await assert.rejects(
        project.publish([row], () => true),
        needed(space),
      )
      await assert.rejects(
        worker.account
          .open(space)
          .createAdditional(schema, 'around', version(2), () => true),
        needed(space),
      )
      // This is how bb shares what nobody has reviewed. It never agrees for anybody.
      const bb = bindProject(writer.account, space)
      const draft = { ...exchange, threadKey: 'auto', turnKey: 'auto:1' }
      assert.equal((await bb.history()).agreement, 'needed')
      await assert.rejects(
        bb.append(draft, async () => true),
        needed(space),
      )
      assert.deepEqual(await own(writerOf(writer, space)), before)
      const stop = { at: new Date().toISOString(), stopped: true }
      assert.equal((await worker.approve(['apps', 'report', cid], stop)).created, true)

      // One agreement is enough for all sign-ins of the account. It covers what is there.
      const preview = await agreeing.run(['agree'])
      // A conversation, three messages and an issue.
      assert.deepEqual([preview.items, preview.lead], [5, leads.agree(5)])
      const { created, notice } = await agreeing.approve(['agree'])
      assert.equal(created, true)
      assert.match(notice, /^You agreed\. That counts for all sign-ins of this account\./)
      assert.match(notice, /Log out with droidspace --profile .* logout\.$/)
      const after = Object.keys(await own(writerOf(writer, space)))
      await bb.append({ ...draft, turnKey: 'auto:2' }, async () => true)
      const added = Object.keys(await own(writerOf(writer, space))).filter(
        (key) => !after.includes(key),
      )
      // Only the new exchange, not the one that was refused before.
      assert.deepEqual(added.sort(), [
        'message/auto:2:q',
        'message/auto:2:r',
        'thread/auto',
      ])
      await worker.approve(['apps', 'capture', cid], version(2))
      assert.equal(
        (await handoff.run(['handoff', threadId], `Done. ${cite}`)).preview,
        true,
      )
    })
  },
)
const writerOf = ({ account }, space) => ({ account, session: { space } })

test('without access, taking it back hides everything', { timeout: 240000 }, async () => {
  await withApp(async ({ lab, as, capture, reader }) => {
    const { space, people, settle, admin } = lab
    const { alice, bob } = people
    const writer = await as(bob, 'writer')
    await writer.approve(share('a'), exchange)
    await capture(version(1))
    const refs = []
    for await (const { ref } of writer.account.open(space).ownPages()) refs.push(ref)
    const [notes, parts] = [
      await lab.app(formerNote, all, alice),
      await lab.app(formerList, all, alice),
    ]
    const keep = async () => {
      for (const { collection, rkey, record } of await listing(space, bob.did, refs))
        await (collection === formerNote ? notes : parts).putRecord(record, rkey)
    }
    const byBob = async () =>
      (await reader.run(['memory', '--all'])).items.filter((i) => i.ref.repo === bob.did)
    const [taker, agreeing] = await Promise.all(
      ['withdraw:agreement', 'agreement'].map((role) => as(bob, role)),
    )
    const active = await taker.run(['withdraw', 'agreement'])
    await admin.remove(bob.did)
    await keep()
    await settle()
    assert.equal((await byBob()).length, 4)

    // The review was of something that did less.
    const args = ['withdraw', 'agreement', '--approve']
    await assert.rejects(taker.run([...args, active.approval]), stale)
    const preview = await taker.run(['withdraw', 'agreement'])
    assert.match(
      preview.notice,
      /^If you do this, everything you shared here will be hidden from everyone\./,
    )
    assert.equal(preview.rule, ruleBack)
    // The owner uses Bob's mapping, but Bob can't see that any more.
    assert.deepEqual(preview.mappings, [collection])
    assert.match(
      preview.notice,
      /If the owner chose that, people will no longer be able to read those/,
    )
    const gone = await taker.run([...args, preview.approval])
    assert.equal(gone.status, 'withdrawn')
    await settle()
    assert.deepEqual(await byBob(), [])
    assert.match(
      (await taker.run(['withdraw', 'agreement'])).notice,
      /what you shared here is hidden/,
    )
    // Nothing was deleted, and agreeing now would change nothing.
    assert.equal(Object.keys(await own(writerOf(writer, space))).length, refs.length - 1)
    await assert.rejects(agreeing.run(['agree']), /You can't share here now/)
  })
})

test('whoever shared before anybody was asked goes on', { timeout: 120000 }, async () => {
  await withProject(
    async (lab) => {
      const { bob, carol } = lab.people
      const { admin, settle } = lab
      const as = signedIn(lab)
      const raw = await lab.app(threads, all, bob)
      const createdAt = '2026-01-01T00:00:00.000Z'
      await raw.createRecord({ $type: threads, title: 'Old', createdAt }, 'old')
      await settle()
      const writer = await as(bob, 'writer')
      const { agreement: about } = await writer.run(['doctor'])
      assert.equal(about.state, 'before')
      assert.match(about.about, /everything you shared here will be hidden/)
      const preview = await writer.run(share('a'))
      assert.equal(preview.agreement, undefined)
      await writer.approve(share('a'))
      assert(!Object.keys(await own(writer)).some((key) => key.startsWith('agreement')))
      // Bob can agree whenever Bob wants to, with this sign-in too.
      const offer = await writer.run(['agree'])
      assert.deepEqual([offer.items, offer.text], [4, agreementText])
      // What they would agree to doesn't say what holds for them until then.
      assert.equal(
        offer.about,
        "You haven't agreed to this. If you are removed or made a reader now, everything you shared here will be hidden.",
      )
      const fields = Object.keys(offer)
      assert.equal(fields.indexOf('about') + 1, fields.indexOf('lead'))
      await settle()
      await admin.remove(bob.did)
      await settle()
      const reader = await as(carol, 'reader')
      const { items: seen } = await reader.run(['memory', '--all'])
      assert.deepEqual(seen, [])
      const taker = await as(bob, 'withdraw:agreement')
      const { status, notice } = await taker.run(['withdraw', 'agreement'])
      assert.equal(status, 'nothing-left')
      assert.match(notice, /nothing to take back except single items/)
    },
    'lab',
    { agrees: false },
  )
})
