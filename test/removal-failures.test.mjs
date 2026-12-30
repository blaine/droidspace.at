// An owner takes away write access with the commands, on real servers. After each step, and
// after each request that fails, this compares what a reader sees.
import test from 'node:test'
import assert from 'node:assert/strict'
import { command } from '../src/commands.mjs'
import { exitCode, explain } from '../src/dispatch.mjs'
import { formerList, formerNote, notesOf } from '../src/former.mjs'
import { loginTarget } from '../src/profile.mjs'
import { withApp } from './app-space.mjs'
import { faulty, losing } from './faulty.mjs'

const ended = (code, text) => (error) => {
  assert.equal(exitCode(error), code, error.stack)
  assert.match(explain(error), text)
  return true
}
// Bob agreed when the Space was made, and shares. Alice owns it, and Carol reads.
async function garden({ lab, as }) {
  const { space, people, settle, admin } = lab
  const { alice, bob, carol } = people
  const ways = {}
  const { fetch, wrap } = faulty(ways)
  const owner = await as(alice, 'owner', wrap, { fetch })
  const writer = await as(bob, 'writer')
  let turn = 0
  const share = () =>
    writer.approve(['share', 'a', 'b' + turn++], {
      ...{ title: 'Marigold order', prompt: 'Who pays?' },
      reply: 'Answer number ' + turn,
    })
  const reader = await as(carol, 'reader')
  const found = async () => {
    await settle()
    const { items } = await reader.run(['memory', '--all'])
    const theirs = items.filter(({ ref }) => ref.repo === bob.did)
    return theirs.map(({ id }) => id).sort()
  }
  const back = async () => {
    await admin.grant(bob.did, 'writer')
    await settle()
  }
  const records = async () =>
    (await owner.run(['members'])).former?.find((f) => f.did === bob.did)?.records
  const approval = async (...args) => (await owner.run(args)).approval
  const go = (args, token) => owner.run([...args, '--approve', token])
  const writes = async () =>
    (await admin.members()).some((m) => m.did === bob.did && m.write)
  await share()
  return {
    ...{ lab, as, space, alice, bob, ways, owner, share, found, back, records },
    ...{ approval, go, writes, settle },
  }
}

test('keeping: every request that can fail', { timeout: 960000 }, async () => {
  await withApp(async (app) => {
    const g = await garden(app)
    const { bob, ways, owner, found, go, writes, records } = g
    const remove = ['remove', bob.did]
    let before = await found()
    const review = await owner.run(remove)
    assert.equal(review.stays.total, before.length)
    const same = async (written) => {
      delete ways.writes
      assert.deepEqual([await writes(), await found()], [true, before])
      return written
    }
    const keep = review.approval
    // A part, or the note, or only its answer. Nobody loses access.
    for (const [what, when] of [
      [formerList, 'before'],
      [formerList, 'after'],
      [formerNote, 'before'],
      [formerNote, 'after'],
    ]) {
      const seen = losing(ways, [what, when])
      await assert.rejects(go(remove, keep), ended(1, /^Nothing was changed, because we/))
      assert(!seen.includes('access'), what + ' ' + when)
      await same()
    }
    // The list is there, and has no effect.
    const seen = losing(ways, ['access', 'before'])
    await assert.rejects(go(remove, keep), ended(1, /^This account can still share here/))
    assert.deepEqual(seen, [formerList, formerNote, 'access'])
    await same()

    // It still shares, and the list of the next try has that too. The first one counts for
    // nothing any more.
    const kept = async (collection) => {
      const { rows } = await owner.account.open(g.space).standing()
      return [...rows.values()].filter((row) => row.collection === collection)
    }
    const first = new Set((await kept(formerList)).map(({ rkey }) => rkey))
    assert(first.size > 0)
    await g.share()
    const more = await found()
    assert(more.length > before.length)
    before = more

    // The server took the access away, and its answer got lost.
    losing(ways, ['access', 'after'])
    const done = await go(remove, keep)
    delete ways.writes
    assert.deepEqual([done.member, done.records], [bob.did, 'readable'])
    assert.deepEqual([await writes(), await found()], [false, before])
    assert.equal(await records(), 'readable')
    const [{ record }] = await kept(formerNote)
    assert(record.parts.every((key) => !first.has(key)))

    // Access again, and nothing new: the list goes on, and what comes without access isn't on it.
    await g.back()
    const again = await owner.run(remove)
    assert.deepEqual([again.change.records, again.approval], ['keep', keep])
    const none = losing(ways)
    await go(remove, keep)
    delete ways.writes
    assert.deepEqual([none, await found()], [['access'], before])

    // Later the owner hides everything, and a restored server brings the older note back.
    const api = owner.account.open(g.space)
    const { rows } = await api.standing()
    const note = [...rows.values()].filter((row) => row.collection === formerNote)
    const hide = ['hide', bob.did]
    const { hides, approval } = await owner.run(hide)
    assert.deepEqual(
      [hides.total, hides.final],
      [before.length, "You can't undo this yourself."],
    )
    losing(ways, [formerNote, 'after'])
    assert.equal((await go(hide, approval)).records, 'hidden')
    delete ways.writes
    assert.deepEqual([await found(), await records()], [[], 'hidden'])
    await api.store(note)
    assert.deepEqual([await found(), await records()], [before, 'readable'])
    await owner.approve(hide)
    assert.deepEqual([await found(), await records()], [[], 'hidden'])
  })
})

