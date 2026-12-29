// The documented app journey, using only published commands from separate
// processes. The forum app and the shim import nothing from src/.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { practice } from '../scripts/practice.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const base = mkdtempSync(join(tmpdir(), 'practice-'))
const dir = join(base, 'space')
const stop = new AbortController()
let space, people, serving
const start = (file, args, input = '') =>
  new Promise((done) => {
    const child = spawn(file, args, { cwd: root })
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d))
    child.stderr.setEncoding('utf8').on('data', (d) => (err += d))
    child.on('close', (code) => done({ code, out, err }))
    child.stdin.end(input)
  })
async function cli(profile, args, input, desk = dir) {
  const flags = profile ? ['--profile', profile] : []
  const result = await start(
    join(desk, 'droidspace'),
    [...flags, ...args],
    input && JSON.stringify(input),
  )
  const { code, out } = result
  // With exit code 2, the reason. A manual or an unknown failure has none.
  if (!code || (code === 2 && out)) assert.match(out, /^.+\n$/, 'one line of JSON')
  else assert.equal(out, '')
  return { ...result, value: out ? JSON.parse(out) : undefined }
}
async function approve(profile, args, input) {
  const { code, value, err } = await cli(profile, args, input)
  assert.equal(code, 0, err)
  const result = await cli(profile, [...args, '--approve', value.approval], input)
  assert.equal(result.code, 0, result.err)
  return result.value
}
const example = (args) =>
  JSON.parse(
    spawnSync(process.execPath, ['examples/community/discourse-app.mjs', ...args], {
      cwd: root,
      encoding: 'utf8',
    }).stdout,
  )

before(async () => {
  await new Promise((ready, failed) => {
    serving = practice(dir, stop.signal, (details) => {
      ;({ space, people } = details)
      ready()
    })
    serving.catch(failed)
  })
})
after(async () => {
  stop.abort()
  await serving
  assert(!existsSync(join(dir, 'ready')))
  const late = await cli('reader', ['whoami'])
  assert.match(late.err, /has stopped/)
  assert.equal(late.code, 1, 'an outage is not a refusal')
  rmSync(base, { recursive: true, force: true })
})

