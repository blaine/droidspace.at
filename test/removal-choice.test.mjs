// What the owner chooses when somebody loses write access: that everything stays readable, or
// that all of it is hidden. No servers here. test/removal.test.mjs does the same with them.
import test from 'node:test'
import assert from 'node:assert/strict'
import { words } from '../src/before-removal.mjs'
import { command } from '../src/commands.mjs'
import { exitCode, explain } from '../src/dispatch.mjs'
import { formerNote, keyOf } from '../src/former.mjs'
import { everything, mapping } from './limited.mjs'
import {
  bob,
  dan,
  earlier,
  eve,
  fay,
  hide,
  lab,
  list,
  nothing,
  owner,
  space,
} from './removing.mjs'

const refused = (code, text, state) => (error) => {
  assert.equal(exitCode(error), code, error.stack)
  assert.match(explain(error), text)
  assert.equal(error.state, state)
  return true
}
test('what an account that agreed shared stays readable, unless the owner hides it', async () => {
  for (const [args, last] of [
    [['remove', bob], 'remove ' + bob],
    [['grant', bob, 'reader'], 'reader ' + bob],
  ]) {
    const s = await lab()
    const keep = await s.run(...args)
    assert.equal(keep.hides, undefined)
    assert.equal(keep.change.records, 'keep')
    assert.deepEqual(Object.keys(keep.stays), 'total about after older instead'.split(' '))
    assert.equal(
      keep.stays.about,
      'The record that this account shared stays readable for everyone who can read the Space, also people who join later. What it shares before you confirm is included.',
    )
    assert.match(keep.stays.after, /You can still hide everything later\.$/)
    assert.match(keep.stays.instead, /preview again with --hide-all\.$/)
    assert.match(keep.rule, /^Only the owner can choose this\. Show them both choices/)
    assert.doesNotMatch(keep.notice, /everything else/)

    const all = await s.run(...args, '--hide-all')
    assert.deepEqual(
      [all.stays, all.rule, all.change.records],
      [undefined, undefined, 'hide'],
    )
    assert.deepEqual(
      Object.keys(all.hides),
      'total about stay final again'.split(' ').filter((k) => k in all.hides),
    )
    assert.equal(all.hides.final, "You can't undo this yourself.")
    assert.equal(all.hides.why, undefined)
    assert.notEqual(all.approval, keep.approval)

    // Something new by the account changes neither.
    await s.talk(bob, 'late')
    const later = await s.run(...args)
    assert.equal(later.approval, keep.approval)
    assert.match(later.stays.about, /^The 2 records that this account shared stay readable/)

    // Hiding asks for its own approval, and the plain command takes both.
    await assert.rejects(
      s.run(...args, '--hide-all', '--approve', keep.approval),
      refused(2, /Preview again/),
    )
    s.log.length = 0
    const done = await s.run(...args, '--approve', keep.approval)
    assert.deepEqual(s.log, ['look ' + bob, 'part', 'list', last])
    assert.equal(done.records, 'readable')
    assert.equal(
      done.about,
      'This account can no longer share here. What it shared stays readable.',
    )
  }
  for (const option of [['--hide-all'], []]) {
    const s = await lab()
    const { approval } = await s.run('remove', bob, '--hide-all')
    s.log.length = s.reads = 0
    const done = await s.run('remove', bob, ...option, '--approve', approval)
    // Without a look at the account's server, and without another read of the Space.
    assert.deepEqual([s.log, s.reads], [['hide', 'remove ' + bob], 0])
    assert.equal(done.records, 'hidden')
    assert.match(done.about, /what it shared is hidden\. Open pages may show it/)
  }
})

test('whoever doesn’t ask for it gets the removal of today', async () => {
  const s = await lab()
  const usual = { ...s.project }
  for (const name of ['standing', 'keepable', 'store']) delete usual[name]
  const account = { did: owner, open: () => usual }
  const before = await command(['remove', bob], account, s.session, {})
  for (const options of [{}, { whole: true }, { keeping: false }]) {
    s.options = options
    const { change, hides, stays, approval } = await s.run('remove', bob)
    assert.deepEqual(change, { member: bob, access: 'none' })
    assert.deepEqual([hides, stays], [before.hides, undefined])
    assert.equal(approval, before.approval)
    assert.equal((await s.run('members')).former, undefined)
    await assert.rejects(s.run('remove', bob, '--hide-all'), refused(2, /./))
  }
  assert.deepEqual(await s.approve('remove', bob), { space, member: bob })
  assert.deepEqual([s.log, s.rows.size], [['remove ' + bob], 0])
})

