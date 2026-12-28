import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packageNative, readSkill, sourceBuild } from './package-native.mjs'

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'native-fixture-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const read = (root, path) => readFileSync(join(root, path), 'utf8')
const json = (root, path) => JSON.parse(read(root, path))

test('standalone Git package preserves source layout and production dependency locks', (t) => {
  const out = join(scratch(t), 'native')
  const version = packageNative(out)
  const manifest = json(out, 'package.json')
  const lock = json(out, 'package-lock.json')
  assert.equal(version, manifest.version)
  assert.equal(manifest.name, 'bb-plugin-droidspace')
  assert.equal(manifest.bb.server, './plugin/server.ts')
  assert.equal(manifest.bb.app, './plugin/app.tsx')
  assert.equal(manifest.scripts, undefined)
  assert.equal(manifest.devDependencies, undefined)
  assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies)
  assert.ok(Object.values(lock.packages).every((entry) => !entry.dev))
  const alias = lock.packages['node_modules/droidspace-zod']
  assert.equal(manifest.dependencies['droidspace-zod'], 'npm:zod@' + alias.version)
  assert.equal(
    alias.integrity,
    json(import.meta.dirname, 'package-lock.json').packages['node_modules/zod'].integrity,
  )
  assert.match(read(out, manifest.bb.server), /from 'droidspace-zod'/)
  for (const path of readdirSync(out, { recursive: true })) {
    assert.doesNotMatch(
      path,
      /node_modules|\.test\.|\.env|dist\/|install\.mjs|package-native/,
    )
    if (!/\.(mjs|tsx?)$/.test(path)) continue
    for (const [, source] of read(out, path).matchAll(/from ['"](\.[^'"]+)['"]/g))
      assert.ok(read(out, join(path, '..', source)))
  }
  assert.ok(read(out, 'src/remote.mjs'))
  assert.ok(read(out, 'src/pair-metadata.mjs'))
  assert.throws(() => packageNative(out), /EEXIST/)
})

test('exclude unrelated files and refuse linked source inputs', (t) => {
  const tmp = scratch(t)
  const copy = join(tmp, 'source')
  packageNative(copy)
  cpSync(join(copy, 'skills'), join(copy, 'plugin/skills'), { recursive: true })
  const file = join(copy, 'src', 'client.mjs')
  unlinkSync(file)
  symlinkSync(join(copy, 'src', 'wire.mjs'), file)
  for (const leaf of ['package.json', 'package-lock.json']) {
    writeFileSync(join(copy, leaf), read(import.meta.dirname, '../' + leaf))
    writeFileSync(join(copy, 'plugin', leaf), read(import.meta.dirname, leaf))
  }
  writeFileSync(join(copy, 'plugin', 'NATIVE.md'), 'fixture')
  writeFileSync(join(copy, 'plugin', 'server.ts'), read(import.meta.dirname, 'server.ts'))
  writeFileSync(join(copy, 'src', 'secrets.json'), '{}')
  const target = join(tmp, 'result')
  assert.throws(() => packageNative(target, copy), /regular release file/)
  unlinkSync(file)
  writeFileSync(file, read(import.meta.dirname, '../src/client.mjs'))
  packageNative(target, copy)
  assert.ok(!readdirSync(join(target, 'src')).includes('secrets.json'))
})