test('an app is offered, installed, used, cited and disconnected from outside', async () => {
  const { alice, bob } = people
  const login = (name, person, role) =>
    cli(name, ['login', person.pds, space, role]).then((r) =>
      assert.equal(r.code, 0, r.err),
    )
  await login('offers', bob, 'provider')
  await login('manager', alice, 'manager')
  await login('forum', bob, 'worker:example.discourse.topic')
  const lens = JSON.parse(
    readFileSync(join(root, 'examples/community/discourse.json'), 'utf8'),
  )
  const mapping = await approve('offers', ['catalog', 'publish'], lens)
  const offer = await approve(
    'offers',
    ['apps', 'offer', mapping.ref.rkey],
    example(['offer']),
  )
  await approve('manager', ['apps', 'install', bob.did, offer.ref.rkey, 'topic'])
  const { value: listed } = await cli('forum', ['apps', 'list'])
  const [{ cid }] = listed.installations
  const topic = example(['capture', '--sample'])
  assert.equal((await approve('forum', ['apps', 'capture', cid], topic)).created, true)
  assert.equal((await approve('forum', ['apps', 'capture', cid], topic)).created, false)

  // A stranger with the reader's folder and nothing else.
  const desk = join(dir, 'reader')
  const found = await cli(null, ['evidence', 'winter', 'timetable'], undefined, desk)
  const [match] = found.value.matches
  assert.equal(match.ref.repo, bob.did)
  // The preview names the key, so an app can tell that readers have this record.
  const { value: same } = await cli('forum', ['apps', 'capture', cid], topic)
  assert.equal(same.rkey, match.ref.rkey)
  const { value: quoted } = await cli(null, ['quote', match.citation], undefined, desk)
  assert.match(quoted.passage.text, /winter timetable/i)
  const log = readFileSync(join(dir, 'log.jsonl'), 'utf8')
  const query = log
    .trim()
    .split('\n')
    .map(JSON.parse)
    .find(({ args }) => args[0] === 'evidence')
  assert.equal(query.total, found.value.total)
  assert.deepEqual(query.returned[0], { in: 'matches', id: match.id, cid: match.ref.cid })
  assert(!log.includes(quoted.passage.text), 'results are logged without their text')

  // The owner has the right role for the collection, but did not offer the app.
  await login('owner-forum', alice, 'worker:example.discourse.topic')
  const counts = { at: '2026-05-01T12:00:00.000Z', processed: 1, failed: 0, remaining: 0 }
  for (const [args, input] of [
    [['apps', 'capture', cid], topic],
    [['apps', 'report', cid], counts],
  ]) {
    const other = await cli('owner-forum', args, input)
    assert.equal(other.code, 2)
    assert.match(other.err, /^Only the writer who offered this app can use it/)
    assert.deepEqual(other.value, { refused: other.err.trim() })
  }
  await approve('forum', ['apps', 'report', cid], counts)
  const stopped = '2026-05-02T12:00:00.000Z'
  await approve('forum', ['apps', 'report', cid], { at: stopped, stopped: true })

  await approve('manager', ['apps', 'disconnect', 'example.discourse.topic'])
  const [ended] = (await cli('reader', ['apps', 'list'])).value.installations
  assert.equal(ended.status, 'disconnected')
  assert.equal(ended.report.installation, cid)
  assert.deepEqual([ended.report.processed, ended.report.ended], [1, true])
  const { value: still } = await cli(null, ['quote', match.citation], undefined, desk)
  assert.deepEqual(still.resource.app.report, { ...counts, ended: true })
  assert.equal(still.resource.app.stopped, stopped)
  const refused = await cli('forum', ['apps', 'capture', cid], topic)
  assert.equal(refused.code, 2)
  assert.match(refused.err, /disconnected or changed/)
  assert.equal((await cli(null, ['quote', match.citation], undefined, desk)).code, 0)
})
const card = (at, title) => ({
  $type: 'example.board.card',
  format: 'card/1',
  key: 'card-1',
  title,
  at,
})
test('an app that lost its state rebuilds it by browsing', async () => {
  const { alice, bob } = people
  for (const [name, person, role] of [
    ['cards-lens', bob, 'publisher'],
    ['curator', alice, 'curator'],
    ['cards', bob, 'source:example.board.card'],
  ])
    assert.equal((await cli(name, ['login', person.pds, space, role])).code, 0)
  const { ref } = await approve('cards-lens', ['catalog', 'publish'], {
    version: 1,
    lenses: [
      {
        collection: 'example.board.card',
        version: 1,
        when: { path: 'format', equals: 'card/1' },
        kind: 'card',
        title: 'title',
        revision: 'at',
        losses: ['None known'],
        passages: [{ field: 'source', anchor: 'key', text: 'title' }],
      },
    ],
  })
  await approve('curator', ['catalog', 'enable', bob.did, ref.rkey])
  const times = ['2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z']
  for (const at of times)
    await approve('cards', ['catalog', 'capture'], card(at, 'Order seeds ' + at))
  const rows = async (...flags) => {
    const { value } = await cli('reader', ['memory', ...flags])
    return value.items
      .filter((r) => r.source === 'example.board.card')
      .map((r) => [r.sourceAnchor, r.revision, r.observation.status])
      .sort()
  }
  const latest = ['card-1', times[1], 'latest']
  assert.deepEqual(await rows(), [latest])
  assert.deepEqual(await rows('--all'), [['card-1', times[0], 'superseded'], latest])
})
test('a request that can only fail again exits 2', async () => {
  const raw = (profile, args, input) =>
    start(join(dir, 'droidspace'), ['--profile', profile, ...args], input)
  const capture = ['catalog', 'capture']
  const next = JSON.stringify(card('2026-01-03T00:00:00Z', 'Order bulbs'))
  const stale = 'f'.repeat(64)
  const { value } = await cli('owner', ['threads'])
  assert.deepEqual(value.items, [])
  for (const [profile, args, input, text] of [
    ['cards', capture, '{', /^Invalid JSON input\.\n$/],
    [
      'cards',
      capture,
      '{"$type":"example.board.card"}',
      /does not match the enabled lens: [\w.[\]]+ is missing\./,
    ],
    ['cards', [...capture, '--approve', stale], next, /Review the changed record/],
    ['writer', capture, next, /source:COLLECTION profile/],
    ['reader', capture, next, /Writer access required/],
    ['cards', capture, 'x'.repeat(131073), /exceeds 128 KiB/],
    ['cards', ['apps', 'capture', 'bafyother'], next, /worker:COLLECTION profile/],
    [
      'reader',
      ['quote', 'dsc1_' + stale],
      '',
      /Citation unavailable.*switched off.*evidence/,
    ],
    ['owner', ['decision', stale, stale], 'Yes', /^Record missing/],
    ['nobody', ['whoami'], '', /Unknown profile/],
    ['reader', ['apps'], '', /^Space apps/],
  ]) {
    const result = await raw(profile, args, input)
    assert.match(result.err, text)
    assert.equal(result.code, 2, args.join(' ').slice(0, 80) + ' ' + result.err)
  }
  const preview = await raw('cards', capture, next)
  assert.equal(preview.code, 0)
  assert.equal(JSON.parse(preview.out).preview, true)
})
test('a draft with a problem exits 2 and still prints what it found', async () => {
  const check = async (draft) => {
    const desk = join(dir, 'droidspace')
    const { code, out, err } = await start(desk, ['check-draft'], draft)
    assert.equal(err, '')
    return [code, JSON.parse(out).outcome]
  }
  assert.deepEqual(await check('See dsc1_12ab….'), [2, 'problems'])
  assert.deepEqual(await check('Nothing is quoted here.'), [0, 'nothing-to-check'])
})