test('the owner learns why nothing can stay, and can go on', async () => {
  for (const [reason, text] of Object.entries({
    'no-agreement': /^There is no agreement by this account .* ask them to agree first\./,
    unreadable: /^This account's server doesn't answer now/,
    'too-large': /^This account shared too much/,
  })) {
    const s = await lab()
    const kept = (await s.run('remove', bob)).approval
    const all = (await s.run('remove', bob, '--hide-all')).approval
    s.reason = reason
    const { hides, approval } = await s.run('remove', bob)
    assert.equal(Object.keys(hides)[0], 'why')
    assert.match(hides.why, text)
    // An agent may read this, and must not agree for somebody else.
    if (reason === 'no-agreement')
      assert.match(hides.ask, /^Only the person .* can agree, with: droidspace agree\. /)
    else assert.equal(hides.ask, undefined)
    assert.deepEqual(Object.keys(hides).slice(-2), ['final', 'again'])
    // The approval has no reason in it.
    assert.equal(approval, all)
    s.log.length = 0
    // Whoever approved keeping never gets the other one.
    await assert.rejects(
      s.run('remove', bob, '--approve', kept),
      reason === 'unreadable'
        ? refused(1, /^Nothing was changed, .* use --hide-all, but/, 'unreadable')
        : reason === 'no-agreement'
          ? refused(2, /^Nothing was changed\. .* taken back its agreement/, 'no-agreement')
          : refused(2, /shared too much by now .* Review the change again/, 'too-large'),
    )
    assert.deepEqual(s.log, ['look ' + bob])
    await s.run('remove', bob, '--approve', approval)
    assert.deepEqual(s.log.slice(1), ['hide', 'remove ' + bob])
    assert(!s.world.members.some((m) => m.did === bob))
  }
})