test('hiding: every request that can fail', { timeout: 960000 }, async () => {
  await withApp(async (app) => {
    const g = await garden(app)
    const { bob, ways, owner, found, go, writes, records } = g
    const [reader, all] = [['grant', bob.did, 'reader'], '--hide-all']
    const before = await found()
    // Bob's server is silent, and that delays nobody.
    ways.asks = (url) => {
      if (url.startsWith(bob.service)) throw new TypeError('fetch failed')
    }
    const { hides } = await owner.run(reader)
    assert.match(hides.why, /server doesn't answer now/)
    const hide = await g.approval(...reader, all)
    // The first note fails, and the second one arrives.
    let seen = losing(ways, [formerNote, 'before'])
    assert.equal((await go(reader, hide)).records, 'hidden')
    assert.deepEqual(seen, [formerNote, 'access', formerNote])
    delete ways.asks
    delete ways.writes
    assert.deepEqual([await writes(), await found()], [false, []])
    assert.equal(await records(), 'hidden')

    // Bob comes back and shares, and Alice keeps it all.
    await g.back()
    assert.deepEqual(await found(), [])
    await g.share()
    const more = await found()
    assert.equal(more.length, before.length + 2)
    await owner.approve(reader)
    assert.deepEqual(await found(), more)

    // Once more. Now neither note arrives, so the older list applies, without what is new.
    await g.back()
    await g.share()
    assert.equal((await found()).length, more.length + 2)
    const again = await g.approval(...reader, all)
    seen = losing(ways, [formerNote, 'before'], ['access', 'after'], [formerNote, 'before'])
    await assert.rejects(
      go([...reader, all], again),
      ended(1, /Hide it now\. Run droidspace hide/),
    )
    delete ways.writes
    assert.deepEqual([await writes(), await found()], [false, more])
    await assert.rejects(
      owner.run([...reader, all]),
      ended(2, /To hide that: droidspace hide/),
    )
    await owner.approve(['hide', bob.did])
    assert.deepEqual(await found(), [])
  })
})

test('without an agreement or a new sign-in', { timeout: 960000 }, async () => {
  await withApp(async (app) => {
    const g = await garden(app)
    const { bob, alice, owner, found, go, as, writes, space, records } = g
    const remove = ['remove', bob.did]
    const { scope } = loginTarget(space, 'owner')
    const older = await as(alice, 'owner', undefined, { scope })
    const noted = async () =>
      notesOf(space, (await owner.account.open(space).standing()).rows).get(bob.did)

    // Whoever calls the command without asking for a list gets the removal of before.
    const session = { role: 'owner', space, scope: '', identifier: alice.did }
    const usual = (...args) => command(args, owner.account, session, { whole: true })
    const review = await usual(...remove)
    assert.deepEqual(
      [review.change, review.stays],
      [{ member: bob.did, access: 'none' }, undefined],
    )
    assert.deepEqual(await usual(...remove, '--approve', review.approval), {
      ...{ space, member: bob.did },
    })
    assert.deepEqual([await writes(), await found(), await noted()], [false, [], undefined])
    await g.back()
    assert.deepEqual(await found(), [])
    await g.share()
    const before = await found()

    // Bob takes back the agreement after Alice looked.
    const { approval } = await owner.run(remove)
    await (await as(bob, 'withdraw:agreement')).approve(['withdraw', 'agreement'])
    await assert.rejects(go(remove, approval), ended(2, /has taken back its agreement/))
    assert.deepEqual(
      [await writes(), await found(), await noted()],
      [true, before, undefined],
    )
    const { hides } = await owner.run(remove)
    assert.match(hides.why, /^There is no agreement by this account/)

    // Bob agrees again. An older sign-in of Alice's can't keep anything, but remove Bob.
    await (await as(bob, 'agreement')).account.open(space).agree()
    assert.match((await older.run(remove)).hides.why, /^Your sign-in can't store/)
    assert.equal((await older.approve(remove)).records, 'hidden')
    assert.deepEqual([await writes(), await found(), await noted()], [false, [], undefined])
    // Nobody makes a list afterwards, since Bob could have added something by now.
    await assert.rejects(owner.run(remove), ended(2, /existing member/))
    assert.match((await owner.run(['hide', bob.did])).about, /Nothing was changed\.$/)
    assert.equal(await records(), 'hidden')

    // With a list from before, that one applies again after a removal by the older one.
    await g.back()
    await g.share()
    const more = await found()
    await owner.approve(remove)
    await g.back()
    await g.share()
    assert.match((await older.run([...remove, '--hide-all'])).hides.why, /was kept earlier/)
    await assert.rejects(older.approve(remove), ended(1, /First sign in again/))
    assert.deepEqual([await writes(), await found()], [false, more])

    // Bob takes the agreement back, and everything goes.
    await (await as(bob, 'withdraw:agreement')).approve(['withdraw', 'agreement'])
    assert.deepEqual(await found(), [])
  })
})
