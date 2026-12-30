// Every command that returns what a Space holds, after another client wrote words
// that the owner's choice excludes straight into its own repository.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatch } from '../src/dispatch.mjs'
import { isRefusal } from '../src/refusal.mjs'
import { reportKey } from '../src/apps.mjs'
import { recordId } from '../src/model.mjs'
import { appReport } from '../src/namespace.mjs'
import {
  collection,
  conversation,
  everything,
  issue,
  mapping,
  promised,
  reference,
  retitled,
  gossip,
  secret,
} from './limited.mjs'
import { withProject } from './trail-network.mjs'

const repository = 'https://example.org/team/turbine'
const words = /quagmire|falsified|invoice/i
const clean = (value, what) => assert.doesNotMatch(JSON.stringify(value), words, what)

test(
  'no command returns the words that a choice holds back',
  { timeout: 1200000 },
  async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'droidspace-limit-'))
    t.after(() => rmSync(cwd, { recursive: true, force: true }))
    const git = (...args) =>
      execFileSync('git', args, { cwd, encoding: 'utf8', input: '' }).trim()
    git('init', '--quiet', '--template=')
    const user = ['-c', 'user.name=Tester', '-c', 'user.email=test@example.invalid']
    const oid = git(...user, 'commit-tree', git('mktree'), '-m', 'Restart it')
    git('update-ref', 'HEAD', oid)
    git('config', '--local', 'droidspace.repository', repository)
    await withProject(async (lab) => {
      const { space, people, settle } = lab
      const as = async (person, role) => {
        const account = await lab.signIn(person, role)
        const session = { role, space, identifier: account.did, profile: 'test' }
        const run = (args, input) =>
          dispatch(args, account, session, {
            input: async () => (typeof input === 'string' ? input : JSON.stringify(input)),
            lenses: async () => [],
            stateDir: cwd,
            cwd,
          })
        const approve = async (args, input) => {
          const { approval } = await run(args, input)
          const result = await run([...args, '--approve', approval], input)
          await settle()
          return result
        }
        return { run, approve }
      }
      const { alice, bob, carol } = people
      const provider = await as(bob, 'provider')
      const worker = await as(bob, 'worker:' + collection)
      const writer = await as(bob, 'writer')
      const manager = await as(alice, 'manager')
      const reader = await as(carol, 'reader')

      const lens = (await provider.approve(['catalog', 'publish'], mapping())).ref
      const choices = [conversation, everything, promised, reference]
      const names = { app: 'org.example.tracker.app', name: 'Tracker', summary: 'Issues.' }
      const offer = { ...names, version: 1, choices }
      const offerArgs = ['apps', 'offer', lens.rkey]
      const wrong = { ...conversation, fields: ['source', 'reviews', 'title'] }
      await assert.rejects(
        provider.run(offerArgs, { ...offer, choices: [wrong] }),
        /mapping.*reviews, title/,
      )
      const { ref } = await provider.approve(offerArgs, offer)
      const install = (choice) => ['apps', 'install', bob.did, ref.rkey, choice]

      // What a decision and a commit lead to.
      const exchange = { title: 'Turbine', prompt: 'Why?', reply: 'The breaker trips.' }
      const { threadId, answerId } = await writer.approve(['share', 'a', 'b'], exchange)
      const note = ['decision', threadId, answerId]
      const { id: decision } = await writer.approve(note, 'Replace the breaker.')
      await writer.approve(['link', threadId, repository, oid, decision])
      const target = (await reader.run(['memory', decision])).item.ref
      const raw = await lab.app(collection)
      const bodies = [{ id: 'b1', text: 'Fixed in ' + oid, authorId: 'U_ada' }]
      const record = issue({ bodies, links: [{ target }] })
      await raw.createRecord(record, 'written-directly')
      await raw.createRecord(issue({ id: 'ISSUE-8', title: secret }), 'titled')
      await settle()

      // The review shows titles, before anything is readable.
      const first = await manager.run(install('conversation'))
      clean(first.existing, 'install review')
      assert.deepEqual(first.limit, { fields: conversation.fields })
      assert.match(first.notice, /source, body, comment/)
      assert.match(first.notice, /repositor/)
      assert.deepEqual([first.existing.total, first.existing.opens.total], [2, 2])
      const unlimited = await manager.run(install('promised'))
      assert.equal(unlimited.limit, null)
      assert.match(unlimited.notice, /can't hold/)

      // With a choice that allows it, a reader cites the review and hands it over.
      // Both issues have the same review, so each citation names its record.
      await manager.approve(install('everything'))
      const { items } = await reader.run(['memory'])
      const foreign = items.filter((i) => i.ref.collection === collection)
      assert.equal(foreign.length, 2)
      const reviewOf = async (rkey) => {
        const { id } = foreign.find((i) => i.ref.rkey === rkey)
        const { passages } = (await reader.run(['memory', id])).item
        const { text, citation } = passages.find((p) => p.field === 'review')
        assert.equal(text, secret)
        return { id, citation }
      }
      const hit = await reviewOf('written-directly')
      const { id } = hit
      // The title of the other one says the same, and goes too.
      const titled = await reviewOf('titled')
      const text = 'Result: check it. Next action: read ' + hit.citation
      const handoff = await writer.approve(['handoff', threadId], text)
      const wide = await manager.run(install('promised'))
      assert.equal(wide.existing.opens.total, 0)

      // The commit leads to the first issue, also without the handoff.
      const heldBack = { fields: ['review'], choice: 'conversation' }
      const why = async (...expected) => {
        await manager.approve(install('conversation'))
        const { linked } = (await reader.run(['why', 'HEAD', '--space'])).history
        clean(linked, 'why')
        assert.equal(linked.total, expected.length)
        const { cites, commit, ...through } = linked.items[0].through
        assert.deepEqual([cites, commit], [decision, oid])
        assert.deepEqual(
          linked.items.map((i) => [i.id, i.heldBack.fields]),
          expected.map((e) => [e.id, e === titled ? ['review', 'title'] : ['review']]),
        )
        return [through, ...linked.items.slice(1).map((i) => i.through)]
      }
      const cites = ({ citation }, { id }) => ({ citation, in: id, heldBack })
      assert.deepEqual(await why(hit), [cites(hit, handoff)])
      // A handoff in its conversation that cites the other one leads there as well.
      await manager.approve(install('everything'))
      const second = await writer.approve(
        ['handoff', threadId],
        'Result: seen. Next action: open ' + titled.citation,
      )
      assert.deepEqual(await why(hit, titled), [cites(hit, handoff), cites(titled, second)])

      const [found] = (await reader.run(['search', 'turbine'])).matches
      const commands = [
        ['search', 'quagmire', 'forecast'],
        ['search', 'why', 'was', 'the', 'turbine', 'invoice', 'falsified'],
        ['search', 'breaker', 'invoice'],
        ['search', '--messages', 'quagmire'],
        // Finds the handoff, whose text cites the review.
        ['search', 'next', 'action', 'check'],
        ['evidence', 'quagmire', 'forecast'],
        ['search', 'turbine', '--after', found.citation],
        ['conversation', threadId],
        ['conversation', handoff.id],
        ['conversation', second.id],
        ['quote', hit.citation],
        ['quote', titled.citation],
        ['memory'],
        ['memory', '--all'],
        ...foreign.map((item) => ['memory', item.id]),
        ['memory', decision, ...foreign.map((item) => item.id)],
        ['related', id],
        ['related', decision],
        ['commits', threadId],
        ['threads-for', repository, oid],
        ['why', 'HEAD', '--space'],
        ['brief'],
        ['catchup'],
        ['threads'],
        ['recall', 'quagmire', 'forecast'],
        ['prior', 'quagmire', 'forecast'],
        ['read', handoff.id],
        ['handoff', 'check', handoff.id],
        ['handoff', 'check', second.id],
        ['archive', 'export', 'copy.json'],
        ['apps', 'list'],
        ['catalog', 'list'],
      ]
      const answers = new Map()
      const clear = async () => {
        for (const args of commands) {
          const { terms, ...answer } = await reader.run(args)
          clean(answer, args.join(' '))
          answers.set(args.join(' '), answer)
        }
      }
      await clear()
      // A search can't continue from a passage that is held back by now.
      await assert.rejects(
        reader.run(['search', 'quagmire', '--after', hit.citation]),
        (error) => isRefusal(error) && !words.test(error.message),
      )
      const answer = (...args) => answers.get(args.join(' '))
      // They still reach the record itself, and say that it isn't all of it.
      for (const args of [
        ['related', decision],
        ['commits', threadId],
        ['threads-for', repository, oid],
      ]) {
        const [linked] = answer(...args).linked.items
        assert.deepEqual([linked.id, linked.heldBack], [id, heldBack])
        assert.equal(linked.morePassages, 0)
      }
      const [checked] = answer('handoff', 'check', handoff.id).evidence
      assert.equal(checked.status, 'held-back')
      assert.deepEqual(checked.heldBack, heldBack)
      assert.match(checked.about, /owner's choice/)
      assert(!('text' in checked))
      assert.equal(answer('quote', hit.citation).status, 'held-back')
      const draft = `He said "it is all fine" [${hit.citation}].`
      const { outcome, problems } = await reader.run(['check-draft'], draft)
      clean(problems, 'check-draft')
      assert.deepEqual(
        [outcome, problems.map((p) => p.problem)],
        ['problems', ['held-back-citation']],
      )
      const [carried] = answer('search', 'next', 'action', 'check').matches
      assert.equal(carried.id, handoff.id)
      assert(!('citedMatches' in carried))
      const [installed] = answer('apps', 'list').installations
      assert.deepEqual(installed.limit, { fields: conversation.fields })
      assert.deepEqual(answer('apps', 'list').releases[0].choices, choices)

      // A wider choice says in how many records text becomes readable.
      const wider = await manager.run(install('everything'))
      clean(wider.existing, 'review of a wider choice')
      assert.deepEqual([wider.existing.total, wider.existing.opens.total], [2, 2])
      assert.equal(wider.existing.alreadyReadable, false)

      // Writing refuses early, for the app and for any other writer.
      const capture = ['apps', 'capture', installed.cid]
      const source = await as(bob, 'source:' + collection)
      for (const run of [
        () => worker.run(capture, record),
        () => source.run(['catalog', 'capture'], record),
      ])
        await assert.rejects(run(), (error) => {
          assert.match(error.message, /"conversation".*: review\..*owner/)
          assert.doesNotMatch(error.message, words)
          return isRefusal(error)
        })
      const allowed = issue({ reviews: [], id: 'ISSUE-9', title: 'Turbine hums' })
      await worker.approve(capture, allowed)

      await manager.approve(['apps', 'disconnect', collection])
      await clear()
      assert.equal(answer('quote', hit.citation).status, 'held-back')

      // A title that said something about a person, until the owner narrowed the choice.
      const { old, revised } = retitled([{ target }])
      const installation = async () => (await reader.run(['apps', 'list'])).installations[0]
      await manager.approve(install('everything'))
      const wideCapture = ['apps', 'capture', (await installation()).cid]
      const shared = (await worker.approve(wideCapture, old)).ref
      const [named] = (await reader.run(['search', 'zephyrine'])).matches
      assert.equal(named.text, old.title)
      const next = 'Result: noted. Next action: open ' + named.citation
      const later = await writer.approve(['handoff', threadId], next)
      await manager.approve(install('reference'))
      const now = await installation()
      assert.deepEqual(now.limit, { fields: ['source'], title: 'source' })
      const narrowCapture = ['apps', 'capture', now.cid]
      await assert.rejects(
        worker.run(narrowCapture, { ...revised, title: old.title }),
        (e) => {
          assert.match(e.message, /: title\..*exactly the text of source/)
          return isRefusal(e) && !gossip.test(e.message)
        },
      )
      const latest = (await worker.approve(narrowCapture, revised)).ref
      const at = new Date().toISOString()
      const until = new Date(Date.now() + 3600000).toISOString()
      const report = {
        ...{ $type: appReport, space, installation: now.cid, at },
        ...{ processed: 1, failed: 1, remaining: 0, failing: [shared.rkey] },
        standing: { until, source: 'Zephyrine team' },
        future: old.title,
      }
      const { failed, processed, remaining, standing } = report
      await assert.rejects(
        worker.run(['apps', 'report', now.cid], {
          ...{ at, failed, processed, remaining, standing },
        }),
        (e) => /name its source/.test(e.message) && !gossip.test(e.message),
      )
      // Another program of the writer can still write it.
      await (await lab.app(appReport)).createRecord(report, reportKey(report))
      await settle()
      const said = (value, what) => assert.doesNotMatch(JSON.stringify(value), gossip, what)
      for (const args of [
        ['search', 'zephyrine'],
        ['search', 'when', 'does', 'the', 'sabbatical', 'start'],
        ['search', '--messages', 'zephyrine'],
        ['search', 'tracker'],
        ['quote', named.citation],
        ...[shared, latest].flatMap((r) => [
          ['memory', recordId(r)],
          ['related', recordId(r)],
        ]),
        ['memory', recordId(shared), recordId(latest)],
        ['handoff', 'check', later.id],
        ['related', decision],
        ...commands.filter(([op, arg]) => !(op === 'quote' || arg === '--after')),
      ]) {
        const { terms, ...given } = await reader.run(args)
        said(given, args.join(' '))
        answers.set(args.join(' '), given)
      }
      assert.equal(answer('search', 'zephyrine').outcome, 'none')
      assert.equal(answer('quote', named.citation).status, 'held-back')
      const [cited] = answer('handoff', 'check', later.id).evidence
      assert.deepEqual([cited.status, cited.title], ['held-back', revised.title])
      const told = answer('apps', 'list').installations[0]
      assert.equal(told.report.failing[0].title, revised.title)
      assert.deepEqual(told.report.standing, {
        until,
        state: 'current',
        heldBack: ['source'],
      })
      assert.match(told.note, /can't show/)
      for (const choice of ['conversation', 'everything', 'promised']) {
        const { existing } = await manager.run(install(choice))
        said(existing, 'review of ' + choice)
        assert.equal(existing.alreadyReadable, false)
      }
    })
  },
)
