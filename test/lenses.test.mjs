import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileLenses, faultOf, loadLenses } from '../src/lenses.mjs'

const spec = {
  collection: 'org.example.lab.report',
  version: 1,
  when: { path: 'format', equals: 'report/1' },
  kind: 'report',
  title: 'meta.title',
  actor: 'meta.by',
  revision: 'meta.etag',
  losses: ['Attachments omitted'],
  passages: [
    { each: 'sections', field: 'section', anchor: 'id', text: 'body', authorId: 'by' },
  ],
  relations: [{ each: 'links', kind: 'cites', target: 'ref' }],
}
const target = {
  space: 'at:space/did:web:lab.example.org/at.droidspace.project/recovery',
  repo: 'did:web:writer.example.org',
  collection: 'org.example.incident.event',
  rkey: 'outage',
  cid: 'bafyreihm7fsbttlkqm75vrzjbsbuwjeousatgkq6fr65o7qj6o6sjcsa4e',
}
const report = {
  $type: spec.collection,
  format: 'report/1',
  meta: { title: 'Field log', by: 'sample-team', etag: 'rev-1' },
  sections: [
    { id: 'first', body: 'Same text.', by: 'dev-1' },
    { id: 'second', body: 'Same text.', by: 'dev-2' },
  ],
  links: [{ ref: target }],
  extra: { private: 'Not selected', mapping: 'does not execute' },
}
const manifest = (...lenses) => ({ version: 1, lenses })
const compile = (options = {}) => compileLenses(manifest({ ...spec, ...options }))[0]

test('snapshot envelope gates on $type and projection preserves source anchors and pins', () => {
  const { collection, schema, project, version } = compile()
  assert.equal(collection, spec.collection)
  assert.equal(version, 1)
  assert.equal(schema.type, 'record')
  assert.equal(schema.$type, collection)
  assert(schema.keySchema.matches('lab-1'))
  assert(schema.matches(report))
  assert(!schema.matches({ ...report, $type: 'org.example.unknown.report' }))
  const result = project(report)
  assert.deepEqual(result, {
    title: 'Field log',
    kind: 'report',
    actor: 'sample-team',
    revision: 'rev-1',
    losses: spec.losses,
    passages: [
      { field: 'section', anchor: 'first', text: 'Same text.', authorId: 'dev-1' },
      { field: 'section', anchor: 'second', text: 'Same text.', authorId: 'dev-2' },
    ],
    relations: [{ kind: 'cites', target }],
  })
  result.losses.splice(0)
  result.relations[0].target.rkey = 'tampered'
  assert.deepEqual(project(report).losses, ['Attachments omitted'])
  assert.equal(target.rkey, 'outage')
})

test('a record that a mapping cannot read names the field, and never what is in it', () => {
  const lens = compile()
  const fault = (change) => {
    const row = structuredClone(report)
    change(row)
    assert.equal(lens.project(row), null)
    return faultOf(lens, JSON.stringify(row))
  }
  const secret = 'Private words '
  for (const [change, expected] of [
    [(r) => (r.$type = 'org.example.other'), '$type must be org.example.lab.report'],
    [(r) => (r.format = secret), 'format must be "report/1"'],
    [(r) => delete r.format, 'format is missing'],
    [(r) => delete r.meta, 'meta.title is missing'],
    [(r) => (r.meta.title = ' '), 'meta.title is empty'],
    [(r) => (r.meta.title = secret.repeat(99)), 'meta.title is longer than 1024 bytes'],
    [(r) => (r.meta.by = 7), 'meta.by is not text'],
    [(r) => (r.sections = { a: secret }), 'sections is not a list'],
    [(r) => delete r.sections[1].body, 'sections[1].body is missing'],
    [(r) => (r.sections[1].by = null), 'sections[1].by is not text'],
    [(r) => (r.sections[1] = secret), 'sections[1].id is missing'],
    [
      (r) => (r.sections[1].id = 'first'),
      'sections[1].id is the same as in an earlier entry',
    ],
    [(r) => (r.sections = []), 'none of the parts that readers see is there: sections'],
    [(r) => delete r.links[0].ref.cid, 'links[0].ref is not a whole reference'],
    [(r) => (r.links[0].ref.cid = secret), 'links[0].ref is not a whole reference'],
    [
      (r) => (r.sections = Array(300).fill(r.sections[0])),
      'sections has more than 256 entries',
    ],
    [
      (r) =>
        (r.sections = ['a', 'b'].map((id) => ({ id, body: 'x'.repeat(40000), by: 'y' }))),
      'sections[1].body takes the text over 64 KiB',
    ],
  ])
    assert.equal(fault(change), expected)
  assert.equal(faultOf(lens, JSON.stringify(report)), null)
  const twice = JSON.stringify(report).replace('{', '{"format":"report/1",')
  assert.equal(faultOf(lens, twice), 'a property is there twice')
  for (const json of ['null', '[]', '"text"'])
    assert.equal(faultOf(lens, json), 'it is not a JSON object')
})

