// An owner keeps what somebody shared readable, on real servers: makes the list of it, stores
// it and takes away the access.
import test from 'node:test'
import assert from 'node:assert/strict'
import { formerList, formerNote, listOf, listRows, notesOf } from '../src/former.mjs'
import { collectionsForType, namespace } from '../src/namespace.mjs'
import { withApp } from './app-space.mjs'
import { faulty, lost } from './faulty.mjs'
import { withProject } from './trail-network.mjs'

const [threads, messages] = collectionsForType(namespace)
const exchange = {
  ...{ title: 'Marigold order', prompt: 'Who pays for the marigolds?' },
  reply: 'The nursery was never paid.',
}
const lists = ({ rows }) =>
  [...rows.values()].filter((row) => [formerNote, formerList].includes(row.collection))

test(
  'what an owner stores before a removal stays readable',
  { timeout: 960000 },
  async () => {
    await withApp(async ({ lab, as }) => {
      const { space, people, settle } = lab
      const { alice, bob, carol } = people
      const ways = {}
      const { fetch, wrap } = faulty(ways)
      const owner = (await as(alice, 'owner', wrap, { fetch })).account.open(space)
      const writer = await as(bob, 'writer')
      await writer.approve(['share', 'a', 'b'], exchange)
      const reader = await as(carol, 'reader')
      const found = async () => {
        const { items } = await reader.run(['memory', '--all'])
        const theirs = items.filter(({ ref }) => ref.repo === bob.did)
        return theirs.map(({ id }) => id).sort()
      }
      const before = await found()
      assert(before.length >= 3)

      const first = await owner.standing()
      assert(first.active.has(bob.did) && !first.removed.has(bob.did))
      assert(first.members.some(({ did, write }) => did === bob.did && write))
      assert.deepEqual(lists(first), [])
      const { rows, reason } = await owner.keepable(bob.did, first.rows)
      assert.equal(reason, undefined)
      assert.deepEqual(
        rows.map((row) => row.collection),
        [formerList, formerNote],
      )
      // Making it has written nothing.
      assert.deepEqual(lists(await owner.standing()), [])

      // A part that fails ends it there. If its answer gets lost, it is there and means nothing.
      ways.writes = async () => {
        throw lost()
      }
      await assert.rejects(owner.store(rows))
      assert.deepEqual(lists(await owner.standing()), [])
      ways.writes = async (_, send) => {
        await send()
        throw lost()
      }
      await assert.rejects(owner.store(rows))
      assert.deepEqual(
        lists(await owner.standing()).map((row) => row.collection),
        [formerList],
      )
      // The server says that it stored something else than what it was given.
      ways.writes = async (_, send) => {
        const { uri } = await (await send()).json()
        const cid = 'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a'
        return Response.json({ uri, cid })
      }
      await assert.rejects(owner.store(rows))
      delete ways.writes

      // A repeat makes a new list, and takes the same way.
      const again = await owner.keepable(bob.did, (await owner.standing()).rows)
      assert.notEqual(again.rows.at(-1).record.salt, rows.at(-1).record.salt)
      await owner.store(again.rows)
      await settle()
      assert.deepEqual(await found(), before)
      await owner.remove(bob.did)
      await settle()
      assert.deepEqual(await found(), before)
      const after = await owner.standing()
      assert(after.removed.has(bob.did) && !after.active.has(bob.did))
      assert(!after.members.some(({ did }) => did === bob.did))
      const note = notesOf(space, after.rows).get(bob.did)
      assert.equal((await listOf(space, note, after.rows)).hashes.size, note.total)
    })
  },
)

test('why nothing of an account can be kept', { timeout: 960000 }, async () => {
  await withProject(
    async (lab) => {
      const { space, people, settle, signIn, app } = lab
      const { alice, bob, carol } = people
      const ways = {}
      const { fetch, wrap } = faulty(ways)
      const owner = (await signIn(alice, 'owner', wrap, { fetch })).open(space)
      const look = await owner.standing()
      const why = async (rows = look.rows) => {
        const { rows: made, reason } = await owner.keepable(bob.did, rows)
        assert.equal(made, undefined)
        return reason
      }
      // Bob has nothing here at all, and then something, but never agreed.
      assert.equal(await why(), 'no-agreement')
      const titles = await app(threads, ['create'], bob)
      const createdAt = '2026-01-02T00:00:00.000Z'
      await titles.createRecord({ $type: threads, title: 'Marigolds', createdAt }, 'a')
      await settle()
      assert.equal(await why(), 'no-agreement')

      await (await signIn(bob, 'agreement')).open(space).agree()
      await settle()
      const rows = (await owner.keepable(bob.did, look.rows)).rows
      assert.equal(rows.at(-1).record.shown, true)
      ways.asks = (url) => {
        if (url.startsWith(bob.service)) throw new TypeError('fetch failed')
      }
      assert.equal(await why(), 'unreadable')
      // Our own limit stopped the answer, so asking again later doesn't help.
      ways.asks = (url) => {
        if (url.startsWith(bob.service) && url.includes('getRepo'))
          throw Object.assign(Error('Response too large'), { statusCode: 502 })
      }
      assert.equal(await why(), 'too-large')
      delete ways.asks

      // The owner has so much that a list would leave too little for everything else.
      const full = new Map(look.rows)
      const record = { $type: messages, text: 'x' }
      for (let n = full.size; n < 43749; n++)
        full.set(messages + '/' + n, { collection: messages, rkey: '' + n, record })
      assert.equal(await why(full), 'too-large')

      // Who may read can't see this, and an older sign-in of the owner's can't write it.
      const others = (await signIn(carol, 'reader')).open(space)
      await assert.rejects(others.standing(), /Only the Space's owner/)
      await assert.rejects(others.keepable(bob.did, look.rows), /Only the Space's owner/)
      await assert.rejects(others.store(rows), /Only the Space's owner/)
      await assert.rejects(lab.admin.store(rows))
      assert.deepEqual(lists(await owner.standing()), [])

      // The largest part that there can be is one write.
      const many = new Map()
      for (let n = 0; n < 30001; n++) {
        const at = { collection: messages, rkey: '' + n }
        many.set(messages + '/' + n, { ...at, cid: 'c' + n })
      }
      const large = await listRows(space, bob.did, many)
      assert.equal(large.length, 3)
      await owner.store(large)
      const stored = (await owner.standing()).rows
      const note = notesOf(space, stored).get(bob.did)
      assert.equal((await listOf(space, note, stored)).hashes.size, 30001)
    },
    'keeping',
    { agrees: false },
  )
})
