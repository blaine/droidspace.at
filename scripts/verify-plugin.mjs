// Verify a clean managed build without registering a plugin or contacting bb.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { packageNative, skillPath, sourceBuild } from '../plugin/package-native.mjs'

if (process.argv.length !== 3)
  throw Error('Usage: node scripts/verify-plugin.mjs NEW_DIRECTORY')
const output = resolve(process.argv[2])
const scratch = mkdtempSync(join(tmpdir(), 'verify-droidspace-'))
const build = join(scratch, 'build')
try {
  const version = packageNative(build)
  const read = (file) => readFileSync(join(build, file), 'utf8')
  const sums = read('SHA256SUMS')
  const run = (command, ...args) =>
    execFileSync(command, args, { cwd: build, stdio: 'inherit' })
  run(
    'npm',
    'ci',
    '--omit=dev',
    '--omit=optional',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
  )
  run('bb', 'plugin', 'build')
  for (const part of ['app', 'server', 'host']) {
    const meta = JSON.parse(read('dist/' + part + '.meta.json'))
    assert.equal(meta.pluginId, 'droidspace')
    assert.equal(meta.pluginVersion, version)
    assert.ok(meta.sdkVersion)
    assert.ok(read('dist/' + part + '.js').length)
  }
  const { commit } = sourceBuild(join(import.meta.dirname, '..'))
  if (commit) assert.ok(read('dist/server.js').includes(commit), 'Missing source commit')
  const { bb } = JSON.parse(read('package.json'))
  assert.deepEqual(bb.skills, ['skills'])
  assert.match(read(skillPath), /^---\nname: droidspace\ndescription: .+\n---\n/)
  // bb supplies the SDK at runtime. Only after the standalone build,
  // supply the pinned SDK from the plugin lock for the Node smoke test.
  for (const file of ['package.json', 'package-lock.json'])
    copyFileSync(join(import.meta.dirname, '../plugin', file), join(scratch, file))
  execFileSync(
    'npm',
    ['ci', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
    { cwd: scratch, stdio: 'inherit' },
  )
  copyFileSync(
    join(import.meta.dirname, '../plugin/server.test.mjs'),
    join(build, 'server.test.mjs'),
  )
  run(process.execPath, '--test', 'server.test.mjs')

  // Repeat generation without copying node_modules, tests or build artifacts.
  packageNative(output)
  try {
    assert.equal(
      readFileSync(join(output, 'SHA256SUMS'), 'utf8'),
      sums,
      'Source changed during verification',
    )
  } catch (error) {
    rmSync(output, { recursive: true, force: true })
    throw error
  }
  console.log('Verified Droidspace', version, 'at', output)
  console.log(createHash('sha256').update(sums).digest('hex'), ' SHA256SUMS')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
