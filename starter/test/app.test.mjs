import test from 'node:test'
import assert from 'node:assert/strict'
import { run } from '../src/app.mjs'
import { digest, document } from '../src/manager.mjs'
import { readable } from '../src/observe.mjs'
import { convert, offer, presets } from '../src/record.mjs'
import * as source from '../src/source.mjs'
import { project, validate } from './contract.mjs'
import { cid, fixture, friend, message } from './manager.mjs'

test('every item in every preset fits the Lexicon and the lens', async (t) => {
  const { world } = await fixture(t)
  const opened = await source.open(world.selector)
  const rows = await source.list(opened)
  assert.equal(rows.length, world.count)
  for (const { id } of rows)
    for (const preset of presets) {
      const item = await source.read(opened, id)
      const record = convert(item, { preset: preset.id, source: opened, links: [] })
      validate(record)
      const named = project(record).passages.filter((p) => p.field === 'source')
      assert.deepEqual(
        named.map((p) => p.anchor),
        [id],
        'one source passage names the item',
      )
      assert(Buffer.byteLength(JSON.stringify(record)) <= 65536)
    }
})

test('every choice names the passages it allows, and its records keep to them', async (t) => {
  const { world } = await fixture(t)
  const opened = await source.open(world.selector)
  const known = new Set(document.lenses[0].passages.map((p) => p.field))
  for (const { id: preset, fields } of presets) {
    assert(fields?.length, preset + ' has no fields, so Droidspace cannot hold its limit')
    assert.equal(new Set(fields).size, fields.length, preset)
    for (const field of fields) assert(known.has(field), 'not in the lens: ' + field)
    assert(fields.includes('source'), 'readers need source to order observations')
    for (const { id } of await source.list(opened)) {
      const item = await source.read(opened, id)
      const record = convert(item, { preset, source: opened, links: [] })
      for (const { field } of project(record).passages)
        assert(fields.includes(field), preset + ' shares ' + field)
    }
  }
})

test('a record that no reader could see is refused by its cause', () => {
  const lens = {
    title: 'title',
    passages: [
      { field: 'source', anchor: 'id', text: 'name.full' },
      { field: 'note', each: 'notes', anchor: 'id', text: 'text', authorId: 'by' },
      { field: 'note', each: 'unsigned', anchor: 'id', text: 'text' },
    ],
  }
  const note = { id: 'n1', by: 'robin', text: 'x' }
  const good = { id: 'a', title: 't', name: { full: 'n' }, notes: [note], unsigned: [] }
  const check = (change) => readable({ ...good, ...change }, lens)
  check({ unsigned: [{ id: 'n2', text: 'x' }] })
  const many = Array.from({ length: 256 }, (_, i) => ({ ...note, id: 'n' + i }))
  for (const [change, message] of [
    [{ notes: [note, { ...note, id: 'n2', by: '' }] }, /note n2 has no text at by/],
    [{ notes: [{ id: 'n1', text: 'x' }] }, /note n1 has no text at by/],
    [{ notes: [{ ...note, text: ' ' }] }, /note n1 has no text at text/],
    [{ notes: [note, { ...note, id: undefined }] }, /notes\[1\] has no text at id/],
    [{ name: undefined }, /source a has no text at name\.full/],
    [{ title: '' }, /The record has no text at title/],
    [{ notes: undefined }, /no list at notes/],
    [{ unsigned: [note] }, /note n1 is there twice/],
    [{ notes: many }, /257 passages/],
  ])
    assert.throws(() => check(change), message)
})

test('publish and offer send the lens and one named source', async (t) => {
  const { world } = await fixture(t)
  const calls = []
  const context = { call: async (...args) => calls.push(args), source }
  await run(['publish'], context)
  await run(['offer', world.selector, '--approve', message], context)
  const described = offer(await source.open(world.selector))
  assert.deepEqual(calls, [
    [['catalog', 'publish'], document],
    [['apps', 'offer', digest, '--approve', message], described],
  ])
  assert(!JSON.stringify(described).includes(world.selector), 'a local path is private')
})