test('nobody can say who shares here now', async () => {
  const blind = async (prepare = () => {}) => {
    const s = await lab()
    await prepare(s)
    s.active = undefined
    return s
  }
  const gone = (s) => !s.world.members.some((m) => m.did === bob)
  // That stops no removal. Without a note everything is hidden, so nobody writes one: it
  // would count somebody who perhaps never shared.
  const s = await blind()
  const { change, hides, stays, approval } = await s.run('remove', bob)
  assert.deepEqual([change.records, stays], ['hide', undefined])
  assert.match(hides.why, /^We can't check now whether/)
  assert.deepEqual(await s.run('remove', bob, '--approve', approval), {
    ...{ space, member: bob, records: 'hidden' },
    about: words.outcome.hidden,
  })
  assert.deepEqual(
    [s.log.filter((entry) => !entry.startsWith('look')), gone(s)],
    [['remove ' + bob], true],
  )
  // What trying again later doesn't change comes first.
  for (const [reason, why] of [
    ['no-agreement', /^There is no agreement/],
    ['unreadable', /^This account's server doesn't answer/],
    ['too-large', /^This account shared too much/],
  ]) {
    const other = await blind((s) => (s.reason = reason))
    assert.match((await other.run('remove', bob)).hides.why, why)
  }
  const old = await blind((s) => (s.session.scope = earlier))
  assert.match((await old.run('remove', bob)).hides.why, /^Your sign-in can't store/)
  // A choice to hide has no reason.
  const chosen = await blind()
  assert.equal((await chosen.run('remove', bob, '--hide-all')).hides.why, undefined)
  await chosen.approve('remove', bob, '--hide-all')
  assert.deepEqual([chosen.log, gone(chosen)], [['remove ' + bob], true])

  // A list from before would apply again. It is replaced, and never by a new list.
  for (const more of [[], ['--hide-all']]) {
    const listed = await blind((s) => list(s))
    assert.equal((await listed.run('remove', bob, ...more)).change.records, 'hide')
    await listed.approve('remove', bob, ...more)
    const log = listed.log.filter((entry) => !entry.startsWith('look'))
    assert.deepEqual([log, gone(listed)], [['hide', 'remove ' + bob], true])
  }
  const hidden = await blind((s) => hide(s))
  await hidden.approve('remove', bob)
  assert(!hidden.log.includes('hide') && gone(hidden))

  // The owner's own server can fail too while it says what could stay.
  const failing = await lab()
  failing.project.keepable = async () => Promise.reject(nothing())
  const { hides: unsure } = await failing.run('remove', bob)
  assert.match(unsure.why, /^We can't check now whether/)
  await failing.approve('remove', bob)
  assert.deepEqual([failing.log, gone(failing)], [['hide', 'remove ' + bob], true])

  // An approval for keeping never hides.
  const keeping = await lab()
  const review = await keeping.run('remove', bob)
  keeping.active = undefined
  keeping.log.length = 0
  await assert.rejects(
    keeping.run('remove', bob, '--approve', review.approval),
    refused(
      1,
      /^Nothing was changed, because we couldn't check .* Try again\./,
      'unchecked',
    ),
  )
  assert.deepEqual([keeping.log, gone(keeping)], [['look ' + bob], false])
})

test('an older sign-in of the owner removes as before, and says what it can’t do', async () => {
  const s = await lab()
  s.session.scope = earlier
  const { hides, approval } = await s.run('remove', bob)
  assert.match(hides.why, /^Your sign-in can't store what stays readable\. Sign in again/)
  assert.match(
    hides.signIn,
    /^droidspace --profile NEW_NAME login HTTPS_PDS at:space.* owner$/,
  )
  s.reason = 'no-agreement'
  assert.match((await s.run('remove', bob)).hides.why, /^There is no agreement/)
  s.log.length = 0
  assert.equal((await s.run('remove', bob, '--approve', approval)).records, 'hidden')
  assert.deepEqual(s.log, ['remove ' + bob])

  // Whoever approved keeping with another sign-in learns that this one can't.
  const other = await lab()
  const { approval: keep } = await other.run('remove', bob)
  other.session.scope = earlier
  await assert.rejects(
    other.run('remove', bob, '--approve', keep),
    refused(
      2,
      /^Nothing was changed, because your sign-in .* sign in again: droidspace/i,
      'sign-in',
    ),
  )
  assert.deepEqual(other.log.slice(1), ['look ' + bob])

  // It can't replace a list from an earlier removal either.
  const again = await lab()
  again.session.scope = earlier
  await list(again)
  for (const option of [[], ['--hide-all']]) {
    const { hides } = await again.run('remove', bob, ...option)
    assert.deepEqual(Object.keys(hides), ['why', 'signIn'])
    assert.match(hides.why, /kept earlier and can stay readable\./)
  }
  await assert.rejects(
    again.approve('remove', bob),
    refused(
      1,
      /can no longer share here, but some .* First sign in again: .* droidspace hide /,
      'older',
    ),
  )
  assert.deepEqual(again.log, ['remove ' + bob])
  await assert.rejects(again.run('hide', bob), refused(2, /Sign in again first/))
})

test('an account that has access again and shares nothing yet', async () => {
  // There is no note, so nothing about it changes.
  const none = await lab()
  const usual = await none.run('remove', dan)
  assert.deepEqual(usual.change, { member: dan, access: 'none' })
  assert.equal(usual.hides.total, 0)
  assert.deepEqual(Object.keys(usual.hides), ['total', 'about'])
  assert.equal((await none.run('remove', dan, '--hide-all')).approval, usual.approval)
  assert.deepEqual(await none.approve('remove', dan), { space, member: dan })
  assert.deepEqual(none.log, ['remove ' + dan])

  // The list from before goes on, and nobody makes a new one.
  const listed = await lab()
  await list(listed)
  listed.active.delete(bob)
  const { change, stays } = await listed.run('remove', bob)
  assert.deepEqual([change.records, stays.total], ['keep', 1])
  // Nobody has asked whether it took its agreement back since.
  assert.deepEqual(await listed.approve('remove', bob), {
    ...{ space, member: bob, records: 'readable' },
    about:
      'This account can no longer share here. What it shared is readable, unless this account took it back.',
  })
  assert.deepEqual(listed.log, ['remove ' + bob])

  // A list that can't be read shows nothing, and neither does a choice to hide.
  for (const [prepare, writes] of [
    [hide, []],
    [async (s) => (await list(s), s.rows.delete([...s.rows.keys()][0])), ['hide']],
    [
      (s) =>
        s.rows.set(formerNote + '/' + keyOf(bob), {
          collection: formerNote,
          rkey: keyOf(bob),
          record: { person: bob, later: 1 },
        }),
      ['hide'],
    ],
  ]) {
    const s = await lab()
    await prepare(s)
    s.active.delete(bob)
    assert.equal((await s.run('remove', bob)).change.records, 'hide')
    assert.equal((await s.approve('remove', bob)).records, 'hidden')
    assert.deepEqual(s.log, [...writes, 'remove ' + bob])
  }
})

test('if nothing is shown, there is nothing to choose', async () => {
  for (const reason of [undefined, 'no-agreement']) {
    const s = await lab()
    // Dan has something here that nobody sees, such as an agreement.
    s.active.add(dan)
    s.reason = reason
    const review = await s.run('remove', dan)
    assert.deepEqual(Object.keys(review.hides), ['total', 'about'])
    assert.deepEqual([review.stays, review.rule], [undefined, undefined])
    assert.equal(review.change.records, reason ? 'hide' : 'keep')
  }
})

test('the owner is told about a mapping that others depend on', async () => {
  const s = await lab()
  const { world } = s
  const lens = await world.lens(bob, mapping())
  await world.install(await world.offer(lens, [everything]), everything.id)
  const { stays } = await s.run('remove', bob)
  assert.deepEqual(stays.mapping.kinds, ['org.example.tracker.issue'])
  assert.match(
    stays.mapping.about,
    /^The rules for reading records of the kind org\.example\.tracker\.issue come from this account\. If it takes them back, nobody/,
  )
})

test('whatever fails, the owner learns how far it came', async () => {
  const s = await lab()
  const keep = (await s.run('remove', bob)).approval
  const all = (await s.run('remove', bob, '--hide-all')).approval
  const go = (approval) => {
    s.log.length = 0
    return s.run('remove', bob, '--approve', approval)
  }
  const stays = () => assert(s.world.members.some((m) => m.did === bob && m.write))
  // Neither a part nor the note.
  for (const lost of [[], ['store']]) {
    Object.assign(s, { fails: lost.length ? [] : ['store'], lost })
    await assert.rejects(
      go(keep),
      refused(1, /^Nothing was changed, because we couldn't store/, 'not-stored'),
    )
    assert(!s.log.some((line) => line.startsWith('remove')))
    stays()
  }
  s.lost = []
  // The list is there, and the removal fails.
  s.fails = ['take']
  await assert.rejects(
    go(keep),
    refused(1, /can still share here, and nothing that it shared/, 'still'),
  )
  s.fails = ['take']
  await assert.rejects(
    go(all),
    refused(1, /can still share here, and nothing that it shared/, 'still'),
  )
  stays()
  // Nobody can say what came of it.
  s.fails = ['take', 'members']
  await assert.rejects(
    go(keep),
    refused(1, /^We couldn't check .* Look at the members/, 'unknown'),
  )
  stays()
  // The answer to the removal gets lost.
  s.lost = ['take']
  assert.equal((await go(keep)).records, 'readable')
  assert(!s.world.members.some((m) => m.did === bob))
})

test('hiding goes on without its note, and tries once more', async () => {
  const once = await lab()
  const { approval } = await once.run('remove', bob, '--hide-all')
  once.fails = ['store']
  assert.equal((await once.run('remove', bob, '--approve', approval)).records, 'hidden')
  assert.deepEqual(once.log, ['remove ' + bob, 'hide'])
  // Without a list from before, everything is hidden anyway.
  const twice = await lab()
  twice.fails = ['store', 'store']
  const same = (await twice.run('remove', bob, '--hide-all')).approval
  assert.equal((await twice.run('remove', bob, '--approve', same)).records, 'hidden')
  assert.deepEqual(twice.log, ['remove ' + bob])
  // With one, that applies now.
  const older = await lab()
  await list(older)
  older.fails = ['store', 'store']
  await assert.rejects(
    older.run('remove', bob, '--hide-all', '--approve', same),
    refused(1, new RegExp('Hide it now\\. Run droidspace hide ' + bob + '$'), 'older'),
  )
  assert(!older.world.members.some((m) => m.did === bob))
  // The same command again names the way on.
  await assert.rejects(
    older.run('remove', bob, '--hide-all'),
    refused(2, new RegExp('To hide that: droidspace hide ' + bob + '$')),
  )
  assert.equal((await older.approve('hide', bob)).records, 'hidden')
  assert.deepEqual(older.log, ['hide'])
  // The answers got lost, but it is there.
  const lost = await lab()
  await list(lost)
  lost.lost = ['store']
  assert.equal((await lost.run('remove', bob, '--approve', same)).records, 'hidden')
  // It has access again, so the note counts at once.
  const back = await lab()
  await list(back)
  back.active.delete(bob)
  back.fails = ['take']
  await assert.rejects(
    back.run('remove', bob, '--approve', same),
    refused(1, /^This account can still share here\. Try again\.$/, 'still-hidden'),
  )
})

test('hiding everything is refused for whoever can’t share', async () => {
  const s = await lab()
  for (const args of [
    ['remove', eve],
    ['grant', eve, 'reader'],
    ['remove', fay],
    ['grant', fay, 'reader'],
  ]) {
    await assert.rejects(
      s.run(...args, '--hide-all'),
      refused(
        2,
        /^Nothing was changed\. --hide-all only works when .* preview again without --hide-all\.$/,
      ),
    )
  }
  await list(s, eve)
  await assert.rejects(
    s.run('remove', eve, '--hide-all'),
    refused(2, /droidspace hide did:web:eve/),
  )
  hide(s, eve)
  await assert.rejects(
    s.run('remove', eve, '--hide-all'),
    refused(2, /again without --hide-all\.$/),
  )
  await assert.rejects(
    s.run('grant', bob, 'writer', '--hide-all'),
    refused(2, /Invalid command/),
  )
  assert.deepEqual(s.log, [])
})

test('the owner sees who can no longer share, and hides their records later', async () => {
  const s = await lab()
  // Bob had a list once, and shares again.
  await list(s, bob)
  assert.deepEqual((await s.run('members')).former, [{ did: fay, records: 'hidden' }])
  await list(s, eve)
  await list(s, fay)
  s.options.resolve = async (did) => ({ did, handle: did.slice(8) })
  const { members, former } = await s.run('members')
  assert.deepEqual(former, [
    { did: eve, records: 'readable', name: '@eve.example' },
    { did: fay, records: 'readable', name: '@fay.example' },
  ])
  // Eve can read, and stays among the members too.
  assert(members.some((m) => m.did === eve && m.read))
  assert(!members.some((m) => m.did === fay))
  s.options.resolve = undefined

  const review = await s.run('hide', fay)
  assert.deepEqual([review.op, review.change.member], ['hide', fay])
  await assert.rejects(
    s.run('hide', bob),
    refused(2, /can still share here\. .*--hide-all/),
  )
  // Another list by then has to be reviewed again.
  await list(s, fay)
  s.rows.get(formerNote + '/' + keyOf(fay)).cid = 'another'
  await assert.rejects(
    s.run('hide', fay, '--approve', review.approval),
    refused(2, /Preview again/),
  )
  s.fails = ['store']
  await assert.rejects(
    s.approve('hide', fay),
    refused(1, /^We couldn't hide what this account shared, so it can still/, 'not-hidden'),
  )
  const { approval } = await s.run('hide', fay)
  s.fails = ['store']
  const { standing } = s.project
  let looks = 0
  s.project.standing = () => (looks++ ? Promise.reject(nothing()) : standing())
  await assert.rejects(
    s.run('hide', fay, '--approve', approval),
    refused(1, /couldn't check whether everything is hidden/, 'hiding-unknown'),
  )
  s.project.standing = standing
  s.lost = ['store']
  assert.match((await s.approve('hide', fay)).about, /^Hidden\. Open pages may show/)
  s.lost = []
  assert.match((await s.run('hide', fay)).about, /Nothing was changed\.$/)
  assert.equal((await s.run('members')).former.find((f) => f.did === fay).records, 'hidden')
  // If the owner can't get the list of who shared, the members still come.
  s.active = undefined
  assert.match(
    (await s.run('members')).formerIncomplete,
    /^Accounts that can no longer share here may be missing/,
  )
})
