// The files of each Space, kept apart. All data is invented.
import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { inspect } from 'node:util'
import { cidForLex } from '@atproto/lex-cbor'
import { format, keyFolder, spaceFiles } from '../src/space-files.mjs'

const [mira, jonas] = ['did:web:mira.example.org', 'did:web:jonas.example.org']
const message = 'at.droidspace.project.message'
const hour = 60 * 60 * 1000
const spaceOf = (owner, name) => `at:space/${owner}/at.droidspace.project/${name}`

// Same names, same keys, same times. Only the marker word tells whose text it is.
async function content(space, mark, { rev = '3l'.padEnd(13, '2'), leaveOut = [] } = {}) {
  const writers = [mira, jonas].map((did) => ({
    ...{ did, rev, data: 'ab'.repeat(32) },
    state: Buffer.alloc(2048, 7).toString('base64'),
  }))
  const rows = []
  const texts = new Map()
  for (const [writer, { did }] of writers.entries()) {
    const records = []
    for (let i = 0; i < 6; i++) {
      const rkey = 'key' + i
      if (leaveOut.includes(rkey)) continue
      const record = { $type: message, text: `${mark} words of ${did}, ${i}` }
      const kept = i !== 5
      const cid = (await cidForLex(record)).toString()
      const at = { writer, collection: message, rkey, cid }
      rows.push({
        ...{ ...at, kind: 'message', title: `${mark} title ${i}`, current: true, kept },
        ...{ createdAt: '2026-05-01T00:00:00.000Z', author: did },
        links: i ? [{ kind: 'replyTo', row: rows.length - 1 }] : [],
      })
      if (kept) records.push({ collection: message, rkey, record })
    }
    texts.set(did, records)
  }
  return { index: { format, space, choices: 'cd'.repeat(32), writers, rows }, texts }
}

function place(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'droidspace-files-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const time = { now: Date.parse('2026-12-29T12:00:00Z') }
  const open = (more = {}) =>
    spaceFiles({
      directory: join(root, 'files'),
      keys: keyFolder(join(root, 'keys')),
      clock: () => time.now,
      ...{ ...options, ...more },
    })
  const all = (dir) =>
    (existsSync(join(root, dir))
      ? readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
      : []
    )
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
  return { root, time, open, files: () => all('files'), keys: () => all('keys') }
}
const enter = (store, time, space) => store.files.open(store.admit(space, time.now))
const code = (expected) => (error) => {
  assert.equal(error.code, expected, inspect(error))
  return true
}
const marksIn = (value, marks) => {
  const text = typeof value === 'string' ? value : inspect(value, { depth: Infinity })
  return marks.filter((mark) => text.includes(mark))
}
/** The Space's folder, by what changes when only this one is saved. */
async function folderOf(p, store, space, made) {
  const before = new Set(p.files())
  await enter(store, p.time, space).save(made)
  const [file] = p.files().filter((name) => !before.has(name))
  return dirname(file)
}