test('a minimal mapping handles singleton fields, exact integer guards and independent anchors per field', () => {
  const lens = compileLenses(
    manifest({
      collection: spec.collection,
      version: 2,
      when: { path: 'meta.version', equals: 2 },
      kind: 'note',
      title: 'meta.title',
      losses: ['Folds rich text into plain text'],
      passages: ['what', 'why'].map((field) => ({
        field,
        anchor: 'uuid',
        text: 'summary.' + field,
      })),
    }),
  )[0]
  const row = {
    $type: spec.collection,
    meta: { title: 'Two fields', version: 2 },
    uuid: 'single',
    summary: { what: 'Reconnect', why: 'Avoid polling' },
  }
  assert.deepEqual(lens.project(row).passages, [
    { field: 'what', anchor: 'single', text: 'Reconnect' },
    { field: 'why', anchor: 'single', text: 'Avoid polling' },
  ])
  row.meta.version = '2'
  assert.equal(lens.project(row), null)
})

test('projection is all or nothing for wrong formats, damaged pins and ambiguous passages', () => {
  const { project } = compile()
  const head = report.sections[0]
  for (const change of [
    { $type: 'org.example.other.report' },
    { format: 'report/2' },
    { format: null },
    { sections: [] },
    { sections: [head, head] },
    { sections: [head, { ...head, id: 'another', body: ' ' }] },
    { sections: [{ ...head, by: 42 }] },
    { sections: [{ ...head, id: '\udc00' }] },
    { sections: [{ ...head, id: 'x'.repeat(513) }] },
    { sections: [{ ...head, body: '😀'.repeat(16384) }] },
    { sections: Array.from({ length: 257 }, (_, i) => ({ ...head, id: String(i) })) },
    { links: undefined },
    { links: Array(65).fill(report.links[0]) },
    ...[
      { cid: 'bogus' },
      { rkey: '..' },
      { repo: 'fake' },
      { space: 'outside' },
      { collection: 'unqualified' },
      { url: 'https://example.org/' },
    ].map((fields) => ({ links: [{ ref: { ...target, ...fields } }] })),
  ])
    assert.equal(
      project({ ...report, ...change }),
      null,
      JSON.stringify(Object.keys(change)),
    )
  const { cid, ...unversioned } = target
  assert.equal(project({ ...report, links: [{ ref: unversioned }] }), null)
})

test('lens digest is deterministic, order-aware, versioned and independent of later caller mutation', () => {
  const independent = structuredClone(spec)
  const lens = compile(independent)
  assert.equal(
    lens.digest,
    '0be39df9d012881a4bd0fb0299ff235e2bf86830699ffa65126e0dacfcb44805',
  )
  const reversed = JSON.parse(
    JSON.stringify(spec, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).reverse())
        : v,
    ),
  )
  assert.equal(compile(reversed).digest, lens.digest)
  for (const difference of [
    { actor: 'meta.name' },
    { version: 2 },
    { when: { path: 'format', equals: 'report/2' } },
    { losses: ['Other loss'] },
  ]) {
    assert.notEqual(compile(difference).digest, lens.digest)
  }
  independent.passages[0].text = 'secret'
  independent.when.equals = 'report/99'
  assert.deepEqual(lens.project(report), compile().project(report))
})