test('a handoff opens its own thread in a Space that holds only app records', async () => {
  const raw = (profile, args, text) =>
    start(join(dir, 'droidspace'), ['--profile', profile, ...args], text)
  const json = async (...call) => {
    const { code, out, err } = await raw(...call)
    assert.equal(code, 0, err)
    return JSON.parse(out)
  }
  const refused = async (text, ...call) => {
    const { code, err } = await raw(...call)
    assert.match(err, text)
    assert.equal(code, 2, err)
  }
  const threads = async () => (await json('reader', ['threads'], '')).items
  assert.deepEqual(await threads(), [])
  const [found] = (await json('writer', ['evidence', 'order seeds'], '')).matches
  assert.equal(found.source, 'example.board.card')
  const text = 'Result: seeds are due.\nEvidence: ' + found.citation + ' is the card.'
  const open = ['handoff', '--new', 'Handoff: spring order']

  // Always another digit, whatever this run's citation starts with.
  const wrong = text.replace(
    /dsc1_(.)/,
    (_, digit) => 'dsc1_' + (digit === 'f' ? '0' : 'f'),
  )
  await refused(/does not resolve/, 'writer', open, wrong)
  await refused(/Writer login/, 'reader', open, text)
  await refused(/title/, 'writer', ['handoff', '--new', ' '], text)
  await refused(/title/, 'writer', ['handoff', '--new', 'x'.repeat(301)], text)
  const preview = await json('writer', open, text)
  assert.equal(preview.opens.title, open[2])
  assert.equal(preview.writer, people.bob.did)
  assert(preview.readers.includes(people.carol.did))
  assert.equal(preview.evidence[0].citation, found.citation)
  assert.match(preview.notice, /opens a new conversation/)
  const confirm = ['--approve', preview.approval]
  await refused(
    /^Request failed/,
    'writer',
    ['handoff', '--new', 'Other', ...confirm],
    text,
  )
  await refused(/^Request failed/, 'writer', [...open, ...confirm], text + ' More.')
  await approve('owner', ['remove', people.carol.did])
  await refused(/^Request failed/, 'writer', [...open, ...confirm], text)
  await approve('owner', ['grant', people.carol.did, 'reader'])
  assert.deepEqual((await json('writer', ['threads'], '')).items, [], 'nothing was written')

  const sent = await json('writer', [...open, ...confirm], text)
  const again = await json('writer', [...open, ...confirm], text)
  assert.deepEqual([again.id, again.created], [sent.id, false])
  const [thread, ...others] = await threads()
  assert.deepEqual([thread.id, thread.title, others], [sent.threadId, open[2], []])
  const { matches } = await json('reader', ['evidence', 'seeds are due'], '')
  assert.deepEqual(
    matches.map((m) => m.id),
    [sent.id],
  )
  const checked = await json('reader', ['handoff', 'check', sent.id], '')
  assert.equal(checked.evidence[0].status, 'verified')
  assert.equal(checked.evidence[0].id, found.id)
  // writer only shared the card. The check doesn't let it pass for the author.
  assert(!('authorId' in checked.evidence[0]))
  assert.match(checked.evidence[0].author, /^Not recorded\. writer shared this copy/)

  // An existing thread needs no message to cite either.
  const more = 'Result: still due. Evidence: ' + found.citation
  const reply = await json('writer', ['handoff', thread.id], more)
  assert(!('opens' in reply))
  await json('writer', ['handoff', thread.id, '--approve', reply.approval], more)
  assert.equal((await threads()).length, 1)
})
test('a turn key that is taken says so', async () => {
  const share = (thread, prompt) => [
    ['share', thread, 'turn-1'],
    { title: 'About ' + thread, prompt, reply: 'Yes.' },
  ]
  await approve('writer', ...share('seeds', 'Is it spring?'))
  const [args, input] = share('bulbs', 'Is it autumn?')
  // Before anyone reviews it, and nothing to approve.
  const taken = await cli('writer', args, input)
  assert.match(taken.err, /^Turn key already used for another exchange/)
  assert.equal(taken.code, 2)
})
test('Bob takes the agreement back, and agrees again in both ways', async () => {
  const { bob } = people
  const json = async (...args) => {
    const { code, value, err } = await cli(...args)
    assert.equal(code, 0, err)
    return value
  }
  const signIn = (name, role) => json(name, ['login', bob.pds, space, role])
  const share = [
    ['share', 'bulbs', 'turn-2'],
    { title: 'About bulbs', prompt: 'How deep?', reply: 'Ten centimetres.' },
  ]
  async function takeBack() {
    await signIn('take-agreement', 'withdraw:agreement')
    await approve('take-agreement', ['withdraw', 'agreement'])
    assert.deepEqual(await json('take-agreement', ['logout']), {
      signedOut: 'take-agreement',
    })
  }
  // This Space starts with Bob's agreement, so that an app can be tried at once.
  await signIn('agree', 'agreement')
  const there = await json('agree', ['agree'])
  assert.deepEqual(
    [there.status, there.created, there.approval],
    ['agreed', false, undefined],
  )

  await takeBack()
  const roots = card('2026-01-04T00:00:00Z', 'Order roots')
  const alone = await cli('cards', ['catalog', 'capture'], roots)
  assert.equal(alone.code, 2)
  assert.equal(alone.value.needs, 'agreement')
  const agreed = await approve('agree', ['agree'])
  assert.deepEqual([agreed.status, agreed.created], ['agreed', true])
  await json('agree', ['logout'])
  assert.match((await cli('agree', ['agree'])).err, /^Unknown profile/)

  // The name is free again. A writer's sign-in agrees with its first share.
  await takeBack()
  const preview = await json('writer', ...share)
  assert(preview.agreement.text)
  await approve('writer', ...share)
  await signIn('agree', 'agreement')
  assert.equal((await json('agree', ['agree'])).status, 'agreed')
  await json('agree', ['logout'])
})
test('a sign-in or sign-out that would not work for real, or break a folder, is refused', async () => {
  const { bob } = people
  for (const [role, text] of [
    ['manager', /^Sign in as the Space owner to manage lenses or apps/],
    ['curator', /^Sign in as the Space owner to manage lenses or apps/],
    ['owner', /^Unexpected Space owner or project type/],
  ]) {
    const { code, err } = await cli('not-mine', ['login', bob.pds, space, role])
    assert.match(err, text)
    assert.equal(code, 2, role)
  }
  assert.match((await cli('not-mine', ['whoami'])).err, /^Unknown profile/)

  // Without a profile, a command here means the reader, whose folder can't sign in again.
  for (const profile of [null, 'reader', 'checker']) {
    const { code, err } = await cli(profile, ['logout'])
    assert.match(err, /^The reader and checker folders need this sign-in/)
    assert.equal(code, 2)
  }
  for (const name of ['reader', 'checker'])
    assert.equal((await cli(null, ['whoami'], undefined, join(dir, name))).code, 0)
})
test('the reader folder cannot write, sign in or borrow another profile', async () => {
  const desk = join(dir, 'reader')
  for (const [profile, args] of [
    ['owner', ['threads']],
    ['writer', ['whoami']],
    ['new', ['login', people.bob.pds, space, 'writer']],
    ['reader', ['login', people.bob.pds, space, 'writer']],
    ['reader', ['grant', people.carol.did, 'writer']],
    ['reader', ['logout']],
  ])
    assert.equal((await cli(profile, args, undefined, desk)).code, 2, args.join(' '))
  // An agent's shell may leave standard input open for good.
  const open = spawn(join(desk, 'droidspace'), ['whoami'], { cwd: root })
  const [code] = await once(open, 'exit', { signal: AbortSignal.timeout(20_000) })
  open.stdin.destroy()
  assert.equal(code, 0)
  const log = readFileSync(join(dir, 'log.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse)
  assert(log.some((line) => line.desk === 'reader' && !line.ok))
  // Lost access lasts until the owner acts.
  await approve('owner', ['remove', people.carol.did])
  const gone = await cli(null, ['memory'], undefined, desk)
  assert.match(gone.err, /^Space unavailable/)
  assert.equal(gone.code, 2)
  assert.match((await start(join(desk, 'droidspace'), ['help'])).out, /Space apps/)
})
test('a kept Space answers two separate readers until it is stopped', async () => {
  const kept = join(base, 'kept')
  const readers = join(base, 'readers')
  const keep = (...args) => start(process.execPath, ['scripts/practice-keep.mjs', ...args])
  const started = await keep('start', kept, '--readers', readers)
  try {
    assert.equal(started.code, 0, started.err)
    assert.match(started.out, /practice:stop/)
    assert.equal((await keep('start', kept)).code, 1, 'it never takes over a running Space')
    const who = []
    for (const name of ['reader', 'checker']) {
      const desk = join(readers, name)
      const { value } = await cli(null, ['whoami'], undefined, desk)
      who.push(value.identifier)
      assert.equal((await cli('owner', ['threads'], undefined, desk)).code, 2)
      const thread = ['share', 'a', 'b']
      const said = { title: 'A', prompt: 'B', reply: 'C' }
      assert.notEqual((await cli(null, thread, said, desk)).code, 0)
    }
    assert.notEqual(who[0], who[1])
    assert(!existsSync(join(kept, 'reader')))
  } finally {
    assert.equal((await keep('stop', kept)).code, 0)
  }
  const after = await cli(null, ['whoami'], undefined, join(readers, 'checker'))
  assert.match(after.err, /has stopped/)
  assert(existsSync(join(kept, 'log.jsonl')))
  assert.equal((await keep('stop', kept)).code, 1)
})