test('what was saved comes back, sealed on disk and frozen in memory', async (t) => {
  const p = place(t)
  const store = p.open()
  const space = spaceOf(mira, 'garden')
  const made = await content(space, 'MARKa')
  const first = enter(store, p.time, space)
  assert.equal(await first.index(), undefined)
  assert.equal(await first.text(mira), undefined)
  const saved = await first.save(made)
  assert.deepEqual(saved, made.index)
  // From memory, and from the disk.
  for (const from of [store, p.open()]) {
    const held = enter(from, p.time, space)
    const index = await held.index()
    assert.deepEqual(index, made.index)
    assert.throws(() => (index.rows[0].title = 'x'), TypeError)
    assert.throws(() => index.rows[1].links.push({}), TypeError)
    const text = await held.text(jonas)
    assert.equal(text.size, 5)
    const { record, cid } = text.get(message + '/key3')
    assert.deepEqual(record, made.texts.get(jonas)[3].record)
    assert.equal(cid, made.index.rows.find((r) => r.writer === 1 && r.rkey === 'key3').cid)
    assert.equal(await held.text('did:web:somebody.example'), undefined)
  }
  // Nothing on the disk says whose it is, not even to somebody who knows the address.
  const { createHash } = await import('node:crypto')
  const known = [space, mira, jonas, 'garden', 'MARKa', message]
  const hashes = known.flatMap((text) =>
    ['hex', 'base64url'].map((as) => createHash('sha256').update(text).digest(as)),
  )
  for (const file of [...p.files(), ...p.keys()]) {
    assert.equal(statSync(file).mode & 0o777, 0o600)
    const bytes = readFileSync(file)
    for (const text of [...known, ...hashes])
      assert(!bytes.includes(text) && !file.slice(p.root.length).includes(text))
  }
  // What the caller goes on doing with its own copy changes nothing here.
  made.index.rows[0].title = 'changed'
  assert.equal((await enter(store, p.time, space).index()).rows[0].title, 'MARKa title 0')
})

test('what the caller changes during a save is not saved', async (t) => {
  const p = place(t)
  const space = spaceOf(mira, 'garden')
  const made = await content(space, 'MARKa')
  // Each record changes as soon as the module asks for the next one.
  const changing = function* (records) {
    for (const each of records) {
      yield each
      each.record.text = 'changed later'
    }
  }
  const texts = new Map([...made.texts].map(([did, all]) => [did, changing(all)]))
  await enter(p.open(), p.time, space).save({ index: made.index, texts })
  const text = await enter(p.open(), p.time, space).text(mira)
  assert.equal(text.size, 5)
  for (const { cid, record } of text.values())
    assert.equal(cid, (await cidForLex(record)).toString())
})

// Each function that a reader can call. A new one fails the test below until it is here.
const inside = {
  index: (held) => held.index(),
  text: async (held) => [await held.text(mira), await held.text(jonas)],
  confirm: async (held) => held.confirm(await held.index()),
  save: async (held, made) => held.save({ ...made, from: await held.index() }),
}
const outside = {
  open: async (store, access) => store.files.open(access),
  forget: (store, access, space) => store.files.forget(space),
  sweep: (store) => store.files.sweep(),
}
const crowd = [
  [mira, 'garden'],
  [jonas, 'garden'],
  [mira, 'garden2'],
  [mira, 'Garden'],
  [jonas, 'gardens'],
].map(([owner, name], i) => ({ space: spaceOf(owner, name), mark: `MARK${i}x` }))

// Asks all Spaces at the same time in random order, and counts whatever shows a marker of
// another Space.
async function mixing(p, store) {
  const marks = crowd.map(({ mark }) => mark)
  const made = await Promise.all(crowd.map(({ space, mark }) => content(space, mark)))
  let [leaks, own] = [0, 0]
  const look = (value, mark) => {
    const found = marksIn(value, marks)
    if (found.includes(mark)) own++
    if (found.some((other) => other !== mark)) leaks++
  }
  let seed = 11
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n
  const calls = []
  for (let round = 0; round < 12; round++)
    for (const [i, { space, mark }] of crowd.entries())
      for (const name of [...Object.keys(inside), ...Object.keys(outside)])
        calls.push({ at: next(1e9), name, space, mark, made: made[i] })
  calls.sort((a, b) => a.at - b.at)
  const run = async ({ name, space, mark, made }, i) => {
    // Not every time, or there is seldom anything to see.
    if (name === 'forget' && next(9)) return
    await new Promise((resolve) => setTimeout(resolve, i % 5))
    p.time.now++
    const access = store.admit(space, p.time.now)
    const act = inside[name]
      ? async () => inside[name](store.files.open(access), made)
      : async () => outside[name](store, access, space)
    const answer = await act().catch((error) => {
      assert.match(String(error.code), /^(outdated|no-access)$/, inspect(error))
      assert.deepEqual(marksIn(error, ['garden', 'Garden', 'did:']), [])
      return error
    })
    look(answer, mark)
  }
  // In crowds, because each deletion ends whatever else is still on its way to that Space.
  while (calls.length) await Promise.all(calls.splice(0, 25).map(run))
  return { leaks, own }
}