test('reject conflicts, native collections, unsafe selectors, unknown and unbounded configuration', () => {
  for (const collection of [
    'com.atproto.space.member',
    'COM.ATPROTO.repo.record',
    'app.getbb.project.thread',
    'at.droidspace.project.gitLink',
    'at.droidspace.source.linear',
    'at.droidspace.source.notion',
    'at.droidspace.source.slack',
    'invalid#path',
  ])
    assert.throws(() => compile({ collection }))
  for (const title of [
    '__proto__.x',
    'extra.constructor.x',
    'a.prototype',
    'a.toString',
    'a[0]',
    'a..b',
    'meta.title()',
    '$.title',
    'a.b.c.d.e.f.g.h.i',
  ])
    assert.throws(() => compile({ title }))
  for (const change of [
    { when: undefined },
    { version: 0 },
    { version: 1.1 },
    { when: { path: 'field', equals: true } },
    { kind: '<html>' },
    { passages: [] },
    { losses: [] },
    { passages: [{ ...spec.passages[0], field: 'title' }] },
    { relations: [{ kind: 'any', target: 'ref', code: 'eval' }] },
    { unknown: 'value' },
  ])
    assert.throws(() => compile(change))
  assert.throws(() => compileLenses({ version: 2, lenses: [spec] }))
  assert.throws(() => compileLenses(manifest(spec, spec)))
  assert.throws(() => compileLenses(manifest(...Array(33).fill(spec))))
  assert.throws(() =>
    compileLenses(
      manifest(
        ...Array.from({ length: 32 }, (_, i) => ({
          ...spec,
          collection: 'org.example.app' + i,
          losses: Array(8).fill('x'.repeat(256)),
        })),
      ),
    ),
  )
})

test('paths never invoke getters or accept inherited properties', () => {
  let calls = 0
  const trap = {
    enumerable: true,
    get() {
      calls++
      return 'secret'
    },
  }
  const { project } = compile()
  assert.equal(project({ ...report, meta: Object.create(report.meta) }), null)
  assert.equal(
    project({ ...report, meta: Object.defineProperty({ ...report.meta }, 'title', trap) }),
    null,
  )
  assert.equal(project({ ...report, sections: Object.defineProperty([], '0', trap) }), null)
  assert.throws(() =>
    compileLenses(manifest(Object.defineProperty({ ...spec }, 'title', trap))),
  )
  assert.equal(calls, 0)
})

test('configuration comes only from an explicit regular file with size, content and encoding limits', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'droidspace-lenses-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'lenses.json')
  await writeFile(file, JSON.stringify(manifest(spec)))
  const [lens] = await loadLenses(file)
  assert.equal(lens.digest, compile().digest)
  const escaped = manifest({ ...spec, losses: ['Lost "::" and \\'] })
  await writeFile(file, JSON.stringify(escaped))
  assert.equal((await loadLenses(file))[0].digest, compileLenses(escaped)[0].digest)
  await writeFile(file, String.raw`{"version":2,"versi\u006fn":1,"lenses":[]}`)
  await assert.rejects(loadLenses(file), /Duplicate lens property/)
  await symlink(file, join(dir, 'alias'))
  await assert.rejects(loadLenses(join(dir, 'alias')))
  await assert.rejects(loadLenses(dir))
  for (const content of [
    Buffer.from([255]),
    '{invalid',
    ' '.repeat(65537),
    JSON.stringify(manifest(spec, spec)),
  ]) {
    await writeFile(file, content)
    await assert.rejects(loadLenses(file))
  }
  assert.deepEqual(compileLenses(manifest()), [])
})

test('the documented lens and sample work through the offline CLI without credentials', async (t) => {
  const { spawnSync } = await import('node:child_process')
  const { readFile } = await import('node:fs/promises')
  const docs = await readFile(new URL('../docs/lenses.md', import.meta.url), 'utf8')
  const [example, mapping] = [...docs.matchAll(/```json\n([^]*?)\n```/g)].map(
    (match) => match[1],
  )
  const dir = await mkdtemp(join(tmpdir(), 'lens-preview-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'lab.json')
  await writeFile(file, mapping)
  const cli = (input) =>
    spawnSync(process.execPath, ['bin/droidspace.mjs', 'lenses', 'preview'], {
      input,
      encoding: 'utf8',
      env: { HOME: dir, DROIDSPACE_LENSES: file },
    })
  const result = cli(example)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim().split('\n').length, 1, 'compact unless on a terminal')
  const { preview, untrusted, digest, projection } = JSON.parse(result.stdout)
  assert(preview && untrusted)
  assert(docs.includes(digest))
  assert.deepEqual(
    projection.passages.map((p) => p.anchor),
    ['first', 'second'],
  )
  assert(!result.stdout.includes('plot.png'))
  assert(!result.stdout.includes('"citation"'))
  for (const input of [
    example.replace('report/1', 'report/2'),
    example.replace('"second"', '"first"'),
    example.replace('"format":', '"format":"report/2","format":'),
  ]) {
    const bad = cli(input)
    assert.equal(bad.status, 2)
    assert.match(bad.stderr, /No matching projection/)
    // Only the reason for programs, nothing from the sample.
    assert.deepEqual(JSON.parse(bad.stdout), { refused: bad.stderr.trim() })
  }
})