test('inspect prints a record and asks the manager nothing', async (t) => {
  const f = await fixture(t)
  const { selector, preset, item } = f.world
  validate((await f.run('inspect', selector, preset, item)).record)
  await assert.rejects(f.run('inspect', selector, preset, 'no-such-item'))
  await assert.rejects(f.run('inspect', selector, 'nope', item), /preset/)
  assert.deepEqual(f.calls, [])
})

test('a shared item is reviewed, reread and linked to an exact message', async (t) => {
  const f = await fixture(t)
  const args = ['share', f.world.selector, cid, f.world.item, '--message', message]
  const preview = await f.run(...args)
  assert.equal(preview.context, 'Fix the gauge')
  assert.deepEqual(preview.value.links, [{ target: f.target }])
  f.world.edit()
  await assert.rejects(f.run(...args, '--approve', preview.approval), /fresh review/)
  assert.equal(f.records.length, 0)
  assert.equal((await f.approve(...args)).created, true)
  assert.equal((await f.approve(...args)).created, false, 'the same item is not repeated')
  // A later sync keeps the reviewed link, also after lost state.
  for (const end of [() => f.run('disconnect'), () => f.store.remove(), () => {}]) {
    await f.connect()
    await f.run('sync')
    assert.equal(f.of(f.world.item).length, 1)
    await end()
  }
  f.world.quietEdit()
  await f.run('sync')
  assert.deepEqual(f.of(f.world.item)[1].links, preview.value.links)
  f.target.space += 'x'
  await assert.rejects(f.run(...args), /visible message/)
})

test('a shared item never loses its link to a silent writer', async (t) => {
  const f = await fixture(t)
  const args = ['share', f.world.selector, cid, f.world.item]
  const again = [...args, '--message', message]
  await f.approve(...again)
  f.world.edit()
  f.unreadable = [{ repo: friend, reason: 'unavailable' }]
  for (const each of [args, again])
    await assert.rejects(f.run(...each), /not written.*friend\.example.*Try again later/)
  f.unreadable = []
  assert.deepEqual((await f.run(...args)).value.links, [{ target: f.target }])
  f.gone = true
  await assert.rejects(f.run(...again), /unavailable or changed/)
  assert.deepEqual((await f.run(...args)).value.links, [])
  // Its own earlier records look absent if its server is silent.
  f.world.quietEdit()
  const own = { repo: f.release.publisher, reason: 'unavailable' }
  f.fail = ({ op }) => {
    if (op === 'memory') f.unreadable = [own]
    if (op === 'capture') f.unreadable = []
  }
  await assert.rejects(f.run(...args), /Try again later/)
})

test('a share that readers could not put in order is refused', async (t) => {
  const f = await fixture(t)
  const args = ['share', f.world.selector, cid, f.world.item]
  await f.approve(...args)
  f.world.quietEdit()
  await assert.rejects(f.run(...args), /no later time/)
})

test('an installation that is not exactly this offer is refused', async (t) => {
  for (const mutate of [
    (f) => (f.head.enabled = false),
    (f) => (f.head.status = 'disconnected'),
    (f) => (f.head.cid = 'other'),
    (f) => (f.head.publisher = 'did:web:other.example'),
    (f) => (f.release.digest = 'other'),
    (f) => (f.release.key = 'other'),
    (f) => (f.release.summary = 'Something else'),
    (f) => f.audience.push(['did:web:new.example', true, false]),
    (f) => (f.tamper = { writer: 'did:web:other.example' }),
    (f) => (f.tamper = { value: {} }),
  ]) {
    const f = await fixture(t)
    mutate(f)
    await assert.rejects(f.run('connect', f.world.selector, cid), /changed/, String(mutate))
    assert.deepEqual([f.records, f.reports], [[], []])
  }
})

test('unknown commands, stray arguments and misplaced approvals are refused', async (t) => {
  const f = await fixture(t)
  for (const args of [
    ['nope'],
    ['share', f.world.selector],
    ['status', 'extra'],
    ['sync', '--approve', message],
    ['connect', f.world.selector, cid, '--approve', 'short'],
    ['share', f.world.selector, cid, f.world.item, '--note', message],
  ])
    await assert.rejects(f.run(...args), /help|approval/)
  assert.deepEqual(f.calls, [])
})