test('no Space shows anything of another one', async (t) => {
  const said = []
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream)
    t.mock.method(stream, 'write', (chunk, ...rest) => {
      if (/MARK\d|garden/i.test(String(chunk))) said.push(String(chunk))
      return write(chunk, ...rest)
    })
  }
  const p = place(t)
  const store = p.open()
  assert.deepEqual(Object.keys(store).sort(), ['admit', 'files'])
  assert.deepEqual(Object.keys(store.files).sort(), Object.keys(outside).sort())
  const held = enter(store, p.time, crowd[0].space)
  assert.deepEqual(Object.keys(held).sort(), Object.keys(inside).sort())

  const { leaks, own } = await mixing(p, store)
  assert.equal(leaks, 0)
  assert(own > 50, 'too little was there to see: ' + own)
  for (const file of p.files())
    assert(
      !/MARK\d|garden|did:/i.test(readFileSync(file, 'latin1') + file.slice(p.root.length)),
    )
  assert.deepEqual(said, [])
})

test('the same test finds a version that shares its files', async (t) => {
  const p = place(t)
  // All Spaces in one place, and somebody forgot the condition.
  const rows = new Map()
  const shared = {
    admit: (space) => ({ space }),
    files: {
      open: () => ({
        index: async () => [...rows.values()],
        text: async () => [...rows.values()],
        confirm: async () => {},
        save: async ({ index }) => rows.set(index.space, index),
      }),
      forget: async (space) => rows.delete(space),
      sweep: async () => {},
    },
  }
  assert((await mixing(p, shared)).leaks > 50)
})

test('swapped files, a wrong key and mixed up memory are refused', async (t) => {
  const [one, two] = crowd
  const setUp = async (options) => {
    const p = place(t, options)
    const store = p.open()
    const folders = []
    for (const { space, mark } of [one, two])
      folders.push(await folderOf(p, store, space, await content(space, mark)))
    return { p, store, folders }
  }
  const nothing = async ({ p }) => {
    const held = enter(p.open(), p.time, one.space)
    assert.equal(await held.index(), undefined)
    assert.deepEqual(
      [await held.text(mira), await held.text(jonas)],
      [undefined, undefined],
    )
  }
  // The index of another Space.
  let s = await setUp()
  copyFileSync(join(s.folders[1], 'index'), join(s.folders[0], 'index'))
  await nothing(s)
  // Whatever doesn't open is gone.
  assert(!s.p.files().some((file) => file.startsWith(s.folders[0])))

  // Its whole folder.
  s = await setUp()
  renameSync(s.folders[0], s.folders[0] + '-')
  renameSync(s.folders[1], s.folders[0])
  await nothing(s)

  // The key of another Space.
  s = await setUp()
  const [a, b] = s.folders.map((folder) =>
    s.p.keys().find((file) => file.includes(folder.split('/').at(-1))),
  )
  copyFileSync(b, a)
  await nothing(s)

  // The text of another writer, and of another Space.
  for (const from of [0, 1]) {
    s = await setUp()
    const texts = s.folders.map((folder) =>
      s.p.files().filter((file) => file.startsWith(folder) && !file.endsWith('/index')),
    )
    const [x, y] = texts[0]
    if (from) texts[0].forEach((file, i) => copyFileSync(texts[1][i], file))
    else {
      copyFileSync(x, x + '-')
      copyFileSync(y, x)
      renameSync(x + '-', y)
    }
    const held = enter(s.p.open(), s.p.time, one.space)
    assert.deepEqual(
      [await held.text(mira), await held.text(jonas)],
      [undefined, undefined],
    )
    assert.equal((await held.index()).space, one.space)
  }

  // Slots in memory by name, so that the two gardens share one.
  const p = place(t, { slotOf: (space) => space.split('/').at(-1) })
  const store = p.open()
  const refused = async (run) => {
    const told = await run().catch((error) => error)
    assert.equal(told.code, 'mixed')
    assert.deepEqual(marksIn(told, [one.mark, two.mark, 'garden', 'did:']), [])
  }
  const second = await content(two.space, two.mark)
  await enter(store, p.time, one.space).save(await content(one.space, one.mark))
  await refused(() => enter(store, p.time, two.space).save(second))
  // The slot is empty now, so this one takes it.
  await enter(store, p.time, two.space).save(second)
  await refused(() => enter(store, p.time, one.space).index())

  // A search service that mixes everything. Only an address with its CID counts, and the
  // words come from here.
  s = await setUp()
  const every = [one, two].map(async ({ space, mark }) => {
    const { index } = await content(space, mark)
    return index.rows.map((row) => ({ space, ...row, title: mark + ' from the service' }))
  })
  const hits = (await Promise.all(every)).flat()
  const { rows } = await enter(s.store, s.p.time, one.space).index()
  const shown = hits.flatMap((hit) =>
    rows.filter(
      (row) => row.cid === hit.cid && row.rkey === hit.rkey && row.writer === hit.writer,
    ),
  )
  assert.equal(shown.length, rows.length)
  assert.deepEqual(marksIn(shown, [two.mark, 'from the service']), [])
})

