// Names beside DIDs, for a person who reviews who can read a Space. An approval
// binds the DIDs. A name that can't be verified is left out.
import test from 'node:test'
import assert from 'node:assert/strict'
import { appCommand } from '../src/app-command.mjs'
import { dispatch } from '../src/dispatch.mjs'
import { names } from '../src/names.mjs'
import { isRefusal } from '../src/refusal.mjs'
import { createOAuth } from '../web/oauth.mjs'
import { collection, conversation, issue, mapping } from './limited.mjs'
import { withProject } from './trail-network.mjs'

const [ada, bo, cy, di] = ['ada', 'bo', 'cy', 'di'].map((n) => `did:web:${n}.example.org`)
test('a name is shown only if the account behind it is the same one', async () => {
  const asked = []
  const resolve = async (did) => {
    asked.push(did)
    if (did === cy) return { did, handle: 'handle.invalid' }
    if (did === di) return { did: ada, handle: 'ada.example.org' }
    if (did !== ada) throw Error('unreachable')
    return { did, handle: 'ada.example.org' }
  }
  assert.deepEqual(await names(resolve, [ada, bo, cy, di, ada]), {
    [ada]: '@ada.example.org',
  })
  assert.deepEqual(asked, [ada, bo, cy, di])
  assert.deepEqual(await names(undefined, [ada]), {})
  const many = Array.from({ length: 80 }, (_, n) => `did:web:p${n}.example.org`)
  asked.length = 0
  await names(resolve, many)
  assert.equal(asked.length, 64)
})
test('the command line asks the resolver of the console', () => {
  assert.equal(typeof createOAuth('https://droidspace.at').resolve, 'function')
})

test(
  'every sign-in can list the members, and reviews name them',
  { timeout: 150000 },
  async () => {
    await withProject(async (lab) => {
      const { space, people, settle } = lab
      const { alice, bob, carol } = people
      const known = new Map([
        [alice.did, 'alice.example.org'],
        [bob.did, 'bob.example.org'],
      ])
      const resolve = async (did) => ({ did, handle: known.get(did) ?? 'handle.invalid' })
      const as = async (person, role) => {
        const account = await lab.signIn(person, role)
        const session = { role, space, identifier: account.did, profile: 'test' }
        const run = (args, input, options = { resolve }) =>
          dispatch(args, account, session, {
            input: async () => JSON.stringify(input),
            lenses: async () => [],
            ...options,
          })
        return { run, account, session }
      }
      const roster = [
        { did: alice.did, read: true, write: true, name: '@alice.example.org' },
        { did: bob.did, read: true, write: true, name: '@bob.example.org' },
        { did: carol.did, read: true, write: false },
      ].sort((a, b) => a.did.localeCompare(b.did))
      const others = ['linear', 'notion', 'slack', 'publisher', 'provider']
      const roles = [
        ...others.map((role) => [bob, role]),
        [bob, 'source:' + collection],
        [bob, 'worker:' + collection],
        [alice, 'manager'],
        [alice, 'curator'],
        [carol, 'reader'],
      ]
      const signedIn = new Map()
      for (const [person, role] of roles) {
        const { run, ...rest } = await as(person, role)
        signedIn.set(role, { run, ...rest })
        assert.deepEqual(await run(['members']), { space, members: roster }, role)
        if (role === 'reader') continue
        // It is the only one of these commands that they get.
        for (const args of [['members', 'x'], ['threads'], ['grant', carol.did, 'writer']])
          await assert.rejects(run(args), isRefusal, role + ' ' + args[0])
      }
      const plain = await signedIn.get('reader').run(['members'], undefined, {})
      assert(plain.members.every((m) => !('name' in m)))

      const shown = { [alice.did]: '@alice.example.org', [bob.did]: '@bob.example.org' }
      // The approval of a review is the same with other names, or with none.
      async function reviewed(run, args, input) {
        const review = await run(args, input)
        assert.deepEqual(review.names, shown, args.join(' '))
        const bare = await run(args, input, {})
        assert(!('names' in bare))
        assert.equal(bare.approval, review.approval)
        const result = await run([...args, '--approve', review.approval], input, {
          resolve: async () => {
            throw Error('A name is not asked for again')
          },
        })
        await settle()
        return { review, result }
      }
      const { run: provide } = signedIn.get('provider')
      const lens = (await reviewed(provide, ['catalog', 'publish'], mapping())).result.ref
      const offer = {
        app: 'org.example.tracker.app',
        version: 1,
        name: 'Tracker',
        summary: 'Issues.',
        choices: [conversation],
      }
      const { ref } = (await reviewed(provide, ['apps', 'offer', lens.rkey], offer)).result
      const { run: manage, account, session } = signedIn.get('manager')
      await reviewed(manage, ['apps', 'install', bob.did, ref.rkey, 'conversation'])
      // An app asks for these for every item, so they look nobody up.
      await settle()
      const { run: work } = signedIn.get('worker:' + collection)
      const [{ cid }] = (await work(['apps', 'list'])).installations
      let lookups = 0
      const looked = { resolve: async () => (lookups++, {}) }
      const captured = await work(['apps', 'capture', cid], issue({ reviews: [] }), looked)
      assert(captured.preview && !('names' in captured))
      const run = { at: '2026-01-01T00:00:00.000Z', processed: 1, failed: 0, remaining: 0 }
      const reported = await work(['apps', 'report', cid], run, looked)
      assert(reported.preview && !('names' in reported))
      assert.equal(lookups, 0)
      const { run: write } = await as(bob, 'writer')
      const exchange = { title: 'T', prompt: 'Why?', reply: 'Because.' }
      await reviewed(write, ['share', 'a', 'b'], exchange)
      const { run: own } = await as(alice, 'owner')
      const granted = await reviewed(own, ['grant', carol.did, 'writer'])
      assert.equal(granted.review.change.member, carol.did)
      // The console passes a guard and has names of its own.
      const review = await appCommand(account, session, ['disconnect', collection])
      assert(!('names' in review))
    })
  },
)