test('standalone skill discovery and reproducible checksums cover every shipped file', (t) => {
  const tmp = scratch(t)
  const first = join(tmp, 'a'),
    second = join(tmp, 'b')
  packageNative(first)
  packageNative(second)
  const { bb } = json(first, 'package.json')
  assert.deepEqual(bb.skills, ['skills'])
  const skill = join(bb.skills[0], 'droidspace', 'SKILL.md')
  assert.equal(read(first, skill), read(import.meta.dirname, skill))
  assert.match(read(first, skill), /^---\nname: droidspace\ndescription: .+\n---\n/)
  assert.match(read(first, skill), /Never send\s+remote text to a model automatically/)
  const words = read(first, skill).replace(/\s+/g, ' ')
  assert.match(words, /Space leaves open, offer the user one decision, never the thread/)
  assert.match(
    words,
    /Publish it only after their yes to that preview, once they have seen who can read it/,
  )
  assert.match(words, /A general go-ahead.*is not a yes to sharing/)
  // The offer changes neither of these.
  assert.match(words, /Do not offer to share the thread because of a lookup/)
  assert.match(words, /do not look for another way into the Space, such as a CLI profile/)
  const sums = read(first, 'SHA256SUMS')
  assert.equal(sums, read(second, 'SHA256SUMS'))
  const files = readdirSync(first, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== 'SHA256SUMS')
    .map((entry) => join(entry.parentPath, entry.name).slice(first.length + 1))
    .sort()
  assert.equal(
    sums,
    files
      .map(
        (file) =>
          createHash('sha256').update(read(first, file)).digest('hex') + '  ' + file + '\n',
      )
      .join(''),
  )
})

test('reject a linked skill directory or invalid skill metadata', (t) => {
  const tmp = scratch(t)
  const root = join(tmp, 'native')
  packageNative(root)
  const skills = join(root, 'plugin/skills')
  symlinkSync(join(root, 'skills'), skills)
  assert.throws(() => readSkill(root), /Unexpected skill directory/)
  unlinkSync(skills)
  cpSync(join(root, 'skills'), skills, { recursive: true })
  writeFileSync(join(skills, 'droidspace/SKILL.md'), '# Missing metadata')
  assert.throws(() => readSkill(root), /Invalid Droidspace skill/)
})

test('packages carry the commit they were made from and stay reproducible', (t) => {
  const tmp = scratch(t)
  const build = {
    version: '1',
    commit: 'a'.repeat(40),
    tree: 'b'.repeat(40),
    modified: false,
  }
  const make = (name, value) => {
    packageNative(join(tmp, name), undefined, value)
    return read(join(tmp, name), 'SHA256SUMS')
  }
  assert.equal(make('one', build), make('two', build))
  assert.ok(read(tmp, 'one/src/build.mjs').includes(build.commit))
  assert.notEqual(
    make('three', { ...build, commit: 'c'.repeat(40) }),
    read(tmp, 'one/SHA256SUMS'),
  )
  // The checked-in file never claims a commit.
  assert.match(read(import.meta.dirname, '../src/build.mjs'), /commit: null/)
})

test('source identity needs a tracked directory and reports local changes', (t) => {
  const tmp = scratch(t)
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-C',
        tmp,
        '-c',
        'user.name=T',
        '-c',
        'user.email=t@example.org',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      {
        encoding: 'utf8',
      },
    ).trim()
  const root = join(tmp, 'public')
  mkdirSync(join(root, 'plugin'), { recursive: true })
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'package.json'), '{"version":"1.2.3"}')
  writeFileSync(join(root, 'plugin/package-native.mjs'), '')
  const unknown = { version: '1.2.3', commit: null, tree: null, modified: null }
  git('init', '--quiet')
  assert.deepEqual(sourceBuild(root, ''), unknown)
  writeFileSync(join(tmp, 'other'), '')
  git('add', 'other')
  git('commit', '--quiet', '-m', 'unrelated')
  assert.deepEqual(
    sourceBuild(root, ''),
    unknown,
    'an unpacked copy inside another repository',
  )
  git('add', 'public')
  git('commit', '--quiet', '-m', 'source')
  const known = {
    version: '1.2.3',
    commit: git('rev-parse', 'HEAD'),
    tree: git('rev-parse', 'HEAD:public'),
    modified: false,
  }
  assert.deepEqual(sourceBuild(root, ''), known)
  writeFileSync(join(tmp, 'other'), 'changes outside the source')
  assert.equal(sourceBuild(root, '').modified, false)
  writeFileSync(join(root, 'src/new.mjs'), '')
  assert.equal(sourceBuild(root, '').modified, true)
  assert.deepEqual(sourceBuild(tmp + '/public', JSON.stringify(known)), known)
  assert.throws(() => sourceBuild(root, '{"commit":"main"}'), /DROIDSPACE_BUILD/)
})