test('only a live check of access opens anything', async (t) => {
  const p = place(t)
  const store = p.open()
  const { space, mark } = crowd[0]
  const made = await content(space, mark)
  const refused = (run) => assert.rejects(async () => run(), code('no-access'))
  await enter(store, p.time, space).save(made)
  // Not an address, a copy, or the access of another store.
  const access = store.admit(space, p.time.now)
  for (const wrong of [undefined, space, { space }, { ...access }, Object.create(access)])
    await refused(() => store.files.open(wrong))
  await refused(() => p.open().files.open(access))
  assert.throws(() => store.admit('garden', p.time.now), code('invalid'))

  // It ends 60 seconds after the check was sent, for every function.
  const calls = Object.entries(inside).filter(([name]) => name !== 'index')
  const index = await enter(store, p.time, space).index()
  const each = async (held) => {
    await refused(() => held.index())
    await refused(() => held.text(mira))
    await refused(() => held.confirm(index))
    await refused(() => held.save({ ...made, from: index }))
  }
  assert.equal(calls.length, 3)
  const held = store.files.open(store.admit(space, p.time.now - 59000))
  assert(await held.index())
  p.time.now += 1001
  await each(held)
  // Nor does it live again if somebody sets the clock back.
  p.time.now -= 30000
  await each(held)
  // One that was sent later than now, because the clock was set back.
  await refused(() => store.files.open(store.admit(space, p.time.now + 1)))

  const ended = store.admit(space, p.time.now)
  const left = store.files.open(ended)
  ended.end()
  await each(left)
  await refused(() => store.files.open(ended))
})

test('an access that ends between open and save saves nothing', async (t) => {
  const p = place(t)
  const store = p.open()
  const { space, mark } = crowd[0]
  const held = enter(store, p.time, space)
  await held.save(await content(space, mark))
  const from = await held.index()
  const next = await content(space, mark + 'next')
  // While the files are written.
  const real = fs.rename
  const ends = t.mock.method(fs, 'rename', async (...args) => {
    p.time.now += 61000
    return real(...args)
  })
  syncBuiltinESMExports()
  await assert.rejects(held.save({ ...next, from }), code('no-access'))
  ends.mock.restore()
  syncBuiltinESMExports()
  for (const at of [store, p.open()])
    assert.deepEqual(marksIn(await enter(at, p.time, space).index(), [mark + 'next']), [])
})

test('an access that ends while the last text is written leaves the old index', async (t) => {
  const p = place(t)
  const store = p.open()
  const { space, mark } = crowd[0]
  const made = await content(space, mark)
  const held = enter(store, p.time, space)
  await held.save(made)
  const from = await held.index()
  // Only one text is new, so nothing but the index comes after it.
  const next = await content(space, mark + 'next', { rev: '3m'.padEnd(13, '2') })
  const index = {
    ...next.index,
    writers: [next.index.writers[0], made.index.writers[1]],
    rows: [...next.index.rows.slice(0, 6), ...made.index.rows.slice(6)],
  }
  const texts = new Map([[mira, next.texts.get(mira)]])
  const real = fs.rename
  let renamed = 0
  const ends = t.mock.method(fs, 'rename', async (...args) => {
    await real(...args)
    renamed++
    p.time.now += 61000
  })
  syncBuiltinESMExports()
  await assert.rejects(held.save({ index, texts, from }), code('no-access'))
  ends.mock.restore()
  syncBuiltinESMExports()
  assert.equal(renamed, 1)
  for (const at of [store, p.open()])
    assert.deepEqual(await enter(at, p.time, space).index(), made.index)
})

test('an old save never undoes a take-back', async (t) => {
  const { space, mark } = crowd[0]
  const all = await content(space, mark)
  const less = await content(space, mark, { rev: '3m'.padEnd(13, '2'), leaveOut: ['key2'] })
  const words = 'words of ' + mira + ', 2'
  for (const later of ['new', 'old']) {
    const p = place(t)
    const store = p.open()
    await enter(store, p.time, space).save(all)
    // Both began with the same index. Only one of them read after the take-back.
    const [a, b] = [enter(store, p.time, space), enter(store, p.time, space)]
    const [from, same] = [await a.index(), await b.index()]
    const [first, second] = later === 'old' ? [less, all] : [all, less]
    await a.save({ ...first, from })
    await assert.rejects(b.save({ ...second, from: same }), code('outdated'))
    await assert.rejects(b.confirm(same), code('outdated'))
    // Without a start, it's as old as can be.
    await assert.rejects(b.save(second), code('outdated'))
    // Whoever was refused reads again, and can then save.
    if (later === 'new') await b.save({ ...less, from: await b.index() })
    for (const at of [store, p.open()]) {
      const held = enter(at, p.time, space)
      assert(!(await held.index()).rows.some((row) => row.rkey === 'key2'))
      assert(!inspect(await held.text(mira)).includes(words))
    }
  }
  // An index that this module never gave out is no start.
  const p = place(t)
  const store = p.open()
  await assert.rejects(
    enter(store, p.time, space).save({ ...all, from: all.index }),
    code('outdated'),
  )
})

test('forgetting ends every access, also of a read that still runs', async (t) => {
  const p = place(t)
  const store = p.open()
  const [{ space, mark }, other] = crowd
  await enter(store, p.time, other.space).save(await content(other.space, other.mark))
  const kept = [p.files().length, p.keys().length]
  const made = await content(space, mark)
  const running = enter(store, p.time, space)
  await running.save(made)
  const from = await running.index()
  const sent = p.time.now
  p.time.now += 10
  const saving = running.save({ ...made, from }).catch((error) => error)
  await store.files.forget(space)
  assert([undefined, 'no-access'].includes((await saving).code))
  assert.deepEqual([p.files().length, p.keys().length], kept)
  await assert.rejects(running.save(made), code('no-access'))
  await assert.rejects(running.index(), code('no-access'))
  // Nor one whose check was sent before, and answered after.
  assert.throws(() => store.files.open(store.admit(space, sent)), code('no-access'))
  assert.deepEqual([p.files().length, p.keys().length], kept)
  assert.equal((await enter(store, p.time, other.space).index()).space, other.space)
  // A new check starts anew, with a new key.
  p.time.now += 1
  const again = enter(store, p.time, space)
  assert.equal(await again.index(), undefined)
  await again.save(made)
  assert.equal((await again.index()).space, space)
})

test('no answer goes out if the Space is forgotten while it is read', async (t) => {
  const { space, mark } = crowd[0]
  const made = await content(space, mark)
  for (const name of ['index', 'text']) {
    const p = place(t)
    await enter(p.open(), p.time, space).save(made)
    // Nothing is in memory here, so the answer comes from the disk.
    const store = p.open()
    const held = enter(store, p.time, space)
    if (name === 'text') await held.index()
    const real = fs.open
    let forgetting
    const reads = t.mock.method(fs, 'open', async (...args) => {
      const file = await real(...args)
      if (dirname(String(args[0])).startsWith(join(p.root, 'files')))
        forgetting ??= store.files.forget(space)
      return file
    })
    syncBuiltinESMExports()
    await assert.rejects(
      name === 'text' ? held.text(mira) : held.index(),
      code('no-access'),
    )
    reads.mock.restore()
    syncBuiltinESMExports()
    assert(forgetting, 'forgotten while it was read')
    await forgetting
    assert.deepEqual([p.files().length, p.keys().length], [0, 1])
  }
})

test('after 24 hours without a check nothing is left', async (t) => {
  const { space, mark } = crowd[0]
  const made = await content(space, mark)
  for (const fresh of [false, true]) {
    const p = place(t)
    const store = p.open()
    const at = () => enter(fresh ? p.open() : store, p.time, space)
    await at().save(made)
    const start = p.time.now
    // Looking at it doesn't count.
    p.time.now = start + 23 * hour
    assert(await at().index())
    // A check that found nothing new does, from when it was sent and not from its answer.
    const held = at()
    const sent = p.time.now
    p.time.now += 50000
    await held.confirm(await held.index())
    p.time.now = sent + 24 * hour - 1
    assert(await at().index())
    p.time.now += 1
    assert.equal(await at().index(), undefined)
    assert.deepEqual([p.files(), p.keys().length], [[], 1])

    // The clock was set back, so nobody knows how old it is.
    await at().save(made)
    p.time.now -= hour
    assert.equal(await at().text(mira), undefined)
    assert.deepEqual(p.files(), [])
  }
})

test('sweeping deletes what is old or incomplete, and nothing else', async (t) => {
  const p = place(t)
  const store = p.open()
  const folders = []
  for (const { space, mark } of crowd)
    folders.push(await folderOf(p, store, space, await content(space, mark)))
  const keyOf = (n) => p.keys().find((file) => file.includes(folders[n].split('/').at(-1)))
  const [whole, noKey, noIndex, temporary, old] = folders
  rmSync(keyOf(1))
  rmSync(join(noIndex, 'index'))
  writeFileSync(join(temporary, 'index.new'), 'MARK', { mode: 0o600 })
  const lonely = keyOf(4)
  rmSync(old, { recursive: true })
  // Not ours, so it stays.
  writeFileSync(join(p.root, 'files', 'notes.txt'), 'by somebody')
  await store.files.sweep()
  const left = (folder) => p.files().filter((file) => file.startsWith(folder)).length
  assert.deepEqual([whole, noKey, noIndex, temporary].map(left), [3, 0, 0, 3])
  assert(!p.keys().includes(lonely))
  assert.equal(p.keys().length, 3)
  assert(p.files().some((file) => file.endsWith('notes.txt')))
  p.time.now += 24 * hour
  await store.files.sweep()
  assert.deepEqual([p.files().length, p.keys().length], [1, 1])
  assert.equal(await enter(store, p.time, crowd[0].space).index(), undefined)
})

test('an index has only what the module knows, at every depth', async (t) => {
  const p = place(t)
  const store = p.open()
  const { space, mark } = crowd[0]
  const attempt = async (change) => {
    const made = await content(space, mark)
    change(made.index, made)
    const saved = enter(store, p.time, space).save(made)
    await assert.rejects(saved, (error) => {
      assert.deepEqual(marksIn(error, [mark, 'garden', 'did:', 'hidden']), [])
      return code('invalid')(error)
    })
    assert.deepEqual(p.files(), [])
  }
  const wrong = {
    'a field of the index': (index) => (index.hidden = 1),
    'a field of a writer': (index) => (index.writers[1].hidden = 1),
    'a field of a row': (index) => (index.rows[7].hidden = 1),
    'a field of a link': (index) => (index.rows[7].links[0].hidden = 1),
    'a field with an odd name': (index) =>
      Object.defineProperty(index.rows[3], '__proto__', { value: 1, enumerable: true }),
    'an object in place of a title': (index) => (index.rows[2].title = { hidden: 1 }),
    'a text in place of a title': (index) => (index.rows[2].title = 'x'.repeat(5000)),
    'another Space': (index) => (index.space = crowd[1].space),
    'another format': (index) => (index.format = format + 1),
    'a row twice': (index) => index.rows.push({ ...index.rows[0], links: [] }),
    'a row by nobody': (index) => (index.rows[0].writer = 2),
    'a link to nothing': (index) => (index.rows[1].links[0].row = 99),
    'a row that does not say whether its text is kept': (index) =>
      delete index.rows[5].kept,
    // Now readers may not see these words any more, or never could.
    'text that a row holds back': (index) => (index.rows[1].kept = false),
    'text of no row': (index, { texts }) =>
      texts.get(mira).push({ collection: message, rkey: 'z', record: { hidden: 1 } }),
    'text of another version': (index, { texts }) =>
      (texts.get(mira)[0].record = { hidden: mark }),
    'text of nobody': (index, { texts }) => texts.set('did:web:somebody.example', []),
    'less text than the rows say': (index, { texts }) => texts.get(mira).pop(),
  }
  for (const [what, change] of Object.entries(wrong))
    await t.test(what, () => attempt(change))
})

test('text goes when its writer, its rows or the choice change', async (t) => {
  const p = place(t)
  const store = p.open()
  const { space, mark } = crowd[0]
  const made = await content(space, mark)
  const held = enter(store, p.time, space)
  await held.save(made)
  assert.equal(p.files().length, 3)
  // The same commit, and the owner now holds one record back. Nobody mentions its text.
  const choice = structuredClone(made.index)
  choice.choices = 'ef'.repeat(32)
  choice.rows[1].kept = false
  await held.save({ index: choice, texts: new Map(), from: await held.index() })
  assert.equal(p.files().length, 2)
  assert.equal(await held.text(mira), undefined)
  // Nothing changed for the other one, so theirs is still there.
  assert.equal((await held.text(jonas)).size, 5)
  const alone = structuredClone(choice)
  alone.writers.pop()
  alone.rows = alone.rows.filter((row) => row.writer === 0)
  await held.save({ index: alone, texts: new Map(), from: await held.index() })
  assert.equal(p.files().length, 1)
  assert.equal(await held.text(jonas), undefined)
})

test('an interruption leaves one state or the other, never a mixture', async (t) => {
  const { space, mark } = crowd[0]
  const [before, after] = [mark + 'one', mark + 'two']
  const old = await content(space, before)
  const next = await content(space, after, { rev: '3m'.padEnd(13, '2') })
  const names = ['rename', 'writeFile', 'rm', 'utimes', 'readdir', 'open', 'mkdir']
  for (const first of [false, true]) {
    let whole = false
    for (let step = 1; !whole; step++) {
      assert(step < 50)
      const p = place(t)
      const store = p.open()
      const held = enter(store, p.time, space)
      if (!first) await held.save(old)
      const from = await held.index()
      // After this many changes on the disk, the process is gone.
      let changes = 0
      const mocks = names.map((name) => {
        const real = fs[name]
        return t.mock.method(fs, name, async (...args) => {
          const changing = ['rename', 'writeFile', 'rm'].includes(name)
          if (changes >= step) throw Object.assign(Error(p.root), { code: 'EIO' })
          if (changing) changes++
          return real(...args)
        })
      })
      syncBuiltinESMExports()
      const result = await held.save({ ...next, from }).catch((error) => error)
      for (const mock of mocks) mock.mock.restore()
      syncBuiltinESMExports()
      whole = !result.code
      if (!whole) {
        assert.equal(result.code, 'unavailable')
        assert.deepEqual(marksIn(result, [p.root, mark, 'did:']), [])
      }
      // Also in the process that failed, if it lives on.
      for (const at of [p.open(), store]) {
        const reader = enter(at, p.time, space)
        const index = await reader.index()
        const mine = whole ? after : before
        if (first && !whole) assert.equal(index, undefined)
        else assert.deepEqual(marksIn(index, [before, after]), [mine])
        for (const did of [mira, jonas]) {
          const text = await reader.text(did)
          if (text) assert.deepEqual(marksIn(text, [before, after]), [mine])
        }
      }
      await p.open().files.sweep()
      assert(!p.files().some((file) => file.endsWith('.new')))
      if (first && !whole) assert.deepEqual([p.files(), p.keys().length <= 1], [[], true])
    }
  }
})

test('a new text beside the old index does not open, also with the same commit', async (t) => {
  const { space, mark } = crowd[0]
  const all = await content(space, mark)
  const less = structuredClone(all)
  less.index.choices = 'ef'.repeat(32)
  less.index.rows[1].kept = false
  less.texts.get(mira).splice(1, 1)
  // The owner holds one more record back, or shows it again.
  for (const [before, after] of [
    [all, less],
    [less, all],
  ]) {
    const p = place(t)
    const store = p.open()
    const held = enter(store, p.time, space)
    await held.save(before)
    const from = await held.index()
    // The process is gone right before the new index is in its place.
    const real = fs.rename
    const stops = t.mock.method(fs, 'rename', async (...args) => {
      if (/index$/.test(args[1])) throw Object.assign(Error(p.root), { code: 'EIO' })
      return real(...args)
    })
    syncBuiltinESMExports()
    await assert.rejects(held.save({ ...after, from }), code('unavailable'))
    stops.mock.restore()
    syncBuiltinESMExports()
    const reader = enter(p.open(), p.time, space)
    assert.deepEqual(await reader.index(), before.index)
    assert.equal(await reader.text(mira), undefined)
  }
})

test('the key goes before the files', async (t) => {
  const p = place(t)
  const store = p.open()
  const { space, mark } = crowd[0]
  await enter(store, p.time, space).save(await content(space, mark))
  assert.equal(p.keys().length, 2)
  const real = fs.rm
  const left = []
  const fails = t.mock.method(fs, 'rm', async (path, options) => {
    if (!String(path).startsWith(join(p.root, 'files'))) return real(path, options)
    left.push(p.keys().length)
    throw Object.assign(Error(p.root), { code: 'EACCES' })
  })
  syncBuiltinESMExports()
  await assert.rejects(store.files.forget(space), code('unavailable'))
  fails.mock.restore()
  syncBuiltinESMExports()
  // Only the secret for the names was left when the files' turn came.
  assert.deepEqual(left, [1])
  assert.equal(p.files().length, 3)
  p.time.now += 1
  assert.equal(await enter(p.open(), p.time, space).index(), undefined)
})

test('a deletion that fails says so', async (t) => {
  const p = place(t)
  const store = p.open()
  const { space, mark } = crowd[0]
  await enter(store, p.time, space).save(await content(space, mark))
  const fails = t.mock.method(fs, 'rm', async () => {
    throw Object.assign(Error(p.root), { code: 'EACCES' })
  })
  syncBuiltinESMExports()
  await assert.rejects(store.files.forget(space), code('unavailable'))
  fails.mock.restore()
  syncBuiltinESMExports()
  p.time.now += 1
  await store.files.forget(space)
  assert.equal(p.files().length, 0)
})
